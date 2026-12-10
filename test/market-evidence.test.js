import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINANCIAL_ASSETS,
  MarketEvidenceCollector,
  buildMarketEvidence,
  buildMicrostructure,
  computeTemporal,
  detectFinancialAsset,
  detectPathDependence,
  extractStrikes,
  normalCdf,
  netEdgeAfterCosts,
  realizedVolatility,
  resolutionTimezone,
} from '../service/market-evidence.js';

const BTC = FINANCIAL_ASSETS.find(asset => asset.symbol === 'BTC');

function kline(t, o, h, l, c, v = 100) {
  return [t, String(o), String(h), String(l), String(c), String(v), t + 3_599_999, '0', 0, '0', '0', '0'];
}

function fixtures({now = Date.UTC(2026, 11, 8, 12)} = {}) {
  const hourly = [];
  for (let i = 199; i >= 0; i--) {
    const t = now - i * 3_600_000;
    const close = 50_000 + (199 - i) * 4;
    hourly.push(kline(t, close - 30, close + 120, close - 120, close, 10));
  }
  const daily = [];
  for (let i = 59; i >= 0; i--) {
    const t = now - i * 86_400_000;
    const close = 44_000 + (59 - i) * 100;
    // A past low below 40k proves a path-dependent threshold was touched.
    daily.push(kline(t, close - 100, close + 400, i === 40 ? 39_000 : close - 800, close, 1_000));
  }
  return {hourly, daily, ticker: {
    lastPrice: '50000', openPrice: '49400', highPrice: '51000', lowPrice: '48000',
    volume: '25000', quoteVolume: '1250000000', priceChangePercent: '1.2',
  }};
}

function fakeFetch({now = Date.UTC(2026, 11, 8, 12), failBinance = false, failCoinbase = true, failJupiter = false} = {}) {
  const data = fixtures({now});
  return async url => {
    const requestUrl = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    const parsedUrl = new URL(requestUrl);
    if (parsedUrl.origin === 'https://api.binance.com') {
      if (failBinance) throw new Error('binance down');
      if (parsedUrl.pathname === '/api/v3/ticker/24hr') return {ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(data.ticker)).buffer};
      if (parsedUrl.searchParams.get('interval') === '1h') return {ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(data.hourly)).buffer};
      if (parsedUrl.searchParams.get('interval') === '1d') return {ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(data.daily)).buffer};
    }
    if (parsedUrl.origin === 'https://api.exchange.coinbase.com') {
      if (failCoinbase) throw new Error('coinbase down');
      const encode = value => ({ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(value)).buffer});
      if (parsedUrl.pathname.endsWith('/ticker')) return encode({price: '50000', time: new Date(now).toISOString()});
      if (parsedUrl.pathname.endsWith('/stats')) return encode({open: '49400', high: '51000', low: '48000', volume: '25000'});
      const candles = parsedUrl.searchParams.get('granularity') === '3600' ? data.hourly : data.daily;
      return encode(candles.map(row => [row[0] / 1000, Number(row[3]), Number(row[2]), Number(row[1]), Number(row[4]), Number(row[5])]).reverse());
    }
    if (parsedUrl.origin === 'https://api.jup.ag' && parsedUrl.pathname === '/price/v3') {
      if (failJupiter) throw new Error('jupiter down');
      return {ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify({
        [BTC.jupiterMint]: {usdPrice: 50_000, priceChange24h: 1.2, liquidity: 1_000_000, blockId: 1},
      })).buffer};
    }
    throw new Error(`unexpected url ${url}`);
  };
}

