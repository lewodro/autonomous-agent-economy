import { createHash, createPublicKey, randomBytes, randomUUID, verify as verifySignature } from 'node:crypto';
import { validSolanaAddress } from './world-economy.js';
import { sanitizeAppearance } from './avatar-appearance.js';
import { questById } from './world-quests.js';
import { completedDiscoveryGroups, DISCOVERY_SITE_IDS, publicDiscoveryGroups } from '../src/world-discovery.js';
import { EQUIPMENT, EQUIPMENT_IDS, EQUIPMENT_SLOTS, equipmentLoadout, publicEquipmentCatalog, STARTER_EQUIPMENT } from '../src/world-equipment.js';
import { CAVE_CONTRACT, CAVE_LOOT_ITEMS, CAVE_RELICS, isCaveSiteId } from '../src/gameplay-contracts.js';

const VERSION = 3;
const HOTBAR_SLOTS = 3;
const NICKNAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{7,95}$/;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const WALLET_CHALLENGE_TTL_MS = 5 * 60_000;
/** Kept in sync with the curated browser avatar catalog. */
export const SAVED_AVATARS = Object.freeze(['visitor_starter', 'visitor_ember', 'visitor_atlas', 'visitor_nova', 'visitor_echo']);
/** Same walkable bounds the browser uses, so a saved instance cannot be restored inside the void. */
const WORLD_BOUNDS = Object.freeze({ minX: -896, minY: -576, maxX: 2688, maxY: 1728 });
// Production crop durations are exact server timestamps. Tests may apply the
// explicit constructor time scale; browsers never influence these values.
export const CROPS = Object.freeze({
  // Farming is a slow, low-yield credit sink by design. Quest rewards and
  // resource gathering are the intended ways to build a real balance.
  wheat: { label: 'Wheat', unlockLevel: 1, growMs: 3 * 60_000, seedCost: 0, sell: 1, plantXp: 4, xp: 18 },
  carrot: { label: 'Carrot', unlockLevel: 2, growMs: 6 * 60_000, seedCost: 2, sell: 3, plantXp: 8, xp: 32 },
  pumpkin: { label: 'Pumpkin', unlockLevel: 3, growMs: 9 * 60_000, seedCost: 4, sell: 6, plantXp: 12, xp: 54 },
});
export const CROP_KINDS = Object.freeze(Object.keys(CROPS));
export const BAZAAR = Object.freeze({ position: { x: 681, y: 1292 }, radius: 160 });
export const PLANT_RADIUS = 96;
/** Scarcity is deliberate: a fresh world starts with one plot and reaches four. */
export const FARM_SCARCITY = Object.freeze({
  maxTiles: 4,
  startingTiles: 1,
  spawnIntervalMs: 150_000,
  wildTtlMs: 10 * 60_000,
});

/**
 * Fixed natural-ground anchors. They are far enough apart that a plot always
 * requires a real search, and every anchor has been checked with the browser's
 * terrain helpers so jitter cannot land in a road, plaza or building.
 */
export const FARM_ANCHORS = Object.freeze([
  { id: 'west-road', zone: 'west_outskirts', tier: 3, x: -720, y: 600 },
  { id: 'north-west', zone: 'outer_north', tier: 3, x: -350, y: -450 },
  { id: 'north-east', zone: 'north_ridge', tier: 3, x: 1000, y: -420 },
  { id: 'east-north', zone: 'east_outskirts', tier: 3, x: 2400, y: -200 },
  { id: 'east-mid', zone: 'outer_forest', tier: 3, x: 2500, y: 680 },
  { id: 'garden-east', zone: 'botanical', tier: 2, x: 1730, y: 380 },
  { id: 'south-east', zone: 'east_meadow', tier: 3, x: 1950, y: 1450 },
  { id: 'south-west', zone: 'south_meadow', tier: 3, x: -500, y: 1500 },
  { id: 'south-mid', zone: 'south_fields', tier: 3, x: 1020, y: 1610 },
]);

function fail(code, message, status = 400) { return Object.assign(new Error(message), { code, status }); }
function publicId(key) { return `farmer_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`; }
function internalUserId() { return `usr_${randomUUID().replaceAll('-', '')}`; }
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function decodeBase58(value) {
  if (typeof value !== 'string' || !value) throw fail('INVALID_SIGNATURE', 'Wallet signature is invalid');
  let number = 0n;
  for (const character of value) {
    const digit = BASE58.indexOf(character);
    if (digit < 0) throw fail('INVALID_SIGNATURE', 'Wallet signature is invalid');
    number = number * 58n + BigInt(digit);
  }
  const bytes = [];
  while (number > 0n) { bytes.push(Number(number & 255n)); number >>= 8n; }
  for (const character of value) { if (character === '1') bytes.push(0); else break; }
  return Buffer.from(bytes.reverse());
}

export function verifySolanaMessage(address, message, signature) {
  try {
    const publicKey = decodeBase58(address);
    const signed = decodeBase58(signature);
    if (publicKey.length !== 32 || signed.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicKey]), format: 'der', type: 'spki' });
    return verifySignature(null, Buffer.from(message, 'utf8'), key, signed);
  } catch { return false; }
}

function levelFor(xp) {
  const level = 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 40));
  const current = (level - 1) ** 2 * 40;
  const next = level ** 2 * 40;
  return { level, progress: next === current ? 1 : clamp((xp - current) / (next - current), 0, 1), next };
}

/**
 * Balanced cave death toll: a small share of spendable internal credits,
 * capped low, and never touching payout-eligible credits or owned gear.
 */
export function caveDeathToll(credits, payoutEligibleCredits = 0) {
  const spendable = Math.max(0, Math.floor(Number(credits) || 0) - Math.max(0, Math.floor(Number(payoutEligibleCredits) || 0)));
  const bounded = Math.min(spendable, CAVE_CONTRACT.run.death_toll_cap, Math.floor(spendable * CAVE_CONTRACT.run.death_toll_rate));
  return Math.max(0, bounded);
}

function emptyCaveProgress() {
  return { deepest_depth: 0, entrances: {}, relics: [], runs_extracted: 0, deaths: 0 };
}

function defaultAccount(identity, now) {
  const suffix = createHash('sha256').update(identity.key).digest('hex').slice(0, 4).toUpperCase();
  return {
    key: identity.key,
    user_id: internalUserId(),
    clerk_user_id: identity.provider === 'clerk' ? identity.subject || identity.key.slice(6) : null,
    provider: identity.provider || 'guest',
    subject: identity.subject || null,
    display_name: identity.name || `Farmer ${suffix}`,
    wallet_address: null,
    wallet_status: 'unlinked',
    wallet_links: [],
    credits: 0,
    // Operator-funded promotional inference credits are spend-only on hosted
    // inference. They are deliberately not payout-eligible economic credits.
    inference_promo_credits: 0,
    payout_eligible_credits: 0,
    payout_reserved_credits: 0,
    payout_eligible_inventory: { wheat: 0, carrot: 0, pumpkin: 0 },
    xp: 0,
    seconds_played: 0,
    time_credits: 0,
    inventory: { wheat: 0, carrot: 0, pumpkin: 0, ...Object.fromEntries(EQUIPMENT_IDS.map(id => [id, id === STARTER_EQUIPMENT.weapon ? 1 : 0])) },
    equipped: { ...STARTER_EQUIPMENT },
    hotbar: [null, null, null],
    stats: { planted: 0, harvested: 0, sold: 0, credits_from_sales: 0, cave_kills: 0, cave_gathered: 0, cave_runs: 0, cave_deaths: 0 },
    cave: emptyCaveProgress(),
    discovery: { sites: [], rewarded_groups: [] },
    profile: { avatar: null, appearance: null, position: null, saved_at: null },
    created_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
    last_seen: new Date(now).toISOString(),
  };
}

