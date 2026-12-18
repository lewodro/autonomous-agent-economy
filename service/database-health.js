/**
 * Readiness probe for the shared PostgreSQL pool.
 *
 * Public health, readiness and status endpoints must never claim persistence is
 * operational when PostgreSQL is refusing connections. The probe is bounded,
 * cached, single-flight and exposes only a safe error class/code - never a
 * connection string, hostname, SQL text or driver message.
 */

const SAFE_CODE = /^[A-Z0-9_]{1,64}$/;

export function safeDatabaseErrorCode(error) {
  if (typeof error?.code === 'string' && SAFE_CODE.test(error.code)) return error.code;
  if (typeof error?.name === 'string' && SAFE_CODE.test(error.name)) return error.name;
  return 'DATABASE_UNAVAILABLE';
}

function integerOption(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

export function createDatabaseHealth({
  pool = null,
  mode = pool ? 'postgres' : 'json',
  timeoutMs = 2_000,
  cacheMs = 3_000,
  failureCacheMs = 5_000,
  now = () => Date.now(),
  probe = null,
} = {}) {
  if (!['postgres', 'json'].includes(mode)) throw new Error('Database health mode must be postgres or json');
  const timeout = integerOption(timeoutMs, 2_000, 50, 30_000);
  const successTtl = integerOption(cacheMs, 3_000, 0, 60_000);
  const failureTtl = integerOption(failureCacheMs, 5_000, 0, 60_000);
  let cached = null;
  let cachedAt = 0;
  let inflight = null;

  const result = ({ ok, code, checkedAt, latencyMs }) => ({
    mode,
    ok,
    status: ok ? 'ok' : 'unavailable',
    reachable: mode === 'postgres' ? ok : null,
    checked_at: new Date(checkedAt).toISOString(),
    latency_ms: latencyMs,
    code: ok ? null : code,
    timeout_ms: timeout,
  });

  async function runProbe() {
    const startedAt = now();
    if (mode === 'json') {
      return result({ ok: true, code: null, checkedAt: startedAt, latencyMs: 0 });
    }
    if (typeof probe !== 'function' && !pool) {
      return result({ ok: false, code: 'DATABASE_POOL_MISSING', checkedAt: startedAt, latencyMs: 0 });
    }
    const execute = probe || (() => pool.query('select 1'));
    let timer;
    try {
      const timeoutOutcome = new Promise(resolve => {
        // Keep the timeout referenced: it is the only guarantee that a hung
        // probe resolves instead of letting the event loop drain first.
        timer = setTimeout(() => resolve({ timedOut: true }), timeout);
      });
      const outcome = await Promise.race([
        Promise.resolve()
          .then(execute)
          .then(() => ({ ok: true }), error => ({ ok: false, error })),
        timeoutOutcome,
      ]);
      const elapsed = Math.max(0, now() - startedAt);
      if (outcome?.timedOut) return result({ ok: false, code: 'DATABASE_PROBE_TIMEOUT', checkedAt: now(), latencyMs: elapsed });
      if (outcome?.ok) return result({ ok: true, code: null, checkedAt: now(), latencyMs: elapsed });
      return result({ ok: false, code: safeDatabaseErrorCode(outcome?.error), checkedAt: now(), latencyMs: elapsed });
    } catch (error) {
      return result({ ok: false, code: safeDatabaseErrorCode(error), checkedAt: now(), latencyMs: Math.max(0, now() - startedAt) });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function check() {
    const at = now();
    if (cached) {
      const ttl = cached.ok ? successTtl : failureTtl;
      if (at - cachedAt < ttl) return cached;
    }
    if (!inflight) {
      inflight = runProbe()
        .then(value => {
          cached = value;
          cachedAt = now();
          return value;
        })
        .finally(() => { inflight = null; });
    }
    return inflight;
  }

  return {
    mode,
    timeoutMs: timeout,
    probe: check,
    cached: () => cached,
    invalidate() { cached = null; cachedAt = 0; },
  };
}

/**
 * Public projection of a probe result. The probe result is already safe, but
 * this helper guarantees no driver error object or connection detail can leak
 * into an HTTP response.
 */
export function databaseHealthView(health) {
  const value = health?.ok === true
    ? health
    : {
        mode: health?.mode || 'json',
        ok: false,
        status: 'unavailable',
        reachable: health?.mode === 'postgres' ? false : null,
        checked_at: health?.checked_at || new Date(0).toISOString(),
        latency_ms: Number.isFinite(health?.latency_ms) ? health.latency_ms : null,
        code: typeof health?.code === 'string' && SAFE_CODE.test(health.code) ? health.code : 'DATABASE_UNAVAILABLE',
        timeout_ms: Number.isFinite(health?.timeout_ms) ? health.timeout_ms : null,
      };
  return {
    mode: value.mode,
    ok: value.ok === true,
    status: value.ok === true ? 'ok' : 'unavailable',
    reachable: value.mode === 'postgres' ? value.ok === true : null,
    checked_at: value.checked_at,
    latency_ms: value.latency_ms,
    code: value.ok === true ? null : value.code,
    timeout_ms: value.timeout_ms,
  };
}