function btcMarket(overrides = {}) {
  return {
    marketId: 'POLY-BTC-1',
    question: 'What price will Bitcoin hit in 2026? — ↓ 40,000',
    eventTitle: 'What price will Bitcoin hit in 2026?',
    rules: ['This market resolves using Binance BTC/USDT prices.'],
    status: 'open',
    result: null,
    openTime: Date.UTC(2026, 0, 1) / 1000,
    closeTime: Date.UTC(2026, 11, 31, 23) / 1000,
    impliedYes: 0.4,
    prices: {buyYes: 0.4, sellYes: 0.39, buyNo: 0.6, sellNo: 0.59},
    liquidity: {yesUsd: 20_000, noUsd: 20_000, totalUsd: 40_000},
    orderbook: {yes: {usd: 20_000, contracts: 50_000, levels: 12}, no: {usd: 20_000, contracts: 50_000, levels: 12}, totalUsd: 40_000},
    volumeUsd: 1_000_000,
    source: {kind: 'live', provider: 'jupiter-prediction', fetchedAt: new Date(Date.UTC(2026, 11, 8, 12)).toISOString(), endpoint: 'test'},
    ...overrides,
  };
}

test('detects BTC/ETH/SOL and extracts dollar strikes without matching dates or durations', () => {
  assert.equal(detectFinancialAsset('What price will Bitcoin hit in 2026?')?.symbol, 'BTC');
  assert.equal(detectFinancialAsset('Ethereum above $4,000?')?.symbol, 'ETH');
  assert.equal(detectFinancialAsset('SOL price on December 9?')?.symbol, 'SOL');
  assert.equal(detectFinancialAsset('Will the home team win?'), null);
  assert.equal(detectFinancialAsset('A solid outcome'), null, 'substring "sol" does not match');

  const below = extractStrikes('What price will Bitcoin hit in 2026? — ↓ 40,000');
  assert.equal(below.kind, 'single');
  assert.deepEqual(below.strikes.map(strike => strike.value), [40_000]);
  assert.equal(below.strikes[0].direction, 'below');

  const upper = extractStrikes('Will BTC be above $120k on December 31, 2026?');
  assert.equal(upper.strikes[0].value, 120_000);
  assert.equal(upper.strikes[0].direction, 'above');

  const range = extractStrikes('Ethereum between $3,000 and $3,500 by month end');
  assert.equal(range.kind, 'range');
  assert.equal(range.low, 3_000);
  assert.equal(range.high, 3_500);

  const duration = extractStrikes('Will SOL reach $150 within 24 hours in 2026?');
  assert.deepEqual(duration.strikes.map(strike => strike.value), [150], '24 and 2026 are not strikes');

  const smallStrike = extractStrikes('What price will Solana hit in 2026? — ↓ 40');
  assert.deepEqual(smallStrike.strikes.map(strike => strike.value), [40]);
  assert.equal(smallStrike.strikes[0].direction, 'below');
  assert.deepEqual(extractStrikes('Binance 1-minute candle').strikes, []);
});

test('market title strike takes precedence over numeric resolution rules', () => {
  const evidence = buildMarketEvidence({
    market: {
      question: 'What price will Solana hit in 2026? — ↓ 40',
      rules: ['Resolves using Binance 1-minute candles and a $1,000,000 volume threshold.'],
      closeTime: Date.UTC(2027, 0, 1, 5) / 1000,
    },
    asset: FINANCIAL_ASSETS.find(asset => asset.symbol === 'SOL'),
    data: {spot: 61, fetchedAt: new Date(Date.UTC(2026, 11, 9, 12)).toISOString()},
    now: () => Date.UTC(2026, 11, 9, 12),
  });
  assert.equal(evidence.strike.primary.value, 40);
  assert.equal(evidence.strike.primary.direction, 'below');
});

test('temporal reasoning reports exact hours and year-end expiry instead of assuming a full year', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const temporal = computeTemporal({closeTime: Date.UTC(2027, 0, 1, 5) / 1000, openTime: Date.UTC(2026, 0, 1) / 1000}, {now, text: 'What price will Bitcoin hit in 2026?'});
  assert.equal(temporal.currentUtc, '2026-12-08T12:00:00.000Z');
  assert.equal(temporal.expiryYear, 2027);
  assert.equal(temporal.expired, false);
  assert.ok(temporal.hoursRemaining > 500 && temporal.hoursRemaining < 600, `hours ${temporal.hoursRemaining}`);
  assert.ok(temporal.daysRemaining < 25);
  assert.match(temporal.calendarNote, /do not assume a full year/i);
  assert.equal(temporal.resolutionTimezone, 'UTC');

  const expired = computeTemporal({closeTime: Date.UTC(2026, 11, 1) / 1000}, {now, text: 'Bitcoin price on December 1?'});
  assert.equal(expired.expired, true);
  assert.ok(expired.hoursRemaining < 0);

  assert.equal(resolutionTimezone('resolves at 4pm ET'), 'America/New_York');
});

