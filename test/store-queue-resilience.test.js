import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { DurableStateCollection, DurableStateDatabase } from '../service/durable-state.js';
import { CompoundGame } from '../service/compound-game.js';

test('a default WorldStore resumes saving after a failed write instead of poisoning its queue', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-store-queue-recovery-'));
  try {
    const store = new WorldStore({directory, rowId: 'default-store', fileName: 'default.json'});
    await store.open();
    const blockingTarget = store.file;
    await mkdir(blockingTarget);
    await assert.rejects(() => store.save({attempt: 1}));
    await rm(blockingTarget, {recursive: true});
    await store.save({attempt: 2});
    await store.close();

    const reopened = new WorldStore({directory, rowId: 'default-store', fileName: 'default.json'});
    await reopened.open();
    assert.deepEqual(await reopened.load(), {attempt: 2});
    await reopened.close();
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('DurableStateCollection keeps its shared queue usable after failed puts for later puts and deletes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'durable-state-queue-recovery-'));
  try {
    const database = new DurableStateDatabase({directory});
    await database.open();
    const collection = database.collection('queue-recovery', {directory: path.join(directory, 'records')});
    await writeFile(path.join(directory, 'records'), 'blocks directory creation');
    await assert.rejects(() => collection.put('one', {value: 1}));
    await rm(path.join(directory, 'records'));

    await collection.put('one', {value: 2});
    assert.deepEqual(await collection.get('one'), {value: 2});
    await collection.put('two', {value: 3});
    await collection.delete('one');
    assert.equal(await collection.get('one'), null);
    assert.deepEqual((await collection.entries()).map(([id, value]) => [id, value]), [['two', {value: 3}]]);
    await collection.put('three', {value: 4});
    await database.close();
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('Compound completed history retries after a transient store failure and reports degraded health while pending', async t => {
  t.mock.method(console, 'error', () => {});
  const directory = await mkdtemp(path.join(os.tmpdir(), 'compound-history-retry-'));
  try {
    let attempts = 0;
    let durable = null;
    const historyCollection = {
      async get() { return durable === null ? null : structuredClone(durable); },
      async put(id, value) {
        assert.equal(id, 'history');
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error('connect ECONNREFUSED'), {code: 'ECONNREFUSED'});
        durable = structuredClone(value);
      },
    };
    const game = new CompoundGame(directory, {
      now: () => 2_000_000, roundSeconds: 60, historyCollection, historyRetryMs: 50,
    });
    await game.restore();
    await game.restoreHistory();
    game.state.round = 4;
    game.state.results.push({session_id: 'compound-4', completed_at: '2026-12-17T00:00:00.000Z'});
    game.persistCompletedHistory();
    await game.historyTail;
    assert.equal(attempts, 1);
    assert.equal(game.health().status, 'degraded');
    assert.equal(game.health().history_pending, true);
    assert.equal(game.health().history_error, 'ECONNREFUSED');

    const deadline = Date.now() + 2_000;
    while ((!durable || game.historyDirty) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(attempts, 2);
    assert.equal(game.health().status, 'ok');
    assert.equal(game.health().history_pending, false);
    assert.deepEqual(durable.results.map(result => result.session_id), ['compound-4']);

    await game.close();
    const restored = new CompoundGame(directory, {
      now: () => 2_000_000, roundSeconds: 60,
      historyCollection: {async get() { return structuredClone(durable); }, async put(id, value) { durable = structuredClone(value); }},
    });
    await restored.restore();
    await restored.restoreHistory();
    assert.deepEqual(restored.state.results.map(result => result.session_id), ['compound-4']);
    await restored.close();
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('queued WorldStore writes coalesce to the newest snapshot and identical writes are skipped', async () => {
  const writes = [];
  const store = new WorldStore({directory: '/unused', databaseUrl: 'postgresql://unused'});
  store.pool = {query: async (sql, params) => {
    assert.ok(sql.startsWith('update world_state'));
    writes.push(JSON.parse(params[1]));
    return {rowCount: 1, rows: [{revision: writes.length}]};
  }};
  store.revision = 0;
  const first = store.save({n: 1});
  const second = store.save({n: 2});
  const third = store.save({n: 3});
  await Promise.all([first, second, third]);
  assert.deepEqual(writes, [{n: 3}], 'one JSONB write carries the newest snapshot for every caller');
  assert.equal(store.revision, 1);

  await store.save({n: 3});
  assert.deepEqual(writes, [{n: 3}], 'an identical document is not rewritten');
});

test('a failed coalesced WorldStore write rejects every joined caller and the next write recovers', async () => {
  const store = new WorldStore({directory: '/unused', databaseUrl: 'postgresql://unused'});
  let fail = true, writes = 0;
  store.pool = {query: async () => {
    if (fail) throw Object.assign(new Error('connect ECONNREFUSED'), {code: 'ECONNREFUSED'});
    writes += 1;
    return {rowCount: 1, rows: [{revision: writes}]};
  }};
  store.revision = 0;
  const first = store.save({n: 1});
  const second = store.save({n: 2});
  await assert.rejects(first, {code: 'ECONNREFUSED'});
  await assert.rejects(second, {code: 'ECONNREFUSED'});
  fail = false;
  await store.save({n: 2});
  assert.equal(writes, 1);
  assert.equal(store.revision, 1);
});

test('DurableStateCollection collapses an identical repeated put and keeps failures visible', async () => {
  const queries = [];
  const database = {mode: 'postgres', queue: Promise.resolve(), pool: {query: async (sql, params) => { queries.push(params[2]); return {rowCount: 1, rows: []}; }}};
  const collection = new DurableStateCollection(database, {namespace: 'bench', directory: '/unused', maxRecords: 10, maxBytes: 1_000_000});
  const first = collection.put('record', {value: 1});
  const second = collection.put('record', {value: 1});
  await Promise.all([first, second]);
  assert.equal(queries.length, 1, 'the identical second put joins the first write');
  await collection.put('record', {value: 2});
  assert.equal(queries.length, 2);

  let fail = true;
  database.pool = {query: async () => { if (fail) throw Object.assign(new Error('down'), {code: 'ECONNREFUSED'}); return {rowCount: 1, rows: []}; }};
  const failed = collection.put('other', {value: 3});
  const joined = collection.put('other', {value: 3});
  await assert.rejects(failed, {code: 'ECONNREFUSED'});
  await assert.rejects(joined, {code: 'ECONNREFUSED'});
  fail = false;
  await collection.put('other', {value: 3});
});
