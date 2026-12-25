/**
 * Browser mirror of src/gameplay-contracts.js.
 *
 * TypeScript cannot import the server module from outside its rootDir, so this
 * file repeats the constants with types. test/gameplay-contracts.test.js
 * compares both modules and fails on any drift. Keep values identical.
 */
export const GAMEPLAY_CONTRACT_VERSION = 2;

export interface CavePoint { x: number; y: number }
export interface CaveRect { x: number; y: number; width: number; height: number }

export const CAVE_SITES = [
  { id: 'cave-north', label: 'Northern cave', exterior: { x: -700, y: -880 } },
  { id: 'cave-east', label: 'Tideworn cave', exterior: { x: 2960, y: 300 } },
  { id: 'cave-south', label: 'Rootbound cave', exterior: { x: 1250, y: 2000 } },
  { id: 'cave-west', label: 'West hollow', exterior: { x: -1160, y: 900 } },
  { id: 'echo-cave', label: 'Echo cave', exterior: { x: 3090, y: 1360 } },
] as const;

export const CAVE_CONTRACT = {
  version: GAMEPLAY_CONTRACT_VERSION,
  bounds: { x: 0, y: 0, width: 960, height: 720 },
  max_depth: 50,
  floor_cache_size: 64,
  max_active_runs: 400,
  player: {
    speed: 150,
    sprint_speed: 210,
    radius: 12,
    max_hp: 100,
    max_stamina: 100,
    sprint_drain_per_second: 20,
    stamina_regen_per_second: 16,
    stamina_regen_delay_ms: 700,
    attack_stamina: 6,
    gather_stamina: 2,
    defend_stamina: 2,
    guard_ms: 1400,
    guard_mitigation: 0.5,
    guard_max_mitigation: 0.8,
    interact_radius: 96,
    gather_radius: 88,
  },
  run: {
    reset_ms: 7 * 60 * 1000,
    carry_cap_credits: 500,
    carry_cap_xp: 800,
    death_toll_cap: 10,
    death_toll_rate: 0.1,
  },
  floors: {
    room_min: 5,
    room_max: 9,
    corridor_width: 72,
    min_monsters: 4,
    max_monsters: 9,
    boss_every: 5,
    max_torches: 12,
    max_props: 20,
    max_hazards: 3,
    max_resources: 4,
  },
} as const;

export const CAVE_MONSTER_KINDS = {
  crawler: { name: 'Cave Crawler', hp: 36, damage: 7, speed: 62, aggro: 210, range: 42, cooldown_ms: 1200, reward: 2, xp: 6, min_depth: 1, boss: false },
  bat: { name: 'Gloom Bat', hp: 34, damage: 7, speed: 84, aggro: 225, range: 38, cooldown_ms: 1050, reward: 2, xp: 6, min_depth: 1, boss: false },
  stone: { name: 'Stonekin', hp: 60, damage: 12, speed: 48, aggro: 200, range: 46, cooldown_ms: 1500, reward: 4, xp: 10, min_depth: 2, boss: false },
  grizzly: { name: 'Cave Grizzly', hp: 120, damage: 16, speed: 48, aggro: 280, range: 52, cooldown_ms: 1300, reward: 10, xp: 24, min_depth: 3, boss: true },
  warden: { name: 'Abyss Warden', hp: 180, damage: 20, speed: 56, aggro: 300, range: 56, cooldown_ms: 1200, reward: 15, xp: 40, min_depth: 6, boss: true },
} as const;

export const CAVE_RESOURCE_KINDS = {
  herb: { label: 'Glowcap patch', item: 'herb', credits: 2, xp: 4, min_depth: 1 },
  ore: { label: 'Ore seam', item: 'ore', credits: 4, xp: 7, min_depth: 1, variants: ['copper', 'iron', 'silver'] },
  crystal: { label: 'Crystal cluster', item: 'crystal', credits: 7, xp: 12, min_depth: 2 },
} as const;

export const CAVE_HAZARD_KINDS = {
  spores: { label: 'Spore cloud', damage: 5, radius: 52, min_depth: 2 },
  cold: { label: 'Freezing draft', damage: 6, radius: 56, min_depth: 3 },
  lava: { label: 'Ember fissure', damage: 9, radius: 46, min_depth: 4 },
  pit: { label: 'Cursed ground', damage: 8, radius: 58, min_depth: 6 },
} as const;

export const CAVE_RELICS = [
  { id: 'lantern_keepers_wick', name: 'Lantern Keeper’s Wick' },
  { id: 'tideworn_compass', name: 'Tideworn Compass' },
  { id: 'rootbound_seed', name: 'Rootbound Seed' },
  { id: 'hollow_spiral', name: 'Hollow Spiral' },
  { id: 'echo_shell', name: 'Echo Shell' },
] as const;

export const CAVE_LOOT_ITEMS = ['ore', 'crystal', 'herb', 'relic'] as const;

export const CAVE_ACTIONS = ['start', 'move', 'attack', 'defend', 'descend', 'chest', 'potion', 'gather', 'relic', 'exit', 'respawn'] as const;

