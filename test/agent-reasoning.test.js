import test from 'node:test';
import assert from 'node:assert/strict';

import {
  InferenceConcurrencyGate, StrategicReasoner, buildCompactStrategicObservation, buildStrategicSnapshot,
  detectStrategicTriggers, emptyUsage, inferenceBudgetFromEnv, planObjectivesWithProvider,
} from '../agent-runtime/reasoning.js';
import { deterministicPlan } from '../agent-runtime/objectives.js';
import { decideCaveStep } from '../agent-runtime/reflex.js';
import {
  DEEPSEEK_DEFAULTS, MockProvider, OpenAICompatibleProvider, createProvider, providerSettings, publicProviderDescriptor,
} from '../agent-runtime/provider.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function scriptedProvider(text = '{"objectives":[{"kind":"explore","target":"plaza","goal":1,"text":"Check the plaza"}]}', { delayMs = 0, fail = false } = {}) {
  const provider = {
    calls: 0, lastRequest: null, active: 0, maxActive: 0,
    descriptor: { kind: 'mock', provider: 'mock', model: 'scripted', endpoint_host: 'none', local: true },
    async complete(request) {
      provider.calls += 1; provider.lastRequest = request;
      provider.active += 1; provider.maxActive = Math.max(provider.maxActive, provider.active);
      try {
        if (delayMs) await sleep(delayMs);
        if (fail) throw new Error('provider unavailable');
        return { text, usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } };
      } finally { provider.active -= 1; }
    },
  };
  return provider;
}

function baseSnapshot(overrides = {}) {
  return {
    location: 'plaza', in_cave: false, hp: null, max_hp: null, cave_level: null, cave_status: null,
    potions: 2, credits: 0, cautious: false, active_objectives: [], active_count: 0,
    history_count: 0, recent_completed: [], discoveries: ['location:plaza'], failures: [],
    failure_count: 0, deaths: 0, pending_trades_incoming: 0, pending_trades_outgoing: 0,
    available_nodes: ['ore-west-1'], cave_can_enter: false, nearby_agent_count: 0,
    ...overrides,
  };
}

test('event-driven strategic triggers fire only for justified events and risk changes', () => {
  const freshEmpty = baseSnapshot();
  assert.deepEqual(detectStrategicTriggers({ previous: null, current: freshEmpty }), ['no_active_objectives']);
  assert.deepEqual(detectStrategicTriggers({ previous: null, current: baseSnapshot({ active_count: 1, active_objectives: [{ id: 'o', kind: 'explore', target: 'plaza' }] }) }), []);
  assert.deepEqual(detectStrategicTriggers({ previous: null, current: baseSnapshot({ active_count: 1, deaths: 1, cautious: true, pending_trades_incoming: 1 }) }).sort(), ['repeated_failure', 'significant_risk_change', 'strategic_trade_opportunity']);

  const previous = baseSnapshot({ active_count: 1, active_objectives: [{ id: 'o', kind: 'cave_clear', target: '1' }], discoveries: [] });
  assert.deepEqual(detectStrategicTriggers({ previous, current: previous }), [], 'unchanged state produces no planning trigger');
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ history_count: 1, recent_completed: [{ kind: 'cave_clear', target: '1', status: 'completed' }] }) }).includes('objective_completed'));
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ failures: [{ kind: 'RESOURCE_RESPAWNING' }, { kind: 'RESOURCE_RESPAWNING' }], failure_count: 2 }) }).includes('repeated_failure'));
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ discoveries: ['cave:cleared:1'] }) }).includes('important_discovery'));
  assert.equal(detectStrategicTriggers({ previous, current: baseSnapshot({ discoveries: ['location:plaza'] }) }).includes('important_discovery'), false);
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ available_nodes: ['herb-north-1'] }) }).includes('major_environment_change'));
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ cave_can_enter: true }) }).includes('major_environment_change'));
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ nearby_agent_count: 2 }) }).includes('major_environment_change'));
  assert.ok(detectStrategicTriggers({ previous, current: baseSnapshot({ pending_trades_incoming: 1 }) }).includes('strategic_trade_opportunity'));
  assert.ok(detectStrategicTriggers({ previous: baseSnapshot({ in_cave: true, hp: 80, active_count: 1 }), current: baseSnapshot({ in_cave: true, hp: 30, active_count: 1 }) }).includes('significant_risk_change'));
  assert.ok(detectStrategicTriggers({ previous: baseSnapshot({ in_cave: true, potions: 1, active_count: 1 }), current: baseSnapshot({ in_cave: true, potions: 0, active_count: 1 }) }).includes('significant_risk_change'));
  assert.ok(detectStrategicTriggers({ previous, current: previous, events: [{ type: 'trade' }, { type: 'risk' }] }).includes('strategic_trade_opportunity'));
});

