/** Small single-process admission guard. Multi-replica deployments need a shared limiter. */
export class SlidingWindowLimiter {
  constructor({ limit, windowMs }) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1000) throw new Error('Invalid rate-limit policy');
    this.limit = limit; this.windowMs = windowMs; this.hits = [];
  }
  allow(now = Date.now()) {
    const cutoff = now - this.windowMs;
    while (this.hits[0] !== undefined && this.hits[0] <= cutoff) this.hits.shift();
    if (this.hits.length >= this.limit) return false;
    this.hits.push(now); return true;
  }
}

/** Per-key variant used for scoped external-agent identities. Keys are bounded. */
export class KeyedSlidingWindowLimiter {
  constructor({ limit, windowMs, maxKeys = 1000, now = () => Date.now() }) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1000) throw new Error('Invalid rate-limit policy');
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) throw new Error('Invalid rate-limit key limit');
    this.limit = limit; this.windowMs = windowMs; this.maxKeys = maxKeys; this.now = now; this.windows = new Map();
  }
  allow(key, now = this.now()) {
    if (typeof key !== 'string' || !key || key.length > 96) throw new Error('Invalid rate-limit key');
    const cutoff = now - this.windowMs;
    for (const [candidate, hits] of this.windows) {
      while (hits[0] !== undefined && hits[0] <= cutoff) hits.shift();
      if (!hits.length) this.windows.delete(candidate);
    }
    let hits = this.windows.get(key);
    if (!hits) {
      if (this.windows.size >= this.maxKeys) return false;
      hits = []; this.windows.set(key, hits);
    }
    if (hits.length >= this.limit) return false;
    hits.push(now); return true;
  }
}
