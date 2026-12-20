#!/usr/bin/env node
/**
 * Terminal entry point for the external-agent reference runtime.
 *
 *   node agent-runtime/cli.js init   --config agent.json --preset ollama
 *   node agent-runtime/cli.js check  --config agent.json [--probe]
 *   node agent-runtime/cli.js run    --config agent.json --goals 2
 *   node agent-runtime/cli.js resume --config agent.json --session .last-seat-agent/session.json
 *   node agent-runtime/cli.js report --session .last-seat-agent/session.json
 *   node agent-runtime/cli.js bench  --game tictactoe --matches 4 --provider mock
 *
 * With no --base-url/--token, run/resume start an isolated local Last Seat
 * service for the duration of the command. To resume across processes, point
 * --base-url at a running service and provide the scoped credential through
 * --token or the credential environment variable named in the config (never a
 * file). No credential is printed or persisted. No production resource is
 * touched and remote paid inference requires --allow-paid-inference.
 */

import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { connectMcp } from './mcp.js';
import { ExperienceMemory } from './memory.js';
import { AgentRuntime, RUNTIME_MODES } from './loop.js';
import { createProvider, MockProvider } from './provider.js';
import {
  CONFIG_HELP, PROVIDER_PRESETS, createProviderFromConfig, defaultConfig, providerSummary,
  resolveConfig, resolveProvider, writeConfigTemplate,
} from './config.js';
import { SessionStore } from './session.js';
import { assertPublicReport, buildReport, formatReport } from './report.js';
import { bootstrapAgent, httpClient, startLocalService } from './local-service.js';
import { BENCH_MODES, OPPONENT_SEQUENCE, formatMarkdown, runMode } from './bench.js';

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

function allowPaidFrom(options, env = process.env) {
  return options['allow-paid-inference'] === true || env.AGENT_ALLOW_PAID_INFERENCE === '1';
}

async function buildConfig(options, env = process.env) {
  const overrides = { provider: {}, runtime: {}, budget: {}, agent: {}, session: {}, local_service: {} };
  if (options.provider) overrides.provider.preset = options.provider;
  if (options['base-url']) overrides.provider.base_url = options['base-url'];
  if (options.model) overrides.provider.model = options.model;
  if (options['api-key-env']) overrides.provider.api_key_env = options['api-key-env'];
  if (options.seed !== undefined) overrides.provider.seed = number(options.seed, 7, 0, 2 ** 31);
  if (options.temperature !== undefined) overrides.provider.temperature = number(options.temperature, 0, 0, 2);
  if (options.mode) overrides.runtime.mode = options.mode;
  if (options['max-turns'] !== undefined) overrides.runtime.max_turns = number(options['max-turns'], 60, 1, 200);
  if (options.goals !== undefined && options.goal === undefined) overrides.runtime.goal_rounds = number(options.goals, 2, 1, 50);
  const budgetFlags = {
    'max-provider-calls': 'max_provider_calls', 'max-tokens': 'max_tokens', 'max-matches': 'max_matches',
    'max-world-moves': 'max_world_moves', 'max-actions': 'max_actions', 'max-session-ms': 'max_session_ms',
  };
  for (const [flag, key] of Object.entries(budgetFlags)) if (options[flag] !== undefined) overrides.budget[key] = Number(options[flag]);
  if (options.name) overrides.agent.display_name = options.name;
  if (options.personality) overrides.agent.personality = options.personality;
  if (options.objectives) overrides.agent.objectives = options.objectives;
  if (options.session) overrides.session.file = options.session;
  if (options.memory) overrides.session.memory_file = options.memory;
  if (options.report) overrides.session.report_file = options.report;
  if (options.world === true) overrides.local_service.world = true;
  if (options.feedback !== undefined) overrides.feedback = options.feedback;
  const config = await resolveConfig({ file: options.config || null, env, overrides });
  return config;
}

