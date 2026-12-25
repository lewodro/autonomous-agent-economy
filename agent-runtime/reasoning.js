/**
 * Reasoning layer: optional, event-driven small-model strategic planning.
 *
 * Ordinary gameplay never depends on this layer. It is consulted only when a
 * bounded trigger justifies it (objective completion, repeated failure,
 * important discovery, major environment change, strategic trade opportunity
 * or significant risk change), sends a compact structured observation instead
 * of the full world snapshot, enforces session/window budgets, cooldowns,
 * global concurrency, timeouts and a circuit breaker, and always returns a
 * deterministic fallback when inference is unavailable.
 */

import { cautiousFromMemory, deterministicPlan, filterNovelObjectives, validateObjectivePlan, IMPORTANT_DISCOVERY_IDS } from './objectives.js';

export function emptyUsage() {
  return {
    provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0,
    invalid_outputs: 0, fallbacks: 0,
    triggers_evaluated: 0, triggers_fired: 0,
    skipped_budget_session: 0, skipped_budget_window: 0, skipped_cooldown: 0,
    skipped_circuit_open: 0, skipped_concurrency_full: 0, skipped_timeout: 0,
    budget_denied: 0, circuit_open_count: 0,
  };
}

export const REASONING_TRIGGERS = Object.freeze([
  'no_active_objectives', 'objective_completed', 'repeated_failure', 'important_discovery',
  'major_environment_change', 'strategic_trade_opportunity', 'significant_risk_change',
]);

export const DEFAULT_INFERENCE_BUDGET = Object.freeze({
  enabled: true,
  maxCallsPerSession: 4,
  maxCallsPerWindow: 6,
  windowMs: 600_000,
  cooldownMs: 20_000,
  timeoutMs: 15_000,
  globalConcurrency: 2,
  maxQueue: 8,
  queueTimeoutMs: 3_000,
  circuitFailureThreshold: 2,
  circuitCooldownMs: 60_000,
  maxPromptChars: 1_800,
  maxTokens: 180,
});

function envBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return fallback;
}
function envInt(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

/** Parse configurable inference budgets from AGENT_INFERENCE_* env variables. */
export function inferenceBudgetFromEnv(env = process.env, overrides = {}) {
  const merged = {
    enabled: envBool(env.AGENT_INFERENCE_ENABLED, DEFAULT_INFERENCE_BUDGET.enabled),
    maxCallsPerSession: envInt(env.AGENT_INFERENCE_MAX_CALLS_PER_SESSION, DEFAULT_INFERENCE_BUDGET.maxCallsPerSession, 0, 100),
    maxCallsPerWindow: envInt(env.AGENT_INFERENCE_MAX_CALLS_PER_WINDOW, DEFAULT_INFERENCE_BUDGET.maxCallsPerWindow, 0, 500),
    windowMs: envInt(env.AGENT_INFERENCE_WINDOW_MS, DEFAULT_INFERENCE_BUDGET.windowMs, 1_000, 24 * 60 * 60_000),
    cooldownMs: envInt(env.AGENT_INFERENCE_COOLDOWN_MS, DEFAULT_INFERENCE_BUDGET.cooldownMs, 0, 24 * 60 * 60_000),
    timeoutMs: envInt(env.AGENT_INFERENCE_TIMEOUT_MS, DEFAULT_INFERENCE_BUDGET.timeoutMs, 100, 120_000),
    globalConcurrency: envInt(env.AGENT_INFERENCE_GLOBAL_CONCURRENCY, DEFAULT_INFERENCE_BUDGET.globalConcurrency, 1, 128),
    maxQueue: envInt(env.AGENT_INFERENCE_MAX_QUEUE, DEFAULT_INFERENCE_BUDGET.maxQueue, 0, 1_000),
    queueTimeoutMs: envInt(env.AGENT_INFERENCE_QUEUE_TIMEOUT_MS, DEFAULT_INFERENCE_BUDGET.queueTimeoutMs, 50, 60_000),
    circuitFailureThreshold: envInt(env.AGENT_INFERENCE_CIRCUIT_THRESHOLD, DEFAULT_INFERENCE_BUDGET.circuitFailureThreshold, 1, 20),
    circuitCooldownMs: envInt(env.AGENT_INFERENCE_CIRCUIT_COOLDOWN_MS, DEFAULT_INFERENCE_BUDGET.circuitCooldownMs, 100, 60 * 60_000),
    maxPromptChars: envInt(env.AGENT_INFERENCE_MAX_PROMPT_CHARS, DEFAULT_INFERENCE_BUDGET.maxPromptChars, 256, 20_000),
    maxTokens: envInt(env.AGENT_INFERENCE_MAX_TOKENS, DEFAULT_INFERENCE_BUDGET.maxTokens, 32, 2_000),
    ...overrides,
  };
  return normalizeBudget(merged);
}

export function normalizeBudget(config = {}) {
  const base = DEFAULT_INFERENCE_BUDGET;
  return Object.freeze({
    enabled: config.enabled !== false,
    maxCallsPerSession: envInt(config.maxCallsPerSession, base.maxCallsPerSession, 0, 100),
    maxCallsPerWindow: envInt(config.maxCallsPerWindow, base.maxCallsPerWindow, 0, 500),
    windowMs: envInt(config.windowMs, base.windowMs, 1_000, 24 * 60 * 60_000),
    cooldownMs: envInt(config.cooldownMs, base.cooldownMs, 0, 24 * 60 * 60_000),
    timeoutMs: envInt(config.timeoutMs, base.timeoutMs, 20, 120_000),
    globalConcurrency: envInt(config.globalConcurrency, base.globalConcurrency, 1, 128),
    maxQueue: envInt(config.maxQueue, base.maxQueue, 0, 1_000),
    queueTimeoutMs: envInt(config.queueTimeoutMs, base.queueTimeoutMs, 20, 60_000),
    circuitFailureThreshold: envInt(config.circuitFailureThreshold, base.circuitFailureThreshold, 1, 20),
    circuitCooldownMs: envInt(config.circuitCooldownMs, base.circuitCooldownMs, 20, 60 * 60_000),
    maxPromptChars: envInt(config.maxPromptChars, base.maxPromptChars, 128, 20_000),
    maxTokens: envInt(config.maxTokens, base.maxTokens, 32, 2_000),
  });
}

/* ------------------------- concurrency gate ------------------------- */

/**
 * Bounded global concurrency gate shared by many runtime instances/agents.
 * Queue size and wait time are bounded so inference cannot saturate workers;
 * saturated callers fall back immediately to deterministic behavior.
 */
export class InferenceConcurrencyGate {
  constructor({ maxConcurrent = 2, maxQueue = 8, queueTimeoutMs = 3_000, now = () => Date.now() } = {}) {
    this.maxConcurrent = Math.max(1, Math.min(128, Number(maxConcurrent) || 2));
    this.maxQueue = Math.max(0, Math.min(1_000, Number(maxQueue) || 0));
    this.queueTimeoutMs = Math.max(20, Math.min(60_000, Number(queueTimeoutMs) || 3_000));
    this.now = now;
    this.active = 0;
    this.queue = [];
    this.maxObservedActive = 0;
    this.stats = { total_acquired: 0, rejected_queue_full: 0, rejected_timeout: 0, completed: 0 };
  }

  #releaseFactory() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.stats.completed += 1;
      const waiter = this.queue.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        this.stats.total_acquired += 1;
        waiter.resolve(this.#releaseFactory());
        return;
      }
      this.active = Math.max(0, this.active - 1);
    };
  }

  acquire(label = null) {
    const now = this.now();
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      this.maxObservedActive = Math.max(this.maxObservedActive, this.active);
      this.stats.total_acquired += 1;
      return Promise.resolve(this.#releaseFactory());
    }
    if (this.queue.length >= this.maxQueue) {
      this.stats.rejected_queue_full += 1;
      return Promise.reject(Object.assign(new Error('Inference concurrency queue is full'), { code: 'INFERENCE_QUEUE_FULL' }));
    }
    return new Promise((resolve, reject) => {
      const waiter = { label, resolve, reject, enqueuedAt: now, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.queue.indexOf(waiter);
        if (index >= 0) this.queue.splice(index, 1);
        this.stats.rejected_timeout += 1;
        reject(Object.assign(new Error('Timed out waiting for an inference slot'), { code: 'INFERENCE_QUEUE_TIMEOUT' }));
      }, this.queueTimeoutMs);
      waiter.timer.unref?.();
      this.queue.push(waiter);
    });
  }

  snapshot() {
    return {
      max_concurrent: this.maxConcurrent, active: this.active, queued: this.queue.length,
      max_queue: this.maxQueue, max_observed_active: this.maxObservedActive, ...this.stats,
    };
  }
}

