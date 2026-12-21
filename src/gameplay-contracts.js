/**
 * Shared gameplay v2 contracts.
 *
 * This module is the single server-side source of truth for cave generation,
 * run limits, loot bounds and how balances are labelled to players. The
 * browser mirrors the constants in web/src/world/gameplay-contracts.ts and
 * test/gameplay-contracts.test.js fails if the two drift.
 *
 * Nothing here touches wallets, SOL, the treasury or payouts. Cave rewards are
 * internal game credits and experience only.
 */
export const GAMEPLAY_CONTRACT_VERSION = 2;

/** Cave entrances mirror EXPLORATION_SITES in web/src/world/map.ts. */
export const CAVE_SITES = Object.freeze([
  Object.freeze({ id: 'cave-north', label: 'Northern cave', exterior: Object.freeze({ x: -700, y: -880 }) }),
  Object.freeze({ id: 'cave-east', label: 'Tideworn cave', exterior: Object.freeze({ x: 2960, y: 300 }) }),
  Object.freeze({ id: 'cave-south', label: 'Rootbound cave', exterior: Object.freeze({ x: 1250, y: 2000 }) }),
  Object.freeze({ id: 'cave-west', label: 'West hollow', exterior: Object.freeze({ x: -1160, y: 900 }) }),
  Object.freeze({ id: 'echo-cave', label: 'Echo cave', exterior: Object.freeze({ x: 3090, y: 1360 }) }),
]);

export const CAVE_CONTRACT = Object.freeze({
  version: GAMEPLAY_CONTRACT_VERSION,
  bounds: Object.freeze({ x: 0, y: 0, width: 960, height: 720 }),
  max_depth: 50,
  floor_cache_size: 64,
  max_active_runs: 400,
  player: Object.freeze({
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
  }),
  run: Object.freeze({
    reset_ms: 7 * 60 * 1000,
    carry_cap_credits: 500,
    carry_cap_xp: 800,
    death_toll_cap: 10,
    death_toll_rate: 0.1,
  }),
  floors: Object.freeze({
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
  }),
});

export const CAVE_MONSTER_KINDS = Object.freeze({
  crawler: Object.freeze({ name: 'Cave Crawler', hp: 36, damage: 7, speed: 62, aggro: 210, range: 42, cooldown_ms: 1200, reward: 2, xp: 6, min_depth: 1, boss: false }),
  bat: Object.freeze({ name: 'Gloom Bat', hp: 34, damage: 7, speed: 84, aggro: 225, range: 38, cooldown_ms: 1050, reward: 2, xp: 6, min_depth: 1, boss: false }),
  stone: Object.freeze({ name: 'Stonekin', hp: 60, damage: 12, speed: 48, aggro: 200, range: 46, cooldown_ms: 1500, reward: 4, xp: 10, min_depth: 2, boss: false }),
  grizzly: Object.freeze({ name: 'Cave Grizzly', hp: 120, damage: 16, speed: 48, aggro: 280, range: 52, cooldown_ms: 1300, reward: 10, xp: 24, min_depth: 3, boss: true }),
  warden: Object.freeze({ name: 'Abyss Warden', hp: 180, damage: 20, speed: 56, aggro: 300, range: 56, cooldown_ms: 1200, reward: 15, xp: 40, min_depth: 6, boss: true }),
});

export const CAVE_RESOURCE_KINDS = Object.freeze({
  herb: Object.freeze({ label: 'Glowcap patch', item: 'herb', credits: 2, xp: 4, min_depth: 1 }),
  ore: Object.freeze({ label: 'Ore seam', item: 'ore', credits: 4, xp: 7, min_depth: 1, variants: Object.freeze(['copper', 'iron', 'silver']) }),
  crystal: Object.freeze({ label: 'Crystal cluster', item: 'crystal', credits: 7, xp: 12, min_depth: 2 }),
});