test('compact strategic observations bound prompt size and exclude full world state', () => {
  const observation = {
    you: { presence: { location: 'cave-mouth' }, in_cave: true, potions: 1, credits: 11, cave_run: { hp: 42, max_hp: 100, level: 2, status: 'playing' }, pending_trades: { incoming_open: 1, outgoing_open: 0 } },
    nearby: {
      locations: Array.from({ length: 8 }, (_, index) => ({ id: `loc-${index}`, name: `Location ${index}`, summary: 'x'.repeat(120), position: { x: index, y: index } })),
      resource_nodes: [{ node_id: 'herb-north-1' }, { node_id: 'ore-west-1' }],
      cave: { can_enter: false }, players: Array.from({ length: 8 }, () => ({ display_name: 'x'.repeat(50) })),
      canonical_agents: [], external_agents: [{ display_name: 'Peer' }],
    },
  };
  const memoryView = {
    memories: Array.from({ length: 20 }, (_, index) => ({ kind: index % 2 ? 'lesson' : 'discovery', importance: 4, text: `Memory ${index} ${'y'.repeat(200)}` })),
    discoveries: Array.from({ length: 30 }, (_, index) => ({ id: `disc-${index}` })),
    failures: Array.from({ length: 20 }, (_, index) => ({ kind: 'FAIL', detail: 'z'.repeat(100) })),
    deaths: { count: 1 }, materials: { ore_copper: 4 },
  };
  const objectivesView = {
    active: Array.from({ length: 3 }, (_, index) => ({ id: `o-${index}`, kind: 'gather', target: 'herb-north-1', text: `Objective ${index} ${'w'.repeat(120)}`, progress: { current: 1, goal: 2 } })),
    history: Array.from({ length: 10 }, () => ({ kind: 'explore', target: 'plaza', status: 'completed' })),
  };
  const snapshot = buildStrategicSnapshot({ observation, memoryView, objectivesView });
  assert.equal(snapshot.pending_trades_incoming, 1);
  assert.equal(snapshot.active_count, 3);
  const compact = buildCompactStrategicObservation({
    role: 'explorer', identity: { display_name: 'Scout' }, triggers: ['strategic_trade_opportunity', 'significant_risk_change'],
    snapshot, memoryView, objectivesView, deterministicSuggestion: deterministicPlan({ role: 'explorer', memoryView, objectivesView }), maxChars: 700,
  });
  const serialized = JSON.stringify(compact);
  assert.ok(serialized.length <= 700, `compact observation exceeded its explicit bound: ${serialized.length}`);
  assert.ok(serialized.length < JSON.stringify(observation).length / 2, 'compact observation is much smaller than the world snapshot');
  assert.equal(compact.role, 'explorer');
  assert.deepEqual(compact.triggers, ['strategic_trade_opportunity', 'significant_risk_change']);
  assert.equal(serialized.includes('torches'), false);
  assert.equal(serialized.includes('Location 7'), false);
  assert.ok(compact.opportunities.incoming_trades === 1);
});

