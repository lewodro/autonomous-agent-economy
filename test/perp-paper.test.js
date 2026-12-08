import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePaperPerp, fetchJupiterPerpReferencePrices, openPaperPerp, JUPITER_PERP_MARKETS, PERP_PAPER_LIMITS } from '../service/perp-paper.js';

test('paper perpetuals are a distinct leveraged long/short type, never a prediction-market position', () => {
  const opened = openPaperPerp({symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 2, referencePriceUsd: 50, id: 't1', at: '2026-12-08T00:00:00.000Z'});
  assert.equal(opened.kind, 'perpetual');
  assert.equal(opened.product, 'Jupiter/Solana perpetuals');
  assert.equal(opened.paperOnly, true);
  assert.equal(opened.realMoney, false);
  assert.equal(opened.notionalUsd, 200);
  assert.equal(opened.entryPrice, 50);
  assert.notEqual(opened.kind, 'prediction'); // no confusion with binary YES/NO
  assert.notDeepEqual(Object.keys(opened).sort(), ['side','sizeUsd','impliedYes']);
  assert.throws(() => openPaperPerp({symbol: 'SOL', side: 'buy_yes', marginUsd: 100, leverage: 1, referencePriceUsd: 50}), {code: 'INVALID_SIDE'});
});

test('leverage and margin are strictly bounded and require a real positive reference price', () => {
  assert.throws(() => openPaperPerp({symbol: 'SOL', marginUsd: 100, leverage: PERP_PAPER_LIMITS.maxLeverage + 1, referencePriceUsd: 50}), {code: 'INVALID_LEVERAGE'});
  assert.throws(() => openPaperPerp({symbol: 'SOL', marginUsd: 0.5, leverage: 1, referencePriceUsd: 50}), {code: 'INVALID_MARGIN'});
  assert.throws(() => openPaperPerp({symbol: 'SOL', marginUsd: 100, leverage: 1, referencePriceUsd: 0}), {code: 'NO_REFERENCE_PRICE'});
  assert.throws(() => openPaperPerp({symbol: 'SOL', marginUsd: 100, leverage: 1, referencePriceUsd: NaN}), {code: 'NO_REFERENCE_PRICE'});
  const ok = openPaperPerp({symbol: 'SOL', marginUsd: 100, leverage: 1, referencePriceUsd: 50});
  assert.equal(ok.symbol, 'SOL');
});

test('mark-to-market: leveraged PnL, loss capped at margin, direction correct', () => {
  const long = openPaperPerp({symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 2, referencePriceUsd: 100});
  // +10% price on 2x notional = +20% return on margin.
  const up = evaluatePaperPerp(long, 110);
  assert.ok(Math.abs(up.pnlUsd - 20) < 1e-6);
  assert.ok(Math.abs(up.returnOnMarginPct - 20) < 1e-6);
  // -50% price on 2x exhausts margin; loss caps at -margin.
  const down = evaluatePaperPerp(long, 50);
  assert.ok(Math.abs(down.pnlUsd + 100) < 1e-6);
  assert.equal(down.liquidated, true);
  const short = openPaperPerp({symbol: 'SOL', side: 'short', marginUsd: 100, leverage: 2, referencePriceUsd: 100});
  const shortUp = evaluatePaperPerp(short, 90); // price down 10% helps short
  assert.ok(Math.abs(shortUp.pnlUsd - 20) < 1e-6);
  assert.throws(() => evaluatePaperPerp(long, 0), {code: 'NO_CURRENT_PRICE'});
});

test('Jupiter reference prices are real, provenance-tagged and silent when unavailable', async () => {
  const mint = JUPITER_PERP_MARKETS[0].priceMint;
  const fetchImpl = async url => {
    assert.ok(url.startsWith('https://api.jup.ag/price/v3?ids='));
    assert.ok(url.includes(mint));
    return {ok: true, json: async () => ({[mint]: {usdPrice: 59.9, liquidity: 1000, priceChange24h: -3.7, blockId: 123}})};
  };
  const r = await fetchJupiterPerpReferencePrices({fetchImpl, markets: [JUPITER_PERP_MARKETS[0]], now: () => 1_000});
  const m = r.markets[0];
  assert.equal(m.kind, 'perpetual-paper');
  assert.equal(m.symbol, 'SOL');
  assert.equal(m.referencePriceUsd, 59.9);
  assert.equal(m.source.kind, 'live');
  assert.equal(m.source.provider, 'jupiter-price-api');
  assert.equal(m.source.priceMint, mint);
  assert.ok(m.source.endpoint.includes('api.jup.ag/price/v3'));
  // We must not claim perp-specific mark price, funding or OI.
  assert.deepEqual(r.claims, {perpMarkPrice: false, fundingRate: false, openInterest: false, realMoney: false});

  const empty = await fetchJupiterPerpReferencePrices({fetchImpl: async () => ({ok: true, json: async () => ({})}), markets: [JUPITER_PERP_MARKETS[0]]});
  assert.equal(empty.markets[0].referencePriceUsd, null);
  assert.equal(empty.markets[0].source.kind, 'unavailable');
  assert.equal(empty.kind, 'unavailable');

  await assert.rejects(() => fetchJupiterPerpReferencePrices({fetchImpl: async () => ({ok: false, status: 429})}), /429/);
});