export const CAVE_HAZARD_KINDS = Object.freeze({
  spores: Object.freeze({ label: 'Spore cloud', damage: 5, radius: 52, min_depth: 2 }),
  cold: Object.freeze({ label: 'Freezing draft', damage: 6, radius: 56, min_depth: 3 }),
  lava: Object.freeze({ label: 'Ember fissure', damage: 9, radius: 46, min_depth: 4 }),
  pit: Object.freeze({ label: 'Cursed ground', damage: 8, radius: 58, min_depth: 6 }),
});

export const CAVE_RELICS = Object.freeze([
  Object.freeze({ id: 'lantern_keepers_wick', name: 'Lantern Keeper’s Wick' }),
  Object.freeze({ id: 'tideworn_compass', name: 'Tideworn Compass' }),
  Object.freeze({ id: 'rootbound_seed', name: 'Rootbound Seed' }),
  Object.freeze({ id: 'hollow_spiral', name: 'Hollow Spiral' }),
  Object.freeze({ id: 'echo_shell', name: 'Echo Shell' }),
]);

export const CAVE_LOOT_ITEMS = Object.freeze(['ore', 'crystal', 'herb', 'relic']);

/** Server-side allowlist for cave HTTP commands. */
export const CAVE_ACTIONS = Object.freeze(['start', 'move', 'attack', 'defend', 'descend', 'chest', 'potion', 'gather', 'relic', 'exit', 'respawn']);

/**
 * Player-facing balance classes. The account panel, Bazaar and Blockchain
 * House use these labels so an internal credit can never read as SOL.
 */
export const BALANCE_CLASSES = Object.freeze({
  game_credits: Object.freeze({
    id: 'game_credits',
    label: 'Internal game credits',
    description: 'Earned by playing Last Seat. Spent on gear, seeds and services in the world. Not SOL and never withdrawable by themselves.',
  }),
  payout_eligible: Object.freeze({
    id: 'payout_eligible',
    label: 'Payout-eligible credits',
    description: 'Credits earned through eligible produce sales with a verified wallet. Production payouts remain disabled unless the operator enables them.',
  }),
  onchain: Object.freeze({
    id: 'onchain',
    label: 'On-chain wallet assets',
    description: 'Public Solana balances shown by an explorer. Last Seat never holds keys and never converts game credits automatically.',
  }),
  paper: Object.freeze({
    id: 'paper',
    label: 'Paper trading balances',
    description: 'Simulated Agent Markets positions. No wallet, user fund or treasury asset is involved.',
  }),
});

/** FNV-1a over a short string; stable across platforms and runs. */
export function stableHash(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic floor seed for one entrance and depth. */
export function caveFloorSeed(siteId, depth) {
  if (typeof siteId !== 'string' || !CAVE_SITES.some(site => site.id === siteId)) throw new Error('Unknown cave site');
  if (!Number.isInteger(depth) || depth < 1 || depth > CAVE_CONTRACT.max_depth) throw new Error('Invalid cave depth');
  return stableHash(`${siteId}:${depth}:v${GAMEPLAY_CONTRACT_VERSION}`);
}

export function caveSiteById(siteId) {
  return CAVE_SITES.find(site => site.id === siteId) ?? null;
}

export function isCaveSiteId(siteId) {
  return typeof siteId === 'string' && CAVE_SITES.some(site => site.id === siteId);
}

/** Depth scaling shared with the legacy authored preview. */
export function caveDepthScale(depth) {
  if (!Number.isFinite(depth) || depth < 1) return 1;
  if (depth <= 1) return 1;
  if (depth <= 3) return Number((1 + (depth - 1) * 0.1).toFixed(2));
  if (depth <= 5) return Number((1.2 + (depth - 3) * 0.05).toFixed(2));
  return Number((1.3 + (depth - 5) * 0.03).toFixed(2));
}

/** Shared contextual-action priority. Mirrored by web/src/world/cave-controls.ts. */
export function caveActionPriority(context) {
  if (context?.chest) return 'chest';
  if (context?.relic) return 'relic';
  if (context?.exit) return 'exit';
  if (context?.descent) return 'descent';
  if (context?.gather) return 'gather';
  if (context?.monster) return 'attack';
  return 'none';
}
