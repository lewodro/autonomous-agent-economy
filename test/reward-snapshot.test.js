import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOKEN_PROGRAM, aggregateByOwner, parseTokenAccounts, readRewardTokenConfig, snapshotTokenHolders,
} from '../service/reward-snapshot.js';
import { planSolRewardDistribution } from '../service/reward-distribution.js';

const MINT = 'So11111111111111111111111111111111111111112';
const OWNER_A = 'A9AKqsipV53biLSB9ZFZZwMcRsqQ9MS5m3Wzw6HpwQMh';
const OWNER_B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_ACCOUNT_A = 'J1S9H3QjnRtBbbuD4HjPV6RpRhwuk4zKbxsnCHuTgh9w';
const TOKEN_ACCOUNT_B = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const EXCLUDED_TOKEN_ACCOUNT = '3uetDDizgTtadDHZzyy9BqxrjQcozMEkxzbKhfZF4tG3';

function tokenAccount(address, owner, amount, mint = MINT) {
  return {
    pubkey: address,
    account: {
      owner: DEFAULT_TOKEN_PROGRAM,
      data: { parsed: { info: { mint, owner, tokenAmount: { amount: String(amount), decimals: 9 } } } },
    },
  };
}

function fakeRpc({ accounts = [], slot = 1234, blockTime = 1_765_000_000, supply = '1000' } = {}) {
  const calls = [];
  return {
    url: 'https://rpc.example.invalid',
    calls,
    async call(method, params) {
      calls.push({ method, params });
      if (method === 'getSlot') return slot;
      if (method === 'getBlockTime') return blockTime;
      if (method === 'getTokenSupply') return { value: { amount: supply, decimals: 9, uiAmountString: '0.000001' } };
      if (method === 'getProgramAccounts') return accounts;
      throw new Error(`Unexpected RPC method ${method}`);
    },
  };
}

test('parsed token accounts reject wrong mints and invalid amounts', () => {
  const { accounts, rejected } = parseTokenAccounts([
    tokenAccount(TOKEN_ACCOUNT_A, OWNER_A, 10),
    tokenAccount(TOKEN_ACCOUNT_B, OWNER_B, 5, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
    { pubkey: 'not-a-key', account: {} },
    { pubkey: TOKEN_ACCOUNT_B, account: { data: { parsed: { info: { mint: MINT, owner: OWNER_B, tokenAmount: { amount: '1.5' } } } } } },
  ], { mint: MINT, slot: 7, blockTime: 99 });
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].tokenAccount, TOKEN_ACCOUNT_A);
  assert.equal(accounts[0].owner, OWNER_A);
  assert.equal(accounts[0].amount, '10');
  assert.deepEqual(rejected.map(item => item.reason).sort(), ['invalid_amount', 'invalid_token_account', 'mint_mismatch']);
});

test('token accounts aggregate to owner wallets, never to token-account addresses', () => {
  const { accounts } = parseTokenAccounts([
    tokenAccount(TOKEN_ACCOUNT_A, OWNER_A, 10),
    tokenAccount(TOKEN_ACCOUNT_B, OWNER_B, 5),
    // A second token account for the same owner.
    tokenAccount(EXCLUDED_TOKEN_ACCOUNT, OWNER_A, 3),
  ], { mint: MINT });
  const owners = aggregateByOwner(accounts);
  assert.equal(owners.length, 2);
  const a = owners.find(entry => entry.owner === OWNER_A);
  assert.equal(a.amount, '13');
  assert.deepEqual(a.tokenAccounts.map(item => item.address).sort(), [TOKEN_ACCOUNT_A, EXCLUDED_TOKEN_ACCOUNT].sort());
  assert.ok(owners.every(entry => entry.owner !== TOKEN_ACCOUNT_A && entry.owner !== TOKEN_ACCOUNT_B));
});

test('read-only snapshot records slot, block time, provenance and remains non-executable', async () => {
  const rpc = fakeRpc({ accounts: [tokenAccount(TOKEN_ACCOUNT_A, OWNER_A, 10), tokenAccount(TOKEN_ACCOUNT_B, OWNER_B, 5)] });
  const snapshot = await snapshotTokenHolders({ rpc, mint: MINT });
  assert.equal(snapshot.kind, 'read_only');
  assert.equal(snapshot.executable, false);
  assert.equal(snapshot.slot, 1234);
  assert.equal(snapshot.blockTime, 1_765_000_000);
  assert.equal(snapshot.ownerCount, 2);
  assert.equal(snapshot.accountCount, 2);
  assert.equal(snapshot.parsedTotalAmount, '15');
  assert.equal(snapshot.provenance.rpcHost, 'rpc.example.invalid');
  assert.ok(snapshot.provenance.method.includes('getProgramAccounts'));
  assert.ok(rpc.calls.some(call => call.method === 'getTokenSupply'));
  assert.ok(snapshot.note.includes('No distribution is executed'));
});

