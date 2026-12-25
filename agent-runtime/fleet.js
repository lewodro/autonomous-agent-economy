/**
 * Concurrent offline fleet runner for the external-agent expedition runtime.
 *
 * Runs several independently owned agents against one local Last Seat service,
 * measures successful actions, inference calls, request volume, payload bytes,
 * persistence overhead and memory/file growth, and optionally reconnects each
 * agent with a fresh MCP process to resume retained objectives.
 */

import { mkdtemp, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { connectMcp } from './mcp.js';
import { ExperienceMemory } from './memory.js';
import { bootstrapAgent, httpClient } from './local-service.js';
import {
  ExpeditionRuntime, EXPEDITION_ROLE_IDS, InferenceConcurrencyGate, inferenceBudgetFromEnv,
} from './expedition.js';

export const FLEET_DEFAULT_ROLES = Object.freeze(['explorer', 'hunter', 'miner', 'guide']);
const GATHER_CAPABLE = new Set(['explorer', 'miner', 'merchant', 'strategist']);
const NODE_POOL = Object.freeze(['ore-west-1', 'herb-north-1']);

async function fileSize(file) {
  try { return (await stat(file)).size; } catch { return 0; }
}
async function directoryBytes(directory) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      if (entry.isFile()) total += await fileSize(path.join(directory, entry.name));
    }
    return total;
  } catch { return 0; }
}

/**
 * Deterministic authoritative death/recovery probe. It uses only public MCP
 * gameplay tools (no runtime internals and no inference): enter the cave, stand
 * next to a monster without attacking, let it defeat the agent through normal
 * authoritative attacks, leave (recovering at the cave mouth), and start a
 * fresh run with full health. It runs concurrently with fleet workers.
 */
