/**
 * Trophy Case catalogue and progress model.
 *
 * Trophies are pure recognition: they grant no items, credits, stats or
 * gameplay advantage. Progress is reconstructed from evidence the game already
 * owns, so nothing here introduces a parallel reward economy.
 *
 * Authority is deliberately explicit:
 * - `server` trophies are earned from discovery ids the world server records.
 *   They can become eligible for an optional future claim.
 * - `local` trophies come from browser-local expeditions (Frostgate relics,
 *   duel results while public duels are not persisted). They stay in this
 *   browser and are never claim-eligible.
 */
import { DISCOVERY_SITES, type DiscoveryKind } from './explore.js';
import { FROSTGATE_LANDMARKS } from './frostgate.js';

export type TrophyRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type TrophyCategory = 'region' | 'exploration' | 'relic' | 'duel';
/** Where the evidence for a trophy can be verified. */
export type TrophyAuthority = 'server' | 'local';

export type TrophyRequirement =
  | { type: 'sites'; sites: readonly string[]; mode: 'all' | 'any' }
  | { type: 'loot'; item: string; amount: number }
  | { type: 'chests'; count: number }
  | { type: 'caves'; count: number }
  | { type: 'duels'; count: number };

export interface TrophyDefinition {
  id: string;
  name: string;
  description: string;
  rarity: TrophyRarity;
  category: TrophyCategory;
  /** Item icon id or a `trophy:` icon from trophy-art.ts. */
  icon: string;
  authority: TrophyAuthority;
  requirement: TrophyRequirement;
}

export const TROPHY_RARITIES: readonly TrophyRarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const TROPHY_RARITY_LABELS: Readonly<Record<TrophyRarity, string>> = {
  common: 'COMMON', uncommon: 'UNCOMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY',
};

const FROSTGATE_SITE_IDS: readonly string[] = ['frostgate-pass', ...FROSTGATE_LANDMARKS.map(site => site.id)];
const FROSTGATE_LOCAL_SITES: ReadonlySet<string> = new Set(FROSTGATE_LANDMARKS.map(site => site.id));

/**
 * Exploration groups cover the outer overworld only. Those sites are the ones
 * the world account persists, so a completed group stays server-authoritative.
 * Frostgate's mountain landmarks are browser-local evidence and feed the region
 * trophy instead of silently making a group permanently unclaimable.
 */
const outerSitesOf = (kind: DiscoveryKind): string[] =>
  DISCOVERY_SITES.filter(site => site.kind === kind && !FROSTGATE_LOCAL_SITES.has(site.id)).map(site => site.id);

/**
 * Ordered catalogue. Order is the display order in the case, so region
 * trophies lead, exploration sits in the middle and personal marks close it.
 */
export const TROPHY_CATALOG: readonly TrophyDefinition[] = Object.freeze([
  {
    id: 'region-frostgate', name: 'FROSTGATE', rarity: 'epic', category: 'region',
    description: 'You crossed the northern pass and the mountain let you stay.',
    icon: 'trophy:mountain', authority: 'server',
    requirement: { type: 'sites', sites: FROSTGATE_SITE_IDS, mode: 'any' },
  },
  {
    id: 'region-duskfall', name: 'DUSKFALL VERGE', rarity: 'rare', category: 'region',
    description: 'The violet road south of the city opened, and the barred gate remembered your name.',
    icon: 'trophy:gate', authority: 'server',
    requirement: { type: 'sites', sites: ['duskfall-gate'], mode: 'any' },
  },
  {
    id: 'explore-caves', name: 'DEEP DELVER', rarity: 'rare', category: 'exploration',
    description: 'Every cave mouth on the outer map has seen your lantern.',
    icon: 'crystal', authority: 'server',
    requirement: { type: 'sites', sites: outerSitesOf('cave'), mode: 'all' },
  },
  {
    id: 'explore-ruins', name: 'RUIN READER', rarity: 'rare', category: 'exploration',
    description: 'You pieced together every broken wall, quarry and watchtower on the outer map.',
    icon: 'trophy:ruin', authority: 'server',
    requirement: { type: 'sites', sites: outerSitesOf('ruin'), mode: 'all' },
  },
  {
    id: 'explore-shrines', name: 'SHRINE KEEPER', rarity: 'epic', category: 'exploration',
    description: 'Six old shrines of the outer road answered when you listened.',
    icon: 'trophy:shrine', authority: 'server',
    requirement: { type: 'sites', sites: outerSitesOf('shrine'), mode: 'all' },
  },
  {
    id: 'explore-passes', name: 'PASS WALKER', rarity: 'uncommon', category: 'exploration',
    description: 'Both the frozen north pass and the violet southern gate are on your map.',
    icon: 'trophy:compass', authority: 'server',
    requirement: { type: 'sites', sites: outerSitesOf('pass'), mode: 'all' },
  },
  {
    id: 'explore-camps', name: 'OUTER LOOP', rarity: 'uncommon', category: 'exploration',
    description: 'You rested at every fire ring around the outer road.',
    icon: 'trophy:campfire', authority: 'server',
    requirement: { type: 'sites', sites: outerSitesOf('camp'), mode: 'all' },
  },
  {
    id: 'relic-frostblade', name: 'FROSTBLADE', rarity: 'legendary', category: 'relic',
    description: 'A relic blade pulled from the deepest cache of the Glacier Maw.',
    icon: 'frostblade', authority: 'local',
    requirement: { type: 'loot', item: 'frostblade', amount: 1 },
  },
  {
    id: 'relic-crystal', name: 'RIME CRYSTAL', rarity: 'rare', category: 'relic',
    description: 'Enough cave crystal to light a small room. It hums when the wind changes.',
    icon: 'crystal', authority: 'local',
    requirement: { type: 'loot', item: 'crystal', amount: 5 },
  },
  {
    id: 'relic-caches', name: 'EIGHT CACHES', rarity: 'epic', category: 'relic',
    description: 'Every ice-cave cache opened, every scrap of the mountain carried home.',
    icon: 'trophy:chest', authority: 'local',
    requirement: { type: 'chests', count: 8 },
  },
  {
    id: 'relic-three-fires', name: 'THREE FIRES', rarity: 'rare', category: 'relic',
    description: 'You stood in all three ice caves and found the warmth in each one.',
    icon: 'trophy:brazier', authority: 'local',
    requirement: { type: 'caves', count: 3 },
  },
  {
    id: 'duel-first-blood', name: 'FIRST BLOOD', rarity: 'rare', category: 'duel',
    description: 'Your first Sword Duel victory inside the Colosseum ring.',
    icon: 'iron_sword', authority: 'local',
    requirement: { type: 'duels', count: 1 },
  },
  {
    id: 'duel-ring-veteran', name: 'RING VETERAN', rarity: 'epic', category: 'duel',
    description: 'Three qualifying Sword Duel victories. The ring knows your footwork.',
    icon: 'steel_sword', authority: 'local',
    requirement: { type: 'duels', count: 3 },
  },
]);

