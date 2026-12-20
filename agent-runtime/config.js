/**
 * Simple, honest configuration for the external-agent reference runtime.
 *
 * One JSON file (mode 0600) plus optional environment/CLI overrides. The file
 * never contains a credential: it holds only the *name* of the environment
 * variable that holds a provider key. Any credential-looking field is rejected
 * on load, and nothing here grants Last Seat authority.
 *
 * Resolution order: defaults → config file → environment → explicit overrides.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createProvider, providerSettings, validateProviderUrl } from './provider.js';

export const CONFIG_VERSION = 1;

export const PROVIDER_PRESETS = Object.freeze({
  mock: Object.freeze({
    kind: 'mock', model: 'mock-deterministic', base_url: null, api_key_env: null, paid: false,
    description: 'Deterministic stand-in for tests, benchmarks and offline runs. Never a reasoning model.',
  }),
  ollama: Object.freeze({
    kind: 'openai-compatible', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:3b', api_key_env: null, paid: false,
    description: 'Local Ollama OpenAI-compatible endpoint. Free and self-hosted; no key needed for loopback.',
  }),
  'llama.cpp': Object.freeze({
    kind: 'openai-compatible', base_url: 'http://127.0.0.1:8080/v1', model: 'local-model', api_key_env: null, paid: false,
    description: 'Local llama.cpp server OpenAI-compatible endpoint.',
  }),
  'lm-studio': Object.freeze({
    kind: 'openai-compatible', base_url: 'http://127.0.0.1:1234/v1', model: 'local-model', api_key_env: null, paid: false,
    description: 'Local LM Studio server OpenAI-compatible endpoint.',
  }),
  vllm: Object.freeze({
    kind: 'openai-compatible', base_url: 'http://127.0.0.1:8000/v1', model: 'local-model', api_key_env: null, paid: false,
    description: 'Local vLLM server OpenAI-compatible endpoint.',
  }),
  deepseek: Object.freeze({
    kind: 'openai-compatible', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
    api_key_env: 'DEEPSEEK_API_KEY', paid: true,
    description: 'DeepSeek OpenAI-compatible API. Remote and potentially billed; requires paid-inference approval.',
  }),
  openai: Object.freeze({
    kind: 'openai-compatible', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    api_key_env: 'OPENAI_API_KEY', paid: true,
    description: 'OpenAI OpenAI-compatible API. Remote and billed; requires paid-inference approval.',
  }),
  'openai-compatible': Object.freeze({
    kind: 'openai-compatible', base_url: null, model: 'local-model', api_key_env: 'MODEL_API_KEY', paid: null,
    description: 'Any OpenAI-compatible endpoint. Loopback http is free; remote https requires approval.',
  }),
});

export const SECRET_KEY_PATTERN = /(^|_)(api[_-]?key|apikey|token|secret|password|authorization)($|_)/i;
const ALLOWED_SECRET_NAMES = new Set(['api_key_env', 'credential_env']);
const TOP_LEVEL_KEYS = new Set(['version', 'provider', 'runtime', 'budget', 'agent', 'session', 'local_service']);
const BUDGET_FIELDS = Object.freeze({
  max_provider_calls: [60, 0, 100_000],
  max_tokens: [120_000, 0, 100_000_000],
  max_matches: [6, 0, 500],
  max_world_moves: [6, 0, 200],
  max_actions: [200, 0, 10_000],
  max_session_ms: [15 * 60_000, 1_000, 24 * 60 * 60_000],
});

function failure(code, message) { return Object.assign(new Error(message), { code }); }

function integer(value, [fallback, min, max], name) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw failure('INVALID_AGENT_CONFIG', `${name} must be an integer from ${min} to ${max}`);
  }
  return number;
}

function rejectSecrets(value, trail = '') {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const where = trail ? `${trail}.${key}` : key;
    if (ALLOWED_SECRET_NAMES.has(key)) {
      if (typeof child !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(child)) {
        throw failure('INVALID_AGENT_CONFIG', `${where} must be an environment variable name, never a credential`);
      }
      continue;
    }
    if (SECRET_KEY_PATTERN.test(key)) {
      throw failure('INVALID_AGENT_CONFIG', `${where} looks like a credential field. Store the key in the environment and set ${trail ? `${trail}.` : ''}api_key_env to its variable name.`);
    }
    rejectSecrets(child, where);
  }
}

function normalizeProvider(raw = {}) {
  if (raw && typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'provider must be an object');
  for (const key of Object.keys(raw)) {
    if (!['preset', 'base_url', 'model', 'api_key_env', 'temperature', 'max_tokens', 'timeout_ms', 'retries', 'seed'].includes(key)) {
      throw failure('INVALID_AGENT_CONFIG', `Unknown provider setting: ${key}`);
    }
  }
  const preset = raw.preset === undefined || raw.preset === null || raw.preset === '' ? 'mock' : String(raw.preset);
  if (!PROVIDER_PRESETS[preset]) throw failure('INVALID_AGENT_CONFIG', `Unknown provider preset: ${preset}. Choose one of ${Object.keys(PROVIDER_PRESETS).join(', ')}`);
  const baseUrl = raw.base_url ?? null;
  if (baseUrl !== null) validateProviderUrl(baseUrl);
  const apiKeyEnv = raw.api_key_env ?? null;
  if (apiKeyEnv !== null && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(apiKeyEnv))) throw failure('INVALID_AGENT_CONFIG', 'provider.api_key_env must be an environment variable name');
  const temperature = raw.temperature === undefined ? 0 : Number(raw.temperature);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw failure('INVALID_AGENT_CONFIG', 'provider.temperature must be between 0 and 2');
  return {
    preset,
    base_url: baseUrl,
    model: raw.model ?? null,
    api_key_env: apiKeyEnv,
    temperature,
    max_tokens: integer(raw.max_tokens, [420, 16, 8_192], 'provider.max_tokens'),
    timeout_ms: integer(raw.timeout_ms, [30_000, 1_000, 300_000], 'provider.timeout_ms'),
    retries: integer(raw.retries, [1, 0, 5], 'provider.retries'),
    seed: integer(raw.seed, [7, 0, 2 ** 31], 'provider.seed'),
  };
}

function normalizeBudget(raw = {}) {
  if (raw && typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'budget must be an object');
  for (const key of Object.keys(raw)) {
    if (!(key in BUDGET_FIELDS)) throw failure('INVALID_AGENT_CONFIG', `Unknown budget setting: ${key}`);
  }
  const budget = {};
  for (const [key, spec] of Object.entries(BUDGET_FIELDS)) budget[key] = integer(raw[key], spec, `budget.${key}`);
  return budget;
}

function normalizeRuntime(raw = {}) {
  if (raw && typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'runtime must be an object');
  for (const key of Object.keys(raw)) {
    if (!['mode', 'max_turns', 'reflect_with_model', 'goal_rounds'].includes(key)) throw failure('INVALID_AGENT_CONFIG', `Unknown runtime setting: ${key}`);
  }
  const mode = raw.mode ?? 'memory';
  if (!['deterministic', 'memory', 'model', 'model-feedback'].includes(mode)) throw failure('INVALID_AGENT_CONFIG', `Unknown runtime mode: ${mode}`);
  if (raw.reflect_with_model !== undefined && raw.reflect_with_model !== null && typeof raw.reflect_with_model !== 'boolean') {
    throw failure('INVALID_AGENT_CONFIG', 'runtime.reflect_with_model must be a boolean');
  }
  return {
    mode,
    max_turns: integer(raw.max_turns, [60, 1, 200], 'runtime.max_turns'),
    reflect_with_model: raw.reflect_with_model ?? null,
    goal_rounds: integer(raw.goal_rounds, [1, 1, 50], 'runtime.goal_rounds'),
  };
}

function normalizeAgent(raw = {}) {
  if (raw && typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'agent must be an object');
  for (const key of Object.keys(raw)) {
    if (!['display_name', 'personality', 'objectives', 'runtime', 'model', 'description'].includes(key)) throw failure('INVALID_AGENT_CONFIG', `Unknown agent setting: ${key}`);
  }
  const text = (value, fallback, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
  return {
    display_name: text(raw.display_name, 'Runtime Scout', 40),
    personality: text(raw.personality, 'Methodical and adaptive', 160),
    objectives: text(raw.objectives, 'Explore, play legally and improve against repeat opponents', 400),
    runtime: text(raw.runtime, 'reference-runtime', 32),
    model: text(raw.model, 'configured-provider', 64),
    description: text(raw.description, 'An external agent runtime guided by a local configuration', 240),
  };
}

function normalizeSession(raw = {}) {
  if (raw && typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'session must be an object');
  for (const key of Object.keys(raw)) {
    if (!['file', 'memory_file', 'report_file', 'credential_env'].includes(key)) throw failure('INVALID_AGENT_CONFIG', `Unknown session setting: ${key}`);
  }
  const file = value => value === undefined || value === null || value === '' ? null : path.resolve(String(value));
  const credentialEnv = raw.credential_env ?? 'LAST_SEAT_TOKEN';
  if (typeof credentialEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(credentialEnv)) throw failure('INVALID_AGENT_CONFIG', 'session.credential_env must be an environment variable name');
  return { file: file(raw.file), memory_file: file(raw.memory_file), report_file: file(raw.report_file), credential_env: credentialEnv };
}

export function defaultConfig() {
  return Object.freeze({
    version: CONFIG_VERSION,
    provider: normalizeProvider({ preset: 'mock' }),
    runtime: normalizeRuntime({}),
    budget: normalizeBudget({}),
    agent: normalizeAgent({}),
    session: normalizeSession({}),
    local_service: Object.freeze({ world: false, messaging: false }),
  });
}

/** Validate a raw parsed config object and fill defaults. */
export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_AGENT_CONFIG', 'The config file must contain a JSON object');
  if (raw.version !== undefined && raw.version !== CONFIG_VERSION) throw failure('INVALID_AGENT_CONFIG', `Unsupported config version: ${raw.version}`);
  for (const key of Object.keys(raw)) if (!TOP_LEVEL_KEYS.has(key)) throw failure('INVALID_AGENT_CONFIG', `Unknown config section: ${key}`);
  rejectSecrets(raw);
  const base = defaultConfig();
  const localService = raw.local_service && typeof raw.local_service === 'object' && !Array.isArray(raw.local_service) ? raw.local_service : {};
  for (const key of Object.keys(localService)) if (!['world', 'messaging'].includes(key)) throw failure('INVALID_AGENT_CONFIG', `Unknown local_service setting: ${key}`);
  return {
    version: CONFIG_VERSION,
    provider: raw.provider === undefined ? base.provider : normalizeProvider(raw.provider),
    runtime: raw.runtime === undefined ? base.runtime : normalizeRuntime(raw.runtime),
    budget: raw.budget === undefined ? base.budget : normalizeBudget({ ...base.budget, ...raw.budget }),
    agent: raw.agent === undefined ? base.agent : normalizeAgent({ ...base.agent, ...raw.agent }),
    session: raw.session === undefined ? base.session : normalizeSession({ ...base.session, ...raw.session }),
    local_service: { world: Boolean(localService.world), messaging: Boolean(localService.messaging) },
  };
}

