import test from 'node:test';
import assert from 'node:assert/strict';
import { MarketResearchService } from '../service/market-research.js';

class MemoryStore {
  constructor() { this.state = null; this.saves = 0; }
  async open() {}
  async load() { return this.state ? structuredClone(this.state) : null; }
  async save(state) { this.state = structuredClone(state); this.saves += 1; }
}

const NOW = () => Date.UTC(2026, 11, 8, 12);
const CLOSE = Date.UTC(2026, 11, 31, 23) / 1000;

function market(overrides = {}) {
  return {
    marketId: 'POLY-BTC-EVIDENCE',
    eventId: 'EV-BTC',
    question: 'Will Bitcoin be above $60,000 on December 31, 2026?',
    eventTitle: 'Bitcoin year-end price',
    rules: ['Resolves YES if the Binance BTC/USDT close on 2026-12-31 is above 60,000 USD.'],
    status: 'open',
    result: null,
    closeTime: CLOSE,
    expiry: new Date(CLOSE * 1000).toISOString(),
    impliedYes: 0.62,
    impliedNo: 0.38,
    prices: {buyYes: 0.62, sellYes: 0.61, buyNo: 0.39, sellNo: 0.38},
    liquidity: {yesUsd: 50_000, noUsd: 50_000, totalUsd: 100_000},
    orderbook: {
      yes: {usd: 50_000, contracts: 80_000, levels: 20, bestBid: 0.38},
      no: {usd: 50_000, contracts: 80_000, levels: 20, bestBid: 0.61},
      totalUsd: 100_000,
    },
    volumeUsd: 2_000_000,
    source: {kind: 'live', provider: 'jupiter-prediction', fetchedAt: new Date(NOW()).toISOString(), liquidityFetchedAt: new Date(NOW()).toISOString(), endpoint: 'test'},
    history: [],
    ...overrides,
  };
}

function marketData(m) {
  return {
    async discoverMarkets() {
      return {markets: [m], source: {provider: 'jupiter-prediction', kind: 'live', fetchedAt: new Date(NOW()).toISOString()}, fetchedAt: new Date(NOW()).toISOString()};
    },
    async getMarket() { return {market: m, source: m.source}; },
    async getOrderbook() { return {orderbook: m.orderbook, source: {fetchedAt: new Date(NOW()).toISOString()}}; },
    async getForecast() { return {history: [], source: m.source}; },
  };
}

function evidenceFixture() {
  return {
    evidenceId: 'a'.repeat(64),
    asset: {symbol: 'BTC', name: 'Bitcoin', binanceSymbol: 'BTCUSDT'},
    required: true,
    available: true,
    complete: true,
    fetchedAt: new Date(NOW()).toISOString(),
    reason: null,
    spot: {priceUsd: 94_000, provider: 'binance-spot', fetchedAt: new Date(NOW()).toISOString(), stale: false, ageMs: 0},
    changes: {h1: 0.2, h24: 1.1, d7: -3.2, d30: 8.4},
    volume: {base24h: 2_000, quote24hUsd: 188_000_000},
    volatility: {h24Annualized: 0.4, d7Annualized: 0.5, d30Annualized: 0.6, method: 'test'},
    highsLows: {h24: {high: 95_000, low: 92_000}, d7: {high: 99_000, low: 90_000}, d30: {high: 104_000, low: 88_000}},
    candles: {hourly: [], daily: []},
    candleCounts: {hourly: 12, daily: 30},
    strike: {parsed: 'single', primary: {value: 60_000, direction: 'above', distanceUsd: -34_000, distancePct: -36.1702, relative: 'below_spot'}, thresholds: [], note: 'test'},
    quant: {available: true, strikeModels: [{strike: 60_000, probabilityYes: 0.92, model: 'lognormal-terminal-zero-drift'}]},
    temporal: {currentUtc: new Date(NOW()).toISOString(), expiresAt: new Date(CLOSE * 1000).toISOString(), hoursRemaining: 548, daysRemaining: 22.8, expired: false, expiryYear: 2026, resolutionTimezone: 'UTC', calendarNote: 'test'},
    pathDependent: {isPathDependent: false, alreadyTriggered: false},
    microstructure: {
      impliedYes: 0.62, impliedNo: 0.38,
      yes: {bid: 0.61, ask: 0.62, executablePrice: 0.628, spread: {bps: 161}, slippageBps: 130, feeUsd: 2.1, effectiveProbabilityCost: 0.66, depthUsd: 50_000, executable: true},
      no: {bid: 0.38, ask: 0.39, executablePrice: 0.395, spread: {bps: 256}, slippageBps: 150, feeUsd: 2.3, effectiveProbabilityCost: 0.415, depthUsd: 50_000, executable: true},
      volumeUsd: 2_000_000,
      liquidityUsd: 100_000,
      proposedNotionalUsd: 50,
      provenance: {provider: 'jupiter-prediction', fetchedAt: new Date(NOW()).toISOString()},
    },
    source: {provider: 'binance-spot', endpoint: 'https://api.binance.com', fetchedAt: new Date(NOW()).toISOString(), kind: 'live', candleProvider: 'binance-klines'},
    freshness: {ageMs: 0, stale: false, maxAgeMs: 300_000, candleCounts: {hourly: 12, daily: 30}},
  };
}

