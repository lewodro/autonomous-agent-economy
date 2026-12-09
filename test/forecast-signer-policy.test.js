import test from 'node:test';
import assert from 'node:assert/strict';
import { readForecastSignerPolicy, validateForecastCommitmentSpend, forecastPublicVerification, FORECAST_MAINNET_SIGNING_ENABLED } from '../service/forecast-signer-policy.js';

const WALLET = 'So11111111111111111111111111111111111111112';
const TREASURY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

function policy(overrides = {}) {
  return readForecastSignerPolicy({
    MARKET_COMMITMENT_WALLET_ADDRESS: WALLET,
    MARKET_COMMITMENT_DAILY_FEE_BUDGET_LAMPORTS: '50000',
    MARKET_COMMITMENT_MAX_FEE_LAMPORTS: '5000',
    MARKET_COMMITMENT_MIN_BALANCE_LAMPORTS: '10000000',
    MARKET_COMMITMENT_CLUSTER: 'devnet',
    WORLD_TREASURY_ADDRESS: TREASURY,
    ...overrides,
  });
}

test('policy requires a dedicated wallet, positive budgets and disabled mainnet', () => {
  const value = policy();
  assert.equal(value.mainnet_signing_enabled, false);
  assert.equal(FORECAST_MAINNET_SIGNING_ENABLED, false);
  assert.equal(value.dedicated_wallet, true);
  assert.equal(value.daily_fee_budget_lamports, 50_000);
  assert.equal(value.per_transaction_cap_lamports, 5_000);
  assert.deepEqual(value.blockers, []);
});

test('treasury wallets and unconfigured budgets are rejected', () => {
  const treasuryPolicy = policy({MARKET_COMMITMENT_WALLET_ADDRESS: TREASURY});
  assert.equal(treasuryPolicy.wallet_is_treasury, true);
  assert.ok(treasuryPolicy.blockers.some(blocker => /never be a treasury/.test(blocker)));
  const missing = readForecastSignerPolicy({WORLD_TREASURY_ADDRESS: TREASURY});
  assert.ok(missing.blockers.some(blocker => /signer wallet address/.test(blocker)));
  assert.ok(missing.blockers.some(blocker => /daily transaction-fee budget/.test(blocker)));
});

test('spend validation enforces the per-transaction cap and daily budget', () => {
  const value = policy();
  const allowed = validateForecastCommitmentSpend({policy: value, feeLamports: 5_000, spentTodayLamports: 10_000, walletAddress: WALLET, treasuryAddresses: [TREASURY], cluster: 'devnet'});
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.remaining_today_lamports, 35_000);
  assert.throws(() => validateForecastCommitmentSpend({policy: value, feeLamports: 5_001, spentTodayLamports: 0, walletAddress: WALLET}), /per-transaction cap/);
  assert.throws(() => validateForecastCommitmentSpend({policy: value, feeLamports: 5_000, spentTodayLamports: 46_000, walletAddress: WALLET}), /daily transaction-fee budget/);
});

test('treasury and mismatched signers are rejected', () => {
  const value = policy();
  assert.throws(() => validateForecastCommitmentSpend({policy: value, feeLamports: 1, walletAddress: TREASURY, treasuryAddresses: [TREASURY]}), /treasury wallet/);
  assert.throws(() => validateForecastCommitmentSpend({policy: value, feeLamports: 1, walletAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'}), /dedicated forecast wallet/);
});

test('mainnet commitments remain blocked even with valid budgets', () => {
  const value = policy({MARKET_COMMITMENT_CLUSTER: 'mainnet-beta'});
  assert.ok(value.blockers.some(blocker => /Mainnet forecast signing is disabled/.test(blocker)));
  assert.throws(() => validateForecastCommitmentSpend({policy: value, feeLamports: 1, walletAddress: WALLET, cluster: 'mainnet-beta'}), /Mainnet forecast signing is disabled/);
});

test('public verification returns a recomputable hash and optional explorer link', () => {
  const hash = 'a'.repeat(64);
  const offchain = forecastPublicVerification({hash});
  assert.equal(offchain.hash, hash);
  assert.equal(offchain.verification.on_chain, false);
  assert.match(offchain.verification.public_path, /forecast-commitments/);
  const onchain = forecastPublicVerification({hash, signature: '5'.repeat(88), cluster: 'devnet'});
  assert.equal(onchain.verification.on_chain, true);
  assert.match(onchain.verification.explorer_url, /cluster=devnet/);
  assert.throws(() => forecastPublicVerification({hash: 'bad'}), /SHA-256/);
});
