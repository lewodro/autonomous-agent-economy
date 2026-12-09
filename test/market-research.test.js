import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JupiterMarketDataClient,
  MarketDataError,
  microUsd,
  normalizeForecast,
  normalizeJupiterMarket,
  summarizeHistory,
} from '../service/market-data.js';
import {
  BASELINE_PROFILE,
  MarketForecastAdapter,
  baselineForecast,
  marketModelConfig,
  parseModelJson,
  validateForecast,
} from '../service/market-model.js';
import {
  assessForecast,
  brierScore,
  calibrationBins,
  createPortfolio,
  closePaperPosition,
  paperExitSignal,
  estimatedSlippageBps,
  openPaperPosition,
  portfolioSummary,
  pushEquityPoint,
  settlePosition,
  simulatedFeeUsd,
} from '../service/paper-trading.js';
import { DailyMarketInferenceBudget, MarketResearchService } from '../service/market-research.js';
import { InferenceBudget } from '../service/model-adapter.js';

const AGENT = {
  id: 'agent-4',
  slug: 'analyst',
  name: 'Analyst',
  strategy: 'Statistical analyst',
  minEdge: 0.06,
  minConfidence: 0.52,
  riskFraction: 0.035,
  maxPositionUsd: 50,
  maxExposureUsd: 220,
};

test('production round holds its durable lease until asynchronous research finishes', async () => {
  const service = new MarketResearchService({store: new MemoryStore(), marketData: {}, production: true,
    modelConfig: {configured: true, model: 'test', inputCostPerMTok: 0.3, outputCostPerMTok: 1.2}});
  const events = [];
  let finish;
  service.spend = {acquireRound: async () => {events.push('acquire'); return 'lease';},
    releaseRound: async () => {events.push('release');}};
  service._runRoundUnsafe = async () => {events.push('start'); await new Promise(resolve => {finish = resolve;}); events.push('finish'); return {round: {id: 'test'}};};
  const pending = service.runRound();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['acquire', 'start']);
  finish();
  await pending;
  assert.deepEqual(events, ['acquire', 'start', 'finish', 'release']);
});

test('DeepSeek Flash requests compact JSON without default thinking tokens', async () => {
  let sent;
  const adapter = new MarketForecastAdapter({config: {configured: true, provider: 'api.deepseek.com',
    model: 'deepseek-flash', endpoint: 'https://api.deepseek.com/chat/completions', apiKey: 'test',
    maxTokens: 800, retries: 0, temperature: 0.2, timeoutMs: 30_000},
  fetchImpl: async (_url, options) => {sent = JSON.parse(options.body); return jsonResponse({
    choices: [{message: {content: JSON.stringify({probability_yes: 0.5, confidence: 0.2,
      rationale: 'Insufficient specific evidence to depart from a neutral base rate.', evidence: [], key_uncertainties: []})}}],
    usage: {prompt_tokens: 100, completion_tokens: 60},
  });}});
  const result = await adapter.forecast(AGENT, {market: {question: 'Test event?'}});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(sent.thinking, {type: 'disabled'});
  assert.deepEqual(sent.response_format, {type: 'json_object'});
});

test('DeepSeek thinking configuration reserves the full completion allowance', async () => {
  const config = marketModelConfig({
    MARKET_MODELS_ENABLED: '1', MARKET_MODEL_BASE_URL: 'https://api.deepseek.com',
    MARKET_MODEL_NAME: 'deepseek-flash', DEEPSEEK_API_KEY: 'test', MARKET_MODEL_API_KEY_ENV: 'DEEPSEEK_API_KEY',
    MARKET_MODEL_MAX_TOKENS: '3072', MARKET_MODEL_THINKING: '1', MARKET_MODEL_REASONING_EFFORT: 'low',
  }, {production: true});
  assert.equal(config.maxTokens, 3072);
  assert.equal(config.thinking, true);
  let sent;
  const adapter = new MarketForecastAdapter({config: {...config, retries: 0}, fetchImpl: async (_url, options) => {
    sent = JSON.parse(options.body);
    return jsonResponse({choices: [{message: {content: JSON.stringify({probability_yes: 0.6, confidence: 0.7,
      rationale: 'Historical evidence and the exact resolution rule support a modest lean toward YES.'})}}], usage: {prompt_tokens: 200, completion_tokens: 800}});
  }});
  assert.equal((await adapter.forecast(AGENT, {market: {question: 'Test event?'}})).ok, true);
  assert.equal(sent.max_tokens, 3072);
  assert.deepEqual(sent.thinking, {type: 'enabled'});
  assert.equal(sent.reasoning_effort, 'low');
  assert.equal('temperature' in sent, false);
});