function evidenceCollector(evidence) {
  return {
    detect(m) { return /bitcoin|btc/i.test(m?.question || '') ? {symbol: 'BTC'} : null; },
    async collectForMarkets(markets) {
      return new Map(markets.map(m => [m.marketId, {...evidence, evidenceId: evidence.evidenceId || 'b'.repeat(64)}]));
    },
  };
}

function newsCollector() {
  return {
    async collect() {
      return {
        kind: 'live', provider: 'public-rss', fetchedAt: new Date(NOW()).toISOString(), assets: ['BTC'],
        items: [{title: 'Bitcoin ETF inflows rise', url: 'https://example.com/btc', publishedAt: new Date(NOW()).toISOString(), summary: 'Reported inflows.', source: 'Example', label: 'confirmed', untrusted: true}],
        errors: [],
      };
    },
  };
}

test('a research round records the exact financial evidence, strike distance, time and news used', async () => {
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData: marketData(market()),
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(evidenceFixture()),
    newsCollector: newsCollector(),
    clock: NOW,
  });
  await service.open();
  const { snapshot } = await service.runRound({trigger: 'test'});
  const baseline = snapshot.recentDecisions.find(decision => decision.baseline);
  assert.ok(baseline, 'baseline decision is recorded');
  assert.equal(baseline.evidenceId, 'a'.repeat(64));
  assert.equal(baseline.evidence.spot.priceUsd, 94_000);
  assert.equal(baseline.evidence.spot.provider, 'binance-spot');
  assert.equal(baseline.evidence.changes.d30, 8.4);
  assert.equal(baseline.evidence.strike.primary.value, 60_000);
  assert.equal(baseline.evidence.strike.primary.distanceUsd, -34_000);
  assert.equal(baseline.evidence.temporal.hoursRemaining, 548);
  assert.equal(baseline.evidence.microstructure.yes.ask, 0.62);
  assert.equal(baseline.evidence.news.items[0].title, 'Bitcoin ETF inflows rise');
  assert.equal(baseline.evidence.news.items[0].untrusted, true);
  assert.equal(baseline.evidence.quant.strikeModels[0].probabilityYes, 0.92);
});

test('an apparent edge that does not survive executable ask, spread and fees abstains', async () => {
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData: marketData(market()),
    modelConfig: {configured: true, enabled: true, reason: null, provider: 'stub-model', model: 'stub-1'},
    evidenceCollector: evidenceCollector(evidenceFixture()),
    newsCollector: newsCollector(),
    clock: NOW,
  });
  await service.open();
  // 0.68 beats the 0.62 quote before costs, but the executable cost after
  // spread, slippage and fees leaves less than every agent's minimum net edge.
  service.model = {
    available: true,
    async forecast(profile) {
      return {
        ok: true,
        forecast: {
          probabilityYes: 0.68,
          confidence: 0.9,
          rationale: `${profile.name} expects the strike to finish in the money.`,
          evidence: ['spot above strike', 'deterministic model'],
          bullishFactors: ['spot is above the strike'],
          bearishFactors: ['volatility is high'],
          uncertainties: ['execution costs'],
          invalidationConditions: ['spot falls below the strike'],
        },
        meta: {provider: 'stub-model', model: 'stub-1', latencyMs: 5, usage: null, attempts: 1},
      };
    },
  };
  const { snapshot } = await service.runRound({trigger: 'net-edge'});
  const models = snapshot.recentDecisions.filter(decision => !decision.baseline);
  assert.equal(models.length, 3);
  for (const decision of models) {
    assert.ok(decision.assessment.rawEdge >= 0.06, `raw edge ${decision.assessment.rawEdge}`);
    assert.ok(decision.assessment.netEdge < 0.04, `net edge ${decision.assessment.netEdge}`);
    assert.equal(decision.assessment.action, 'abstain');
    assert.equal(decision.assessment.reason, 'edge_below_execution_costs');
    assert.equal(decision.execution.status, 'abstained');
  }
  assert.ok(models[0].evidence.microstructure.yes.ask > 0);
  assert.equal(models[0].forecast.bullishFactors.length, 1);
  assert.equal(models[0].forecast.invalidationConditions.length, 1);
});

