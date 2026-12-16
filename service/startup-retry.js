/**
 * Bounded startup retry for the database connection gate.
 *
 * A refused TCP connection is a connection failure, not a migration or schema
 * failure: provider maintenance, a database restart or a fresh deploy can
 * briefly refuse connections before PostgreSQL is listening again. Startup
 * waits for the database with a bounded budget and structured logs, then still
 * fails closed. Persistence is never disabled, downgraded or replaced, and no
 * credentials or connection strings are logged.
 */

// Transport failures (the socket never reached PostgreSQL) and PostgreSQL
// SQLSTATE classes for the server starting up, shutting down, or temporarily
// refusing new sessions. Schema, permission and data errors are not retried.
const TRANSIENT_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE',
  'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', '08001', '08003', '08004', '08006',
  '53300', // too_many_connections (rolling deploy / pool saturation)
  '53301',
]);

export function isTransientStartupDatabaseError(error) {
  if (!error) return false;
  if (typeof error.code === 'string' && TRANSIENT_CODES.has(error.code)) return true;
  if (Array.isArray(error.errors) && error.errors.some(isTransientStartupDatabaseError)) return true;
  const message = typeof error.message === 'string' ? error.message : '';
  return /connection terminated|timeout exceeded when trying to connect|connect ECONNREFUSED/i.test(message);
}

function integerFrom(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

export function startupRetryConfig(env = process.env) {
  return {
    attempts: integerFrom(env.STARTUP_DB_RETRY_ATTEMPTS, 6, 1, 30),
    baseDelayMs: integerFrom(env.STARTUP_DB_RETRY_BASE_MS, 1_000, 0, 60_000),
    maxDelayMs: integerFrom(env.STARTUP_DB_RETRY_MAX_MS, 8_000, 0, 120_000),
    budgetMs: integerFrom(env.STARTUP_DB_RETRY_BUDGET_MS, 45_000, 0, 300_000),
  };
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function describe(error) {
  return {
    code: typeof error?.code === 'string' ? error.code : (error?.name || 'UNKNOWN'),
    retryable: isTransientStartupDatabaseError(error),
  };
}

/**
 * Run a startup database operation, retrying only transient connection
 * failures within a bounded number of attempts and a bounded wall-clock
 * budget. After the budget the original error is rethrown so the process
 * still exits non-zero instead of serving without durable state.
 */
export async function withStartupRetry(phase, operation, {
  config = startupRetryConfig(),
  logger = console,
  sleep = defaultSleep,
  now = () => Date.now(),
} = {}) {
  const startedAt = now();
  let lastError;
  for (let attempt = 1; attempt <= config.attempts; attempt += 1) {
    try {
      const result = await operation();
      if (attempt > 1) {
        logger?.log?.(JSON.stringify({ event: 'startup_database_recovered', phase, attempt, elapsed_ms: now() - startedAt }));
      }
      return { result, attempts: attempt };
    } catch (error) {
      lastError = error;
      const { code, retryable } = describe(error);
      const delay = Math.min(config.maxDelayMs, config.baseDelayMs * (2 ** (attempt - 1)));
      const elapsed = now() - startedAt;
      const exhausted = !retryable || attempt >= config.attempts || elapsed + delay > config.budgetMs;
      if (exhausted) {
        logger?.error?.(JSON.stringify({
          event: 'startup_database_failed', phase, attempt, max_attempts: config.attempts,
          code, retryable, elapsed_ms: elapsed,
        }));
        if (error && typeof error === 'object') error.startupAttempts = attempt;
        throw error;
      }
      logger?.error?.(JSON.stringify({
        event: 'startup_database_retry', phase, attempt, max_attempts: config.attempts,
        code, retryable, delay_ms: delay, elapsed_ms: elapsed,
      }));
      await sleep(delay);
    }
  }
  throw lastError;
}

/**
 * Startup gate: prove the shared pool can reach PostgreSQL before any store
 * is opened. On success the rest of the recovery sequence runs normally.
 */
export async function waitForDatabase(pool, options = {}) {
  if (!pool) return { attempts: 0, skipped: true };
  return withStartupRetry(options.phase || 'durable_database', () => pool.query('select 1'), options);
}
