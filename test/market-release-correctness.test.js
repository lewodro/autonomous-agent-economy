import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessForecast, createPortfolio, openPaperPosition,
  freshnessKind, effectiveSourceKind, quoteFreshEnough, executableLiquidity,
  LIVE_TTL_MS, STALE_TTL_MS, QUOTE_MAX_AGE_MS,
} from '../service/paper-trading.js';
import { MarketResearchService } from '../service/market-research.js';
import { profileById } from '../service/market-model.js';

const NOW = Date.parse('2026-12-06T10:00:00.000Z');
const fresh = new Date(NOW).toISOString();
const AGENT = { id: 'agent-4', minEdge: 0.04, minConfidence: 0.5, riskFraction: 0.03, maxPositionUsd: 50, maxExposureUsd: 220 };

function liquidMarket(overrides = {}) {
  return {
    marketId: 'MKT-1', eventId: 'EV-1', question: 'Q', status: 'open', result: null,
    closeTime: Math.floor(NOW / 1000) + 86400, impliedYes: 0.5, impliedNo: 0.5,
    prices: { buyYes: 0.5, sellYes: 0.49, buyNo: 0.5, sellNo: 0.49 },
    liquidity: { yesUsd: 5000, noUsd: 5000, totalUsd: 10000 },
    orderbook: { yes: { contracts: 5000, usd: 2500, levels: 1, bestBid: 0.49 }, no: { contracts: 5000, usd: 2500, levels: 1, bestBid: 0.5 }, totalUsd: 5000 },
    rules: ['r'], source: { kind: 'live', fetchedAt: fresh, liquidityFetchedAt: fresh },
    ...overrides,
  };
}
const forecast = { probabilityYes: 0.8, confidence: 0.9 };

// ---- 1. executable liquidity: missing / insufficient / zero ----------------
test('simulated fills are rejected when executable liquidity is missing', () => {
  const portfolio = createPortfolio();
  const noOrderbookNoLiq = liquidMarket({ orderbook: null, liquidity: null });
  const r = openPaperPosition({ portfolio, profile: AGENT, market: noOrderbookNoLiq, side: 'yes', forecast, decisionId: 'd', at: fresh });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_executable_liquidity');
  assert.equal(portfolio.positions.length, 0);
});

test('simulated fills are rejected when executable liquidity is zero', () => {
  const portfolio = createPortfolio();
  const zero = liquidMarket({
    orderbook: { yes: { contracts: 0, usd: 0, levels: 0, bestBid: null }, no: { contracts: 0, usd: 0, levels: 0, bestBid: null }, totalUsd: 0 },
    liquidity: { yesUsd: 0, noUsd: 0, totalUsd: 0 },
  });
  const r = openPaperPosition({ portfolio, profile: AGENT, market: zero, side: 'yes', forecast, decisionId: 'd', at: fresh });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_executable_liquidity');
  assert.equal(portfolio.positions.length, 0);
});

test('simulated fills are rejected when executable liquidity is insufficient', () => {
  const portfolio = createPortfolio();
  const thin = liquidMarket({
    orderbook: { yes: { contracts: 1, usd: 0.5, levels: 1, bestBid: 0.49 }, no: { contracts: 1, usd: 0.5, levels: 1, bestBid: 0.5 }, totalUsd: 1 },
    liquidity: { yesUsd: 0.5, noUsd: 0.5, totalUsd: 1 },
  });
  const r = openPaperPosition({ portfolio, profile: AGENT, market: thin, side: 'yes', forecast, decisionId: 'd', at: fresh });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'insufficient_liquidity');
  assert.equal(portfolio.positions.length, 0);
});

