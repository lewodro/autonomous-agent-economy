/**
 * Self-funded inference providers for the external-agent reference runtime.
 *
 * This runs in the agent's own process, outside Last Seat. It is deliberately
 * separate from the server's hosted-inference stack: the runtime, not Last
 * Seat, owns the provider configuration and pays for the calls.
 *
 * Supported shapes:
 * - any OpenAI-compatible remote endpoint;
 * - local OpenAI-compatible backends (Ollama, llama.cpp, LM Studio, vLLM…);
 * - a deterministic mock provider for tests and reproducible benchmarks.
 *
 * Credentials are read from the environment by name at call time. They are
 * never stored in settings, results, logs or memory.
 */

export const PROVIDER_KINDS = Object.freeze(['openai-compatible', 'deepseek', 'mock']);

/** DeepSeek is used through the existing OpenAI-compatible chat protocol. */
export const DEEPSEEK_DEFAULTS = Object.freeze({
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKeyEnv: 'DEEPSEEK_API_KEY',
});

export const LOCAL_BACKENDS = Object.freeze({
  ollama: 'http://127.0.0.1:11434/v1',
  'llama.cpp': 'http://127.0.0.1:8080/v1',
  'lm-studio': 'http://127.0.0.1:1234/v1',
  vllm: 'http://127.0.0.1:8000/v1',
});

const MAX_RESPONSE_BYTES = 64 * 1024;

function failure(code, message) { return Object.assign(new Error(message), { code }); }

export function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/** Validate a provider URL without ever accepting embedded credentials. */
export function validateProviderUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { throw failure('INVALID_PROVIDER_URL', 'Provider base URL is invalid'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw failure('INVALID_PROVIDER_URL', 'Provider base URL must be http or https');
  if (url.username || url.password) throw failure('INVALID_PROVIDER_URL', 'Provider base URL must not contain credentials');
  if (url.search || url.hash) throw failure('INVALID_PROVIDER_URL', 'Provider base URL must not contain a query or fragment');
  const local = isLoopbackHost(url.hostname);
  if (url.protocol === 'http:' && !local) throw failure('INVALID_PROVIDER_URL', 'Plain http is only allowed for a loopback inference backend');
  return { url: url.href.replace(/\/+$/, ''), local };
}

export function providerSettings(env = process.env, overrides = {}) {
  const requestedKind = overrides.kind || env.AGENT_MODEL_KIND || 'openai-compatible';
  const deepseek = requestedKind === 'deepseek';
  const kind = deepseek ? 'openai-compatible' : requestedKind;
  const baseUrl = overrides.baseUrl
    || (deepseek ? (env.DEEPSEEK_BASE_URL || DEEPSEEK_DEFAULTS.baseUrl) : (env.AGENT_MODEL_BASE_URL || 'https://api.openai.com/v1'));
  const { local } = validateProviderUrl(baseUrl);
  return Object.freeze({
    kind,
    provider: deepseek ? 'deepseek' : kind,
    baseUrl,
    local,
    model: overrides.model
      || (deepseek ? (env.DEEPSEEK_MODEL || DEEPSEEK_DEFAULTS.model) : (env.AGENT_MODEL || (kind === 'mock' ? 'mock-deterministic' : 'gpt-4o-mini'))),
    // Only the environment variable name is stored; the credential is read at
    // call time and never logged, persisted or embedded in a URL.
    apiKeyEnv: overrides.apiKeyEnv
      || (deepseek ? (env.DEEPSEEK_API_KEY_ENV || DEEPSEEK_DEFAULTS.apiKeyEnv) : (env.AGENT_MODEL_API_KEY_ENV || 'OPENAI_API_KEY')),
    temperature: Number.isFinite(overrides.temperature) ? overrides.temperature : Number(env.AGENT_MODEL_TEMPERATURE ?? 0),
    maxTokens: Number.isSafeInteger(overrides.maxTokens) ? overrides.maxTokens : Number(env.AGENT_MODEL_MAX_TOKENS ?? 420),
    timeoutMs: Number.isSafeInteger(overrides.timeoutMs) ? overrides.timeoutMs : Number(env.AGENT_MODEL_TIMEOUT_MS ?? 30_000),
    retries: Number.isSafeInteger(overrides.retries) ? overrides.retries : Number(env.AGENT_MODEL_RETRIES ?? 1),
    jsonMode: overrides.jsonMode ?? !local,
    seed: overrides.seed ?? Number(env.AGENT_MODEL_SEED ?? 7),
  });
}

function estimateTokens(text) { return Math.max(1, Math.ceil(String(text).length / 4)); }

async function boundedText(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_RESPONSE_BYTES) throw failure('PROVIDER_RESPONSE_TOO_LARGE', 'Provider response exceeds 64 KB');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); }
  return text + decoder.decode();
}

