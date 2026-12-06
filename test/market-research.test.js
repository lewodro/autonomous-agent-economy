import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JupiterMarketDataClient,
  MarketDataError,
  microUsd,
  normalizeForecast,
  normalizeJupiterMarket,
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
  estimatedSlippageBps,
  openPaperPosition,
  portfolioSummary,
  pushEquityPoint,
  settlePosition,
  simulatedFeeUsd,
} from '../service/paper-trading.js';
import { MarketResearchService } from '../service/market-research.js';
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