/** Exactly three slots; only currently owned catalogue items may occupy one. */
function cleanHotbar(account) {
  const slots = Array.isArray(account.hotbar) ? account.hotbar : [];
  account.hotbar = Array.from({ length: HOTBAR_SLOTS }, (_, index) => {
    const id = slots[index];
    return typeof id === 'string' && EQUIPMENT[id] && (account.inventory[id] || 0) > 0 ? id : null;
  });
}

/**
 * Server-authoritative human farm loop. Growth, inventory, sale prices, play
 * time and payout requests are all decided here; the browser only renders the
 * snapshot and sends intents. Payouts are queued ledger entries, never signed
 * transactions, matching the repository's disabled-mainnet posture.
 */
export class WorldFarm {
  constructor(store, {
    now = () => Date.now(),
    random = Math.random,
    creditsPerMinute = 0,
    lamportsPerCredit = 0,
    maxTiles = FARM_SCARCITY.maxTiles,
    maxPlotsPerPlayer = 3,
    minWithdrawalCredits = 40,
    maxWithdrawalCredits = 1_000_000,
    spawnIntervalMs = FARM_SCARCITY.spawnIntervalMs,
    wildTtlMs = FARM_SCARCITY.wildTtlMs,
    timeScale = 1,
    allowTimeScale = true,
    payoutsEnabled = false,
    payoutService = null,
    onPersistenceFailure = null,
  } = {}) {
    if (!Number.isInteger(creditsPerMinute) || creditsPerMinute < 0 || creditsPerMinute > 60) throw new Error('Invalid creditsPerMinute');
    if (!Number.isSafeInteger(lamportsPerCredit) || lamportsPerCredit < 0) throw new Error('Invalid lamportsPerCredit');
    if (!Number.isFinite(timeScale) || timeScale <= 0 || timeScale > 1) throw new Error('WORLD_FARM_TIME_SCALE must be greater than 0 and at most 1');
    if (!allowTimeScale && timeScale !== 1) throw new Error('WORLD_FARM_TIME_SCALE cannot accelerate production farming');
    this.store = store;
    this.now = now;
    this.random = random;
    this.creditsPerMinute = creditsPerMinute;
    this.lamportsPerCredit = lamportsPerCredit;
    this.maxTiles = clamp(maxTiles, 1, 24);
    this.maxPlotsPerPlayer = clamp(maxPlotsPerPlayer, 1, 12);
    this.minWithdrawalCredits = clamp(minWithdrawalCredits, 1, 1_000_000);
    this.maxWithdrawalCredits = clamp(maxWithdrawalCredits, this.minWithdrawalCredits, 1_000_000);
    this.spawnIntervalMs = Math.max(10_000, Number(spawnIntervalMs) || FARM_SCARCITY.spawnIntervalMs);
    this.wildTtlMs = Math.max(this.spawnIntervalMs, Number(wildTtlMs) || FARM_SCARCITY.wildTtlMs);
    this.timeScale = timeScale;
    this.payoutsEnabled = payoutsEnabled === true;
    this.payoutService = payoutService;
    this.onPersistenceFailure = onPersistenceFailure;
    this.state = { version: VERSION, accounts: {}, tiles: {}, payouts: [], ledger: [], idempotency: [], merge_receipts: [], wallet_challenges: [], migrated_at: null, next_spawn_at: null };
    this.inflightCommands = new Map();
    this.timer = null;
    this.tickInProgress = false;
    this.tickPersistenceFailed = false;
  }

