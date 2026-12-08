import test from 'node:test';
import assert from 'node:assert/strict';
import { MarketSpendLedger } from '../service/market-spend.js';
import { MarketForecastAdapter } from '../service/market-model.js';

function memoryStore(shared) {
  return {
    databaseUrl: 'postgresql://test',
    async open() {}, async close() {},
    async load() {return structuredClone(shared.state);},
    async transactionState(mutator, {initialState}) {
      const state = structuredClone(shared.state || initialState);
      const result = await mutator(null, state);
      shared.state = structuredClone(state);
      return {state, result};
    },
  };
}

test('market spending reservations settle actual usage and survive a ledger restart', async () => {
  const shared = {state: null};
  const options = {dailyUsd: 0.01, totalUsd: 0.05, inputCostPerMTok: 0.3, outputCostPerMTok: 1.2,
    clock: () => Date.parse('2026-12-08T01:00:00Z')};
  const first = new MarketSpendLedger({...options, store: memoryStore(shared)});
  await first.open();
  const reservation = await first.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'});
  assert.equal(reservation.reservedMicro, 840);
  assert.equal(first.view().pendingReservations, 1);
  const settled = await first.settle(reservation.id, {prompt_tokens: 100, completion_tokens: 50});
  assert.deepEqual(settled, {costUsd: 0.00009, promptTokens: 100, completionTokens: 50});
  const restarted = new MarketSpendLedger({...options, store: memoryStore(shared)});
  await restarted.open();
  assert.equal(restarted.view().totalReservedOrSpentUsd, 0.00009);
  const lease = await first.acquireRound();
  await assert.rejects(() => restarted.acquireRound(), {code: 'MARKET_ROUND_IN_PROGRESS'});
  await first.releaseRound(lease);
  assert.equal(typeof await restarted.acquireRound(), 'string');
});

test('unverified provider usage stays charged and a failed budget blocks the network request', async () => {
  const shared = {state: null};
  const ledger = new MarketSpendLedger({store: memoryStore(shared), dailyUsd: 0.001, totalUsd: 0.001,
    inputCostPerMTok: 0.3, outputCostPerMTok: 1.2});
  await ledger.open();
  const reservation = await ledger.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'});
  await ledger.chargeUnknown(reservation.id);
  assert.equal(ledger.view().totalReservedOrSpentUsd, 0.00084);
  await assert.rejects(() => ledger.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'}), {code: 'MARKET_SPEND_LIMIT'});
  let requests = 0;
  const adapter = new MarketForecastAdapter({config: {configured: true, model: 'deepseek-flash', endpoint: 'https://example.test/chat/completions',
    maxTokens: 100, retries: 2, temperature: 0.2, apiKey: 'test', provider: 'test'},
  spendLedger: ledger, requireSpend: true, fetchImpl: async () => {requests++; throw new Error('should not request');}});
  const result = await adapter.forecast({id: 'agent-2', name: 'Trader', strategy: 'trader'}, {market: {question: 'Test?', rules: []}});
  assert.equal(result.code, 'MARKET_SPEND_LIMIT');
  assert.equal(requests, 0);
});
