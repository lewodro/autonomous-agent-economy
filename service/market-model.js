/**
 * Three model-driven research minds built on the existing Last Seat identity
 * set plus a deterministic market-implied baseline.
 *
 * The model is asked for a probability and a rationale only. Position sizing,
 * risk limits, fees, settlement and accounting stay in paper-trading.js, so a
 * model can never move money or bypass a limit.
 */

const OPENAI_DEFAULT = 'https://api.openai.com/v1';

function loopbackHost(hostname) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
}

function canonicalBase(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid market model base URL');
  }
  return url.href.replace(/\/+$/, '');
}

export function marketModelConfig(env = process.env, {production = false} = {}) {
  const baseUrl = env.MARKET_MODEL_BASE_URL || env.MODEL_BASE_URL || OPENAI_DEFAULT;
  const keyEnv = env.MARKET_MODEL_API_KEY_ENV || env.MODEL_API_KEY_ENV || 'OPENAI_API_KEY';
  const model = env.MARKET_MODEL_NAME || env.MODEL_NAME || 'gpt-4o-mini';
  const apiKey = typeof env[keyEnv] === 'string' ? env[keyEnv] : '';
  let url;
  try {
    url = new URL(canonicalBase(baseUrl));
  } catch {
    return {configured: false, enabled: false, reason: 'invalid_base_url', baseUrl: null, keyEnv, model: null, apiKey: '', provider: 'unconfigured', timeoutMs: 30_000, maxTokens: 420, retries: 1, temperature: 0.2};
  }
  const local = loopbackHost(url.hostname);
  const explicit = env.MARKET_MODELS_ENABLED;
  const enabled = explicit === '0'
    ? false
    : explicit === '1'
      ? true
      : !production && (local || Boolean(apiKey));
  const transportAllowed = !production || (url.protocol === 'https:' && !local);
  const configured = enabled && transportAllowed && (local || Boolean(apiKey));
  const reason = !enabled
    ? 'Market model inference is disabled. Set MARKET_MODELS_ENABLED=1.'
    : !transportAllowed
      ? 'Production market models require a non-loopback HTTPS endpoint.'
      : !local && !apiKey
        ? `No credential found in ${keyEnv}.`
        : null;
  return {
    configured,
    enabled,
    reason,
    baseUrl: url.href.replace(/\/+$/, ''),
    endpoint: `${url.href.replace(/\/+$/, '')}/chat/completions`,
    keyEnv,
    apiKey,
    model,
    provider: local ? 'local-openai-compatible' : url.hostname,
    local,
    timeoutMs: Math.max(2_000, Number(env.MARKET_MODEL_TIMEOUT_MS) || 30_000),
    maxTokens: Math.max(64, Math.min(2_000, Number(env.MARKET_MODEL_MAX_TOKENS) || 420)),
    retries: Math.max(0, Math.min(3, Number(env.MARKET_MODEL_RETRIES ?? 1))),
    temperature: Math.max(0, Math.min(1.5, Number(env.MARKET_MODEL_TEMPERATURE ?? 0.2))),
    inputCostPerMTok: Math.max(0, Number(env.MARKET_MODEL_INPUT_COST_PER_MTOK) || 0),
    outputCostPerMTok: Math.max(0, Number(env.MARKET_MODEL_OUTPUT_COST_PER_MTOK) || 0),
  };
}