test('executableLiquidity confirms Jupiter bid-side semantics and requires positive size', () => {
  const ob = { yes: { contracts: 100, usd: 50 }, no: { contracts: 100, usd: 50 }, totalUsd: 100 };
  assert.equal(executableLiquidity({ orderbook: ob, liquidity: { totalUsd: 100 } }, 'yes', 10).ok, true);
  assert.equal(executableLiquidity({ orderbook: ob, liquidity: { totalUsd: 100 } }, 'no', 10).ok, true);
  assert.equal(executableLiquidity({ orderbook: ob }, 'yes', 1e9).ok, false, 'insufficient for huge notional');
  assert.equal(executableLiquidity({ orderbook: { yes: { contracts: 0, usd: 0 }, no: { contracts: 0, usd: 0 }, totalUsd: 0 } }, 'yes', 1).ok, false);
  assert.equal(executableLiquidity({}, 'yes', 1).ok, false, 'no orderbook + no liquidity');
});

// ---- 2. explicit quote expiration -----------------------------------------
test('an aged quote is not executable (explicit quote expiration)', () => {
  const portfolio = createPortfolio();
  const staleQuote = liquidMarket({ source: { kind: 'live', fetchedAt: new Date(NOW - 60_000).toISOString(), liquidityFetchedAt: new Date(NOW - 60_000).toISOString() } });
  const r = openPaperPosition({ portfolio, profile: AGENT, market: staleQuote, side: 'yes', forecast, decisionId: 'd', at: fresh });
  assert.equal(r.ok, false, `expected block, got ${JSON.stringify(r)}`);
  assert.ok(['quote_expired', 'market_data_not_live'].includes(r.reason), r.reason);
  assert.equal(portfolio.positions.length, 0);
});

test('quoteFreshEnough requires recent price + orderbook timestamps', () => {
  const m = liquidMarket();
  assert.equal(quoteFreshEnough(m, NOW), true);
  assert.equal(quoteFreshEnough({...m, source: {...m.source, liquidityFetchedAt: new Date(NOW - QUOTE_MAX_AGE_MS - 1).toISOString()}}, NOW), false);
  assert.equal(quoteFreshEnough({...m, source: {kind: 'live'}}, NOW), false, 'no timestamps -> not provably fresh');
});

// ---- 3 + 4. stale data cannot trade; freshness derived from timestamps ----
test('LIVE/STALE/UNAVAILABLE derived from actual timestamps', () => {
  assert.equal(freshnessKind({kind: 'live', fetchedAt: new Date(NOW).toISOString()}, NOW), 'live');
  assert.equal(freshnessKind({kind: 'live', fetchedAt: new Date(NOW - LIVE_TTL_MS - 1).toISOString()}, NOW), 'stale');
  assert.equal(freshnessKind({kind: 'live', fetchedAt: new Date(NOW - STALE_TTL_MS - 1).toISOString()}, NOW), 'unavailable');
  assert.equal(freshnessKind({kind: 'live', fetchedAt: new Date(NOW - 3_600_000).toISOString()}, NOW), 'unavailable', 'hour-old live is not live');
  assert.equal(freshnessKind({kind: 'live'}, NOW), 'unavailable', 'no timestamp cannot be live');
  assert.equal(freshnessKind({kind: 'live', fetchedAt: 'not-a-date'}, NOW), 'unavailable');
  assert.equal(freshnessKind({kind: 'unavailable', fetchedAt: new Date(NOW).toISOString()}, NOW), 'unavailable');
});

test('restored hour-old snapshot is not LIVE on the public API', () => {
  const restored = liquidMarket({ source: { kind: 'live', fetchedAt: new Date(NOW - 3_600_000).toISOString() } });
  assert.equal(effectiveSourceKind(restored, NOW), 'unavailable');
});

test('stale data cannot trigger simulated execution', () => {
  const stale = liquidMarket({ source: { kind: 'live', fetchedAt: new Date(NOW - 3_600_000).toISOString() } });
  const a = assessForecast({ profile: AGENT, market: stale, forecast, at: NOW });
  assert.equal(a.action, 'abstain');
  assert.equal(a.reason, 'market_data_not_live');
  const opened = openPaperPosition({ portfolio: createPortfolio(), profile: AGENT, market: stale, side: 'yes', forecast, decisionId: 'd', at: new Date(NOW).toISOString() });
  assert.equal(opened.ok, false);
  assert.ok(['market_data_not_live', 'quote_expired'].includes(opened.reason), opened.reason);
});

