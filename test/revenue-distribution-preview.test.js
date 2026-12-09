import test from 'node:test';
import assert from 'node:assert/strict';
import { previewRevenueDistribution } from '../service/revenue-distribution-preview.js';

function summary(distributable) {
  return {
    unit: 'micro_usd',
    gross_revenue_micro_usd: distributable * 2,
    net_revenue_micro_usd: distributable,
    distributable_micro_usd: distributable,
    pending_verification_micro_usd: 0,
    onchain_verified_revenue_micro_usd: distributable,
    offchain_recorded_revenue_micro_usd: 0,
  };
}

test('converts distributable revenue into an exact dry-run SOL pool', () => {
  // 100 USD distributable, 10 USD reserve, 50% share, 200 USD/SOL.
  // 90 USD * 50% = 45 USD = 0.225 SOL = 225000000 lamports.
  const result = previewRevenueDistribution({
    summary: summary(100_000_000),
    reserveMicroUsd: 10_000_000,
    shareBps: 5_000,
    microUsdPerSol: 200_000_000,
  });
  assert.equal(result.executable, false);
  assert.equal(result.preview_only, true);
  assert.equal(result.policy.available_after_reserve_micro_usd, 90_000_000);
  assert.equal(result.reward_pool.budget_micro_usd, 45_000_000);
  assert.equal(result.reward_pool.budget_usd, '45.000000');
  assert.equal(result.reward_pool.lamports, '225000000');
  assert.equal(result.reward_pool.sol, '0.225000000');
  assert.equal(result.policy.conversion_source, 'operator_supplied');
});

test('rounds down and never allocates more than distributable revenue', () => {
  const result = previewRevenueDistribution({
    summary: summary(1),
    reserveMicroUsd: 0,
    shareBps: 10_000,
    microUsdPerSol: 3_000_000_000,
  });
  assert.equal(result.reward_pool.lamports, '0');
  assert.equal(result.reward_pool.sol, '0.000000000');
});

test('additional reserve can exhaust the distributable pool', () => {
  const result = previewRevenueDistribution({
    summary: summary(1_000_000),
    reserveMicroUsd: 2_000_000,
    shareBps: 10_000,
    microUsdPerSol: 200_000_000,
  });
  assert.equal(result.policy.available_after_reserve_micro_usd, 0);
  assert.equal(result.reward_pool.lamports, '0');
});

test('rejects invalid units, rates and shares', () => {
  assert.throws(() => previewRevenueDistribution({summary: {}, microUsdPerSol: 1}), /micro-USD revenue summary/);
  assert.throws(() => previewRevenueDistribution({summary: summary(1), microUsdPerSol: 0}), /microUsdPerSol/);
  assert.throws(() => previewRevenueDistribution({summary: summary(1), shareBps: 0, microUsdPerSol: 1}), /shareBps/);
  assert.throws(() => previewRevenueDistribution({summary: summary(1), shareBps: 10_001, microUsdPerSol: 1}), /shareBps/);
});