test('model forecast input keeps underlying evidence but withholds prediction quotes and prior trades', async () => {
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: marketData(market()),
    modelConfig: {configured: true, enabled: true, provider: 'stub-model', model: 'stub-1'},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: NOW,
  });
  await service.open();
  const observed = [];
  service.model = {
    available: true,
    async forecast(_profile, observation) {
      observed.push(observation);
      return {ok: false, code: 'TEST_ONLY', error: 'Captured without a model call'};
    },
  };
  await service.runRound({trigger: 'blind-input'});
  assert.equal(observed.length, 3);
  for (const input of observed) {
    assert.equal(input.financialEvidence.spot.priceUsd, 94_000);
    assert.equal(input.financialEvidence.temporal, undefined);
    assert.equal(input.temporal.hoursRemaining, 548);
    assert.equal(input.financialEvidence.strike.primary.value, 60_000);
    assert.equal(input.financialEvidence.news.items[0].publishedAt, new Date(NOW()).toISOString());
    assert.equal(input.market.impliedYes, undefined);
    assert.equal(input.market.liquidity, undefined);
    assert.equal(input.market.recentMarketMove, undefined);
    assert.equal(input.microstructure, undefined);
    assert.equal(input.portfolio, undefined);
    assert.equal(input.previousDecision, undefined);
    assert.doesNotMatch(JSON.stringify(input), /"(?:impliedYes|orderbook|buyYes|sellYes|executablePrice)"/);
  }
});

test('quote monitoring refreshes prices and equity without model calls or per-tick database writes', async () => {
  let now = NOW();
  const store = new MemoryStore();
  const original = market();
  const data = marketData(original);
  const service = new MarketResearchService({
    store, marketData: data,
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    clock: () => now, quoteMonitorMs: 10_000,
  });
  await service.open();
  await service.refresh();
  const beforeDecisions = service.state.decisions.length;
  const firstSaves = store.saves;
  now += 5_000;
  data.getMarket = async () => ({market: market({prices: {buyYes: 0.6, sellYes: 0.59, buyNo: 0.41, sellNo: 0.4}, impliedYes: 0.6}), source: {kind: 'live', fetchedAt: new Date(now).toISOString()}});
  data.getOrderbook = async () => ({orderbook: original.orderbook, source: {kind: 'live', fetchedAt: new Date(now).toISOString()}});
  assert.equal((await service.monitorQuotes()).updated, 1);
  assert.equal(service.snapshot().markets[0].prices.buyYes, 0.6);
  assert.equal(service.snapshot().markets[0].source.kind, 'live');
  assert.equal(service.state.decisions.length, beforeDecisions);
  assert.equal(store.saves, firstSaves + 1);
  now += 5_000;
  await service.monitorQuotes();
  assert.equal(store.saves, firstSaves + 1, 'at most one durable quote write per minute');
  now += 20_000;
  data.getOrderbook = async () => ({orderbook: original.orderbook, source: {kind: 'stale', fetchedAt: new Date(now - 20_000).toISOString()}});
  assert.equal((await service.monitorQuotes()).updated, 0);
  assert.equal(service.snapshot().markets[0].source.kind, 'stale');
});

test('missing or stale financial evidence records an explicit abstention, not a guessed probability', async () => {
  const stale = {
    evidenceId: 'c'.repeat(64), required: true, available: false, complete: false,
    reason: 'spot_price_stale', asset: {symbol: 'BTC', name: 'Bitcoin'},
    spot: {priceUsd: 94_000, provider: 'binance-spot', fetchedAt: new Date(NOW() - 900_000).toISOString(), stale: true},
    temporal: {currentUtc: new Date(NOW()).toISOString(), hoursRemaining: 548, expired: false},
    source: {provider: 'binance-spot', kind: 'stale'},
  };
  const service = new MarketResearchService({
    store: new MemoryStore(),
    marketData: marketData(market()),
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(stale),
    newsCollector: newsCollector(),
    clock: NOW,
  });
  await service.open();
  const { snapshot } = await service.runRound({trigger: 'test'});
  assert.equal(snapshot.recentDecisions.length, 4, 'all three agents plus the control record the abstention');
  for (const decision of snapshot.recentDecisions) {
    assert.equal(decision.evidenceGate, true);
    assert.equal(decision.forecast.probabilityYes, null);
    assert.equal(decision.forecast.confidence, 0);
    assert.equal(decision.execution.status, 'abstained');
    assert.equal(decision.execution.reason, 'spot_price_stale');
    assert.match(decision.forecast.rationale, /abstained/i);
  }
  assert.equal(snapshot.agents.find(agent => agent.id === 'agent-4').status.kind, 'evidence_unavailable');
});