test('snapshot planning uses owner wallets, applies exclusions and caps, and never returns token accounts as destinations', () => {
  const snapshot = {
    mint: MINT, slot: 500, blockTime: 1_765_000_000, fetchedAt: '2026-12-09T00:00:00.000Z', commitment: 'confirmed',
    provenance: { method: 'fixture' },
    owners: [
      { owner: OWNER_A, amount: '100', tokenAccounts: [{ address: TOKEN_ACCOUNT_A, amount: '100' }, { address: EXCLUDED_TOKEN_ACCOUNT, amount: '40' }] },
      { owner: OWNER_B, amount: '50', tokenAccounts: [{ address: TOKEN_ACCOUNT_B, amount: '50' }] },
    ],
    parsedTotalAmount: '190',
  };
  const result = planSolRewardDistribution({
    snapshot,
    tokenMint: MINT,
    formula: { kind: 'pro_rata', rewardPoolSol: '0.000001', maxPerRecipientSol: '0.000000400' },
    eligibility: { minShares: 10, requireVerifiedWallet: false },
    exclusions: { owners: [], tokenAccounts: [EXCLUDED_TOKEN_ACCOUNT] },
  });
  assert.equal(result.holderSource, 'spl_token_snapshot_owner');
  assert.equal(result.dryRun, true);
  assert.equal(result.executable, false);
  assert.equal(result.snapshot.slot, 500);
  assert.equal(result.tokenMint, MINT);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.proposals[0].owner, OWNER_A);
  assert.equal(result.proposals[0].sharesAtSnapshot, '60');
  assert.equal(result.proposals[0].lamports, '400'); // 545 floor, capped at 400
  assert.equal(result.proposals[1].lamports, '400'); // 454 floor, also capped
  assert.equal(result.totalPlannedLamports, '800');
  assert.equal(result.dustLamports, '200');
  for (const proposal of result.proposals) {
    assert.ok(![TOKEN_ACCOUNT_A, TOKEN_ACCOUNT_B].includes(proposal.destination), 'token account is not a destination');
    assert.equal(proposal.ownership, 'rpc_token_account_owner');
    assert.equal(proposal.status, 'DRY_RUN_NOT_SENT');
  }
});

test('snapshot eligibility can enforce verified linked wallets and custom weights', () => {
  const snapshot = {
    mint: MINT, owners: [
      { owner: OWNER_A, amount: '10', tokenAccounts: [] },
      { owner: OWNER_B, amount: '90', tokenAccounts: [] },
    ],
  };
  const accounts = [{ key: 'clerk:a', wallet_status: 'verified', wallet_address: OWNER_A, wallet_links: [{ primary: true, chain: 'solana', address: OWNER_A, verified_at: '2026-12-01T00:00:00Z' }] }];
  const result = planSolRewardDistribution({
    snapshot, accounts,
    formula: { kind: 'pro_rata', rewardPoolLamports: '100', customWeights: { [OWNER_A]: 1 } },
    eligibility: { minShares: 1, requireVerifiedWallet: true },
  });
  // OWNER_B has no linked verified account, so it is excluded; custom weight for A is 1.
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.proposals[0].owner, OWNER_A);
  assert.equal(result.proposals[0].lamports, '100');
  assert.ok(result.ineligible.some(item => item.owner === OWNER_B && item.reasons.includes('no_linked_account')));
});

test('reward token configuration validates mints and parses exclusion lists', () => {
  assert.throws(() => readRewardTokenConfig({ WORLD_REWARD_TOKEN_MINT: 'not-a-mint' }), /valid Solana public key/);
  const config = readRewardTokenConfig({
    WORLD_REWARD_TOKEN_MINT: MINT,
    WORLD_REWARD_EXCLUDED_OWNERS: `${OWNER_A}, ${OWNER_B}`,
    WORLD_REWARD_EXCLUDED_TOKEN_ACCOUNTS: TOKEN_ACCOUNT_A,
    WORLD_REWARD_LIQUIDITY_POOL_OWNERS: OWNER_B,
    WORLD_TREASURY_ADDRESS: OWNER_A,
  });
  assert.equal(config.mint, MINT);
  assert.equal(config.tokenProgramId, DEFAULT_TOKEN_PROGRAM);
  assert.deepEqual(config.exclusions.owners, [OWNER_A, OWNER_B]);
  assert.deepEqual(config.exclusions.tokenAccounts, [TOKEN_ACCOUNT_A]);
  assert.deepEqual(config.exclusions.liquidityPoolOwners, [OWNER_B]);
  assert.equal(config.exclusions.treasuryAddress, OWNER_A);
});
