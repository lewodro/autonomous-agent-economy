/**
 * Credential-safe PostgreSQL diagnostics.
 *
 * The command checks configuration, DNS, TCP reachability, PostgreSQL
 * authentication/handshake and a SELECT 1 query, in that order. It reports
 * structured safe codes with distinct exit codes and never writes the
 * connection string, credentials, host names, driver messages or SQL to
 * output.
 */
import net from 'node:net';
import dns from 'node:dns/promises';

export const DIAGNOSTIC_EXIT_CODES = Object.freeze({
  ok: 0,
  configuration: 2,
  dns: 3,
  tcp: 4,
  postgres: 5,
  query: 6,
});

const SAFE_TOKEN = /^[A-Z0-9_]{1,64}$/;
const DEFAULT_TIMEOUT_MS = 5_000;

function integerOption(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

function safeToken(value, fallback) {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : fallback;
}

function classifyPostgresError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === '28P01' || code === '28000') return 'POSTGRES_AUTH_FAILED';
  if (code === '3D000') return 'POSTGRES_DATABASE_MISSING';
  if (code === '42501') return 'POSTGRES_PERMISSION_DENIED';
  if (code === '57P03' || code === '57P01' || code === '57P02') return 'POSTGRES_NOT_ACCEPTING_CONNECTIONS';
  if (code === '53300' || code === '53301') return 'POSTGRES_TOO_MANY_CONNECTIONS';
  if (/CERT|TLS|SSL/i.test(code) || /certificate|ssl|tls/i.test(String(error?.message || ''))) return 'POSTGRES_TLS_FAILED';
  return 'POSTGRES_CONNECT_FAILED';
}

export function parseDatabaseTarget(databaseUrl) {
  if (typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
    return {ok: false, code: 'DATABASE_URL_MISSING'};
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return {ok: false, code: 'DATABASE_URL_INVALID'};
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return {ok: false, code: 'DATABASE_URL_INVALID'};
  if (!parsed.hostname) return {ok: false, code: 'DATABASE_URL_INVALID'};
  const port = parsed.port === '' ? 5432 : Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return {ok: false, code: 'DATABASE_PORT_INVALID'};
  const ssl = /sslmode=require|render\.com/.test(databaseUrl) ? {rejectUnauthorized: false} : undefined;
  const database = parsed.pathname && parsed.pathname !== '/' ? decodeURIComponent(parsed.pathname.slice(1)) : '';
  return {
    ok: true,
    hostname: parsed.hostname,
    port,
    database,
    ssl,
    target: {host: parsed.hostname, port, database, ssl: Boolean(ssl)},
  };
}

function defaultTcpConnect({addresses, port, timeoutMs}) {
  return new Promise((resolve, reject) => {
    let index = 0;
    let lastError = null;
    const tryNext = () => {
      if (index >= addresses.length) {
        reject(lastError || Object.assign(new Error('No addresses'), {code: 'EHOSTUNREACH'}));
        return;
      }
      const entry = addresses[index++];
      const socket = net.createConnection({host: entry.address, port});
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        socket.removeAllListeners();
        socket.destroy();
        if (error) { lastError = error; tryNext(); }
        else resolve();
      };
      socket.setTimeout(timeoutMs, () => finish(Object.assign(new Error('TCP connect timed out'), {code: 'ETIMEDOUT'})));
      socket.once('connect', () => finish(null));
      socket.once('error', error => finish(error));
    };
    tryNext();
  });
}

async function defaultDnsLookup(hostname) {
  const resolved = await dns.lookup(hostname, {all: true, verbatim: true});
  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw Object.assign(new Error('DNS lookup returned no addresses'), {code: 'ENOTFOUND'});
  }
  return resolved.map(entry => ({address: entry.address, family: entry.family}));
}

async function defaultCreateClient({connectionString, ssl, timeoutMs}) {
  const pg = await import('pg');
  const Client = pg.Client || pg.default?.Client;
  if (!Client) throw Object.assign(new Error('pg Client unavailable'), {code: 'PG_CLIENT_MISSING'});
  const config = {
    connectionString,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
    statement_timeout: timeoutMs,
    ...(ssl ? {ssl} : {}),
  };
  return new Client(config);
}

function bounded(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('Operation timed out'), {code: 'ETIMEDOUT'})), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

