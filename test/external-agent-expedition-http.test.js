import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { connectMcp } from '../agent-runtime/mcp.js';
import { ExperienceMemory } from '../agent-runtime/memory.js';
import { ExpeditionRuntime } from '../agent-runtime/expedition.js';
import { MockProvider } from '../agent-runtime/provider.js';
import { bootstrapAgent, httpClient, startLocalService } from '../agent-runtime/local-service.js';

test('optional mock inference is event-driven over real MCP and keeps deterministic gameplay working', { timeout: 60_000 }, async () => {
  const service = await startLocalService({
    env: {
      EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
      EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
      EXTERNAL_AGENTS_WORLD_SPEED: '2000',
    },
  });
  let mcp = null;
  try {
    const call = httpClient(service.baseUrl);
    const boot = await bootstrapAgent(call, { displayName: 'Mock Reasoning Miner', scopes: ['world:read', 'world:presence', 'world:say', 'feedback:read'] });
    mcp = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });
    const provider = new MockProvider();
    const runtime = new ExpeditionRuntime({
      mcp, provider, mode: 'model-feedback', idPrefix: 'e2e-mock',
      inferenceBudget: { cooldownMs: 0, maxCallsPerSession: 4, maxCallsPerWindow: 4, timeoutMs: 1_000, globalConcurrency: 1 },
      batch: true,
    });
    const result = await runtime.run({ role: 'miner', useModel: true });
    assert.equal(result.ok, true);
    assert.equal(result.gather.ok, true);
    assert.equal(result.gather.node_id, 'ore-west-1');
    assert.equal(result.plan_source, 'model');
    assert.equal(result.inference.mocked, true);
    assert.equal(result.inference.provider_calls, 2, 'start plan + objective-completion replan only');
    assert.equal(provider.calls, 2);
    assert.ok(result.actions > 5, 'ordinary movement/gather/read actions made no model calls');
    assert.ok(result.reasoning.initial.triggers.includes('no_active_objectives'));
    assert.ok(result.reasoning.replan.triggers.includes('objective_completed'));
    assert.ok(result.reasoning.replan.triggers.includes('important_discovery'));
    // One more report read must not call inference (not a strategic event).
    const actionsBefore = provider.calls;
    await mcp.tool('external_agent_memory', { limit: 5 });
    await mcp.tool('external_agent_inspect_wallet');
    await mcp.tool('external_agent_observe_world', { detail: 'compact' });
    assert.equal(provider.calls, actionsBefore);
  } finally {
    if (mcp) await mcp.close().catch(() => {});
    await service.stop();
  }
});

test('complete expedition session over MCP: connect, observe, plan, gather, cave fight/retreat, loot, return, remember and reconnect/resume', { timeout: 120_000 }, async () => {
  const service = await startLocalService({
    env: {
      EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
      EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
      EXTERNAL_AGENTS_WORLD_SPEED: '2000',
    },
  });
  const memoryDirectory = await mkdtemp(path.join(os.tmpdir(), 'agent-expedition-e2e-'));
  let mcp = null;
  let reconnected = null;
  try {
    const call = httpClient(service.baseUrl);
    const boot = await bootstrapAgent(call, {
      displayName: 'Expedition Scout',
      scopes: ['world:read', 'world:presence', 'world:say', 'feedback:read'],
    });
    const memoryFile = path.join(memoryDirectory, 'memory.json');
    const memory = new ExperienceMemory({ agentId: boot.agentId, file: memoryFile });
    await memory.load();
    mcp = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });
    const runtime = new ExpeditionRuntime({ mcp, memory, mode: 'memory', idPrefix: 'e2e-scout' });
    const first = await runtime.run({ role: 'explorer' });
    assert.equal(first.ok, true);
    assert.equal(first.resumed, false);
    assert.equal(first.plan_source, 'deterministic');
    assert.deepEqual(first.added_objectives.map(objective => `${objective.kind}:${objective.target}`), ['explore:cave-mouth', 'cave_clear:1', 'explore:plaza']);
    assert.ok(first.cave, 'cave expedition ran');
    assert.equal(first.cave.entered, true);
    assert.ok(first.cave.attacks >= 4, `attacked creatures: ${first.cave.attacks}`);
    assert.ok(first.cave.defends >= 1, 'defended at least once');
    assert.ok(first.cave.retreats >= 1, 'retreated at least once');
    assert.equal(first.cave.died, false);
    assert.ok(first.cave.cleared_floors.includes(1), `cleared floor 1: ${JSON.stringify(first.cave.cleared_floors)}`);
    assert.ok(first.cave.loot.includes('iron'), `looted iron chest: ${JSON.stringify(first.cave.loot)}`);
    assert.equal(first.gather.ok, true, `gathered after leaving the cave: ${JSON.stringify(first.gather)}`);
    assert.ok(first.wallet.credits > 0, 'test credits awarded by authoritative economy');
    assert.equal(first.wallet.real_transactions, false);
    assert.equal(first.inventory.equipped_weapon, 'iron');
    assert.ok(first.objectives.active.some(objective => objective.kind === 'explore' && objective.text.includes('plaza')), 'return objective remains active for reconnect');
    assert.ok(first.memory.top.some(entry => entry.kind === 'lesson' && entry.text.includes('looted iron')), JSON.stringify(first.memory.top));
    assert.equal(first.inference.provider_calls, 0, 'deterministic mode makes no inference call');
    assert.ok(first.objectives.recent_history.some(objective => objective.kind === 'cave_clear' && objective.status === 'completed'));
    assert.equal((await memory.load(), memory.summary().matches), 1);

    // Reconnect with a brand-new MCP process and the same credential.
    await mcp.close(); mcp = null;
    const resumedMemory = new ExperienceMemory({ agentId: boot.agentId, file: memoryFile });
    await resumedMemory.load();
    reconnected = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });
    const resumedRuntime = new ExpeditionRuntime({ mcp: reconnected, memory: resumedMemory, mode: 'memory', idPrefix: 'e2e-resume' });
    const second = await resumedRuntime.run({ role: 'explorer', resume: true });
    assert.equal(second.ok, true);
    assert.equal(second.resumed, true, 'active retained objective resumed');
    assert.ok(second.actions_executed.some(action => action.kind === 'explore' && action.target === 'plaza' && action.completed_action === 'inspected'), JSON.stringify(second.actions_executed));
    assert.ok(second.objectives.recent_history.some(objective => objective.kind === 'explore' && objective.status === 'completed'), JSON.stringify(second.objectives.recent_history));
    assert.equal(second.inventory.equipped_weapon, 'iron', 'equipment persisted across reconnect');
    assert.ok((second.inventory.materials.ore_copper || 0) >= 1, 'gathered material persisted across reconnect');
    assert.ok(second.memory.top.some(entry => entry.text.includes('looted iron')), 'server memory persisted across reconnect');
    assert.ok((second.wallet.credits || 0) >= first.wallet.credits, 'simulated credits persisted');
    assert.equal(second.inference.provider_calls, 0);
    assert.equal(resumedMemory.summary().matches, 2);
  } finally {
    if (mcp) await mcp.close().catch(() => {});
    if (reconnected) await reconnected.close().catch(() => {});
    await service.stop();
    await rm(memoryDirectory, { recursive: true, force: true });
  }
});