export async function writeConfigTemplate(file, { preset = 'ollama', force = false } = {}) {
  if (!PROVIDER_PRESETS[preset]) throw failure('INVALID_AGENT_CONFIG', `Unknown provider preset: ${preset}`);
  const resolved = path.resolve(file);
  const definition = PROVIDER_PRESETS[preset];
  const template = {
    version: CONFIG_VERSION,
    provider: {
      preset,
      ...(definition.base_url ? { base_url: definition.base_url } : {}),
      model: definition.model,
      ...(definition.api_key_env ? { api_key_env: definition.api_key_env } : {}),
      temperature: 0,
    },
    runtime: { mode: 'memory', max_turns: 60, goal_rounds: 2 },
    budget: { ...defaultConfig().budget },
    agent: { ...defaultConfig().agent },
    session: { file: '.last-seat-agent/session.json', memory_file: '.last-seat-agent/memory.json', report_file: '.last-seat-agent/report.json', credential_env: 'LAST_SEAT_TOKEN' },
    local_service: { world: false, messaging: false },
  };
  await mkdir(path.dirname(resolved), { recursive: true, mode: 0o700 });
  await writeFile(resolved, `${JSON.stringify(template, null, 2)}\n`, { mode: 0o600, flag: force ? 'w' : 'wx' });
  return { file: resolved, preset, template };
}

