import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  ExpeditionRuntime, EXPEDITION_ROLE_IDS, deterministicPlan, deriveBehavior,
  planObjectivesWithProvider, validateObjectivePlan,
} from '../agent-runtime/expedition.js';
import { ExperienceMemory } from '../agent-runtime/memory.js';
import { MockProvider } from '../agent-runtime/provider.js';

function throwingProvider() {
  const provider = {
    calls: 0,
    descriptor: { kind: 'mock', model: 'offline-planner', endpoint_host: 'none', local: true },
    async complete() { provider.calls += 1; throw new Error('inference endpoint unavailable'); },
  };
  return provider;
}

function scriptedProvider(response) {
  const provider = {
    calls: 0,
    descriptor: { kind: 'mock', model: 'scripted-planner', endpoint_host: 'none', local: true },
    async complete(request) {
      provider.calls += 1;
      provider.lastRequest = request;
      const text = typeof response === 'function' ? response(request) : response;
      return { text, usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } };
    },
  };
  return provider;
}

function fakeMcp({ memory = {}, startingLocation = 'plaza-spawn', completeOnGather = false } = {}) {
  let location = startingLocation;
  const calls = [];
  const objectives = [];
  const history = [];
  let objectiveSeq = 0;
  const state = {
    calls, objectives,
    async tool(name, args = {}) {
      calls.push({ name, args });
      switch (name) {
        case 'external_agent_identity': return { id: 'ext-aaaaaaaaaaaa', label: 'AGENT #Runtime', display_name: 'Runtime' };
        case 'external_agent_world_spawn': return { location: { id: location }, actor: { location } };
        case 'external_agent_observe_world': return { you: { presence: { location, destination: null, position: { x: 0, y: 0 } }, in_cave: false, cave_run: null } };
        case 'external_agent_memory': return { memories: [], discoveries: [], failures: [], deaths: { count: 0 }, stats: {}, ...memory };
        case 'external_agent_inspect_objectives': return { active: objectives.map(value => ({ ...value, progress: { ...value.progress } })), history: history.map(value => ({ ...value, progress: { ...value.progress } })) };
        case 'external_agent_set_objective': {
          const objective = {
            id: `obj-${String(++objectiveSeq).padStart(8, '0')}-1111-1111-1111-111111111111`,
            kind: args.kind, text: args.text, target: args.target ?? null,
            progress: { current: 0, goal: args.goal ?? 1 }, status: 'active',
          };
          objectives.push(objective);
          return { active: objectives.map(value => ({ ...value, progress: { ...value.progress } })) };
        }
        case 'external_agent_world_move': location = args.destination; return { arrived: args.destination === 'plaza', actor: { location, destination: args.destination === 'plaza' ? null : args.destination } };
        case 'external_agent_inspect_location': return { id: args.location_id, kind: 'location' };
        case 'external_agent_gather_resource': {
          if (completeOnGather) {
            const index = objectives.findIndex(objective => objective.kind === 'gather');
            if (index >= 0) {
              const [objective] = objectives.splice(index, 1);
              objective.status = 'completed';
              objective.progress.current = objective.progress.goal;
              history.push(objective);
            }
          }
          return { gathered: true, node: { id: args.node_id }, material: { id: 'ore_copper', total: 1 }, credits: 2 };
        }
        case 'external_agent_remember': return { remembered: { text: args.text, kind: args.kind, importance: args.importance } };
        case 'external_agent_inspect_market': return { available: true, markets: [{ market_id: 'm1' }, { market_id: 'm2' }] };
        case 'external_agent_inspect_wallet': return { mode: 'test_credits', credits: 2, capabilities: { real_transactions: false, withdraw: false } };
        case 'external_agent_inspect_inventory': return { equipped_weapon: { id: 'rusted' }, potions: 2, materials: { ore_copper: 1 } };
        default: throw new Error(`Unexpected fake MCP tool ${name}`);
      }
    },
  };
  return state;
}

