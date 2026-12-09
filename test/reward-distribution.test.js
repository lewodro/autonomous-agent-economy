import test from 'node:test';
import assert from 'node:assert/strict';
import { planSolRewardDistribution, solToLamports, rewardWalletStillVerified, LAMPORTS_PER_SOL } from '../service/reward-distribution.js';

// Valid Solana base58 address shape; no key material or funds are involved.
const ADDRESS_A = 'A9AKqsipV53biLSB9ZFZZwMcRsqQ9MS5m3Wzw6HpwQMh';
const ADDRESS_B = 'So11111111111111111111111111111111111111112';

function holder(account, shares, address = ADDRESS_A, extra = {}) {
  return {
    key: account,
    shares,
    wallet_address: address,
    wallet_status: 'verified',
    wallet_links: [{primary: true, chain: 'solana', address, verified_at: '2026-12-01T00:00:00Z'}],
    ...extra,
  };
}

test('SOL conversion is exact, non-negative and limited to lamports', () => {
  assert.equal(solToLamports('1'), LAMPORTS_PER_SOL);
  assert.equal(solToLamports('1.234567890'), 1_234_567_890n);
  assert.equal(solToLamports('0.000000001'), 1n);
  assert.throws(() => solToLamports('0.0000000001'), /nine decimal/);
  assert.throws(() => solToLamports('-1'), /non-negative/);
});

test('equal distribution splits a configured pool among eligible verified holders and reports dust', () => {
  const result = planSolRewardDistribution({
    holders: [holder('a', 10), holder('b', 20, ADDRESS_B), holder('c', 30, ADDRESS_A, {opted_out: true})],
    formula: {kind: 'equal', rewardPoolLamports: 9n},
    eligibility: {minShares: 1, requireVerifiedWallet: true},
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.disabled, true);
  assert.equal(result.executable, false);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.ineligibleCount, 1);
  assert.equal(result.totalPlannedLamports, '8'); // 9 lamports / 2, floor
  assert.equal(result.dustLamports, '1');
  assert.deepEqual(result.proposals.map(proposal => proposal.lamports), ['4', '4']);
  assert.ok(result.proposals.every(proposal => proposal.status === 'DRY_RUN_NOT_SENT' && proposal.requiresExplicitApproval));
});

test('pro-rata supports customizable weight field, exponent, pool amount and share minimum', () => {
  const result = planSolRewardDistribution({
    holders: [holder('a', 1), holder('b', 3, ADDRESS_B), holder('c', 0, ADDRESS_A, {})],
    formula: {kind: 'pro_rata', rewardPoolSol: '0.000000100', weightField: 'shares', weightPower: 2},
    eligibility: {minShares: 1},
  });
  assert.equal(result.formula.rewardPoolLamports, '100');
  assert.equal(result.formula.weightPower, 2);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.proposals[0].lamports, '10'); // 1 : 9 weights
  assert.equal(result.proposals[1].lamports, '90');
  assert.equal(result.dustLamports, '0');
  assert.ok(result.ineligible.some(item => item.account === 'c' && item.reasons.includes('no_shares')));
});

test('fixed rewards use per-recipient lamports and are still disabled dry runs', () => {
  const result = planSolRewardDistribution({
    holders: [holder('a', 1), holder('b', 1, ADDRESS_B)],
    formula: {kind: 'fixed', rewardPerRecipientSol: '0.25'},
  });
  assert.equal(result.formula.rewardPerRecipientLamports, String(250_000_000n));
  assert.equal(result.totalPlannedLamports, String(500_000_000n));
  assert.ok(result.proposals.every(proposal => proposal.lamports === '250000000'));
});

test('eligibility enforces verified linked wallets, allowlist, blocklist and opt-out', () => {
  const verified = holder('a', 1, ADDRESS_A);
  assert.equal(rewardWalletStillVerified(verified, ADDRESS_A), true);
  assert.equal(rewardWalletStillVerified({...verified, wallet_status: 'unverified'}, ADDRESS_A), false);

  const result = planSolRewardDistribution({
    holders: [
      verified,
      holder('unverified', 100, ADDRESS_B, {wallet_status: 'unverified'}),
      holder('blocked', 100, ADDRESS_B, {wallet_links: verified.wallet_links.map(link => ({...link, address: ADDRESS_B})), address: ADDRESS_B}),
      holder('unlinked', 100, ADDRESS_B, {wallet_links: []}),
      holder('not-allowlisted', 100, ADDRESS_B),
    ],
    formula: {kind: 'equal', rewardPoolLamports: '100'},
    eligibility: {requireVerifiedWallet: true, allowlistedAddresses: [ADDRESS_A], blocklistedAddresses: []},
  });
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.proposals[0].account, 'a');
});

test('blocklist and invalid shares exclude recipients without throwing', () => {
  const result = planSolRewardDistribution({
    holders: [holder('blocked', 1, ADDRESS_A), holder('bad-shares', '1.5'), holder('ok', 1, ADDRESS_B)],
    formula: {kind: 'fixed', rewardPerRecipientLamports: '1'},
    eligibility: {blocklistedAddresses: [ADDRESS_A]},
  });
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.proposals[0].account, 'ok');
  assert.ok(result.ineligible.some(item => item.account === 'blocked' && item.reasons.includes('blocklisted')));
  assert.ok(result.ineligible.some(item => item.account === 'bad-shares' && item.reasons.includes('invalid_share_amount')));
});