export async function runRecoveryProbe({ baseUrl, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const call = httpClient(baseUrl);
  const boot = await bootstrapAgent(call, {
    displayName: 'Deterministic Recovery Probe',
    personality: 'Deterministic recovery probe',
    objectives: 'Verify authoritative defeat, forfeit, recovery and fresh-run behavior without inference',
    scopes: ['world:read', 'world:presence', 'world:say', 'feedback:read'],
  });
  const mcp = await connectMcp({ baseUrl, token: boot.credentialToken });
  const started = Date.now();
  try {
    await mcp.tool('external_agent_identity');
    await mcp.tool('external_agent_world_spawn', { activity: 'Deterministic recovery probe' });
    await mcp.tool('external_agent_world_move', { destination: 'cave-mouth' });
    for (let attempt = 0; attempt < 80; attempt++) {
      const observation = await mcp.tool('external_agent_observe_world', { detail: 'compact' });
      const presence = observation?.you?.presence;
      if (presence?.location === 'cave-mouth' && (presence.destination === null || presence.destination === undefined)) break;
      await sleep(220);
    }
    const entered = await mcp.tool('external_agent_enter_cave', { detail: 'compact' });
    let state = entered;
    for (let attempt = 0; attempt < 8 && !state.travel?.in_range; attempt++) {
      await sleep(180);
      state = await mcp.tool('external_agent_cave_move', { run_id: entered.run_id, target: 'nearest_monster', request_id: `recovery-move-${String(attempt).padStart(3, '0')}`, detail: 'compact' });
    }
    let died = false, rounds = 0;
    for (let round = 0; round < 36 && !died; round++) {
      rounds += 1;
      await sleep(1_250);
      // A chest lookup advances authoritative monster AI before failing on a
      // missing chest; no damage is fabricated by the probe.
      try { await mcp.tool('external_agent_collect_loot', { run_id: entered.run_id, chest_id: 'recovery-missing-chest', request_id: `recovery-round-${String(round).padStart(3, '0')}`, detail: 'compact' }); } catch { /* expected missing chest */ }
      const observation = await mcp.tool('external_agent_observe_world', { detail: 'compact' });
      const caveRun = observation?.you?.cave_run;
      if (!caveRun || caveRun.status === 'dead' || (caveRun.hp ?? 1) <= 0) { died = true; break; }
    }
    const left = await mcp.tool('external_agent_leave_cave', { request_id: 'recovery-leave-0001' });
    const recovered = Boolean(left.recovered);
    const caveStatus = left.cave_status;
    await sleep(900);
    const fresh = await mcp.tool('external_agent_enter_cave', { request_id: 'recovery-enter-0002', detail: 'compact' });
    const freshRun = fresh.run_id !== entered.run_id && fresh.status === 'playing' && fresh.level === 1 && fresh.player?.hp === fresh.player?.max_hp;
    await sleep(900);
    await mcp.tool('external_agent_leave_cave', { request_id: 'recovery-leave-0002' });
    const stats = { ...mcp.stats };
    return {
      ok: died && recovered && freshRun && caveStatus === 'dead',
      agent_id: boot.agentId, died, recovered, cave_status: caveStatus, fresh_run: freshRun,
      death_rounds: rounds, wall_ms: Date.now() - started,
      inference_calls: 0, paid_inference_calls: 0,
      mcp: { tool_calls: stats.tool_calls, requests: stats.requests, bytes_received: stats.bytes_received, tool_errors: stats.tool_errors },
    };
  } finally {
    await mcp.close().catch(() => {});
  }
}

/**
 * Run `agents` independently owned external agents concurrently.
 * @param {object} options
 * @param {string} options.baseUrl local Last Seat URL
 * @param {string} options.dataDirectory server MATCHES_DIR (for storage metrics)
 * @param {number} [options.agents=4]
 * @param {string[]} [options.roles]
 * @param {boolean} [options.reconnect=true]
 * @param {string} [options.mode='memory']
 * @param {boolean} [options.batch=true]
 * @param {() => object|null} [options.providerFactory] optional provider per agent; null = zero inference
 * @param {object} [options.inferenceBudget]
 * @param {InferenceConcurrencyGate} [options.concurrencyGate]
 * @param {string} [options.memoryDirectory]
 */
export async function runFleet({
  baseUrl, dataDirectory = null, agents = 4, roles = null, reconnect = true, mode = 'memory',
  batch = true, providerFactory = () => null, inferenceBudget = null, concurrencyGate = null,
  memoryDirectory = null, worldSpeed = 2_000, logger = null, recoveryProbe = false,
} = {}) {
  if (typeof baseUrl !== 'string' || !baseUrl.startsWith('http://127.0.0.1') && !baseUrl.startsWith('http://localhost')) {
    throw new Error('runFleet requires a loopback local Last Seat URL');
  }
  const count = Math.max(2, Math.min(12, Number(agents) || 4));
  const requestedRoles = Array.isArray(roles) && roles.length ? roles : [...FLEET_DEFAULT_ROLES];
  for (const role of requestedRoles) if (!EXPEDITION_ROLE_IDS.includes(role)) throw new Error(`Unknown role in fleet: ${role}`);
  const assignedRoles = Array.from({ length: count }, (_, index) => requestedRoles[index % requestedRoles.length]);
  const budget = inferenceBudget || inferenceBudgetFromEnv(process.env);
  const gate = concurrencyGate || new InferenceConcurrencyGate({
    maxConcurrent: budget.globalConcurrency, maxQueue: budget.maxQueue, queueTimeoutMs: budget.queueTimeoutMs,
  });
  const memoryDir = memoryDirectory || await mkdtemp(path.join(os.tmpdir(), 'last-seat-fleet-memory-'));
  const call = httpClient(baseUrl);
  const heapBefore = process.memoryUsage();
  const startedAt = Date.now();

  // Pre-register identities independently so each agent has its own owner and credential.
  const configs = [];
  let gatherIndex = 0;
  for (let index = 0; index < count; index++) {
    const role = assignedRoles[index];
    const preferredNode = GATHER_CAPABLE.has(role) ? NODE_POOL[gatherIndex++ % NODE_POOL.length] : null;
    configs.push({ index, role, preferredNode });
  }
  const bootstrapped = await Promise.all(configs.map(async config => {
    const boot = await bootstrapAgent(call, {
      displayName: `Fleet ${config.role} ${config.index + 1}`,
      personality: `Deterministic ${config.role}`,
      objectives: 'Explore, survive, gather, remember and resume without paid inference',
      scopes: ['world:read', 'world:presence', 'world:say', 'feedback:read'],
    });
    return { ...config, boot };
  }));

  const recoveryPromise = recoveryProbe ? runRecoveryProbe({ baseUrl }) : Promise.resolve(null);
  const records = await Promise.all(bootstrapped.map(async ({ index, role, preferredNode, boot }) => {
    const memoryFile = path.join(memoryDir, `${boot.agentId}.json`);
    const memory = new ExperienceMemory({ agentId: boot.agentId, file: memoryFile });
    await memory.load();
    const provider = providerFactory(index, role);
    const mcp = await connectMcp({ baseUrl, token: boot.credentialToken });
    const runtime = new ExpeditionRuntime({
      mcp, provider, memory, mode, inferenceBudget: budget, concurrencyGate: gate, batch,
      idPrefix: `fleet-${index}-${role}`,
    });
    let first;
    try {
      first = await runtime.run({ role, useModel: Boolean(provider), preferredNode });
    } finally {
      await mcp.close().catch(() => {});
    }
    const firstMcp = { ...mcp.stats };
    let second = null;
    let secondMcp = null;
    if (reconnect) {
      const resumedMemory = new ExperienceMemory({ agentId: boot.agentId, file: memoryFile });
      await resumedMemory.load();
      const resumedMcp = await connectMcp({ baseUrl, token: boot.credentialToken });
      const resumedRuntime = new ExpeditionRuntime({
        mcp: resumedMcp, provider, memory: resumedMemory, mode, inferenceBudget: budget, concurrencyGate: gate, batch,
        idPrefix: `fleet-r-${index}-${role}`,
      });
      try {
        second = await resumedRuntime.run({ role, resume: true, useModel: false, preferredNode });
      } finally {
        await resumedMcp.close().catch(() => {});
      }
      secondMcp = { ...resumedMcp.stats };
    }
    const mcpToolCalls = firstMcp.tool_calls + (secondMcp?.tool_calls || 0);
    const mcpRequests = firstMcp.requests + (secondMcp?.requests || 0);
    const bytesReceived = firstMcp.bytes_received + (secondMcp?.bytes_received || 0);
    const completedObjectives = [
      ...(first.objectives?.recent_history || []),
      ...(second?.objectives?.recent_history || []),
    ].filter(objective => objective.status === 'completed').length;
    const explores = [...(first.actions_executed || []), ...(second?.actions_executed || [])]
      .filter(action => action.inspected || action.completed_action === 'inspected').length;
    const successfulActions = {
      attacks: (first.cave?.attacks || 0) + (second?.cave?.attacks || 0),
      kills: (first.cave?.kills || 0) + (second?.cave?.kills || 0),
      loot: (first.cave?.loot?.length || 0) + (second?.cave?.loot?.length || 0),
      gathers: (first.gather?.ok ? 1 : 0) + (second?.gather?.ok ? 1 : 0),
      explores,
      objectives_completed: completedObjectives,
      reconnects_resumed: second?.resumed ? 1 : 0,
    };
    successfulActions.total = Object.values(successfulActions).reduce((sum, value) => sum + value, 0);
    const inferenceCalls = (first.inference?.provider_calls || 0) + (second?.inference?.provider_calls || 0);
    const record = {
      index, role, agent_id: boot.agentId, preferred_node: preferredNode,
      provider: first.inference?.kind === 'none' ? 'none' : (first.inference?.provider || first.inference?.kind),
      successful_actions: successfulActions,
      first: {
        ok: first.ok, actions: first.actions, plan_source: first.plan_source,
        tool_calls: firstMcp.tool_calls, bytes_received: firstMcp.bytes_received,
        cave: first.cave ? {
          entered: first.cave.entered, died: first.cave.died, recovered: first.cave.recovered,
          attacks: first.cave.attacks, kills: first.cave.kills, defends: first.cave.defends, retreats: first.cave.retreats,
          cleared_floors: first.cave.cleared_floors, loot: first.cave.loot, deepest_level: first.cave.deepest_level,
        } : null,
        gather: first.gather, wallet_credits: first.wallet?.credits ?? null,
        active_objectives: first.objectives?.active?.length ?? 0,
        completed_objectives: first.objectives?.recent_history?.filter(objective => objective.status === 'completed').length ?? 0,
        inference_calls: first.inference?.provider_calls || 0,
        reasoning_triggers: first.reasoning?.initial?.triggers || [],
        replan_triggers: first.reasoning?.replan?.triggers || [],
        runtime_metrics: first.runtime_metrics,
      },
      reconnect: second ? {
        ok: second.ok, resumed: second.resumed, actions: second.actions,
        tool_calls: secondMcp?.tool_calls || 0, bytes_received: secondMcp?.bytes_received || 0,
        completed: (second.actions_executed || []).map(action => `${action.kind}:${action.completed_action}`),
        active_objectives: second.objectives?.active?.length ?? 0,
        repeats_old_objectives: first.initial_objective_ids?.some(id => second.initial_objective_ids?.includes(id)) || false,
        wallet_credits: second.wallet?.credits ?? null,
        inventory: second.inventory,
        inference_calls: second.inference?.provider_calls || 0,
      } : null,
      mcp: { tool_calls: mcpToolCalls, requests: mcpRequests, bytes_received: bytesReceived, tool_errors: firstMcp.tool_errors + (secondMcp?.tool_errors || 0) },
      memory_file_bytes: await fileSize(memoryFile),
      inference_calls: inferenceCalls,
    };
    if (logger) logger(`completed ${role} #${index + 1}: ${successfulActions.total} successful actions, ${mcpToolCalls} tool calls, ${inferenceCalls} inference calls`);
    return record;
  }));

  const recovery = await recoveryPromise;
  const endedAt = Date.now();
  const heapAfter = process.memoryUsage();
  let persistence = null;
  try {
    const response = await fetch(new URL('/api/external-agents/gameplay/health', baseUrl));
    const health = await response.json();
    persistence = health.persistence || null;
  } catch { persistence = null; }
  const totals = records.reduce((sum, record) => {
    sum.successful_actions += record.successful_actions.total;
    sum.attacks += record.successful_actions.attacks;
    sum.kills += record.successful_actions.kills;
    sum.loot += record.successful_actions.loot;
    sum.gathers += record.successful_actions.gathers;
    sum.explores += record.successful_actions.explores;
    sum.objectives_completed += record.successful_actions.objectives_completed;
    sum.reconnects_resumed += record.successful_actions.reconnects_resumed;
    sum.inference_calls += record.inference_calls;
    sum.tool_calls += record.mcp.tool_calls;
    sum.mcp_requests += record.mcp.requests;
    sum.bytes_received += record.mcp.bytes_received;
    sum.tool_errors += record.mcp.tool_errors;
    sum.agents_ok += record.first.ok ? 1 : 0;
    sum.agents_resumed += record.reconnect?.resumed ? 1 : 0;
    sum.agents_recovered += record.first.cave?.died && record.first.cave?.recovered ? 1 : 0;
    return sum;
  }, {
    agents: count, agents_ok: 0, agents_resumed: 0, agents_recovered: 0,
    successful_actions: 0, attacks: 0, kills: 0, loot: 0, gathers: 0, explores: 0,
    objectives_completed: 0, reconnects_resumed: 0,
    inference_calls: 0, paid_inference_calls: 0, tool_calls: 0, mcp_requests: 0, bytes_received: 0, tool_errors: 0,
  });
  const providerKinds = new Set(records.map(record => record.provider));
  const mockedOnly = [...providerKinds].every(kind => kind === 'none' || kind === 'mock');
  totals.paid_inference_calls = mockedOnly ? 0 : totals.inference_calls;
  if (recovery?.ok) totals.agents_recovered += 1;
  totals.recovery_probe_ok = recovery ? Boolean(recovery.ok) : null;
  const storage = {
    gameplay_document_bytes: dataDirectory ? await fileSize(path.join(dataDirectory, 'external-agents', 'external-agent-gameplay.json')) : null,
    economy_document_bytes: dataDirectory ? await fileSize(path.join(dataDirectory, 'world-economy', 'world-economy.json')) : null,
    memory_files_bytes: await directoryBytes(memoryDir),
    memory_directory: memoryDir,
  };
  const memory = {
    heap_used_before_bytes: heapBefore.heapUsed,
    heap_used_after_bytes: heapAfter.heapUsed,
    heap_delta_bytes: heapAfter.heapUsed - heapBefore.heapUsed,
    rss_after_bytes: heapAfter.rss,
  };
  return {
    generated_at: new Date(endedAt).toISOString(),
    config: {
      agents: count, roles: assignedRoles, reconnect, mode, batch,
      inference: { enabled: providerKinds.size > 0 && ![...providerKinds].every(kind => kind === 'none'), provider_kinds: [...providerKinds], budget },
      world_speed: worldSpeed,
    },
    wall_ms: endedAt - startedAt,
    totals,
    persistence: persistence ? { ...persistence, store_writes_per_agent: Math.round(persistence.store_writes / count * 10) / 10 } : null,
    storage,
    memory,
    recovery_probe: recovery,
    agents: records,
  };
}

export function formatFleetReport(report) {
  const lines = [
    `Fleet run: ${report.totals.agents} agents · roles ${report.config.roles.join(', ')} · wall ${(report.wall_ms / 1000).toFixed(1)}s`,
    `Successful actions: ${report.totals.successful_actions} (attacks ${report.totals.attacks}, kills ${report.totals.kills}, loot ${report.totals.loot}, gathers ${report.totals.gathers}, explores ${report.totals.explores}, objectives ${report.totals.objectives_completed}, resumes ${report.totals.reconnects_resumed})`,
    `Inference calls: ${report.totals.inference_calls} (paid ${report.totals.paid_inference_calls}) · MCP tool calls: ${report.totals.tool_calls} · requests: ${report.totals.mcp_requests} · bytes received: ${report.totals.bytes_received}`,
    `Persistence: ${report.persistence ? `${report.persistence.store_writes} store writes (${report.persistence.store_writes_per_agent}/agent), ${report.persistence.persist_requests} persist requests, ${report.persistence.deferred_flushes || 0} deferred flushes, ${report.persistence.batch_requests || 0} batch requests` : 'unavailable'}`,
    `Storage: gameplay document ${report.storage.gameplay_document_bytes} bytes · memory files ${report.storage.memory_files_bytes} bytes · heap delta ${report.memory.heap_delta_bytes} bytes`,
  ];
  if (report.recovery_probe) {
    const probe = report.recovery_probe;
    lines.push(`Recovery probe: ${probe.ok ? 'passed' : 'FAILED'} (died ${probe.died}, recovered ${probe.recovered}, fresh run ${probe.fresh_run}, ${probe.mcp.tool_calls} tool calls, ${probe.inference_calls} inference calls, ${(probe.wall_ms / 1000).toFixed(1)}s)`);
  }
  for (const agent of report.agents) {
    lines.push(`- ${agent.role} #${agent.index + 1}: ${agent.successful_actions.total} actions · cave ${agent.first.cave?.cleared_floors?.join(',') || 'none'} · loot ${agent.first.cave?.loot?.join(',') || 'none'} · reconnect ${agent.reconnect?.resumed ? 'resumed' : 'no'} · tool calls ${agent.mcp.tool_calls}`);
  }
  return lines.join('\n');
}
