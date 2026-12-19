/**
 * Serialized dirty-state persister with retry for small in-memory documents.
 *
 * These services mutate their in-memory state first and then save the whole
 * document. If PostgreSQL is unreachable the caller still receives the error,
 * but the mutated document stays in memory: without a retry it would only be
 * written by the next unrelated save, and a process restart before that loses
 * the write. The persister keeps the failed state marked dirty, retries it on
 * a bounded timer and reports degraded health until a save succeeds.
 *
 * `flush()` lets idempotent retry paths (same chat nonce, same match id, same
 * scouting report) refuse to report success while the state they are answering
 * from is still unpersisted.
 */

const SAFE_CODE = /^[A-Z0-9_]{1,64}$/;

function errorCode(error) {
  if (typeof error?.code === 'string' && SAFE_CODE.test(error.code)) return error.code;
  if (typeof error?.name === 'string' && SAFE_CODE.test(error.name)) return error.name;
  return 'UNKNOWN';
}

export function createDirtyPersister({
  save,
  event = 'state_save_failed',
  logger = console,
  retryMs = 2_000,
  onFailure = null,
  now = () => Date.now(),
} = {}) {
  if (typeof save !== 'function') throw new Error('A save function is required');
  const retryDelay = Number.isFinite(retryMs) && retryMs >= 1 ? Math.floor(retryMs) : 2_000;
  let queue = Promise.resolve();
  let timer = null;
  let dirty = false;
  let stopped = false;
  let failures = 0;
  let lastErrorCode = null;
  let queued = 0;
  let requested = 0;
  let saved = 0;
  let pendingSince = null;

  const scheduleRetry = () => {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (stopped || !dirty) return;
      write().catch(() => {});
    }, retryDelay);
    timer.unref?.();
  };

  function write() {
    if (stopped) {
      return Promise.reject(Object.assign(new Error('Persistence is closed'), { code: 'PERSISTENCE_CLOSED' }));
    }
    const version = ++requested;
    queued += 1;
    if (!dirty) pendingSince = now();
    dirty = true;
    const task = queue.then(() => save());
    queue = task.then(
      () => {
        saved = Math.max(saved, version);
        queued -= 1;
        if (queued === 0 && saved >= requested) {
          dirty = false;
          pendingSince = null;
          failures = 0;
          lastErrorCode = null;
          if (timer) clearTimeout(timer);
          timer = null;
        }
      },
      error => {
        queued -= 1;
        failures += 1;
        lastErrorCode = errorCode(error);
        const info = { event, code: lastErrorCode, attempt: failures, retry_in_ms: retryDelay };
        if (typeof onFailure === 'function') {
          try { onFailure(info); } catch { /* reporting never breaks persistence */ }
        } else {
          logger?.error?.(JSON.stringify(info));
        }
        scheduleRetry();
      },
    );
    return task;
  }

  /** Persist pending state before reporting success; a no-op when already clean. */
  async function flush() {
    if (!dirty) return;
    await write();
  }

  function status() {
    return dirty
      ? { status: failures > 0 || now() - pendingSince >= retryDelay ? 'degraded' : 'ok', pending: true, error: lastErrorCode, failures }
      : { status: 'ok', pending: false, error: null, failures: 0 };
  }

  /** Stop future retries and wait for saves that were already queued. */
  async function close() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    await queue.catch(() => {});
  }

  return {
    write,
    flush,
    status,
    close,
    get dirty() { return dirty; },
  };
}
