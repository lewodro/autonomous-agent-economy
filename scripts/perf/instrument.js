/**
 * Optional preload for performance runs: `node --import ./scripts/perf/instrument.js server.js`.
 *
 * It only records what Node already exposes (RSS/heap, CPU usage, event-loop
 * delay and utilization, active handles/requests) once per interval to a JSONL
 * file. Nothing is enabled unless PERF_METRICS_FILE is set, so a normal server
 * start is untouched.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const file = process.env.PERF_METRICS_FILE;
if (file) {
  mkdirSync(path.dirname(file), { recursive: true });  const intervalMs = Math.max(200, Number(process.env.PERF_METRICS_INTERVAL_MS) || 1000);
  const scenario = process.env.PERF_SCENARIO || 'unlabeled';
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();

  let lastCpu = process.cpuUsage();
  let lastAt = Date.now();
  let stopped = false;

  const activeCounts = () => {
    try {
      return {
        handles: process._getActiveHandles?.().length ?? null,
        requests: process._getActiveRequests?.().length ?? null,
      };
    } catch {
      return { handles: null, requests: null };
    }
  };

  const sample = () => {
    if (stopped) return;
    const now = Date.now();
    const wallMs = Math.max(1, now - lastAt);
    const cpu = process.cpuUsage(lastCpu);
    lastCpu = process.cpuUsage();
    lastAt = now;
    const memory = process.memoryUsage();
    const utilization = performance.eventLoopUtilization();
    const elapsed = histogram.count ? histogram.mean : 0;
    const row = {
      at: now,
      scenario,
      wall_ms: wallMs,
      cpu_user_ms: Math.round(cpu.user / 1000),
      cpu_system_ms: Math.round(cpu.system / 1000),
      cpu_fraction: Number((((cpu.user + cpu.system) / 1000) / wallMs).toFixed(4)),
      event_loop_utilization: Number(utilization.utilization.toFixed(4)),
      event_loop_delay_ms: {
        mean: Number((elapsed / 1e6).toFixed(2)),
        max: Number((histogram.max / 1e6).toFixed(2)),
        p99: Number((histogram.percentile(99) / 1e6).toFixed(2)),
      },
      rss_bytes: memory.rss,
      heap_used_bytes: memory.heapUsed,
      heap_total_bytes: memory.heapTotal,
      external_bytes: memory.external,
      array_buffers_bytes: memory.arrayBuffers,
      ...activeCounts(),
    };
    histogram.reset();
    try {
      appendFileSync(file, `${JSON.stringify(row)}\n`);
    } catch {
      // Measurement must never take the server down.
    }
  };

  const timer = setInterval(sample, intervalMs);
  timer.unref();
  const gcMs = Number(process.env.PERF_GC_MS) || 0;
  const gcTimer = gcMs > 0 && typeof global.gc === 'function' ? setInterval(() => { try { global.gc(); } catch { /* best effort */ } }, gcMs) : null;
  gcTimer?.unref();
  const stop = () => {
    if (stopped) return;
    sample();
    stopped = true;
    clearInterval(timer);
    if (gcTimer) clearInterval(gcTimer);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('exit', stop);
}

/**
 * Optional query accounting for database-backed runs. It wraps the shared pg
 * pool only inside the harness process; production code and SQL are unchanged.
 */
const databaseMetricsFile = process.env.PERF_DB_METRICS_FILE;
if (databaseMetricsFile) {
  const pg = await import('pg');
  const Pool = pg.Pool || pg.default?.Pool;
  const original = Pool.prototype.query;
  const statements = new Map();
  const namespaces = new Map();
  const worldRows = new Map();
  let total = 0;
  let maxClients = 0;
  const note = (text, values) => {
    total += 1;
    const sql = String(typeof text === 'string' ? text : text?.text || '').replace(/\s+/g, ' ').trim();
    const verb = sql.split(' ')[0]?.toLowerCase() || 'other';
    const table = ['durable_state', 'world_state', 'world_economy_operator_settings', 'world_revenue_events', 'world_reward_distribution']
      .find(name => sql.toLowerCase().includes(name)) || 'other';
    const summary = `${verb} ${table}`;
    statements.set(summary, (statements.get(summary) || 0) + 1);
    if (Array.isArray(values)) {
      if (verb === 'insert' && table === 'durable_state') {
        const namespace = String(values[0]);
        namespaces.set(namespace, (namespaces.get(namespace) || 0) + 1);
      }
      if (verb === 'update' && table === 'world_state') {
        const row = String(values[0]);
        worldRows.set(row, (worldRows.get(row) || 0) + 1);
      }
    }
  };
  Pool.prototype.query = function instrumentedQuery(text, values, ...rest) {
    maxClients = Math.max(maxClients, this.totalCount || 0);
    note(text, values);
    return original.call(this, text, values, ...rest);
  };
  process.once('exit', () => {
    mkdirSync(path.dirname(databaseMetricsFile), { recursive: true });
    try {
      appendFileSync(databaseMetricsFile, `${JSON.stringify({
        total,
        max_pool_clients: maxClients,
        statements: Object.fromEntries([...statements.entries()].sort((a, b) => b[1] - a[1])),
        durable_namespaces: Object.fromEntries([...namespaces.entries()].sort((a, b) => b[1] - a[1])),
        world_state_rows: Object.fromEntries([...worldRows.entries()].sort((a, b) => b[1] - a[1])),
      })}\n`);
    } catch {
      // Measurement must never take the server down.
    }
  });
}