/**
 * Resolve an effective config from defaults, an optional file, environment and
 * explicit CLI-style overrides. Credentials are never part of the result.
 */
export async function resolveConfig({ file = null, env = process.env, overrides = {} } = {}) {
  let raw = {};
  if (file) {
    const { readFile } = await import('node:fs/promises');
    let text;
    try { text = await readFile(file, 'utf8'); }
    catch (error) { throw failure('INVALID_AGENT_CONFIG', `Config file could not be read (${error.code || error.name}): ${file}`); }
    try { raw = JSON.parse(text); }
    catch { throw failure('INVALID_AGENT_CONFIG', `Config file is not valid JSON: ${file}`); }
  }
  const base = normalizeConfig(raw);
  const provider = { ...base.provider };
  if (env.AGENT_MODEL_KIND) provider.preset = env.AGENT_MODEL_KIND === 'openai-compatible' ? 'openai-compatible' : env.AGENT_MODEL_KIND;
  if (env.AGENT_PROVIDER_PRESET) provider.preset = env.AGENT_PROVIDER_PRESET;
  if (!PROVIDER_PRESETS[provider.preset]) throw failure('INVALID_AGENT_CONFIG', `Unknown provider preset from environment: ${provider.preset}`);
  if (env.AGENT_MODEL_BASE_URL) provider.base_url = env.AGENT_MODEL_BASE_URL;
  if (env.AGENT_MODEL) provider.model = env.AGENT_MODEL;
  if (env.AGENT_MODEL_API_KEY_ENV) provider.api_key_env = env.AGENT_MODEL_API_KEY_ENV;
  if (env.AGENT_MODEL_TEMPERATURE !== undefined) provider.temperature = Number(env.AGENT_MODEL_TEMPERATURE);
  if (env.AGENT_MODEL_MAX_TOKENS !== undefined) provider.max_tokens = Number(env.AGENT_MODEL_MAX_TOKENS);
  if (env.AGENT_MODEL_TIMEOUT_MS !== undefined) provider.timeout_ms = Number(env.AGENT_MODEL_TIMEOUT_MS);
  if (env.AGENT_MODEL_RETRIES !== undefined) provider.retries = Number(env.AGENT_MODEL_RETRIES);
  if (env.AGENT_MODEL_SEED !== undefined) provider.seed = Number(env.AGENT_MODEL_SEED);
  const runtime = { ...base.runtime };
  if (env.AGENT_MODE) runtime.mode = env.AGENT_MODE;
  if (env.AGENT_MAX_TURNS !== undefined) runtime.max_turns = Number(env.AGENT_MAX_TURNS);
  if (env.AGENT_GOAL_ROUNDS !== undefined) runtime.goal_rounds = Number(env.AGENT_GOAL_ROUNDS);
  const budget = { ...base.budget };
  const budgetEnv = {
    max_provider_calls: 'AGENT_BUDGET_MAX_PROVIDER_CALLS', max_tokens: 'AGENT_BUDGET_MAX_TOKENS',
    max_matches: 'AGENT_BUDGET_MAX_MATCHES', max_world_moves: 'AGENT_BUDGET_MAX_WORLD_MOVES',
    max_actions: 'AGENT_BUDGET_MAX_ACTIONS', max_session_ms: 'AGENT_BUDGET_MAX_SESSION_MS',
  };
  for (const [key, name] of Object.entries(budgetEnv)) if (env[name] !== undefined) budget[key] = Number(env[name]);
  const session = { ...base.session };
  if (env.AGENT_SESSION_FILE) session.file = env.AGENT_SESSION_FILE;
  if (env.AGENT_MEMORY_FILE) session.memory_file = env.AGENT_MEMORY_FILE;
  if (env.AGENT_REPORT_FILE) session.report_file = env.AGENT_REPORT_FILE;

  const overrideProvider = { ...(overrides.provider || {}) };
  if (overrideProvider.preset && overrideProvider.preset !== provider.preset) {
    // An explicit preset switch must not inherit another preset's endpoint.
    provider.base_url = env.AGENT_MODEL_BASE_URL || null;
    provider.model = env.AGENT_MODEL || null;
    provider.api_key_env = env.AGENT_MODEL_API_KEY_ENV || null;
  }
  const merged = {
    version: CONFIG_VERSION,
    provider: normalizeProvider({ ...provider, ...overrideProvider }),
    runtime: normalizeRuntime({ ...runtime, ...(overrides.runtime || {}) }),
    budget: normalizeBudget({ ...budget, ...(overrides.budget || {}) }),
    agent: normalizeAgent({ ...base.agent, ...(overrides.agent || {}) }),
    session: normalizeSession({ ...session, ...(overrides.session || {}) }),
    local_service: { ...base.local_service, ...(overrides.local_service || {}) },
  };
  return Object.freeze(merged);
}

