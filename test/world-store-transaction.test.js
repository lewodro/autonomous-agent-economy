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
