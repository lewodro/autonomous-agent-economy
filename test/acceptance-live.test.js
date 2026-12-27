import test from 'node:test';
import assert from 'node:assert/strict';
import { runAcceptance } from '../scripts/acceptance-live.js';

const ORIGIN = 'https://acceptance.test';

function healthy(path) {
  if (path === '/api/status') {
    return {
      ok: true, status: 'operational', commit: 'abc1234',
      database: { status: 'ok', reachable: true },
      components: [{ id: 'database', state: 'operational' }],
    };
  }
  if (path === '/api/health') {
    return {
      ok: true, application: 'ready', storage: 'ok', session: 'ready',
      production_storage: { status: 'ok' }, presence: { status: 'ok' },
      arena: { status: 'ok' }, survival: { status: 'ok' },
    };
  }
  if (path === '/api/live') return { ok: true, live: true, status: 'live', application: 'Last Seat', commit: 'abc1234' };
  if (path === '/api/ready') return { ok: true, ready: true };
  if (path === '/api/arena/agents') return { agents: Array.from({ length: 20 }, (_, index) => ({ id: `agent-${index + 1}` })) };
  if (path === '/api/market-research/snapshot') return { markets: [], scheduler: {} };
  if (path.startsWith('/api/')) return {};
  return '<!doctype html><title>Last Seat</title>';
}

function fakeFetch(overrides = {}) {
  const calls = [];
  const impl = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, options });
    const override = overrides[path];
    if (override instanceof Error) throw override;
    if (override) {
      if (typeof override.text === 'function') return override;
      return { status: 200, headers: new Map(), async text() { return JSON.stringify(override); } };
    }
    const body = healthy(path);
    return {
      status: 200,
      headers: new Map([['content-type', typeof body === 'string' ? 'text/html' : 'application/json']]),
      async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
    };
  };
  return { impl, calls };
}

test('a healthy live origin passes every read-only acceptance check', async () => {
  const { impl, calls } = fakeFetch();
  const result = await runAcceptance({ origin: ORIGIN, fetchImpl: impl });
  assert.equal(result.ok, true, JSON.stringify(result.checks.filter(check => !check.ok)));
  assert.equal(result.checks.length, 14);
  assert.ok(result.checks.every(check => check.status === 200));
  const status = result.checks.find(check => check.name === 'status');
  assert.match(status.detail, /commit:abc1234/);
  assert.ok(result.checks.some(check => check.name === 'liveness' && check.path === '/api/live'));
  assert.ok(result.checks.some(check => check.name === 'devlog' && check.path === '/devlog/'));
  assert.ok(calls.length >= 14);
  for (const call of calls) {
    assert.equal(call.options.method, 'GET', 'acceptance never mutates the live origin');
    assert.ok(call.path.startsWith('/'));
  }
});

test('a database outage fails status, health and ready even when the origin answers 200', async () => {
  const { impl } = fakeFetch({
    '/api/status': {
      ok: false, status: 'degraded', commit: 'e09b56d',
      database: { status: 'unavailable', reachable: false },
      components: [{ id: 'database', state: 'degraded' }],
    },
    '/api/health': {
      ok: false, application: 'degraded', storage: 'unavailable', session: 'degraded',
      production_storage: { status: 'unavailable' }, presence: { status: 'ok' },
      arena: { status: 'degraded' }, survival: { status: 'ok' }, degraded_components: ['arena'],
    },
    '/api/ready': { ok: false, ready: false },
  });
  const result = await runAcceptance({ origin: ORIGIN, fetchImpl: impl });
  assert.equal(result.ok, false);
  const failed = result.checks.filter(check => !check.ok).map(check => check.name);
  assert.deepEqual(failed, ['status', 'health', 'ready']);
  const health = result.checks.find(check => check.name === 'health');
  assert.match(health.detail, /degraded:arena/);
});

test('HTTP pages and network errors are reported without throwing', async () => {
  const { impl } = fakeFetch({
    '/world': { status: 502, headers: new Map(), async text() { return 'Bad gateway'; } },
    '/api/arena/agents': new Error('connect ECONNREFUSED'),
  });
  const result = await runAcceptance({ origin: ORIGIN, fetchImpl: impl });
  assert.equal(result.ok, false);
  const world = result.checks.find(check => check.name === 'world');
  assert.equal(world.status, 502);
  assert.match(world.detail, /Bad gateway/);
  const agents = result.checks.find(check => check.name === 'canonical agents');
  assert.equal(agents.ok, false);
  assert.match(agents.detail, /request failed: Error/);
});

test('a stale build missing liveness and devlog fails even when the older endpoints answer 200', async () => {
  const notFound = { status: 404, headers: new Map(), async text() { return 'Not found'; } };
  const { impl } = fakeFetch({ '/api/live': notFound, '/devlog/': notFound });
  const result = await runAcceptance({ origin: ORIGIN, fetchImpl: impl });
  assert.equal(result.ok, false);
  assert.deepEqual(result.checks.filter(check => !check.ok).map(check => check.name), ['devlog', 'liveness']);
  assert.match(result.checks.find(check => check.name === 'liveness').detail, /stale or unhealthy build/);
});

test('expectCommit requires the deployed status commit to match', async () => {
  const matching = await runAcceptance({ origin: ORIGIN, fetchImpl: fakeFetch().impl, expectCommit: 'abc1234' });
  assert.equal(matching.ok, true);
  const stale = await runAcceptance({ origin: ORIGIN, fetchImpl: fakeFetch().impl, expectCommit: 'def5678' });
  assert.equal(stale.ok, false);
  assert.deepEqual(stale.checks.filter(check => !check.ok).map(check => check.name), ['status']);
  const status = stale.checks.find(check => check.name === 'status');
  assert.match(status.detail, /wrong build/);
  assert.match(status.detail, /expected def5678/);
  await assert.rejects(() => runAcceptance({ origin: ORIGIN, fetchImpl: fakeFetch().impl, expectCommit: 'not-a-sha' }), /Expected commit/);
});

test('the origin must be an HTTPS origin without a path', async () => {
  await assert.rejects(() => runAcceptance({ origin: 'https://acceptance.test/path' }), /must not include a path/);
  await assert.rejects(() => runAcceptance({ origin: 'http://acceptance.test' }), /must be HTTPS/);
  await assert.rejects(() => runAcceptance({ origin: 'not a url' }), /absolute URL/);
  const loopback = await runAcceptance({
    origin: 'http://127.0.0.1:3999',
    fetchImpl: async url => ({ status: 200, headers: new Map(), async text() { return new URL(url).pathname === '/api/arena/agents' ? JSON.stringify({ agents: Array(20).fill({}) }) : JSON.stringify({ ok: true, status: 'operational', database: { status: 'ok', reachable: true }, components: [{ id: 'database', state: 'operational' }], application: 'ready', storage: 'ok', session: 'ready', production_storage: { status: 'ok' }, presence: { status: 'ok' }, arena: { status: 'ok' }, survival: { status: 'ok' }, ready: true }); } }),
  });
  assert.equal(loopback.origin, 'http://127.0.0.1:3999');
});