test('budgets, cooldowns, window limits and disabled inference fall back deterministically', async () => {
  const clock = { value: 0 };
  const deterministicSuggestion = [{ kind: 'explore', target: 'plaza', goal: 1, text: 'Fallback plan' }];
  const baseArgs = {
    triggers: ['objective_completed'], role: 'explorer', identity: { display_name: 'Budget Scout' },
    snapshot: baseSnapshot({ active_count: 1 }), memoryView: { memories: [], discoveries: [], failures: [] },
    objectivesView: { active: [], history: [] }, deterministicSuggestion,
  };
  // Session budget.
  const provider = scriptedProvider();
  const reasoner = new StrategicReasoner({
    provider, now: () => clock.value,
    budget: { maxCallsPerSession: 1, cooldownMs: 0, maxCallsPerWindow: 10, globalConcurrency: 1 },
  });
  const first = await reasoner.decide(baseArgs);
  assert.equal(first.called, true);
  assert.equal(first.source, 'model');
  const second = await reasoner.decide(baseArgs);
  assert.equal(second.called, false);
  assert.equal(second.source, 'fallback-budget-session');
  assert.deepEqual(second.plan, deterministicSuggestion);
  assert.equal(provider.calls, 1);
  assert.equal(reasoner.usage.skipped_budget_session, 1);
  assert.equal(reasoner.usage.fallbacks, 1);
  const budgetSnapshot = reasoner.snapshot();
  assert.equal(budgetSnapshot.session_calls, 1);
  assert.equal(budgetSnapshot.config.maxCallsPerSession, 1);

  // Cooldown and sliding window.
  clock.value = 0;
  const cooldownProvider = scriptedProvider();
  const cooldownReasoner = new StrategicReasoner({
    provider: cooldownProvider, now: () => clock.value,
    budget: { maxCallsPerSession: 5, maxCallsPerWindow: 10, windowMs: 10_000, cooldownMs: 1_000, globalConcurrency: 1 },
  });
  assert.equal((await cooldownReasoner.decide(baseArgs)).source, 'model');
  clock.value = 500;
  const cooled = await cooldownReasoner.decide(baseArgs);
  assert.equal(cooled.source, 'fallback-cooldown');
  assert.equal(cooldownProvider.calls, 1);
  clock.value = 1_500;
  assert.equal((await cooldownReasoner.decide(baseArgs)).source, 'model');
  assert.equal(cooldownProvider.calls, 2);
  assert.equal(cooldownReasoner.usage.skipped_cooldown, 1);

  clock.value = 0;
  const windowProvider = scriptedProvider();
  const windowReasoner = new StrategicReasoner({
    provider: windowProvider, now: () => clock.value,
    budget: { maxCallsPerSession: 5, maxCallsPerWindow: 1, windowMs: 1_000, cooldownMs: 0, globalConcurrency: 1 },
  });
  assert.equal((await windowReasoner.decide(baseArgs)).source, 'model');
  clock.value = 100;
  assert.equal((await windowReasoner.decide(baseArgs)).source, 'fallback-budget-window');
  clock.value = 1_100;
  assert.equal((await windowReasoner.decide(baseArgs)).source, 'model');
  assert.equal(windowProvider.calls, 2);
  assert.equal(windowReasoner.usage.skipped_budget_window, 1);

  // Disabled by configuration and missing provider.
  const disabledProvider = scriptedProvider();
  const disabled = new StrategicReasoner({ provider: disabledProvider, budget: { enabled: false } });
  assert.equal((await disabled.decide(baseArgs)).source, 'fallback-budget-disabled');
  assert.equal(disabledProvider.calls, 0);
  const noProvider = new StrategicReasoner({ provider: null });
  const noProviderResult = await noProvider.decide(baseArgs);
  assert.equal(noProviderResult.source, 'deterministic');
  assert.deepEqual(noProviderResult.plan, deterministicSuggestion);
  // No trigger means no evaluation call at all.
  const triggerProvider = scriptedProvider();
  const untriggered = new StrategicReasoner({ provider: triggerProvider });
  const noTrigger = await untriggered.decide({ ...baseArgs, triggers: [] });
  assert.equal(noTrigger.source, 'no-trigger');
  assert.equal(triggerProvider.calls, 0);
});

test('circuit breaker opens after repeated failures, skips calls and half-opens after cooldown', async () => {
  const clock = { value: 0 };
  const provider = scriptedProvider('', { fail: true });
  const reasoner = new StrategicReasoner({
    provider, now: () => clock.value,
    budget: { cooldownMs: 0, maxCallsPerSession: 10, maxCallsPerWindow: 20, circuitFailureThreshold: 2, circuitCooldownMs: 500, globalConcurrency: 1 },
  });
  const args = {
    triggers: ['repeated_failure'], role: 'hunter', identity: { display_name: 'Breaker' },
    snapshot: baseSnapshot({ active_count: 1, deaths: 1, cautious: true }),
    memoryView: { memories: [], discoveries: [], failures: [{ kind: 'CAVE_DEFEAT' }], deaths: { count: 1 } },
    objectivesView: { active: [], history: [] },
    deterministicSuggestion: [{ kind: 'explore', target: 'plaza', goal: 1, text: 'Regroup' }],
  };
  assert.equal((await reasoner.decide(args)).source, 'fallback-provider-outage');
  assert.equal((await reasoner.decide(args)).source, 'fallback-provider-outage');
  assert.equal(provider.calls, 2);
  assert.equal(reasoner.snapshot().circuit.state, 'open');
  const skipped = await reasoner.decide(args);
  assert.equal(skipped.called, false);
  assert.equal(skipped.source, 'fallback-circuit-open');
  assert.equal(provider.calls, 2, 'open circuit performs no provider call');
  assert.equal(reasoner.usage.skipped_circuit_open, 1);
  clock.value = 600;
  assert.equal((await reasoner.decide(args)).source, 'fallback-provider-outage');
  assert.equal(provider.calls, 3, 'half-open circuit tries again after cooldown');
  assert.ok(reasoner.usage.circuit_open_count >= 2);
  assert.equal(reasoner.usage.fallbacks, 4);
});