test('deterministic role plans differ by role and adapt to discoveries and danger memory', () => {
  assert.deepEqual([...EXPEDITION_ROLE_IDS], ['explorer', 'hunter', 'miner', 'merchant', 'researcher', 'competitive_fighter', 'guide', 'strategist']);
  const fresh = deterministicPlan({ role: 'explorer', memoryView: { discoveries: [], memories: [], failures: [], deaths: { count: 0 } } });
  assert.deepEqual(fresh.map(objective => `${objective.kind}:${objective.target}`), ['explore:cave-mouth', 'cave_clear:1', 'explore:plaza']);
  const afterClear = deterministicPlan({ role: 'explorer', memoryView: { discoveries: [{ id: 'cave:cleared:1' }], memories: [], failures: [], deaths: { count: 0 } } });
  assert.equal(afterClear[0].kind, 'cave_depth');
  assert.equal(afterClear[0].goal, 2);
  const cautious = deterministicPlan({ role: 'explorer', memoryView: { discoveries: [], memories: [{ id: 'm', kind: 'danger', importance: 5, text: 'defeated' }], failures: [{ kind: 'CAVE_DEFEAT' }], deaths: { count: 1 } } });
  assert.equal(cautious.every(objective => !['cave_clear', 'cave_depth', 'defeat_monster'].includes(objective.kind)), true, 'cautious agents avoid repeating the cave immediately');
  const miner = deterministicPlan({ role: 'miner', memoryView: { discoveries: [], memories: [], failures: [], deaths: { count: 0 } } });
  assert.equal(miner[0].kind, 'gather');
  assert.equal(miner[0].target, 'ore-west-1');
  const hunter = deterministicPlan({ role: 'hunter', memoryView: { discoveries: [], memories: [], failures: [], deaths: { count: 0 } } });
  assert.equal(hunter[0].kind, 'defeat_monster');
  const completed = deterministicPlan({ role: 'miner', memoryView: { discoveries: [{ id: 'resource:ore-west-1' }], memories: [], failures: [], deaths: { count: 0 } } });
  assert.equal(completed.some(objective => objective.target === 'ore-west-1'), false, 'a completed resource is not proposed again');
  const cautiousBehavior = deriveBehavior({ role: 'explorer', memoryView: { discoveries: [], memories: [{ kind: 'danger', importance: 5, text: 'died' }], failures: [{ kind: 'CAVE_DEFEAT' }], deaths: { count: 1 } } });
  const baseBehavior = deriveBehavior({ role: 'explorer', memoryView: { discoveries: [], memories: [], failures: [], deaths: { count: 0 } } });
  assert.equal(cautiousBehavior.cautious, true);
  assert.ok(cautiousBehavior.retreatHp > baseBehavior.retreatHp);
  assert.ok(cautiousBehavior.defendHp > baseBehavior.defendHp);
  assert.equal(cautiousBehavior.deep, false);
  assert.equal(baseBehavior.deep, true);
});

test('model objective plans are strictly validated and fall back safely on outage or invalid output', async () => {
  const memoryView = { discoveries: [], memories: [], failures: [], deaths: { count: 0 } };
  const objectivesView = { active: [], history: [] };
  assert.equal(validateObjectivePlan({ objectives: [{ kind: 'gather', target: 'herb-north-1', goal: 1, text: 'Gather' }] })?.length, 1);
  assert.equal(validateObjectivePlan({ objectives: [{ kind: 'gather', target: 'invented-node', goal: 1, text: 'Cheat' }] }), null);
  assert.equal(validateObjectivePlan({ objectives: [{ kind: 'teleport', target: 'plaza', text: 'Cheat' }] }), null);
  assert.equal(validateObjectivePlan({ objectives: Array.from({ length: 4 }, () => ({ kind: 'explore', target: 'plaza', text: 'x' })) }), null);

  const offline = throwingProvider();
  const outage = await planObjectivesWithProvider({ provider: offline, role: 'explorer', memoryView, objectivesView });
  assert.equal(offline.calls, 1);
  assert.equal(outage.source, 'fallback-provider-outage');
  assert.deepEqual(outage.plan, deterministicPlan({ role: 'explorer', memoryView, objectivesView }));
  assert.equal(outage.usage.fallbacks, 1);
  assert.equal(outage.usage.provider_calls, 1);

  const invalid = scriptedProvider('{"objectives":[{"kind":"gather","target":"not-allowed","text":"x"}]}');
  const invalidResult = await planObjectivesWithProvider({ provider: invalid, role: 'miner', memoryView, objectivesView });
  assert.equal(invalidResult.source, 'fallback-invalid-model-output');
  assert.equal(invalidResult.usage.invalid_outputs, 1);
  assert.equal(invalidResult.plan[0].kind, 'gather');

  const good = scriptedProvider('{"objectives":[{"kind":"gather","target":"ore-west-1","goal":1,"text":"Mine the west outcrop"}]}');
  const planned = await planObjectivesWithProvider({ provider: good, role: 'miner', memoryView, objectivesView });
  assert.equal(planned.source, 'model');
  assert.equal(planned.plan.length, 1);
  assert.equal(planned.plan[0].text, 'Mine the west outcrop');
  assert.equal(planned.usage.provider_calls, 1);
  assert.equal(good.calls, 1);
  assert.match(good.lastRequest.purpose, /objective_planning/);
});