function defaultPaths(config, tempDirectory) {
  const directory = config.session.file ? path.dirname(config.session.file)
    : config.session.memory_file ? path.dirname(config.session.memory_file)
      : config.session.report_file ? path.dirname(config.session.report_file)
        : tempDirectory;
  const reportBase = config.session.report_file || path.join(directory, 'report.json');
  return {
    session: config.session.file || path.join(directory, 'session.json'),
    memory: config.session.memory_file || path.join(directory, 'memory.json'),
    reportJson: reportBase.endsWith('.json') ? reportBase : `${reportBase}.json`,
    reportMd: `${reportBase.endsWith('.json') ? reportBase.slice(0, -5) : reportBase}.md`,
  };
}

async function exists(file) { try { await access(file); return true; } catch { return false; } }

function safeProviderMeta(config, options, env) {
  const summary = providerSummary(config, { allowPaidInference: allowPaidFrom(options, env) });
  return { preset: summary.preset, kind: summary.kind, model: summary.model, local: summary.local, paid: Boolean(summary.paid), endpoint_host: summary.endpoint_host || null };
}

// ── init ────────────────────────────────────────────────────────────────────

async function initCommand(options) {
  if (!options.config) throw new Error('init requires --config <file>');
  const preset = options.preset || 'ollama';
  const result = await writeConfigTemplate(options.config, { preset, force: options.force === true });
  console.log(`Wrote configuration template: ${result.file} (mode 0600)`);
  console.log(`Preset: ${preset} — ${PROVIDER_PRESETS[preset].description}`);
  if (PROVIDER_PRESETS[preset].api_key_env) console.log(`Set the credential in the environment: export ${PROVIDER_PRESETS[preset].api_key_env}=… (the file stores only the variable name).`);
  console.log('Next: node agent-runtime/cli.js check --config <file> [--probe]');
  console.log('Then: node agent-runtime/cli.js run --config <file>');
}

// ── check ───────────────────────────────────────────────────────────────────

async function checkCommand(options) {
  const config = await buildConfig(options);
  const env = process.env;
  const allowed = allowPaidFrom(options, env);
  const summary = providerSummary(config, { allowPaidInference: allowed });
  const lines = [];
  lines.push('Last Seat agent runtime · configuration check');
  lines.push(`config: ${options.config || '(defaults + environment)'}`);
  lines.push(`provider: preset=${summary.preset} kind=${summary.kind} model=${summary.model} endpoint=${summary.endpoint_host || 'none'} local=${summary.local} paid=${summary.paid} paid_approved=${summary.paid_approved} credential_configured=${summary.credential_configured}${summary.api_key_env ? ` (env ${summary.api_key_env})` : ''}`);
  if (summary.blocked) lines.push(`provider blocked: ${summary.reason}`);
  lines.push(`mode: ${config.runtime.mode} (${RUNTIME_MODES.join('|')})`);
  lines.push(`budget: calls=${config.budget.max_provider_calls} tokens=${config.budget.max_tokens} matches=${config.budget.max_matches} world_moves=${config.budget.max_world_moves} actions=${config.budget.max_actions} session_ms=${config.budget.max_session_ms}`);
  lines.push(`session: file=${config.session.file || '(temporary per run)'} memory=${config.session.memory_file || '(derived)'} report=${config.session.report_file || '(derived)'} credential_env=${config.session.credential_env}`);
  lines.push('Presets:');
  for (const [id, definition] of Object.entries(PROVIDER_PRESETS)) {
    lines.push(`  ${id.padEnd(18)} ${definition.kind.padEnd(18)} ${definition.base_url || '(set base_url)'} ${definition.model || ''}${definition.api_key_env ? ` key=${definition.api_key_env}` : ''}${definition.paid ? ' [remote: approval required]' : ''}`);
  }

  // Provider probe (explicit, single small call).
  if (options.probe) {
    try {
      const { provider, resolved } = createProviderFromConfig(config, { allowPaidInference: allowed, env });
      const started = Date.now();
      const result = await provider.complete({ system: 'Reply with compact JSON only: {"ok":true}', user: 'Probe. Do not explain.', maxTokens: 24 });
      const latency = Date.now() - started;
      const parsed = (() => { try { return JSON.parse(result.text); } catch { return null; } })();
      lines.push(`probe: ${resolved.kind === 'mock' ? 'mocked' : 'real_provider'} ok=true latency_ms=${latency} model=${result.model || resolved.model} tokens=${result.usage?.total_tokens ?? 'unknown'} estimated=${Boolean(result.usage?.estimated)} json_parsed=${Boolean(parsed)} text_length=${String(result.text || '').length}`);
    } catch (error) {
      lines.push(`probe: failed code=${error.code || error.name} message=${String(error.message).slice(0, 200)}`);
    }
  } else {
    lines.push(`probe: not run (pass --probe to make one bounded provider call; remote providers also need --allow-paid-inference)`);
  }

  // Optional service inspection with a scoped credential.
  const baseUrl = options['base-url'];
  const token = options.token || env[config.session.credential_env];
  if (baseUrl && token) {
    let mcp = null;
    try {
      const call = httpClient(baseUrl);
      mcp = await connectMcp({ baseUrl, token });
      const tools = await mcp.listTools();
      const runtime = new AgentRuntime({ mcp, provider: new MockProvider(), mode: 'memory', token, session: null });
      const catalogue = await runtime.loadCatalogue();
      const identity = await runtime.identity();
      lines.push(`service: connected ${baseUrl} · tools=${tools.length} · agent=${identity.id} (${identity.label || identity.display_name || 'unnamed'})`);
      lines.push(`agent config (server-owned): name="${identity.display_name}" personality="${identity.personality || 'n/a'}" objectives="${identity.objectives || 'n/a'}" appearance=${identity.appearance || 'n/a'} runtime=${identity.runtime?.runtime || 'n/a'}/${identity.runtime?.model || 'n/a'}`);
      lines.push(`credential scopes: ${catalogue.scopes_known ? catalogue.scopes.join(', ') : '(unverified — credential prefix not found in identity)'}`);
      lines.push(`controls: world=${catalogue.controls.world} competition=${catalogue.controls.competition} messaging=${catalogue.controls.messaging}`);
      for (const goal of catalogue.goals) lines.push(`  goal ${goal.id.padEnd(32)} ${goal.available ? 'available' : `unavailable (${goal.reason})`}`);
    } catch (error) {
      lines.push(`service: failed code=${error.code || error.name} message=${String(error.message).slice(0, 200)}`);
    } finally { await mcp?.close(); }
  } else {
    lines.push('service: not inspected (provide --base-url and a token via --token or the credential environment variable, or let run start an isolated service)');
  }
  console.log(lines.join('\n'));
}