test('fresh bid allows partial and full paper exits with conserved cash and realized PnL', () => {
  const at = new Date().toISOString();
  const portfolio = createPortfolio({startingCash: 1_000, at});
  const quoted = liveMarket({
    orderbook: {yes: {usd: 500, contracts: 1_000}, no: {usd: 500, contracts: 1_000}, totalUsd: 1_000},
    source: {kind: 'live', fetchedAt: at, liquidityFetchedAt: at},
  });
  const opened = openPaperPosition({portfolio, profile: AGENT, market: quoted, side: 'yes',
    forecast: {probabilityYes: 0.8, confidence: 0.9}, decisionId: 'd1', at});
  assert.equal(opened.ok, true, opened.reason);
  assert.equal(paperExitSignal({position: opened.position, market: quoted,
    forecast: {probabilityYes: 0.3, confidence: 0.9}, at: Date.parse(at)})?.fraction, 1);
  assert.equal(paperExitSignal({position: opened.position, market: quoted,
    forecast: {probabilityYes: 0.9, confidence: 0.9}, at: Date.parse(at)}), null);
  const half = Math.floor(opened.position.contracts * 5_000) / 10_000;
  const first = closePaperPosition({portfolio, positionId: opened.position.id, market: quoted, contracts: half, at});
  assert.equal(first.ok, true, first.reason);
  assert.equal(portfolio.positions.length, 1);
  assert.equal(first.position.status, 'closed');
  const second = closePaperPosition({portfolio, positionId: opened.position.id, market: quoted, at});
  assert.equal(second.ok, true, second.reason);
  assert.equal(portfolio.positions.length, 0);
  assert.equal(portfolio.settled.length, 2);
  assert.equal(portfolio.realizedPnl, Math.round((portfolio.cash - 1_000) * 100) / 100);
  assert.equal(closePaperPosition({portfolio, positionId: opened.position.id, market: quoted, at}).reason, 'position_not_found');
  const stale = liveMarket({orderbook: quoted.orderbook, source: {kind: 'stale', fetchedAt: new Date(Date.parse(at) - 60_000).toISOString()}});
  const stalePortfolio = createPortfolio({startingCash: 100, at});
  stalePortfolio.positions.push({...opened.position});
  assert.equal(closePaperPosition({portfolio: stalePortfolio, positionId: opened.position.id, market: stale, at}).reason, 'quote_expired');
});

function liveMarket(overrides = {}) {
  return {
    marketId: 'MKT-1',
    eventId: 'EV-1',
    question: 'Will the test event happen?',
    status: 'open',
    result: null,
    closeTime: 4_102_444_800,
    expiry: new Date(4_102_444_800_000).toISOString(),
    impliedYes: 0.62,
    impliedNo: 0.38,
    prices: { buyYes: 0.62, sellYes: 0.61, buyNo: 0.39, sellNo: 0.38 },
    liquidity: { yesUsd: 5_000, noUsd: 5_000, totalUsd: 10_000 },
    rules: ['Resolves YES when the test passes.'],
    source: { kind: 'live', provider: 'jupiter-prediction', fetchedAt: new Date().toISOString() },
    ...overrides,
  };
}

function jupiterMarket(overrides = {}) {
  return {
    marketId: 'POLY-1',
    provider: 'polymarket',
    title: 'Will X happen?',
    status: 'open',
    result: null,
    openTime: 1_700_000_000,
    closeTime: 4_102_444_800,
    pricing: {
      buyYesPriceUsd: 620_000,
      sellYesPriceUsd: 610_000,
      buyNoPriceUsd: 390_000,
      sellNoPriceUsd: 380_000,
      volume: 1_234_500,
    },
    outcomes: ['Yes', 'No'],
    rulesPrimary: 'Resolves YES if X happens.',
    rulesSecondary: '',
    ...overrides,
  };
}

class MemoryStore {
  constructor() { this.state = null; this.saves = 0; }
  async open() {}
  async load() { return this.state ? structuredClone(this.state) : null; }
  async save(state) { this.state = structuredClone(state); this.saves += 1; }
}

class MemoryFeedback {
  constructor() { this.records = new Map(); }
  async entries() { return [...this.records.entries()].map(([id, record]) => [id, structuredClone(record)]); }
  async put(id, record) { this.records.set(id, structuredClone(record)); }
}

function stubMarketData(market = liveMarket()) {
  return {
    calls: { discover: 0 },
    async discoverMarkets() {
      this.calls.discover += 1;
      return {
        markets: [market],
        source: { provider: 'jupiter-prediction', kind: 'live', fetchedAt: new Date().toISOString() },
        fetchedAt: new Date().toISOString(),
      };
    },
    async getMarket() { return { market, source: market.source }; },
    async getOrderbook() { return { orderbook: null, source: market.source }; },
    async getForecast() { return { history: [], source: market.source }; },
  };
}

function jsonResponse(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return {
    ok: true,
    async json() { return structuredClone(value); },
    body: {
      getReader() {
        let done = false;
        return {
          async read() {
            if (done) return { done: true };
            done = true;
            return { done: false, value: bytes };
          },
          async cancel() {},
        };
      },
    },
  };
}

// ---------------------------------------------------------------- market data

test('micro USD parsing keeps large volumes exact enough and rejects junk', () => {
  assert.equal(microUsd('1234500000'), 1234.5);
  assert.equal(microUsd(620_000), 0.62);
  assert.equal(microUsd('not-a-number'), null);
  assert.equal(microUsd(null), null);
  assert.ok(microUsd('9007199254740993000000') > 9_007_199_254_740_993);
});

test('Jupiter market normalization derives prices, probability and liquidity without inventing data', () => {
  const market = normalizeJupiterMarket(jupiterMarket(), {
    eventId: 'POLY-EV-1',
    metadata: { title: 'Test event' },
    category: 'tech',
    volume24hr: '999000000',
  }, {
    fetchedAt: Date.UTC(2026, 0, 1),
    orderbook: {
      yes_dollars: [[0.61, 100]],
      no_dollars: [[0.38, 200]],
    },
  });
  assert.equal(market.marketId, 'POLY-1');
  assert.equal(market.eventId, 'POLY-EV-1');
  assert.equal(market.impliedYes, 0.62);
  assert.equal(market.impliedNo, 0.38);
  assert.deepEqual(market.prices, { buyYes: 0.62, sellYes: 0.61, buyNo: 0.39, sellNo: 0.38 });
  assert.equal(market.volumeUsd, 1_234_500);
  assert.equal(market.liquidity.yesUsd, 61);
  assert.equal(market.liquidity.noUsd, 76);
  assert.equal(market.orderbook.yes.bestBid, 0.61);
  assert.equal(market.resolved, false);
  assert.equal(market.result, null);
  assert.equal(market.source.kind, 'live');
  assert.equal(market.source.provider, 'jupiter-prediction');
});

