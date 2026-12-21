#!/usr/bin/env node
/**
 * Reproducible Last Seat load harness.
 *
 *   node scripts/perf/harness.js --scenario idle
 *   node scripts/perf/harness.js --scenario sse-fanout --viewers 50 --players 10 --seconds 20
 *   node scripts/perf/harness.js --scenario compound --players 4 --seconds 20
 *   node scripts/perf/harness.js --scenario mixed --viewers 50 --players 20 --seconds 20
 *
 * Every run uses an isolated temporary data directory, synthetic visitor
 * cookies, simulated credits and no hosted inference. The server is spawned
 * with scripts/perf/instrument.js preloaded, so the reported numbers are
 * measured from the process rather than estimated.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MB = 1024 * 1024;

function parseArgs(argv) {
  const args = { scenario: 'idle', players: 10, viewers: 20, seconds: 15, cooldown: 5, port: null, json: false, databaseUrl: null, gcMs: 0 };
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    const take = () => argv[++index];
    if (value === '--scenario') args.scenario = take();
    else if (value === '--players') args.players = Number(take());
    else if (value === '--viewers') args.viewers = Number(take());
    else if (value === '--seconds') args.seconds = Number(take());
    else if (value === '--cooldown') args.cooldown = Number(take());
    else if (value === '--port') args.port = Number(take());
    else if (value === '--json') args.json = true;
    else if (value === '--database-url') args.databaseUrl = take();
    else if (value === '--gc-ms') args.gcMs = Number(take());
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!Number.isFinite(args.seconds) || args.seconds < 1) throw new Error('--seconds must be at least 1');
  if (!Number.isFinite(args.players) || args.players < 0 || args.players > 40) throw new Error('--players must be 0-40');
  if (!Number.isFinite(args.viewers) || args.viewers < 0 || args.viewers > 100) throw new Error('--viewers must be 0-100');
  return args;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort(start) {
  const { createServer } = await import('node:net');
  for (let port = start; port < start + 25; port++) {
    const available = await new Promise(resolve => {
      const probe = createServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (available) return port;
  }
  throw new Error('No free port found');
}

class Recorder {
  constructor() { this.samples = []; }
  add(value) { if (Number.isFinite(value)) this.samples.push(value); }
  percentile(fraction) {
    if (!this.samples.length) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
    return sorted[index];
  }
  summary() {
    if (!this.samples.length) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const sum = sorted.reduce((total, value) => total + value, 0);
    return {
      count: sorted.length,
      mean: Number((sum / sorted.length).toFixed(2)),
      p50: Number(this.percentile(0.5).toFixed(2)),
      p95: Number(this.percentile(0.95).toFixed(2)),
      p99: Number(this.percentile(0.99).toFixed(2)),
      max: Number(sorted.at(-1).toFixed(2)),
    };
  }
}

function cookieHeader(response) {
  const raw = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie');
  return raw ? raw.split(';')[0] : null;
}

/** One synthetic anonymous browser: signed visitor cookie plus a world actor. */
class WorldClient {
  constructor(base, label) { this.base = base; this.label = label; this.cookie = null; this.sequence = 0; this.position = { x: 200 + (label % 17) * 13, y: 220 + (label % 13) * 11 }; }
  async request(method, route, body) {
    const headers = { 'content-type': 'application/json' };
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(this.base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = cookieHeader(response);
    if (set) this.cookie = set;
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) throw Object.assign(new Error(`${route} -> ${response.status} ${text.slice(0, 120)}`), { status: response.status, data });
    return data;
  }
  join() { return this.request('POST', '/api/worlds/main/presence/join', { position: this.position, avatar: 'visitor_starter', direction: 'down', activity: 'Performance harness' }); }
  heartbeat() { return this.request('POST', '/api/worlds/main/presence/heartbeat', { activity: 'Performance harness' }); }
  move(direction) {
    const step = 4;
    if (direction === 'right') this.position.x = Math.min(4000, this.position.x + step);
    if (direction === 'left') this.position.x = Math.max(-2000, this.position.x - step);
    if (direction === 'down') this.position.y = Math.min(2800, this.position.y + step);
    if (direction === 'up') this.position.y = Math.max(-2500, this.position.y - step);
    return this.request('POST', '/api/worlds/main/presence/move', { position: { ...this.position }, direction, animation_state: 'walk' });
  }
  leave() { return this.joined ? this.request('POST', '/api/worlds/main/presence/leave', {}) : Promise.resolve(); }
}

