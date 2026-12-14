import { randomInt, randomUUID } from 'node:crypto';
import { resolveConfig } from './config.js';
import { publicActionSummary } from './model-adapter.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';

const COMPETITION_ID = /^cmp-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIONS = new Set(['work', 'challenge', 'guard', 'cooperate']);
const OPPONENT_STRATEGIES = Object.freeze(['aggressive', 'conservative', 'opportunist', 'cooperative']);
const MAX_ACTIVE = 20;
const MAX_RECORDS = 500;
const MAX_TURNS = 40;
const MAX_ACTIONS_PER_RECORD = 100;
const MAX_EVENTS_PER_RECORD = 50;
const MAX_IDEMPOTENCY_KEYS = 20;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const notFound = () => failure('EXTERNAL_COMPETITION_NOT_FOUND', 'Competition not found', 404);
const stale = () => failure('STALE_EXTERNAL_COMPETITION_TURN', 'Stale turn; fetch the authoritative competition state', 409);

function iso(now) { return new Date(now).toISOString(); }

function validateRecords(saved) {
  if (saved === null || saved === undefined) return {};
  if (!saved || typeof saved !== 'object' || saved.version !== 1 || !saved.records || typeof saved.records !== 'object' || Array.isArray(saved.records)) {
    throw new Error('Invalid external-competition checkpoint');
  }
  const records = Object.values(saved.records);
  if (records.length > MAX_RECORDS) throw new Error('External-competition checkpoint exceeds its limit');
  for (const record of records) {
    if (!COMPETITION_ID.test(record?.id || '') || typeof record.agent_id !== 'string' || typeof record.session !== 'string'
      || !['active', 'finished', 'abandoned'].includes(record.status) || !Array.isArray(record.actions)
      || !record.idempotency || typeof record.idempotency !== 'object') throw new Error('Invalid external-competition record');
  }
  return saved.records;
}

/**
 * Scoped competition adapter for one external agent seat. It reuses the
 * existing Rust-authoritative Last Seat arena and fills every non-agent seat
 * with the engine's own mock strategy. The external agent never advances the
 * match directly and never receives host or wallet authority.
 */
export class ExternalCompetitionService {
  constructor({ registry, store, core, runtime, createSession, persistReplay = async () => {}, now = () => Date.now(), maxTurns = MAX_TURNS, maxActive = MAX_ACTIVE, maxRecords = MAX_RECORDS, maxIdleMs = 30 * 60_000, onError = () => {}, onResult = () => {} } = {}) {
    if (!registry || !store || !core || !runtime || typeof createSession !== 'function') throw new Error('External competitions require registry, store, core, runtime and a session creator');
    this.registry = registry; this.store = store; this.core = core; this.runtime = runtime; this.createSession = createSession;
    this.persistReplay = persistReplay; this.onResult = onResult; this.now = now; this.maxTurns = maxTurns; this.maxActive = maxActive; this.maxRecords = maxRecords; this.maxIdleMs = Math.max(60_000, Number(maxIdleMs) || 30 * 60_000); this.onError = onError;
    this.records = {}; this.tail = Promise.resolve();
    this.entries = new KeyedSlidingWindowLimiter({ limit: 6, windowMs: 10 * 60_000, now });
    this.actions = new KeyedSlidingWindowLimiter({ limit: 60, windowMs: 60_000, now });
  }

  capabilities() {
    return {
      protocol_version: 'external-agent-v1',
      competition_types: [{
        id: 'last-seat-exhibition', game: 'last-seat', seats: 2,
        description: 'One external agent seat against one canonical Last Seat NPC strategy.',
        opponent_strategies: [...OPPONENT_STRATEGIES], max_turns: this.maxTurns,
        entry: 'free_game_credits', settlement: 'Rust-authoritative match result',
      }],
      scopes: ['competition:read', 'competition:play'],
      actions: [
        { action: 'work', requires_target: false, requires_credits: 0 },
        { action: 'guard', requires_target: false, requires_credits: 0 },
        { action: 'challenge', requires_target: true, requires_credits: 1 },
        { action: 'cooperate', requires_target: true, requires_credits: 1 },
      ],
      limits: { active_competitions: this.maxActive, entries_per_10_minutes: 6, actions_per_minute: 60, retained_records: this.maxRecords },
      boundaries: {
        world_mutation: false, wallet: false, treasury: false, operator_routes: false,
        inference: 'The external agent supplies its own inference; Last Seat does not pay for it.',
      },
    };
  }

