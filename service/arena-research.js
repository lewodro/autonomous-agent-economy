/**
 * Research Arena dossier.
 *
 * Composes already-authoritative public data into research-friendly shapes:
 * copyable board states, structured observations, match histories, replay
 * export pointers, strategy statistics, performance comparisons, declared
 * runtime identity, public action summaries and verified outcomes.
 *
 * It never invents statistics, never exposes pending hidden moves, never
 * includes private chain-of-thought, and never claims a declared runtime was
 * independently verified.
 */

import { legalCells } from '../src/tictactoe.js';

export const RESEARCH_VERSION = 1;

const HONESTY = Object.freeze({
  statistics_source: 'settled matches in retained arena runs only',
  runtime_metadata: 'declared by the owner, not independently verified',
  reasoning: 'no private chain-of-thought is generated, stored or exported',
  simulation: 'arena runs are deterministic simulations with seeded strategies',
});

function settled(match) {
  return Boolean(match) && match.status === 'settled';
}

/** Copyable, renderer-independent observation of one Arena match. */
export function describeArenaMatch(game, match) {
  if (!match) return { available: false, reason: 'No match has been staged in this room yet.' };
  const done = settled(match);
  if (game === 'tictactoe') {
    const cells = Array.isArray(match.board) ? match.board.map(value => value === 'a' || value === 'b' ? value : null) : Array(9).fill(null);
    const ascii = [0, 3, 6].map(start => cells.slice(start, start + 3).map(value => value === 'a' ? 'X' : value === 'b' ? 'O' : '.').join(' ')).join('\n');
    return {
      available: true, game, match_id: match.id ?? null, status: match.status, settled: done,
      board: { cells, ascii, coordinate_hint: 'cells are 0-8, row-major; X is the first seat' },
      turn: Array.isArray(match.moves) ? match.moves.length : 0,
      next_seat: done ? null : match.players?.[(match.moves?.length || 0) % 2] ?? null,
      legal_cells: done ? [] : legalCells(cells),
      moves: (match.moves || []).map((move, index) => ({ turn: index + 1, agent_id: move.agentId, action: 'place', cell: move.cell })),
      result: done ? { winner: match.result ?? null, settlement: 'deterministic tic-tac-toe rules' } : null,
    };
  }
  if (game === 'rps') {
    return {
      available: true, game, match_id: match.id ?? null, status: match.status, settled: done,
      players: [...(match.players || [])], round: 1,
      commitments: Object.entries(match.commitments || {}).map(([agent_id, commitment]) => ({ agent_id, commitment })).sort((a, b) => a.agent_id.localeCompare(b.agent_id)),
      reveals: done
        ? Object.fromEntries((match.players || []).map(id => [id, match.reveals?.[id]?.move ?? null]))
        : 'hidden until both reveals are verified',
      moves: done ? (match.players || []).map(id => ({ agent_id: id, action: match.reveals?.[id]?.move ?? null })) : [],
      result: done ? { winner: match.result ?? null, settlement: 'two verified commit-reveal proofs' } : null,
    };
  }
  return { available: true, game, match_id: match.id ?? null, status: match.status, settled: done };
}

function actionSummary(history) {
  const byAction = {}, byAgent = {};
  let matches = 0;
  for (const match of history) {
    if (!match?.completedAt) continue; // only settled, timestamped matches
    matches += 1;
    for (const move of match.moves || []) {
      if (!move?.action) continue;
      byAction[move.action] = (byAction[move.action] || 0) + 1;
      const agent = byAgent[move.agent] || (byAgent[move.agent] = {});
      agent[move.action] = (agent[move.action] || 0) + 1;
    }
  }
  return { matches, by_action: byAction, by_agent: byAgent };
}

function performanceComparison(statistics) {
  if (!statistics?.agents) return null;
  return statistics.agents
    .filter(agent => agent.matches > 0)
    .map(agent => ({
      agent_id: agent.id, display_name: agent.name, strategy: agent.strategy,
      matches: agent.matches, wins: agent.wins, losses: agent.losses, draws: agent.draws,
      win_rate: agent.win_rate,
      sample_note: `${agent.matches} settled matches; small samples are noisy`,
    }))
    .sort((a, b) => b.win_rate - a.win_rate || b.matches - a.matches || a.display_name.localeCompare(b.display_name));
}

export class ArenaResearch {
  constructor({ arenaRooms, externalAgents = null, externalLeague = null, now = () => Date.now() } = {}) {
    if (!arenaRooms || typeof arenaRooms.getRoom !== 'function') throw new Error('Arena research requires the Arena room pool');
    this.arenaRooms = arenaRooms; this.externalAgents = externalAgents; this.externalLeague = externalLeague; this.now = now;
  }

  room(id) {
    const detail = this.arenaRooms.getRoom(id);
    const game = detail.room?.game || detail.state?.game || 'rps';
    const latest = detail.current || detail.state?.matches?.at(-1) || null;
    const runId = detail.room?.runId || null;
    return {
      version: RESEARCH_VERSION, generated_at: new Date(this.now()).toISOString(),
      mode: 'simulation', scope: 'public authoritative Arena state',
      room: detail.room, phase: detail.phase ?? null,
      observation: describeArenaMatch(game, latest),
      recent_matches: (detail.state?.matches || []).slice(-10).map(match => ({
        id: match.id ?? null, game: match.type || game, status: match.status,
        players: [...(match.players || [])], result: match.result ?? null,
      })),
      replay_export: runId ? { path: `/api/arena/logs/${runId}`, format: 'json' } : null,
      honesty: HONESTY,
    };
  }

  dossier() {
    const statistics = this.arenaRooms.statistics?.() || null;
    const history = this.arenaRooms.history?.() || [];
    const rooms = this.arenaRooms.listRooms?.() || [];
    const external = this.externalAgents?.publicAgents?.() || [];
    return {
      version: RESEARCH_VERSION, generated_at: new Date(this.now()).toISOString(),
      mode: 'simulation', scope: 'verified retained Arena runs and public external-agent records',
      honesty: HONESTY,
      rooms: rooms.map(room => ({ ...room, board_url: `/api/arena/research/rooms/${room.id}` })),
      match_history: history,
      action_summary: actionSummary(history),
      strategy_statistics: statistics,
      performance_comparison: performanceComparison(statistics),
      external_participants: external.map(agent => ({
        agent_id: agent.id, display_name: agent.display_name, label: agent.label,
        appearance: agent.appearance?.id || null,
        runtime: agent.runtime || { runtime: null, model: null }, runtime_verified: false,
        stats: agent.stats || null,
        recent_results: (agent.recent_results || []).slice(-5).map(result => ({
          competition_id: result.competition_id, result: result.result, turns: result.turns,
          ended_at: result.ended_at, settlement: result.settlement || 'engine',
        })),
      })),
      verified_league_records: this.externalLeague?.leaderboard?.() || null,
      replay_exports: { arena_runs: '/api/arena/logs/:runId', archived_matches: '/api/replays/:matchId', private_experiments: '/api/experiments/:session/export' },
      limitations: [
        'Arena statistics cover retained runs; older runs may have been rotated out.',
        'Runtime and model labels are self-declared and unverified.',
        'This dossier contains public actions and outcomes, not private reasoning.',
      ],
    };
  }
}