export async function runDatabaseDiagnostics({
  databaseUrl = process.env.DATABASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => Date.now(),
  dnsLookup = defaultDnsLookup,
  tcpConnect = defaultTcpConnect,
  createClient = defaultCreateClient,
} = {}) {
  const timeout = integerOption(timeoutMs, DEFAULT_TIMEOUT_MS, 100, 120_000);
  const checkedAt = new Date(now()).toISOString();
  const checks = [];
  const result = (ok, code, exitCode, extra = {}) => ({
    ok,
    code: ok ? null : code,
    exit_code: exitCode,
    checked_at: checkedAt,
    timeout_ms: timeout,
    checks,
    ...extra,
  });
  const step = async (name, exitGroup, operation) => {
    const startedAt = now();
    try {
      const value = await operation();
      checks.push({step: name, ok: true, code: null, latency_ms: Math.max(0, now() - startedAt)});
      return {ok: true, value};
    } catch (error) {
      const code = typeof error?.diagnosticCode === 'string' && SAFE_TOKEN.test(error.diagnosticCode)
        ? error.diagnosticCode
        : typeof error?.code === 'string' && SAFE_TOKEN.test(error.code)
          ? error.code
          : `${name.toUpperCase()}_FAILED`;
      checks.push({step: name, ok: false, code, latency_ms: Math.max(0, now() - startedAt)});
      return {ok: false, code, exitCode: DIAGNOSTIC_EXIT_CODES[exitGroup]};
    }
  };

  const config = parseDatabaseTarget(databaseUrl);
  if (!config.ok) {
    checks.push({step: 'configuration', ok: false, code: config.code, latency_ms: 0});
    return result(false, config.code, DIAGNOSTIC_EXIT_CODES.configuration);
  }
  checks.push({step: 'configuration', ok: true, code: null, latency_ms: 0});
  const target = config.target;

  let addresses;
  const dnsStep = await step('dns', 'dns', async () => {
    if (net.isIP(config.hostname)) return [{address: config.hostname, family: net.isIP(config.hostname)}];
    try {
      return await bounded(dnsLookup(config.hostname), timeout);
    } catch (error) {
      throw Object.assign(new Error('DNS lookup failed'), {diagnosticCode: 'DNS_LOOKUP_FAILED', cause: error});
    }
  });
  if (!dnsStep.ok) return result(false, dnsStep.code, dnsStep.exitCode, {target});
  addresses = dnsStep.value;

  const tcpStep = await step('tcp', 'tcp', async () => {
    try {
      await bounded(tcpConnect({addresses, port: config.port, hostname: config.hostname, timeoutMs: timeout}), timeout + 250);
      return true;
    } catch (error) {
      const cause = safeToken(error?.code, 'CONNECT_FAILED');
      throw Object.assign(new Error('TCP connection failed'), {diagnosticCode: `TCP_${cause}`});
    }
  });
  if (!tcpStep.ok) return result(false, tcpStep.code, tcpStep.exitCode, {target});

  let client = null;
  const postgresStep = await step('postgres_auth', 'postgres', async () => {
    try {
      client = await bounded(createClient({connectionString: databaseUrl, ssl: config.ssl, timeoutMs: timeout}), timeout);
      await bounded(client.connect(), timeout);
      return true;
    } catch (error) {
      await Promise.resolve(client?.end?.()).catch(() => {});
      client = null;
      throw Object.assign(new Error('PostgreSQL connection failed'), {diagnosticCode: classifyPostgresError(error)});
    }
  });
  if (!postgresStep.ok) {
    if (client) await Promise.resolve(client.end?.()).catch(() => {});
    return result(false, postgresStep.code, postgresStep.exitCode, {target});
  }

  let queryResult;
  try {
    const queryStep = await step('select_1', 'query', async () => {
      try {
        const response = await bounded(client.query('select 1 as ok'), timeout);
        const row = response?.rows?.[0];
        if (!row || Number(row.ok) !== 1) throw Object.assign(new Error('Unexpected SELECT 1 result'), {code: 'SELECT_1_UNEXPECTED'});
        return true;
      } catch (error) {
        throw Object.assign(new Error('SELECT 1 failed'), {diagnosticCode: 'SELECT_1_FAILED'});
      }
    });
    queryResult = queryStep;
  } finally {
    await Promise.resolve(client?.end?.()).catch(() => {});
  }
  if (!queryResult.ok) return result(false, queryResult.code, queryResult.exitCode, {target});
  return result(true, null, DIAGNOSTIC_EXIT_CODES.ok, {target});
}