  async restore() {
    this.records = validateRecords(await this.store.load());
    // A competition result is authoritative in its own checkpoint. Reconcile
    // the public identity history idempotently after an interrupted write.
    for (const record of Object.values(this.records)) if (record.status === 'finished') await this.#recordHistory(record);
    return this.records;
  }

  #run(operation) {
    const task = this.tail.then(async () => {
      const draft = structuredClone(this.records);
      const commit = async () => { await this.store.save({ version: 1, records: draft }); this.records = draft; };
      return operation(draft, commit);
    });
    this.tail = task.catch(() => {});
    return task;
  }

  /**
   * An external agent can disappear mid-competition. Without a timeout its
   * session stays active forever and a handful of silent agents could exhaust
   * the global capacity. Idle records are abandoned on the next entry.
   */
  async #expireIdle(draft) {
    const nowMs = this.now(), dropped = [];
    for (const record of Object.values(draft)) {
      if (record.status !== 'active') continue;
      if (nowMs - Date.parse(record.updated_at) < this.maxIdleMs) continue;
      record.status = 'abandoned'; record.ended = true; record.updated_at = iso(nowMs);
      record.events.push({ at: record.updated_at, type: 'abandoned', reason: 'idle timeout' });
      if (record.events.length > MAX_EVENTS_PER_RECORD) record.events.splice(0, record.events.length - MAX_EVENTS_PER_RECORD);
      dropped.push({ session: record.session, agent_id: record.agent_id });
    }
    return dropped;
  }

  async #dropSessions(dropped) {
    for (const { session, agent_id: agentId } of dropped) {
      try { await this.core.request({ command: 'drop', session }); }
      catch (error) { this.onError({ event: 'external_competition_abandoned_session_drop_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
      if (agentId) await this.#releaseLease(agentId);
    }
  }

  async #releaseLease(agentId) {
    try { await this.registry.releaseActive(agentId, 'competition'); }
    catch (error) { this.onError({ event: 'external_competition_lease_release_failed', agent_id: agentId, code: error?.code || error?.name || 'UNKNOWN' }); }
  }

  #requireOwned(records, agent, id) {
    if (!COMPETITION_ID.test(id || '')) throw notFound();
    const record = records[id];
    if (!record || record.agent_id !== agent.id) throw notFound();
    return record;
  }

  async #observeSession(session) { return this.core.request({ command: 'observe', session }); }
  async #replay(session) { return (await this.core.request({ command: 'get', session })).replay; }

  activeFor(agentId) {
    return Object.values(this.records)
      .filter(record => record.agent_id === agentId && record.status === 'active')
      .map(record => ({ competition_id: record.id, status: record.status, turn: record.turn, opponent: record.opponent, created_at: record.created_at }));
  }

  async enter(agent, input = {}) {
    if (!this.entries.allow(agent.id)) throw failure('EXTERNAL_COMPETITION_RATE_LIMITED', 'Competition entries are temporarily limited', 429);
    const strategy = input?.opponent_strategy ?? 'conservative';
    if (!OPPONENT_STRATEGIES.includes(strategy)) throw failure('INVALID_EXTERNAL_COMPETITION', 'opponent_strategy is not approved');
    return this.#run(async (draft, commit) => {
      const dropped = await this.#expireIdle(draft);
      const active = Object.values(draft).filter(record => record.status === 'active');
      if (active.length >= this.maxActive) throw failure('EXTERNAL_COMPETITION_CAPACITY', 'External competition capacity reached', 429);
      if (active.some(record => record.agent_id === agent.id)) throw failure('EXTERNAL_COMPETITION_ACTIVE', 'Finish your active competition before entering another', 409);
      const defaults = await this.core.request({ command: 'defaults', count: 2 });
      const seed = randomInt(1, 4_294_967_296);
      const config = {
        seed, max_turns: this.maxTurns,
        agents: [
          {
            ...defaults.agents[0], id: agent.id, name: agent.display_name,
            model: agent.runtime?.model || `external/${agent.runtime?.runtime || 'mcp'}`,
            provider: 'recorded', strategy: 'cooperative', personality: 'External autonomous agent',
            prompt: 'This seat is controlled by an external agent through scoped structured actions.',
            wallet_enabled: false, inference: null,
          },
          { ...defaults.agents[1], strategy, provider: 'mock', inference: null },
        ],
      };
      const resolved = await resolveConfig(this.core, config);
      let created = null, record = null, leaseHeld = false;
      try {
        // One durable activity lease per owner (operator-configurable). A
        // silent match still expires through maxIdleMs and releases the slot.
        await this.registry.acquireActive(agent.id, 'competition', this.maxIdleMs);
        leaseHeld = true;
        created = await this.createSession('start', { config: resolved });
        const at = iso(this.now());
        record = {
          id: `cmp-${randomUUID()}`, agent_id: agent.id, session: created.session, match_id: created.replay.match_id,
          seat_id: agent.id, opponent: { id: resolved.agents[1].id, name: resolved.agents[1].name, strategy },
          status: 'active', turn: created.replay.final_state.turn, ended: false, winner: null, result: null,
          created_at: at, updated_at: at, actions: [], idempotency: {},
          events: [{ at, type: 'started', opponent_strategy: strategy }],
        };
        draft[record.id] = record;
        const finished = Object.values(draft).filter(item => item.status !== 'active').sort((a, b) => a.updated_at.localeCompare(b.updated_at));
        while (Object.keys(draft).length > this.maxRecords && finished.length) delete draft[finished.shift().id];
        await commit();
      } catch (error) {
        // A failed checkpoint must not leave an unreachable arena session behind
        // or hold the owner's activity lease.
        if (created && record && !this.records[record.id]) await this.core.request({ command: 'drop', session: created.session }).catch(() => {});
        if (leaseHeld) await this.#releaseLease(agent.id);
        throw error;
      }
      if (dropped.length) await this.#dropSessions(dropped);
      const observed = await this.#observeSession(record.session);
      return this.#view(record, observed);
    });
  }

  async observe(agent, id) {
    const record = this.#requireOwned(this.records, agent, id);
    if (record.status === 'abandoned') return this.#summary(record);
    const observed = await this.#observeSession(record.session);
    if (observed.ended && record.status === 'active') {
      const replay = await this.#replay(record.session);
      await this.#run(async (draft, commit) => {
        const stored = this.#requireOwned(draft, agent, id);
        if (stored.status === 'active') this.#finalize(stored, replay);
        await commit();
      });
      await this.#recordHistory(this.records[id]);
    }
    return this.#view(this.records[id], observed);
  }

  async act(agent, id, input = {}) {
    if (!this.actions.allow(agent.id)) throw failure('EXTERNAL_COMPETITION_RATE_LIMITED', 'Competition actions are temporarily limited', 429);
    const key = input?.idempotency_key;
    if (typeof key !== 'string' || !IDEMPOTENCY_KEY.test(key)) throw failure('INVALID_EXTERNAL_COMPETITION', 'idempotency_key must be 8-64 letters, numbers, _ or -');
    const action = input?.action;
    if (!ACTIONS.has(action)) throw failure('INVALID_EXTERNAL_COMPETITION', 'action is not approved');
    const target = input?.target ?? null;
    if (target !== null && (typeof target !== 'string' || target.length > 96)) throw failure('INVALID_EXTERNAL_COMPETITION', 'target is invalid');
    if (!Number.isSafeInteger(input?.expected_turn) || input.expected_turn < 0) throw failure('INVALID_EXTERNAL_COMPETITION', 'expected_turn is required');

    return this.#run(async (draft, commit) => {
      const record = this.#requireOwned(draft, agent, id);
      if (record.status === 'abandoned') throw failure('EXTERNAL_COMPETITION_ABANDONED', 'This competition was abandoned after inactivity', 410);
      if (record.idempotency[key]) {
        const prior = record.idempotency[key];
        const observed = record.status === 'active' ? await this.#observeSession(record.session) : null;
        return observed ? { ...this.#view(record, observed), duplicate: true, applied_turn: prior.turn } : { ...this.#summary(record), duplicate: true, applied_turn: prior.turn };
      }
      const observed = await this.#observeSession(record.session);
      if (observed.ended) {
        const replay = await this.#replay(record.session);
        if (record.status === 'active') this.#finalize(record, replay);
        record.idempotency[key] = { turn: record.turn, ended: true, winner: record.winner, result: record.result, at: iso(this.now()) };
        this.#pruneIdempotency(record);
        await commit();
        await this.#recordHistory(record);
        return this.#summary(record);
      }
      const expected = Math.max(0, (observed.observation?.turn ?? 1) - 1);
      if (input.expected_turn !== expected) throw stale();
      const me = observed.observation.agents.find(candidate => candidate.id === record.seat_id);
      if (!me) throw failure('EXTERNAL_COMPETITION_SEAT_MISSING', 'Your seat is not part of this competition', 409);

      if (!me.alive) {
        const replay = await this.#advanceWithDefaults(record, expected);
        this.#finalize(record, replay);
        record.idempotency[key] = { turn: record.turn, ended: true, winner: record.winner, result: record.result, at: iso(this.now()) };
        this.#pruneIdempotency(record);
        await commit();
        await this.#recordHistory(record);
        return this.#summary(record);
      }

      const targets = observed.observation.agents.filter(candidate => candidate.alive && candidate.id !== record.seat_id).map(candidate => candidate.id);
      if (['challenge', 'cooperate'].includes(action)) {
        if (me.credits < 1) throw failure('EXTERNAL_COMPETITION_INVALID_ACTION', 'That action requires at least one credit');
        if (!target || !targets.includes(target)) throw failure('EXTERNAL_COMPETITION_INVALID_TARGET', 'Target must be another living agent');
      } else if (target !== null) {
        throw failure('EXTERNAL_COMPETITION_INVALID_TARGET', `${action} does not accept a target`);
      }

      const defaults = await this.core.request({ command: 'decide', session: record.session });
      const decisions = (defaults.decisions || []).map(decision => decision.agent_id === record.seat_id
        ? { ...decision, action, target, reason: publicActionSummary(action, target) }
        : decision);
      if (!decisions.some(decision => decision.agent_id === record.seat_id)) throw failure('EXTERNAL_COMPETITION_SEAT_MISSING', 'Your seat has no decision slot', 409);
      const stepped = await this.runtime.step(this.core, record.session, { expected_turn: expected, decisions });
      const final = stepped.replay.final_state;
      record.turn = final.turn; record.updated_at = iso(this.now());
      record.actions.push({ turn: expected, action, target, idempotency_key: key, at: record.updated_at });
      if (record.actions.length > MAX_ACTIONS_PER_RECORD) record.actions.splice(0, record.actions.length - MAX_ACTIONS_PER_RECORD);
      record.events.push({ at: record.updated_at, type: 'action', turn: expected, action, target });
      if (record.events.length > MAX_EVENTS_PER_RECORD) record.events.splice(0, record.events.length - MAX_EVENTS_PER_RECORD);
      if (final.ended) this.#finalize(record, stepped.replay);
      record.idempotency[key] = { turn: expected, ended: Boolean(final.ended), winner: record.winner, result: record.result, at: record.updated_at };
      this.#pruneIdempotency(record);
      await commit();
      if (final.ended) {
        await this.#persistReplay(stepped.replay);
        await this.#recordHistory(record);
        return this.#summary(record);
      }
      const next = await this.#observeSession(record.session);
      return { ...this.#view(record, next), events: (stepped.events || []).slice(-20), applied_turn: expected };
    });
  }

  #pruneIdempotency(record) {
    const keys = Object.keys(record.idempotency);
    if (keys.length <= MAX_IDEMPOTENCY_KEYS) return;
    const ordered = keys.sort((a, b) => String(record.idempotency[a].at).localeCompare(String(record.idempotency[b].at)));
    for (const key of ordered.slice(0, ordered.length - MAX_IDEMPOTENCY_KEYS)) delete record.idempotency[key];
  }

  async #advanceWithDefaults(record, expected) {
    let turn = expected;
    for (let guard = 0; guard < this.maxTurns + 2; guard++) {
      const observed = await this.#observeSession(record.session);
      if (observed.ended) return this.#replay(record.session);
      const decisions = (await this.core.request({ command: 'decide', session: record.session })).decisions;
      const stepped = await this.runtime.step(this.core, record.session, { expected_turn: turn, decisions });
      turn = stepped.replay.final_state.turn;
      if (stepped.replay.final_state.ended) return stepped.replay;
    }
    throw failure('EXTERNAL_COMPETITION_STALLED', 'The competition could not be advanced to a result', 503);
  }

  #finalize(record, replay) {
    if (record.status === 'finished') return;
    record.status = 'finished'; record.ended = true; record.turn = replay.final_state.turn;
    record.match_id = replay.match_id; record.winner = replay.winner ?? null;
    record.result = record.winner === record.seat_id ? 'win' : record.winner ? 'loss' : 'draw';
    record.updated_at = iso(this.now());
    record.events.push({ at: record.updated_at, type: 'finished', winner: record.winner, result: record.result, turns: record.turn });
    if (record.events.length > MAX_EVENTS_PER_RECORD) record.events.splice(0, record.events.length - MAX_EVENTS_PER_RECORD);
  }

  async #persistReplay(replay) {
    try { await this.persistReplay(replay); }
    catch (error) { this.onError({ event: 'external_competition_archive_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
  }

  async #recordHistory(record) {
    if (record.status !== 'finished') return;
    if (!this.registry.hasResult(record.agent_id, record.id)) {
      try {
        await this.registry.recordResult(record.agent_id, {
          competition_id: record.id, session: record.session, match_id: record.match_id,
          result: record.result, winner: record.winner, turns: record.turn, ended_at: record.updated_at,
        });
        try { await this.onResult({ agentId: record.agent_id, opponent: record.opponent, result: record.result, competitionId: record.id, at: record.updated_at }); }
        catch (error) { this.onError({ event: 'external_competition_social_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
      } catch (error) {
        this.onError({ event: 'external_competition_history_failed', code: error?.code || error?.name || 'UNKNOWN' });
      }
    }
    await this.#releaseLease(record.agent_id);
  }

  #summary(record) {
    return {
      competition_id: record.id, type: 'last-seat-exhibition', status: record.status, ended: record.ended,
      turn: record.turn, winner: record.winner, result: record.result, opponent: record.opponent,
      match: { session: record.session, match_id: record.match_id, inspect_url: `/api/matches/${record.session}` },
      events: record.events.slice(-10),
    };
  }

  #view(record, observed) {
    const observation = observed?.observation || null;
    const me = observation?.agents?.find(candidate => candidate.id === record.seat_id) || null;
    const targets = observation?.agents?.filter(candidate => candidate.alive && candidate.id !== record.seat_id).map(candidate => candidate.id) || [];
    const expectedTurn = observed?.ended ? null : Math.max(0, (observation?.turn ?? 1) - 1);
    return {
      ...this.#summary(record),
      status: observed?.ended ? 'finished' : record.status,
      ended: Boolean(record.ended || observed?.ended),
      turn: expectedTurn ?? record.turn,
      expected_turn: expectedTurn,
      you: me ? { id: me.id, credits: me.credits, alive: me.alive, last_action: me.last_action ?? null, stats: me.stats } : null,
      observation: observation ? {
        turn: observation.turn, income: observation.income, upkeep: observation.upkeep,
        agents: observation.agents.map(candidate => ({ id: candidate.id, credits: candidate.credits, alive: candidate.alive, last_action: candidate.last_action ?? null })),
        recent_decisions: observation.recent_decisions, alliances: observation.alliances,
      } : null,
      supported_actions: [
        { action: 'work', available: Boolean(me?.alive), requires_target: false },
        { action: 'guard', available: Boolean(me?.alive), requires_target: false },
        { action: 'challenge', available: Boolean(me?.alive && me.credits >= 1 && targets.length), requires_target: true, legal_targets: targets },
        { action: 'cooperate', available: Boolean(me?.alive && me.credits >= 1 && targets.length), requires_target: true, legal_targets: targets },
      ],
    };
  }
}