/** Resolve the provider preset into a concrete, credential-free descriptor. */
export function resolveProvider(config, { env = process.env, allowPaidInference = false } = {}) {
  const definition = PROVIDER_PRESETS[config.provider.preset];
  if (!definition) throw failure('INVALID_AGENT_CONFIG', `Unknown provider preset: ${config.provider.preset}`);
  const kind = definition.kind;
  const baseUrl = config.provider.base_url || definition.base_url;
  const model = config.provider.model || definition.model;
  if (kind === 'openai-compatible' && !baseUrl) throw failure('INVALID_AGENT_CONFIG', 'provider.base_url is required for the openai-compatible preset');
  const local = kind === 'mock' ? true : !baseUrl ? false : validateProviderUrl(baseUrl).local;
  const apiKeyEnv = config.provider.api_key_env || definition.api_key_env || (kind === 'openai-compatible' && !local ? 'MODEL_API_KEY' : null);
  const paid = kind !== 'mock' && !local;
  if (paid && !allowPaidInference) {
    throw failure('PAID_INFERENCE_NOT_APPROVED', `${baseUrl} is a remote provider that may bill the operator. Re-run with --allow-paid-inference (or AGENT_ALLOW_PAID_INFERENCE=1) after explicit approval, or use a loopback backend such as --provider ollama.`);
  }
  const credentialConfigured = kind === 'mock' || local ? true : Boolean(apiKeyEnv && env[apiKeyEnv]);
  return Object.freeze({
    preset: config.provider.preset,
    kind, baseUrl: baseUrl || null, model, apiKeyEnv: kind === 'mock' ? null : apiKeyEnv,
    local, paid, allowPaidInference: Boolean(allowPaidInference), credentialConfigured,
    settings: providerSettings(env, {
      kind, baseUrl: baseUrl || undefined, model, apiKeyEnv: apiKeyEnv === null ? null : apiKeyEnv,
      temperature: config.provider.temperature, maxTokens: config.provider.max_tokens,
      timeoutMs: config.provider.timeout_ms, retries: config.provider.retries, seed: config.provider.seed,
    }),
  });
}

