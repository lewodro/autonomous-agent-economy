import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { RewardDistributionBatchStore } from '../service/reward-distribution-batches.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; reward-distribution CI never falls back to in-memory storage');
const Pool = pg.Pool || pg.default?.Pool;

async function isolatedDb() {
  const name = `aae_rewards_${Math.random().toString(16).slice(2)}${Date.now()}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`create database "${name}"`);
  const url = new URL(databaseUrl); url.pathname = `/${name}`;
  return { url: url.toString(), async close() { await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()', [name]); await admin.query(`drop database if exists "${name}"`); await admin.end(); } };
}

const MINT = 'So11111111111111111111111111111111111111112';
const OWNER_A = 'A9AKqsipV53biLSB9ZFZZwMcRsqQ9MS5m3Wzw6HpwQMh';
const OWNER_B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function snapshot() {
  return {
    mint: MINT, slot: 4242, blockTime: 1_765_000_000, fetchedAt: '2026-12-09T00:00:00.000Z', commitment: 'confirmed',
    provenance: { method: 'fixture:getProgramAccounts', rpcHost: 'rpc.example.invalid' },
    owners: [
      { owner: OWNER_A, amount: '60', tokenAccounts: [{ address: 'J1S9H3QjnRtBbbuD4HjPV6RpRhwuk4zKbxsnCHuTgh9w', amount: '60' }] },
      { owner: OWNER_B, amount: '40', tokenAccounts: [{ address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', amount: '40' }] },
    ],
    parsedTotalAmount: '100',
  };
}

const config = {
  tokenMint: MINT,
  formula: { kind: 'pro_rata', rewardPoolSol: '0.000001', maxPerRecipientSol: '0.000000400' },
  eligibility: { minShares: 1, requireVerifiedWallet: false },
  exclusions: { owners: [], tokenAccounts: [] },
};

test('preview batches persist, deduplicate by fingerprint, and survive restart', { timeout: 120_000 }, async () => {
  const database = await isolatedDb();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-reward-batches-'));
  let store;
  try {
    store = await new WorldStore({ directory, databaseUrl: database.url }).open();
    let batches = new RewardDistributionBatchStore({ store });
    await batches.open();
    const first = await batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator', note: 'Launch preview' });
    assert.equal(first.duplicate, false);
    assert.equal(first.status, 'PREVIEW_ONLY');
    assert.equal(first.preview.executable, false);
    assert.equal(first.preview.proposals.length, 2);
    assert.ok(first.preview.proposals.every(proposal => proposal.destination !== 'J1S9H3QjnRtBbbuD4HjPV6RpRhwuk4zKbxsnCHuTgh9w'));

    const duplicate = await batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator' });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.id, first.id);

    await store.close();
    store = null;

    store = await new WorldStore({ directory, databaseUrl: database.url }).open();
    batches = new RewardDistributionBatchStore({ store });
    await batches.open();
    const list = await batches.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].snapshot_slot, '4242');
    const detail = await batches.get(first.id);
    assert.equal(detail.audit.filter(row => row.action === 'preview_created').length, 1);
    assert.ok(detail.audit.some(row => row.action === 'duplicate_preview_requested'));
    assert.equal(detail.preview.ownershipNote.includes('token account address is never a recipient'), true);
  } finally {
    if (store) await store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('concurrent identical previews reuse one batch and duplicate protection is durable', { timeout: 120_000 }, async () => {
  const database = await isolatedDb();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-reward-race-'));
  let store;
  try {
    store = await new WorldStore({ directory, databaseUrl: database.url }).open();
    const batches = new RewardDistributionBatchStore({ store });
    await batches.open();
    const results = await Promise.all([
      batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator' }),
      batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator' }),
      batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator' }),
    ]);
    assert.equal(new Set(results.map(result => result.id)).size, 1, 'all concurrent previews share one batch');
    assert.equal((await batches.list()).length, 1);
    const created = results.find(result => !result.duplicate);
    assert.ok(created);
  } finally {
    if (store) await store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('preview batches can be cancelled once and are never executable', { timeout: 120_000 }, async () => {
  const database = await isolatedDb();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-reward-cancel-'));
  let store;
  try {
    store = await new WorldStore({ directory, databaseUrl: database.url }).open();
    const batches = new RewardDistributionBatchStore({ store });
    await batches.open();
    const created = await batches.create({ config, snapshot: snapshot(), actor: 'clerk:operator' });
    const cancelled = await batches.cancel(created.id, { actor: 'clerk:operator', reason: 'Superseded by a corrected snapshot' });
    assert.equal(cancelled.status, 'CANCELLED');
    await assert.rejects(batches.cancel(created.id, { actor: 'clerk:operator', reason: 'again' }), error => error.code === 'BATCH_NOT_CANCELLABLE');
    assert.equal('execute' in batches, false);
    assert.equal('sign' in batches, false);
    assert.equal('submit' in batches, false);
  } finally {
    if (store) await store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});