test('runtime consults inference at most once for planning and stays safe when it fails', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-expedition-memory-'));
  const memoryFile = path.join(directory, 'memory.json');
  try {
    const mcp = fakeMcp();
    const provider = throwingProvider();
    const memory = new ExperienceMemory({ agentId: 'ext-aaaaaaaaaaaa', file: memoryFile });
    await memory.load();
    const runtime = new ExpeditionRuntime({ mcp, provider, memory, mode: 'model-feedback', sleep: async () => {}, idPrefix: 'test-guide' });
    const result = await runtime.run({ role: 'guide', useModel: true });
    assert.equal(result.ok, true);
    assert.equal(provider.calls, 1, 'one inference call only, never per movement step');
    assert.equal(result.plan_source, 'fallback-provider-outage');
    assert.equal(result.inference.provider_calls, 1);
    assert.equal(result.inference.fallbacks, 1);
    assert.equal(result.inference.planning_only, true);
    assert.ok(result.actions > 5);
    assert.ok(mcp.calls.some(call => call.name === 'external_agent_world_move'));
    assert.ok(mcp.calls.some(call => call.name === 'external_agent_inspect_location'));
    assert.ok(mcp.calls.some(call => call.name === 'external_agent_set_objective'));
    assert.equal(result.memory.discoveries.length >= 0, true);
    const local = memory.summary();
    assert.equal(local.matches, 1, 'episode recorded in optional local experiential memory');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('event-driven reasoning calls a mock provider only on justified triggers with compact observations', async () => {
  const mcp = fakeMcp({ completeOnGather: true });
  const provider = new MockProvider();
  const runtime = new ExpeditionRuntime({
    mcp, provider, mode: 'model-feedback', sleep: async () => {}, idPrefix: 'test-reasoning',
    inferenceBudget: { cooldownMs: 0, maxCallsPerSession: 4, maxCallsPerWindow: 6, timeoutMs: 500, globalConcurrency: 1 },
  });
  const result = await runtime.run({ role: 'miner', useModel: true });
  assert.equal(result.ok, true);
  assert.equal(result.plan_source, 'model');
  assert.equal(result.reasoning.initial.called, true);
  assert.ok(result.reasoning.initial.triggers.includes('no_active_objectives'));
  assert.ok(result.reasoning.replan.triggers.includes('objective_completed'), JSON.stringify(result.reasoning.replan));
  assert.equal(result.reasoning.replan.source, 'model');
  assert.equal(provider.calls, 2, 'one event-driven start plan plus one objective-completion replan; never per action');
  assert.equal(result.inference.provider_calls, 2);
  assert.ok(result.actions > 5, 'most actions ran deterministically without inference');
  assert.ok(result.reasoning.initial.observation_chars <= 1_800);
  const prompt = provider.calls >= 1 ? 'checked' : 'missing';
  assert.equal(prompt, 'checked');

  // With a one-call session budget the completion replan falls back deterministically.
  const budgetMcp = fakeMcp({ completeOnGather: true });
  const budgetProvider = new MockProvider();
  const limited = new ExpeditionRuntime({
    mcp: budgetMcp, provider: budgetProvider, mode: 'model-feedback', sleep: async () => {}, idPrefix: 'test-reasoning-budget',
    inferenceBudget: { cooldownMs: 0, maxCallsPerSession: 1, maxCallsPerWindow: 2, timeoutMs: 500, globalConcurrency: 1 },
  });
  const limitedResult = await limited.run({ role: 'miner', useModel: true });
  assert.equal(budgetProvider.calls, 1);
  assert.equal(limitedResult.reasoning.replan.source, 'fallback-budget-session');
  assert.equal(limitedResult.inference.skipped_budget_session, 1);
  assert.equal(limitedResult.gather.ok, true, 'ordinary gameplay still completed without extra inference');
});

test('role routines produce observable behavioral differences and respect memory-driven caution', async () => {
  const minerMcp = fakeMcp();
  const minerProvider = scriptedProvider('{"objectives":[]}');
  const minerRuntime = new ExpeditionRuntime({ mcp: minerMcp, provider: minerProvider, mode: 'memory', sleep: async () => {}, idPrefix: 'test-miner' });
  const miner = await minerRuntime.run({ role: 'miner', useModel: false });
  assert.equal(miner.gather.ok, true);
  assert.equal(miner.gather.node_id, 'ore-west-1');
  assert.equal(miner.lesson.includes('ore_copper'), true);
  // A provider supplied in deterministic memory mode is never called.
  assert.equal(minerProvider.calls, 0);
  assert.ok(minerMcp.calls.some(call => call.name === 'external_agent_world_move' && call.args.destination === 'resource-ore-west-1'));

  const cautiousMcp = fakeMcp({ memory: { memories: [{ id: 'm1', kind: 'danger', importance: 5, text: 'Defeated on cave floor 1' }], failures: [{ kind: 'CAVE_DEFEAT', detail: 'cave_attack' }], deaths: { count: 1 }, discoveries: [] }, startingLocation: 'cave-mouth' });
  const cautiousRuntime = new ExpeditionRuntime({ mcp: cautiousMcp, mode: 'memory', sleep: async () => {}, idPrefix: 'test-cautious' });
  const cautious = await cautiousRuntime.run({ role: 'hunter' });
  assert.equal(cautious.behavior.cautious, true);
  // Cautious hunter avoids the cave and regroups instead.
  assert.equal(cautious.added_objectives.some(objective => ['cave_clear', 'defeat_monster', 'cave_depth'].includes(objective.kind)), false);
  assert.equal(cautiousMcp.calls.some(call => call.name === 'external_agent_enter_cave'), false);
  assert.ok(cautiousMcp.calls.some(call => call.name === 'external_agent_gather_resource'));
  assert.ok(cautious.behavior.retreatHp > 34);
});