test('Jupiter forecast history converts percentages and ignores malformed rows', () => {
  const forecast = normalizeForecast({
    forecast_history: [
      { market_ticker: 'POLY-1', numerical_forecast: 21.75, end_period_ts: 1_700_000_100, period_interval: 5 },
      { market_ticker: 'POLY-1', numerical_forecast: 0.4, end_period_ts: 1_700_000_000, period_interval: 5 },
      { market_ticker: 'POLY-1', numerical_forecast: 400, end_period_ts: 1_700_000_200, period_interval: 5 },
    ],
  });
  assert.equal(forecast.marketId, 'POLY-1');
  assert.deepEqual(forecast.history, [
    { at: new Date(1_700_000_000_000).toISOString(), probabilityYes: 0.4 },
    { at: new Date(1_700_000_100_000).toISOString(), probabilityYes: 0.2175 },
  ]);
});

test('market cache serves fresh data, retries stale data, then falls back honestly', async () => {
  let now = 1_000_000;
  let calls = 0;
  let failure = null;
  const fetchImpl = async () => {
    calls += 1;
    if (failure) throw failure;
    return {
      ok: true,
      headers: { get: () => null },
      json: async () => ({ data: [{ eventId: 'EV-1' }], pagination: null }),
    };
  };
  const client = new JupiterMarketDataClient({
    fetchImpl,
    now: () => now,
    cacheTtlMs: 1_000,
    staleTtlMs: 5_000,
    minRequestIntervalMs: 0,
    apiKey: 'test-key',
  });

  const first = await client.listEvents();
  assert.equal(first.source.kind, 'live');
  assert.equal(first.source.keyless, false);
  assert.equal(calls, 1);

  now += 500;
  const cached = await client.listEvents();
  assert.equal(cached.source.kind, 'live');
  assert.equal(calls, 1, 'fresh cache avoids a request');

  now += 1_000; // stale window, upstream fails
  failure = Object.assign(new Error('offline'), { code: 'ECONNRESET' });
  const stale = await client.listEvents();
  assert.equal(stale.source.kind, 'stale');
  assert.equal(stale.source.provider, 'jupiter-prediction');
  assert.ok(stale.source.note.includes('last successful snapshot'));
  assert.equal(calls, 2);

  now += 10_000; // beyond the stale window
  await assert.rejects(() => client.listEvents(), error => {
    assert.ok(error instanceof MarketDataError);
    assert.equal(error.code, 'MARKET_DATA_UNAVAILABLE');
    return true;
  });
});

test('rate limiting is surfaced with a stable code and no fabricated snapshot', async () => {
  const client = new JupiterMarketDataClient({
    fetchImpl: async () => ({ ok: false, status: 429, headers: { get: () => '2' } }),
    now: () => 1_000,
    minRequestIntervalMs: 0,
  });
  await assert.rejects(() => client.listEvents(), error => {
    assert.equal(error.code, 'MARKET_DATA_RATE_LIMITED');
    assert.equal(error.status, 429);
    return true;
  });
});

// ------------------------------------------------------------- paper trading

test('simulated fees are published assumptions and stay bounded', () => {
  assert.equal(simulatedFeeUsd(100, 0.25), 5.25);
  assert.equal(simulatedFeeUsd(100, 0.5), 3);
  assert.equal(simulatedFeeUsd(0, 0.5), 0);
  assert.ok(simulatedFeeUsd(50, 0.1) >= simulatedFeeUsd(50, 0.5));
});

test('slippage grows with spread and thin liquidity and respects the cap', () => {
  const tight = estimatedSlippageBps({ referencePrice: 0.62, oppositePrice: 0.61, liquidityUsd: 100_000, notionalUsd: 20 });
  const wide = estimatedSlippageBps({ referencePrice: 0.62, oppositePrice: 0.4, liquidityUsd: 100, notionalUsd: 50 });
  assert.ok(tight >= 10 && tight < 200);
  assert.ok(wide > tight);
  assert.ok(wide <= 400);
});

test('opening a paper position charges fee, applies slippage and respects limits', () => {
  const portfolio = createPortfolio({ startingCash: 1_000 });
  const market = liveMarket();
  const forecast = { probabilityYes: 0.72, confidence: 0.8, action: 'buy_yes' };
  const result = openPaperPosition({ portfolio, profile: AGENT, market, side: 'yes', forecast, decisionId: 'dec-1', at: new Date().toISOString() });
  assert.equal(result.ok, true);
  const position = result.position;
  assert.equal(position.side, 'yes');
  assert.ok(position.entryPrice >= market.prices.buyYes);
  assert.ok(position.feeUsd > 0);
  assert.equal(portfolio.positions.length, 1);
  assert.equal(portfolio.feesPaid, position.feeUsd);
  assert.ok(portfolio.cash < 1_000);

  // Exposure limit blocks a second oversized position without corrupting cash.
  portfolio.positions[0].costUsd = AGENT.maxExposureUsd;
  const before = portfolio.cash;
  const blocked = openPaperPosition({ portfolio, profile: AGENT, market, side: 'yes', forecast, decisionId: 'dec-2', at: new Date().toISOString() });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'exposure_limit');
  assert.equal(portfolio.cash, before);
});