/* ---------------------- compact observation ---------------------- */

export function buildStrategicSnapshot({ observation = {}, memoryView = {}, objectivesView = {} } = {}) {
  const you = observation?.you || {};
  const nearby = observation?.nearby || {};
  const caveRun = you.cave_run || null;
  const active = objectivesView?.active || [];
  const failures = memoryView?.failures || [];
  const pending = you.pending_trades || { incoming_open: 0, outgoing_open: 0 };
  return {
    location: you.presence?.location ?? null,
    in_cave: Boolean(you.in_cave),
    hp: caveRun?.hp ?? null,
    max_hp: caveRun?.max_hp ?? null,
    cave_level: caveRun?.level ?? null,
    cave_status: caveRun?.status ?? null,
    potions: Number.isFinite(you.potions) ? you.potions : null,
    credits: Number.isFinite(you.credits) ? you.credits : null,
    cautious: cautiousFromMemory(memoryView),
    active_objectives: active.map(objective => ({
      id: objective.id, kind: objective.kind, target: objective.target ?? null,
      text: String(objective.text || '').slice(0, 80),
      current: objective.progress?.current ?? 0, goal: objective.progress?.goal ?? 1,
    })),
    active_count: active.length,
    history_count: Array.isArray(objectivesView?.history) ? objectivesView.history.length : 0,
    recent_completed: (objectivesView?.history || []).slice(-5).map(objective => ({ kind: objective.kind, target: objective.target ?? null, status: objective.status })),
    discoveries: (memoryView?.discoveries || []).map(discovery => discovery.id),
    failures: failures.slice(-8).map(failure => ({ kind: failure.kind, detail: failure.detail || null })),
    failure_count: failures.length,
    deaths: memoryView?.deaths?.count ?? 0,
    pending_trades_incoming: pending.incoming_open ?? 0,
    pending_trades_outgoing: pending.outgoing_open ?? 0,
    available_nodes: (nearby.resource_nodes || []).map(node => node.node_id),
    cave_can_enter: Boolean(nearby.cave?.can_enter),
    nearby_agent_count: (nearby.external_agents?.length || 0) + (nearby.players?.length || 0) + (nearby.canonical_agents?.length || 0),
  };
}

function countFailures(failures) {
  const counts = {};
  for (const failure of failures || []) counts[failure.kind] = (counts[failure.kind] || 0) + 1;
  return counts;
}

function hasRepeatedFailure(failures) {
  return Object.values(countFailures(failures)).some(count => count >= 2);
}

const IMPORTANT_PREFIXES = ['cave:cleared:', 'cave:floor:', 'cave:entrance', ...IMPORTANT_DISCOVERY_IDS];
function isImportantDiscovery(id) {
  return typeof id === 'string' && (IMPORTANT_PREFIXES.some(prefix => id === prefix || id.startsWith(prefix)) || id.endsWith(':caveforged'));
}

