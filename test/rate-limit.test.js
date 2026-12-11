import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyedSlidingWindowLimiter, SlidingWindowLimiter } from '../service/rate-limit.js';

test('creation limiter admits a bounded window and recovers after expiry', () => {
  const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(limiter.allow(1000), true);
  assert.equal(limiter.allow(1100), true);
  assert.equal(limiter.allow(1200), false);
  assert.equal(limiter.allow(2000), true);
  assert.equal(limiter.allow(2001), false);
});

test('creation limiter rejects nonsensical policies', () => {
  assert.throws(() => new SlidingWindowLimiter({ limit: 0, windowMs: 1000 }));
  assert.throws(() => new SlidingWindowLimiter({ limit: 1, windowMs: 1 }));
});

test('keyed limiter isolates identities, expires windows and bounds stored keys', () => {
  const limiter = new KeyedSlidingWindowLimiter({ limit: 2, windowMs: 1000, maxKeys: 2 });
  assert.equal(limiter.allow('a', 1000), true);
  assert.equal(limiter.allow('b', 1000), true);
  assert.equal(limiter.allow('a', 1100), true);
  assert.equal(limiter.allow('a', 1200), false);
  assert.equal(limiter.allow('c', 1200), false, 'a new key beyond maxKeys is refused');
  assert.equal(limiter.allow('a', 2101), true, 'the expired window is pruned');
  assert.equal(limiter.allow('c', 2101), true);
  assert.throws(() => limiter.allow('', 2101));
});
