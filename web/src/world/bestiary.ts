/**
 * Visitor-local bestiary. The cave page records each monster kind it renders,
 * and the plaza diary reads the same browser storage. Only authored kinds are
 * accepted, so edited storage cannot invent creatures.
 */
export interface CaveCreature {
  kind: string; label: string; note: string;
}

export const CAVE_CREATURES: ReadonlyArray<CaveCreature> = [
  { kind: 'bat', label: 'Cave bat', note: 'Fast, erratic flyers that swarm anyone who lingers near the ceiling.' },
  { kind: 'crawler', label: 'Stone crawler', note: 'Low, armoured scavengers that pick their way across the cave floor.' },
  { kind: 'stone', label: 'Stone sentinel', note: 'Slow, heavy constructs that guard the deeper passages.' },
  { kind: 'grizzly', label: 'Cave grizzly', note: 'A broad, territorial beast that owns the darkest chambers.' },
];

const KNOWN = new Set(CAVE_CREATURES.map(creature => creature.kind));
const STORAGE_KEY = 'agent-world-bestiary-v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function creatureLabel(kind: string): string {
  return CAVE_CREATURES.find(creature => creature.kind === kind)?.label || 'Unknown creature';
}

export function parseBestiary(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !KNOWN.has(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function loadBestiary(storage: StorageLike | null = browserStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? parseBestiary(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveBestiary(kinds: Iterable<string>, storage: StorageLike | null = browserStorage()): string[] {
  const value = parseBestiary([...kinds]);
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private browsing can reject writes; the in-memory list still works.
  }
  return value;
}

/** Records a creature kind. Returns true only the first time it is seen. */
export function recordCreature(kind: string, storage: StorageLike | null = browserStorage()): boolean {
  if (!KNOWN.has(kind)) return false;
  const current = loadBestiary(storage);
  if (current.includes(kind)) return false;
  saveBestiary([...current, kind], storage);
  return true;
}
