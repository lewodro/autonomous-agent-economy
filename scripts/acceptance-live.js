#!/usr/bin/env node
/**
 * Read-only acceptance check for the live Last Seat origin.
 *
 * Terminal only: no browser automation. Every request is a GET (plus one HEAD
 * fallback) and nothing is created, changed or deleted. It fails when the
 * public site is not actually serving a healthy, database-backed application -
 * an HTTP 200 alone is not enough.
 *
 * Usage:
 *   npm run accept:live
 *   npm run accept:live -- --expect-commit "$(git rev-parse HEAD)"
 *   node scripts/acceptance-live.js --origin https://lastseat.ing
 *   node scripts/acceptance-live.js --json
 */
import { pathToFileURL } from 'node:url';

const DEFAULT_ORIGIN = 'https://lastseat.ing';

function parseOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Origin must be an absolute URL'); }
  if (url.origin !== value.replace(/\/$/, '')) throw new Error('Origin must not include a path, query or fragment');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('Origin must be HTTPS (HTTP is allowed only for loopback)');
  }
  return url.origin;
}

async function get(fetchImpl, origin, path, timeoutMs) {
  const response = await fetchImpl(`${origin}${path}`, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'application/json, text/html;q=0.9, */*;q=0.8', 'user-agent': 'last-seat-acceptance/1.0' },
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML or plain text */ }
  return { status: response.status, headers: response.headers, text, json };
}

function detail(entry) {
  const { json } = entry;
  if (!json || typeof json !== 'object') return entry.status === 200 ? '200' : `${entry.status} ${entry.text.slice(0, 120).replace(/\s+/g, ' ')}`;
  if (json.application || json.status || json.ok !== undefined) {
    const parts = [`${entry.status}`, json.status ?? (json.ok === true ? 'ok' : 'not-ok')];
    if (json.application) parts.push(`application:${json.application}`);
    if (json.storage) parts.push(`storage:${json.storage}`);
    if (json.database?.status) parts.push(`database:${json.database.status}`);
    if (Array.isArray(json.degraded_components) && json.degraded_components.length) parts.push(`degraded:${json.degraded_components.join(',')}`);
    return parts.join(' · ');
  }
  if (Array.isArray(json.agents)) return `${entry.status} · ${json.agents.length} agents`;
  if (Array.isArray(json.markets)) return `${entry.status} · ${json.markets.length} markets`;
  return `${entry.status}`;
}

/**
 * Runs the acceptance matrix and returns a machine-readable result.
 * `checks` is ordered; the first failure does not stop the rest.
 */