test('look-ahead is impossible: resolved, expired and non-live markets never open', () => {
  const portfolio = createPortfolio();
  const forecast = { probabilityYes: 0.8, confidence: 0.9, action: 'buy_yes' };
  for (const [market, reason] of [
    [liveMarket({ result: 'yes', resolved: true }), 'market_already_resolved'],
    [liveMarket({ status: 'closed' }), 'market_not_open'],
    [liveMarket({ source: { kind: 'stale' } }), 'market_data_not_live'],
    [liveMarket({ closeTime: Math.floor(Date.now() / 1000) - 60 }), 'market_expired'],
  ]) {
    const opened = openPaperPosition({ portfolio, profile: AGENT, market, side: 'yes', forecast, decisionId: 'dec-x', at: new Date().toISOString() });
    assert.equal(opened.ok, false, reason);
    assert.equal(opened.reason, reason);
    assert.equal(portfolio.positions.length, 0);
  }
  const resolvedAssessment = assessForecast({ profile: AGENT, market: liveMarket({ result: 'no', resolved: true }), forecast });
  assert.equal(resolvedAssessment.action, 'abstain');
  assert.equal(resolvedAssessment.reason, 'market_already_resolved');
});

test('settlement pays winning contracts once and leaves realized accounting consistent', () => {
  const portfolio = createPortfolio({ startingCash: 1_000 });
  const opened = openPaperPosition({
    portfolio,
    profile: AGENT,
    market: liveMarket(),
    side: 'yes',
    forecast: { probabilityYes: 0.72, confidence: 0.8, action: 'buy_yes' },
    decisionId: 'dec-1',
    at: new Date().toISOString(),
  });
  assert.equal(opened.ok, true);
  const cost = opened.position.costUsd;
  const settled = settlePosition(portfolio, opened.position.id, 'yes', new Date().toISOString());
  assert.equal(settled.settled, true);
  assert.equal(settled.position.won, true);
  assert.equal(settled.position.payoutUsd, Math.round(opened.position.contracts * 100) / 100);
  assert.equal(portfolio.wins, 1);
  assert.equal(portfolio.positions.length, 0);
  assert.ok(Math.abs(portfolio.cash - (1_000 - cost + opened.position.contracts)) < 0.01);
  const again = settlePosition(portfolio, opened.position.id, 'yes');
  assert.equal(again.settled, false);
  assert.equal(again.reason, 'already_settled');
});

test('metrics report Brier, calibration, drawdown and baseline comparison', () => {
  assert.deepEqual(brierScore([
    { probabilityYes: 0.9, outcome: 'yes' },
    { probabilityYes: 0.2, outcome: 'no' },
  ]), { score: 0.025, count: 2 });
  assert.equal(brierScore([]).score, null);

  const bins = calibrationBins([
    { probabilityYes: 0.95, outcome: 'yes' },
    { probabilityYes: 0.15, outcome: 'no' },
  ]);
  assert.equal(bins.length, 10);
  assert.equal(bins[9].count, 1);
  assert.equal(bins[1].count, 1);

  const portfolio = createPortfolio({ startingCash: 1_000 });
  pushEquityPoint(portfolio, new Map(), '2026-01-01T00:00:00.000Z');
  portfolio.cash = 800;
  pushEquityPoint(portfolio, new Map(), '2026-01-02T00:00:00.000Z');
  assert.equal(portfolio.maxDrawdownUsd, 200);
  assert.equal(portfolio.maxDrawdownPct, 0.2);

  const summary = portfolioSummary(portfolio, new Map(), [
    { probabilityYes: 0.8, outcome: 'yes' },
    { probabilityYes: 0.3, outcome: 'no' },
  ]);
  assert.equal(summary.brier.count, 2);
  assert.equal(summary.equity, 800);
  assert.equal(summary.accuracy, null);
});

test('the market-implied baseline is deterministic and trades the favourite only', () => {
  const favourite = baselineForecast(liveMarket());
  assert.equal(favourite.probabilityYes, 0.62);
  assert.equal('action' in favourite, false, 'direction is derived by the deterministic policy');
  assert.ok(favourite.rationale.includes('62.0%'));
  const coinFlip = baselineForecast(liveMarket({ impliedYes: 0.5 }));
  assert.equal('action' in coinFlip, false);
  const assessment = assessForecast({ profile: BASELINE_PROFILE, market: liveMarket(), forecast: favourite });
  assert.equal(assessment.action, 'buy_yes');
  assert.equal(assessment.reason, 'executed');
});

// ------------------------------------------------------------------- models

test('forecast validation rejects invented or malformed output', () => {
  const valid = validateForecast({
    probability_yes: 0.63,
    confidence: 0.7,
    action: 'buy_yes',
    rationale: '  The rules and base rate support YES.  ',
    evidence: ['  market price  ', ''],
  });
  assert.equal(valid.probabilityYes, 0.63);
  assert.equal(valid.rationale, 'The rules and base rate support YES.');
  assert.deepEqual(valid.evidence, ['market price']);
  const messyEvidence = validateForecast({
    probability_yes: 0.63, confidence: 0.7, action: 'abstain',
    rationale: 'The rules and base rate support YES.',
    evidence: [{ text: 'market price' }, 12, null, '  trend  '],
  });
  assert.deepEqual(messyEvidence.evidence, ['market price', '12', 'trend']);
  for (const bad of [
    { probability_yes: 1.4, confidence: 0.5, action: 'buy_yes', rationale: 'long enough text' },
    { probability_yes: 0.5, confidence: 2, action: 'buy_yes', rationale: 'long enough text' },
    { probability_yes: 0.5, confidence: 0.5, action: 'buy_maybe', rationale: 'long enough text' },
    { probability_yes: 0.5, confidence: 0.5, action: 'abstain', rationale: 'short' },
  ]) {
    assert.throws(() => validateForecast(bad));
  }
});

