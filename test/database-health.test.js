import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabaseHealth, databaseHealthView, safeDatabaseErrorCode } from '../service/database-health.js';

test('database health probe is cached, single-flight and reports safe outage codes', async () => {
  let now = 1_000;
  let calls = 0;
  let mode = 'ok';
  const health = createDatabaseHealth({
    mode: 'postgres',
    pool: {},
    timeoutMs: 100,
    cacheMs: 1_000,
    failureCacheMs: 2_000,
    now: () => now,
    probe: async () => {
      calls += 1;
      if (mode === 'ok') return;
      throw Object.assign(new Error('connect ECONNREFUSED 10.14.176.22:5432 password=secret'), {code: 'ECONNREFUSED'});
    },
  });

  const [a, b] = await Promise.all([health.probe(), health.probe()]);
  assert.equal(calls, 1, 'concurrent probes share one single-flight SELECT 1');
  assert.equal(a.ok, true);
  assert.equal(a.status, 'ok');
  assert.equal(a.reachable, true);
  assert.equal(a.code, null);
  assert.equal(b.checked_at, a.checked_at);

  mode = 'fail';
  now += 1_001;
  const failed = await health.probe();
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.reachable, false);
  assert.equal(failed.code, 'ECONNREFUSED');
  assert.doesNotMatch(JSON.stringify(failed), /10\.14\.176\.22|secret|ECONNREFUSED 10/);

  const cachedFailure = await health.probe();
  assert.equal(calls, 2, 'a failed probe is cached briefly to avoid hammering the database');
  assert.equal(cachedFailure.checked_at, failed.checked_at);

  mode = 'ok';
  now += 2_001;
  const recovered = await health.probe();
  assert.equal(calls, 3);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.reachable, true);
});

test('database health probe bounds a hung database with a timeout and json mode is always ready', async () => {
  let now = 0;
  const timeoutHealth = createDatabaseHealth({
    mode: 'postgres', pool: {}, timeoutMs: 50, cacheMs: 0, failureCacheMs: 0,
    now: () => now,
    probe: () => new Promise(() => {}),
  });
  const timedOut = await timeoutHealth.probe();
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, 'DATABASE_PROBE_TIMEOUT');
  assert.equal(timedOut.status, 'unavailable');

  const jsonHealth = createDatabaseHealth({mode: 'json'});
  const json = await jsonHealth.probe();
  assert.deepEqual(
    {ok: json.ok, status: json.status, reachable: json.reachable, code: json.code},
    {ok: true, status: 'ok', reachable: null, code: null},
  );
});

test('database health view never leaks driver details from malformed data', () => {
  const view = databaseHealthView({mode: 'postgres', ok: false, status: 'unavailable', reachable: false,
    checked_at: '2026-12-17T00:00:00.000Z', latency_ms: 4.5, code: 'bad code\npostgresql://user:pass@host/db', timeout_ms: 2_000});
  assert.deepEqual(view, {
    mode: 'postgres', ok: false, status: 'unavailable', reachable: false,
    checked_at: '2026-12-17T00:00:00.000Z', latency_ms: 4.5, code: 'DATABASE_UNAVAILABLE', timeout_ms: 2_000,
  });
  assert.equal(safeDatabaseErrorCode(Object.assign(new Error('secret'), {code: '28P01'})), '28P01');
  assert.equal(safeDatabaseErrorCode(Object.assign(new Error('secret'), {code: 'connect ECONNREFUSED'})), 'DATABASE_UNAVAILABLE');
});
