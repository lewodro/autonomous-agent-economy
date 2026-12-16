import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  isTransientStartupDatabaseError, startupRetryConfig, waitForDatabase, withStartupRetry,
} from '../service/startup-retry.js';
import { DurableStateDatabase } from '../service/durable-state.js';

const refused = () => Object.assign(new Error('connect ECONNREFUSED 10.14.176.22:5432'), { code: 'ECONNREFUSED' });

function recorder() {
  const lines = [];
  const logger = { log: line => lines.push(['log', JSON.parse(line)]), error: line => lines.push(['error', JSON.parse(line)]) };
  return { logger, lines };
}

test('transient connection refusal is retried with backoff and startup recovers', async () => {
  const { logger, lines } = recorder();
  const delays = [];
  let calls = 0;
  let clock = 1_000;
  const result = await withStartupRetry('durable_database', async () => {
    calls += 1;
    if (calls < 4) throw refused();
    return 'ok';
  }, {
    config: { attempts: 6, baseDelayMs: 100, maxDelayMs: 300, budgetMs: 10_000 },
    logger,
    sleep: async ms => { delays.push(ms); clock += ms; },
    now: () => clock,
  });
  assert.deepEqual(result, { result: 'ok', attempts: 4 });
  assert.deepEqual(delays, [100, 200, 300]);
  const retries = lines.filter(([level, event]) => level === 'error' && event.event === 'startup_database_retry');
  assert.equal(retries.length, 3);
  for (const [, event] of retries) {
    assert.equal(event.phase, 'durable_database');
    assert.equal(event.code, 'ECONNREFUSED');
    assert.equal(event.retryable, true);
    assert.equal(event.max_attempts, 6);
    assert.doesNotMatch(JSON.stringify(event), /postgres:\/\/|password|10\.14\.176\.22/);
  }
  assert.deepEqual(lines.at(-1), ['log', { event: 'startup_database_recovered', phase: 'durable_database', attempt: 4, elapsed_ms: 600 }]);
});

test('persistent refusal still fails closed after the attempt budget', async () => {
  const { logger, lines } = recorder();
  let clock = 0;
  const error = await withStartupRetry('durable_database', async () => { throw refused(); }, {
    config: { attempts: 4, baseDelayMs: 1_000, maxDelayMs: 8_000, budgetMs: 60_000 },
    logger,
    sleep: async ms => { clock += ms; },
    now: () => clock,
  }).then(() => null, caught => caught);
  assert.ok(error);
  assert.equal(error.code, 'ECONNREFUSED');
  assert.equal(error.startupAttempts, 4);
  assert.deepEqual(lines.at(-1), ['error', {
    event: 'startup_database_failed', phase: 'durable_database', attempt: 4, max_attempts: 4,
    code: 'ECONNREFUSED', retryable: true, elapsed_ms: 7_000,
  }]);
});

test('the retry budget bounds wall-clock waiting even with many attempts', async () => {
  const { logger } = recorder();
  let clock = 0;
  const slept = [];
  const error = await withStartupRetry('durable_database', async () => { throw refused(); }, {
    config: { attempts: 30, baseDelayMs: 1_000, maxDelayMs: 8_000, budgetMs: 3_500 },
    logger,
    sleep: async ms => { slept.push(ms); clock += ms; },
    now: () => clock,
  }).then(() => null, caught => caught);
  assert.equal(error.startupAttempts, 3);
  assert.deepEqual(slept, [1_000, 2_000]);
  assert.ok(clock <= 3_500);
});

test('non-transient database errors are not retried', async () => {
  for (const code of ['28P01', '3D000', '42P01', '42501']) {
    const { logger, lines } = recorder();
    let calls = 0;
    const failure = Object.assign(new Error('permanent database error'), { code });
    assert.equal(isTransientStartupDatabaseError(failure), false);
    const error = await withStartupRetry('durable_database', async () => { calls += 1; throw failure; }, {
      config: { attempts: 6, baseDelayMs: 1, maxDelayMs: 1, budgetMs: 10_000 },
      logger,
      now: () => 0,
      sleep: async () => { throw new Error('must not sleep'); },
    }).then(() => null, caught => caught);
    assert.equal(error, failure);
    assert.equal(calls, 1);
    assert.equal(error.startupAttempts, 1);
    assert.deepEqual(lines.at(-1)[1], {
      event: 'startup_database_failed', phase: 'durable_database', attempt: 1, max_attempts: 6,
      code, retryable: false, elapsed_ms: 0,
    });
  }
});

test('startup transient classes and wrapped refusal errors are recognised', () => {
  for (const code of ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', '57P03', '57P01', '08006', '53300']) {
    assert.equal(isTransientStartupDatabaseError(Object.assign(new Error('x'), { code })), true, code);
  }
  const wrapped = new AggregateError([Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })], 'connect failed');
  assert.equal(isTransientStartupDatabaseError(wrapped), true);
  assert.equal(isTransientStartupDatabaseError(new Error('syntax error at or near "creat"')), false);
  assert.equal(isTransientStartupDatabaseError(null), false);
});

test('startup gate retries the shared pool and durable recovery opens once reachable', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'startup-retry-'));
  try {
    let reachable = false;
    const pool = {
      queries: 0,
      async query(sql) {
        this.queries += 1;
        if (sql === 'select 1') {
          if (!reachable) throw refused();
          return { rows: [{ '?column?': 1 }] };
        }
        if (!reachable) throw refused();
        return { rows: [] };
      },
    };
    const db = new DurableStateDatabase({ directory, pool });
    const { logger } = recorder();
    const gate = await waitForDatabase(pool, {
      config: { attempts: 5, baseDelayMs: 10, maxDelayMs: 20, budgetMs: 1_000 },
      logger,
      sleep: async () => { reachable = true; },
      now: () => 0,
    });
    assert.equal(gate.attempts, 2);
    await withStartupRetry('durable_database', () => db.open(), {
      config: { attempts: 3, baseDelayMs: 10, maxDelayMs: 20, budgetMs: 1_000 },
      logger,
      sleep: async () => {},
      now: () => 0,
    });
    assert.ok(pool.queries >= 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('retry configuration defaults stay bounded and tolerate operator overrides', () => {
  assert.deepEqual(startupRetryConfig({}), { attempts: 6, baseDelayMs: 1_000, maxDelayMs: 8_000, budgetMs: 45_000 });
  assert.deepEqual(startupRetryConfig({
    STARTUP_DB_RETRY_ATTEMPTS: '99', STARTUP_DB_RETRY_BASE_MS: '-5',
    STARTUP_DB_RETRY_MAX_MS: 'nope', STARTUP_DB_RETRY_BUDGET_MS: '60000',
  }), { attempts: 30, baseDelayMs: 0, maxDelayMs: 8_000, budgetMs: 60_000 });
});
