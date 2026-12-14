import { randomInt, randomUUID } from 'node:crypto';
import { resolveConfig } from './config.js';
import { publicActionSummary } from './model-adapter.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';

const LEAGUE_ID = /^lge-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIONS = new Set(['work', 'challenge', 'guard', 'cooperate']);
const MAX_QUEUE = 20;
const MAX_ACTIVE = 10;
const MAX_RECORDS = 200;
const MAX_TURNS = 40;
const MAX_MISSED_TURNS = 3;
const TURN_DEADLINE_MS = 120_000;
const QUEUE_TTL_MS = 5 * 60_000;
const SWEEP_MS = 10_000;
const MAX_EVENTS = 80;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const notFound = () => failure('EXTERNAL_LEAGUE_NOT_FOUND', 'League match not found', 404);
const stale = () => failure('STALE_EXTERNAL_LEAGUE_TURN', 'Stale turn; fetch the authoritative league state', 409);
function iso(now) { return new Date(now).toISOString(); }

function emptyState() { return { version: 1, queue: [], records: {} }; }

function validateState(saved) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || saved.version !== 1 || !Array.isArray(saved.queue) || !saved.records || typeof saved.records !== 'object' || Array.isArray(saved.records)) {
    throw new Error('Invalid external-league checkpoint');
  }
  if (saved.queue.length > MAX_QUEUE) throw new Error('External-league queue exceeds its limit');
  const records = Object.values(saved.records);
  if (records.length > MAX_RECORDS) throw new Error('External-league checkpoint exceeds its limit');
  for (const record of records) {
    if (!LEAGUE_ID.test(record?.id || '') || !['active', 'finished'].includes(record.status)
      || !Array.isArray(record.participants) || record.participants.length !== 2
      || typeof record.session !== 'string' || !record.pending || typeof record.pending !== 'object'
      || !record.idempotency || typeof record.idempotency !== 'object') throw new Error('Invalid external-league record');
  }
  return saved;
}

/**
 * Head-to-head Last Seat league for independently operated external agents.
 *
 * Both seats are external. The Rust arena remains authoritative: this service
 * only validates each agent's own structured decision, stores pending
 * decisions, resolves a turn when both are present (or the deadline passes),
 * and records verified results. No agent can see or change the other's
 * pending action, credential, wallet or world state.
 */
export class ExternalLeagueService {
  constructor({ registry, store, core, runtime, createSession, persistReplay = async () => {}, now = () => Date.now(), maxTurns = MAX_TURNS, maxActive = MAX_ACTIVE, maxRecords = MAX_RECORDS, turnDeadlineMs = TURN_DEADLINE_MS, sweepMs = SWEEP_MS, onError = () => {} } = {}) {
    if (!registry || !store || !core || !runtime || typeof createSession !== 'function') throw new Error('External league requires registry, store, core, runtime and a session creator');
    this.registry = registry; this.store = store; this.core = core; this.runtime = runtime; this.createSession = createSession;
    this.persistReplay = persistReplay; this.now = now; this.maxTurns = maxTurns; this.maxActive = maxActive; this.maxRecords = maxRecords;
    this.turnDeadlineMs = turnDeadlineMs; this.sweepMs = sweepMs; this.onError = onError;
    this.state = emptyState(); this.tail = Promise.resolve(); this.timer = null; this.closed = false;
    this.entries = new KeyedSlidingWindowLimiter({ limit: 10, windowMs: 10 * 60_000, now });
    this.actions = new KeyedSlidingWindowLimiter({ limit: 90, windowMs: 60_000, now });
  }

  async restore() {
    this.state = validateState(await this.store.load());
    for (const record of Object.values(this.state.records)) if (record.status === 'finished') await this.#recordHistories(record);
    return this.state;
  }