export async function runAcceptance({ origin = DEFAULT_ORIGIN, fetchImpl = fetch, timeoutMs = 15_000, expectCommit = null } = {}) {
  const base = parseOrigin(origin);
  const timeout = Math.max(1_000, Math.min(120_000, Number(timeoutMs) || 15_000));
  const expectedCommit = expectCommit ? String(expectCommit).trim().toLowerCase() : null;
  if (expectedCommit !== null && !/^[0-9a-f]{7,40}$/.test(expectedCommit)) throw new Error('Expected commit must be a 7-40 character hexadecimal SHA');
  const checks = [];
  const record = (name, path, ok, entry, note = null) => {
    checks.push({ name, path, ok, status: entry?.status ?? null, detail: note || (entry ? detail(entry) : 'no response') });
  };

  const request = async (name, path) => {
    try { return { name, path, entry: await get(fetchImpl, base, path, timeout) }; }
    catch (error) { return { name, path, error }; }
  };

  // Pages, liveness and discovery are required before any deeper check is
  // meaningful. /api/live and /devlog/ also catch a stale deployed build:
  // the old pixel-arena release answers 200 on /, /world and /api/health
  // while both of these paths are still 404.
  for (const [name, path] of [['home', '/'], ['world', '/world'], ['arena', '/arena'], ['devlog', '/devlog/'], ['robots', '/robots.txt']]) {
    const { entry, error } = await request(name, path);
    record(name, path, !error && entry.status === 200, entry, error ? `request failed: ${error.name || 'Error'}` : null);
  }

  const live = await request('liveness', '/api/live');
  if (live.error) record('liveness', '/api/live', false, null, `request failed: ${live.error.name || 'Error'}`);
  else {
    const body = live.entry.json || {};
    const ok = live.entry.status === 200 && body.ok === true && body.live === true;
    record('liveness', '/api/live', ok, live.entry, ok ? detail(live.entry) : `stale or unhealthy build · ${detail(live.entry)}`);
  }

  const status = await request('status', '/api/status');
  if (status.error) record('status', '/api/status', false, null, `request failed: ${status.error.name || 'Error'}`);
  else {
    const body = status.entry.json || {};
    const database = body.database || {};
    const component = Array.isArray(body.components) ? body.components.find(item => item?.id === 'database') : null;
    const commit = String(body.commit || '').toLowerCase();
    const commitOk = !expectedCommit || (commit.length >= 7 && commit.startsWith(expectedCommit));
    const ok = status.entry.status === 200 && body.ok === true && body.status === 'operational'
      && database.status === 'ok' && database.reachable === true && component?.state === 'operational' && commitOk;
    const commitNote = `commit:${body.commit || 'unknown'}${expectedCommit && !commitOk ? ` (expected ${expectedCommit})` : ''}`;
    record('status', '/api/status', ok, status.entry,
      ok ? `${detail(status.entry)} · ${commitNote}` : `${commitOk ? 'degraded' : 'wrong build'} · ${detail(status.entry)} · ${commitNote}`);
  }

  const health = await request('health', '/api/health');
  if (health.error) record('health', '/api/health', false, null, `request failed: ${health.error.name || 'Error'}`);
  else {
    const body = health.entry.json || {};
    const ok = health.entry.status === 200 && body.ok === true && body.application === 'ready'
      && body.storage === 'ok' && body.session === 'ready'
      && body.production_storage?.status === 'ok'
      && body.presence?.status === 'ok' && body.arena?.status === 'ok' && body.survival?.status === 'ok';
    record('health', '/api/health', ok, health.entry);
  }

  const ready = await request('ready', '/api/ready');
  if (ready.error) record('ready', '/api/ready', false, null, `request failed: ${ready.error.name || 'Error'}`);
  else record('ready', '/api/ready', ready.entry.status === 200 && ready.entry.json?.ready === true, ready.entry);

  const agents = await request('canonical agents', '/api/arena/agents');
  record('canonical agents', '/api/arena/agents', !agents.error && agents.entry.status === 200 && agents.entry.json?.agents?.length === 20, agents.entry, agents.error ? `request failed: ${agents.error.name || 'Error'}` : null);

  for (const [name, path] of [
    ['survival', '/api/survival/current'],
    ['external agents', '/api/external-agents/capabilities'],
    ['market research', '/api/market-research/snapshot'],
    ['economy', '/api/economy/public'],
  ]) {
    const { entry, error } = await request(name, path);
    record(name, path, !error && entry.status === 200, entry, error ? `request failed: ${error.name || 'Error'}` : null);
  }

  return { ok: checks.every(check => check.ok), origin: base, checked_at: new Date().toISOString(), checks };
}

function usage() {
  return `Last Seat live acceptance (read-only)\n\n  node scripts/acceptance-live.js [--origin URL] [--expect-commit SHA] [--json] [--timeout MS]\n\nDefaults to ${DEFAULT_ORIGIN}. Exits 0 only when every check passes.`;
}

async function main(argv) {
  const options = { origin: DEFAULT_ORIGIN, json: false, timeoutMs: 15_000, expectCommit: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--origin') options.origin = argv[++index];
    else if (arg === '--expect-commit') options.expectCommit = argv[++index];
    else if (arg === '--json') options.json = true;
    else if (arg === '--timeout') options.timeoutMs = Number(argv[++index]);
    else if (arg === '--help' || arg === '-h') { console.log(usage()); return 0; }
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const result = await runAcceptance(options);
  if (options.json) console.log(JSON.stringify(result));
  else {
    console.log(`Last Seat live acceptance · ${result.origin}`);
    for (const check of result.checks) console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name.padEnd(16)} ${check.path.padEnd(34)} ${check.detail}`);
    const failed = result.checks.filter(check => !check.ok).length;
    console.log(failed ? `\n${failed} of ${result.checks.length} checks failed` : `\nAll ${result.checks.length} checks passed`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(JSON.stringify({ ok: false, error: error?.message || 'Acceptance failed' }));
    process.exitCode = 2;
  });
}