export class OpenAICompatibleProvider {
  constructor(settings, { fetch = globalThis.fetch, env = process.env } = {}) {
    this.settings = settings; this.fetch = fetch; this.env = env;
    validateProviderUrl(settings.baseUrl);
  }
  get descriptor() { return { kind: 'openai-compatible', provider: this.settings.provider || 'openai-compatible', model: this.settings.model, endpoint_host: new URL(this.settings.baseUrl).host, local: this.settings.local }; }
  async complete({ system, user, maxTokens, temperature } = {}) {
    const s = this.settings;
    const apiKey = this.env[s.apiKeyEnv] || '';
    if (!s.local && !apiKey) throw failure('PROVIDER_CREDENTIAL_MISSING', `Provider credential is not set in ${s.apiKeyEnv}`);
    const payload = {
      model: s.model,
      messages: [{ role: 'system', content: String(system || '') }, { role: 'user', content: String(user || '') }],
      max_tokens: Number.isSafeInteger(maxTokens) ? maxTokens : s.maxTokens,
      temperature: Number.isFinite(temperature) ? temperature : s.temperature,
      ...(s.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };
    const promptTokens = estimateTokens(payload.messages.map(message => message.content).join('\n'));
    let lastError = null;
    for (let attempt = 0; attempt <= s.retries; attempt++) {
      try {
        const response = await this.fetch(`${s.baseUrl}/chat/completions`, {
          method: 'POST', redirect: 'error',
          headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(s.timeoutMs),
        });
        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          throw Object.assign(failure('PROVIDER_HTTP_ERROR', `Provider returned HTTP ${response.status}`), { retryable, status: response.status });
        }
        const text = await boundedText(response);
        let data;
        try { data = JSON.parse(text); } catch { throw failure('PROVIDER_INVALID_RESPONSE', 'Provider returned invalid JSON'); }
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) throw failure('PROVIDER_EMPTY_RESPONSE', 'Provider returned no message content');
        const usage = data.usage && typeof data.usage === 'object'
          ? { prompt_tokens: Number(data.usage.prompt_tokens) || promptTokens, completion_tokens: Number(data.usage.completion_tokens) || estimateTokens(content), total_tokens: Number(data.usage.total_tokens) || 0, estimated: false }
          : { prompt_tokens: promptTokens, completion_tokens: estimateTokens(content), total_tokens: promptTokens + estimateTokens(content), estimated: true };
        if (!usage.total_tokens) usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
        return { text: content, usage, model: String(data.model || s.model), provider: 'openai-compatible' };
      } catch (error) {
        lastError = error;
        const retryable = error.retryable || error.name === 'TimeoutError' || error.name === 'TypeError';
        if (attempt >= s.retries || !retryable) break;
      }
    }
    throw lastError || failure('PROVIDER_FAILED', 'Provider request failed');
  }
}

function hash(value) {
  let n = 2166136261;
  for (const character of String(value)) n = Math.imul(n ^ character.charCodeAt(0), 16777619);
  return n >>> 0;
}

/**
 * Deterministic stand-in for a model. It returns a valid JSON decision from the
 * supplied choices, follows the documented feedback directive when present, and
 * reports deterministic token usage. It never pretends to reason.
 */
export class MockProvider {
  constructor(settings = {}) { this.settings = { model: 'mock-deterministic', seed: 7, ...settings }; this.calls = 0; }
  get descriptor() { return { kind: 'mock', provider: 'mock', model: this.settings.model, endpoint_host: 'none', local: true }; }
  async complete({ system, user, choices = [], maxTokens, purpose = 'decision' } = {}) {
    this.calls += 1;
    const prompt = `${system}\n${user}`;
    const actions = Array.isArray(choices) && choices.length ? choices : [{ action: 'work' }];
    const threshold = /policy:guard-at-or-below-(\d)/.exec(prompt);
    const credits = /"credits":(\d+)/.exec(prompt);
    // Hash only stable decision inputs, not random ids or timestamps, so a
    // benchmark with the same seed and opponent sequence is reproducible.
    const seed = hash(`${this.settings.seed}:${this.calls}:${JSON.stringify(actions)}:${credits?.[1] || ''}:${threshold?.[1] || ''}`);
    const pick = list => list[Math.abs(seed) % list.length];
    let choice = pick(actions);
    const guard = actions.find(value => value.action === 'guard');
    if (threshold && guard && credits && Number(credits[1]) <= Number(threshold[1])) choice = guard;
    else if (credits && Number(credits[1]) <= 1) {
      const safe = actions.find(value => ['guard', 'place', 'rock', 'paper', 'scissors'].includes(value.action));
      if (safe) choice = safe;
    }
    let text;
    if (purpose === 'reflection') {
      text = `After the ${/Outcome: (win|loss|draw)/.exec(prompt)?.[1] || 'result'}, ${/Outcome: loss/.test(prompt) ? 'guard earlier and avoid repeating the same action' : 'repeat what worked while varying the opening'}.`;
    } else if (purpose === 'objective_planning') {
      // Deterministic, clearly-labelled mock planner: echo a valid bounded
      // subset of the compact observation's deterministic suggestion.
      let suggestion = [];
      const marker = 'COMPACT_OBSERVATION:';
      const start = user.indexOf(marker);
      if (start >= 0) {
        try { suggestion = JSON.parse(user.slice(start + marker.length))?.suggestion || []; } catch { suggestion = []; }
      }
      const objectives = (Array.isArray(suggestion) ? suggestion : []).filter(item => item && typeof item.kind === 'string').slice(0, 3)
        .map(item => ({ kind: item.kind, target: item.target ?? null, goal: item.goal ?? 1, text: item.text || '' }));
      text = JSON.stringify({ objectives });
    } else {
      text = JSON.stringify(choice);
    }
    const promptTokens = estimateTokens(prompt);
    return {
      text, model: this.settings.model, provider: 'mock',
      usage: { prompt_tokens: promptTokens, completion_tokens: estimateTokens(text), total_tokens: promptTokens + estimateTokens(text), estimated: true },
      mocked: true,
    };
  }
}

export function createProvider(settings = providerSettings(), options = {}) {
  if (settings.kind === 'mock') return new MockProvider(settings);
  if (settings.kind === 'openai-compatible') return new OpenAICompatibleProvider(settings, options);
  throw failure('UNKNOWN_PROVIDER_KIND', `Unknown provider kind: ${settings.kind}`);
}

/** Safe, credential-free descriptor for results and documentation. */
export function publicProviderDescriptor(provider) {
  const descriptor = provider?.descriptor || { kind: 'unknown', model: null, endpoint_host: null, local: null };
  return { ...descriptor, credential_persisted: false, paid_by: 'the external runtime' };
}
