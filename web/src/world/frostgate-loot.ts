/**
 * Frostgate cave loot is deliberately browser-local. The mountain is a
 * self-contained expedition, so opening a chest must never mint server economy
 * items, change the treasury or touch wallet state. This mirrors the existing
 * discovery storage: a tiny, validated localStorage record that survives a
 * reload and ignores edited or stale data.
 */
import { ICE_CAVES, type CaveChest } from './frostgate.js';

export const LOOT_STORAGE_KEY = 'agent-world-frostgate-loot-v1';

export interface LootState {
  /** Chest ids already opened, in the order they were found. */
  chests: string[];
  /** Cave ids the visitor has entered, in the order they were found. */
  caves: string[];
  /** Local collectible counts keyed by the shared 12×12 item icon id. */
  items: Record<string, number>;
}

/** Human labels are shared by the satchel HUD and the chest toast. */
export const FROSTGATE_LOOT_LABELS: Readonly<Record<string, string>> = (() => {
  const labels: Record<string, string> = {};
  for (const cave of ICE_CAVES) for (const chest of cave.interior.chests) {
    for (const drop of chest.loot) labels[drop.item] = drop.label;
  }
  return labels;
})();
/** Stable HUD order: first appearance in the authored caves. */
export const FROSTGATE_LOOT_ORDER: readonly string[] = Object.keys(FROSTGATE_LOOT_LABELS);
const KNOWN_ITEMS = new Set(FROSTGATE_LOOT_ORDER);
const KNOWN_CHESTS = new Set(ICE_CAVES.flatMap(cave => cave.interior.chests.map(chest => chest.id)));
const KNOWN_CAVES = new Set(ICE_CAVES.map(cave => cave.id));
const MAX_COUNT = 999;

export function emptyLoot(): LootState {
  return { chests: [], caves: [], items: {} };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Only authored chests and loot ids survive; counts are clamped integers. */
export function parseLootState(value: unknown): LootState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyLoot();
  const record = value as { chests?: unknown; caves?: unknown; items?: unknown };
  const chests: string[] = [];
  if (Array.isArray(record.chests)) {
    for (const id of record.chests) {
      if (typeof id === 'string' && KNOWN_CHESTS.has(id) && !chests.includes(id)) chests.push(id);
    }
  }
  const caves: string[] = [];
  if (Array.isArray(record.caves)) {
    for (const id of record.caves) {
      if (typeof id === 'string' && KNOWN_CAVES.has(id) && !caves.includes(id)) caves.push(id);
    }
  }
  const items: Record<string, number> = {};
  if (record.items && typeof record.items === 'object' && !Array.isArray(record.items)) {
    for (const [item, count] of Object.entries(record.items as Record<string, unknown>)) {
      if (!KNOWN_ITEMS.has(item) || typeof count !== 'number' || !Number.isFinite(count)) continue;
      const amount = Math.max(0, Math.min(MAX_COUNT, Math.floor(count)));
      if (amount > 0) items[item] = amount;
    }
  }
  return { chests, caves, items };
}

export function loadLoot(storage: StorageLike | null = browserStorage()): LootState {
  if (!storage) return emptyLoot();
  try {
    const raw = storage.getItem(LOOT_STORAGE_KEY);
    return raw ? parseLootState(JSON.parse(raw)) : emptyLoot();
  } catch {
    return emptyLoot();
  }
}

export function saveLoot(state: LootState, storage: StorageLike | null = browserStorage()): LootState {
  const value = parseLootState(state);
  try {
    storage?.setItem(LOOT_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private browsing can reject writes; the in-memory satchel still works.
  }
  return value;
}

export interface ChestOpening {
  state: LootState;
  opened: boolean;
  drops: readonly { item: string; label: string; amount: number }[];
}

/** Opening the same chest twice is a no-op, even across two tabs. */
export function applyChestLoot(state: LootState, chest: CaveChest): ChestOpening {
  if (state.chests.includes(chest.id)) return { state, opened: false, drops: [] };
  const items: Record<string, number> = { ...state.items };
  for (const drop of chest.loot) {
    items[drop.item] = Math.min(MAX_COUNT, (items[drop.item] ?? 0) + drop.amount);
  }
  return {
    state: { chests: [...state.chests, chest.id], caves: state.caves, items },
    opened: true,
    drops: chest.loot,
  };
}

/** Remember a cave the first time it is entered, even if no chest is opened. */
export function markCaveVisited(state: LootState, caveId: string): LootState {
  if (!KNOWN_CAVES.has(caveId) || state.caves.includes(caveId)) return state;
  return { chests: state.chests, caves: [...state.caves, caveId], items: state.items };
}

export function visitedCaves(state: LootState): number {
  return state.caves.length;
}

export function lootTotal(state: LootState): number {
  return Object.values(state.items).reduce((total, amount) => total + amount, 0);
}

export function lootEntries(state: LootState): Array<{ item: string; label: string; amount: number }> {
  return FROSTGATE_LOOT_ORDER
    .filter(item => (state.items[item] ?? 0) > 0)
    .map(item => ({ item, label: FROSTGATE_LOOT_LABELS[item] ?? item, amount: state.items[item] ?? 0 }));
}

export function openedChests(state: LootState): number {
  return state.chests.length;
}