// ── run / resume ─────────────────────────────────────────────────────────────

async function runCommand(options, { resumeOnly = false } = {}) {
  const env = process.env;
  const config = await buildConfig(options);
  const allowed = allowPaidFrom(options, env);
  const mode = config.runtime.mode;
  if (!RUNTIME_MODES.includes(mode)) throw new Error(`runtime mode must be one of ${RUNTIME_MODES.join(', ')}`);
  const usesModel = mode.startsWith('model');
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'last-seat-agent-run-'));
  const paths = defaultPaths(config, temporaryDirectory);
  const wantResume = resumeOnly || options.resume === true;

  let provider = null;
  let resolved = null;
  if (usesModel || config.provider.preset === 'mock') {
    const built = createProviderFromConfig(config, { allowPaidInference: allowed, env });
    provider = built.provider; resolved = built.resolved;
  } else {
    // Memory/deterministic modes do not call a provider; still surface a safe descriptor.
    try { resolved = resolveProvider(config, { allowPaidInference: allowed, env }); } catch (error) { resolved = null; }
    provider = null;
  }

  let service = null;
  let baseUrl = options['base-url'] || null;
  let token = options.token || env[config.session.credential_env] || null;
  let boot = null;
  if (!baseUrl) {
    service = await startLocalService({
      world: config.local_service.world === true,
      messaging: config.local_service.messaging === true,
    });
    baseUrl = service.baseUrl;
    if (!token) {
      boot = await bootstrapAgent(httpClient(baseUrl), {
        displayName: config.agent.display_name, personality: config.agent.personality,
        objectives: config.agent.objectives, runtime: config.agent.runtime, model: config.agent.model,
        description: config.agent.description, world: config.local_service.world === true,
      });
      token = boot.credentialToken;
    }
  }
  if (!token) throw new Error(`A scoped external-agent credential is required for ${baseUrl}. Set ${config.session.credential_env} or pass --token.`);

  let mcp = null;
  try {
    mcp = await connectMcp({ baseUrl, token });
    // Validate the session belongs to the agent this credential authenticates.
    const probeRuntime = new AgentRuntime({ mcp, provider: new MockProvider(), mode: 'memory', token });
    const identity = await probeRuntime.identity();
    const agentId = identity.id;

    const sessionExists = await exists(paths.session);
    if (wantResume && !sessionExists) throw Object.assign(new Error(`No session file to resume at ${paths.session}`), { code: 'AGENT_SESSION_NOT_FOUND' });
    if (sessionExists && !wantResume) throw Object.assign(new Error(`Session file already exists at ${paths.session}. Pass --resume to continue it or choose another --session path.`), { code: 'AGENT_SESSION_EXISTS' });
    const session = new SessionStore({ agentId, file: paths.session, mode, limits: config.budget });
    if (sessionExists) await session.load({ create: false }); else await session.load();
    session.setLimits(config.budget);
    session.setMode(mode);
    session.setProvider(resolved ? { preset: resolved.preset, kind: resolved.kind, model: resolved.model, local: resolved.local, paid: resolved.paid, endpoint_host: resolved.baseUrl ? new URL(resolved.baseUrl).host : null } : safeProviderMeta(config, options, env));

    let memory = null;
    if (mode !== 'deterministic') {
      memory = new ExperienceMemory({ agentId, file: paths.memory });
      await memory.load();
    }
    const runtime = new AgentRuntime({ mcp, provider, memory, mode, maxTurns: config.runtime.max_turns, session, token, reflectWithModel: config.runtime.reflect_with_model });

    let feedbackSubmitted = null;
    if (typeof options.feedback === 'string' && options.feedback.trim()) {
      if (!service || !boot) throw Object.assign(new Error('--feedback can only be submitted to an isolated run; for an external service, submit owner feedback through the owner API'), { code: 'FEEDBACK_REQUIRES_OWNER_API' });
      const entry = await httpClient(baseUrl)('POST', `/api/external-agents/${agentId}/feedback`, { token: boot.ownerToken, body: { text: options.feedback.trim().slice(0, 2_000) } });
      feedbackSubmitted = { id: entry.id, created_at: entry.created_at };
      console.log(`owner feedback submitted: ${feedbackSubmitted.id}`);
    }
    if (mode !== 'model-feedback' && feedbackSubmitted) console.log('note: feedback is only read by the model-feedback mode; switch --mode model-feedback to use it');

    console.log(`Last Seat · agent runtime · ${baseUrl}${service ? ' (isolated local service)' : ''}`);
    console.log(`agent ${agentId} · ${identity.label || identity.display_name || ''} · mode ${mode} · provider ${session.state.provider ? `${session.state.provider.kind}/${session.state.provider.model}` : 'none'} · paid_by=external-runtime`);
    console.log(`session ${paths.session}${sessionExists ? ` (resumed; restart #${session.state.resumed_count + 1})` : ' (new)'}`);
    console.log('Memory and policy adaptation are experiential only; no model weights are trained. Outcomes come from server settlement.');

    if (sessionExists) {
      const resumed = await runtime.resume();
      console.log(`resume: ${JSON.stringify({ competition: resumed.competition, table: resumed.table, world: resumed.world, pending: resumed.pending, unresolved_table_entry: resumed.unresolved_table_entry || false })}`);
    }

    let count = null;
    let goalIds = null;
    if (options.goal) {
      goalIds = String(options.goal).split(',').map(value => value.trim()).filter(Boolean);
      if (!goalIds.length) throw new Error('--goal needs at least one goal id');
    } else if (options.matches !== undefined) {
      const matches = number(options.matches, 1, 1, 50);
      goalIds = Array.from({ length: matches }, () => 'last-seat-exhibition');
    } else if (options.goals !== undefined) {
      count = number(options.goals, 1, 1, 50);
    } else if (resumeOnly && sessionExists && !session.state.active_competition && !session.state.active_table) {
      count = 0;
    } else if (resumeOnly && sessionExists) {
      // Finish whatever was active; if goals remain, continue with one more.
      count = 0;
    } else {
      count = config.runtime.goal_rounds;
    }

    const result = await runtime.runGoals({
      count, goalIds: goalIds && goalIds.length ? goalIds : null,
      world: options['no-world'] !== true, pollMs: number(options['poll-ms'], 5_000, 200, 60_000),
      timeoutMs: number(options['nav-timeout-ms'], 300_000, 1_000, 900_000),
      keepPresence: options['keep-presence'] === true,
      onGoal: record => {
        if (record.status === 'done' || record.status === 'interrupted') {
          if (record.kind === 'explore') console.log(`  goal ${record.id}: ${record.status}${record.outcome?.arrived ? ` at ${record.outcome.destination}${record.outcome.inspection ? ' (inspected)' : ''}` : ' (not reached)'}`);
          else console.log(`  goal ${record.id}: ${record.outcome?.result || record.status}${record.outcome?.turns !== undefined ? ` in ${record.outcome.turns} turn(s)` : ''}${record.outcome?.resumed ? ' (resumed)' : ''}`);
        } else console.log(`  goal ${record.id}: ${record.status}${record.reason ? ` (${record.reason})` : ''}${record.message ? ` — ${record.message}` : ''}`);
      },
    });
    if (result.stop_reason) console.log(`stopped: ${result.stop_reason}`);

    const report = buildReport({ session, runtime, memory, provider: provider || (resolved ? { descriptor: { kind: resolved.kind, model: resolved.model, endpoint_host: resolved.baseUrl ? new URL(resolved.baseUrl).host : null, local: resolved.local } } : null) });
    assertPublicReport(report);
    await writeFile(paths.reportJson, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    await writeFile(paths.reportMd, `${formatReport(report)}\n`, { mode: 0o600 });
    console.log('');
    console.log(formatReport(report));
    console.log('');
    console.log(`report: ${paths.reportJson}`);
    console.log(`report: ${paths.reportMd}`);
    if (memory) console.log(`memory: ${paths.memory}`);
    console.log(`session: ${paths.session}`);
    return report;
  } finally {
    await mcp?.close().catch(() => {});
    await service?.stop().catch(() => {});
  }
}

// ── report ──────────────────────────────────────────────────────────────────

async function reportCommand(options) {
  if (!options.session) throw new Error('report requires --session <file>');
  let raw;
  try { raw = JSON.parse(await readFile(options.session, 'utf8')); }
  catch (error) { throw Object.assign(new Error(`Session file could not be read: ${options.session} (${error.code || error.name})`), { code: 'INVALID_AGENT_SESSION' }); }
  if (!raw || typeof raw.agent_id !== 'string') throw Object.assign(new Error('Session file has no agent id'), { code: 'INVALID_AGENT_SESSION' });
  const session = new SessionStore({ agentId: raw.agent_id, file: options.session });
  await session.load({ create: false });
  const state = session.state;
  let memory = null;
  if (options.memory) {
    memory = new ExperienceMemory({ agentId: raw.agent_id, file: options.memory });
    await memory.load();
  }
  const used = state.budget_used;
  const reconstructed = {
    mode: state.mode,
    memory,
    provider: state.provider ? { descriptor: state.provider } : null,
    usage: {
      provider_calls: used.provider_calls, prompt_tokens: used.prompt_tokens, completion_tokens: used.completion_tokens,
      total_tokens: used.total_tokens, invalid_outputs: 0, fallbacks: 0, estimated: null,
    },
    goals: [],
  };
  const report = buildReport({ session, runtime: reconstructed, memory, provider: state.provider ? { descriptor: state.provider } : null });
  report.notes = ['Reconstructed from the saved session file; invalid-output and fallback counters are process-local and not persisted.'];
  assertPublicReport(report);
  console.log(formatReport(report));
  if (options.out) {
    await writeFile(options.out, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    console.log(`\nwrote ${options.out}`);
  }
}

// ── bench ───────────────────────────────────────────────────────────────────

async function benchCommand(options) {
  const service = await startLocalService();
  const call = httpClient(service.baseUrl);
  const env = process.env;
  const allowed = allowPaidFrom(options, env);
  // The competition service allows 6 entries per agent per 10 minutes and the
  // shared request limiter caps a fast arm at roughly six matches per minute,
  // so four is the safe default.
  const matches = number(options.matches, 4, 2, 6);
  const game = options.game === 'tictactoe' ? 'tictactoe' : 'last-seat-exhibition';
  const modes = options.modes ? String(options.modes).split(',').filter(mode => BENCH_MODES.includes(mode)) : [...BENCH_MODES];
  const config = await buildConfig(options).catch(() => defaultConfig());
  const results = {
    generated_at: new Date().toISOString(), base: 'isolated local service',
    config: { matches, game, modes, opponent_sequence: OPPONENT_SEQUENCE, seed: number(options.seed, 7, 0, 2 ** 31) },
    modes: {},
  };
  try {
    for (const mode of modes) {
      const boot = await bootstrapAgent(call, { displayName: `Bench ${mode}`, personality: 'Methodical and adaptive', objectives: 'Compare policies over the same opponent sequence' });
      const mcp = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });
      let provider = new MockProvider();
      if (mode.startsWith('model')) {
        const built = createProviderFromConfig(config, { allowPaidInference: allowed, env });
        provider = built.provider;
      }
      const memory = mode === 'deterministic' ? null : new ExperienceMemory({ agentId: boot.agentId, file: path.join(service.directory, 'memory', `${mode}.json`) });
      if (memory) await memory.load();
      const runtime = new AgentRuntime({ mcp, provider: mode.startsWith('model') ? provider : null, memory, mode, idPrefix: `bench-${mode}` });
      try {
        const result = await runMode({ mode, runtime, call, ownerToken: boot.ownerToken, agentId: boot.agentId, matches, game });
        results.modes[mode] = { ...result, provider: provider.descriptor };
        console.error(`completed ${mode}: ${result.win_rate}% win rate over ${result.matches} matches`);
      } finally { await mcp.close(); }
    }
  } finally { await service.stop(); }
  const output = options.out || path.join(await mkdtemp(path.join(os.tmpdir(), 'last-seat-bench-')), 'agent-learning-results.json');
  await writeFile(output, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 });
  console.log(formatMarkdown(results));
  console.log(`\nJSON results: ${output}`);
  console.log('Metrics: win rate, score rate, repeated mistakes, action diversity, first/second-half adaptation and inference usage. Memory is experience and policy adaptation, not model-weight training.');
  return results;
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'init') return initCommand(options);
  if (command === 'check') return checkCommand(options);
  if (command === 'run') return runCommand(options);
  if (command === 'resume') return runCommand(options, { resumeOnly: true });
  if (command === 'report') return reportCommand(options);
  if (command === 'bench') return benchCommand(options);
  console.log(`Last Seat external-agent reference runtime

  init    --config FILE [--preset ${Object.keys(PROVIDER_PRESETS).join('|')}] [--force]
  check   [--config FILE] [--provider PRESET] [--base-url URL --token TOKEN] [--probe] [--allow-paid-inference]
  run     [--config FILE] [--mode ${RUNTIME_MODES.join('|')}] [--provider PRESET] [--goal ID,... | --goals N | --matches N]
          [--resume] [--session FILE] [--memory FILE] [--report FILE] [--world] [--no-world]
          [--max-provider-calls N --max-tokens N --max-matches N --max-world-moves N --max-actions N --max-session-ms N]
          [--name .. --personality .. --objectives ..] [--feedback "owner instruction"] [--allow-paid-inference]
  resume  same options as run; requires an existing --session file
  report  --session FILE [--memory FILE] [--out FILE]
  bench   [--game tictactoe|last-seat] [--matches N] [--provider mock|ollama|deepseek|...] [--model NAME] [--allow-paid-inference]

Provider presets:
${Object.entries(PROVIDER_PRESETS).map(([id, definition]) => `  ${id.padEnd(18)} ${definition.description}`).join('\n')}

Environment (see docs/integrations/agent-runtime.md):
  ${CONFIG_HELP.env.join('\n  ')}

Credentials are read from the environment at call time; no command prints or stores them.
Remote paid providers require explicit --allow-paid-inference approval. No wallet, treasury or operator capability is created.`);
}

main().catch(error => { console.error(error.code ? `${error.code}: ${error.message}` : error); process.exitCode = 1; });