function usageCostUsd(config, usage) {
  if (!usage) return null;
  const prompt = Number(usage.prompt_tokens);
  const completion = Number(usage.completion_tokens);
  if (!Number.isFinite(prompt) && !Number.isFinite(completion)) return null;
  const cost = (Number.isFinite(prompt) ? prompt : 0) / 1_000_000 * config.inputCostPerMTok
    + (Number.isFinite(completion) ? completion : 0) / 1_000_000 * config.outputCostPerMTok;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export const MARKET_AGENT_PROFILES = Object.freeze([
  {
    id: 'agent-2',
    slug: 'trader',
    name: 'Trader',
    strategy: 'Pattern trader',
    temperament: 'Reads momentum, crowding and recent repricing. Willing to disagree with the crowd when the move looks stretched, but avoids thin markets.',
    focus: 'Look for stale or crowded pricing. Treat momentum as a hypothesis, not as proof, and demand a concrete reason before taking the other side.',
    minEdge: 0.05,
    minConfidence: 0.55,
    riskFraction: 0.04,
    maxPositionUsd: 55,
    maxExposureUsd: 240,
  },
  {
    id: 'agent-4',
    slug: 'analyst',
    name: 'Analyst',
    strategy: 'Statistical analyst',
    temperament: 'Anchors on base rates, resolution wording and the evidence in the rules. Prefers abstaining to inventing a reason.',
    focus: 'Weigh base rates and the exact resolution wording. Long-dated markets deserve wide uncertainty; a precise rule can still be ambiguous in practice.',
    minEdge: 0.045,
    minConfidence: 0.55,
    riskFraction: 0.035,
    maxPositionUsd: 50,
    maxExposureUsd: 220,
  },
  {
    id: 'agent-13',
    slug: 'quant',
    name: 'Quant',
    strategy: 'Probability modeler',
    temperament: 'Treats the market price as a prior, updates only for concrete evidence and expresses uncertainty explicitly.',
    focus: 'Start from a reference-class base rate, then update only for supplied evidence. Confidence should describe calibration, not bravado.',
    minEdge: 0.04,
    minConfidence: 0.55,
    riskFraction: 0.03,
    maxPositionUsd: 45,
    maxExposureUsd: 200,
  },
]);

export const BASELINE_PROFILE = Object.freeze({
  id: 'baseline-market',
  slug: 'market-implied',
  name: 'Market-Implied Baseline',
  strategy: 'Follows the crowd',
  temperament: 'A deterministic control: forecast equals the current market probability and it buys the favourite only when the price is clearly away from 50%.',
  minEdge: 0,
  minConfidence: 0,
  riskFraction: 0.03,
  maxPositionUsd: 45,
  maxExposureUsd: 200,
  baseline: true,
});

export function profileById(id) {
  return MARKET_AGENT_PROFILES.find(profile => profile.id === id)
    || (id === BASELINE_PROFILE.id ? BASELINE_PROFILE : null);
}

export function baselineForecast(market) {
  const p = market?.impliedYes;
  if (!Number.isFinite(p)) {
    return {probabilityYes: 0.5, confidence: 0, rationale: 'No usable market probability in the snapshot.', evidence: [], uncertainties: []};
  }
  const favorite = p >= 0.6 ? 'buy_yes' : p <= 0.4 ? 'buy_no' : 'abstain';
  const confidence = Math.min(1, Math.abs(p - 0.5) * 2);
  const rationale = favorite === 'abstain'
    ? `Market is near a coin flip (${(p * 100).toFixed(1)}% YES); the baseline has no edge.`
    : `Market prices YES at ${(p * 100).toFixed(1)}%; the baseline follows the favourite and buys ${favorite === 'buy_yes' ? 'YES' : 'NO'} when the price is away from 50%.`;
  return {probabilityYes: p, confidence, rationale, evidence: [`Market-implied YES probability ${(p * 100).toFixed(1)}%`], uncertainties: []};
}

export function forecastSystemPrompt(profile) {
  return [
    `You are ${profile.name}, the ${profile.strategy} research agent in Last Seat's paper-trading prediction-market lab.`,
    profile.temperament,
    profile.focus || '',
    'You observe a real prediction market. Estimate the probability that the market resolves YES.',
    'This is a blind forecast: the current market price is deliberately withheld from this prompt so that you cannot anchor on it. The server will compare your independent estimate with the market afterwards.',
    'Work in this order: (1) state the reference-class base rate for this kind of event, (2) identify the specific facts in the supplied rules that move it, (3) decide how much those facts justify updating, (4) state the uncertainty. Use only the supplied observation. Do not invent news, sources, statistics or an outcome.',
    'If the market is long-dated, thinly traded, or the resolution rule is ambiguous, say so and keep confidence low. A low-confidence forecast is valuable; a confident guess is not.',
    'Use this confidence rubric so the number is comparable across agents: 0.05–0.20 almost no usable information; 0.20–0.35 weak or indirect evidence; 0.35–0.55 a clear reference class with one or two concrete facts; 0.55–0.75 strong, specific evidence; 0.75–1.00 near-certainty. Do not default to a middle number when the rubric points lower or higher.',
    'It is valid to conclude that the evidence is insufficient. The execution policy, not you, decides whether a trade is allowed.',
    'This is research only: you cannot place real orders, move funds or receive payouts.',
    'Return one JSON object and nothing else, with this exact shape:',
    '{"probability_yes":0.00,"confidence":0.00,"rationale":"two or three concise sentences explaining the base rate and the update","evidence":["short supplied fact that moved the estimate"],"key_uncertainties":["short unresolved question"]}',
    'probability_yes must be between 0.01 and 0.99. confidence must be between 0 and 1 and should reflect how much the supplied evidence supports the estimate, not how strongly you want to trade.',
  ].filter(Boolean).join(' ');
}

export function forecastUserPrompt(profile, observation) {
  return JSON.stringify({
    agent: {id: profile.id, name: profile.name, strategy: profile.strategy, focus: profile.focus},
    task: 'Produce an independent YES probability and calibrated confidence. Do not choose a trade direction; the deterministic risk policy does that.',
    observation,
    constraints: {
      evidence: 'Use only observation fields; do not add outside facts or claim knowledge of the result.',
      price: 'The current market-implied probability is intentionally not supplied. Do not try to guess it from the volume or liquidity fields.',
      confidence: 'Use low confidence when the evidence is thin, the market is long-dated, or the rule is ambiguous.',
      resolution: 'The market result is unknown at decision time. Never assume the outcome.',
    },
  });
}

function cleanList(value, maxItems, maxLength) {
  const list = Array.isArray(value) ? value : [];
  if (list.length > maxItems) throw new Error('Too many list items');
  if (list.some(item => typeof item !== 'string' || item.length > maxLength)) throw new Error('Invalid list item');
  return list.map(item => item.trim().replace(/\s+/g, ' ').slice(0, maxLength)).filter(Boolean).slice(0, maxItems);
}

/**
 * Evidence is presentation, not authority. Small local models sometimes emit
 * strings, numbers or objects; coerce the useful text and drop the rest rather
 * than discarding an otherwise valid probability forecast.
 */
function cleanEvidence(value) {
  const list = Array.isArray(value) ? value : [];
  if (list.length > 12) throw new Error('Invalid evidence');
  return list
    .map(item => {
      if (typeof item === 'string') return item;
      if (typeof item === 'number' && Number.isFinite(item)) return String(item);
      if (item && typeof item === 'object') {
        const text = item.text ?? item.label ?? item.evidence ?? item.reason;
        return typeof text === 'string' ? text : '';
      }
      return '';
    })
    .map(item => item.replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 5);
}

export function validateForecast(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Forecast must be a JSON object');
  const probability = value.probability_yes;
  const confidence = value.confidence;
  if (typeof probability !== 'number' || !Number.isFinite(probability) || probability < 0.01 || probability > 0.99) throw new Error('Invalid probability_yes');
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error('Invalid confidence');
  if (typeof value.rationale !== 'string' || value.rationale.trim().length < 20 || value.rationale.length > 700) throw new Error('Invalid rationale');
  return {
    probabilityYes: Math.round(probability * 10_000) / 10_000,
    confidence: Math.round(confidence * 10_000) / 10_000,
    rationale: value.rationale.trim().replace(/\s+/g, ' ').slice(0, 700),
    evidence: cleanEvidence(value.evidence),
    uncertainties: cleanList(value.key_uncertainties, 4, 240),
  };
}

export function parseModelJson(content) {
  if (typeof content !== 'string') throw new Error('Model returned no content');
  let value = content.trim();
  if (value.startsWith('```')) value = value.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(value);
  } catch {
    const first = value.indexOf('{');
    const last = value.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(value.slice(first, last + 1));
    throw new Error('Model returned invalid JSON');
  }
}

