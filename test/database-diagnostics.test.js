import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  DIAGNOSTIC_EXIT_CODES, parseDatabaseTarget, runDatabaseDiagnostics,
} from '../service/database-diagnostics.js';

const runFile = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/db-diagnostics.js', import.meta.url));
const options = {timeout: 5_000};
const scriptOptions = {timeout: 10_000, cwd: fileURLToPath(new URL('../', import.meta.url))};

async function runCli(env) {
  try {
    const {stdout, stderr} = await runFile(process.execPath, [cli], {env: {...process.env, ...env}, ...scriptOptions});
    return {code: 0, stdout, stderr};
  } catch (error) {
    return {code: error.code, stdout: error.stdout, stderr: error.stderr};
  }
}

test('diagnostics parse targets without exposing credentials', () => {
  assert.deepEqual(parseDatabaseTarget(''), {ok: false, code: 'DATABASE_URL_MISSING'});
  assert.deepEqual(parseDatabaseTarget('not a url'), {ok: false, code: 'DATABASE_URL_INVALID'});
  assert.deepEqual(parseDatabaseTarget('https://user:pass@example.test/db'), {ok: false, code: 'DATABASE_URL_INVALID'});
  const parsed = parseDatabaseTarget('postgresql://user:secret@db.internal:6543/app?sslmode=require');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.target, {host: 'db.internal', port: 6543, database: 'app', ssl: true});
  assert.doesNotMatch(JSON.stringify(parsed), /secret|user:/);
});

test('diagnostics report distinct config, DNS, TCP, PostgreSQL and query failures safely', async () => {
  const url = 'postgresql://user:super-secret@db.internal:5432/app';
  const base = {
    databaseUrl: url, timeoutMs: 200,
    dnsLookup: async () => [{address: '127.0.0.1', family: 4}],
    tcpConnect: async () => true,
    createClient: async () => ({
      connect: async () => {},
      query: async () => ({rows: [{ok: 1}]}),
      end: async () => {},
    }),
  };

  const missing = await runDatabaseDiagnostics({...base, databaseUrl: undefined});
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'DATABASE_URL_MISSING');
  assert.equal(missing.exit_code, DIAGNOSTIC_EXIT_CODES.configuration);
  assert.deepEqual(missing.checks.map(check => check.step), ['configuration']);

  const dnsFailure = await runDatabaseDiagnostics({...base, dnsLookup: async () => { throw Object.assign(new Error('secret host'), {code: 'ENOTFOUND'}); }});
  assert.equal(dnsFailure.ok, false);
  assert.equal(dnsFailure.code, 'DNS_LOOKUP_FAILED');
  assert.equal(dnsFailure.exit_code, DIAGNOSTIC_EXIT_CODES.dns);
  assert.equal(dnsFailure.checks.at(-1).step, 'dns');

  const tcpFailure = await runDatabaseDiagnostics({...base, tcpConnect: async () => { throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.5'), {code: 'ECONNREFUSED'}); }});
  assert.equal(tcpFailure.ok, false);
  assert.equal(tcpFailure.code, 'TCP_ECONNREFUSED');
  assert.equal(tcpFailure.exit_code, DIAGNOSTIC_EXIT_CODES.tcp);
  assert.equal(tcpFailure.checks.at(-1).step, 'tcp');

  const authFailure = await runDatabaseDiagnostics({...base, createClient: async () => ({
    connect: async () => { throw Object.assign(new Error('password authentication failed for user "user"'), {code: '28P01'}); },
    query: async () => ({rows: [{ok: 1}]}), end: async () => {},
  })});
  assert.equal(authFailure.ok, false);
  assert.equal(authFailure.code, 'POSTGRES_AUTH_FAILED');
  assert.equal(authFailure.exit_code, DIAGNOSTIC_EXIT_CODES.postgres);
  assert.equal(authFailure.checks.at(-1).step, 'postgres_auth');

  const queryFailure = await runDatabaseDiagnostics({...base, createClient: async () => ({
    connect: async () => {},
    query: async () => { throw Object.assign(new Error('permission denied for table secret'), {code: '42501'}); },
    end: async () => {},
  })});
  assert.equal(queryFailure.ok, false);
  assert.equal(queryFailure.code, 'SELECT_1_FAILED');
  assert.equal(queryFailure.exit_code, DIAGNOSTIC_EXIT_CODES.query);
  assert.equal(queryFailure.checks.at(-1).step, 'select_1');

  for (const result of [missing, dnsFailure, tcpFailure, authFailure, queryFailure]) {
    const output = JSON.stringify(result);
    assert.doesNotMatch(output, /super-secret|postgresql:\/\/|password authentication|permission denied|10\.0\.0\.5|secret host/);
    assert.ok(result.checks.every(check => check.code === null || /^[A-Z0-9_]{1,64}$/.test(check.code)));
  }
});

test('diagnostics succeed only after SELECT 1 and close the client', async () => {
  let connected = false, queried = false, ended = false;
  const result = await runDatabaseDiagnostics({
    databaseUrl: 'postgresql://user:pw@localhost/app', timeoutMs: 200,
    dnsLookup: async () => [{address: '127.0.0.1', family: 4}],
    tcpConnect: async () => true,
    createClient: async () => ({
      connect: async () => { connected = true; },
      query: async sql => { assert.equal(sql, 'select 1 as ok'); queried = true; return {rows: [{ok: 1}]}; },
      end: async () => { ended = true; },
    }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, null);
  assert.equal(result.exit_code, 0);
  assert.equal(connected && queried && ended, true);
  assert.deepEqual(result.checks.map(check => check.step), ['configuration', 'dns', 'tcp', 'postgres_auth', 'select_1']);
  assert.doesNotMatch(JSON.stringify(result), /user:pw|postgresql:\/\//);
});

test('the diagnostics CLI exits with distinct safe codes and never echoes the connection URL', async () => {
  const missing = await runCli({DATABASE_URL: ''});
  assert.equal(missing.code, 2);
  assert.equal(JSON.parse(missing.stdout).code, 'DATABASE_URL_MISSING');

  const invalid = await runCli({DATABASE_URL: 'postgresql://user:super-secret@'});
  assert.equal(invalid.code, 2);
  assert.equal(JSON.parse(invalid.stdout).code, 'DATABASE_URL_INVALID');
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /super-secret/);

  const refused = await runCli({DATABASE_URL: 'postgresql://user:super-secret@127.0.0.1:1/app', DB_DIAGNOSTICS_TIMEOUT_MS: '1000'});
  assert.equal(refused.code, 4);
  const body = JSON.parse(refused.stdout);
  assert.equal(body.ok, false);
  assert.equal(body.exit_code, 4);
  assert.equal(body.checks.at(-1).step, 'tcp');
  assert.match(body.checks.at(-1).code, /^TCP_/);
  assert.doesNotMatch(refused.stdout + refused.stderr, /super-secret|postgresql:\/\//);
});
