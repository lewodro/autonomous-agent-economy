import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { PayoutOperatorPreflight } from '../service/payout-operator-preflight.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const Pool = pg.Pool || pg.default?.Pool;

test('read-only payout preflight uses durable accounts and audits inspection without opening payout execution', async () => {
  const name = `aae_preflight_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lastseat-pg-preflight-'));
  const url = new URL(databaseUrl); url.pathname = `/${name}`;
  let store;
  try {
    await admin.query(`create database "${name}"`);
    store = await new WorldStore({ directory, databaseUrl: url.toString() }).open();
    const farm = new WorldFarm(store);
    await farm.restore();
    const account = farm.account({ key: 'clerk:one', provider: 'clerk', subject: 'one', name: 'One' });
    account.wallet_address = 'public-wallet'; account.wallet_status = 'unverified';
    account.credits = 12; account.payout_eligible_credits = 3;
    await farm.persist();
    const preflight = new PayoutOperatorPreflight(store);
    await preflight.open();
    const snapshot = await preflight.snapshot('clerk:operator');
    assert.equal(snapshot.enabled, false);
    assert.equal(snapshot.accounts.length, 1);
    assert.equal(snapshot.accounts[0].wallet_status, 'unverified');
    assert.equal(snapshot.accounts[0].eligible_credits, 3);
    assert.deepEqual(snapshot.withdrawals, []);
    assert.equal((await store.pool.query("select to_regclass('world_payout_withdrawals') as name")).rows[0].name, null);
    assert.equal((await store.pool.query("select count(*)::int n from world_payout_admin_audit where action='inspect_preflight' and actor='clerk:operator'")).rows[0].n, 1);
    await store.close(); store = null;
    store = await new WorldStore({ directory: path.join(directory, 'new-process'), databaseUrl: url.toString() }).open();
    assert.equal((await new PayoutOperatorPreflight(store).snapshot('clerk:operator')).accounts[0].credits, 12);
  } finally {
    await store?.close();
    await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()', [name]);
    await admin.query(`drop database if exists "${name}"`);
    await admin.end();
    await rm(directory, { recursive: true, force: true });
  }
});