test('model JSON extraction handles fenced and prefixed content', () => {
  assert.deepEqual(parseModelJson('{"a":1}'), { a: 1 });
  assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseModelJson('Here you go: {"a":1} thanks'), { a: 1 });
  assert.throws(() => parseModelJson('no json here'));
});

test('model adapter shares an inference budget and refuses invalid forecasts', async () => {
  const budget = new InferenceBudget({ requests: 3, tokens: 100_000 });
  const config = {
    configured: true,
    reason: null,
    endpoint: 'http://model.test/v1/chat/completions',
    model: 'local-test',
    provider: 'local-openai-compatible',
    apiKey: '',
    retries: 0,
    temperature: 0.2,
    maxTokens: 200,
    timeoutMs: 5_000,
  };
  let calls = 0;
  const adapter = new MarketForecastAdapter({
    config,
    budget,
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, config.endpoint);
      assert.equal(options.method, 'POST');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'local-test');
      return jsonResponse({
        choices: [{ message: { content: '{"probability_yes":0.71,"confidence":0.66,"action":"buy_yes","rationale":"Rules and price support YES.","evidence":["market"]}' } }],
        usage: { prompt_tokens: 50, completion_tokens: 20 },
      });
    },
  });
  const result = await adapter.forecast({ id: 'agent-4' }, { market: { marketId: 'MKT-1' } });
  assert.equal(result.ok, true);
  assert.equal(result.forecast.probabilityYes, 0.71);
  assert.equal(calls, 1);
  assert.equal(budget.requests, 1);

  const invalid = new MarketForecastAdapter({
    config,
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: '{"probability_yes":9}' } }] }),
  });
  const failed = await invalid.forecast({ id: 'agent-4' }, {});
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'MODEL_INVALID_OUTPUT');
});

test('market model configuration is opt-in in production and honest when unconfigured', () => {
  const local = marketModelConfig({ MARKET_MODEL_BASE_URL: 'http://127.0.0.1:11434/v1', MARKET_MODELS_ENABLED: '1' }, { production: false });
  assert.equal(local.configured, true);
  assert.equal(local.local, true);
  assert.equal(local.endpoint, 'http://127.0.0.1:11434/v1/chat/completions');

  const productionLocal = marketModelConfig({ MARKET_MODEL_BASE_URL: 'http://127.0.0.1:11434/v1', MARKET_MODELS_ENABLED: '1' }, { production: true });
  assert.equal(productionLocal.configured, false);

  const disabled = marketModelConfig({ MARKET_MODELS_ENABLED: '0' }, { production: false });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.configured, false);
  assert.ok(disabled.reason.includes('disabled'));
});

// ------------------------------------------------------------------ service

test('service round records genuine baseline decisions and never fabricates model rationales', async () => {
  const store = new MemoryStore();
  const feedback = new MemoryFeedback();
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store,
    feedbackCollection: feedback,
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => Date.UTC(2026, 0, 1),
  });
  await service.open();
  const before = service.snapshot();
  assert.equal(before.simulated, true);
  assert.equal(before.capabilities.modelsConfigured, false);

  const { round, snapshot } = await service.runRound({ trigger: 'test' });
  assert.equal(round.decisions, 1, 'only the labelled baseline can decide without a model');
  assert.equal(round.skipped >= 3, true);
  const baseline = snapshot.agents.find(agent => agent.id === 'baseline-market');
  assert.equal(baseline.metrics.decisions, 1);
  const modelAgents = snapshot.agents.filter(agent => agent.id !== 'baseline-market');
  for (const agent of modelAgents) {
    assert.equal(agent.metrics.decisions, 0);
    assert.equal(agent.status.kind, 'model_unavailable');
  }
  const decisions = snapshot.recentDecisions;
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].baseline, true);
  assert.equal(decisions[0].model.provider, 'deterministic-baseline');
  assert.ok(decisions[0].forecast.rationale.length > 8);
  assert.equal(snapshot.markets[0].source.kind, 'live');
  assert.equal(marketData.calls.discover, 1);
});

test('service persists, restores and records feedback separately from portfolios', async () => {
  const store = new MemoryStore();
  const feedback = new MemoryFeedback();
  const marketData = stubMarketData();
  const make = () => new MarketResearchService({
    store,
    feedbackCollection: feedback,
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => Date.UTC(2026, 0, 2),
  });
  const first = await make().open();
  const { snapshot } = await first.runRound({ trigger: 'test' });
  const decisionId = snapshot.recentDecisions[0].id;

  const recorded = await first.submitFeedback({ visitorId: 'visitor-1', decisionId, rating: 4, comment: 'Clear reasoning.' });
  assert.ok(recorded.id.startsWith('fb-'));
  const after = first.snapshot();
  assert.equal(after.feedback.count, 1);
  assert.equal(after.feedback.averageRating, 4);
  assert.equal(after.simulated, true);
  assert.equal(after.notice.includes('simulated'), true);

  const second = await make().open();
  const restored = second.snapshot();
  assert.equal(restored.feedback.count, 1, 'feedback aggregate is rebuilt from the separate collection');
  assert.equal(restored.recentDecisions.length, 1, 'market state survives reopen');
  assert.equal(restored.recentDecisions[0].id, decisionId);

  await assert.rejects(() => second.submitFeedback({ visitorId: 'visitor-2', decisionId, rating: 9 }), error => error.code === 'INVALID_RATING');
  await assert.rejects(() => second.submitFeedback({ visitorId: 'visitor-3', decisionId: 'missing', rating: 3 }), error => error.code === 'UNKNOWN_DECISION');
});