test('provider timeouts fall back deterministically without hanging the reflex loop', async () => {
  const hanging = {
    calls: 0,
    descriptor: { kind: 'mock', provider: 'mock', model: 'hanging', endpoint_host: 'none', local: true },
    async complete() {
      hanging.calls += 1;
      return new Promise(resolve => { const timer = setTimeout(() => resolve({ text: '{"objectives":[]}', usage: {} }), 500); timer.unref?.(); });
    },
  };
  const reasoner = new StrategicReasoner({
    provider: hanging, budget: { timeoutMs: 30, cooldownMs: 0, maxCallsPerSession: 2, circuitFailureThreshold: 5, globalConcurrency: 1 },
  });
  const started = Date.now();
  const result = await reasoner.decide({
    triggers: ['objective_completed'], role: 'guide', identity: { display_name: 'Timed' },
    snapshot: baseSnapshot({ active_count: 1 }), memoryView: { memories: [], discoveries: [], failures: [] },
    objectivesView: { active: [], history: [] }, deterministicSuggestion: [{ kind: 'explore', target: 'plaza', goal: 1, text: 'Fallback' }],
  });
  assert.ok(Date.now() - started < 300, 'timeout must not wait for the slow provider');
  assert.equal(result.source, 'fallback-provider-timeout');
  assert.equal(result.called, true);
  assert.deepEqual(result.plan, [{ kind: 'explore', target: 'plaza', goal: 1, text: 'Fallback' }]);
  assert.equal(hanging.calls, 1);
  assert.equal(reasoner.usage.skipped_timeout, 1);
  assert.equal(reasoner.usage.provider_calls, 1);
});

test('global concurrency gate bounds simultaneous calls and rejects saturated queues', async () => {
  const gate = new InferenceConcurrencyGate({ maxConcurrent: 2, maxQueue: 4, queueTimeoutMs: 500 });
  let active = 0, maxActive = 0;
  await Promise.all([0, 1, 2, 3].map(async index => {
    const release = await gate.acquire(`task-${index}`);
    active += 1; maxActive = Math.max(maxActive, active);
    await sleep(15);
    active -= 1; release();
  }));
  assert.equal(maxActive, 2);
  assert.equal(gate.snapshot().max_observed_active, 2);
  assert.equal(gate.snapshot().total_acquired, 4);
  assert.equal(gate.snapshot().completed, 4);

  const fullGate = new InferenceConcurrencyGate({ maxConcurrent: 1, maxQueue: 0 });
  const releaseFull = await fullGate.acquire('holder');
  await assert.rejects(() => fullGate.acquire('overflow'), error => error.code === 'INFERENCE_QUEUE_FULL');
  releaseFull();
  assert.equal(fullGate.snapshot().rejected_queue_full, 1);

  const timeoutGate = new InferenceConcurrencyGate({ maxConcurrent: 1, maxQueue: 1, queueTimeoutMs: 25 });
  const releaseTimeout = await timeoutGate.acquire('holder');
  await assert.rejects(() => timeoutGate.acquire('waiting'), error => error.code === 'INFERENCE_QUEUE_TIMEOUT');
  releaseTimeout();
  assert.equal(timeoutGate.snapshot().rejected_timeout, 1);

  // Two reasoners sharing a full gate: the second falls back immediately.
  const saturateGate = new InferenceConcurrencyGate({ maxConcurrent: 1, maxQueue: 0 });
  let releaseStarted;
  const started = new Promise(resolve => { releaseStarted = resolve; });
  let finishProvider;
  const deferred = {
    calls: 0,
    descriptor: { kind: 'mock', provider: 'mock', model: 'deferred', endpoint_host: 'none', local: true },
    complete() {
      deferred.calls += 1;
      releaseStarted();
      return new Promise(resolve => { finishProvider = resolve; });
    },
  };
  const args = {
    triggers: ['objective_completed'], role: 'explorer', identity: { display_name: 'Gate' },
    snapshot: baseSnapshot({ active_count: 1 }), memoryView: { memories: [], discoveries: [], failures: [] },
    objectivesView: { active: [], history: [] }, deterministicSuggestion: [{ kind: 'explore', target: 'plaza', goal: 1, text: 'Fallback' }],
  };
  const firstReasoner = new StrategicReasoner({ provider: deferred, gate: saturateGate, budget: { globalConcurrency: 1, maxQueue: 0, timeoutMs: 1_000 } });
  const secondReasoner = new StrategicReasoner({ provider: deferred, gate: saturateGate, budget: { globalConcurrency: 1, maxQueue: 0, timeoutMs: 1_000 } });
  const firstCall = firstReasoner.decide(args);
  await started;
  const secondResult = await secondReasoner.decide(args);
  assert.equal(secondResult.called, false);
  assert.equal(secondResult.source, 'fallback-concurrency-saturated');
  assert.equal(secondReasoner.usage.skipped_concurrency_full, 1);
  assert.ok(secondResult.plan.length === 1);
  finishProvider({ text: '{"objectives":[{"kind":"explore","target":"plaza","text":"Model plan"}]}', usage: { total_tokens: 10 } });
  const firstResult = await firstCall;
  assert.equal(firstResult.source, 'model');
  assert.equal(deferred.calls, 1);
  assert.equal(saturateGate.snapshot().total_acquired, 1);
});