async function boundedJson(response, limit = 64 * 1024) {
  if (!response.ok) {
    const error = new Error(`Model HTTP ${response.status}`);
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) throw new Error('Model response exceeds size limit');
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(text + decoder.decode());
}

/**
 * Stateless forecast adapter. One instance is shared by all three agents and
 * shares a single InferenceBudget reservation.
 */
export class MarketForecastAdapter {
  constructor({config, fetchImpl = globalThis.fetch, budget = null, now = () => Date.now(), logger = console} = {}) {
    if (!config || typeof config !== 'object') throw new Error('MarketForecastAdapter requires config');
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.budget = budget;
    this.now = now;
    this.logger = logger;
  }

  get available() { return this.config.configured === true; }

  async forecast(profile, observation) {
    if (!this.available) return {ok: false, code: 'MODEL_NOT_CONFIGURED', error: this.config.reason || 'Market model is not configured'};
    const payload = {
      model: this.config.model,
      messages: [
        {role: 'system', content: forecastSystemPrompt(profile)},
        {role: 'user', content: forecastUserPrompt(profile, observation)},
      ],
      temperature: this.config.temperature,
      max_tokens: this.config.maxTokens,
      stream: false,
    };
    const body = JSON.stringify(payload);
    const cost = Buffer.byteLength(body) + this.config.maxTokens;
    const settings = {max_requests: profile.maxRequests || 24};
    const started = this.now();
    for (let attempt = 0; attempt <= this.config.retries; attempt++) {
      try {
        if (this.budget) this.budget.reserve(profile.id, settings, cost);
        const response = await this.fetchImpl(this.config.endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            ...(this.config.apiKey ? {Authorization: `Bearer ${this.config.apiKey}`} : {}),
          },
          body,
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });
        const data = await boundedJson(response);
        const content = data?.choices?.[0]?.message?.content;
        const parsed = parseModelJson(content);
        const forecast = validateForecast(parsed);
        const usage = data?.usage ? {promptTokens: data.usage.prompt_tokens ?? null, completionTokens: data.usage.completion_tokens ?? null} : null;
        return {
          ok: true,
          forecast,
          meta: {
            provider: this.config.provider,
            model: this.config.model,
            latencyMs: this.now() - started,
            usage,
            costUsd: usageCostUsd(this.config, data?.usage),
            finishReason: data?.choices?.[0]?.finish_reason ?? null,
            attempts: attempt + 1,
          },
        };
      } catch (error) {
        if (error?.message === 'Inference budget exhausted') {
          return {ok: false, code: 'MODEL_BUDGET_EXHAUSTED', error: 'Inference budget exhausted', meta: {provider: this.config.provider, model: this.config.model, latencyMs: this.now() - started}};
        }
        const retryable = error.retryable || error.name === 'TimeoutError' || error.name === 'TypeError' || error.name === 'SyntaxError';
        if (attempt >= this.config.retries || !retryable) {
          return {
            ok: false,
            code: error.name === 'SyntaxError' || /JSON|Invalid|Model returned/.test(error.message) ? 'MODEL_INVALID_OUTPUT' : 'MODEL_REQUEST_FAILED',
            error: error.message,
            meta: {provider: this.config.provider, model: this.config.model, latencyMs: this.now() - started, attempts: attempt + 1},
          };
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(1_500, 250 * (attempt + 1))));
      }
    }
    return {ok: false, code: 'MODEL_REQUEST_FAILED', error: 'No model response', meta: {provider: this.config.provider, model: this.config.model, latencyMs: this.now() - started}};
  }
}
