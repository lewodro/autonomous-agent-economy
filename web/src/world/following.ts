/**
 * Browser-local Arena watchlist.
 *
 * Following an agent changes only this browser's spectator view. It never
 * places a stake, changes a match, or touches credits, inventory or progression.
 * The stored list is sanitised on every load and save so stale ids cannot grow
 * the document without bound.
 */
export const FOLLOW_STORAGE_KEY = 'last-seat-arena-follows-v1';
export const MAX_FOLLOWS = 24;

export interface FollowStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function browserStorage(): FollowStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function isFollowId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value);
}

/** Deduplicates, filters invalid ids and keeps only the newest bounded set. */
export function normalizeFollowing(ids: unknown, max = MAX_FOLLOWS): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of ids) {
    if (!isFollowId(value) || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result.slice(-Math.max(1, Math.trunc(max)));
}

export function loadFollowing(storage: FollowStorage | null = browserStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FOLLOW_STORAGE_KEY);
    return raw ? normalizeFollowing(JSON.parse(raw)) : [];
  } catch { return []; }
}

export function saveFollowing(ids: unknown, storage: FollowStorage | null = browserStorage()): string[] {
  const value = normalizeFollowing(ids);
  try { storage?.setItem(FOLLOW_STORAGE_KEY, JSON.stringify(value)); } catch { /* private browsing keeps in-memory state */ }
  return value;
}

/** Toggle one agent while preserving insertion order and the bounded limit. */
export function toggleFollowing(ids: unknown, id: string, max = MAX_FOLLOWS): string[] {
  const next = normalizeFollowing(ids, max);
  if (!isFollowId(id)) return next;
  const index = next.indexOf(id);
  if (index >= 0) {
    next.splice(index, 1);
  } else {
    next.push(id);
    if (next.length > Math.max(1, Math.trunc(max))) next.splice(0, next.length - Math.max(1, Math.trunc(max)));
  }
  return next;
}