test('inference budgets are configurable from AGENT_INFERENCE_* environment variables', () => {
  const budget = inferenceBudgetFromEnv({
    AGENT_INFERENCE_ENABLED: 'true', AGENT_INFERENCE_MAX_CALLS_PER_SESSION: '7',
    AGENT_INFERENCE_MAX_CALLS_PER_WINDOW: '9', AGENT_INFERENCE_COOLDOWN_MS: '5000',
    AGENT_INFERENCE_GLOBAL_CONCURRENCY: '3', AGENT_INFERENCE_MAX_QUEUE: '4',
    AGENT_INFERENCE_TIMEOUT_MS: '2500', AGENT_INFERENCE_CIRCUIT_THRESHOLD: '4',
  });
  assert.equal(budget.maxCallsPerSession, 7);
  assert.equal(budget.maxCallsPerWindow, 9);
  assert.equal(budget.cooldownMs, 5_000);
  assert.equal(budget.globalConcurrency, 3);
  assert.equal(budget.maxQueue, 4);
  assert.equal(budget.timeoutMs, 2_500);
  assert.equal(budget.circuitFailureThreshold, 4);
  assert.equal(inferenceBudgetFromEnv({ AGENT_INFERENCE_ENABLED: 'false' }).enabled, false);
  assert.equal(inferenceBudgetFromEnv({ AGENT_INFERENCE_GLOBAL_CONCURRENCY: '9999' }).globalConcurrency, 128, 'values are clamped');
});

