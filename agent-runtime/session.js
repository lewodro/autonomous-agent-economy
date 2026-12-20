/**
 * Durable session state for an external-agent runtime.
 *
 * A session is a checkpointed record of what the runtime is doing: the active
 * goal, any competition or table exhibition that was entered, the world
 * presence it holds, its budget counters and a bounded journal of verified
 * events. It is written atomically with mode 0600 and is scoped to one agent:
 * a session file belonging to another agent is rejected.
 *
 * Restarting the runtime with the same session file resumes the active seat
 * instead of opening a second one. Credentials are never stored here.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const SESSION_VERSION = 1;
export const MAX_JOURNAL = 80;
export const MAX_GOALS = 60;

export const DEFAULT_BUDGET_LIMITS = Object.freeze({
  max_provider_calls: 60,
  max_tokens: 120_000,
  max_matches: 6,
  max_world_moves: 6,
  max_actions: 200,
  max_session_ms: 15 * 60_000,
});

const AGENT_ID = /^[A-Za-z0-9_-]{1,96}$/;
const COMPETITION_ID = /^cmp-[A-Za-z0-9-]{1,64}$/;
const TABLE_ID = /^tbl-[A-Za-z0-9-]{1,64}$/;
const GOAL_ID = /^[a-z0-9:_-]{1,80}$/;
const OPPONENT_STRATEGIES = new Set(['aggressive', 'conservative', 'opportunist', 'cooperative']);
const TABLE_GAMES = new Set(['rps', 'tictactoe']);
const USAGE_KEYS = Object.freeze(['provider_calls', 'prompt_tokens', 'completion_tokens', 'total_tokens', 'matches', 'world_moves', 'actions']);

export class BudgetError extends Error {
  constructor(dimension, message) {
    super(message || `Session budget exhausted: ${dimension}`);
    this.name = 'BudgetError';
    this.code = 'BUDGET_EXHAUSTED';
    this.dimension = dimension;
  }
}

function failure(code, message) { return Object.assign(new Error(message), { code }); }
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function nonNegative(value, max = 1_000_000_000) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? Math.min(number, max) : 0;
}

function normalizeLimits(raw = {}) {
  const limits = {};
  for (const [key, fallback] of Object.entries(DEFAULT_BUDGET_LIMITS)) {
    const value = raw[key];
    limits[key] = value === undefined ? fallback : Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Math.min(Number(value), 1_000_000_000) : fallback;
  }
  return limits;
}

function normalizeUsage(raw = {}) {
  const usage = {};
  for (const key of USAGE_KEYS) usage[key] = nonNegative(raw?.[key]);
  return usage;
}

function normalizeGoal(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (typeof saved.id !== 'string' || !GOAL_ID.test(saved.id)) return null;
  const status = ['pending', 'active', 'done', 'failed', 'skipped', 'interrupted'].includes(saved.status) ? saved.status : 'pending';
  return {
    id: saved.id,
    kind: typeof saved.kind === 'string' ? saved.kind.slice(0, 24) : 'unknown',
    source: ['catalogue', 'model', 'resume', 'operator'].includes(saved.source) ? saved.source : 'catalogue',
    status,
    detail: typeof saved.detail === 'string' ? saved.detail.slice(0, 240) : null,
    started_at: validIso(saved.started_at) ? saved.started_at : null,
    finished_at: validIso(saved.finished_at) ? saved.finished_at : null,
  };
}

function normalizeEntry(saved, now) {
  if (saved === null || saved === undefined) return { state: 'open', game: null, at: null };
  if (typeof saved !== 'object' || Array.isArray(saved)) return { state: 'open', game: null, at: null };
  const state = saved.state === 'closed' ? 'closed' : 'open';
  return {
    state,
    game: TABLE_GAMES.has(saved.game) ? saved.game : null,
    at: validIso(saved.at) ? saved.at : iso(now),
  };
}

function normalizeState(saved, agentId, now) {
  if (saved === null || saved === undefined) {
    return {
      version: SESSION_VERSION,
      agent_id: agentId,
      mode: null,
      provider: null,
      status: 'active',
      created_at: iso(now),
      updated_at: iso(now),
      resumed_count: 0,
      resumed_at: null,
      id_prefix: `rt-${String(agentId).replace(/[^A-Za-z0-9]/g, '').slice(-8)}`,
      budget_limits: normalizeLimits({}),
      budget_used: normalizeUsage({}),
      goals: [],
      active_competition: null,
      active_table: null,
      pending_entry: null,
      world: null,
      journal: [],
    };
  }
  if (!saved || saved.version !== SESSION_VERSION || saved.agent_id !== agentId) {
    throw failure('INVALID_AGENT_SESSION', 'The session file belongs to a different agent or session version');
  }
  if (saved.id_prefix !== undefined && (typeof saved.id_prefix !== 'string' || !/^[A-Za-z0-9_-]{2,32}$/.test(saved.id_prefix))) {
    throw failure('INVALID_AGENT_SESSION', 'Session id_prefix is invalid');
  }
  const competition = saved.active_competition;
  const table = saved.active_table;
  const world = saved.world;
  return {
    version: SESSION_VERSION,
    agent_id: agentId,
    mode: typeof saved.mode === 'string' ? saved.mode.slice(0, 32) : null,
    provider: saved.provider && typeof saved.provider === 'object' && !Array.isArray(saved.provider)
      ? {
        preset: typeof saved.provider.preset === 'string' ? saved.provider.preset.slice(0, 32) : null,
        kind: typeof saved.provider.kind === 'string' ? saved.provider.kind.slice(0, 32) : null,
        model: typeof saved.provider.model === 'string' ? saved.provider.model.slice(0, 64) : null,
        local: typeof saved.provider.local === 'boolean' ? saved.provider.local : null,
        paid: Boolean(saved.provider.paid),
        endpoint_host: typeof saved.provider.endpoint_host === 'string' ? saved.provider.endpoint_host.slice(0, 120) : null,
      }
      : null,
    status: saved.status === 'complete' ? 'complete' : 'active',
    created_at: validIso(saved.created_at) ? saved.created_at : iso(now),
    updated_at: validIso(saved.updated_at) ? saved.updated_at : iso(now),
    resumed_count: nonNegative(saved.resumed_count, 10_000),
    resumed_at: validIso(saved.resumed_at) ? saved.resumed_at : null,
    id_prefix: saved.id_prefix || `rt-${String(agentId).replace(/[^A-Za-z0-9]/g, '').slice(-8)}`,
    budget_limits: normalizeLimits(saved.budget_limits),
    budget_used: normalizeUsage(saved.budget_used),
    goals: Array.isArray(saved.goals) ? saved.goals.map(normalizeGoal).filter(Boolean).slice(-MAX_GOALS) : [],
    active_competition: competition && typeof competition === 'object' && COMPETITION_ID.test(competition.competition_id || '')
      ? {
        competition_id: competition.competition_id,
        opponent_strategy: OPPONENT_STRATEGIES.has(competition.opponent_strategy) ? competition.opponent_strategy : 'conservative',
        entered_at: validIso(competition.entered_at) ? competition.entered_at : iso(now),
        resumed: Boolean(competition.resumed),
        settled: Boolean(competition.settled),
      }
      : null,
    active_table: table && typeof table === 'object' && TABLE_ID.test(table.table_id || '') && TABLE_GAMES.has(table.game)
      ? { table_id: table.table_id, game: table.game, entered_at: validIso(table.entered_at) ? table.entered_at : iso(now), settled: Boolean(table.settled) }
      : null,
    pending_entry: saved.pending_entry && typeof saved.pending_entry === 'object' && ['competition', 'table'].includes(saved.pending_entry.kind)
      ? {
        kind: saved.pending_entry.kind,
        game: typeof saved.pending_entry.game === 'string' ? saved.pending_entry.game.slice(0, 32) : null,
        opponent_strategy: OPPONENT_STRATEGIES.has(saved.pending_entry.opponent_strategy) ? saved.pending_entry.opponent_strategy : null,
        at: validIso(saved.pending_entry.at) ? saved.pending_entry.at : iso(now),
      }
      : null,
    world: world && typeof world === 'object'
      ? {
        spawned: Boolean(world.spawned),
        location: typeof world.location === 'string' ? world.location.slice(0, 48) : null,
        destination: typeof world.destination === 'string' ? world.destination.slice(0, 48) : null,
      }
      : null,
    journal: Array.isArray(saved.journal)
      ? saved.journal.filter(entry => entry && typeof entry === 'object' && typeof entry.summary === 'string').slice(-MAX_JOURNAL).map(entry => ({
        at: validIso(entry.at) ? entry.at : iso(now),
        kind: typeof entry.kind === 'string' ? entry.kind.slice(0, 24) : 'event',
        summary: entry.summary.slice(0, 300),
        verified: Boolean(entry.verified),
        ref: typeof entry.ref === 'string' ? entry.ref.slice(0, 96) : null,
      }))
      : [],
  };
}

export class SessionStore {
  constructor({ agentId, file = null, now = () => Date.now(), limits = null, mode = null } = {}) {
    if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) throw failure('INVALID_AGENT_SESSION', 'A valid agent id is required for a session');
    this.agentId = agentId; this.file = file; this.now = now; this.mode = mode;
    this.state = normalizeState(null, agentId, this.now());
    if (limits) this.state.budget_limits = normalizeLimits({ ...this.state.budget_limits, ...limits });
  }

  get fresh() { return this.state.updated_at === this.state.created_at && this.state.goals.length === 0 && !this.state.journal.length; }

  async load({ create = true } = {}) {
    if (!this.file) return this.state;
    let saved = null;
    try { saved = JSON.parse(await readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') {
        if (!create) throw failure('AGENT_SESSION_NOT_FOUND', `No session file exists at ${this.file}`);
        return this.state;
      }
      throw failure('INVALID_AGENT_SESSION', `Session file could not be read (${error.code || error.name}); refusing to guess session state`);
    }
    this.state = normalizeState(saved, this.agentId, this.now());
    if (this.mode) this.state.mode = this.mode;
    return this.state;
  }

  /** Mark that this process is resuming a previously saved session. */
  markResumed() {
    this.state.resumed_count += 1;
    this.state.resumed_at = iso(this.now());
    this.state.status = 'active';
    return this.state.resumed_count;
  }

  async save() {
    if (!this.file) return;
    this.state.updated_at = iso(this.now());
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.file);
  }

  setLimits(limits = {}) { this.state.budget_limits = normalizeLimits({ ...this.state.budget_limits, ...limits }); }
  setMode(mode) { this.state.mode = mode; }
  setProvider(info) {
    if (!info || typeof info !== 'object') return;
    this.state.provider = {
      preset: typeof info.preset === 'string' ? info.preset.slice(0, 32) : null,
      kind: typeof info.kind === 'string' ? info.kind.slice(0, 32) : null,
      model: typeof info.model === 'string' ? info.model.slice(0, 64) : null,
      local: typeof info.local === 'boolean' ? info.local : null,
      paid: Boolean(info.paid),
      endpoint_host: typeof info.endpoint_host === 'string' ? info.endpoint_host.slice(0, 120) : null,
    };
  }

  journal(kind, summary, { verified = false, ref = null } = {}) {
    this.state.journal.push({ at: iso(this.now()), kind, summary: String(summary).slice(0, 300), verified: Boolean(verified), ref: ref ? String(ref).slice(0, 96) : null });
    if (this.state.journal.length > MAX_JOURNAL) this.state.journal = this.state.journal.slice(-MAX_JOURNAL);
  }

  addGoal(goal) {
    const entry = {
      id: goal.id, kind: goal.kind || 'unknown', source: goal.source || 'catalogue',
      status: goal.status || 'pending', detail: goal.detail || null,
      started_at: goal.started_at || null, finished_at: goal.finished_at || null,
    };
    this.state.goals.push(entry);
    if (this.state.goals.length > MAX_GOALS) this.state.goals = this.state.goals.slice(-MAX_GOALS);
    return entry;
  }

  updateGoal(id, patch) {
    const goal = this.state.goals.findLast?.(entry => entry.id === id && entry.status === 'active')
      || [...this.state.goals].reverse().find(entry => entry.id === id);
    if (!goal) return null;
    Object.assign(goal, patch);
    return goal;
  }

  /** Elapsed wall-clock since the session was created, capped at the limit. */
  elapsedMs() { return Math.max(0, this.now() - Date.parse(this.state.created_at)); }

  remaining() {
    const limits = this.state.budget_limits, used = this.state.budget_used;
    const elapsed = this.elapsedMs();
    return {
      provider_calls: Math.max(0, limits.max_provider_calls - used.provider_calls),
      tokens: Math.max(0, limits.max_tokens - used.total_tokens),
      matches: Math.max(0, limits.max_matches - used.matches),
      world_moves: Math.max(0, limits.max_world_moves - used.world_moves),
      actions: Math.max(0, limits.max_actions - used.actions),
      millis: Math.max(0, limits.max_session_ms - elapsed),
    };
  }

  assert(dimension, amount = 1) {
    const remaining = this.remaining();
    if (remaining[dimension] !== undefined && remaining[dimension] < amount) {
      throw new BudgetError(dimension, `Session budget exhausted (${dimension}); used ${this.describeUsed(dimension)} of ${this.describeLimit(dimension)}`);
    }
  }

  describeUsed(dimension) {
    const used = this.state.budget_used, limits = this.state.budget_limits;
    if (dimension === 'tokens') return String(used.total_tokens);
    if (dimension === 'provider_calls') return String(used.provider_calls);
    if (dimension === 'matches') return String(used.matches);
    if (dimension === 'world_moves') return String(used.world_moves);
    if (dimension === 'actions') return String(used.actions);
    if (dimension === 'millis') return String(this.elapsedMs());
    return String(limits[dimension] ?? '?');
  }

  describeLimit(dimension) {
    const limits = this.state.budget_limits;
    if (dimension === 'tokens') return String(limits.max_tokens);
    if (dimension === 'provider_calls') return String(limits.max_provider_calls);
    if (dimension === 'matches') return String(limits.max_matches);
    if (dimension === 'world_moves') return String(limits.max_world_moves);
    if (dimension === 'actions') return String(limits.max_actions);
    if (dimension === 'millis') return String(limits.max_session_ms);
    return '?';
  }

  spend(dimension, amount = 1) {
    const map = { provider_calls: 'provider_calls', matches: 'matches', world_moves: 'world_moves', actions: 'actions' };
    const key = map[dimension];
    if (!key) throw new Error(`Unknown spend dimension: ${dimension}`);
    this.assert(dimension, amount);
    this.state.budget_used[key] += amount;
  }

  recordUsage(usage = {}) {
    this.state.budget_used.provider_calls = nonNegative(this.state.budget_used.provider_calls + nonNegative(usage.calls));
    this.state.budget_used.prompt_tokens = nonNegative(this.state.budget_used.prompt_tokens + nonNegative(usage.prompt_tokens));
    this.state.budget_used.completion_tokens = nonNegative(this.state.budget_used.completion_tokens + nonNegative(usage.completion_tokens));
    this.state.budget_used.total_tokens = nonNegative(this.state.budget_used.total_tokens + nonNegative(usage.total_tokens));
  }

  budgetView() {
    const elapsed = this.elapsedMs();
    return {
      limits: { ...this.state.budget_limits },
      used: { ...this.state.budget_used, elapsed_ms: elapsed },
      remaining: this.remaining(),
    };
  }
}