test('service reconciles a real resolution after the decision and scores the forecast', async () => {
  const store = new MemoryStore();
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store,
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => Date.UTC(2026, 0, 3),
  });
  await service.open();
  const { snapshot } = await service.runRound({ trigger: 'test' });
  const decisionId = snapshot.recentDecisions[0].id;

  marketData.discoverMarkets = async () => ({
    markets: [liveMarket({ result: 'yes', resolved: true, status: 'closed', source: { ...liveMarket().source, kind: 'live' } })],
    source: { provider: 'jupiter-prediction', kind: 'live', fetchedAt: new Date().toISOString() },
    fetchedAt: new Date().toISOString(),
  });
  await service.refresh({ force: true });
  const resolved = service.snapshot();
  assert.equal(resolved.resolutions.length, 1);
  assert.equal(resolved.resolutions[0].result, 'yes');
  const decision = resolved.recentDecisions.find(item => item.id === decisionId);
  assert.equal(decision.outcome.result, 'yes');
  assert.equal(typeof decision.outcome.brier, 'number');
  const baseline = resolved.agents.find(agent => agent.id === 'baseline-market');
  assert.equal(baseline.metrics.resolvedPositions, 1);
  assert.equal(baseline.metrics.wins, 1);
  assert.equal(baseline.metrics.accuracy, 1);
});

test('a genuine model forecast with real edge opens a paper position through the risk engine', async () => {
  const store = new MemoryStore();
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store,
    marketData,
    modelConfig: { configured: true, enabled: true, reason: null, provider: 'stub-model', model: 'stub-1' },
    clock: () => Date.UTC(2026, 0, 4),
  });
  await service.open();
  // Replace only the transport-facing adapter with a deterministic forecast so
  // the test proves the model -> risk -> fill path without calling a provider.
  service.model = {
    available: true,
    async forecast(profile) {
      return {
        ok: true,
        forecast: {
          probabilityYes: 0.8,
          confidence: 0.9,
          action: 'buy_yes',
          rationale: `${profile.name} sees the rules and base rate above the market price.`,
          evidence: ['rules', 'market price'],
        },
        meta: { provider: 'stub-model', model: 'stub-1', latencyMs: 5, usage: null, attempts: 1 },
      };
    },
  };
  const { round, snapshot } = await service.runRound({ trigger: 'test-model' });
  assert.equal(round.decisions, 4);
  const modelFills = snapshot.recentDecisions.filter(decision => !decision.baseline && decision.execution.status === 'filled');
  assert.ok(modelFills.length >= 1);
  for (const decision of modelFills) {
    assert.equal(decision.model.provider, 'stub-model');
    assert.equal(decision.execution.side, 'yes');
    assert.ok(decision.execution.costUsd >= 10);
    assert.ok(decision.execution.entryPrice >= 0.62);
  }
  const analyst = snapshot.agents.find(agent => agent.id === 'agent-4');
  assert.equal(analyst.status.kind, 'ready');
  assert.equal(analyst.metrics.decisions, 1);
});

test('a failed later attempt is reported as degraded without erasing the last genuine forecast', async () => {
  const store = new MemoryStore();
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store,
    marketData,
    modelConfig: { configured: true, enabled: true, reason: null, provider: 'stub-model', model: 'stub-1' },
    clock: () => Date.UTC(2026, 0, 5),
  });
  await service.open();
  service.model = {
    available: true,
    async forecast() {
      return {
        ok: true,
        forecast: { probabilityYes: 0.8, confidence: 0.9, rationale: 'Rules and a clear reference class support the estimate.', evidence: ['rules'], uncertainties: [] },
        meta: { provider: 'stub-model', model: 'stub-1', latencyMs: 5, usage: null, attempts: 1 },
      };
    },
  };
  await service.runRound({ trigger: 'first', force: true });
  const first = service.snapshot().agents.find(agent => agent.id === 'agent-4');
  assert.equal(first.status.kind, 'ready');
  assert.ok(first.current);

  service.model = {
    available: true,
    async forecast() {
      return { ok: false, code: 'MODEL_INVALID_OUTPUT', error: 'Invalid list item', meta: { provider: 'stub-model', model: 'stub-1', latencyMs: 7, attempts: 1 } };
    },
  };
  await service.runRound({ trigger: 'second', force: true });
  const degraded = service.snapshot().agents.find(agent => agent.id === 'agent-4');
  assert.equal(degraded.status.kind, 'model_degraded');
  assert.equal(degraded.status.message, 'Latest attempt failed; showing the last recorded forecast.');
  assert.equal(degraded.status.error, 'Invalid list item');
  assert.equal(degraded.current.decisionId, first.current.decisionId, 'the last real forecast is not erased');
  assert.equal(degraded.runs[0].ok, false);
});

// -------------------------------------------------- near-term + audit trail

test('history summary reports real changes and leaves missing windows null', () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const at = (hoursAgo) => new Date(now - hoursAgo * 60 * 60_000).toISOString();
  const summary = summarizeHistory([
    { at: at(25), probabilityYes: 0.40 },
    { at: at(24), probabilityYes: 0.50 },
    { at: at(6), probabilityYes: 0.55 },
    { at: at(1), probabilityYes: 0.60 },
    { at: at(0), probabilityYes: 0.65 },
  ], { now });
  assert.equal(summary.latest, 0.65);
  assert.equal(summary.change1h, 0.05);
  assert.equal(summary.change6h, 0.1);
  assert.equal(summary.change24h, 0.15);
  assert.equal(summary.samples, 5);
  assert.equal(summary.volatility24h !== null, true);

  const sparse = summarizeHistory([{ at: at(0), probabilityYes: 0.42 }], { now });
  assert.equal(sparse.change1h, null);
  assert.equal(sparse.change24h, null);
  assert.equal(summarizeHistory([], { now }), null);
});