// ---- revalidate after inference; preserve original snapshot ----------------
class MemoryStore { constructor(){this.data=null;} async open(){} async load(){return this.data;} async save(d){this.data=d;} }

test('market + execution quote are revalidated after model inference; original snapshot preserved for evaluation', async () => {
  // snapshot handed to the model is fresh + liquid; by execution time the
  // re-fetched market has NO executable liquidity and a moved price.
  const original = liquidMarket({ marketId: 'MKT-RV', source: { kind: 'live', fetchedAt: fresh } });
  const revalidated = liquidMarket({
    marketId: 'MKT-RV',
    impliedYes: 0.5,
    prices: { buyYes: 0.97, sellYes: 0.96, buyNo: 0.03, sellNo: 0.03 },
    orderbook: { yes: { contracts: 0, usd: 0, levels: 0, bestBid: null }, no: { contracts: 0, usd: 0, levels: 0, bestBid: null }, totalUsd: 0 },
    liquidity: { yesUsd: 0, noUsd: 0, totalUsd: 0 },
    source: { kind: 'live', fetchedAt: fresh },
  });
  const marketData = {
    async discoverMarkets() { return { markets: [original], source: { kind: 'live', fetchedAt: fresh }, fetchedAt: fresh }; },
    async getMarket() { return { market: revalidated, source: revalidated.source }; },
    async getOrderbook() { return { orderbook: revalidated.orderbook, source: revalidated.source }; },
    async getForecast() { return { history: [], source: revalidated.source }; },
  };
  const svc = new MarketResearchService({ store: new MemoryStore(), marketData, modelConfig: { configured: true, enabled: true, reason: null, provider: 'stub', model: 'stub-1' } });
  await svc.open();
  // stub model: genuine blind forecast, slow (serial inference simulated by re-fetch difference)
  svc.model = { available: true, async forecast() { return { ok: true, forecast: { probabilityYes: 0.8, confidence: 0.9, rationale: 'A reference class with specific facts supports this estimate.', evidence: [], uncertainties: [] }, meta: { provider: 'stub', model: 'stub-1', latencyMs: 1, attempts: 1 } }; } };
  const { round, snapshot } = await svc.runRound({ trigger: 'rv', force: true });
  // execution blocked because revalidated market has no executable liquidity
  assert.equal(round.filled, 0, `no fills; ${JSON.stringify(round)}`);
  const modelDecisions = snapshot.recentDecisions.filter(d => !d.baseline);
  for (const d of modelDecisions) {
    assert.equal(d.execution.status, 'abstained');
    // original pre-inference market snapshot preserved for scientific evaluation
    assert.equal(d.marketId, 'MKT-RV');
    assert.equal(d.commitment.payload.marketId, 'MKT-RV');
    assert.equal(d.commitment.payload.marketSnapshotId.length, 64, 'commitment binds original snapshot');
  }
});

test('revalidation failure after inference blocks execution (cannot revalidate -> cannot trade)', async () => {
  const original = liquidMarket({ marketId: 'MKT-FAIL', source: { kind: 'live', fetchedAt: fresh } });
  const marketData = {
    async discoverMarkets() { return { markets: [original], source: { kind: 'live', fetchedAt: fresh }, fetchedAt: fresh }; },
    async getMarket() { throw new Error('upstream down'); },
    async getOrderbook() { throw new Error('upstream down'); },
    async getForecast() { return { history: [], source: original.source }; },
  };
  const svc = new MarketResearchService({ store: new MemoryStore(), marketData, modelConfig: { configured: true, enabled: true, reason: null, provider: 'stub', model: 'stub-1' } });
  await svc.open();
  svc.model = { available: true, async forecast() { return { ok: true, forecast: { probabilityYes: 0.9, confidence: 0.95, rationale: 'A reference class with specific facts supports this estimate.', evidence: [], uncertainties: [] }, meta: { provider: 'stub', model: 'stub-1', latencyMs: 1, attempts: 1 } }; } };
  const { round } = await svc.runRound({ trigger: 'rv', force: true });
  assert.equal(round.filled, 0);
});
