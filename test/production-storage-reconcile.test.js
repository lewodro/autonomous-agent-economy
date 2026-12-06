import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectSnapshot } from '../scripts/production-storage-reconcile.js';

test('migration inventory requires account state and compares full durable documents', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lastseat-cutover-'));
  try {
    await assert.rejects(() => inspectSnapshot(directory), /missing world\/world-farm/);
    await mkdir(path.join(directory, 'world'));
    const state = { accounts: { 'clerk:a': { wallet_address: 'public-address', credits: 14, quests: { q: { status: 'complete' } } } }, ledger: [{ type: 'market_sale' }] };
    await writeFile(path.join(directory, 'world', 'world-farm.json'), JSON.stringify(state));
    await writeFile(path.join(directory, 'world', 'treasury-ledger.json'), JSON.stringify({ events: [{ id: 'one' }] }));
    const inventory = await inspectSnapshot(directory);
    assert.equal(inventory.records.length, 2);
    assert.equal(JSON.stringify(inventory).includes('public-address'), false, 'manifest never prints account data');
    const match = await inspectSnapshot(directory, async (_sql, args) => ({ rows: [{ state: args[0] === 'main' ? state : { events: [{ id: 'one' }] } }] }));
    assert.equal(match.verified, true);
    const mismatch = await inspectSnapshot(directory, async () => ({ rows: [{ state: {} }] }));
    assert.equal(mismatch.verified, false);
    await writeFile(path.join(directory, 'world', 'unexpected.json'), '{}');
    const unknown = await inspectSnapshot(directory);
    assert.deepEqual(unknown.unclassified, ['world/unexpected.json']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
