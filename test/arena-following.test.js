import test from 'node:test';
import assert from 'node:assert/strict';
import { FOLLOW_STORAGE_KEY, MAX_FOLLOWS, isFollowId, loadFollowing, normalizeFollowing, saveFollowing, toggleFollowing } from '../web/dist/world/following.js';

function storage(initial = {}) {
  const saved = new Map(Object.entries(initial));
  return {
    getItem: key => (saved.has(key) ? saved.get(key) : null),
    setItem: (key, value) => saved.set(key, String(value)),
    value: key => saved.get(key),
  };
}

test('watchlist starts empty and follows are browser-local', () => {
  assert.deepEqual(loadFollowing(null), []);
  const local = storage();
  assert.deepEqual(loadFollowing(local), []);
  assert.deepEqual(saveFollowing(['agent-1', 'agent-2'], local), ['agent-1', 'agent-2']);
  assert.deepEqual(loadFollowing(local), ['agent-1', 'agent-2']);
  assert.equal(local.value(FOLLOW_STORAGE_KEY), '["agent-1","agent-2"]');
});

test('toggle follows and unfollows while keeping insertion order without duplicates', () => {
  let ids = [];
  ids = toggleFollowing(ids, 'agent-2');
  ids = toggleFollowing(ids, 'agent-1');
  assert.deepEqual(ids, ['agent-2', 'agent-1']);
  ids = toggleFollowing(ids, 'agent-2');
  assert.deepEqual(ids, ['agent-1']);
  ids = toggleFollowing(ids, 'agent-2');
  assert.deepEqual(ids, ['agent-1', 'agent-2']);
  ids = toggleFollowing(ids, 'agent-1');
  assert.deepEqual(ids, ['agent-2']);
  assert.deepEqual(toggleFollowing(ids, 'agent-2'), []);
});

test('watchlist is bounded, deduplicated and rejects unsafe ids', () => {
  const ids = Array.from({ length: MAX_FOLLOWS + 5 }, (_, index) => `agent-${index + 1}`);
  const bounded = normalizeFollowing([...ids, 'agent-1']);
  assert.equal(bounded.length, MAX_FOLLOWS);
  assert.equal(bounded.at(-1), `agent-${MAX_FOLLOWS + 5}`);
  assert.deepEqual(normalizeFollowing(['agent-1', 'agent-1', '', '__proto__', 'bad id', null, 7]), ['agent-1']);
  assert.equal(isFollowId('agent-1'), true);
  assert.equal(isFollowId('__proto__'), false);
  assert.equal(isFollowId('../secret'), false);
  assert.equal(isFollowId('agent-'.repeat(20)), false);
  assert.deepEqual(toggleFollowing([], '__proto__'), []);
});

test('malformed or unavailable storage never breaks the Arena', () => {
  assert.deepEqual(loadFollowing(storage({ [FOLLOW_STORAGE_KEY]: '{not json' })), []);
  assert.deepEqual(loadFollowing(storage({ [FOLLOW_STORAGE_KEY]: '{"agent-1":true}' })), []);
  assert.deepEqual(loadFollowing(storage({ [FOLLOW_STORAGE_KEY]: '["agent-1","bad id"]' })), ['agent-1']);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.deepEqual(loadFollowing(broken), []);
  assert.deepEqual(saveFollowing(['agent-1'], broken), ['agent-1']);
});