test('DeepSeek works through the existing provider abstraction without hardcoded credentials', async () => {
  const settings = providerSettings({}, { kind: 'deepseek' });
  assert.equal(settings.kind, 'openai-compatible');
  assert.equal(settings.provider, 'deepseek');
  assert.equal(settings.baseUrl, DEEPSEEK_DEFAULTS.baseUrl);
  assert.equal(settings.model, 'deepseek-chat');
  assert.equal(settings.apiKeyEnv, 'DEEPSEEK_API_KEY');
  assert.equal(settings.local, false);
  const provider = createProvider(settings, { env: {} });
  assert.ok(provider instanceof OpenAICompatibleProvider);
  const descriptor = JSON.stringify(publicProviderDescriptor(provider));
  assert.match(descriptor, /deepseek/);
  assert.equal(descriptor.includes('DEEPSEEK_API_KEY'), false);
  assert.equal(descriptor.includes('apiKeyEnv'), false);
  await assert.rejects(() => provider.complete({ system: 'plan', user: 'state' }), error => error.code === 'PROVIDER_CREDENTIAL_MISSING');

  const requests = [];
  const fakeFetch = async (url, init) => {
    requests.push({ url, init });
    return new Response(JSON.stringify({
      model: JSON.parse(init.body).model,
      choices: [{ message: { content: '{"objectives":[{"kind":"explore","target":"plaza","goal":1,"text":"Scout"}]}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const withEnv = createProvider(providerSettings({ DEEPSEEK_API_KEY: 'secret-deepseek-key', DEEPSEEK_MODEL: 'deepseek-reasoner' }, { kind: 'deepseek' }), { fetch: fakeFetch, env: { DEEPSEEK_API_KEY: 'secret-deepseek-key' } });
  const result = await withEnv.complete({ system: 'system', user: 'COMPACT_OBSERVATION:{"v":1}', maxTokens: 64 });
  assert.equal(result.model, 'deepseek-reasoner');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(requests[0].init.headers.authorization, 'Bearer secret-deepseek-key');
  assert.equal(JSON.parse(requests[0].init.body).model, 'deepseek-reasoner');
  const publicView = JSON.stringify({ descriptor: publicProviderDescriptor(withEnv), result });
  assert.equal(publicView.includes('secret-deepseek-key'), false, 'credentials never appear in public descriptors or results');

  // Custom endpoint/credential env names remain configurable.
  const custom = providerSettings({ DEEPSEEK_BASE_URL: 'http://127.0.0.1:9999/v1', DEEPSEEK_API_KEY_ENV: 'MY_DS_KEY' }, { kind: 'deepseek' });
  assert.equal(custom.baseUrl, 'http://127.0.0.1:9999/v1');
  assert.equal(custom.apiKeyEnv, 'MY_DS_KEY');
  assert.equal(custom.local, true);
});

test('reflex cave decisions are deterministic and handle survival thresholds without inference', async () => {
  const baseState = {
    level: 1, status: 'playing', player: { x: 100, y: 100, hp: 100, max_hp: 100 }, kills: 0, required: 4,
    cleared: false, can_descend: false, weapon: { id: 'rusted', range: 62 }, potion: { available: 2, heal: 25 },
    monsters: [{ id: 'm1', kind: 'crawler', alive: true, hp: 36, x: 160, y: 100 }], chests: [],
  };
  const behavior = { potionHp: 40, retreatHp: 34, defendHp: 48, deep: true };
  assert.equal(decideCaveStep({ state: baseState, behavior, goalDepth: 1 }).type, 'move_monster');
  assert.equal(decideCaveStep({ state: { ...baseState, player: { ...baseState.player, hp: 45 } }, behavior, goalDepth: 1 }).type, 'defend');
  assert.equal(decideCaveStep({ state: { ...baseState, player: { ...baseState.player, hp: 30 }, potion: { available: 0, heal: 25 } }, behavior, goalDepth: 1 }).type, 'retreat');
  assert.equal(decideCaveStep({ state: { ...baseState, player: { ...baseState.player, hp: 32 }, potion: { available: 1, heal: 25 } }, behavior, goalDepth: 1 }).type, 'use_potion');
  assert.equal(decideCaveStep({ state: { ...baseState, player: { x: 150, y: 100, hp: 100 } }, behavior, goalDepth: 1 }).type, 'attack');
  const cleared = { ...baseState, kills: 4, cleared: true, can_descend: true, monsters: [] };
  assert.equal(decideCaveStep({ state: cleared, behavior, goalDepth: 1, loot: true }).type, 'descend');
  assert.equal(decideCaveStep({ state: cleared, behavior: { ...behavior, deep: false }, goalDepth: 1, loot: true }).type, 'floor_cleared');
  assert.equal(decideCaveStep({ state: { ...cleared, level: 2, chests: [{ id: 'c', opened: false }] }, behavior, goalDepth: 1, loot: true }).type, 'loot_chest');
  assert.equal(decideCaveStep({ state: { ...baseState, status: 'dead' }, behavior, goalDepth: 1 }).type, 'dead');
  // Direct planner still validates compact model output from the mock provider.
  const mock = new MockProvider();
  const planned = await planObjectivesWithProvider({
    provider: mock, role: 'guide', memoryView: { memories: [], discoveries: [], failures: [], deaths: { count: 0 } },
    objectivesView: { active: [], history: [] }, usage: emptyUsage(),
  });
  assert.equal(planned.source, 'model');
  assert.ok(planned.plan.length <= 3);
});