test('discovery prefers a near-term liquid market and attaches a recorded trend', async () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const soon = Math.floor(now / 1000) + 36 * 60 * 60;
  const far = Math.floor(now / 1000) + 200 * 24 * 60 * 60;
  const event = (market) => ({
    eventId: 'EV-ALL',
    metadata: { title: 'Test event' },
    category: 'test',
    markets: [market],
  });
  const near = jupiterMarket({ marketId: 'NEAR-1', title: 'Near market', closeTime: soon, pricing: { buyYesPriceUsd: 600_000, buyNoPriceUsd: 400_000, volume: 9_000 } });
  const distant = jupiterMarket({ marketId: 'FAR-1', title: 'Far market', closeTime: far, pricing: { buyYesPriceUsd: 600_000, buyNoPriceUsd: 400_000, volume: 9_000_000 } });
  const client = new JupiterMarketDataClient({
    now: () => now,
    minRequestIntervalMs: 0,
    fetchImpl: async (url) => {
      const path = String(url).replace('https://api.jup.ag/prediction/v1', '');
      if (path.startsWith('/events')) return jsonResponse({ data: [event(distant), event(near)], pagination: null });
      if (path.startsWith('/orderbook')) return jsonResponse({ yes_dollars: [[0.61, 100]], no_dollars: [[0.38, 100]] });
      if (path.startsWith('/forecast')) return jsonResponse({ forecast_history: [
        { market_ticker: 'NEAR-1', numerical_forecast: 55, end_period_ts: Math.floor(now / 1000) - 3600, period_interval: 5 },
        { market_ticker: 'NEAR-1', numerical_forecast: 60, end_period_ts: Math.floor(now / 1000), period_interval: 5 },
      ] });
      throw new Error(`unexpected ${path}`);
    },
  });
  const result = await client.discoverMarkets({ limit: 1 });
  assert.equal(result.markets.length, 1);
  assert.equal(result.markets[0].marketId, 'NEAR-1', 'near-term market outranks a far-dated higher-volume market');
  assert.equal(result.markets[0].liquidity.totalUsd, 99, 'the discovered market preserves real orderbook depth');
  assert.equal(result.markets[0].trend.latest, 0.6);
  assert.equal(result.markets[0].trend.change1h, 0.05);
  assert.equal(result.markets[0].daysToClose > 0, true);
  assert.equal(result.source.historyFetched, 1);
});

test('financial discovery chooses live liquid named markets and avoids imminent expiry', async () => {
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const closes = minutes => Math.floor((now + minutes * 60_000) / 1000);
  const event = (id, category, title, marketId, closeTime) => ({
    eventId: id, category, metadata: {title}, markets: [jupiterMarket({marketId, title: 'Yes', closeTime,
      pricing: {buyYesPriceUsd: 500_000, buyNoPriceUsd: 500_000, volume: 20_000}})],
  });
  const calls = [];
  const client = new JupiterMarketDataClient({now: () => now, minRequestIntervalMs: 0, fetchImpl: async url => {
    const path = new URL(String(url));
    calls.push(path.pathname);
    if (path.pathname.endsWith('/events')) {
      const category = path.searchParams.get('category');
      const events = category === 'crypto' ? [
        event('btc-soon', 'crypto', 'Bitcoin in five minutes?', 'BTC-SOON', closes(5)),
        event('btc', 'crypto', 'Bitcoin over threshold?', 'BTC-LIVE', closes(24 * 60)),
      ] : category === 'tech' ? [event('nvda', 'tech', 'NVIDIA earnings?', 'NVDA-LIVE', closes(48 * 60))]
        : [event('other', category, 'Other event?', `OTHER-${category}`, closes(48 * 60))];
      return jsonResponse({data: events, pagination: null});
    }
    if (path.pathname.includes('/orderbook/')) {
      return jsonResponse(path.pathname.endsWith('BTC-LIVE')
        ? {yes_dollars: [[0.6, 100]], no_dollars: [[0.4, 100]]}
        : {yes_dollars: [], no_dollars: []});
    }
    if (path.pathname.endsWith('/forecast')) return jsonResponse({forecast_history: []});
    throw new Error(`unexpected ${path.pathname}`);
  }});
  const result = await client.discoverMarkets({limit: 2, financialFocus: true});
  assert.equal(result.markets[0].marketId, 'BTC-LIVE');
  assert.equal(result.markets[0].liquidity.totalUsd, 100);
  assert.equal(result.markets.some(market => market.marketId === 'BTC-SOON'), false);
  assert.equal(result.markets.length, 2);
  assert.equal(calls.filter(path => path.endsWith('/forecast')).length, 2, 'history is fetched only for final selections');
});

test('the resolution watchlist scores a market after it rotates out of discovery', async () => {
  let now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const expiring = liveMarket({ marketId: 'MKT-ROTATE', question: 'Rotates out?', closeTime: Math.floor(now / 1000) - 60 });
  const other = liveMarket({ marketId: 'MKT-NEXT', question: 'Next market?' });
  const marketData = stubMarketData(expiring);
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => now,
  });
  await service.open();
  const { snapshot } = await service.runRound({ trigger: 'test' });
  const decisionId = snapshot.recentDecisions.find(item => item.marketId === 'MKT-ROTATE').id;
  assert.equal(snapshot.watchlist.some(entry => entry.marketId === 'MKT-ROTATE'), true);

  // Discovery now returns a different market, so resolution can only be found
  // by polling the persisted watchlist after the 10-minute poll cooldown.
  now += 11 * 60_000;
  marketData.discoverMarkets = async () => ({ markets: [other], source: { provider: 'jupiter-prediction', kind: 'live', fetchedAt: new Date(now).toISOString() }, fetchedAt: new Date(now).toISOString() });
  marketData.getMarket = async (marketId) => {
    assert.equal(marketId, 'MKT-ROTATE');
    return { market: liveMarket({ marketId, result: 'yes', resolved: true, status: 'closed', closeTime: Math.floor(now / 1000) - 60 }), source: expiring.source };
  };
  await service.refresh({ force: true });
  const resolved = service.snapshot();
  assert.equal(resolved.resolutions.length, 1);
  assert.equal(resolved.resolutions[0].marketId, 'MKT-ROTATE');
  const decision = resolved.recentDecisions.find(item => item.id === decisionId);
  assert.equal(decision.outcome.result, 'yes');
  assert.equal(resolved.watchlist.find(entry => entry.marketId === 'MKT-ROTATE').result, 'yes');
});

