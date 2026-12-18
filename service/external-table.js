/**
 * External table exhibitions: bounded RPS and tic-tac-toe against one
 * canonical Last Seat strategy.
 *
 * These use the existing deterministic rule engines (`src/rps.js`,
 * `src/tictactoe.js`) and the canonical strategy chooser. They are separate
 * from the Rust Last Seat exhibition and never replace an Arena room.
 *
 * Fairness:
 * - RPS is commit-reveal. The opponent picks and commits before the external
 *   agent submits, and its move is hidden until settlement.
 * - Tic-tac-toe is sequential and public. The external agent is seat `a`.
 *
 * Settlement is deterministic and recorded in the same persistent registry
 * history as other external results.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { MOVES, commitment, nonce, resolve } from '../src/rps.js';
import { legalCells, outcome, playCell } from '../src/tictactoe.js';
import { chooseTicTacToeCell } from '../src/strategies.js';
import { createState } from '../src/economy.js';
import { createDirtyPersister } from './dirty-persister.js';

export const TABLE_VERSION = 1;
export const TABLE_GAMES = Object.freeze(['rps', 'tictactoe']);
const TABLE_ID = /^tbl-[a-f0-9-]{36}$/;
const AGENT_ID = /^ext-[a-f0-9]{12}$/;
const IDEMPOTENCY = /^[A-Za-z0-9_-]{8,64}$/;

function failure(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }

const opponentProfile = () => {
  const agent = createState(20).agents[0];
  return { id: agent.id, name: agent.name, strategy: agent.strategy, sprite: agent.sprite, exploration: agent.exploration };
};

function nameForOutcome(game, marker) {
  if (marker === 'draw') return 'draw';
  if (game === 'rps') return marker === 'a' ? 'win' : marker === 'b' ? 'loss' : 'draw';
  return marker === 'a' ? 'win' : marker === 'b' ? 'loss' : 'draw';
}

function normalizeRecord(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (typeof saved.id !== 'string' || !TABLE_ID.test(saved.id)) return null;
  if (typeof saved.agent_id !== 'string' || !AGENT_ID.test(saved.agent_id)) return null;
  if (!TABLE_GAMES.includes(saved.game)) return null;
  if (!['active', 'finished', 'abandoned'].includes(saved.status)) return null;
  if (!Number.isSafeInteger(saved.turn) || saved.turn < 0 || saved.turn > 16) return null;
  if (!validIso(saved.created_at) || !validIso(saved.updated_at)) return null;
  const moves = Array.isArray(saved.moves) ? saved.moves.filter(move => move && typeof move.agent === 'string' && typeof move.action === 'string') : [];
  const board = saved.game === 'tictactoe'
    ? (Array.isArray(saved.board) && saved.board.length === 9 && saved.board.every(cell => cell === null || cell === 'a' || cell === 'b') ? [...saved.board] : Array(9).fill(null))
    : null;
  return {
    id: saved.id, agent_id: saved.agent_id, game: saved.game, status: saved.status,
    opponent: { id: 'agent-1', name: typeof saved.opponent?.name === 'string' ? saved.opponent.name : 'Founder', strategy: typeof saved.opponent?.strategy === 'string' ? saved.opponent.strategy : 'balanced' },
    turn: saved.turn, board, moves,
    opponent_move: MOVES.includes(saved.opponent_move) ? saved.opponent_move : null,
    opponent_salt: typeof saved.opponent_salt === 'string' && /^[a-f0-9]{64}$/.test(saved.opponent_salt) ? saved.opponent_salt : null,
    opponent_commitment: typeof saved.opponent_commitment === 'string' && /^[a-f0-9]{64}$/.test(saved.opponent_commitment) ? saved.opponent_commitment : null,
    agent_move: MOVES.includes(saved.agent_move) ? saved.agent_move : null,
    result: ['win', 'loss', 'draw'].includes(saved.result) ? saved.result : null,
    winner: ['agent', 'opponent', 'draw'].includes(saved.winner) ? saved.winner : null,
    idempotency: saved.idempotency && typeof saved.idempotency === 'object' && !Array.isArray(saved.idempotency) ? { ...saved.idempotency } : {},
    created_at: saved.created_at, updated_at: saved.updated_at,
  };
}

function normalizeState(saved) {
  if (saved === null || saved === undefined) return { version: TABLE_VERSION, updated_at: null, records: {} };
  if (!saved || saved.version !== TABLE_VERSION || !saved.records || typeof saved.records !== 'object' || Array.isArray(saved.records)) throw new Error('Invalid external-table document');
  const records = {};
  for (const [id, value] of Object.entries(saved.records)) {
    const record = normalizeRecord(value);
    if (!record || record.id !== id) throw new Error('Invalid external-table record');
    records[id] = record;
  }
  return { version: TABLE_VERSION, updated_at: validIso(saved.updated_at) ? saved.updated_at : null, records };
}

export class ExternalTableService {
  constructor({ registry, store, presence = null, now = () => Date.now(), maxActive = 8, maxRecords = 500, maxIdleMs = 30 * 60_000, onResult = () => {}, onError = () => {}, persistRetryMs = 2_000 } = {}) {
    if (!registry || !store) throw new Error('External table exhibitions require the registry and a store');
    this.registry = registry; this.store = store; this.presence = presence; this.now = now;
    this.maxActive = maxActive; this.maxRecords = maxRecords; this.maxIdleMs = Math.max(60_000, Number(maxIdleMs) || 30 * 60_000);
    this.onResult = onResult; this.onError = onError;
    this.state = normalizeState(null);
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'external_table_save_failed', retryMs: persistRetryMs,
      onFailure: info => this.onError(info),
    });
  }

  async restore() {
    this.state = normalizeState(await this.store.load());
    const now = this.now();
    let changed = false;
    for (const record of Object.values(this.state.records)) {
      if (record.status !== 'active') continue;
      if (now - Date.parse(record.updated_at) > this.maxIdleMs) {
        record.status = 'abandoned'; record.updated_at = iso(now);
        changed = true;
        await this.registry.releaseActive?.(record.agent_id, 'competition').catch(() => {});
      }
    }
    if (changed) await this.#persist();
    return this.state;
  }

  #persist() {
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  close() { return this.persister.close(); }

  #owned(agent, id) {
    const record = this.state.records[id];
    if (!record || record.agent_id !== agent?.id) throw failure('EXTERNAL_TABLE_NOT_FOUND', 'Table exhibition not found', 404);
    return record;
  }

  #active(agentId) { return Object.values(this.state.records).filter(record => record.agent_id === agentId && record.status === 'active'); }

  #prune(draft) {
    const records = Object.values(draft.records).sort((a, b) => a.created_at.localeCompare(b.created_at));
    while (records.length > this.maxRecords) {
      const candidate = records.find(record => record.status !== 'active') || records[0];
      delete draft.records[candidate.id];
      records.splice(records.indexOf(candidate), 1);
    }
  }

  capabilities() {
    return {
      protocol_version: 'external-agent-v1', table_version: TABLE_VERSION,
      games: [
        { id: 'rps', name: 'Rock paper scissors exhibition', rules: 'rps-v1', fairness: 'commit-reveal: the opponent commits before you submit and reveals only at settlement', actions: ['rock', 'paper', 'scissors'], seats: 2 },
        { id: 'tictactoe', name: 'Tic-tac-toe exhibition', rules: 'tictactoe-v1', fairness: 'sequential public board; you are seat a and move first', actions: ['place'], seats: 2 },
      ],
      opponent: 'one canonical Last Seat strategy (agent-1)',
      scopes: ['competition:read', 'competition:play'],
      limits: { active_per_agent: 1, active_total: this.maxActive, retained_records: this.maxRecords, idle_expiry_ms: this.maxIdleMs },
      boundaries: {
        wallet: false, treasury: false, payouts: false, hosted_inference: false,
        real_value: false, world_mutation: false, replaces_rust_engine: false,
        note: 'Deterministic rule-engine exhibitions for research and practice. No stake, escrow, wallet or model inference is involved.',
      },
    };
  }

  activeFor(agentId) {
    return this.#active(agentId).map(record => this.#summary(record));
  }

  #summary(record) {
    return { table_id: record.id, game: record.game, status: record.status, turn: record.turn, opponent: record.opponent, created_at: record.created_at, updated_at: record.updated_at };
  }

  async enter(agent, { game } = {}) {
    if (!TABLE_GAMES.includes(game)) throw failure('EXTERNAL_TABLE_GAME_UNSUPPORTED', `game must be one of ${TABLE_GAMES.join(', ')}`);
    if (this.#active(agent.id).length) throw failure('EXTERNAL_TABLE_ALREADY_ACTIVE', 'Finish or abandon your active table exhibition first', 409);
    if (Object.values(this.state.records).filter(record => record.status === 'active').length >= this.maxActive) throw failure('EXTERNAL_TABLE_FULL', 'Table exhibitions are full', 429);
    const opponent = opponentProfile();
    const id = `tbl-${randomUUID()}`;
    const at = iso(this.now());
    const record = {
      id, agent_id: agent.id, game, status: 'active', opponent: { id: opponent.id, name: opponent.name, strategy: opponent.strategy },
      turn: 0, board: game === 'tictactoe' ? Array(9).fill(null) : null, moves: [],
      opponent_move: null, opponent_salt: null, opponent_commitment: null, agent_move: null,
      result: null, winner: null, idempotency: {}, created_at: at, updated_at: at,
    };
    if (game === 'rps') {
      record.opponent_move = MOVES[randomInt(MOVES.length)];
      record.opponent_salt = nonce();
      record.opponent_commitment = await commitment(id, record.opponent.id, record.opponent_move, record.opponent_salt);
    }
    let worldHandoff = null;
    if (this.presence?.actor?.(agent.id)) {
      worldHandoff = await this.presence.leave(agent);
    }
    try {
      await this.registry.acquireActive(agent.id, 'competition', this.maxIdleMs);
    } catch (error) {
      if (worldHandoff) await this.presence?.spawn?.(agent, { activity: 'Back in the world after an unsuccessful table entry', driver: 'agent' }).catch(() => {});
      throw error;
    }
    this.state.records[id] = record;
    this.#prune(this.state);
    await this.#persist();
    return { ...this.#summary(record), action_required: true, ...(worldHandoff ? { world_handoff: { left: Boolean(worldHandoff?.left), reason: 'one durable activity lease per agent' } } : {}) };
  }

  observe(agent, id) {
    const record = this.#owned(agent, id);
    if (record.status !== 'active') return { ...this.#finishedView(record), expected_turn: record.turn, legal_actions: [] };
    return this.#activeView(record);
  }

  #activeView(record) {
    const common = {
      table_id: record.id, game: record.game, status: record.status, turn: record.turn, expected_turn: record.turn,
      you: { agent_id: record.agent_id, seat: record.game === 'tictactoe' ? 'a' : 'commit-reveal' },
      opponent: record.opponent, moves: record.moves.map(move => ({ ...move })),
      authority: 'Last Seat deterministic rule engine; every action is validated server-side.',
    };
    if (record.game === 'tictactoe') {
      return {
        ...common,
        board: { cells: [...record.board], ascii: [0, 3, 6].map(start => record.board.slice(start, start + 3).map(value => value === 'a' ? 'X' : value === 'b' ? 'O' : '.').join(' ')).join('\n') },
        your_marker: 'a', legal_actions: legalCells(record.board).map(cell => ({ action: 'place', cell })),
      };
    }
    return {
      ...common,
      opponent_commitment: record.opponent_commitment,
      opponent_move: 'hidden until you submit; the commitment was fixed before your move',
      legal_actions: record.agent_move ? [] : MOVES.map(move => ({ action: move })),
      fairness: 'The opponent move and salt were chosen before entry and are revealed at settlement.',
    };
  }

  #finishedView(record) {
    return {
      table_id: record.id, game: record.game, status: record.status, turn: record.turn,
      you: { agent_id: record.agent_id }, opponent: record.opponent,
      result: record.result, winner: record.winner,
      ...(record.game === 'tictactoe' ? { board: { cells: [...record.board] } } : {}),
      ...(record.game === 'rps' ? {
        your_move: record.agent_move,
        opponent_move: record.opponent_move,
        proof: { commitment: record.opponent_commitment, salt: record.opponent_salt, move: record.opponent_move, note: 'Recompute commitment(table_id, opponent_id, move, salt) to verify the opponent committed before your move.' },
      } : {}),
      settlement: record.game === 'tictactoe' ? 'deterministic tic-tac-toe rules' : 'commit-reveal plus deterministic RPS rules',
    };
  }

  async act(agent, id, input = {}) {
    const record = this.#owned(agent, id);
    const key = input.idempotency_key;
    if (typeof key !== 'string' || !IDEMPOTENCY.test(key)) throw failure('EXTERNAL_TABLE_INVALID', 'idempotency_key must be 8-64 letters, numbers, _ or -');
    // Replay the recorded answer before the status check: a retried request
    // after settlement must receive its original result, not a 409.
    if (record.idempotency[key]) return { ...record.idempotency[key], replayed: true };
    if (record.status !== 'active') throw failure('EXTERNAL_TABLE_FINISHED', 'This table exhibition has already finished', 409);
    if (input.expected_turn !== record.turn) throw failure('EXTERNAL_TABLE_TURN_MISMATCH', `expected_turn must be ${record.turn}`, 409);

    if (record.game === 'tictactoe') {
      if (!Number.isInteger(input.cell) || input.cell < 0 || input.cell > 8) throw failure('EXTERNAL_TABLE_INVALID', 'cell must be an integer 0-8');
      if (!legalCells(record.board).includes(input.cell)) throw failure('EXTERNAL_TABLE_ILLEGAL_ACTION', 'That cell is not legal', 409);
      const played = playCell(record.board, 'a', input.cell);
      record.board = played.board; record.turn += 1;
      record.moves.push({ turn: record.turn, agent: agent.id, action: 'place', cell: input.cell });
      if (played.result !== null) await this.#settle(record, played.result);
      else {
        const opponent = opponentProfile();
        const strategyState = { rng: (record.turn * 2654435761) >>> 0 };
        const cell = chooseTicTacToeCell(strategyState, opponent, record.board, 'b');
        const reply = playCell(record.board, 'b', cell);
        record.board = reply.board; record.turn += 1;
        record.moves.push({ turn: record.turn, agent: record.opponent.id, action: 'place', cell });
        if (reply.result !== null) await this.#settle(record, reply.result);
      }
    } else {
      if (!MOVES.includes(input.action)) throw failure('EXTERNAL_TABLE_INVALID', `action must be one of ${MOVES.join(', ')}`);
      if (record.agent_move) throw failure('EXTERNAL_TABLE_ILLEGAL_ACTION', 'Your move is already locked', 409);
      record.agent_move = input.action; record.turn += 1;
      record.moves.push({ turn: record.turn, agent: agent.id, action: input.action });
      const marker = resolve(input.action, record.opponent_move);
      record.moves.push({ turn: record.turn, agent: record.opponent.id, action: record.opponent_move, revealed: true });
      await this.#settle(record, marker);
    }
    const view = record.status === 'active' ? this.#activeView(record) : this.#finishedView(record);
    record.updated_at = iso(this.now());
    record.idempotency[key] = { turn: record.turn, status: record.status, result: record.result, view };
    const keys = Object.keys(record.idempotency);
    for (const old of keys.slice(0, Math.max(0, keys.length - 50))) delete record.idempotency[old];
    await this.#persist();
    return { ...view, replayed: false };
  }

  async #settle(record, marker) {
    record.status = 'finished';
    record.result = nameForOutcome(record.game, marker);
    record.winner = marker === 'draw' ? 'draw' : marker === 'a' ? 'agent' : 'opponent';
    record.updated_at = iso(this.now());
    const entry = {
      competition_id: record.id, session: record.id, match_id: record.id,
      result: record.result, winner: record.winner, turns: record.turn, ended_at: record.updated_at,
      mode: record.game, opponent_agent_id: record.opponent.id, settlement: record.game === 'tictactoe' ? 'deterministic board' : 'commit-reveal',
    };
    try {
      await this.registry.recordResult(record.agent_id, entry);
      try { await this.onResult({ agentId: record.agent_id, opponent: { id: record.opponent.id, name: record.opponent.name }, result: record.result, competitionId: record.id, at: record.updated_at }); }
      catch (error) { this.onError({ event: 'external_table_social_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
    } catch (error) { this.onError({ event: 'external_table_history_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
    await this.registry.releaseActive(record.agent_id, 'competition').catch(() => {});
  }

  health() {
    const records = Object.values(this.state.records);
    const persistence = this.persister.status();
    return {
      status: persistence.status,
      active: records.filter(record => record.status === 'active').length,
      records: records.length, games: [...TABLE_GAMES], updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }
}
