import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startLocalService } from '../agent-runtime/local-service.js';
import { runFleet, formatFleetReport } from '../agent-runtime/fleet.js';

test('concurrent offline fleet explores, fights, gathers, extracts, recovers and reconnects with zero paid inference', { timeout: 120_000 }, async () => {
  const service = await startLocalService({
    env: {
      EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
      EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
      EXTERNAL_AGENTS_WORLD_SPEED: '2000',
      EXTERNAL_AGENTS_WORLD_MAX_AGENTS: '12',
    },
  });
  const memoryDirectory = await mkdtemp(path.join(os.tmpdir(), 'agent-fleet-test-memory-'));
  try {
    const report = await runFleet({
      baseUrl: service.baseUrl,
      dataDirectory: service.directory,
      memoryDirectory,
      agents: 3,
      roles: ['explorer', 'hunter', 'miner'],
      reconnect: true,
      batch: true,
      recoveryProbe: true,
      providerFactory: () => null,
      worldSpeed: 2_000,
    });
    assert.equal(report.totals.agents, 3);
    assert.equal(report.totals.agents_ok, 3);
    assert.equal(report.totals.inference_calls, 0, 'offline fleet makes no inference calls');
    assert.equal(report.totals.paid_inference_calls, 0);
    assert.equal(report.totals.tool_errors, 0, JSON.stringify(report.agents.map(agent => agent.mcp)));
    assert.ok(report.totals.successful_actions >= 8, JSON.stringify(report.totals));
    assert.ok(report.wall_ms > 0 && report.wall_ms < 90_000, `concurrent wall time ${report.wall_ms}`);
    const explorer = report.agents.find(agent => agent.role === 'explorer');
    const hunter = report.agents.find(agent => agent.role === 'hunter');
    const miner = report.agents.find(agent => agent.role === 'miner');
    assert.equal(explorer.first.cave.entered, true);
    assert.equal(explorer.first.cave.died, false);
    assert.ok(explorer.first.cave.cleared_floors.includes(1));
    assert.ok(explorer.first.cave.loot.includes('iron'));
    assert.ok(explorer.first.cave.attacks >= 4);
    assert.ok(explorer.first.cave.retreats >= 1);
    assert.equal(explorer.first.gather.ok, true);
    assert.equal(explorer.first.inference_calls, 0);
    assert.equal(explorer.reconnect.resumed, true);
    assert.equal(explorer.reconnect.inventory.equipped_weapon, 'iron', 'equipment persists over reconnect');
    assert.equal(explorer.reconnect.inventory.materials.ore_copper, 1, 'gathered material persists over reconnect');
    assert.equal(hunter.first.cave.entered, true);
    assert.ok(hunter.first.cave.kills >= 1);
    assert.equal(hunter.first.gather, null);
    assert.equal(miner.first.gather.ok, true);
    assert.equal(miner.first.gather.node_id, 'herb-north-1', 'fleet assigns a distinct resource node to avoid contention');
    assert.equal(miner.reconnect.resumed, true);
    assert.equal(miner.reconnect.inventory.materials.herb, 1);
    assert.equal(report.totals.gathers, 2, 'both parallel gathers succeeded on distinct nodes');
    assert.ok(report.totals.agents_resumed >= 2);
    assert.ok(report.totals.attacks >= 4);
    assert.ok(report.totals.kills >= 1);
    assert.equal(report.totals.loot, 1);
    assert.ok(report.recovery_probe, 'authoritative recovery probe ran concurrently');
    assert.equal(report.recovery_probe.ok, true, JSON.stringify(report.recovery_probe));
    assert.equal(report.recovery_probe.died, true);
    assert.equal(report.recovery_probe.recovered, true);
    assert.equal(report.recovery_probe.fresh_run, true);
    assert.equal(report.recovery_probe.cave_status, 'dead');
    assert.equal(report.recovery_probe.inference_calls, 0);
    assert.equal(report.recovery_probe.paid_inference_calls, 0);
    assert.ok(report.recovery_probe.wall_ms < 90_000);
    assert.ok(report.totals.agents_recovered >= 1);
    assert.equal(report.totals.recovery_probe_ok, true);
    assert.ok(report.totals.tool_calls > report.totals.agents, 'request volume measured from real MCP clients');
    assert.ok(report.totals.mcp_requests >= report.totals.tool_calls);
    assert.ok(report.totals.bytes_received > 0);
    // Persistence overhead: batching coalesces writes and duplicates are skipped.
    assert.ok(report.persistence);
    assert.ok(report.persistence.store_writes > 0);
    assert.ok(report.persistence.store_writes <= report.persistence.persist_requests, 'store writes are coalesced/de-duplicated');
    assert.ok(report.persistence.batch_requests >= 1);
    assert.ok(report.persistence.deferred_flushes >= 1);
    assert.ok(report.persistence.compact_observations >= 1);
    // Durable data stays bounded and memory files exist for reconnect.
    assert.ok(report.storage.gameplay_document_bytes > 0 && report.storage.gameplay_document_bytes < 250_000, `gameplay document ${report.storage.gameplay_document_bytes} bytes`);
    assert.ok(report.storage.memory_files_bytes > 0);
    assert.ok(report.memory.heap_used_after_bytes > 0);
    assert.ok(Array.isArray(report.config.roles));
    assert.match(formatFleetReport(report), /Inference calls: 0 \(paid 0\)/);
  } finally {
    await service.stop();
    await rm(memoryDirectory, { recursive: true, force: true });
  }
});