/** Pure event-driven trigger evaluator. No timer or polling loop is used. */
export function detectStrategicTriggers({ previous = null, current = null, events = [] } = {}) {
  const triggers = new Set();
  const add = value => { if (REASONING_TRIGGERS.includes(value)) triggers.add(value); };
  for (const event of events || []) {
    const type = typeof event === 'string' ? event : event?.type;
    if (REASONING_TRIGGERS.includes(type)) add(type);
    else if (type === 'failure') add('repeated_failure');
    else if (type === 'discovery' && (!event || event.important !== false)) add('important_discovery');
    else if (type === 'environment') add('major_environment_change');
    else if (type === 'trade') add('strategic_trade_opportunity');
    else if (type === 'risk') add('significant_risk_change');
  }
  if (!current) return [...triggers];
  if (!previous) {
    if (!current.active_count) add('no_active_objectives');
    if (current.deaths > 0 || hasRepeatedFailure(current.failures)) add('repeated_failure');
    if (current.cautious && current.deaths > 0) add('significant_risk_change');
    if (current.pending_trades_incoming > 0) add('strategic_trade_opportunity');
    return [...triggers];
  }
  if (current.history_count > previous.history_count || current.active_count < previous.active_count || current.recent_completed.length !== previous.recent_completed.length) {
    add('objective_completed');
  }
  if (current.failure_count > previous.failure_count || current.deaths > previous.deaths
    || (hasRepeatedFailure(current.failures) && current.failure_count > previous.failure_count)) {
    add('repeated_failure');
  }
  if (current.deaths > previous.deaths && current.deaths > 0) add('significant_risk_change');
  const previousDiscoveries = new Set(previous.discoveries || []);
  if ((current.discoveries || []).some(id => !previousDiscoveries.has(id) && isImportantDiscovery(id))) add('important_discovery');
  const nodesChanged = JSON.stringify([...(current.available_nodes || [])].sort()) !== JSON.stringify([...(previous.available_nodes || [])].sort());
  if (nodesChanged || current.cave_can_enter !== previous.cave_can_enter || Math.abs(current.nearby_agent_count - previous.nearby_agent_count) >= 2) {
    add('major_environment_change');
  }
  if (current.pending_trades_incoming > previous.pending_trades_incoming && current.pending_trades_incoming > 0) add('strategic_trade_opportunity');
  if (previous.in_cave && current.in_cave && previous.hp !== null && current.hp !== null && previous.hp > 35 && current.hp <= 35) add('significant_risk_change');
  if (previous.potions > 0 && current.potions === 0 && current.in_cave) add('significant_risk_change');
  if (!previous.cautious && current.cautious) add('significant_risk_change');
  return [...triggers];
}