export const TROPHY_BY_ID: ReadonlyMap<string, TrophyDefinition> =
  new Map(TROPHY_CATALOG.map(trophy => [trophy.id, trophy]));

export function trophyById(id: string): TrophyDefinition | undefined {
  return TROPHY_BY_ID.get(id);
}

/** Evidence the game already owns. No trophy writes any of it. */
export interface TrophyEvidence {
  /** Combined browser + server discovery ids. */
  discovered: ReadonlySet<string>;
  /** Discovery ids the world account has recorded. */
  serverSites: ReadonlySet<string>;
  /** Regions whose first-visit reveal has played in this browser. */
  regionsSeen: ReadonlySet<string>;
  /** Browser-local Frostgate satchel quantities. */
  loot: Readonly<Record<string, number>>;
  chestsOpened: number;
  cavesVisited: number;
  duelWins: number;
}

export interface TrophyState {
  version: 1;
  /** Trophy id -> unlock timestamp. */
  unlocked: Record<string, number>;
  /** Finished duel ids already counted, so re-renders cannot double-award. */
  duels: string[];
}

export const TROPHY_STORAGE_KEY = 'agent-world-trophies-v1';
const DUEL_ID = /^duel-[a-f0-9-]{36}$/;
const MAX_DUELS = 100;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
export function emptyTrophyState(): TrophyState {
  return { version: 1, unlocked: {}, duels: [] };
}
/** Only authored trophy ids and valid duel ids survive a reload. */
export function parseTrophyState(value: unknown): TrophyState {
  const result = emptyTrophyState();
  if (!value || typeof value !== 'object') return result;
  const input = value as Partial<TrophyState>;
  if (input.unlocked && typeof input.unlocked === 'object') {
    for (const [id, at] of Object.entries(input.unlocked)) {
      if (!TROPHY_BY_ID.has(id)) continue;
      const stamp = Number(at);
      if (!Number.isFinite(stamp) || stamp <= 0) continue;
      result.unlocked[id] = Math.floor(stamp);
    }
  }
  if (Array.isArray(input.duels)) {
    const seen = new Set<string>();
    for (const id of input.duels) {
      if (typeof id !== 'string' || !DUEL_ID.test(id) || seen.has(id)) continue;
      seen.add(id);
      result.duels.push(id);
      if (result.duels.length >= MAX_DUELS) break;
    }
  }
  return result;
}
export function loadTrophyState(storage: StorageLike | null = browserStorage()): TrophyState {
  if (!storage) return emptyTrophyState();
  try {
    const raw = storage.getItem(TROPHY_STORAGE_KEY);
    return raw ? parseTrophyState(JSON.parse(raw)) : emptyTrophyState();
  } catch {
    return emptyTrophyState();
  }
}
export function saveTrophyState(state: TrophyState, storage: StorageLike | null = browserStorage()): TrophyState {
  const value = parseTrophyState(state);
  try {
    storage?.setItem(TROPHY_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private browsing can reject writes; the in-memory state still works.
  }
  return value;
}

function requirementMet(requirement: TrophyRequirement, evidence: TrophyEvidence): boolean {
  if (requirement.type === 'sites') {
    return requirement.mode === 'any'
      ? requirement.sites.some(id => evidence.discovered.has(id))
      : requirement.sites.every(id => evidence.discovered.has(id));
  }
  if (requirement.type === 'loot') return (evidence.loot[requirement.item] ?? 0) >= requirement.amount;
  if (requirement.type === 'chests') return evidence.chestsOpened >= requirement.count;
  if (requirement.type === 'caves') return evidence.cavesVisited >= requirement.count;
  return evidence.duelWins >= requirement.count;
}

/** Region trophies can also be earned by simply arriving for the first time. */
function regionSeen(trophy: TrophyDefinition, evidence: TrophyEvidence): boolean {
  if (trophy.id === 'region-frostgate') return evidence.regionsSeen.has('frostgate');
  if (trophy.id === 'region-duskfall') return evidence.regionsSeen.has('duskfall');
  return false;
}

export function trophyEarned(trophy: TrophyDefinition, evidence: TrophyEvidence): boolean {
  if (trophy.category === 'region' && regionSeen(trophy, evidence)) return true;
  return requirementMet(trophy.requirement, evidence);
}

/**
 * A trophy is claim-eligible only when its evidence is server-recorded. Local
 * cave relics and unpersisted duel marks are permanently excluded.
 */
export function trophyClaimable(trophy: TrophyDefinition, evidence: TrophyEvidence): boolean {
  if (trophy.authority !== 'server' || trophy.requirement.type !== 'sites') return false;
  if (!requirementMet(trophy.requirement, evidence)) return false;
  return trophy.requirement.mode === 'any'
    ? trophy.requirement.sites.some(id => evidence.serverSites.has(id))
    : trophy.requirement.sites.every(id => evidence.serverSites.has(id));
}

export interface TrophySyncResult {
  state: TrophyState;
  newlyUnlocked: TrophyDefinition[];
}
/** Adds any newly earned trophies without ever removing one. */
export function syncTrophyState(
  state: TrophyState,
  evidence: TrophyEvidence,
  now = Date.now(),
): TrophySyncResult {
  const unlocked = { ...state.unlocked };
  const newlyUnlocked: TrophyDefinition[] = [];
  for (const trophy of TROPHY_CATALOG) {
    if (unlocked[trophy.id] || !trophyEarned(trophy, evidence)) continue;
    unlocked[trophy.id] = now;
    newlyUnlocked.push(trophy);
  }
  if (!newlyUnlocked.length) return { state, newlyUnlocked };
  return { state: { ...state, unlocked }, newlyUnlocked };
}

/** Records a finished qualifying duel once; duplicate polls are a no-op. */
export function recordDuelWin(
  state: TrophyState,
  duelId: string,
  now = Date.now(),
): { state: TrophyState; added: boolean } {
  if (!DUEL_ID.test(duelId) || state.duels.includes(duelId)) return { state, added: false };
  const duels = [...state.duels, duelId].slice(-MAX_DUELS);
  return { state: { ...state, unlocked: { ...state.unlocked }, duels, version: 1 }, added: true };
}

export interface TrophyView {
  trophy: TrophyDefinition;
  unlocked: boolean;
  unlockedAt: number | null;
  claimable: boolean;
  /** A locked tile never leaks its name, description or rarity. */
  lockedName: '???';
}
export function trophyView(trophy: TrophyDefinition, state: TrophyState, evidence: TrophyEvidence): TrophyView {
  const unlocked = Boolean(state.unlocked[trophy.id]) || trophyEarned(trophy, evidence);
  return {
    trophy,
    unlocked,
    unlockedAt: state.unlocked[trophy.id] ?? null,
    claimable: unlocked && trophyClaimable(trophy, evidence),
    lockedName: '???',
  };
}
export function unlockedTrophyCount(state: TrophyState, evidence: TrophyEvidence): number {
  return TROPHY_CATALOG.reduce((total, trophy) => total + (trophyView(trophy, state, evidence).unlocked ? 1 : 0), 0);
}

/* ------------------------------------------------------------ claim seam */

export type TrophyClaimStatus = 'unavailable' | 'pending' | 'claimed';
export interface TrophyClaimOutcome {
  status: TrophyClaimStatus;
  message: string;
}
/**
 * Provider-independent claim seam. Today the only provider is a disabled
 * placeholder: no wallet, no keys, no mint, no financial reward. A future
 * provider can implement this without changing the diary UI.
 */
export interface TrophyClaimProvider {
  readonly id: string;
  readonly label: string;
  canClaim(trophy: TrophyDefinition, evidence: TrophyEvidence): boolean;
  claim(trophy: TrophyDefinition): Promise<TrophyClaimOutcome>;
}
export const COMING_SOON_CLAIM_PROVIDER: TrophyClaimProvider = Object.freeze({
  id: 'coming-soon',
  label: 'CLAIMING OPENS LATER',
  canClaim: (trophy: TrophyDefinition, evidence: TrophyEvidence) => trophyClaimable(trophy, evidence),
  claim: async (): Promise<TrophyClaimOutcome> => ({
    status: 'unavailable',
    message: 'Optional claims are not enabled yet. This trophy stays in your browser and world account.',
  }),
});