export function createProviderFromConfig(config, options = {}) {
  const resolved = resolveProvider(config, options);
  return { provider: createProvider(resolved.settings, { env: options.env || process.env }), resolved };
}

/** Public, credential-free summary for `check` output and reports. */
export function providerSummary(config, options = {}) {
  try {
    const resolved = resolveProvider(config, options);
    return {
      preset: resolved.preset, kind: resolved.kind, model: resolved.model, local: resolved.local,
      paid: resolved.paid, paid_approved: resolved.allowPaidInference, credential_configured: resolved.credentialConfigured,
      api_key_env: resolved.apiKeyEnv, endpoint_host: resolved.baseUrl ? new URL(resolved.baseUrl).host : null,
      credential_persisted: false,
    };
  } catch (error) {
    const definition = PROVIDER_PRESETS[config.provider.preset] || {};
    return {
      preset: config.provider.preset, kind: definition.kind || 'unknown', model: config.provider.model || definition.model || null,
      local: definition.paid === false, paid: definition.paid !== false, paid_approved: false,
      credential_configured: false, api_key_env: config.provider.api_key_env || definition.api_key_env || null,
      endpoint_host: config.provider.base_url || definition.base_url ? new URL(config.provider.base_url || definition.base_url).host : null,
      credential_persisted: false, blocked: error.code || 'INVALID_AGENT_CONFIG', reason: error.message,
    };
  }
}

export const CONFIG_HELP = Object.freeze({
  presets: Object.fromEntries(Object.entries(PROVIDER_PRESETS).map(([id, definition]) => [id, { kind: definition.kind, base_url: definition.base_url, model: definition.model, api_key_env: definition.api_key_env }])),
  env: [
    'AGENT_MODEL_KIND', 'AGENT_PROVIDER_PRESET', 'AGENT_MODEL_BASE_URL', 'AGENT_MODEL', 'AGENT_MODEL_API_KEY_ENV',
    'AGENT_MODEL_TEMPERATURE', 'AGENT_MODEL_MAX_TOKENS', 'AGENT_MODEL_TIMEOUT_MS', 'AGENT_MODEL_RETRIES', 'AGENT_MODEL_SEED',
    'AGENT_MODE', 'AGENT_MAX_TURNS', 'AGENT_GOAL_ROUNDS', 'AGENT_BUDGET_MAX_PROVIDER_CALLS', 'AGENT_BUDGET_MAX_TOKENS',
    'AGENT_BUDGET_MAX_MATCHES', 'AGENT_BUDGET_MAX_WORLD_MOVES', 'AGENT_BUDGET_MAX_ACTIONS', 'AGENT_BUDGET_MAX_SESSION_MS',
    'AGENT_SESSION_FILE', 'AGENT_MEMORY_FILE', 'AGENT_REPORT_FILE', 'AGENT_ALLOW_PAID_INFERENCE',
  ],
});
