import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

process.env.ENABLE_ARCDIRECTOR = '1';
process.env.ARC_DIRECTOR_PROVIDER = 'fake';

const { ArcDirectorRuntime, sharedRuntime, resetSharedRuntimeForTests } = await import('../service/arcdirector-runtime.js');
const { registerArcDirectorProvider, ArcDirectorWorldController } = await import('../service/arcdirector-integration.js');
const { decisionsFor, adapterFactories } = await import('../service/adapters.js');
const { InferenceBudget } = await import('../service/model-adapter.js');

const profile = {
  id: 'agent-1', provider: 'arcdirector', strategy: 'aggressive',
  personality: 'Protect my last credit.', prompt: 'Protect my last credit.',
  inference: { max_requests: 5 },
};
const observation = {
  turn: 3,
  agents: [
    { id: 'agent-1', alive: true, credits: 4, x: 0, y: 0 },
    { id: 'agent-2', alive: true, credits: 9, x: 20, y: 0 },
  ],
};

async function withTempRuntime(fn) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'arcdirector-ls-'));
  const previous = process.env.ARC_DIRECTOR_CAST_DIR;
  process.env.ARC_DIRECTOR_CAST_DIR = directory;
  resetSharedRuntimeForTests();
  try { return await fn(); }
  finally {
    resetSharedRuntimeForTests();
    if (previous === undefined) delete process.env.ARC_DIRECTOR_CAST_DIR;
    else process.env.ARC_DIRECTOR_CAST_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

test('vendored runtime is a real compiled ArcDirector core, not a mock', async () => {
  await withTempRuntime(async () => {
    const runtime = new ArcDirectorRuntime();
    await runtime.init();
    assert.equal(typeof runtime.arc.ArcDirector, 'function');
    assert.equal(typeof runtime.arc.MemoryPool, 'function');
  });
});

test('ArcDirector provider is registered through the explicit opt-in seam', () => {
  registerArcDirectorProvider();
  assert.equal(typeof adapterFactories.get('arcdirector'), 'function');
});

test('ArcDirector Arc becomes a validated Last Seat decision without mutating observation', async () => {
  await withTempRuntime(async () => {
    registerArcDirectorProvider();
    const before = structuredClone(observation);
    const decisions = await decisionsFor(
      { agents: [profile] }, observation, new InferenceBudget({ requests: 20, tokens: 200_000 }));
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].agent_id, 'agent-1');
    assert.ok(['work', 'guard', 'challenge', 'cooperate'].includes(decisions[0].action));
    assert.deepEqual(observation, before);
    const status = sharedRuntime().status();
    assert.equal(status.recent.some((entry) => entry.kind === 'decision' && entry.mode === 'arena'), true);
    assert.equal(status.recent.every((entry) => !('goal' in entry)), true, 'private goals are absent from diagnostics');
  });
});

test('world controller only calls authoritative services with bounded intents', async () => {
  await withTempRuntime(async () => {
    const intents = [];
    const gathered = [];
    const worldAgents = {
      snapshot: () => [{ agent_id: 'agent-1', display_name: 'Ember', position: { x: 0, y: 0 } }],
      setIntent: (id, intent) => intents.push({ id, intent }),
    };
    const worldEconomy = {
      nodes: () => [{ id: 'node-1', kind: 'ore', zone: 'west', position: { x: 10, y: 10 }, available: true }],
      gather: async (owner, input, position) => { gathered.push({ owner, input, position }); return { profile: { credits: 3 } }; },
    };
    const controller = new ArcDirectorWorldController({
      worldAgents, worldEconomy, agentIds: ['agent-1'], intervalMs: 1000, runtime: sharedRuntime(),
    });
    await controller.tick();
    assert.equal(intents.length > 0 || gathered.length > 0, true);
    assert.equal(intents.every(({ intent }) => Object.keys(intent).every((key) => ['waypoint', 'activity', 'pauseMs'].includes(key))), true);
    assert.ok(['observe', 'navigate', 'explore', 'inspect', 'gather', 'inspect_inventory', 'interact', 'wait'].includes(controller.status()['agent-1'].verb));
  });
});
