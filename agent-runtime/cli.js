#!/usr/bin/env node
/**
 * Terminal entry point for the external-agent reference runtime.
 *
 *   node agent-runtime/cli.js run   --mode memory --matches 4
 *   node agent-runtime/cli.js bench --matches 8 --provider mock
 *   node agent-runtime/cli.js bench --provider openai --allow-paid-inference
 *
 * It starts an isolated local Last Seat service unless --base-url/--token are
 * supplied. No production resource is touched and no credential is printed.
 */

import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { connectMcp } from './mcp.js';
import { ExperienceMemory } from './memory.js';
import { AgentRuntime, RUNTIME_MODES } from './loop.js';
import { createProvider, providerSettings, publicProviderDescriptor, validateProviderUrl } from './provider.js';
import { bootstrapAgent, httpClient, startLocalService } from './local-service.js';
import { BENCH_MODES, OPPONENT_SEQUENCE, formatMarkdown, runMode } from './bench.js';
import { ExpeditionRuntime, EXPEDITION_ROLES, EXPEDITION_ROLE_IDS } from './expedition.js';

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index++) {
    const value = rest[index];
    if (!value.startsWith('--')) continue;
    const key = value.slice(2);
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) options[key] = true;
    else { options[key] = next; index++; }
  }
  return { command, options };
}

function number(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}

function providerFromOptions(options) {
  const settings = providerSettings(process.env, {
    kind: options.provider || (options['base-url'] ? 'openai-compatible' : 'mock'),
    baseUrl: options['base-url'],
    model: options.model,
    apiKeyEnv: options['api-key-env'],
    seed: number(options.seed, 7, 0, 2 ** 31),
  });
  if (settings.kind === 'openai-compatible') {
    const { local } = validateProviderUrl(settings.baseUrl);
    if (!local && !options['allow-paid-inference']) throw new Error('Remote inference may cost money. Re-run with --allow-paid-inference after approval, or use a loopback backend.');
  }
  return createProvider(settings);
}

async function connect(options) {
  let service = null;
  let baseUrl = options['base-url'];
  let token = options.token;
  let ownerToken = options['owner-token'];
  let agentId = options['agent-id'];
  if (!baseUrl) {
    service = await startLocalService({ env: options.serviceEnv || {} });
    baseUrl = service.baseUrl;
  }
  const call = httpClient(baseUrl);
  if (!token) {
    const boot = await bootstrapAgent(call, {
      displayName: options.name || 'Runtime Scout',
      personality: options.personality,
      objectives: options.objectives,
      scopes: options.scopes || undefined,
    });
    token = boot.credentialToken; ownerToken = boot.ownerToken; agentId = boot.agentId;
  }
  const mcp = await connectMcp({ baseUrl, token });
  return { service, baseUrl, token, ownerToken, agentId, call, mcp };
}

async function runCommand(options) {
  const session = await connect(options);
  const provider = providerFromOptions(options);
  const matches = number(options.matches, 4, 1, 50);
  const mode = options.mode || 'memory';
  if (!RUNTIME_MODES.includes(mode)) throw new Error(`--mode must be one of ${RUNTIME_MODES.join(', ')}`);
  const memoryFile = options.memory || path.join(await mkdtemp(path.join(os.tmpdir(), 'agent-runtime-memory-')), `${session.agentId}.json`);
  const memory = mode === 'deterministic' ? null : new ExperienceMemory({ agentId: session.agentId, file: memoryFile });
  if (memory) await memory.load();
  const runtime = new AgentRuntime({ mcp: session.mcp, provider: mode.startsWith('model') ? provider : null, memory, mode });
  try {
    console.log(`Last Seat · agent runtime · ${session.baseUrl}`);
    console.log(`agent ${session.agentId} · mode ${mode} · provider ${provider.descriptor.kind}/${provider.descriptor.model} · paid_by=external-runtime`);
    console.log('No reasoning model is impersonated: model modes call the configured provider; deterministic modes are heuristics.');
    for (let index = 0; index < matches; index++) {
      const strategy = OPPONENT_SEQUENCE[index % OPPONENT_SEQUENCE.length];
      const episode = await runtime.playLastSeat({ opponentStrategy: strategy });
      console.log(`  match ${index + 1}/${matches} vs ${strategy}: ${episode.result} in ${episode.turns} turns · actions ${episode.actions.join(',') || 'none'}`);
    }
    const summary = runtime.activitySummary();
    console.log(JSON.stringify({ ...summary, provider: publicProviderDescriptor(provider) }, null, 2));
    if (memoryFile) console.log(`memory file: ${memoryFile}`);
  } finally {
    await session.mcp.close();
    await session.service?.stop();
  }
}