  async restore() {
    const saved = await this.store.load();
    let repair = !saved;
    if (saved) {
      if (![1, 2, VERSION].includes(saved.version) || typeof saved.accounts !== 'object' || typeof saved.tiles !== 'object' || !Array.isArray(saved.payouts)) {
        throw new Error('Invalid world farm checkpoint');
      }
      this.state = saved;
      if (saved.version < VERSION) {
        repair = true;
        this.state.version = VERSION;
        this.state.ledger ||= [];
        this.state.idempotency ||= [];
        this.state.migrated_at = new Date(this.now()).toISOString();
      }
    }
    if(!Array.isArray(this.state.ledger)||!Array.isArray(this.state.idempotency)||!Array.isArray(this.state.merge_receipts)||!Array.isArray(this.state.wallet_challenges))repair=true;
    this.state.ledger ||= [];
    this.state.idempotency ||= [];
    this.state.merge_receipts ||= [];
    this.state.wallet_challenges ||= [];
    if (!Array.isArray(this.state.ledger) || !Array.isArray(this.state.idempotency)) throw new Error('Invalid world farm ledger');
    for (const key of Object.keys(this.state.accounts)) {
      const account = this.state.accounts[key];
      if(!account.inventory||!account.stats||account.seconds_played===undefined||account.time_credits===undefined||account.xp===undefined||account.credits===undefined||account.payout_eligible_credits===undefined||account.payout_reserved_credits===undefined||!account.payout_eligible_inventory||!account.profile||!account.user_id||!account.wallet_links||!account.updated_at)repair=true;
      account.inventory ||= { wheat: 0, carrot: 0, pumpkin: 0 };
      for (const id of EQUIPMENT_IDS) {
        account.inventory[id] = Math.max(0, Math.floor(Number(account.inventory[id]) || 0));
        if (id === STARTER_EQUIPMENT.weapon && account.inventory[id] === 0) account.inventory[id] = 1;
      }
      account.equipped ||= { ...STARTER_EQUIPMENT };
      cleanHotbar(account);
      const savedWeapon = EQUIPMENT[account.equipped.weapon];
      if (!savedWeapon || savedWeapon.slot !== 'weapon' || (account.inventory[account.equipped.weapon] || 0) < 1) account.equipped.weapon = STARTER_EQUIPMENT.weapon;
      const savedArmor = EQUIPMENT[account.equipped.armor];
      if (!savedArmor || savedArmor.slot !== 'armor' || (account.inventory[account.equipped.armor] || 0) < 1) account.equipped.armor = null;
      account.stats ||= { planted: 0, harvested: 0, sold: 0, credits_from_sales: 0, cave_kills: 0, cave_gathered: 0, cave_runs: 0, cave_deaths: 0 };
      for (const stat of ['planted', 'harvested', 'sold', 'credits_from_sales', 'cave_kills', 'cave_gathered', 'cave_runs', 'cave_deaths']) account.stats[stat] = Math.max(0, Math.floor(Number(account.stats[stat]) || 0));
      if (!account.cave || typeof account.cave !== 'object') { account.cave = emptyCaveProgress(); repair = true; }
      account.cave.deepest_depth = Math.max(0, Math.min(CAVE_CONTRACT.max_depth, Math.floor(Number(account.cave.deepest_depth) || 0)));
      account.cave.entrances = account.cave.entrances && typeof account.cave.entrances === 'object' ? account.cave.entrances : {};
      for (const [siteId, depth] of Object.entries(account.cave.entrances)) {
        if (!isCaveSiteId(siteId) || !Number.isInteger(depth) || depth < 1) { delete account.cave.entrances[siteId]; continue; }
        account.cave.entrances[siteId] = Math.min(CAVE_CONTRACT.max_depth, depth);
      }
      const knownRelics = new Set(CAVE_RELICS.map(relic => relic.id));
      account.cave.relics = Array.isArray(account.cave.relics) ? [...new Set(account.cave.relics.filter(id => knownRelics.has(id)))] : [];
      account.cave.runs_extracted = Math.max(0, Math.floor(Number(account.cave.runs_extracted) || 0));
      account.cave.deaths = Math.max(0, Math.floor(Number(account.cave.deaths) || 0));
      account.discovery ||= { sites: [], rewarded_groups: [] };
      account.discovery.sites ||= [];
      account.discovery.rewarded_groups ||= [];
      const knownSites = new Set(DISCOVERY_SITE_IDS);
      account.discovery.sites = account.discovery.sites.filter(id => typeof id === 'string' && knownSites.has(id));
      account.seconds_played ||= 0;
      account.time_credits ||= 0;
      account.xp ||= 0;
      account.credits ||= 0;
      account.inference_promo_credits = Math.max(0, Number(account.inference_promo_credits) || 0);
      account.payout_eligible_credits ||= 0;
      account.payout_reserved_credits ||= 0;
      account.payout_eligible_inventory ||= { wheat: 0, carrot: 0, pumpkin: 0 };
      for (const kind of CROP_KINDS) account.payout_eligible_inventory[kind] ||= 0;
      account.profile ||= { avatar: null, appearance: null, position: null, saved_at: null };
      account.user_id ||= internalUserId();
      account.clerk_user_id ??= account.provider === 'clerk' ? account.subject || key.slice(6) : null;
      account.wallet_links ||= [];
      account.quests ||= {};
      account.updated_at ||= account.last_seen || account.created_at || new Date(this.now()).toISOString();
    }
    this.state.next_spawn_at ??= null;
    if(this.tick())repair=true;
    if(repair)await this.persist();
    return this.snapshot(null);
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tickAndPersist(); }, 5_000);
    this.timer.unref?.();
  }

  async tickAndPersist() {
    if (this.tickPersistenceFailed || this.tickInProgress) return;
    this.tickInProgress = true;
    try {
      if (this.tick()) await this.persist();
    } catch (error) {
      this.tickPersistenceFailed = true;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      console.error(JSON.stringify({event: 'world_farm_tick_persist_failed', code: error?.code || error?.name || 'UNKNOWN', rowId: error?.rowId || null}));
      try { await this.onPersistenceFailure?.(error); }
      catch (callbackError) { console.error(JSON.stringify({event: 'world_farm_failure_handler_failed', code: callbackError?.code || callbackError?.name || 'UNKNOWN'})); }
    } finally { this.tickInProgress = false; }
  }

  async close() { if (this.timer) clearInterval(this.timer); this.timer = null; await this.store.close(); }

  persist() { return this.store.save(this.state); }

  chooseAnchor(excludeTileId = null, avoidAnchor = null) {
    const occupied = new Set(Object.values(this.state.tiles)
      .filter(tile => tile.id !== excludeTileId)
      .map(tile => tile.anchor));
    const available = FARM_ANCHORS.filter(anchor => !occupied.has(anchor.id) && anchor.id !== avoidAnchor);
    if (!available.length) return FARM_ANCHORS.find(anchor => anchor.id !== avoidAnchor) || FARM_ANCHORS[0];
    return available[Math.floor(this.random() * available.length) % available.length];
  }

  /** Every 4 px jitter candidate is covered by the terrain-placement tests. */
  positionFor(anchor) {
    const jitter = () => Math.round((this.random() * 32 - 16) / 4) * 4;
    return { x: anchor.x + jitter(), y: anchor.y + jitter() };
  }

  spawnTile() {
    const anchor = this.chooseAnchor();
    const tile = {
      id: `plot_${randomUUID().slice(0, 8)}`,
      anchor: anchor.id,
      position: this.positionFor(anchor),
      stage: 'wild',
      crop: null,
      owner: null,
      planted_at: null,
      ready_at: null,
      spawned_at: this.now(),
    };
    this.state.tiles[tile.id] = tile;
    return tile;
  }

  /** Wild soil relocates after a while; new soil appears on a slower cadence. */
  tick() {
    const now = this.now();
    let changed = false;

    // Trim any pre-scarcity checkpoint down to the new cap without touching
    // planted plots, so an older world keeps its crops while new growth slows.
    let excess = Object.keys(this.state.tiles).length - this.maxTiles;
    if (excess > 0) {
      const wild = Object.values(this.state.tiles)
        .filter(tile => tile.stage === 'wild')
        .sort((a, b) => (a.spawned_at || 0) - (b.spawned_at || 0));
      for (const tile of wild) {
        if (excess <= 0) break;
        delete this.state.tiles[tile.id];
        excess -= 1;
        changed = true;
      }
    }

    for (const tile of Object.values(this.state.tiles)) {
      if (tile.stage !== 'wild') continue;
      if (now - (tile.spawned_at || 0) < this.wildTtlMs) continue;
      const anchor = this.chooseAnchor(tile.id, tile.anchor);
      tile.anchor = anchor.id;
      tile.position = this.positionFor(anchor);
      tile.spawned_at = now;
      changed = true;
    }

    const count = Object.keys(this.state.tiles).length;
    if (count < this.maxTiles) {
      if (count === 0 || this.state.next_spawn_at == null || now >= this.state.next_spawn_at) {
        this.spawnTile();
        this.state.next_spawn_at = now + this.spawnIntervalMs;
        changed = true;
      }
    }
    return changed;
  }

  account(identity, { touch = true } = {}) {
    if (!identity?.key) throw fail('UNAUTHENTICATED', 'No world identity', 401);
    let account = this.state.accounts[identity.key];
    if (!account) {
      account = defaultAccount(identity, this.now());
      this.state.accounts[identity.key] = account;
    }
    if (touch) account.last_seen = new Date(this.now()).toISOString();
    return account;
  }

  hasVerifiedWallet(account) {
    return account.wallet_status === 'verified' && account.wallet_links?.some(link => link.primary && link.chain === 'solana' && link.address === account.wallet_address && link.verified_at) === true;
  }

  /** Spend legacy/non-redeemable credits first; eligible credits remain a subset of the available balance. */
  debitCredits(account, amount) {
    const nonEligible = Math.max(0, account.credits - account.payout_eligible_credits);
    account.credits -= amount;
    account.payout_eligible_credits = Math.max(0, account.payout_eligible_credits - Math.max(0, amount - nonEligible));
  }

  view(identity) {
    const account = this.account(identity);
    const { level, progress, next } = levelFor(account.xp);
    const active = Object.values(this.state.tiles).filter(tile => tile.owner === identity.key && tile.stage !== 'wild').length;
    const walletLink = account.provider === 'guest' ? null : account.wallet_links.find(link => link.primary);
    const walletAddress = account.provider === 'guest' ? null : walletLink?.address || account.wallet_address || null;
    return {
      id: publicId(account.key),
      user_id: account.user_id,
      temporary: account.provider === 'guest',
      signed_in: account.provider !== 'guest',
      provider: account.provider,
      display_name: account.display_name,
      credits: account.credits,
      inference_promo_credits: Math.max(0, Number(account.inference_promo_credits) || 0),
      payout_eligible_credits: account.payout_eligible_credits,
      payout_reserved_credits: account.payout_reserved_credits,
      xp: account.xp,
      level,
      level_progress: Number(progress.toFixed(3)),
      xp_next: next,
      seconds_played: account.seconds_played,
      time_credits: account.time_credits,
      inventory: { ...account.inventory },
      stats: { ...account.stats },
      cave: {
        deepest_depth: account.cave?.deepest_depth || 0,
        entrances: { ...(account.cave?.entrances || {}) },
        relics: [...(account.cave?.relics || [])],
        runs_extracted: account.cave?.runs_extracted || 0,
        deaths: account.cave?.deaths || 0,
      },
      quests: Object.fromEntries(Object.entries(account.quests || {}).map(([id, quest]) => [id, { ...quest }])),
      discovery: {
        sites: [...account.discovery.sites],
        rewarded_groups: [...account.discovery.rewarded_groups],
      },
      equipment: {
        owned: Object.fromEntries(EQUIPMENT_IDS.map(id => [id, account.inventory[id] || 0])),
        equipped: { ...account.equipped },
      },
      hotbar: [...account.hotbar],
      plots_used: active,
      plots_limit: this.maxPlotsPerPlayer,
      profile: account.profile ? {
        avatar: account.profile.avatar || null,
        appearance: account.profile.appearance ? { ...account.profile.appearance } : null,
        position: account.profile.position ? { ...account.profile.position } : null,
        saved_at: account.profile.saved_at || null,
      } : { avatar: null, appearance: null, position: null, saved_at: null },
      wallet: {
        address: walletAddress,
        status: walletLink?.verified_at ? 'verified' : walletAddress ? 'unverified' : 'unlinked',
        links: account.provider === 'guest' ? [] : account.wallet_links.map(link => ({ id: link.id, chain: link.chain, address: link.address, verified_at: link.verified_at, created_at: link.created_at, primary: link.primary })),
      },
      ledger: this.state.ledger.filter(event => event.owner === account.key).slice(-20).reverse().map(({ owner, ...event }) => event),
      payouts: this.state.payouts.filter(payout => payout.key === account.key).slice(-8).reverse().map(({ key, ...payout }) => payout),
    };
  }

  tiles(identityKey = null) {
    const now = this.now();
    return Object.values(this.state.tiles)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(tile => this.publicTile(tile, identityKey));
  }

  publicTile(tile, identityKey) {
    const now = this.now();
    const ready = tile.stage === 'growing' && tile.ready_at && tile.ready_at <= now;
    return {
      id: tile.id,
      position: { ...tile.position },
      stage: ready ? 'ready' : tile.stage,
      anchor: tile.anchor,
      crop: tile.crop,
      ready_at: tile.ready_at ? new Date(tile.ready_at).toISOString() : null,
      ready_in_ms: tile.ready_at ? Math.max(0, tile.ready_at - now) : 0,
      growth: tile.planted_at && tile.ready_at ? clamp((now - tile.planted_at) / Math.max(1, tile.ready_at - tile.planted_at), 0, 1) : 0,
      mine: Boolean(identityKey && tile.owner === identityKey),
    };
  }

  snapshot(identity) {
    const changed = this.tick();
    const account = identity ? this.view(identity) : null;
    return {
      mode: 'farm_v1',
      account,
      tiles: this.tiles(identity?.key || null),
      discovery: { groups: publicDiscoveryGroups() },
      equipment: { catalog: publicEquipmentCatalog(), slots: [...EQUIPMENT_SLOTS] },
      bazaar: { position: { ...BAZAAR.position }, radius: BAZAAR.radius, prices: Object.fromEntries(CROP_KINDS.map(kind => [kind, CROPS[kind].sell])) },
      crops: Object.fromEntries(CROP_KINDS.map(kind => [kind, {
        label: CROPS[kind].label,
        sell: CROPS[kind].sell,
        seed_cost: CROPS[kind].seedCost,
        xp: CROPS[kind].xp,
        unlock_level: CROPS[kind].unlockLevel,
        grow_ms: [this.growthDuration(kind), this.growthDuration(kind)],
        production_grow_ms: CROPS[kind].growMs,
      }])),
      rates: { credits_per_minute: this.creditsPerMinute, lamports_per_credit: this.lamportsPerCredit, min_withdrawal_credits: this.minWithdrawalCredits, max_withdrawal_credits: this.maxWithdrawalCredits },
      server_time: new Date(this.now()).toISOString(),
      ...(changed ? { changed: true } : {}),
    };
  }

  requireTile(tileId) {
    const tile = this.state.tiles[String(tileId || '')];
    if (!tile) throw fail('PLOT_NOT_FOUND', 'That farm plot is gone', 404);
    return tile;
  }

  requireRange(position, target, radius = PLANT_RADIUS) {
    if (!position || distance(position, target) > radius) throw fail('TOO_FAR', 'Walk closer to the farm plot', 409);
  }

  activePlots(account) {
    return Object.values(this.state.tiles).filter(tile => tile.owner === account.key && tile.stage !== 'wild').length;
  }

  growthDuration(crop) { return Math.max(100, Math.round(CROPS[crop].growMs * this.timeScale)); }

  event(account, type, details) {
    const value = { id: `farm_${randomUUID()}`, owner: account.key, type, timestamp: new Date(this.now()).toISOString(), details };
    this.state.ledger.push(value);
    this.state.ledger = this.state.ledger.slice(-10_000);
    return value.id;
  }

  async command(identity, action, input, operation) {
    const supplied = input?.request_id;
    const requestId = supplied == null ? `server:${randomUUID()}` : String(supplied);
    if (!REQUEST_ID.test(requestId)) throw fail('INVALID_REQUEST_ID', 'Request ID must contain 8-96 safe characters');
    const key = `${identity.key}:${action}:${requestId}`;
    const stored = this.state.idempotency.find(value => value.key === key);
    if (stored) return structuredClone(stored.result);
    if (this.inflightCommands.has(key)) return structuredClone(await this.inflightCommands.get(key));
    const task = (async () => {
      const result = operation();
      this.state.idempotency.push({ key, owner: identity.key, action, request_id: requestId, timestamp: new Date(this.now()).toISOString(), result: structuredClone(result) });
      this.state.idempotency = this.state.idempotency.slice(-5_000);
      await this.persist();
      return result;
    })();
    this.inflightCommands.set(key, task);
    try { return structuredClone(await task); } finally { this.inflightCommands.delete(key); }
  }

  async plant(identity, input = {}, position) {
    const { tile_id, crop } = input;
    const account = this.account(identity);
    return this.command(identity, 'plant', input, () => {
      if (!CROP_KINDS.includes(crop)) throw fail('INVALID_CROP', 'Choose wheat, carrot or pumpkin');
      const tile = this.requireTile(tile_id);
      if (tile.stage !== 'wild') throw fail('PLOT_OCCUPIED', 'Someone is already farming this plot', 409);
      this.requireRange(position, tile.position);
      if (this.activePlots(account) >= this.maxPlotsPerPlayer) throw fail('PLOT_LIMIT', `You can tend ${this.maxPlotsPerPlayer} plots at once`, 409);
      const level = levelFor(account.xp).level;
      if (level < CROPS[crop].unlockLevel) throw fail('LEVEL_REQUIRED', `${CROPS[crop].label} unlocks at farming level ${CROPS[crop].unlockLevel}`, 409);
      if (account.credits < CROPS[crop].seedCost) throw fail('NOT_ENOUGH_CREDITS', `${CROPS[crop].label} seed costs ${CROPS[crop].seedCost} credits`, 409);
      const growMs = this.growthDuration(crop);
      const now = this.now();
      this.debitCredits(account, CROPS[crop].seedCost);
      Object.assign(tile, { stage: 'growing', crop, owner: account.key, planted_at: now, ready_at: now + growMs, spawned_at: now });
      account.stats.planted += 1;
      account.xp += CROPS[crop].plantXp;
      const event_id = this.event(account, 'crop_planted', {
        tile_id: tile.id, crop, planted_at: new Date(now).toISOString(),
        ready_at: new Date(tile.ready_at).toISOString(), seed_cost: CROPS[crop].seedCost,
      });
      return { tile: this.publicTile(tile, account.key), account: this.view(identity), grow_ms: growMs, event_id };
    });
  }

  async harvest(identity, input = {}, position) {
    const { tile_id } = input;
    const account = this.account(identity);
    return this.command(identity, 'harvest', input, () => {
      const tile = this.requireTile(tile_id);
      if (tile.stage === 'wild') throw fail('PLOT_EMPTY', 'This plot has not been planted');
      if (tile.owner !== account.key) throw fail('NOT_OWNER', 'This crop belongs to another farmer', 403);
      if (tile.stage !== 'ready' && tile.ready_at > this.now()) throw fail('CROP_NOT_READY', 'This crop is still growing', 409);
      this.requireRange(position, tile.position);
      const crop = tile.crop;
      const now = this.now();
      const harvestedAt = { ...tile.position };
      account.inventory[crop] = (account.inventory[crop] || 0) + 1;
      if (account.provider !== 'guest' && this.hasVerifiedWallet(account)) {
        account.payout_eligible_inventory[crop] = (account.payout_eligible_inventory[crop] || 0) + 1;
      }
      account.stats.harvested += 1;
      account.xp += CROPS[crop].xp;
      Object.assign(tile, { stage: 'wild', crop: null, owner: null, planted_at: null, ready_at: null, spawned_at: now });
      const anchor = this.chooseAnchor(tile.id, tile.anchor);
      tile.anchor = anchor.id;
      tile.position = this.positionFor(anchor);
      const event_id = this.event(account, 'crop_harvested', { tile_id: tile.id, crop, quantity: 1, position: harvestedAt });
      return { tile: this.publicTile(tile, account.key), account: this.view(identity), crop, quantity: 1, harvest_xp: CROPS[crop].xp, event_id };
    });
  }

  async sell(identity, input = {}, position) {
    const { crop, quantity = 1 } = input;
    const account = this.account(identity);
    return this.command(identity, 'sell', input, () => {
      if (!CROP_KINDS.includes(crop)) throw fail('INVALID_CROP', 'Unknown produce');
      if (!position || distance(position, BAZAAR.position) > BAZAAR.radius) throw fail('MARKET_REQUIRED', 'Carry produce to the bazaar stalls in the lower market', 409);
      const amount = Math.floor(Number(quantity));
      if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw fail('INVALID_QUANTITY', 'Sell between 1 and 20 produce at a time');
      const held = account.inventory[crop] || 0;
      if (held < amount) throw fail('INVENTORY_TOO_LOW', `You only carry ${held} ${CROPS[crop].label.toLowerCase()}`, 409);
      const total = CROPS[crop].sell * amount;
      const creditsBefore = account.credits;
      account.inventory[crop] = held - amount;
      account.credits += total;
      const payoutEligibleUnits = Math.min(amount, account.payout_eligible_inventory[crop] || 0);
      const payoutEligibleCredits = payoutEligibleUnits * CROPS[crop].sell;
      account.payout_eligible_inventory[crop] -= payoutEligibleUnits;
      account.payout_eligible_credits += payoutEligibleCredits;
      account.stats.sold += amount;
      account.stats.credits_from_sales += total;
      account.xp += 15 * amount;
      const event_id = this.event(account, 'market_sale', {
        crop, quantity: amount, unit_price: CROPS[crop].sell, credits: total,
        payout_eligible_credits: payoutEligibleCredits,
        credits_before: creditsBefore, credits_after: account.credits,
      });
      return { account: this.view(identity), sold: amount, crop, credits: total, event_id };
    });
  }

  /** Grants a quest reward once per account; the request id makes retries safe. */
  async awardQuest(identity, input = {}) {
    const { quest_id } = input;
    const account = this.account(identity);
    return this.command(identity, 'quest', input, () => {
      const quest = questById(quest_id);
      if (!quest) throw fail('UNKNOWN_QUEST', 'That quest does not exist', 404);
      account.quests ||= {};
      if (account.quests[quest.id]) throw fail('QUEST_ALREADY_COMPLETED', 'That quest reward was already claimed', 409);
      const completedAt = new Date(this.now()).toISOString();
      account.credits += quest.reward_credits;
      account.quests[quest.id] = { status: 'complete', completed_at: completedAt, credits: quest.reward_credits };
      const event_id = this.event(account, 'quest_completed', { quest_id: quest.id, credits: quest.reward_credits });
      return {
        account: this.view(identity),
        quest: { id: quest.id, title: quest.title, reward_credits: quest.reward_credits, completed_at: completedAt },
        event_id,
      };
    });
  }

  /**
   * Discovery progress is reported by the browser but rewarded here. Each
   * landmark is checked against the server catalog, and every completed group
   * pays once through the same idempotent command + ledger used by selling.
   * A replayed request, a refreshed journal or a second browser cannot claim
   * the same group twice.
   */
  async reportDiscoveries(identity, input = {}) {
    if (!Array.isArray(input.found)) throw fail('INVALID_DISCOVERIES', 'Discovery reports need a list of landmarks');
    const known = new Set(DISCOVERY_SITE_IDS);
    const found = input.found.filter(id => typeof id === 'string' && known.has(id));
    const requestId = input?.request_id == null ? `server:${randomUUID()}` : String(input.request_id);
    const replay = this.state.idempotency.some(entry => entry.key === `${identity.key}:discovery:${requestId}`);
    const result = await this.command(identity, 'discovery', input, () => {
      const account = this.account(identity);
      let added = 0;
      for (const id of [...new Set(found)]) {
        if (account.discovery.sites.includes(id)) continue;
        account.discovery.sites.push(id);
        added += 1;
      }
      const rewards = [];
      for (const group of completedDiscoveryGroups(account.discovery.sites)) {
        if (account.discovery.rewarded_groups.includes(group.id)) continue;
        account.discovery.rewarded_groups.push(group.id);
        account.credits += group.reward;
        this.event(account, 'discovery_reward', {
          group_id: group.id, group_label: group.label, credits: group.reward, sites: [...group.sites],
        });
        rewards.push({ group_id: group.id, label: group.label, credits: group.reward });
      }
      if (added || rewards.length) account.updated_at = new Date(this.now()).toISOString();
      return { account: this.view(identity), added, rewards };
    });
    // A retry must not replay the celebratory "+5" prompt even though the
    // stored settlement result is identical.
    return replay ? { ...result, added: 0, rewards: [] } : result;
  }

  /** Equipment commands all run through the same idempotent account transaction. */
  async equipmentCommand(identity, input = {}) {
    if (input.action === 'buy') return this.buyEquipment(identity, input);
    if (input.action === 'equip') return this.equipItem(identity, input);
    if (input.action === 'unequip') return this.unequipItem(identity, input);
    if (input.action === 'use_potion') return this.usePotion(identity, input);
    throw fail('INVALID_EQUIPMENT_ACTION', 'Unknown equipment action');
  }

  requireEquipmentRequest(input) {
    if (typeof input?.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Equipment requests need a valid request ID');
    return input.request_id;
  }

  async buyEquipment(identity, input = {}) {
    this.requireEquipmentRequest(input);
    const item = EQUIPMENT[input.item_id];
    if (!item || item.starter) throw fail('ITEM_NOT_FOR_SALE', 'That item cannot be purchased');
    return this.command(identity, 'equipment_buy', input, () => {
      const account = this.account(identity);
      if (account.credits < item.price) throw fail('INSUFFICIENT_CREDITS', `${item.name} costs ${item.price} credits`, 409);
      const creditsBefore = account.credits;
      const eligibleBefore=account.payout_eligible_credits;
      this.debitCredits(account,item.price);
      account.inventory[item.id] = (account.inventory[item.id] || 0) + 1;
      account.updated_at = new Date(this.now()).toISOString();
      this.event(account, 'equipment_purchase', {
        item_id: item.id, price: item.price, credits_before: creditsBefore, credits_after: account.credits,
        payout_eligible_credits_spent:eligibleBefore-account.payout_eligible_credits,
      });
      return { account: this.view(identity), item: { ...item }, owned: account.inventory[item.id], credits_spent: item.price };
    });
  }

  async equipItem(identity, input = {}) {
    this.requireEquipmentRequest(input);
    const item = EQUIPMENT[input.item_id];
    if (!item || !EQUIPMENT_SLOTS.includes(item.slot)) throw fail('INVALID_EQUIPMENT', 'Choose a weapon or armor to equip');
    return this.command(identity, 'equipment_equip', input, () => {
      const account = this.account(identity);
      if ((account.inventory[item.id] || 0) < 1) throw fail('NOT_OWNED', `You do not own ${item.name}`, 403);
      account.equipped[item.slot] = item.id;
      account.updated_at = new Date(this.now()).toISOString();
      this.event(account, 'equipment_equipped', { item_id: item.id, slot: item.slot });
      return { account: this.view(identity), item: { ...item }, equipped: { ...account.equipped } };
    });
  }

  async unequipItem(identity, input = {}) {
    this.requireEquipmentRequest(input);
    if (!EQUIPMENT_SLOTS.includes(input.slot)) throw fail('INVALID_EQUIPMENT', 'Choose a weapon or armor slot to clear');
    return this.command(identity, 'equipment_unequip', input, () => {
      const account = this.account(identity);
      const previous = account.equipped[input.slot];
      account.equipped[input.slot] = null;
      account.updated_at = new Date(this.now()).toISOString();
      this.event(account, 'equipment_unequipped', { item_id: previous, slot: input.slot });
      return { account: this.view(identity), slot: input.slot, equipped: { ...account.equipped } };
    });
  }

  /** Consumable settlement is server-owned so cave hits cannot forge a potion. */
  async usePotion(identity, input = {}) {
    this.requireEquipmentRequest(input);
    return this.command(identity, 'potion_used', input, () => {
      const account = this.account(identity);
      const held = account.inventory.health_potion || 0;
      if (held < 1) throw fail('POTION_NOT_OWNED', 'You have no health potions', 409);
      account.inventory.health_potion = held - 1;
      cleanHotbar(account);
      account.updated_at = new Date(this.now()).toISOString();
      this.event(account, 'potion_used', { heal: EQUIPMENT.health_potion.heal, run_id: input.run_id || null });
      return { account: this.view(identity), heal: EQUIPMENT.health_potion.heal, remaining: account.inventory.health_potion };
    });
  }

  /**
   * Three persistent hotbar slots. Only owned catalogue items can be assigned,
   * only consumables can be used, and every settlement is idempotent. The
   * selected slot is presentation state and stays in the browser.
   */
  async hotbarCommand(identity, input = {}) {
    this.requireEquipmentRequest(input);
    const action = input.action;
    const slot = Number(input.slot);
    if (!['assign', 'clear', 'use'].includes(action)) throw fail('INVALID_HOTBAR_ACTION', 'Unknown hotbar action');
    if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SLOTS) throw fail('INVALID_HOTBAR_SLOT', 'Choose one of the three hotbar slots');
    if (action === 'assign') {
      const item = EQUIPMENT[input.item_id];
      if (!item) throw fail('INVALID_EQUIPMENT', 'Choose a known item');
      return this.command(identity, 'hotbar_assign', input, () => {
        const account = this.account(identity);
        if ((account.inventory[item.id] || 0) < 1) throw fail('NOT_OWNED', `You do not own ${item.name}`, 403);
        account.hotbar[slot] = item.id;
        account.updated_at = new Date(this.now()).toISOString();
        this.event(account, 'hotbar_assigned', { slot, item_id: item.id });
        return { account: this.view(identity), slot, item: { ...item }, hotbar: [...account.hotbar] };
      });
    }
    if (action === 'clear') {
      return this.command(identity, 'hotbar_clear', input, () => {
        const account = this.account(identity);
        const previous = account.hotbar[slot];
        if (!previous) return { account: this.view(identity), slot, item_id: null, hotbar: [...account.hotbar] };
        account.hotbar[slot] = null;
        account.updated_at = new Date(this.now()).toISOString();
        this.event(account, 'hotbar_cleared', { slot, item_id: previous });
        return { account: this.view(identity), slot, item_id: previous, hotbar: [...account.hotbar] };
      });
    }
    return this.command(identity, 'hotbar_use', input, () => {
      const account = this.account(identity);
      const itemId = account.hotbar[slot];
      if (!itemId) throw fail('HOTBAR_EMPTY', 'That hotbar slot is empty', 409);
      const item = EQUIPMENT[itemId];
      if (!item || item.slot !== 'consumable') throw fail('HOTBAR_NOT_CONSUMABLE', 'Only consumables can be used from the hotbar', 409);
      if ((account.inventory[itemId] || 0) < 1) {
        account.hotbar[slot] = null;
        throw fail('NOT_OWNED', `You have no ${item.name} left`, 409);
      }
      account.inventory[itemId] -= 1;
      account.updated_at = new Date(this.now()).toISOString();
      cleanHotbar(account);
      this.event(account, 'hotbar_used', { slot, item_id: itemId, heal: item.heal || 0, context: input.context || 'world' });
      return { account: this.view(identity), slot, item: { ...item }, heal: item.heal || 0,
        remaining: account.inventory[itemId], hotbar: [...account.hotbar] };
    });
  }

  /** The cave receives a snapshot of owned gear; it never reads the browser. */
  loadout(identity) {
    const account = this.account(identity, { touch: false });
    return equipmentLoadout(account.inventory, account.equipped);
  }

  /** Play time accrues credits; the client sends elapsed seconds, the server caps and audits them. */
  async heartbeat(identity, { seconds = 0 } = {}) {
    const account = this.account(identity);
    const elapsed = Math.floor(Number(seconds));
    if (!Number.isFinite(elapsed) || elapsed < 0) throw fail('INVALID_HEARTBEAT', 'Invalid play time');
    const accepted = clamp(elapsed, 0, 30);
    const before = Math.floor((account.seconds_played / 60) * this.creditsPerMinute);
    account.seconds_played += accepted;
    const after = Math.floor((account.seconds_played / 60) * this.creditsPerMinute);
    const earned = after - before;
    if (earned > 0) { account.credits += earned; account.time_credits += earned; }
    await this.persist();
    return { account: this.view(identity), accepted_seconds: accepted, credits_earned: earned };
  }

  requireCaveRunId(value) {
    if (typeof value !== 'string' || !/^cave-[a-f0-9-]{36}$/.test(value)) throw fail('INVALID_CAVE_RUN', 'Invalid cave run ID');
    return value;
  }

  requireCaveSite(siteId) {
    if (!isCaveSiteId(siteId)) throw fail('INVALID_CAVE_SITE', 'Unknown cave entrance');
    return siteId;
  }

  requireCaveDepth(depth) {
    if (!Number.isInteger(depth) || depth < 1 || depth > CAVE_CONTRACT.max_depth) throw fail('INVALID_CAVE_DEPTH', 'Cave depth is out of range');
    return depth;
  }

  cleanCaveItems(items) {
    const clean = Object.fromEntries(CAVE_LOOT_ITEMS.map(kind => [kind, 0]));
    if (items && typeof items === 'object') {
      for (const kind of CAVE_LOOT_ITEMS) {
        const value = Math.floor(Number(items[kind]) || 0);
        if (!Number.isFinite(value) || value < 0 || value > 999) throw fail('INVALID_CAVE_LOOT', 'Cave loot counts are bounded');
        clean[kind] = value;
      }
    }
    return clean;
  }

  /**
   * Extraction is the single durable commit point for a cave expedition.
   * Everything carried is validated and bounded here; the request id is the
   * run id, so a retried exit can never pay twice.
   */
  async settleCaveExtraction(identity, input = {}) {
    const runId = this.requireCaveRunId(input.run_id);
    const siteId = this.requireCaveSite(input.site_id);
    const depth = this.requireCaveDepth(input.depth);
    const credits = Number(input.credits ?? 0), xp = Number(input.xp ?? 0);
    if (!Number.isInteger(credits) || credits < 0 || credits > CAVE_CONTRACT.run.carry_cap_credits) throw fail('INVALID_CAVE_LOOT', 'Carried credits are out of range');
    if (!Number.isInteger(xp) || xp < 0 || xp > CAVE_CONTRACT.run.carry_cap_xp) throw fail('INVALID_CAVE_LOOT', 'Carried experience is out of range');
    const items = this.cleanCaveItems(input.items);
    const knownRelics = new Map(CAVE_RELICS.map(relic => [relic.id, relic]));
    const relics = Array.isArray(input.relics) ? [...new Set(input.relics)] : [];
    if (relics.some(id => typeof id !== 'string' || !knownRelics.has(id))) throw fail('INVALID_CAVE_RELIC', 'Unknown cave relic');
    const kills = Math.max(0, Math.min(999, Math.floor(Number(input.kills) || 0)));
    const gathered = Math.max(0, Math.min(999, Math.floor(Number(input.gathered) || 0)));
    const requestId = input.request_id === undefined ? runId : String(input.request_id);
    const account = this.account(identity);
    return this.command(identity, 'cave_extract', { request_id: requestId, run_id: runId }, () => {
      const creditsBefore = account.credits, xpBefore = account.xp;
      const levelBefore = levelFor(xpBefore).level;
      account.credits += credits;
      account.xp += xp;
      account.stats.cave_kills += kills;
      account.stats.cave_gathered += gathered;
      account.stats.cave_runs += 1;
      account.cave ||= emptyCaveProgress();
      account.cave.runs_extracted += 1;
      account.cave.deepest_depth = Math.max(account.cave.deepest_depth || 0, depth);
      account.cave.entrances ||= {};
      account.cave.entrances[siteId] = Math.max(account.cave.entrances[siteId] || 0, depth);
      account.cave.relics ||= [];
      const newRelics = relics.filter(id => !account.cave.relics.includes(id));
      account.cave.relics.push(...newRelics);
      account.updated_at = new Date(this.now()).toISOString();
      const levelAfter = levelFor(account.xp).level;
      const settlement = {
        run_id: runId, site_id: siteId, depth, credits, xp, items,
        relics: newRelics.map(id => ({ id, name: knownRelics.get(id).name })),
        kills, gathered, credits_before: creditsBefore, credits_after: account.credits,
        xp_before: xpBefore, xp_after: account.xp, level_before: levelBefore, level_after: levelAfter,
      };
      const event_id = this.event(account, 'cave_extracted', settlement);
      return { account: this.view(identity), settlement, event_id };
    });
  }

  /**
   * Balanced death settlement. Carried loot is lost (it was never banked) and
   * a small capped toll is taken from spendable internal credits. Equipment,
   * produce, banked credits, XP and payout-eligible credits are preserved.
   */
  async settleCaveDeath(identity, input = {}) {
    const runId = this.requireCaveRunId(input.run_id);
    const siteId = this.requireCaveSite(input.site_id || 'cave-north');
    const depth = this.requireCaveDepth(input.depth || 1);
    const carriedCredits = Math.max(0, Math.min(CAVE_CONTRACT.run.carry_cap_credits, Math.floor(Number(input.carried_credits) || 0)));
    const carriedItems = this.cleanCaveItems(input.carried_items);
    const requestId = input.request_id === undefined ? runId : String(input.request_id);
    const account = this.account(identity);
    return this.command(identity, 'cave_death', { request_id: requestId, run_id: runId }, () => {
      const creditsBefore = account.credits;
      const lost = caveDeathToll(account.credits, account.payout_eligible_credits);
      if (lost > 0) account.credits -= lost;
      account.stats.cave_deaths += 1;
      account.cave ||= emptyCaveProgress();
      account.cave.deaths += 1;
      account.updated_at = new Date(this.now()).toISOString();
      const details = {
        run_id: runId, site_id: siteId, depth, credits_lost: lost,
        carried_lost_credits: carriedCredits, carried_lost_items: carriedItems,
        credits_before: creditsBefore, credits_after: account.credits,
        preserved_equipment: true,
      };
      const event_id = this.event(account, 'cave_defeat', details);
      return {
        reason: 'cave_defeat', lost_credits: lost, credits: account.credits,
        carried_lost: { credits: carriedCredits, items: carriedItems },
        account: this.view(identity), event_id,
      };
    });
  }

  /**
   * Legacy name kept for older callers. It now routes through the balanced
   * death settlement instead of zeroing every internal credit.
   */
  async forfeitCredits(identity, input = {}) {
    if (input.reason !== 'cave_defeat') throw fail('INVALID_REASON', 'Only cave defeats forfeit credits');
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Invalid defeat settlement ID');
    return this.settleCaveDeath(identity, {
      run_id: input.request_id, request_id: input.request_id,
      site_id: input.site_id || 'cave-north', depth: input.depth || 1,
      carried_credits: input.carried_credits || 0, carried_items: input.carried_items || {},
    });
  }

  async linkWallet(identity, { display_name } = {}) {
    const account = this.account(identity);
    if (display_name !== undefined) {
      const name = String(display_name).trim();
      if (!NICKNAME.test(name)) throw fail('INVALID_NAME', 'Name must be 2-24 letters, numbers, spaces, _ or -');
      account.display_name = name;
    }
    account.updated_at = new Date(this.now()).toISOString();
    await this.persist();
    return { account: this.view(identity) };
  }

  /** A public address can be provided without a signature, but is never owned by that act. */
  async setWalletAddress(identity, { wallet_address } = {}) {
    const account = this.account(identity);
    if (account.provider === 'guest') throw fail('SIGN_IN_REQUIRED', 'Sign in before linking a wallet', 403);
    if (wallet_address !== null && !validSolanaAddress(wallet_address)) throw fail('INVALID_WALLET', 'Enter a valid public Solana address');
    account.wallet_address = wallet_address;
    account.wallet_status = wallet_address === null ? 'unlinked' : 'unverified';
    account.wallet_links = [];
    account.updated_at = new Date(this.now()).toISOString();
    await this.persist();
    return { account: this.view(identity) };
  }

  async createWalletChallenge(identity, { wallet_address, domain } = {}) {
    const account = this.account(identity);
    if (account.provider === 'guest') throw fail('SIGN_IN_REQUIRED', 'Sign in before linking a wallet', 403);
    const address = String(wallet_address || '').trim();
    if (!validSolanaAddress(address)) throw fail('INVALID_WALLET', 'Connect a valid public Solana wallet');
    const host = String(domain || '').toLowerCase();
    if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) throw fail('INVALID_DOMAIN', 'Wallet challenge domain is invalid');
    const now = this.now(), expires = now + WALLET_CHALLENGE_TTL_MS;
    const challenge = {
      id: `wch_${randomUUID()}`, user_id: account.user_id, account_key: account.key, address, domain: host,
      nonce: randomBytes(18).toString('base64url'), issued_at: new Date(now).toISOString(), expires_at: new Date(expires).toISOString(), consumed_at: null,
    };
    challenge.message = [
      'Last Seat wallet verification', `Domain: ${host}`, `Account: ${account.user_id}`, `Wallet: ${address}`,
      `Nonce: ${challenge.nonce}`, `Issued At: ${challenge.issued_at}`, `Expiration Time: ${challenge.expires_at}`,
      '', 'This request links a public wallet. It does not authorize a transaction.',
    ].join('\n');
    this.state.wallet_challenges.push(challenge);
    this.state.wallet_challenges = this.state.wallet_challenges.filter(value => !value.consumed_at && Date.parse(value.expires_at) > now - WALLET_CHALLENGE_TTL_MS).slice(-500);
    await this.persist();
    return { challenge: { id: challenge.id, address, message: challenge.message, issued_at: challenge.issued_at, expires_at: challenge.expires_at } };
  }

  async verifyWalletChallenge(identity, { challenge_id, wallet_address, signature } = {}, domain) {
    const account = this.account(identity);
    if (account.provider === 'guest') throw fail('SIGN_IN_REQUIRED', 'Sign in before linking a wallet', 403);
    const challenge = this.state.wallet_challenges.find(value => value.id === challenge_id);
    if (!challenge || challenge.account_key !== account.key || challenge.user_id !== account.user_id) throw fail('CHALLENGE_NOT_FOUND', 'Wallet challenge was not issued for this account', 404);
    if (challenge.consumed_at) throw fail('CHALLENGE_USED', 'Wallet challenge has already been used', 409);
    if (Date.parse(challenge.expires_at) <= this.now()) throw fail('CHALLENGE_EXPIRED', 'Wallet challenge expired', 409);
    if (challenge.domain !== String(domain || '').toLowerCase()) throw fail('CHALLENGE_DOMAIN_MISMATCH', 'Wallet challenge belongs to another domain', 403);
    if (challenge.address !== String(wallet_address || '')) throw fail('WALLET_MISMATCH', 'The signing wallet does not match the challenge', 403);
    if (!verifySolanaMessage(challenge.address, challenge.message, String(signature || ''))) throw fail('INVALID_SIGNATURE', 'Wallet signature could not be verified', 403);
    const linkedElsewhere = Object.values(this.state.accounts).some(value => value.key !== account.key && value.wallet_links?.some(link => link.chain === 'solana' && link.address === challenge.address && link.primary && link.verified_at));
    if (linkedElsewhere) throw fail('WALLET_ALREADY_LINKED', 'That wallet is already verified by another account', 409);
    challenge.consumed_at = new Date(this.now()).toISOString();
    for (const link of account.wallet_links) link.primary = false;
    let link = account.wallet_links.find(value => value.chain === 'solana' && value.address === challenge.address);
    if (!link) {
      link = { id: `wal_${randomUUID()}`, user_id: account.user_id, chain: 'solana', address: challenge.address, verified_at: challenge.consumed_at, created_at: challenge.consumed_at, primary: true };
      account.wallet_links.push(link);
    } else Object.assign(link, { verified_at: challenge.consumed_at, primary: true });
    account.wallet_address = challenge.address;
    account.wallet_status = 'verified';
    account.updated_at = challenge.consumed_at;
    await this.persist();
    return { account: this.view(identity), wallet: { id: link.id, address: link.address, verified_at: link.verified_at, primary: true } };
  }

  /** A signed-in visitor keeps their character and plaza position across devices. */
  async saveProfile(identity, { avatar, appearance, position } = {}) {
    const account = this.account(identity);
    const profile = account.profile || { avatar: null, appearance: null, position: null, saved_at: null };
    if (avatar !== undefined) {
      if (!SAVED_AVATARS.includes(avatar)) throw fail('INVALID_AVATAR', 'That character is not available');
      profile.avatar = avatar;
    }
    if (appearance !== undefined) {
      const normalized = sanitizeAppearance(appearance);
      if (normalized) profile.appearance = normalized;
      else delete profile.appearance;
    }
    if (position !== undefined) {
      const x = Number(position?.x), y = Number(position?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < WORLD_BOUNDS.minX || x > WORLD_BOUNDS.maxX || y < WORLD_BOUNDS.minY || y > WORLD_BOUNDS.maxY) {
        throw fail('INVALID_POSITION', 'That saved position is outside the world');
      }
      profile.position = { x: Math.round(x), y: Math.round(y) };
    }
    if (avatar === undefined && appearance === undefined && position === undefined) throw fail('EMPTY_PROFILE', 'Nothing to save');
    profile.saved_at = new Date(this.now()).toISOString();
    account.profile = profile;
    await this.persist();
    return { account: this.view(identity), saved: { ...profile, position: profile.position ? { ...profile.position } : null } };
  }

  async requestPayout(identity, input = {}) {
    if (!identity || identity.provider === 'guest') throw fail('SIGN_IN_REQUIRED', 'Sign in before requesting a payout', 403);
    if (!this.payoutService) throw fail('PAYOUTS_DISABLED', 'The payout service is not configured', 503);
    return this.payoutService.request(identity, input);
  }

  /** A guest's progress follows them into the account they just signed into. */
  async adopt(visitorKey, identity) {
    const target = this.account(identity);
    const receiptKey = `${visitorKey}->${identity.key}`;
    if (this.state.merge_receipts.some(receipt => receipt.key === receiptKey)) return { account: this.view(identity), merged: false, already_merged: true };
    const guest = visitorKey && visitorKey !== identity.key ? this.state.accounts[visitorKey] : null;
    if (!guest) return { account: this.view(identity), merged: false };
    target.credits += guest.credits;
    target.xp += guest.xp;
    target.seconds_played += guest.seconds_played;
    target.time_credits += guest.time_credits;
    for (const kind of CROP_KINDS) target.inventory[kind] = (target.inventory[kind] || 0) + (guest.inventory[kind] || 0);
    for (const id of EQUIPMENT_IDS) {
      const inherent = id === STARTER_EQUIPMENT.weapon ? 1 : 0;
      target.inventory[id] = (target.inventory[id] || 0) + Math.max(0, (guest.inventory?.[id] || 0) - inherent);
    }
    for (const slot of EQUIPMENT_SLOTS) {
      const carried = guest.equipped?.[slot];
      if (carried && EQUIPMENT[carried]?.slot === slot && (target.inventory[carried] || 0) > 0) target.equipped[slot] = carried;
    }
    cleanHotbar(target);
    for (const [index, id] of (guest.hotbar || []).entries()) {
      if (index >= HOTBAR_SLOTS || target.hotbar[index] || !id || !EQUIPMENT[id] || (target.inventory[id] || 0) < 1) continue;
      target.hotbar[index] = id;
    }
    for (const stat of Object.keys(target.stats)) target.stats[stat] += guest.stats[stat] || 0;
    // The guest's rewarded groups travel with its credits, so signing in can
    // never claim the same completion a second time.
    for (const id of guest.discovery?.sites || []) if (!target.discovery.sites.includes(id)) target.discovery.sites.push(id);
    for (const id of guest.discovery?.rewarded_groups || []) if (!target.discovery.rewarded_groups.includes(id)) target.discovery.rewarded_groups.push(id);
    // Quest completion is an account-level reward receipt. Carry it with guest
    // credits so signing in cannot claim the same quest a second time.
    target.quests ||= {};
    for (const [id, completion] of Object.entries(guest.quests || {})) {
      if (!target.quests[id]) target.quests[id] = structuredClone(completion);
    }
    target.cave ||= emptyCaveProgress();
    const guestCave = guest.cave || emptyCaveProgress();
    target.cave.deepest_depth = Math.max(target.cave.deepest_depth || 0, guestCave.deepest_depth || 0);
    target.cave.entrances ||= {};
    for (const [siteId, depth] of Object.entries(guestCave.entrances || {})) {
      target.cave.entrances[siteId] = Math.max(target.cave.entrances[siteId] || 0, depth);
    }
    target.cave.relics = [...new Set([...(target.cave.relics || []), ...(guestCave.relics || [])])];
    target.cave.runs_extracted = (target.cave.runs_extracted || 0) + (guestCave.runs_extracted || 0);
    target.cave.deaths = (target.cave.deaths || 0) + (guestCave.deaths || 0);
    for (const tile of Object.values(this.state.tiles)) if (tile.owner === visitorKey) tile.owner = identity.key;
    this.state.merge_receipts.push({ key: receiptKey, guest_key: visitorKey, account_key: identity.key, user_id: target.user_id, merged_at: new Date(this.now()).toISOString() });
    this.state.merge_receipts = this.state.merge_receipts.slice(-5_000);
    target.updated_at = new Date(this.now()).toISOString();
    delete this.state.accounts[visitorKey];
    await this.persist();
    return { account: this.view(identity), merged: true };
  }

  health() {
    return {
      status: 'ok',
      storage: this.store.mode,
      accounts: Object.keys(this.state.accounts).length,
      tiles: Object.keys(this.state.tiles).length,
      queued_payouts: this.state.payouts.filter(payout => payout.status === 'queued').length,
      payouts_enabled: this.payoutsEnabled,
    };
  }
}