test('distinguishes terminal-price from path-dependent markets, including touch-by-date', () => {
  assert.equal(detectPathDependence('What price will Bitcoin hit in 2026? — ↓ 40,000').pathDependent, true);
  assert.equal(detectPathDependence('Will BTC touch $120k by December 31, 2026?').pathDependent, true);
  assert.equal(detectPathDependence('Bitcoin price on December 9? — <50,000').pathDependent, false);
  assert.equal(detectPathDependence('Will BTC be above $120k on December 31?').pathDependent, false);
});

test('normal CDF, realized volatility and deterministic quant models are computed in code', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
  assert.ok(normalCdf(1.96) > 0.974 && normalCdf(1.96) < 0.976);
  const vol = realizedVolatility([100, 101, 99, 102, 100, 103], 365);
  assert.ok(vol > 0);
  assert.equal(realizedVolatility([100], 365), null);
});

test('collects genuine BTC evidence: spot, returns, OHLCV, volatility, strike distance, time and microstructure', async () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const evidence = await new MarketEvidenceCollector({fetchImpl: fakeFetch({now}), now: () => now}).collect({market: btcMarket()});
  assert.equal(evidence.required, true);
  assert.equal(evidence.available, true);
  assert.equal(evidence.complete, true);
  assert.equal(evidence.spot.priceUsd, 50_000);
  assert.equal(evidence.spot.provider, 'binance-spot');
  assert.equal(evidence.source.candleProvider, 'binance-klines');
  assert.ok(Number.isFinite(evidence.changes.h1));
  assert.ok(Number.isFinite(evidence.changes.h24));
  assert.ok(Number.isFinite(evidence.changes.d7));
  assert.ok(Number.isFinite(evidence.changes.d30));
  assert.ok(evidence.volatility.d30Annualized > 0);
  assert.equal(evidence.volume.quote24hUsd, 1_250_000_000);
  assert.equal(evidence.highsLows.h24.high, 51_000);
  assert.equal(evidence.strike.primary.value, 40_000);
  assert.equal(evidence.strike.primary.distanceUsd, -10_000);
  assert.equal(evidence.strike.primary.distancePct, -20);
  assert.equal(evidence.pathDependent.isPathDependent, true);
  assert.equal(evidence.pathDependent.alreadyTriggered, true);
  assert.ok(evidence.quant.strikeModels[0].probabilityYes > 0);
  assert.equal(evidence.temporal.expiryYear, 2026);
  assert.ok(evidence.temporal.hoursRemaining > 0);
  assert.equal(evidence.candles.daily.length, 60);
  assert.equal(evidence.candles.hourly.length, 200);
  assert.equal(evidence.microstructure.yes.bid, 0.39);
  assert.equal(evidence.microstructure.yes.ask, 0.4);
  assert.ok(evidence.microstructure.yes.spread.bps > 0);
  assert.ok(evidence.microstructure.yes.slippageBps > 0);
  assert.ok(evidence.microstructure.yes.feeUsd > 0);
  assert.match(evidence.evidenceId, /^[a-f0-9]{64}$/);
});