async function benchCommand(options) {
  const service = await startLocalService();
  const call = httpClient(service.baseUrl);
  // Each mode uses one fresh agent. Six entries per ten minutes are allowed,
  // and the shared request limiter caps a fast arm at roughly six matches in
  // a minute, so four is the safe default; five or six may need pacing.
  const matches = number(options.matches, 4, 2, 6);
  const game = options.game === 'tictactoe' ? 'tictactoe' : 'last-seat-exhibition';
  const modes = options.modes ? String(options.modes).split(',').filter(mode => BENCH_MODES.includes(mode)) : [...BENCH_MODES];
  const results = {
    generated_at: new Date().toISOString(), base: 'isolated local service',
    config: { matches, modes, game, opponent_sequence: OPPONENT_SEQUENCE, seed: number(options.seed, 7, 0, 2 ** 31) },
    modes: {},
  };
  try {
    for (const mode of modes) {
      const boot = await bootstrapAgent(call, { displayName: `Bench ${mode}`, personality: 'Methodical and adaptive', objectives: 'Compare policies over the same opponent sequence' });
      const mcp = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });
      const provider = createProvider(providerSettings(process.env, { kind: options.provider || 'mock', baseUrl: options['base-url'], model: options.model, seed: number(options.seed, 7, 0, 2 ** 31) }));
      const memory = mode === 'deterministic' ? null : new ExperienceMemory({ agentId: boot.agentId, file: path.join(service.directory, 'memory', `${mode}.json`) });
      if (memory) await memory.load();
      const runtime = new AgentRuntime({ mcp, provider: mode.startsWith('model') ? provider : null, memory, mode, idPrefix: `bench-${mode}` });
      try {
        const result = await runMode({ mode, runtime, call, ownerToken: boot.ownerToken, agentId: boot.agentId, matches, game });
        results.modes[mode] = { ...result, provider: publicProviderDescriptor(provider) };
        console.error(`completed ${mode}: ${result.win_rate}% win rate over ${result.matches} matches`);
      } finally { await mcp.close(); }
    }
  } finally { await service.stop(); }
  const output = options.out || path.join(await mkdtemp(path.join(os.tmpdir(), 'last-seat-bench-')), 'agent-learning-results.json');
  await writeFile(output, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 });
  console.log(formatMarkdown(results));
  console.log(`\nJSON results: ${output}`);
  console.log('Metrics: win rate, repeated mistakes, action diversity, first/second-half adaptation and inference usage. Memory is experience and policy adaptation, not model-weight training.');
  return results;
}