/** Compact structured observation. Never includes full world geometry or histories. */
export function buildCompactStrategicObservation({ role = 'explorer', identity = null, triggers = [], snapshot = null, memoryView = {}, objectivesView = {}, deterministicSuggestion = [], maxChars = 1_800 } = {}) {
  const snap = snapshot || buildStrategicSnapshot({ observation: {}, memoryView, objectivesView });
  const observation = {
    v: 1,
    role,
    agent: identity?.display_name ? String(identity.display_name).slice(0, 40) : null,
    triggers,
    risk: {
      cautious: Boolean(snap.cautious), hp: snap.hp, max_hp: snap.max_hp, in_cave: snap.in_cave,
      cave_level: snap.cave_level, cave_status: snap.cave_status,
      deaths: snap.deaths, recent_failures: (snap.failures || []).slice(-2),
    },
    resources: {
      credits: snap.credits, potions: snap.potions,
      materials: memoryView?.materials || undefined,
    },
    objectives: {
      active: (snap.active_objectives || []).slice(0, 3).map(objective => ({
        kind: objective.kind, target: objective.target, progress: `${objective.current}/${objective.goal}`, text: String(objective.text || '').slice(0, 70),
      })),
      recent_completed: (snap.recent_completed || []).slice(-3),
    },
    progression: {
      discoveries: (snap.discoveries || []).filter(isImportantDiscovery).slice(-6),
      memories: (memoryView?.memories || []).slice(0, 2).map(memory => ({ kind: memory.kind, importance: memory.importance, text: String(memory.text || '').slice(0, 100) })),
    },
    opportunities: { incoming_trades: snap.pending_trades_incoming || 0, available_nodes: (snap.available_nodes || []).slice(0, 3) },
    environment: { location: snap.location, cave_can_enter: Boolean(snap.cave_can_enter), nearby_agents: snap.nearby_agent_count || 0 },
    suggestion: (deterministicSuggestion || []).slice(0, 3).map(objective => ({ kind: objective.kind, target: objective.target ?? null, goal: objective.goal ?? 1, text: String(objective.text || '').slice(0, 60) })),
  };
  const fit = clone => {
    const trimmed = structuredClone(clone);
    while (JSON.stringify(trimmed).length > maxChars) {
      if (trimmed.progression?.memories?.length) { trimmed.progression.memories.pop(); continue; }
      if (trimmed.progression?.discoveries?.length) { trimmed.progression.discoveries.pop(); continue; }
      if (trimmed.objectives?.active?.some(objective => objective.text)) {
        for (const objective of trimmed.objectives.active) objective.text = objective.text.slice(0, Math.max(0, objective.text.length - 20));
        if (trimmed.objectives.active.every(objective => !objective.text)) trimmed.objectives.active = trimmed.objectives.active.map(({ text, ...rest }) => rest);
        continue;
      }
      if (trimmed.suggestion?.length > 1) { trimmed.suggestion.pop(); continue; }
      if (trimmed.progression?.discoveries?.length) { trimmed.progression.discoveries.pop(); continue; }
      if (trimmed.objectives?.recent_completed?.length) { trimmed.objectives.recent_completed.pop(); continue; }
      if (trimmed.risk?.recent_failures?.length) { trimmed.risk.recent_failures.pop(); continue; }
      // Last resort: drop optional text blocks.
      delete trimmed.progression; delete trimmed.suggestion; delete trimmed.objectives.recent_completed;
      if (JSON.stringify(trimmed).length > maxChars) return { v: 1, role: trimmed.role, triggers: trimmed.triggers, objectives: { active_count: trimmed.objectives?.active?.length || 0 }, risk: { cautious: trimmed.risk?.cautious, deaths: trimmed.risk?.deaths }, resources: { credits: trimmed.resources?.credits, potions: trimmed.resources?.potions } };
    }
    return trimmed;
  };
  return fit(observation);
}

/* ---------------------- provider planning call ---------------------- */

function extractJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { /* keep looking */ }
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

function compactForDirect({ role, identity, memoryView, objectivesView, deterministic }) {
  const lines = [
    ...(memoryView?.memories || []).slice(0, 3).map(memory => `- [${memory.kind}/${memory.importance}] ${String(memory.text || '').slice(0, 100)}`),
    ...(memoryView?.failures || []).slice(0, 2).map(failure => `- failure ${failure.kind}`),
  ].join('\n');
  return {
    v: 1, role, triggers: ['objective_planning'],
    agent: identity?.display_name ? String(identity.display_name).slice(0, 40) : null,
    progression: { memories: lines ? lines.split('\n') : [], discoveries: (memoryView?.discoveries || []).slice(0, 4).map(entry => entry.id) },
    objectives: { active: (objectivesView?.active || []).slice(0, 3).map(objective => ({ kind: objective.kind, target: objective.target ?? null, text: String(objective.text || '').slice(0, 70) })) },
    suggestion: (deterministic || []).slice(0, 3).map(objective => ({ kind: objective.kind, target: objective.target ?? null, goal: objective.goal ?? 1, text: String(objective.text || '').slice(0, 60) })),
  };
}