test('continuous quote monitoring is not blocked by a long paid research round', async () => {
  let now = NOW();
  const data = marketData(market());
  data.getOrderbook = async () => ({orderbook: market().orderbook, source: {kind: 'live', fetchedAt: new Date(now).toISOString()}});
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: data,
    modelConfig: {configured: true, enabled: true, provider: 'stub-model', model: 'stub-1'},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: () => now,
    discoveryMs: 15_000,
  });
  await service.open();
  await service.refresh();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  service.model = {
    available: true,
    async forecast(profile) {
      await gate;
      return {ok: false, code: 'TEST_RELEASE', error: 'released without a model call'};
    },
  };
  const round = service.runRound({trigger: 'slow-research'});
  await new Promise(resolve => setTimeout(resolve, 10));
  now += 5_000;
  const monitored = await service.monitorQuotes();
  assert.equal(monitored.updated, 1, 'the monitor refreshed a quote while research held the round queue');
  release();
  await round;
});

test('a fresh timestamp is live even if an earlier discovery marked the source label stale', async () => {
  const data = marketData(market({source: {...market().source, kind: 'stale', note: 'earlier discovery failed'}}));
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: data,
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: NOW,
  });
  await service.open();
  const {snapshot} = await service.runRound({trigger: 'fresh-timestamp'});
  assert.equal(snapshot.recentDecisions.length, 1, 'the deterministic control is still recorded');
  assert.equal(snapshot.recentDecisions[0].baseline, true);
  assert.equal(Boolean(snapshot.recentDecisions[0].evidenceId), true);
});

test('a discovery failure falls back to live monitored markets instead of discarding the round', async () => {
  let now = NOW();
  const data = marketData(market());
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: data,
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: () => now,
    discoveryMs: 15_000,
  });
  await service.open();
  await service.refresh();
  service.model = {
    available: true,
    async forecast(profile) {
      return {ok: true, forecast: {
        probabilityYes: 0.5, confidence: 0.6, rationale: `${profile.name} test forecast`,
        evidence: [], bullishFactors: [], bearishFactors: [], uncertainties: [], invalidationConditions: [],
      }, meta: {provider: 'stub', model: 'stub', latencyMs: 1, usage: null, attempts: 1}};
    },
  };
  now += 16_000;
  data.discoverMarkets = async () => { throw Object.assign(new Error('listing unavailable'), {code: 'MARKET_DATA_UNAVAILABLE'}); };
  // The independent monitor keeps the executable quote fresh while discovery fails.
  data.getMarket = async () => ({market: market(), source: {...market().source, fetchedAt: new Date(now).toISOString()}});
  data.getOrderbook = async () => ({orderbook: market().orderbook, source: {kind: 'live', fetchedAt: new Date(now).toISOString()}});
  assert.equal((await service.monitorQuotes()).updated, 1);
  const {snapshot} = await service.runRound({trigger: 'degraded-discovery'});
  assert.equal(snapshot.recentDecisions.length, 4);
  assert.match(snapshot.rounds[0].degraded, /market data is unavailable/);
});

test('a competing writer stops background market research instead of crashing the process', async () => {
  const warnings = [];
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: marketData(market()),
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: NOW,
    quoteMonitorMs: 1_000, autoMs: 1_000, logger: {warn: line => warnings.push(line)},
  });
  await service.open();
  service.start();
  assert.ok(service.quoteTimer && service.timer, 'both background loops are running');
  service._runBackground('quote_monitor', async () => {
    throw Object.assign(new Error('competing revision'), {code: 'STALE_WORLD_STATE'});
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(service.quoteTimer, null, 'the monitor stops writing when another instance owns the row');
  assert.equal(service.timer, null);
  assert.equal(service.state.scheduler.lastError.code, 'STALE_WORLD_STATE');
  assert.match(warnings.join('\n'), /market_research_background_failed/);
});

test('an ordinary background failure is logged and keeps the loops running', async () => {
  const warnings = [];
  const service = new MarketResearchService({
    store: new MemoryStore(), marketData: marketData(market()),
    modelConfig: {configured: false, enabled: false, reason: 'test', provider: null, model: null},
    evidenceCollector: evidenceCollector(evidenceFixture()), newsCollector: newsCollector(), clock: NOW,
    quoteMonitorMs: 1_000, autoMs: 1_000, logger: {warn: line => warnings.push(line)},
  });
  await service.open();
  service.start();
  service._runBackground('scheduler', async () => { throw Object.assign(new Error('network hiccup'), {code: 'ETIMEDOUT'}); });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(service.quoteTimer && service.timer, 'a transient failure does not disable the loops');
  assert.match(warnings.join('\n'), /ETIMEDOUT/);
  service.stop();
});