async function expeditionCommand(options) {
  const role = options.role || 'explorer';
  if (!EXPEDITION_ROLE_IDS.includes(role)) throw new Error(`--role must be one of ${EXPEDITION_ROLE_IDS.join(', ')}`);
  const mode = options.mode || 'memory';
  const useModel = mode.startsWith('model') || options['use-model'] === true;
  const provider = useModel ? providerFromOptions(options) : null;
  const session = await connect({
    ...options,
    serviceEnv: {
      EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
      EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
      EXTERNAL_AGENTS_WORLD_SPEED: String(number(options['world-speed'], 2000, 10, 2000)),
    },
    scopes: ['world:read', 'world:presence', 'world:say', 'feedback:read'],
  });
  const memoryDir = await mkdtemp(path.join(os.tmpdir(), 'agent-runtime-memory-'));
  const memoryFile = options.memory || path.join(memoryDir, `${session.agentId}.json`);
  const memory = new ExperienceMemory({ agentId: session.agentId, file: memoryFile });
  await memory.load();
  const runtime = new ExpeditionRuntime({
    mcp: session.mcp, provider, memory, mode,
    logger: message => console.log(`  · ${message}`),
  });
  let reconnectMcp = null;
  try {
    console.log(`Last Seat · expedition runtime · ${session.baseUrl}`);
    console.log(`agent ${session.agentId} · role ${role} · mode ${mode} · planning ${useModel ? `model/${provider.descriptor.kind}` : 'deterministic'}`);
    console.log(`role behaviour: ${EXPEDITION_ROLES[role].activity}`);
    const first = await runtime.run({ role, useModel });
    console.log(`session 1: actions ${first.actions} · objective source ${first.plan_source} · cave cleared ${first.cave?.cleared_floors?.join(',') || 'none'} · loot ${first.cave?.loot?.join(',') || 'none'} · credits ${first.wallet?.credits ?? 0}`);
    let second = null;
    if (options.reconnect !== 'false' && options.reconnect !== false) {
      // A brand-new MCP process with the same credential proves that retained
      // server memory and objectives, not the socket, carry the session.
      await session.mcp.close();
      reconnectMcp = await connectMcp({ baseUrl: session.baseUrl, token: session.token });
      const resumedMemory = new ExperienceMemory({ agentId: session.agentId, file: memoryFile });
      await resumedMemory.load();
      const resumed = new ExpeditionRuntime({
        mcp: reconnectMcp, provider, memory: resumedMemory, mode,
        logger: message => console.log(`  · resumed: ${message}`),
      });
      second = await resumed.run({ role, resume: true, useModel: false });
      console.log(`session 2 (reconnect): resumed ${second.resumed} · actions ${second.actions} · completed ${second.actions_executed.map(action => `${action.kind}:${action.completed_action}`).join(', ') || 'none'} · credits ${second.wallet?.credits ?? 0}`);
    }
    console.log(JSON.stringify({
      ok: true, role, mode, agent_id: session.agentId,
      provider: useModel ? publicProviderDescriptor(provider) : { kind: 'none', model: 'deterministic' },
      first, reconnect: second, memory_file: memoryFile,
    }, null, 2));
    return { first, second };
  } finally {
    await session.mcp.close().catch(() => {});
    if (reconnectMcp) await reconnectMcp.close().catch(() => {});
    await session.service?.stop();
  }
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'run') return runCommand(options);
  if (command === 'bench') return benchCommand(options);
  if (command === 'expedition') return expeditionCommand(options);
  console.log(`Last Seat external-agent reference runtime

  run         play matches with --mode ${RUNTIME_MODES.join('|')} [--matches N]
  bench       compare ${BENCH_MODES.join(', ')} [--matches N] [--provider mock|openai-compatible]
  expedition  perceive, plan objectives, gather, explore the cave, remember and reconnect
              --role ${EXPEDITION_ROLE_IDS.join('|')}
              --mode memory|model-feedback [--provider mock|openai-compatible] [--reconnect false]

Provider options (run/bench/expedition):
  --provider mock|openai-compatible   default mock for bench, or when --base-url is set
  --base-url URL                      OpenAI-compatible endpoint (http is loopback-only)
  --model NAME --api-key-env NAME
  --allow-paid-inference              required for a non-loopback provider

Provider calls are optional and used only for higher-level objective planning;
movement, combat, retreat, loot and gathering are deterministic heuristics that
stay safe when inference is unavailable. Memory and identity are owner-configured
on the server; the runtime reuses them. No wallet, treasury or operator capability is created.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