async function requestObjectivePlan({ provider, role, identity = null, memoryView = null, objectivesView = null, deterministic, observation = null, maxTokens = 180 }) {
  const compactObservation = observation || compactForDirect({ role, identity, memoryView, objectivesView, deterministic });
  const result = await provider.complete({
    purpose: 'objective_planning',
    system: [
      `You plan at most 3 objectives for ${identity?.label || 'an external agent'} in Last Seat.`,
      `Role: ${role}. Allowed kinds: ${['explore', 'gather', 'cave_clear', 'defeat_monster', 'cave_depth', 'trade', 'social', 'custom'].join(', ')}.`,
      'Allowed targets: cave-mouth, plaza, ore-west-1, herb-north-1, crawler, bat, stone, grizzly, 1, 2, 3, or null.',
      'Return only compact JSON: {"objectives":[{"kind":"...","target":"...","goal":1,"text":"..."}]}.',
      'Rules: objective completion, repeated failure, important discovery, major environment change, strategic trade opportunity and significant risk are the only reasons you are called. Do not invent locations, items or outcomes. Never bypass gameplay rules.',
    ].join('\n'),
    user: `COMPACT_OBSERVATION:${JSON.stringify(compactObservation)}`,
    maxTokens,
  });
  return { result, observation: compactObservation };
}

/**
 * Direct single-call objective planning (kept for deterministic/unit use and
 * used internally by StrategicReasoner after budget checks).
 */
export async function planObjectivesWithProvider({ provider, role, identity = null, memoryView = null, objectivesView = null, usage = emptyUsage(), deterministicSuggestion = null, observation = null, maxTokens = 180 } = {}) {
  const deterministic = deterministicSuggestion || deterministicPlan({ role, memoryView, objectivesView });
  if (!provider || typeof provider.complete !== 'function') return { plan: deterministic, source: 'deterministic', model_output: null, usage };
  const fallback = (reason, invalid = false) => {
    if (invalid) usage.invalid_outputs += 1;
    usage.fallbacks += 1;
    return { plan: deterministic, source: `fallback-${reason}`, model_output: null, usage };
  };
  usage.provider_calls += 1;
  try {
    const { result } = await requestObjectivePlan({ provider, role, identity, memoryView, objectivesView, deterministic, observation, maxTokens });
    const tokens = result?.usage || {};
    usage.prompt_tokens += Number(tokens.prompt_tokens) || 0;
    usage.completion_tokens += Number(tokens.completion_tokens) || 0;
    usage.total_tokens += Number(tokens.total_tokens) || 0;
    const parsed = extractJson(result?.text);
    const validated = validateObjectivePlan(parsed);
    if (!validated) return fallback('invalid-model-output', true);
    return { plan: filterNovelObjectives(validated, objectivesView), source: 'model', model_output: parsed, usage };
  } catch (error) {
    return fallback('provider-outage');
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`Inference planning exceeded ${ms}ms`), { code: 'INFERENCE_PLAN_TIMEOUT' })), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* ---------------------- event-driven reasoner ---------------------- */

export class StrategicReasoner {
  constructor({ provider = null, budget = DEFAULT_INFERENCE_BUDGET, gate = null, usage = emptyUsage(), now = () => Date.now(), logger = null } = {}) {
    this.provider = provider && typeof provider.complete === 'function' ? provider : null;
    this.config = normalizeBudget(budget);
    this.gate = gate || new InferenceConcurrencyGate({ maxConcurrent: this.config.globalConcurrency, maxQueue: this.config.maxQueue, queueTimeoutMs: this.config.queueTimeoutMs, now });
    this.usage = usage;
    this.now = now;
    this.logger = logger;
    this.sessionCalls = 0;
    this.callTimestamps = [];
    this.lastCallAt = null;
    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
    this.decisions = [];
  }