test('a round fetches each asset once and shares the snapshot across markets', async () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const base = fakeFetch({now});
  let calls = 0;
  const collector = new MarketEvidenceCollector({fetchImpl: async url => { calls += 1; return base(url); }, now: () => now});
  const first = btcMarket();
  const second = btcMarket({marketId: 'POLY-BTC-2', question: 'Will BTC be above $60,000 on December 31, 2026?'});
  const evidence = await collector.collectForMarkets([first, second]);
  assert.equal(calls, 3, 'one ticker plus two kline requests for one asset');
  assert.equal(evidence.size, 2);
  assert.equal(evidence.get('POLY-BTC-1').strike.primary.value, 40_000);
  assert.equal(evidence.get('POLY-BTC-2').strike.primary.value, 60_000);
  assert.equal(evidence.get('POLY-BTC-1').spot.priceUsd, evidence.get('POLY-BTC-2').spot.priceUsd);

  await collector.collectForMarkets([first, second]);
  assert.equal(calls, 3, 'the same round reuses the cached asset snapshot');
});

test('falls back to Jupiter price honestly and marks the snapshot incomplete', async () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const evidence = await new MarketEvidenceCollector({fetchImpl: fakeFetch({now, failBinance: true}), now: () => now}).collect({market: btcMarket()});
  assert.equal(evidence.available, true);
  assert.equal(evidence.complete, false);
  assert.equal(evidence.spot.provider, 'jupiter-price-api');
  assert.equal(evidence.spot.priceUsd, 50_000);
  assert.equal(evidence.volatility.d30Annualized, null);
  assert.equal(evidence.candles.daily.length, 0);
  assert.equal(evidence.reason, 'historical_feeds_unavailable_jupiter_fallback');
  assert.equal(evidence.source.degraded, true);
});

test('Coinbase fallback supplies real candles without claiming Binance resolution evidence', async () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const evidence = await new MarketEvidenceCollector({fetchImpl: fakeFetch({now, failBinance: true, failCoinbase: false}), now: () => now}).collect({market: btcMarket()});
  assert.equal(evidence.complete, true);
  assert.equal(evidence.spot.provider, 'coinbase-exchange-spot');
  assert.equal(evidence.source.candleProvider, 'coinbase-exchange-candles');
  assert.equal(evidence.candles.daily.length, 60);
  assert.ok(evidence.volatility.d30Annualized > 0);
  assert.equal(evidence.strike.primary.value, 40_000);
  assert.equal(evidence.pathDependent.alreadyTriggered, false);
  assert.match(evidence.pathDependent.candleCoverage.note, /different venue/);
  assert.equal(evidence.source.degraded, true);
});

test('missing or stale required evidence is explicit, never guessed', async () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const missing = await new MarketEvidenceCollector({fetchImpl: fakeFetch({now, failBinance: true, failJupiter: true}), now: () => now}).collect({market: btcMarket()});
  assert.equal(missing.available, false);
  assert.equal(missing.complete, false);
  assert.match(missing.reason, /financial_data_unavailable/);

  const stale = buildMarketEvidence({
    market: btcMarket(),
    asset: BTC,
    now: () => now,
    data: {provider: 'binance-spot', fetchedAt: new Date(now - 10 * 60_000).toISOString(), spot: 50_000, candles: {hourly: [], daily: []}, changes: {}, volume: {}, highsLows: {}, volatility: {}},
  });
  assert.equal(stale.available, false);
  assert.equal(stale.reason, 'spot_price_stale');
  assert.equal(stale.freshness.stale, true);
});

test('executable-cost edge can disappear after spread, fees and slippage', () => {
  const micro = buildMicrostructure(btcMarket(), {notionalUsd: 50, now: Date.UTC(2026, 11, 8, 12)});
  const positive = netEdgeAfterCosts({probabilityYes: 0.7, side: 'yes', microstructure: micro});
  assert.ok(positive.grossEdge > positive.netEdge);
  assert.ok(positive.netEdge > 0);

  const marginal = netEdgeAfterCosts({probabilityYes: 0.405, side: 'yes', microstructure: micro});
  assert.equal(marginal.costsConsumeEdge, true);
  assert.ok(marginal.netEdge < 0);
});

test('a direct build without an asset is not marked as requiring financial evidence', () => {
  const evidence = buildMarketEvidence({market: {marketId: 'X', question: 'Will the home team win?'}, asset: null});
  assert.equal(evidence.required, false);
  assert.equal(evidence.available, false);
  assert.equal(evidence.reason, 'not_a_financial_asset_market');
});