export const BALANCE_CLASSES = {
  game_credits: {
    id: 'game_credits',
    label: 'Internal game credits',
    description: 'Earned by playing Last Seat. Spent on gear, seeds and services in the world. Not SOL and never withdrawable by themselves.',
  },
  payout_eligible: {
    id: 'payout_eligible',
    label: 'Payout-eligible credits',
    description: 'Credits earned through eligible produce sales with a verified wallet. Production payouts remain disabled unless the operator enables them.',
  },
  onchain: {
    id: 'onchain',
    label: 'On-chain wallet assets',
    description: 'Public Solana balances shown by an explorer. Last Seat never holds keys and never converts game credits automatically.',
  },
  paper: {
    id: 'paper',
    label: 'Paper trading balances',
    description: 'Simulated Agent Markets positions. No wallet, user fund or treasury asset is involved.',
  },
} as const;

export type CaveAction = 'chest' | 'relic' | 'exit' | 'descent' | 'gather' | 'attack' | 'none';
export interface CaveActionContext {
  chest: boolean;
  exit: boolean;
  descent: boolean;
  monster: boolean;
  gather?: boolean;
  relic?: boolean;
}

/** Shared contextual-action priority; mirrors caveActionPriority on the server. */
export function caveActionPriority(context: CaveActionContext): CaveAction {
  if (context.chest) return 'chest';
  if (context.relic) return 'relic';
  if (context.exit) return 'exit';
  if (context.descent) return 'descent';
  if (context.gather) return 'gather';
  if (context.monster) return 'attack';
  return 'none';
}

export interface CaveTorch extends CavePoint { radius: number }
export interface CaveProp extends CavePoint { kind: string }
export interface CaveMonsterLayout extends CavePoint {
  id: string; kind: string; boss: boolean; hp: number; damage: number; speed: number;
  aggro: number; range: number; cooldownMs: number; reward: number; xp: number;
}
export interface CaveResourceLayout extends CavePoint {
  id: string; kind: string; variant: string | null; label: string;
  credits: number; xp: number; item: string;
}
export interface CaveHazardView extends CavePoint {
  id: string; kind: string; label: string; radius: number; damage: number; cooldown_ms: number;
}
export interface CaveRelicLayout extends CavePoint {
  id: string; relic_id: string; name: string; credits: number; xp: number;
}
export interface CaveFloorLayout {
  floor_id: string; site_id: string; seed: number; depth: number; level: number; name: string; ambient: number;
  bounds: CaveRect; entry: CavePoint; exit: CavePoint; descent: CavePoint | null;
  rooms: CaveRect[]; corridors: CaveRect[]; torches: CaveTorch[]; props: CaveProp[];
  hazards: CaveHazardView[]; resources: CaveResourceLayout[];
  chests: Array<{ id: string; x: number; y: number }>; relic: CaveRelicLayout | null;
}
export interface CaveMonsterView {
  id: string; kind: string; boss: boolean; x: number; y: number; hp: number; max_hp: number;
  alive: boolean; state: string; hit: boolean; hit_until: number;
}
export interface CaveResourceView extends CaveResourceLayout { gathered: boolean }
export interface CaveRelicView extends CaveRelicLayout { collected: boolean }
export interface CaveChestView { id: string; x: number; y: number; opened: boolean }
export interface CavePlayerView {
  x: number; y: number; facing: string; hp: number; max_hp: number;
  stamina: number; max_stamina: number; hit: boolean;
}
export interface CaveCarried {
  credits: number; xp: number; items: Record<string, number>; relics: string[];
}
export interface CaveWeaponView { id: string; name: string; damage: number; range: number }
export interface CaveRunView {
  contract_version: number; run_id: string; site_id: string; site_name: string; seed: number;
  depth: number; level: number; level_name: string; level_layout: CaveFloorLayout;
  status: 'playing' | 'dead' | 'exited';
  player: CavePlayerView; monsters: CaveMonsterView[]; resources: CaveResourceView[];
  hazards: CaveHazardView[]; relic: CaveRelicView | null; chests: CaveChestView[];
  kills: number; required: number; cleared: boolean; can_descend: boolean; max_depth: number;
  weapon: CaveWeaponView; armor: { id: string; name: string; mitigation: number } | null;
  potion: { available: number; heal: number }; carried: CaveCarried;
  stats: { kills: number; gathered: number; depth_reached: number; relics: number; deaths: number };
  reset_at: string;
  guarding?: boolean;
  guard_ms_remaining?: number;
  settlement?: Record<string, unknown>;
  respawn?: { available: boolean; deaths: number };
  banked?: Record<string, unknown>;
}

export interface CaveConfig {
  reset_ms: number; player_speed: number; interact_radius: number; attack_damage: number; attack_range: number;
  max_hp: number; contract_version: number; actions: readonly string[]; sites: typeof CAVE_SITES;
  max_depth: number; player: typeof CAVE_CONTRACT.player; run: typeof CAVE_CONTRACT.run;
  levels: Array<{
    level: number; name: string; ambient: number; bounds: CaveRect; entry: CavePoint; exit: CavePoint | null;
    descent: CavePoint | null; required: number; rooms: CaveRect[];
    torches: CaveTorch[]; props: CaveProp[]; chests: Array<{ id: string; x: number; y: number }>;
  }>;
}

export function isCaveSiteId(value: unknown): value is typeof CAVE_SITES[number]['id'] {
  return typeof value === 'string' && CAVE_SITES.some(site => site.id === value);
}

export function caveSiteLabel(siteId: string): string {
  return CAVE_SITES.find(site => site.id === siteId)?.label ?? siteId;
}