  get enabled() { return Boolean(this.config.enabled && this.provider); }

  #record(entry) {
    this.decisions.push({ at: this.now(), ...entry });
    if (this.decisions.length > 12) this.decisions.shift();
  }

  #fallback(source, { called = true } = {}) {
    this.usage.fallbacks += 1;
    return { called, plan: [], source, model_output: null, usage: this.usage };
  }

  #openCircuitIfNeeded() {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.config.circuitFailureThreshold) {
      this.circuitOpenUntil = this.now() + this.config.circuitCooldownMs;
      this.usage.circuit_open_count += 1;
    }
  }

  #budgetBlock(now, triggers) {
    const cfg = this.config;
    if (!cfg.enabled) return { source: 'fallback-budget-disabled', field: 'budget_denied' };
    if (now < this.circuitOpenUntil) {
      this.usage.skipped_circuit_open += 1;
      return { source: 'fallback-circuit-open', field: 'skipped_circuit_open' };
    }
    if (this.sessionCalls >= cfg.maxCallsPerSession) {
      this.usage.skipped_budget_session += 1; this.usage.budget_denied += 1;
      return { source: 'fallback-budget-session', field: 'skipped_budget_session' };
    }
    this.callTimestamps = this.callTimestamps.filter(timestamp => now - timestamp < cfg.windowMs);
    if (this.callTimestamps.length >= cfg.maxCallsPerWindow) {
      this.usage.skipped_budget_window += 1; this.usage.budget_denied += 1;
      return { source: 'fallback-budget-window', field: 'skipped_budget_window' };
    }
    if (this.lastCallAt !== null && now - this.lastCallAt < cfg.cooldownMs) {
      this.usage.skipped_cooldown += 1; this.usage.budget_denied += 1;
      return { source: 'fallback-cooldown', field: 'skipped_cooldown' };
    }
    return null;
  }

  /**
   * Evaluate triggers and, only if justified and within budget, perform one
   * compact planning call. Always returns a deterministic fallback plan on
   * skip, outage, timeout, invalid output or open circuit.
   */
  async decide({ triggers = [], role = 'explorer', identity = null, snapshot = null, memoryView = null, objectivesView = null, deterministicSuggestion = [], preferredNode = null } = {}) {
    const fired = [...new Set((triggers || []).filter(trigger => REASONING_TRIGGERS.includes(trigger)))];
    this.usage.triggers_evaluated += 1;
    const deterministic = deterministicSuggestion.length
      ? deterministicSuggestion
      : deterministicPlan({ role, memoryView, objectivesView, preferredNode });
    if (!fired.length) {
      this.#record({ triggers: [], called: false, source: 'no-trigger' });
      return { called: false, plan: deterministic, source: 'no-trigger', model_output: null, usage: this.usage };
    }
    this.usage.triggers_fired += 1;
    if (!this.provider) {
      this.#record({ triggers: fired, called: false, source: 'deterministic' });
      return { called: false, plan: deterministic, source: 'deterministic', model_output: null, usage: this.usage };
    }
    const now = this.now();
    const blocked = this.#budgetBlock(now, fired);
    if (blocked) {
      this.#record({ triggers: fired, called: false, source: blocked.source });
      this.usage.fallbacks += 1;
      return { called: false, plan: deterministic, source: blocked.source, model_output: null, usage: this.usage };
    }
    let release;
    try {
      release = await this.gate.acquire(`plan:${role}`);
    } catch (error) {
      const source = error?.code === 'INFERENCE_QUEUE_TIMEOUT' ? 'fallback-concurrency-timeout' : 'fallback-concurrency-saturated';
      if (error?.code === 'INFERENCE_QUEUE_TIMEOUT') this.usage.skipped_timeout += 1; else this.usage.skipped_concurrency_full += 1;
      this.#record({ triggers: fired, called: false, source });
      this.usage.fallbacks += 1;
      return { called: false, plan: deterministic, source, model_output: null, usage: this.usage };
    }
    try {
      // Re-check budgets after waiting in the concurrency queue.
      const current = this.now();
      const reblocked = this.#budgetBlock(current, fired);
      if (reblocked) {
        this.#record({ triggers: fired, called: false, source: reblocked.source });
        this.usage.fallbacks += 1;
        return { called: false, plan: deterministic, source: reblocked.source, model_output: null, usage: this.usage };
      }
      const observation = buildCompactStrategicObservation({
        role, identity, triggers: fired, snapshot, memoryView, objectivesView,
        deterministicSuggestion: deterministic, maxChars: this.config.maxPromptChars,
      });
      this.usage.provider_calls += 1;
      this.sessionCalls += 1;
      this.callTimestamps.push(current);
      this.lastCallAt = current;
      try {
        const { result } = await withTimeout(
          requestObjectivePlan({
            provider: this.provider, role, identity, memoryView, objectivesView,
            deterministic, observation, maxTokens: this.config.maxTokens,
          }),
          this.config.timeoutMs,
        );
        const tokens = result?.usage || {};
        this.usage.prompt_tokens += Number(tokens.prompt_tokens) || 0;
        this.usage.completion_tokens += Number(tokens.completion_tokens) || 0;
        this.usage.total_tokens += Number(tokens.total_tokens) || 0;
        const parsed = extractJson(result?.text);
        const validated = validateObjectivePlan(parsed);
        if (!validated) {
          this.usage.invalid_outputs += 1;
          this.#openCircuitIfNeeded();
          const source = 'fallback-invalid-model-output';
          this.#record({ triggers: fired, called: true, source, observation_chars: JSON.stringify(observation).length });
          this.usage.fallbacks += 1;
          return { called: true, plan: deterministic, source, model_output: parsed, usage: this.usage, observation_chars: JSON.stringify(observation).length };
        }
        this.consecutiveFailures = 0;
        this.circuitOpenUntil = 0;
        const plan = filterNovelObjectives(validated, objectivesView);
        const source = 'model';
        this.#record({ triggers: fired, called: true, source, observation_chars: JSON.stringify(observation).length });
        return { called: true, plan, source, model_output: parsed, usage: this.usage, observation_chars: JSON.stringify(observation).length };
      } catch (error) {
        const timeout = error?.code === 'INFERENCE_PLAN_TIMEOUT';
        if (timeout) this.usage.skipped_timeout += 1;
        this.#openCircuitIfNeeded();
        const source = timeout ? 'fallback-provider-timeout' : 'fallback-provider-outage';
        this.#record({ triggers: fired, called: true, source, observation_chars: JSON.stringify(observation).length });
        this.usage.fallbacks += 1;
        return { called: true, plan: deterministic, source, model_output: null, usage: this.usage, observation_chars: JSON.stringify(observation).length };
      }
    } finally {
      release?.();
    }
  }

  snapshot() {
    const now = this.now();
    this.callTimestamps = this.callTimestamps.filter(timestamp => now - timestamp < this.config.windowMs);
    return {
      enabled: this.enabled,
      config: { ...this.config },
      session_calls: this.sessionCalls,
      window_calls: this.callTimestamps.length,
      last_call_at: this.lastCallAt ? new Date(this.lastCallAt).toISOString() : null,
      circuit: {
        state: now < this.circuitOpenUntil ? 'open' : this.consecutiveFailures > 0 ? 'half_open' : 'closed',
        consecutive_failures: this.consecutiveFailures,
        open_until: this.circuitOpenUntil ? new Date(this.circuitOpenUntil).toISOString() : null,
      },
      concurrency: this.gate.snapshot(),
      recent_decisions: this.decisions.slice(-5),
    };
  }
}