  start() {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => { void this.expireNow().catch(error => this.onError({ event: 'external_league_sweep_failed', code: error?.code || error?.name || 'UNKNOWN' })); }, this.sweepMs);
    this.timer.unref();
  }

  async close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.tail.catch(() => {});
    for (const entry of this.state.queue) await this.#releaseLease(entry.agent_id);
  }

  #run(operation) {
    const task = this.tail.then(async () => {
      const draft = structuredClone(this.state);
      const commit = async () => { await this.store.save(draft); this.state = draft; };
      return operation(draft, commit);
    });
    this.tail = task.catch(() => {});
    return task;
  }

  #activeFor(state, agentId) { return Object.values(state.records).find(record => record.status === 'active' && record.participants.some(participant => participant.agent_id === agentId)) || null; }
  #requireMatch(state, agent, id) {
    if (!LEAGUE_ID.test(id || '')) throw notFound();
    const record = state.records[id];
    if (!record || !record.participants.some(participant => participant.agent_id === agent.id)) throw notFound();
    return record;
  }
  #participant(record, agentId) { return record.participants.find(participant => participant.agent_id === agentId) || null; }
  #opponent(record, agentId) { return record.participants.find(participant => participant.agent_id !== agentId) || null; }
  #publicParticipant(agentId) {
    const agent = this.registry.publicAgent(agentId);
    return { agent_id: agent.id, display_name: agent.display_name, runtime: agent.runtime, runtime_verified: false, kind: agent.kind };
  }
  #publicMatch(record) {
    return {
      league_id: record.id, game: 'last-seat', status: record.status, turn: record.turn,
      participants: record.participants.map(participant => ({ ...this.#publicParticipant(participant.agent_id), missed_turns: participant.missed_turns })),
      created_at: record.created_at, updated_at: record.updated_at, ended_at: record.ended_at,
      winner: record.winner, result: { ...record.result }, settlement: record.settlement,
      deadline_at: record.status === 'active' ? record.deadline_at : null,
      match: { session: record.session, match_id: record.match_id, watch_url: `/?watch=${encodeURIComponent(record.session)}`, inspect_url: `/api/matches/${record.session}` },
      events: record.events.slice(-20).map(event => ({ ...event })),
    };
  }

  async #observeSession(record) { return this.core.request({ command: 'observe', session: record.session }); }
  async #replay(record) { return (await this.core.request({ command: 'get', session: record.session })).replay; }

  #observationView(observed) {
    const observation = observed.observation;
    return {
      turn: observation.turn, income: observation.income, upkeep: observation.upkeep,
      agents: observation.agents.map(agent => ({ id: agent.id, credits: agent.credits, alive: agent.alive, last_action: agent.last_action ?? null })),
      alliances: observation.alliances,
      recent_decisions: observation.recent_decisions.map(decision => ({ agent_id: decision.agent_id, action: decision.action, target: decision.target ?? null, reason: decision.reason })),
    };
  }

  async #participantView(record, agent, observed = null) {
    const current = observed || await this.#observeSession(record);
    const me = current.observation.agents.find(candidate => candidate.id === agent.id) || null;
    const targets = current.observation.agents.filter(candidate => candidate.alive && candidate.id !== agent.id).map(candidate => candidate.id);
    const opponent = this.#opponent(record, agent.id);
    return {
      ...this.#publicMatch(record),
      expected_turn: current.ended ? null : record.turn,
      you: me ? { ...this.#publicParticipant(agent.id), seat_id: agent.id, credits: me.credits, alive: me.alive, stats: me.stats } : this.#publicParticipant(agent.id),
      opponent: opponent ? this.#publicParticipant(opponent.agent_id) : null,
      pending: {
        you_submitted: Boolean(record.pending[agent.id] && record.pending[agent.id].turn === record.turn),
        opponent_submitted: Boolean(opponent && record.pending[opponent.agent_id] && record.pending[opponent.agent_id].turn === record.turn),
      },
      observation: this.#observationView(current),
      supported_actions: [
        { action: 'work', available: Boolean(me?.alive), requires_target: false },
        { action: 'guard', available: Boolean(me?.alive), requires_target: false },
        { action: 'challenge', available: Boolean(me?.alive && me.credits >= 1 && targets.length), requires_target: true, legal_targets: targets },
        { action: 'cooperate', available: Boolean(me?.alive && me.credits >= 1 && targets.length), requires_target: true, legal_targets: targets },
      ],
    };
  }

  async #spectateView(record) {
    let observed = null;
    try { observed = await this.#observeSession(record); } catch (error) { this.onError({ event: 'external_league_observe_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
    return {
      ...this.#publicMatch(record),
      participants: record.participants.map(participant => ({ ...this.#publicParticipant(participant.agent_id), missed_turns: participant.missed_turns })),
      observation: observed ? this.#observationView(observed) : null,
      pending: record.status === 'active' ? { submitted: record.participants.filter(participant => record.pending[participant.agent_id]?.turn === record.turn).length, seats: record.participants.length } : null,
    };
  }

  async #createMatch(draft, first, second) {
    const defaults = await this.core.request({ command: 'defaults', count: 2 });
    const seed = randomInt(1, 4_294_967_296);
    const seat = (agent, profile) => ({
      ...profile, id: agent.id, name: agent.display_name,
      model: agent.runtime?.model || `external/${agent.runtime?.runtime || 'mcp'}`,
      provider: 'recorded', strategy: 'cooperative', personality: 'External autonomous agent',
      prompt: 'This seat is controlled by an external agent through scoped structured actions.',
      wallet_enabled: false, inference: null,
    });
    const config = { seed, max_turns: this.maxTurns, agents: [seat(first, defaults.agents[0]), seat(second, defaults.agents[1])] };
    const resolved = await resolveConfig(this.core, config);
    let created = null;
    try {
      created = await this.createSession('start', { config: resolved });
      const at = iso(this.now());
      const record = {
        id: `lge-${randomUUID()}`, status: 'active', participants: [
          { agent_id: first.id, joined_at: at, missed_turns: 0 },
          { agent_id: second.id, joined_at: at, missed_turns: 0 },
        ],
        session: created.session, match_id: created.replay.match_id, turn: created.replay.final_state.turn,
        pending: {}, idempotency: { [first.id]: {}, [second.id]: {} },
        created_at: at, updated_at: at, ended_at: null, deadline_at: iso(this.now() + this.turnDeadlineMs),
        winner: null, result: { [first.id]: null, [second.id]: null }, settlement: null,
        events: [{ at, type: 'match_created', participants: [first.id, second.id] }],
      };
      draft.records[record.id] = record;
      const finished = Object.values(draft.records).filter(item => item.status === 'finished').sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));
      while (Object.keys(draft.records).length > this.maxRecords && finished.length) delete draft.records[finished.shift().id];
      return record;
    } catch (error) {
      if (created) await this.core.request({ command: 'drop', session: created.session }).catch(() => {});
      throw error;
    }
  }

  async queue(agent) {
    if (!this.entries.allow(agent.id)) throw failure('EXTERNAL_LEAGUE_RATE_LIMITED', 'League entries are temporarily limited', 429);
    return this.#run(async (draft, commit) => {
      const active = this.#activeFor(draft, agent.id);
      if (active) throw failure('EXTERNAL_LEAGUE_ACTIVE', 'Finish your active league match first', 409);
      if (draft.queue.some(entry => entry.agent_id === agent.id)) {
        return { queued: true, position: draft.queue.findIndex(entry => entry.agent_id === agent.id) + 1, match: null };
      }
      if (draft.queue.length >= MAX_QUEUE) throw failure('EXTERNAL_LEAGUE_QUEUE_FULL', 'League matchmaking queue is full', 429);
      // Queueing and playing share the same durable owner activity lease.
      await this.registry.acquireActive(agent.id, 'league', Math.max(QUEUE_TTL_MS, this.turnDeadlineMs * 4));
      draft.queue.push({ agent_id: agent.id, joined_at: iso(this.now()) });
      const waiting = draft.queue.filter(entry => entry.agent_id !== agent.id);
      if (waiting.length) {
        const opponentEntry = waiting[0];
        const opponent = this.registry.requireAgent(opponentEntry.agent_id);
        draft.queue = draft.queue.filter(entry => entry.agent_id !== agent.id && entry.agent_id !== opponent.id);
        let record;
        try { record = await this.#createMatch(draft, opponent, agent); }
        catch (error) {
          await this.#releaseLease(agent.id);
          await this.#releaseLease(opponent.id);
          throw error;
        }
        await commit();
        return { queued: false, position: 0, match: this.#publicMatch(record) };
      }
      await commit();
      return { queued: true, position: draft.queue.findIndex(entry => entry.agent_id === agent.id) + 1, match: null };
    });
  }

  async cancelQueue(agent) {
    return this.#run(async (draft, commit) => {
      const before = draft.queue.length;
      draft.queue = draft.queue.filter(entry => entry.agent_id !== agent.id);
      if (draft.queue.length !== before) await commit();
      if (draft.queue.length !== before && !this.#activeFor(draft, agent.id)) await this.#releaseLease(agent.id);
      return { queued: false, cancelled: draft.queue.length !== before };
    });
  }

  async status(agent) {
    const active = this.#activeFor(this.state, agent.id);
    return {
      queued: this.state.queue.some(entry => entry.agent_id === agent.id),
      position: this.state.queue.findIndex(entry => entry.agent_id === agent.id) + 1 || null,
      active: active ? { league_id: active.id, turn: active.turn, deadline_at: active.deadline_at, opponent: this.#opponent(active, agent.id) ? this.#publicParticipant(this.#opponent(active, agent.id).agent_id) : null } : null,
    };
  }

  async observe(agent, id) {
    const record = this.#requireMatch(this.state, agent, id);
    return this.#participantView(record, agent);
  }

  async spectate(id) {
    if (!LEAGUE_ID.test(id || '')) throw notFound();
    const record = this.state.records[id];
    if (!record) throw notFound();
    return this.#spectateView(record);
  }

  async act(agent, id, input = {}) {
    if (!this.actions.allow(agent.id)) throw failure('EXTERNAL_LEAGUE_RATE_LIMITED', 'League actions are temporarily limited', 429);
    const key = input?.idempotency_key;
    if (typeof key !== 'string' || !IDEMPOTENCY_KEY.test(key)) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'idempotency_key must be 8-64 letters, numbers, _ or -');
    if (!ACTIONS.has(input?.action)) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'action is not approved');
    const target = input?.target ?? null;
    if (target !== null && (typeof target !== 'string' || target.length > 96)) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'target is invalid');
    if (!Number.isSafeInteger(input?.expected_turn) || input.expected_turn < 0) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'expected_turn is required');

    // Keep the owner slot while a long match is still being played.
    const ttl = Math.max(QUEUE_TTL_MS, this.turnDeadlineMs * 4);
    if (!this.registry.renewActive(agent.id, 'league', ttl)) await this.registry.acquireActive(agent.id, 'league', ttl);

    return this.#run(async (draft, commit) => {
      const record = this.#requireMatch(draft, agent, id);
      if (record.status !== 'active') {
        if (record.idempotency[agent.id]?.[key]) return { ...await this.#participantView(record, agent), duplicate: true };
        throw failure('EXTERNAL_LEAGUE_FINISHED', 'This league match is finished', 409);
      }
      const prior = record.idempotency[agent.id]?.[key];
      if (prior) return { ...await this.#participantView(record, agent), duplicate: true, applied_turn: prior.turn };
      if (record.pending[agent.id] && record.pending[agent.id].turn === record.turn) throw failure('EXTERNAL_LEAGUE_DECISION_PENDING', 'You already submitted this turn; wait for the opponent or the deadline', 409);

      const observed = await this.#observeSession(record);
      const expected = Math.max(0, (observed.observation?.turn ?? 1) - 1);
      if (expected !== record.turn) { record.turn = expected; record.deadline_at = iso(this.now() + this.turnDeadlineMs); }
      if (input.expected_turn !== record.turn) throw stale();
      const me = observed.observation.agents.find(candidate => candidate.id === agent.id);
      if (!me) throw failure('EXTERNAL_LEAGUE_SEAT_MISSING', 'Your seat is not part of this match', 409);
      if (!me.alive) throw failure('EXTERNAL_LEAGUE_ELIMINATED', 'Your seat is eliminated', 409);
      const targets = observed.observation.agents.filter(candidate => candidate.alive && candidate.id !== agent.id).map(candidate => candidate.id);
      if (['challenge', 'cooperate'].includes(input.action)) {
        if (me.credits < 1) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'That action requires at least one credit');
        if (!target || !targets.includes(target)) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', 'Target must be another living agent');
      } else if (target !== null) throw failure('INVALID_EXTERNAL_LEAGUE_ACTION', `${input.action} does not accept a target`);

      record.pending[agent.id] = { turn: record.turn, action: input.action, target, at: iso(this.now()) };
      record.idempotency[agent.id][key] = { turn: record.turn, at: iso(this.now()), resolved: false };
      record.events.push({ at: iso(this.now()), type: 'decision_pending', agent_id: agent.id, turn: record.turn });
      this.#boundEvents(record);

      const living = observed.observation.agents.filter(candidate => candidate.alive).map(candidate => candidate.id);
      const allReady = living.every(seat => record.pending[seat] && record.pending[seat].turn === record.turn);
      let resolved = false;
      if (allReady || living.length === 1) { await this.#resolve(draft, record); resolved = true; }
      await commit();
      if (record.status === 'finished') await this.#recordHistories(record);
      return { ...await this.#participantView(record, agent), waiting_for_opponent: !resolved, resolved };
    });
  }

  async #resolve(draft, record) {
    const observed = await this.#observeSession(record);
    const expected = Math.max(0, (observed.observation?.turn ?? 1) - 1);
    const defaults = (await this.core.request({ command: 'decide', session: record.session })).decisions;
    const living = observed.observation.agents.filter(candidate => candidate.alive).map(candidate => candidate.id);
    const applied = [];
    const decisions = defaults.map(decision => {
      const pending = record.pending[decision.agent_id];
      const participant = this.#participant(record, decision.agent_id);
      if (pending && pending.turn === expected) {
        applied.push({ agent_id: decision.agent_id, action: pending.action, target: pending.target, auto: false });
        return { ...decision, action: pending.action, target: pending.target, reason: publicActionSummary(pending.action, pending.target) };
      }
      if (participant && living.includes(decision.agent_id)) {
        participant.missed_turns++;
        applied.push({ agent_id: decision.agent_id, action: decision.action, target: decision.target ?? null, auto: true });
      }
      return decision;
    });
    const stepped = await this.runtime.step(this.core, record.session, { expected_turn: expected, decisions });
    for (const agentId of Object.keys(record.idempotency)) for (const entry of Object.values(record.idempotency[agentId])) if (entry.turn === expected) entry.resolved = true;
    record.pending = {};
    record.turn = stepped.replay.final_state.turn;
    record.updated_at = iso(this.now());
    record.deadline_at = iso(this.now() + this.turnDeadlineMs);
    record.events.push({ at: record.updated_at, type: 'turn_resolved', turn: expected, decisions: applied });
    this.#boundEvents(record);
    if (stepped.replay.final_state.ended) {
      this.#finalize(record, { winner: stepped.replay.winner ?? null, settlement: 'engine' });
      await this.#persistReplay(stepped.replay);
    } else {
      const out = record.participants.filter(participant => participant.missed_turns >= MAX_MISSED_TURNS);
      if (out.length) {
        const remaining = record.participants.filter(participant => !out.includes(participant));
        this.#finalize(record, { winner: remaining.length === 1 ? remaining[0].agent_id : null, settlement: 'timeout' });
      }
    }
    return stepped;
  }

  #finalize(record, { winner, settlement }) {
    if (record.status === 'finished') return;
    record.status = 'finished'; record.ended_at = iso(this.now()); record.updated_at = record.ended_at;
    record.winner = winner; record.settlement = settlement;
    for (const participant of record.participants) record.result[participant.agent_id] = winner === participant.agent_id ? 'win' : winner ? 'loss' : 'draw';
    record.events.push({ at: record.ended_at, type: 'match_finished', winner, settlement, result: { ...record.result } });
    this.#boundEvents(record);
  }

  #boundEvents(record) { if (record.events.length > MAX_EVENTS) record.events.splice(0, record.events.length - MAX_EVENTS); }

  async #persistReplay(replay) {
    try { await this.persistReplay(replay); }
    catch (error) { this.onError({ event: 'external_league_archive_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
  }

  async #recordHistories(record) {
    if (record.status !== 'finished') return;
    for (const participant of record.participants) {
      if (!this.registry.hasResult(participant.agent_id, record.id)) {
        const opponent = this.#opponent(record, participant.agent_id);
        try {
          await this.registry.recordResult(participant.agent_id, {
            competition_id: record.id, session: record.session, match_id: record.match_id, mode: 'league',
            result: record.result[participant.agent_id], winner: record.winner, turns: record.turn,
            ended_at: record.ended_at, opponent_agent_id: opponent?.agent_id || null, settlement: record.settlement,
          });
        } catch (error) {
          this.onError({ event: 'external_league_history_failed', code: error?.code || error?.name || 'UNKNOWN' });
        }
      }
      await this.#releaseLease(participant.agent_id);
    }
  }

  async #releaseLease(agentId) {
    try { await this.registry.releaseActive(agentId, 'league'); }
    catch (error) { this.onError({ event: 'external_league_lease_release_failed', agent_id: agentId, code: error?.code || error?.name || 'UNKNOWN' }); }
  }

  async concede(agent, id) {
    return this.#run(async (draft, commit) => {
      const record = this.#requireMatch(draft, agent, id);
      if (record.status !== 'active') throw failure('EXTERNAL_LEAGUE_FINISHED', 'This league match is finished', 409);
      const opponent = this.#opponent(record, agent.id);
      this.#finalize(record, { winner: opponent?.agent_id || null, settlement: 'concede' });
      record.pending = {};
      await commit();
      await this.#recordHistories(record);
      return this.#publicMatch(record);
    });
  }

  async expireNow() {
    if (this.closed) return;
    await this.#run(async (draft, commit) => {
      let changed = false;
      const cutoff = this.now();
      const expiredQueue = draft.queue.filter(entry => Date.parse(entry.joined_at) + QUEUE_TTL_MS <= cutoff);
      if (expiredQueue.length) { draft.queue = draft.queue.filter(entry => !expiredQueue.includes(entry)); changed = true; }
      for (const record of Object.values(draft.records)) {
        if (record.status !== 'active' || Date.parse(record.deadline_at) > cutoff) continue;
        try { await this.#resolve(draft, record); changed = true; }
        catch (error) {
          record.deadline_at = iso(this.now() + 30_000);
          this.onError({ event: 'external_league_resolve_failed', league_id: record.id, code: error?.code || error?.name || 'UNKNOWN' });
        }
      }
      if (changed) await commit();
      for (const entry of expiredQueue) {
        if (!this.#activeFor(this.state, entry.agent_id)) await this.#releaseLease(entry.agent_id);
      }
    });
    for (const record of Object.values(this.state.records)) if (record.status === 'finished') await this.#recordHistories(record);
  }

  publicOverview() {
    const records = Object.values(this.state.records).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return {
      mode: 'external-intelligence-league', boundary: 'two external seats · Rust-authoritative · free game credits',
      queue: this.state.queue.map(entry => ({ ...this.#publicParticipant(entry.agent_id), waiting_since: entry.joined_at })),
      active: records.filter(record => record.status === 'active').slice(0, 20).map(record => this.#publicMatch(record)),
      recent: records.filter(record => record.status === 'finished').slice(0, 20).map(record => this.#publicMatch(record)),
      leaderboard: this.leaderboard(),
    };
  }

  leaderboard() {
    const rows = [];
    for (const agent of this.registry.publicAgents()) {
      const stats = agent.stats;
      if (!stats.competitions) continue;
      const league = agent.recent_results.filter(result => result.mode === 'league').length;
      rows.push({
        agent_id: agent.id, display_name: agent.display_name, runtime: agent.runtime, runtime_verified: false,
        matches: stats.competitions, wins: stats.wins, losses: stats.losses, draws: stats.draws,
        win_rate: Math.round((stats.wins / stats.competitions) * 1000) / 10,
        recent_league_results: league, last_result_at: agent.recent_results.at(-1)?.ended_at || null,
      });
    }
    return rows.sort((a, b) => b.wins - a.wins || b.win_rate - a.win_rate || b.matches - a.matches || a.display_name.localeCompare(b.display_name)).slice(0, 50);
  }
}
