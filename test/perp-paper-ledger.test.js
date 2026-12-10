import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { fetchJupiterPerpMarkets } from '../service/perp-paper.js';
import { PerpPaperLedger, perpPaperSignal } from '../service/perp-paper-ledger.js';

const baseTime = Date.UTC(2026, 11, 10, 4);
const pool = {longAvailableLiquidity: 1_000_000, shortAvailableLiquidity: 1_000_000,
  longBorrowRatePercent: 0.001, shortBorrowRatePercent: 0.001, openFeePercent: 0.06};
const market = (at, price = 100, move = 3) => ({symbol: 'SOL', venueSymbol: 'SOL-PERP',
  priceUsd: price, priceChange24hPct: move, high24hUsd: 103, low24hUsd: 95,
  volume24hUsd: 10_000_000, pool, source: {kind: 'live', provider: 'jupiter-perps-api', fetchedAt: new Date(at).toISOString()}});

test('official Jupiter perpetual observations retain venue provenance and never claim funding or executable quotes', async () => {
  const fetchImpl = async url => ({ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(
    String(url).includes('market-stats')
      ? {price: '100', priceChange24H: '3', priceHigh24H: '103', priceLow24H: '95', volume: '10000000'}
      : {longAvailableLiquidity: '1000000', shortAvailableLiquidity: '1000000', longBorrowRatePercent: '0.001', shortBorrowRatePercent: '0.001', openFeePercent: '0.06'},
  )).buffer});
  const result = await fetchJupiterPerpMarkets({fetchImpl, markets: [{symbol: 'SOL', venueSymbol: 'SOL-PERP', priceMint: 'So11111111111111111111111111111111111111112'}], now: () => baseTime});
  assert.equal(result.kind, 'live');
  assert.equal(result.markets[0].priceUsd, 100);
  assert.equal(result.markets[0].pool.openFeePercent, 0.06);
  assert.equal(result.claims.executableQuote, false);
  assert.equal(result.claims.fundingRate, false);
  assert.equal(result.claims.openInterest, false);
});

test('distinct systematic policies can choose long, short or abstention from the same real observation', () => {
  assert.equal(perpPaperSignal('agent-2', market(baseTime)).side, 'long');
  assert.equal(perpPaperSignal('agent-4', market(baseTime)).side, null);
  assert.equal(perpPaperSignal('agent-13', market(baseTime)).side, null);
  assert.equal(perpPaperSignal('agent-2', market(baseTime, 100, -3)).side, 'short');
});

test('paper perpetual positions persist, mark, close and conserve simulated cash across restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-seat-perp-'));
  let at = baseTime, price = 100, move = 3;
  const fetchMarkets = async () => ({kind: 'live', fetchedAt: new Date(at).toISOString(), markets: [market(at, price, move)]});
  const store = () => new WorldStore({directory, rowId: 'perp-paper', fileName: 'perp-paper.json'});
  try {
    const first = await new PerpPaperLedger({store: store(), fetchMarkets, clock: () => at, enabled: true}).open();
    await first.tick();
    const opened = first.snapshot().agents.find(agent => agent.name === 'Trader');
    assert.equal(opened.positions.length, 1);
    assert.equal(opened.positions[0].side, 'long');
    assert.ok(opened.cashUsd < 975);
    assert.equal(first.snapshot().agents.find(agent => agent.name === 'Analyst').positions.length, 0);
    await first.close();

    const second = await new PerpPaperLedger({store: store(), fetchMarkets, clock: () => at, enabled: true}).open();
    assert.equal(second.snapshot().agents.find(agent => agent.name === 'Trader').positions.length, 1);
    at += 30 * 60_000; price = 105;
    await second.tick();
    const closed = second.snapshot().agents.find(agent => agent.name === 'Trader');
    assert.equal(closed.positions.length, 0);
    assert.equal(closed.trades.length, 1);
    assert.ok(closed.trades[0].realizedPnlUsd > 0);
    assert.equal(closed.equityUsd, closed.cashUsd);
    assert.ok(closed.equityHistory.length >= 2);
    await second.close();
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test('a sampled liquidation closes a short without immediately reopening it', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-seat-perp-'));
  let at = baseTime, price = 100;
  try {
    const ledger = await new PerpPaperLedger({
      store: new WorldStore({directory, rowId: 'perp-paper', fileName: 'perp-paper.json'}),
      fetchMarkets: async () => ({kind: 'live', markets: [market(at, price, -3)]}),
      clock: () => at, enabled: true,
    }).open();
    await ledger.tick();
    assert.equal(ledger.snapshot().agents[0].positions[0].side, 'short');
    at += 30 * 60_000; price = 200;
    await ledger.tick();
    const trader = ledger.snapshot().agents[0];
    assert.equal(trader.positions.length, 0);
    assert.equal(trader.trades[0].reason, 'sampled_liquidation');
    assert.ok(trader.trades[0].realizedPnlUsd <= -25);
    assert.equal(trader.decisions[0].action, 'liquidated');
    await ledger.close();
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test('stale or thin Jupiter data never opens a paper perpetual', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-seat-perp-'));
  try {
    const ledger = await new PerpPaperLedger({
      store: new WorldStore({directory, rowId: 'perp-paper', fileName: 'perp-paper.json'}),
      fetchMarkets: async () => ({kind: 'unavailable', markets: [{...market(baseTime - 120_000), volume24hUsd: 1_000}]}),
      clock: () => baseTime, enabled: true,
    }).open();
    await ledger.tick();
    assert.equal(ledger.snapshot().agents[0].positions.length, 0);
    await ledger.close();
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test('a competing database revision stops the losing ledger and reloads the winning state', async () => {
  let loads = 0;
  const winner = {version: 1, updatedAt: new Date(baseTime).toISOString(), lastResearchAt: null,
    markets: [], agents: Object.fromEntries(['agent-2', 'agent-4', 'agent-13'].map(id => [id,
      {cashUsd: 1000, positions: [], trades: [], decisions: [], equityHistory: []}]))};
  const store = {open: async () => {}, close: async () => {},
    load: async () => ++loads === 1 ? null : winner,
    save: async () => {throw Object.assign(new Error('competing revision'), {code: 'STALE_WORLD_STATE'});}};
  const ledger = await new PerpPaperLedger({store,
    fetchMarkets: async () => ({kind: 'live', markets: [market(baseTime)]}),
    clock: () => baseTime, enabled: true, logger: {warn: () => {}},
  }).open();
  await assert.rejects(ledger.tick(), {code: 'STALE_WORLD_STATE'});
  assert.equal(ledger.disabledByConflict, true);
  assert.equal(ledger.snapshot().enabled, false);
  assert.equal(ledger.snapshot().agents[0].positions.length, 0);
  assert.equal(loads, 2);
  await ledger.tick();
  assert.equal(loads, 2);
  await ledger.close();
});