test('forecasts carry a deterministic pre-outcome hash that can be committed', async () => {
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => Date.UTC(2026, 11, 3, 12, 0, 0),
  });
  await service.open();
  const { snapshot } = await service.runRound({ trigger: 'test' });
  const decision = snapshot.recentDecisions[0];
  assert.match(decision.commitment.hash, /^[a-f0-9]{64}$/);
  assert.equal(decision.commitment.preOutcome, true);
  assert.equal(decision.commitment.payload.probabilityYes, decision.forecast.probabilityYes);
  // The canonical commitment binds the exact pre-outcome snapshot, not a
  // mutable price level, so a later refresh cannot be paired with this hash.
  assert.match(decision.commitment.payload.marketSnapshotId, /^[a-f0-9]{64}$/);
  assert.equal(decision.commitment.payload.forecastId, decision.id);

  const signature = '1111111111111111111111111111111111111111111111111111111111111111';
  const recorded = await service.recordCommitment({ decisionId: decision.id, signature, cluster: 'devnet', explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet` });
  assert.equal(recorded.commitment.onChain.signature, signature);
  const after = service.snapshot();
  assert.equal(after.commitmentSummary.hashed, 1);
  assert.equal(after.commitmentSummary.onChain, 1);
  await assert.rejects(() => service.recordCommitment({ decisionId: 'missing', signature }), error => error.code === 'UNKNOWN_DECISION');
  await assert.rejects(() => service.recordCommitment({ decisionId: decision.id, signature: 'not-a-signature' }), error => error.code === 'INVALID_SIGNATURE');
});

test('the public API view filters forecasts by agent and market', async () => {
  const marketData = stubMarketData();
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData,
    modelConfig: { configured: false, enabled: false, reason: 'No model in test', provider: null, model: null },
    clock: () => Date.UTC(2026, 11, 3, 12, 0, 0),
  });
  await service.open();
  await service.runRound({ trigger: 'test' });
  const all = service.publicDecisions({ limit: 10 });
  assert.equal(all.length >= 1, true);
  const baseline = service.publicAgent('market-implied');
  assert.equal(baseline.profile.baseline, true);
  assert.equal(service.publicAgent('missing'), null);
  const filtered = service.publicDecisions({ agentId: 'baseline-market', marketId: 'MKT-1' });
  assert.equal(filtered.every(item => item.agentId === 'baseline-market' && item.marketId === 'MKT-1'), true);
});

test('market inference guard renews at UTC midnight while preserving daily caps', () => {
  let now = Date.UTC(2026, 11, 8, 23, 59, 0);
  const budget = new DailyMarketInferenceBudget({requests: 2, tokens: 100, clock: () => now});
  budget.reserve('trader', {max_requests: 2}, 40);
  budget.reserve('trader', {max_requests: 2}, 40);
  assert.throws(() => budget.reserve('trader', {max_requests: 2}, 1), /exhausted/);
  assert.equal(budget.view().day, '2026-12-08');
  now = Date.UTC(2026, 11, 9, 0, 0, 0);
  assert.equal(budget.view().requests, 0);
  budget.reserve('trader', {max_requests: 2}, 40);
  assert.equal(budget.view().day, '2026-12-09');
  assert.equal(budget.view().requests, 1);
});

test('scheduled research skips overlapping ticks and reports empty model rounds', async () => {
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData: stubMarketData(),
    modelConfig: {configured: false, enabled: false, reason: 'No model in test', provider: null, model: null},
    clock: () => Date.UTC(2026, 11, 8, 12),
    autoRounds: true,
    logger: {warn() {}},
  });
  await service.open();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let refreshes = 0;
  let rounds = 0;
  service.refresh = async () => { refreshes++; };
  service.runRound = async () => { rounds++; await gate; return {round: {modelDecisions: 0}}; };
  const first = service.schedulerTick();
  await Promise.resolve();
  await service.schedulerTick();
  assert.equal(refreshes, 1);
  assert.equal(rounds, 1);
  release();
  await first;
  assert.equal(service.tickRunning, false);
  assert.equal(service.state.scheduler.rounds, 1);

  service.model.config.configured = true;
  await service.schedulerTick();
  assert.equal(service.state.scheduler.rounds, 1);
  assert.equal(service.state.scheduler.lastError.code, 'MARKET_MODEL_ROUND_EMPTY');
});

test('scheduler countdown begins at process start after a restart', async () => {
  let now = Date.UTC(2026, 11, 9, 4, 21, 44);
  const store = new MemoryStore();
  const service = new MarketResearchService({
    store, marketData: stubMarketData(), clock: () => now, autoMs: 1_800_000,
  });
  await service.open();
  service.state.scheduler.lastTickAt = '2026-12-09T03:51:26.747Z';
  service.start();
  assert.equal(service.snapshot().scheduler.nextTickAt, '2026-12-09T04:51:44.000Z');
  service.stop();
});
