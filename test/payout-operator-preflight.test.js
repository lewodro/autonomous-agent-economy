import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { PayoutOperatorPreflight } from '../service/payout-operator-preflight.js';

test('disabled payout preflight lists only registered accounts and audits file-backed reads', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lastseat-operator-'));
  const store = new WorldStore({ directory });
  try {
    await store.open();
    const state = { accounts: {
      'guest:one': { provider: 'guest', wallet_address: 'guest-wallet', credits: 50 },
      'clerk:a': { provider: 'clerk', display_name: 'A', wallet_address: 'wallet-a', wallet_status: 'unverified', credits: 12, payout_eligible_credits: 3 },
      'clerk:b': { provider: 'clerk', display_name: 'B', wallet_address: 'wallet-b', wallet_status: 'verified', wallet_links: [{ primary: true, chain: 'solana', address: 'wallet-b', verified_at: '2026-01-01' }], credits: 20, payout_eligible_credits: 9 },
    } };
    await store.save(state);
    const preflight = new PayoutOperatorPreflight(store);
    await assert.rejects(() => preflight.snapshot('guest:one'), /authenticated operator/);
    const result = await preflight.snapshot('clerk:operator');
    assert.equal(result.enabled, false);
    assert.equal(result.accounts.length, 2);
    assert.deepEqual(result.accounts.map(account => account.wallet_status), ['unverified', 'verified']);
    assert.equal(result.accounts[1].eligible_credits, 9);
    assert.equal(JSON.stringify(result).includes('guest-wallet'), false);
    assert.equal((await store.load()).accounts['clerk:b'].credits, 20);
    const audit = await readFile(path.join(directory, 'operator-preflight-audit.jsonl'), 'utf8');
    assert.match(audit, /inspect_preflight/);
    assert.equal(audit.includes('wallet-b'), false);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});