/** Read-only SSE consumer; counts messages instead of buffering the stream. */
class SseViewer {
  constructor(base, label) { this.base = base; this.label = label; this.messages = 0; this.bytes = 0; this.byType = {}; this.error = null; }
  async connect() {
    this.controller = new AbortController();
    const response = await fetch(`${this.base}/api/worlds/main/presence/events`, { headers: { accept: 'text/event-stream' }, signal: this.controller.signal });
    if (!response.ok || !response.body) throw new Error(`SSE ${response.status}`);
    this.reader = response.body.getReader();
    this.pump = this.#read();
  }
  async #read() {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await this.reader.read();
        if (done) break;
        this.bytes += value.length;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const chunk = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (!chunk.trim()) continue;
          this.messages++;
          const type = /^event: (.+)$/m.exec(chunk)?.[1] || 'message';
          this.byType[type] = (this.byType[type] || 0) + 1;
        }
      }
    } catch (error) {
      if (error.name !== 'AbortError') this.error = error.message;
    }
  }
  close() { this.controller?.abort(); }
}

async function waitForHealth(base, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch { /* still starting */ }
    await sleep(100);
  }
  throw new Error('Server did not become healthy in time');
}

async function startServer(args, temp) {
  const port = args.port || await freePort(20000 + Math.floor(Math.random() * 20000));
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  for (const key of ['DATABASE_URL', 'NODE_ENV', 'RENDER', 'PORT', 'MATCHES_DIR', 'PERF_METRICS_FILE']) delete env[key];
  if (args.databaseUrl) env.DATABASE_URL = args.databaseUrl;
  Object.assign(env, {
    MATCHES_DIR: path.join(temp, 'data'),
    PORT: String(port),
    HOST_SESSION_SECRET: 'perf-harness-session-secret-0123456789abcdef',
    PERF_METRICS_FILE: path.join(temp, 'metrics.jsonl'),
    ...(args.databaseUrl ? { PERF_DB_METRICS_FILE: path.join(temp, 'db-metrics.jsonl') } : {}),
    PERF_METRICS_INTERVAL_MS: '500',
    PERF_SCENARIO: args.scenario,
    ...(args.gcMs ? { PERF_GC_MS: String(args.gcMs) } : {}),
    MARKET_RESEARCH_AUTO_MS: '0',
    MARKET_QUOTE_REFRESH_MS: '0',
    ENABLE_PUBLIC_MODEL_INFERENCE: 'false',
    WORLD_SOL_PAYOUTS_ENABLED: '0',
  });
  const child = spawn(process.execPath, [...(args.gcMs ? ['--expose-gc'] : []), '--import', path.join(root, 'scripts/perf/instrument.js'), 'server.js'], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  await waitForHealth(base).catch(async error => {
    child.kill('SIGKILL');
    await exited;
    throw new Error(`${error.message}\n--- server output ---\n${output.slice(-4000)}`);
  });
  return { child, base, port, exited, output: () => output };
}

async function stopServer(server) {
  if (server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  const timeout = sleep(15_000).then(() => 'timeout');
  const result = await Promise.race([server.exited, timeout]);
  if (result === 'timeout') server.child.kill('SIGKILL');
}

async function runScenario(args, ctx) {
  const { base, latencies } = ctx;
  const players = [];
  const viewers = [];
  const timers = [];
  const errors = [];

  const guarded = async (label, task) => {
    try { return await task(); }
    catch (error) { errors.push(`${label}: ${error.message}`); return null; }
  };

  if (args.scenario === 'idle') {
    // Nothing to drive: measure an otherwise empty server.
  } else if (['presence', 'sse-fanout', 'mixed'].includes(args.scenario)) {
    for (let index = 0; index < args.players; index++) {
      const client = new WorldClient(base, index);
      await guarded(`join ${index}`, () => client.join().then(result => { client.joined = true; return result; }));
      players.push(client);
    }
    for (let index = 0; index < args.viewers; index++) {
      const viewer = new SseViewer(base, index);
      await guarded(`viewer ${index}`, () => viewer.connect());
      viewers.push(viewer);
    }
    if (args.scenario !== 'presence') {
      // Ten moves per second per player stays inside the server's movement credit.
      const moveTimer = setInterval(() => {
        const direction = ['right', 'down', 'left', 'up'][Math.floor(Date.now() / 1000) % 4];
        for (const client of players) {
          const started = performance.now();
          client.move(direction).then(() => latencies.presence.add(performance.now() - started), () => {});
        }
      }, 100);
      timers.push(moveTimer);
    } else {
      const heartbeat = setInterval(() => { for (const client of players) client.heartbeat().catch(() => {}); }, 1_100);
      timers.push(heartbeat);
    }
  } else if (args.scenario === 'compound') {
    const capacity = 12;
    const count = Math.max(1, Math.min(capacity, args.players));
    for (let index = 0; index < count; index++) {
      const client = new WorldClient(base, index);
      await guarded(`compound join ${index}`, () => client.request('POST', '/api/compound/join', { name: `PerfBot ${index}`, avatar: 'visitor_starter' }));
      players.push(client);
    }
    await guarded('compound start', () => players[0]?.request('POST', '/api/compound/start', {}));
    const inputTimer = setInterval(() => {
      const directions = [
        { right: true }, { down: true }, { left: true }, { up: true },
      ];
      const direction = directions[Math.floor(Date.now() / 250) % directions.length];
      for (const client of players) {
        const started = performance.now();
        client.request('POST', '/api/compound/input', { ...direction, sequence: ++client.sequence, stream_id: `perf-${client.label}` })
          .then(() => latencies.presence.add(performance.now() - started), () => {});
      }
    }, 100);
    timers.push(inputTimer);
  } else {
    throw new Error(`Unknown scenario: ${args.scenario}`);
  }

  // Keep a small control-plane request going so HTTP latency is sampled even
  // when a scenario has no clients.
  const healthTimer = setInterval(() => {
    const started = performance.now();
    fetch(`${base}/api/health`).then(() => latencies.health.add(performance.now() - started), () => {});
  }, 500);
  timers.push(healthTimer);

  const measureStart = Date.now();
  await sleep(args.seconds * 1000);
  const measureEnd = Date.now();
  for (const timer of timers) clearInterval(timer);

  const sseTotals = {
    viewers: viewers.length,
    messages: viewers.reduce((sum, viewer) => sum + viewer.messages, 0),
    bytes: viewers.reduce((sum, viewer) => sum + viewer.bytes, 0),
    errors: viewers.filter(viewer => viewer.error).length,
  };
  for (const viewer of viewers) viewer.close();
  for (const client of players) await guarded('leave', () => client.leave());
  await Promise.allSettled(viewers.map(viewer => viewer.pump));

  return { measureStart, measureEnd, players: players.length, viewers: viewers.length, sseTotals, errors };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function summarizeMetrics(rows, window) {
  const within = rows.filter(row => row.at >= window.measureStart && row.at <= window.measureEnd);
  const after = rows.filter(row => row.at > window.measureEnd);
  const column = key => within.map(row => row[key]).filter(Number.isFinite);
  const delay = key => within.map(row => row.event_loop_delay_ms?.[key]).filter(Number.isFinite);
  const startup = rows[0] || {};
  return {
    samples: within.length,
    startup_rss_mb: startup.rss_bytes ? Number((startup.rss_bytes / MB).toFixed(1)) : null,
    rss_median_mb: Number(((median(column('rss_bytes')) || 0) / MB).toFixed(1)),
    rss_max_mb: Number((Math.max(0, ...column('rss_bytes')) / MB).toFixed(1)),
    heap_median_mb: Number(((median(column('heap_used_bytes')) || 0) / MB).toFixed(1)),
    heap_max_mb: Number((Math.max(0, ...column('heap_used_bytes')) / MB).toFixed(1)),
    cpu_fraction_mean: Number((column('cpu_fraction').reduce((sum, value) => sum + value, 0) / Math.max(1, column('cpu_fraction').length)).toFixed(4)),
    cpu_fraction_median: Number((median(column('cpu_fraction')) || 0).toFixed(4)),
    cpu_fraction_max: Number(Math.max(0, ...column('cpu_fraction')).toFixed(4)),
    event_loop_delay_mean_ms: Number((median(delay('mean')) || 0).toFixed(2)),
    event_loop_delay_p99_max_ms: Number(Math.max(0, ...delay('p99')).toFixed(2)),
    event_loop_delay_max_ms: Number(Math.max(0, ...delay('max')).toFixed(2)),
    event_loop_utilization_median: Number((median(column('event_loop_utilization')) || 0).toFixed(4)),
    handles_median: median(column('handles')),
    rss_after_cooldown_mb: after.length ? Number((after.at(-1).rss_bytes / MB).toFixed(1)) : null,
    heap_after_cooldown_mb: after.length ? Number((after.at(-1).heap_used_bytes / MB).toFixed(1)) : null,
  };
}

function renderReport(report) {
  const lines = [
    `## ${report.scenario}`,
    '',
    `load: ${report.players} world players, ${report.viewers} SSE viewers, ${report.seconds}s measured`,
    '',
    '| metric | value |',
    '| --- | --- |',
    `| startup RSS | ${report.metrics.startup_rss_mb} MB |`,
    `| RSS median / max | ${report.metrics.rss_median_mb} / ${report.metrics.rss_max_mb} MB |`,
    `| heap median / max | ${report.metrics.heap_median_mb} / ${report.metrics.heap_max_mb} MB |`,
    `| CPU mean / max (of one core) | ${(report.metrics.cpu_fraction_mean * 100).toFixed(1)}% / ${(report.metrics.cpu_fraction_max * 100).toFixed(1)}% |`,
    `| event-loop delay mean / p99 max | ${report.metrics.event_loop_delay_mean_ms} / ${report.metrics.event_loop_delay_p99_max_ms} ms |`,
    `| event-loop utilization median | ${(report.metrics.event_loop_utilization_median * 100).toFixed(1)}% |`,
    `| active handles median | ${report.metrics.handles_median} |`,
    `| RSS after ${report.cooldown}s cooldown | ${report.metrics.rss_after_cooldown_mb} MB |`,
    `| HTTP health p50 / p95 / p99 | ${fmt(report.latency.health, ['p50', 'p95', 'p99'])} ms |`,
    `| HTTP presence p50 / p95 / p99 | ${fmt(report.latency.presence, ['p50', 'p95', 'p99'])} ms |`,
    `| SSE messages / bytes | ${report.sse.messages} / ${report.sse.bytes} |`,
    `| scenario errors | ${report.errors.length} |`,
    ...(report.database ? [`| database statements | ${report.database.total} (${(report.database.total / (report.seconds + report.cooldown)).toFixed(2)}/s) |`, `| database max pool clients | ${report.database.max_pool_clients} |`] : []),
  ];
  if (report.errors.length) lines.push('', ...report.errors.slice(0, 8).map(error => `- ${error}`));
  return lines.join('\n');
}

function fmt(summary, keys) {
  if (!summary) return 'n/a';
  return keys.map(key => summary[key]).join(' / ');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/perf/harness.js [--scenario idle|presence|sse-fanout|compound|mixed] [--players N] [--viewers N] [--seconds N] [--cooldown N] [--port N] [--json]');
    return;
  }
  const temp = await mkdtemp(path.join(os.tmpdir(), 'lastseat-perf-'));
  const latencies = { health: new Recorder(), presence: new Recorder() };
  let server = null;
  try {
    server = await startServer(args, temp);
    const port = server.port;
    const result = await runScenario(args, { base: server.base, latencies });
    // Cooldown: clients are gone; retained memory would show up here.
    await sleep(args.cooldown * 1000);
    await stopServer(server);
    server = null;
    const raw = await readFile(path.join(temp, 'metrics.jsonl'), 'utf8').catch(() => '');
    const rows = raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
    const databaseRaw = await readFile(path.join(temp, 'db-metrics.jsonl'), 'utf8').catch(() => '');
    const database = databaseRaw.split('\n').filter(Boolean).map(line => JSON.parse(line)).at(-1) || null;
    const report = {
      scenario: args.scenario,
      seconds: args.seconds,
      cooldown: args.cooldown,
      players: result.players,
      viewers: result.viewers,
      port,
      metrics: summarizeMetrics(rows, result),
      latency: { health: latencies.health.summary(), presence: latencies.presence.summary() },
      sse: result.sseTotals,
      database,
      errors: result.errors,
    };
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else console.log(renderReport(report));
  } finally {
    if (server) await stopServer(server);
    await rm(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
