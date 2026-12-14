import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldStore } from '../service/world-store.js';

test('failed transaction commit never advances a shared WorldStore revision', async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      if (sql === 'commit') throw new Error('connection lost during commit');
      if (sql.includes('for update')) return {rows: [{state: {credits: 1}, revision: 3}]};
      if (sql.startsWith('update world_state')) return {rows: [{revision: 4}]};
      return {rows: []};
    },
    release() {},
  };
  const store = new WorldStore({directory: '/unused', databaseUrl: 'postgresql://unused'});
  store.pool = {connect: async () => client};
  store.revision = 3;
  await assert.rejects(() => store.transactionState((_client, state) => {state.credits = 2;}), /connection lost during commit/);
  assert.equal(store.revision, 3, 'the database may have rolled back or committed; the local revision must not guess');
  assert.equal(calls.at(-1), 'rollback');
});

test('a competing writer cannot be overwritten by a stale revision', async () => {
  const queries = [];
  const store = new WorldStore({directory: '/unused', databaseUrl: 'postgresql://unused'});
  store.pool = {query: async (sql, params) => {
    queries.push(sql);
    if (sql.startsWith('update world_state')) return {rowCount: 0, rows: []};
    if (sql.startsWith('select revision')) return {rows: [{revision: 5}]};
    return {rows: []};
  }};
  store.revision = 4;
  await assert.rejects(store.save({credits: 1}), error =>
    error.code === 'STALE_WORLD_STATE' && error.expectedRevision === 4 && error.observedRevision === 5);
  assert.equal(store.revision, 4, 'a failed compare-and-swap never advances the local revision');
  assert.ok(queries.some(sql => sql.startsWith('update world_state')),
    'the write was attempted with a revision condition rather than an unconditional overwrite');
});

test('an explicitly recoverable store retries a later write after transient connection loss', async () => {
  let calls = 0;
  const store = new WorldStore({directory: '/unused', databaseUrl: 'postgresql://unused', continueAfterWriteFailure: true});
  store.pool = {query: async (sql, params) => {
    assert.ok(sql.startsWith('update world_state'));
    assert.equal(params[2], 1, 'the failed write did not advance the revision');
    if (++calls === 1) throw Object.assign(new Error('connection refused'), {code: 'ECONNREFUSED'});
    return {rowCount: 1, rows: [{revision: 2}]};
  }};
  store.revision = 1;
  await assert.rejects(store.save({credits: 1}), {code: 'ECONNREFUSED'});
  await store.save({credits: 2});
  assert.equal(calls, 2);
  assert.equal(store.revision, 2);
});
