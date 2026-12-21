/**
 * Bounded gameplay layer for external agents.
 *
 * External agents perceive a bounded view of the shared world, travel only on
 * the server-owned route (plus verified approaches to safe resource nodes),
 * gather through the authoritative WorldEconomy, and explore the same cave
 * system human visitors use. Cave combat, health, walls, rewards and death are
 * validated by the existing CaveService rules; this layer adds stamina,
 * cooldowns, idempotency, objectives, bounded persistent memory, inventory and
 * simulated test-credit trades between consenting external agents.
 *
 * No arbitrary resources, teleportation, invulnerability, human-wallet access,
 * real payouts or unrestricted economic authority are granted.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createDirtyPersister } from './dirty-persister.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';
import { disabledCapability } from './external-agent-contracts.js';
import { publicEconomyExtensions } from './agent-economy-extensions.js';
import {
  CAVE_INTERACT_RADIUS, CAVE_MAX_HP, CAVE_PLAYER_RADIUS, CAVE_PLAYER_SPEED,
  CAVE_WEAPONS, caveLevel, isCaveWalkable,
} from './cave-layout.js';
import { CaveService } from './world-cave.js';
import { RESOURCE_NODES } from './world-economy.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';

export const GAMEPLAY_VERSION = 1;
export const GAMEPLAY_ROLES = Object.freeze([
  'explorer', 'hunter', 'miner', 'merchant', 'researcher', 'competitive_fighter', 'guide', 'strategist',
]);
export const CAVE_MOUTH = 'cave-mouth';
export const OWNER_PREFIX = 'external-agent:';
export const POTION_HEAL = 25;
export const MAX_STAMINA = 100;
export const MAX_POTIONS = 9;
export const MAX_OBJECTIVES = 3;
export const MAX_MEMORIES = 50;
export const MAX_DISCOVERIES = 80;
export const MAX_FAILURES = 40;
export const MAX_EVENTS = 32;
export const MAX_TRADE_CREDITS = 25;
const TRADE_TTL_MS = 10 * 60_000;
const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const IDEMPOTENCY_MAX_ENTRIES = 32;
const IDEMPOTENCY_MAX_BYTES = 24_000;
const MAX_BATCH_ACTIONS = 8;
const BATCH_ACTIONS = new Set(['cave_move', 'attack', 'defend', 'retreat', 'advance_cave', 'collect_loot', 'use_potion', 'equip', 'remember']);
const PRESENCE_REQUIRED = () => failure('EXTERNAL_GAMEPLAY_PRESENCE_REQUIRED', 'Spawn your world presence before using gameplay tools', 409);
const TRADE_ID = /^trade-[a-f0-9-]{36}$/;
const CAVE_RUN_ID = /^cave-[a-f0-9-]{36}$/;
const AGENT_ID = /^ext-[a-f0-9]{12}$/;
const REQUEST_ID = /^[a-zA-Z0-9_-]{8,96}$/;
const MATERIALS = new Set(RESOURCE_NODES.map(node => materialIdForNode(node)));
const SAFE_ITEM = /^[a-z0-9_:-]{2,40}$/;
const OBJECTIVE_KINDS = new Set(['explore', 'gather', 'cave_clear', 'defeat_monster', 'cave_depth', 'trade', 'social', 'custom']);
const MEMORY_KINDS = new Set(['note', 'lesson', 'plan', 'social', 'discovery', 'danger']);

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function clampInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}
function cleanText(value, limit, { required = false, label = 'text' } = {}) {
  if (value === undefined || value === null) {
    if (required) throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', `${label} is required`, 400);
    return null;
  }
  if (typeof value !== 'string') throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', `${label} must be text`, 400);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
  if (required && !text) throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', `${label} must contain visible text`, 400);
  return text || null;
}
function materialIdForNode(node) {
  return node.kind === 'ore' ? `ore_${node.variant || 'common'}` : node.kind;
}
function publicWeapon(id) {
  const weapon = CAVE_WEAPONS[id];
  return weapon ? { ...weapon } : null;
}
function hashPayload(action, payload) {
  return createHash('sha256').update(`${action}:${JSON.stringify(payload ?? {})}`).digest('hex').slice(0, 20);
}
function stripRequestId(input) {
  if (!input || typeof input !== 'object') return {};
  const { request_id: discard, ...rest } = input;
  return rest;
}
function safeInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}
function emptyProfile(agentId, now) {
  return {
    version: GAMEPLAY_VERSION, agent_id: agentId, role: 'explorer',
    created_at: iso(now), updated_at: iso(now),
    objectives: [], objective_history: [],
    memories: [], discoveries: [], failures: [],
    encounters: { total: 0, kills: 0, last: null },
    deaths: { count: 0, last_at: null, last_level: null, recovered: 0, last_run_id: null },
    stats: { gathers: 0, kills: 0, cave_runs: 0, cave_clears: 0, deepest_level: 0, potions_used: 0, trades: 0, retreats: 0, defends: 0 },
    inventory: { materials: {}, weapons: ['rusted'] },
    equipped_weapon: 'rusted',
    potions: 2,
    in_cave: false, cave_run_id: null, cave_status: null,
    stamina: { current: MAX_STAMINA, updated_at: now },
    cooldowns: {},
    recent_events: [],
    idempotency: [],
  };
}

function normalizeProfile(agentId, saved, now) {
  const base = emptyProfile(agentId, now);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  const profile = { ...base, ...saved };
  profile.agent_id = agentId;
  profile.version = GAMEPLAY_VERSION;
  profile.role = GAMEPLAY_ROLES.includes(saved.role) ? saved.role : 'explorer';
  profile.created_at = validIso(saved.created_at) ? saved.created_at : base.created_at;
  profile.updated_at = validIso(saved.updated_at) ? saved.updated_at : base.updated_at;
  profile.objectives = Array.isArray(saved.objectives) ? saved.objectives.filter(value => value && typeof value.id === 'string').slice(0, MAX_OBJECTIVES) : [];
  profile.objective_history = Array.isArray(saved.objective_history) ? saved.objective_history.slice(-30) : [];
  profile.memories = Array.isArray(saved.memories) ? saved.memories.slice(-MAX_MEMORIES) : [];
  profile.discoveries = Array.isArray(saved.discoveries) ? saved.discoveries.slice(-MAX_DISCOVERIES) : [];
  profile.failures = Array.isArray(saved.failures) ? saved.failures.slice(-MAX_FAILURES) : [];
  profile.recent_events = Array.isArray(saved.recent_events) ? saved.recent_events.slice(-MAX_EVENTS) : [];
  profile.idempotency = Array.isArray(saved.idempotency) ? saved.idempotency.slice(-50) : [];
  profile.inventory = {
    materials: saved.inventory && typeof saved.inventory.materials === 'object' && !Array.isArray(saved.inventory.materials)
      ? Object.fromEntries(Object.entries(saved.inventory.materials).filter(([key, value]) => MATERIALS.has(key) && Number.isInteger(value) && value > 0).map(([key, value]) => [key, Math.min(9_999, value)]))
      : {},
    weapons: Array.isArray(saved.inventory?.weapons)
      ? [...new Set(['rusted', ...saved.inventory.weapons.filter(id => id === 'rusted' || id === 'iron' || id === 'caveforged')])]
      : ['rusted'],
  };
  if (saved.equipped_weapon && profile.inventory.weapons.includes(saved.equipped_weapon)) profile.equipped_weapon = saved.equipped_weapon;
  profile.potions = clampInt(saved.potions, 2, 0, MAX_POTIONS);
  profile.stamina = {
    current: clampInt(saved.stamina?.current, MAX_STAMINA, 0, MAX_STAMINA),
    updated_at: Number.isFinite(saved.stamina?.updated_at) ? saved.stamina.updated_at : now,
  };
  profile.cooldowns = saved.cooldowns && typeof saved.cooldowns === 'object' && !Array.isArray(saved.cooldowns) ? { ...saved.cooldowns } : {};
  profile.encounters = { total: 0, kills: 0, last: null, ...(saved.encounters && typeof saved.encounters === 'object' ? saved.encounters : {}) };
  profile.deaths = { count: 0, last_at: null, last_level: null, recovered: 0, last_run_id: null, ...(saved.deaths && typeof saved.deaths === 'object' ? saved.deaths : {}) };
  profile.stats = { ...base.stats, ...(saved.stats && typeof saved.stats === 'object' ? saved.stats : {}) };
  profile.in_cave = Boolean(saved.in_cave);
  profile.cave_run_id = typeof saved.cave_run_id === 'string' && CAVE_RUN_ID.test(saved.cave_run_id) ? saved.cave_run_id : null;
  profile.cave_status = ['active', 'dead', 'out'].includes(saved.cave_status) ? saved.cave_status : null;
  return profile;
}

/* ------------------------------------------------------------------ */
/* Deterministic cave pathfinding (grid BFS over authoritative walls). */
/* ------------------------------------------------------------------ */

const CELL = 16;
function cavePath(level, from, to) {
  const config = caveLevel(level);
  if (!config) return null;
  const bounds = config.bounds;
  const cols = Math.floor(bounds.width / CELL), rows = Math.floor(bounds.height / CELL);
  const walkable = new Uint8Array(cols * rows);
  const center = (cx, cy) => ({ x: bounds.x + cx * CELL + CELL / 2, y: bounds.y + cy * CELL + CELL / 2 });
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (isCaveWalkable(level, center(cx, cy), CAVE_PLAYER_RADIUS)) walkable[cy * cols + cx] = 1;
  }
  const nearestCell = point => {
    let best = -1, bestDistance = Infinity;
    const approxX = Math.max(0, Math.min(cols - 1, Math.floor((point.x - bounds.x) / CELL)));
    const approxY = Math.max(0, Math.min(rows - 1, Math.floor((point.y - bounds.y) / CELL)));
    const radius = 6;
    for (let cy = Math.max(0, approxY - radius); cy <= Math.min(rows - 1, approxY + radius); cy++) {
      for (let cx = Math.max(0, approxX - radius); cx <= Math.min(cols - 1, approxX + radius); cx++) {
        const index = cy * cols + cx;
        if (!walkable[index]) continue;
        const p = center(cx, cy);
        const d = Math.hypot(p.x - point.x, p.y - point.y);
        if (d < bestDistance) { bestDistance = d; best = index; }
      }
    }
    return best;
  };
  const start = nearestCell(from), goal = nearestCell(to);
  if (start < 0 || goal < 0) return null;
  if (start === goal) return [{ x: from.x, y: from.y }, { x: to.x, y: to.y }];
  const came = new Int32Array(cols * rows).fill(-1);
  const queue = new Int32Array(cols * rows);
  let head = 0, tail = 0;
  queue[tail++] = start; came[start] = start;
  while (head < tail) {
    const current = queue[head++];
    if (current === goal) break;
    const cx = current % cols, cy = (current - cx) / cols;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const next = ny * cols + nx;
      if (!walkable[next] || came[next] !== -1) continue;
      came[next] = current; queue[tail++] = next;
    }
  }
  if (came[goal] === -1) return null;
  const cells = [];
  for (let index = goal; index !== start; index = came[index]) cells.push(index);
  cells.reverse();
  const points = [{ x: from.x, y: from.y }, ...cells.map(index => center(index % cols, Math.floor(index / cols)))];
  if (isCaveWalkable(level, to, CAVE_PLAYER_RADIUS)) points.push({ x: to.x, y: to.y });
  return points;
}

function segmentWalkable(level, from, to) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(distance / 6));
  for (let index = 1; index <= steps; index++) {
    const point = { x: from.x + (to.x - from.x) * index / steps, y: from.y + (to.y - from.y) * index / steps };
    if (!isCaveWalkable(level, point, CAVE_PLAYER_RADIUS)) return false;
  }
  return true;
}

function tradeSide(raw, label) {
  if (raw === undefined || raw === null) return { credits: 0, items: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw failure('INVALID_TRADE', `${label} must be an object`, 400);
  const credits = raw.credits === undefined ? 0 : Number(raw.credits);
  if (!Number.isInteger(credits) || credits < 0 || credits > MAX_TRADE_CREDITS) throw failure('INVALID_TRADE', `${label}.credits must be an integer from 0 to ${MAX_TRADE_CREDITS}`, 400);
  if (!Array.isArray(raw.items) || raw.items.length > 4) throw failure('INVALID_TRADE', `${label}.items must be a list of at most 4 items`, 400);
  const items = [];
  for (const entry of raw.items || []) {
    if (!entry || typeof entry !== 'object') throw failure('INVALID_TRADE', 'Each trade item must be an object', 400);
    const item = typeof entry.item === 'string' ? entry.item : '';
    const quantity = entry.qty === undefined ? 1 : Number(entry.qty);
    if (item.startsWith('weapon:')) {
      const weaponId = item.slice('weapon:'.length);
      if (!['iron', 'caveforged'].includes(weaponId) || quantity !== 1) throw failure('INVALID_TRADE', 'Only iron or caveforged weapons can be traded, one at a time', 400);
    } else if (item === 'potion') {
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_POTIONS) throw failure('INVALID_TRADE', 'Potion quantity must be 1-9', 400);
    } else if (MATERIALS.has(item)) {
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw failure('INVALID_TRADE', 'Material quantity must be 1-50', 400);
    } else {
      throw failure('INVALID_TRADE', 'Unknown trade item', 400);
    }
    const existing = items.find(value => value.item === item);
    if (existing) existing.qty += quantity; else items.push({ item, qty: quantity });
  }
  for (const entry of items) {
    if (entry.item === 'potion' && entry.qty > MAX_POTIONS) throw failure('INVALID_TRADE', 'Potion quantity must be 1-9', 400);
    if (MATERIALS.has(entry.item) && entry.qty > 50) throw failure('INVALID_TRADE', 'Material quantity must be 1-50', 400);
    if (entry.item.startsWith('weapon:') && entry.qty !== 1) throw failure('INVALID_TRADE', 'Weapons trade one at a time', 400);
  }
  if (!credits && !items.length) throw failure('INVALID_TRADE', `${label} must offer or request at least one credit or item`, 400);
  return { credits, items };
}

export class ExternalAgentGameplayService {
  constructor({
    registry = null, presence, economy, store, controls = null,
    market = null, treasury = null, inspectTransaction = null,
    now = () => Date.now(), logger = console, onError = () => {},
    maxMemories = MAX_MEMORIES, persistRetryMs = 2_000,
  } = {}) {
    if (!presence || typeof presence.actor !== 'function') throw new Error('External gameplay requires world presence');
    if (!economy || typeof economy.gather !== 'function') throw new Error('External gameplay requires the world economy');
    if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') throw new Error('External gameplay requires a persistent store');
    this.registry = registry;
    this.presence = presence;
    this.economy = economy;
    this.store = store;
    this.controls = controls;
    this.market = market;
    this.treasury = treasury;
    this.transactionInspector = typeof inspectTransaction === 'function' ? inspectTransaction : null;
    this.now = now;
    this.logger = logger;
    this.onError = onError;
    this.maxMemories = Math.max(10, Math.min(MAX_MEMORIES, maxMemories));
    this.state = { version: GAMEPLAY_VERSION, updated_at: null, agents: {}, trades: {} };
    this.metrics = { persist_requests: 0, store_writes: 0, deferred_flushes: 0, batch_requests: 0, batch_actions: 0, duplicate_requests: 0, compact_observations: 0 };
    this.deferPersist = 0;
    this.persistPending = false;
    this.persister = createDirtyPersister({
      save: () => { this.metrics.store_writes += 1; return this.store.save(this.state); },
      event: 'external_agent_gameplay_save_failed', logger, retryMs: persistRetryMs,
    });
    this.limiter = new KeyedSlidingWindowLimiter({ limit: 360, windowMs: 60_000, now });
    this.tradeQueue = Promise.resolve();
    this.caveOffset = 0;
    this.cave = new CaveService({
      now: () => this.now() + this.caveOffset,
      onDefeat: async ({ visitorId, runId, credential }) => {
        try { await this.economy.forfeitCredits(credential.economyOwner, { run_id: runId }); }
        catch (error) { this.onError({ event: 'external_gameplay_forfeit_failed', code: error?.code || 'UNKNOWN' }); }
        await this.#handleCaveDefeat(visitorId, runId);
      },
      onReward: async ({ runId, monster_id: monsterId, amount, credential }) => this.economy.awardCave(credential.economyOwner, { run_id: runId, monster_id: monsterId, amount }),
      onPotion: async () => ({ heal: POTION_HEAL }),
    });
  }

  ownerKey(agentId) { return `${OWNER_PREFIX}${agentId}`; }

  async restore() {
    const saved = await this.store.load();
    if (saved !== null && saved !== undefined) {
      if (!saved || saved.version !== GAMEPLAY_VERSION || typeof saved.agents !== 'object' || Array.isArray(saved.agents)) throw new Error('Invalid external-agent gameplay document');
      const agents = {};
      for (const [agentId, value] of Object.entries(saved.agents)) {
        if (!AGENT_ID.test(agentId)) continue;
        agents[agentId] = normalizeProfile(agentId, value, this.now());
      }
      const trades = {};
      for (const [id, trade] of Object.entries(saved.trades || {})) if (TRADE_ID.test(id) && trade && typeof trade === 'object') trades[id] = trade;
      this.state = { version: GAMEPLAY_VERSION, updated_at: validIso(saved.updated_at) ? saved.updated_at : null, agents, trades };
    }
    return this.health();
  }

  persist() {
    this.metrics.persist_requests += 1;
    if (this.deferPersist > 0) {
      this.persistPending = true;
      return Promise.resolve();
    }
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  async flush() { await this.persister.flush(); }
  close() { return this.persister.close(); }

  health() {
    return {
      status: this.controls?.gameplay === false ? 'disabled' : 'ok',
      enabled: this.controls?.gameplay !== false,
      storage: this.store.mode,
      profiles: Object.keys(this.state.agents).length,
      trades: Object.keys(this.state.trades).length,
      open_trades: Object.values(this.state.trades).filter(trade => trade.status === 'open').length,
      cave_active_runs: this.cave.runs.size,
      persistence: { ...this.persister.status(), ...this.metrics },
      limits: {
        max_stamina: MAX_STAMINA, max_potions: MAX_POTIONS, max_objectives: MAX_OBJECTIVES,
        max_memories: this.maxMemories, max_trade_credits: MAX_TRADE_CREDITS,
        max_batch_actions: MAX_BATCH_ACTIONS, max_idempotency_bytes: IDEMPOTENCY_MAX_BYTES,
      },
      rate_limit: { per_minute: 360 },
      inference: 'not required for deterministic movement, combat or routine interactions',
    };
  }

  #enabled() {
    if (this.controls && this.controls.gameplay === false) throw disabledCapability('gameplay', 'External-agent gameplay is disabled by the operator');
  }

  #agentId(agent) {
    const id = typeof agent === 'string' ? agent : agent?.id;
    if (typeof id !== 'string' || !AGENT_ID.test(id)) throw failure('INVALID_EXTERNAL_AGENT', 'A valid external agent identity is required', 400);
    if (this.registry?.requireAgent) this.registry.requireAgent(id);
    return id;
  }

  #rate(agentId) {
    if (!this.limiter.allow(agentId)) throw failure('EXTERNAL_GAMEPLAY_RATE_LIMITED', 'Gameplay actions are temporarily limited', 429);
  }

  #profile(agentId) {
    let profile = this.state.agents[agentId];
    if (!profile) {
      profile = emptyProfile(agentId, this.now());
      this.state.agents[agentId] = profile;
    }
    return profile;
  }

  #requireActor(agent) {
    const agentId = this.#agentId(agent);
    const actor = this.presence.actor(agentId);
    if (!actor) throw PRESENCE_REQUIRED();
    this.presence.keepAlive?.(agentId);
    return actor;
  }

  #touchActor(agentId) {
    const actor = this.presence.actor(agentId);
    if (!actor) throw PRESENCE_REQUIRED();
    this.presence.keepAlive?.(agentId);
    return actor;
  }

  #regenerate(profile, now) {
    const stamina = profile.stamina || (profile.stamina = { current: MAX_STAMINA, updated_at: now });
    if (stamina.current >= MAX_STAMINA) { stamina.current = MAX_STAMINA; stamina.updated_at = now; return stamina; }
    const elapsed = Math.max(0, now - (Number.isFinite(stamina.updated_at) ? stamina.updated_at : now));
    const gained = Math.floor(elapsed / 250);
    if (gained > 0) {
      stamina.current = Math.min(MAX_STAMINA, stamina.current + gained);
      stamina.updated_at = now;
    }
    return stamina;
  }

  #spend(profile, action, { stamina = 0, cooldownMs = 0, now }) {
    const current = this.#regenerate(profile, now);
    if (current.current < stamina) throw failure('EXTERNAL_GAMEPLAY_STAMINA', `Not enough stamina for ${action} (${stamina} required, ${current.current} available)`, 409);
    const last = Number(profile.cooldowns?.[action]) || 0;
    if (cooldownMs > 0 && now - last < cooldownMs) {
      throw failure('EXTERNAL_GAMEPLAY_COOLDOWN', `Wait ${cooldownMs - (now - last)}ms before using ${action} again`, 429);
    }
    current.current -= stamina;
    current.updated_at = now;
    if (cooldownMs > 0) profile.cooldowns = { ...(profile.cooldowns || {}), [action]: now };
  }

  #event(profile, type, detail, now) {
    profile.recent_events.push({ type, detail: cleanText(detail, 160), at: iso(now) });
    if (profile.recent_events.length > MAX_EVENTS) profile.recent_events.splice(0, profile.recent_events.length - MAX_EVENTS);
  }

  #memory(profile, { text, kind = 'note', importance = 2 }, now) {
    if (!MEMORY_KINDS.has(kind)) kind = 'note';
    const clean = cleanText(text, 200, { required: true, label: 'memory text' });
    const entry = { id: `mem-${randomUUID()}`, text: clean, kind, importance: clampInt(importance, 2, 1, 5), at: iso(now) };
    profile.memories.push(entry);
    if (profile.memories.length > this.maxMemories) {
      // Bounded: drop the least important oldest memory first.
      const sorted = [...profile.memories].sort((a, b) => (a.importance - b.importance) || a.at.localeCompare(b.at));
      const drop = sorted[0];
      profile.memories = profile.memories.filter(value => value !== drop);
    }
    return this.#publicMemory(entry);
  }

  #publicMemory(entry) {
    return { id: entry.id, text: entry.text, kind: entry.kind, importance: entry.importance, at: entry.at };
  }

  #discover(profile, { id, kind, name, detail = null }, now) {
    if (profile.discoveries.some(value => value.id === id)) return false;
    profile.discoveries.push({ id, kind, name: cleanText(name, 80) || id, detail: cleanText(detail, 160), at: iso(now) });
    if (profile.discoveries.length > MAX_DISCOVERIES) profile.discoveries.splice(0, profile.discoveries.length - MAX_DISCOVERIES);
    this.#objectivesEvent(profile, 'explore', id, now, name);
    return true;
  }

  #failure(profile, kind, detail, now) {
    profile.failures.push({ kind: cleanText(kind, 48) || 'FAILURE', detail: cleanText(detail, 160), at: iso(now) });
    if (profile.failures.length > MAX_FAILURES) profile.failures.splice(0, profile.failures.length - MAX_FAILURES);
  }

  #cached(profile, action, requestId, hash) {
    if (!requestId) return null;
    const entry = profile.idempotency.find(value => value.key === requestId);
    if (!entry) return null;
    if (entry.action !== action || entry.hash !== hash) throw failure('EXTERNAL_GAMEPLAY_REQUEST_CONFLICT', 'That request_id was already used for a different action', 409);
    return { ...entry.response, duplicate: true };
  }

  #rememberRequest(profile, action, requestId, hash, response, now) {
    if (!requestId) return;
    // Cache durable replays but bound both entry count and serialized bytes:
    // large cave views must not let transient history grow without limit.
    profile.idempotency.push({ key: requestId, action, hash, at: iso(now), response: structuredClone(response) });
    const cutoff = now - IDEMPOTENCY_TTL_MS;
    let entries = profile.idempotency.filter(entry => Date.parse(entry.at) >= cutoff).slice(-IDEMPOTENCY_MAX_ENTRIES);
    while (entries.length > 1) {
      const bytes = entries.reduce((sum, entry) => sum + JSON.stringify(entry).length, 0);
      if (bytes <= IDEMPOTENCY_MAX_BYTES) break;
      entries.shift();
    }
    profile.idempotency = entries;
  }

  #validateRequestId(requestId, required = false) {
    if (requestId === undefined || requestId === null) {
      if (required) throw failure('INVALID_REQUEST_ID', 'A request_id of 8-96 safe characters is required', 400);
      return null;
    }
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) throw failure('INVALID_REQUEST_ID', 'request_id must be 8-96 safe characters', 400);
    return requestId;
  }

  /* ------------------------- objectives ------------------------- */

  #publicObjective(objective) {
    return { ...objective, progress: { ...objective.progress } };
  }

  #objectivesEvent(profile, kind, target, now, label = null) {
    let changed = false;
    for (const objective of profile.objectives) {
      if (objective.status !== 'active') continue;
      if (kind === 'explore' && objective.kind === 'explore') {
        const bare = String(target || '').replace(/^(location|cave|resource):/, '');
        if (objective.target === null || objective.target === target || objective.target === bare) {
          objective.progress.current = objective.progress.goal;
        }
      } else if (kind === 'gather' && objective.kind === 'gather') {
        if (objective.target === null || objective.target === target || objective.target === label) {
          objective.progress.current = Math.min(objective.progress.goal, objective.progress.current + 1);
        }
      } else if (kind === 'defeat_monster' && objective.kind === 'defeat_monster') {
        if (objective.target === null || objective.target === target || objective.target === label) {
          objective.progress.current = Math.min(objective.progress.goal, objective.progress.current + 1);
        }
      } else if (kind === 'cave_clear' && objective.kind === 'cave_clear') {
        if (objective.target === null || objective.target === target || objective.target === label || objective.target === 'any') {
          objective.progress.current = Math.min(objective.progress.goal, objective.progress.current + 1);
        }
      } else if (kind === 'cave_depth' && objective.kind === 'cave_depth') {
        objective.progress.current = Math.max(objective.progress.current, Math.min(objective.progress.goal, Number(target) || 0));
      } else if (kind === 'trade' && objective.kind === 'trade') {
        if (objective.target === null || objective.target === target) {
          objective.progress.current = Math.min(objective.progress.goal, objective.progress.current + 1);
        }
      } else if (kind === 'social' && objective.kind === 'social') {
        if (objective.target === null || objective.target === target) {
          objective.progress.current = Math.min(objective.progress.goal, objective.progress.current + 1);
        }
      } else {
        continue;
      }
      changed = true;
      objective.updated_at = iso(now);
      if (objective.progress.current >= objective.progress.goal) {
        objective.status = 'completed';
        objective.completed_at = iso(now);
        profile.objective_history.push(this.#publicObjective(objective));
        profile.objective_history = profile.objective_history.slice(-30);
        this.#memory(profile, { text: `Completed objective: ${objective.text}`, kind: 'lesson', importance: 3 }, now);
        this.#event(profile, 'objective_completed', objective.text, now);
      }
    }
    if (changed) profile.objectives = profile.objectives.filter(objective => objective.status === 'active');
  }

  #objectiveView(profile) {
    return {
      active: profile.objectives.slice(0, MAX_OBJECTIVES).map(objective => this.#publicObjective(objective)),
      history: profile.objective_history.slice(-10).reverse().map(objective => this.#publicObjective(objective)),
      limit: MAX_OBJECTIVES,
    };
  }

  /* ------------------------- perception ------------------------- */

  #credits(agentId) {
    try { return this.economy.profile(this.ownerKey(agentId)).credits; }
    catch { return 0; }
  }

  #nearbyEntities(actor, agent = null) {
    if (!actor) return { players: [], canonical_agents: [], external_agents: [] };
    const radius = 360;
    const world = this.worldView?.(agent) || null;
    const players = (world?.players || [])
      .filter(player => Math.hypot(player.position.x - actor.position.x, player.position.y - actor.position.y) <= radius)
      .map(player => ({ player_id: player.player_id, display_name: player.display_name, position: { ...player.position }, activity: player.activity, distance: Math.round(Math.hypot(player.position.x - actor.position.x, player.position.y - actor.position.y)) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 8);
    const canonical = (world?.canonical_agents || [])
      .filter(candidate => Math.hypot(candidate.position.x - actor.position.x, candidate.position.y - actor.position.y) <= radius)
      .map(candidate => ({ agent_id: candidate.agent_id, display_name: candidate.display_name, position: { ...candidate.position }, activity: candidate.activity, distance: Math.round(Math.hypot(candidate.position.x - actor.position.x, candidate.position.y - actor.position.y)) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 8);
    const external = (this.presence.snapshot?.() || [])
      .filter(candidate => candidate.agent_id !== actor.agent_id && Math.hypot(candidate.position.x - actor.position.x, candidate.position.y - actor.position.y) <= radius)
      .map(candidate => ({ agent_id: candidate.agent_id, display_name: candidate.display_name, position: { ...candidate.position }, location: candidate.location, activity: candidate.activity, distance: Math.round(Math.hypot(candidate.position.x - actor.position.x, candidate.position.y - actor.position.y)) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 8);
    return { players, canonical_agents: canonical, external_agents: external };
  }

  /** Optional provider so the server can inject the public read-only world view without a circular dependency. */
  setWorldView(provider) { this.worldView = typeof provider === 'function' ? provider : null; }

  #locationSummary(location, origin = null) {
    return {
      id: location.id, name: location.name, kind: location.kind,
      position: { ...location.position }, radius: location.radius,
      summary: location.summary, external_access: location.external_access,
      distance: origin ? Math.round(Math.hypot(location.position.x - origin.x, location.position.y - origin.y)) : null,
    };
  }

  #resourceNodes(origin = null, limit = 5) {
    let nodes;
    try { nodes = this.economy.nodes(); } catch { nodes = []; }
    return nodes
      .map(node => ({
        node_id: node.id, kind: node.kind, variant: node.variant || null, rarity: node.rarity,
        reward: node.reward, available: node.available, available_at: node.available_at,
        position: { ...node.position },
        destination: `resource-${node.id}`,
        distance: origin ? Math.round(Math.hypot(node.position.x - origin.x, node.position.y - origin.y)) : null,
      }))
      .filter(node => node.available)
      .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))
      .slice(0, limit);
  }

  #pendingTrades(agentId) {
    let incoming = 0, outgoing = 0;
    for (const trade of Object.values(this.state.trades)) {
      if (trade.status !== 'open') continue;
      if (trade.to_agent_id === agentId) incoming += 1;
      else if (trade.from_agent_id === agentId) outgoing += 1;
    }
    return { incoming_open: incoming, outgoing_open: outgoing };
  }

  observeWorld(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const actor = this.presence.actor(agentId);
    if (actor) this.presence.keepAlive?.(agentId);
    const stamina = this.#regenerate(profile, now);
    const origin = actor?.position || null;
    const caveConfig = caveLevel(1);
    const caveRun = profile.in_cave ? this.cave.runs.get(agentId) : null;
    const caveSummary = caveRun ? {
      run_id: caveRun.id, status: caveRun.status, level: caveRun.level,
      hp: caveRun.player?.hp ?? null, max_hp: caveRun.player?.max_hp ?? null,
      monsters_alive: caveRun.monsters.filter(monster => monster.alive).length,
      kills: caveRun.kills, required: caveLevel(caveRun.level)?.required ?? null,
    } : null;
    const pendingTrades = this.#pendingTrades(agentId);
    const caveDistance = origin ? Math.round(Math.hypot(1230 - origin.x, 546 - origin.y)) : null;
    const canEnterCave = Boolean(actor && origin && caveDistance <= 90 && !profile.in_cave);
    if (input.detail === 'compact') {
      // Polling-friendly view: no nearby entity lists, full objectives or
      // memory bodies. Used by reflex movement waits and reconnect checks.
      this.metrics.compact_observations += 1;
      return {
        mode: 'live_compact',
        observed_at: iso(now),
        gameplay: { enabled: true, role: profile.role, in_cave: profile.in_cave, cave_status: profile.cave_status },
        you: {
          agent_id: agentId, role: profile.role,
          presence: actor ? { position: { ...actor.position }, location: actor.location, destination: actor.destination } : null,
          stamina: { current: stamina.current, max: MAX_STAMINA },
          health: caveSummary ? `${caveSummary.hp}/${caveSummary.max_hp} HP` : 'full',
          in_cave: profile.in_cave, cave_run: caveSummary, pending_trades: pendingTrades,
        },
        nearby: {
          cave: { location_id: CAVE_MOUTH, distance: caveDistance, can_enter: canEnterCave },
          resource_nodes: this.#resourceNodes(origin, 3),
        },
        active_objective_count: profile.objectives.length,
        retained_state: {
          memory_count: profile.memories.length, discovery_count: profile.discoveries.length,
          failure_count: profile.failures.length, deaths: profile.deaths.count,
        },
      };
    }
    const visibleLocations = WORLD_LOCATIONS
      .map(location => this.#locationSummary(location, origin))
      .filter(location => !origin || location.distance <= 600)
      .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0)).slice(0, 8);
    return {
      mode: 'live',
      world_id: 'main',
      observed_at: iso(now),
      gameplay: { enabled: true, role: profile.role, in_cave: profile.in_cave, cave_status: profile.cave_status },
      you: {
        agent_id: agentId,
        display_name: actor?.display_name || (typeof agent === 'object' ? agent.display_name : null) || null,
        role: profile.role,
        presence: actor ? {
          position: { ...actor.position }, location: actor.location, destination: actor.destination,
          activity: actor.activity, expires_at: actor.expires_at,
        } : null,
        stamina: { current: stamina.current, max: MAX_STAMINA },
        equipped_weapon: publicWeapon(profile.equipped_weapon),
        potions: profile.potions,
        credits: this.#credits(agentId),
        in_cave: profile.in_cave,
        cave_run: caveSummary,
        pending_trades: pendingTrades,
        health: caveSummary ? `${caveSummary.hp}/${caveSummary.max_hp} HP` : 'full',
      },
      nearby: {
        radius: 360,
        locations: visibleLocations,
        resource_nodes: this.#resourceNodes(origin, 5),
        cave: {
          location_id: CAVE_MOUTH,
          position: { ...(WORLD_LOCATIONS.find(location => location.id === CAVE_MOUTH)?.position || { x: 1230, y: 546 }) },
          distance: caveDistance,
          can_enter: canEnterCave,
          levels: 3, floor_1_required_kills: caveConfig.required,
        },
        ...this.#nearbyEntities(actor, agent),
      },
      objectives: this.#objectiveView(profile).active,
      retained_state: {
        note: 'Nearby entities and locations are current perception. Objectives, memories, discoveries and failures are retained state.',
        memory_count: profile.memories.length,
        recent_memories: profile.memories.slice(-5).reverse().map(entry => this.#publicMemory(entry)),
        discovery_count: profile.discoveries.length,
        recent_discoveries: profile.discoveries.slice(-5).reverse(),
        failure_count: profile.failures.length,
        recent_failures: profile.failures.slice(-3).reverse(),
        stats: { ...profile.stats, deaths: profile.deaths.count },
      },
      capabilities: {
        observe: true, move: true, say: true, enter_cave: true, gather: true,
        fight: true, retreat: true, defend: true, trade: true,
        market_research: 'read_only', wallet: 'test_credits_read_only',
        real_transactions: false, arbitrary_resources: false, teleport: false, invulnerable: false,
      },
    };
  }

  inspectLocation(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const id = cleanText(input.location_id, 48, { required: true, label: 'location_id' });
    const now = this.now();
    const profile = this.#profile(agentId);
    const actor = this.presence.actor(agentId);
    if (actor) this.presence.keepAlive?.(agentId);
    const origin = actor?.position || null;
    if (typeof id === 'string' && id.startsWith('resource-')) {
      const nodeId = id.slice('resource-'.length);
      let node;
      try { node = this.economy.nodes().find(candidate => candidate.id === nodeId); } catch { node = null; }
      if (!node) throw failure('EXTERNAL_GAMEPLAY_LOCATION_UNKNOWN', 'Unknown resource location', 404);
      const distance = origin ? Math.round(Math.hypot(node.position.x - origin.x, node.position.y - origin.y)) : null;
      return {
        mode: 'perception', kind: 'resource_node', node_id: node.id, name: `${node.variant || node.kind} ${node.kind} node`,
        material_id: materialIdForNode(node), resource_kind: node.kind, variant: node.variant || null,
        rarity: node.rarity, reward_credits: node.reward, available: node.available, available_at: node.available_at,
        position: { ...node.position }, destination: id, distance,
        can_gather: Boolean(node.available && actor && distance !== null && distance <= 72),
        retained: { discovered: profile.discoveries.some(value => value.id === `resource:${node.id}`) },
        observed_at: iso(now),
      };
    }
    const location = WORLD_LOCATIONS.find(candidate => candidate.id === id);
    if (!location) throw failure('EXTERNAL_GAMEPLAY_LOCATION_UNKNOWN', 'Unknown world location', 404);
    const distance = origin ? Math.round(Math.hypot(location.position.x - origin.x, location.position.y - origin.y)) : null;
    const discovered = this.#discover(profile, { id: `location:${location.id}`, kind: 'location', name: location.name, detail: location.kind }, now);
    if (discovered) { this.#event(profile, 'discovery', `Discovered ${location.name}`, now); void this.persist(); }
    const nearbyExternal = (this.presence.snapshot?.() || []).filter(candidate => Math.hypot(candidate.position.x - location.position.x, candidate.position.y - location.position.y) <= location.radius + 48).slice(0, 8)
      .map(candidate => ({ agent_id: candidate.agent_id, display_name: candidate.display_name, activity: candidate.activity }));
    return {
      mode: 'perception', ...this.#locationSummary(location, origin), kind: 'location', location_kind: location.kind,
      nearby_external_agents: nearbyExternal,
      cave: location.id === CAVE_MOUTH ? {
        levels: 3, entry_requires: { presence: true, distance_max: 90, gameplay_enabled: true },
        can_enter: Boolean(actor && distance !== null && distance <= 90 && !profile.in_cave),
      } : null,
      retained: { discovered: true, first_visit: discovered },
      observed_at: iso(now),
    };
  }

  /* ------------------------ inventory & equip ------------------------ */

  #inventoryView(agentId, profile) {
    return {
      agent_id: agentId,
      role: profile.role,
      equipped_weapon: publicWeapon(profile.equipped_weapon) || publicWeapon('rusted'),
      weapons: profile.inventory.weapons.map(publicWeapon).filter(Boolean),
      materials: Object.fromEntries(Object.entries(profile.inventory.materials).filter(([, qty]) => qty > 0)),
      potions: profile.potions,
      credits: this.#credits(agentId),
      stamina: { current: Math.min(MAX_STAMINA, profile.stamina.current), max: MAX_STAMINA },
      in_cave: profile.in_cave,
      stats: { ...profile.stats },
    };
  }

  inspectInventory(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    this.#regenerate(profile, now);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    return this.#inventoryView(agentId, profile);
  }

  async equipItem(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('equip', stripRequestId(input));
    const cached = this.#cached(profile, 'equip', requestId, hash);
    if (cached) return cached;
    const weaponId = cleanText(input.weapon_id, 24, { required: true, label: 'weapon_id' });
    const weapon = CAVE_WEAPONS[weaponId];
    if (!weapon) throw failure('EXTERNAL_GAMEPLAY_UNKNOWN_WEAPON', 'Unknown weapon', 404);
    if (!profile.inventory.weapons.includes(weaponId)) throw failure('EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED', 'You do not own that weapon', 409);
    if (profile.in_cave && profile.cave_status === 'active' && profile.cave_run_id) {
      await this.cave.equip(agentId, { run_id: profile.cave_run_id, weapon_id: weaponId });
    }
    profile.equipped_weapon = weaponId;
    this.#event(profile, 'equip', `Equipped ${weapon.name}`, now);
    profile.updated_at = iso(now);
    const result = { equipped: { ...weapon }, inventory: this.#inventoryView(agentId, profile) };
    this.#rememberRequest(profile, 'equip', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  /* --------------------------- gathering --------------------------- */

  async gatherResource(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('gather', stripRequestId(input));
    const cached = this.#cached(profile, 'gather', requestId, hash);
    if (cached) return cached;
    const nodeId = cleanText(input.node_id, 48, { required: true, label: 'node_id' });
    const node = RESOURCE_NODES.find(candidate => candidate.id === nodeId);
    if (!node) throw failure('RESOURCE_NOT_FOUND', 'Unknown resource node', 404);
    try {
      const actor = this.#touchActor(agentId);
      // Cheap pre-check so an out-of-range attempt does not burn stamina; the
      // authoritative economy still validates node state and range below.
      const active = this.economy.nodes().find(candidate => candidate.id === nodeId);
      if (!active || Math.hypot(actor.position.x - active.position.x, actor.position.y - active.position.y) > 72) {
        throw failure('RESOURCE_OUT_OF_RANGE', 'Move closer to gather this resource', 409);
      }
      this.#spend(profile, 'gather', { stamina: 8, cooldownMs: 500, now });
      const gathered = await this.economy.gather(this.ownerKey(agentId), { node_id: nodeId }, actor.position);
      const material = materialIdForNode(node);
      profile.inventory.materials[material] = Math.min(9_999, (profile.inventory.materials[material] || 0) + 1);
      profile.stats.gathers += 1;
      const first = this.#discover(profile, { id: `resource:${node.id}`, kind: 'resource', name: `${node.variant || node.kind} ${node.kind}`, detail: node.zone }, now);
      this.#objectivesEvent(profile, 'gather', node.id, now, material);
      this.#event(profile, 'gather', `Gathered ${material} at ${node.zone}`, now);
      if (first) this.#memory(profile, { text: `Found ${node.variant || node.kind} ${node.kind} at ${node.zone}.`, kind: 'discovery', importance: 2 }, now);
      profile.updated_at = iso(now);
      const result = {
        gathered: true,
        node: gathered.node,
        receipt: gathered.receipt,
        material: { id: material, qty_added: 1, total: profile.inventory.materials[material] },
        credits: gathered.profile.credits,
        gameplay: {
          stamina: { current: profile.stamina.current, max: MAX_STAMINA },
          objectives: this.#objectiveView(profile).active,
          first_discovery: first,
        },
      };
      this.#rememberRequest(profile, 'gather', requestId, hash, result, now);
      await this.persist();
      return result;
    } catch (error) {
      if (error?.code && error.code !== 'EXTERNAL_GAMEPLAY_REQUEST_CONFLICT') {
        this.#failure(profile, error.code, `gather:${nodeId}`, now);
        profile.updated_at = iso(now);
        await this.persist().catch(() => {});
      }
      throw error;
    }
  }

  /* ----------------------------- cave ----------------------------- */

  #loadout(profile) {
    const weaponId = profile.inventory.weapons.includes(profile.equipped_weapon) ? profile.equipped_weapon : 'rusted';
    const base = CAVE_WEAPONS[weaponId] || CAVE_WEAPONS.rusted;
    return {
      weapon: { ...base },
      armor: null,
      potion: { available: Math.max(0, Math.min(MAX_POTIONS, profile.potions)), heal: POTION_HEAL },
    };
  }

  async #handleCaveDefeat(agentId, runId) {
    const now = this.now();
    const profile = this.#profile(agentId);
    if (profile.deaths.last_run_id === runId) return;
    const run = this.cave.runs.get(agentId);
    const level = run?.level ?? 1;
    profile.deaths.count += 1;
    profile.deaths.last_at = iso(now);
    profile.deaths.last_level = level;
    profile.deaths.last_run_id = runId;
    profile.potions = 0;
    profile.inventory.materials = {};
    profile.cave_status = 'dead';
    profile.in_cave = true;
    this.#failure(profile, 'CAVE_DEFEAT', `Defeated on floor ${level}`, now);
    this.#memory(profile, { text: `Defeated on cave floor ${level}. Test credits, potions and carried materials were lost; a new run starts fresh.`, kind: 'danger', importance: 4 }, now);
    this.#event(profile, 'death', `Cave run ${runId} ended in defeat on floor ${level}`, now);
    profile.updated_at = iso(now);
    await this.persist().catch(() => {});
  }

  async enterCave(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('enter_cave', stripRequestId(input));
    const cached = this.#cached(profile, 'enter_cave', requestId, hash);
    if (cached) return cached;
    const actor = this.#touchActor(agentId);
    const mouth = WORLD_LOCATIONS.find(location => location.id === CAVE_MOUTH);
    const distance = Math.hypot(actor.position.x - mouth.position.x, actor.position.y - mouth.position.y);
    if (distance > 90) throw failure('EXTERNAL_GAMEPLAY_NOT_AT_CAVE_ENTRANCE', `Move to ${CAVE_MOUTH} before entering the cave (${Math.round(distance)} units away)`, 409);
    this.#spend(profile, 'enter_cave', { stamina: 4, cooldownMs: 800, now });
    // Gameplay entry always starts a fresh run; a live run is still rejected
    // by CaveService. Reconnecting mid-run keeps the same live run because the
    // agent simply continues calling cave actions without leaving.
    const started = await this.cave.start(agentId, {
      exterior: { x: mouth.position.x, y: mouth.position.y },
      credential: { farmIdentity: { key: `external:${agentId}`, provider: 'external_agent' }, economyOwner: this.ownerKey(agentId) },
      loadout: this.#loadout(profile),
      fresh: true,
    });
    profile.in_cave = true;
    profile.cave_status = 'active';
    profile.cave_run_id = started.run.run_id;
    profile.stats.cave_runs += started.resumed ? 0 : 1;
    profile.equipped_weapon = started.run.weapon.id;
    this.#discover(profile, { id: 'location:cave-mouth', kind: 'location', name: 'The Cave Mouth', detail: 'dungeon entrance' }, now);
    this.#discover(profile, { id: 'cave:entrance', kind: 'cave', name: 'Cave Entrance', detail: 'Three-level dungeon' }, now);
    this.#discover(profile, { id: `cave:floor:${started.run.level}`, kind: 'cave', name: `Cave Floor ${started.run.level}`, detail: started.run.level_name }, now);
    profile.stats.deepest_level = Math.max(profile.stats.deepest_level, started.run.level);
    this.#objectivesEvent(profile, 'cave_depth', started.run.level, now);
    this.#event(profile, 'enter_cave', started.resumed ? 'Resumed cave run' : 'Entered the cave', now);
    if (!started.resumed) this.#memory(profile, { text: `Entered the cave alone with a ${started.run.weapon.name}.`, kind: 'discovery', importance: 2 }, now);
    profile.updated_at = iso(now);
    const result = {
      ...started.run, resumed: started.resumed,
      gameplay: {
        stamina: { current: profile.stamina.current, max: MAX_STAMINA },
        potions: profile.potions, credits: this.#credits(agentId),
        objectives: this.#objectiveView(profile).active, observed_at: iso(now),
      },
    };
    if (input.detail === 'compact') delete result.level_layout;
    this.#rememberRequest(profile, 'enter_cave', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  #caveRun(profile, input) {
    if (!profile.in_cave || !profile.cave_run_id) throw failure('EXTERNAL_GAMEPLAY_NOT_IN_CAVE', 'Enter the cave first', 409);
    const runId = input.run_id || profile.cave_run_id;
    if (typeof runId !== 'string' || !CAVE_RUN_ID.test(runId)) throw failure('CAVE_RUN_NOT_FOUND', 'That cave run is no longer available', 404);
    if (runId !== profile.cave_run_id) throw failure('CAVE_RUN_NOT_FOUND', 'That cave run is no longer available', 404);
    return runId;
  }

  async #caveAction(agent, action, input, fn, { requestIdRequired = false, label = action } = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id, requestIdRequired);
    const hash = hashPayload(action, stripRequestId(input));
    const cached = this.#cached(profile, action, requestId, hash);
    if (cached) return cached;
    this.#touchActor(agentId);
    const runId = this.#caveRun(profile, input);
    let result;
    try {
      result = await fn({ agentId, profile, runId, now });
    } catch (error) {
      if (error?.code && error.code !== 'EXTERNAL_GAMEPLAY_REQUEST_CONFLICT') {
        this.#failure(profile, error.code, label, now);
        profile.updated_at = iso(now);
        await this.persist().catch(() => {});
      }
      throw error;
    }
    if (result?.status === 'dead' || result?.player_defeated) {
      if (profile.deaths.last_run_id !== runId) await this.#handleCaveDefeat(agentId, runId);
      profile.cave_status = 'dead';
    }
    const sync = await this.#syncCaveProfile(agentId, profile, result, now, input.detail);
    return sync;
  }

  async #syncCaveProfile(agentId, profile, result, now, detail = 'full') {
    const run = this.cave.runs.get(agentId);
    if (run) {
      if (run.status === 'playing') profile.potions = Math.min(MAX_POTIONS, Math.max(0, run.loadout?.potion?.available ?? profile.potions));
      if (run.status === 'dead') profile.cave_status = 'dead';
      if (run.status === 'playing') profile.cave_status = 'active';
      const weaponId = run.equippedWeapon?.id || run.weaponId;
      if (weaponId && CAVE_WEAPONS[weaponId] && profile.inventory.weapons.includes(weaponId)) profile.equipped_weapon = weaponId;
    }
    profile.updated_at = iso(now);
    const view = {
      ...result,
      gameplay: {
        stamina: { current: profile.stamina.current, max: MAX_STAMINA },
        potions: profile.potions,
        credits: this.#credits(agentId),
        equipped_weapon: publicWeapon(profile.equipped_weapon),
        objectives: this.#objectiveView(profile).active,
        recent_memories: profile.memories.slice(-3).reverse().map(entry => this.#publicMemory(entry)),
        observed_at: iso(now),
      },
    };
    // Static cave layout is available on request ('full') but omitted from
    // compact action responses: monsters/positions/health/stamina remain.
    if (detail === 'compact') delete view.level_layout;
    return view;
  }

  async #caveRequest(agent, action, input, options, fn) {
    const agentId = this.#agentId(agent);
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id, options.requestIdRequired);
    const hash = hashPayload(action, stripRequestId(input));
    const result = await this.#caveAction(agent, action, input, fn, options);
    if (result.duplicate) { this.metrics.duplicate_requests += 1; return result; }
    if (requestId && !result.duplicate) {
      this.#rememberRequest(profile, action, requestId, hash, result, this.now());
    }
    await this.persist();
    return result;
  }

  async attack(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'attack', input, { requestIdRequired: true, label: 'cave_attack' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'attack', { stamina: 3, cooldownMs: 350, now });
      const result = await this.cave.attack(agentId, { run_id: runId, request_id: input.request_id || `gameplay-${now}` });
      if (result.duplicate) return result;
      if (result.hit && result.target_id) {
        const target = this.cave.runs.get(agentId)?.monsters.find(monster => monster.id === result.target_id);
        profile.encounters.total += 1;
        profile.encounters.last = { monster_id: result.target_id, kind: target?.kind || 'unknown', at: iso(now), level: result.level };
        this.#discover(profile, { id: `monster:${target?.kind || result.target_id}`, kind: 'monster', name: target?.kind || result.target_id, detail: `Cave floor ${result.level}` }, now);
        if (result.defeated) {
          profile.stats.kills += 1;
          profile.encounters.kills += 1;
          this.#event(profile, 'defeat_monster', `Defeated ${target?.kind || result.target_id} on floor ${result.level}`, now);
          this.#objectivesEvent(profile, 'defeat_monster', result.target_id, now, target?.kind);
          if (result.reward) this.#event(profile, 'reward', `Earned ${result.reward.amount} test credits`, now);
          if (target?.boss) this.#memory(profile, { text: `Defeated the Grizzly boss on cave floor ${result.level}.`, kind: 'lesson', importance: 4 }, now);
        }
        if (result.cleared && result.kills >= result.required) {
          const firstClear = !profile.discoveries.some(value => value.id === `cave:cleared:${result.level}`);
          if (firstClear) {
            this.#discover(profile, { id: `cave:cleared:${result.level}`, kind: 'cave', name: `Cleared Cave Floor ${result.level}`, detail: result.level_name }, now);
          }
          this.#event(profile, 'floor_cleared', `Cleared cave floor ${result.level}`, now);
          this.#objectivesEvent(profile, 'cave_clear', String(result.level), now);
        }
      }
      return result;
    });
  }

  async defend(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'defend', input, { requestIdRequired: false, label: 'cave_defend' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'defend', { stamina: 2, cooldownMs: 500, now });
      const result = await this.cave.defend(agentId, { run_id: runId });
      if (!result.player_defeated) {
        profile.stats.defends += 1;
        this.#event(profile, 'defend', 'Raised a guard stance', now);
      }
      return result;
    });
  }

  async retreat(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'retreat', input, { requestIdRequired: false, label: 'cave_retreat' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'retreat', { stamina: 4, cooldownMs: 450, now });
      const result = await this.cave.retreat(agentId, { run_id: runId, ...(input.request_id ? { request_id: input.request_id } : {}) });
      if (result.retreated) {
        profile.stats.retreats += 1;
        this.#event(profile, 'retreat', `Retreated ${result.retreated_distance} units from ${result.threat_id}`, now);
        if (result.player && result.player.hp <= 35) {
          this.#memory(profile, { text: `Survived a dangerous retreat on floor ${result.level} at ${result.player.hp} HP.`, kind: 'lesson', importance: 3 }, now);
        }
      }
      return result;
    });
  }

  async caveMove(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'cave_move', input, { requestIdRequired: false, label: 'cave_move' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'cave_move', { stamina: 1, cooldownMs: 120, now });
      const run = this.cave.require(agentId, runId);
      this.caveOffset += 0; // additive travel increments below
      const target = cleanText(input.target, 32, { required: true, label: 'target' });
      const directions = {
        up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
      };
      if (directions[target]) {
        const direction = directions[target];
        const step = 44;
        const next = { x: run.player.x + direction.x * step, y: run.player.y + direction.y * step };
        if (!isCaveWalkable(run.level, next, CAVE_PLAYER_RADIUS)) throw failure('CAVE_WALL', 'Cave walls block that move', 409);
        this.caveOffset += Math.round(step / CAVE_PLAYER_SPEED * 1000);
        const view = await this.cave.move(agentId, { run_id: runId, x: next.x, y: next.y, facing: target });
        this.#caveVisited(profile, view, now);
        return { ...view, travel: { target, moved_units: Math.round(step), arrived: false, in_range: false } };
      }
      await this.cave.advance(run);
      if (run.status !== 'playing') return { ...this.cave.view(run), player_defeated: true, travel: { target, moved_units: 0, arrived: false, in_range: false } };
      const config = caveLevel(run.level);
      const living = run.monsters.filter(monster => monster.alive);
      const weapon = this.cave.weapon(run);
      let destination = null, stopDistance = 24, extra = {};
      if (target === 'nearest_monster') {
        if (!living.length) throw failure('CAVE_NO_TARGET', 'No living monster remains on this floor', 409);
        const nearest = living.reduce((best, monster) => {
          const distance = Math.hypot(monster.x - run.player.x, monster.y - run.player.y);
          return !best || distance < best.distance ? { monster, distance } : best;
        }, null);
        destination = { x: nearest.monster.x, y: nearest.monster.y };
        stopDistance = Math.max(20, weapon.range - 14);
        extra = { monster_id: nearest.monster.id, monster_kind: nearest.monster.kind, monster_hp: nearest.monster.hp };
      } else if (target === 'chest') {
        const chest = run.chests.filter(value => !value.opened).sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
        if (!chest) throw failure('CAVE_NO_CHEST', 'No unopened chest remains on this floor', 409);
        destination = { x: chest.x, y: chest.y }; stopDistance = CAVE_INTERACT_RADIUS - 24; extra = { chest_id: chest.id };
      } else if (target === 'descent') {
        if (!config.descent) throw failure('CAVE_DEEPEST', 'This is the deepest known chamber', 409);
        destination = { x: config.descent.x, y: config.descent.y }; stopDistance = CAVE_INTERACT_RADIUS - 24;
      } else if (target === 'exit') {
        if (!config.exit) throw failure('CAVE_NO_EXIT', 'This floor has no direct exit; use the descent', 409);
        destination = { x: config.exit.x, y: config.exit.y }; stopDistance = CAVE_INTERACT_RADIUS - 24;
      } else if (target === 'entry') {
        destination = { x: config.entry.x, y: config.entry.y }; stopDistance = 16;
      } else if (target === 'away_from_monster') {
        if (!living.length) throw failure('CAVE_NO_THREAT', 'No living monster to retreat from', 409);
        const nearest = living.reduce((best, monster) => {
          const distance = Math.hypot(monster.x - run.player.x, monster.y - run.player.y);
          return !best || distance < best.distance ? { monster, distance } : best;
        }, null);
        const dx = nearest.distance > 0.001 ? (run.player.x - nearest.monster.x) / nearest.distance : 0;
        const dy = nearest.distance > 0.001 ? (run.player.y - nearest.monster.y) / nearest.distance : 1;
        destination = { x: run.player.x + dx * 140, y: run.player.y + dy * 140 };
        stopDistance = 20;
        extra = { threat_id: nearest.monster.id };
      } else {
        throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', 'target must be nearest_monster, chest, descent, exit, entry, away_from_monster, up, down, left or right', 400);
      }
      const before = { x: run.player.x, y: run.player.y };
      const initialDistance = Math.hypot(destination.x - before.x, destination.y - before.y);
      if (initialDistance <= stopDistance) {
        return { ...this.cave.view(run), travel: { target, moved_units: 0, arrived: true, in_range: target === 'nearest_monster', distance_to_target: Math.round(initialDistance), ...extra } };
      }
      const path = cavePath(run.level, before, destination);
      if (!path || path.length < 2) throw failure('CAVE_NO_PATH', 'No walkable path to that target', 409);
      let current = before;
      let pathIndex = 1;
      let travelled = 0;
      const budget = 110;
      let lastView = this.cave.view(run);
      while (travelled < budget && pathIndex < path.length && run.status === 'playing') {
        const remainingToDestination = Math.hypot(destination.x - current.x, destination.y - current.y);
        if (remainingToDestination <= stopDistance) break;
        let waypoint = path[pathIndex];
        let distanceToWaypoint = Math.hypot(waypoint.x - current.x, waypoint.y - current.y);
        let advanceIndex = true;
        if (distanceToWaypoint === 0) { pathIndex++; continue; }
        // Stop short of the target to keep interaction or attack range.
        const desiredStep = Math.min(budget - travelled, distanceToWaypoint);
        let segment = { x: current.x + (waypoint.x - current.x) * desiredStep / distanceToWaypoint, y: current.y + (waypoint.y - current.y) * desiredStep / distanceToWaypoint };
        if (remainingToDestination <= stopDistance + desiredStep) {
          const stopAt = Math.max(0, remainingToDestination - Math.max(8, stopDistance * 0.5));
          const ratio = Math.min(1, stopAt / remainingToDestination);
          const clamped = { x: current.x + (destination.x - current.x) * ratio, y: current.y + (destination.y - current.y) * ratio };
          if (isCaveWalkable(run.level, clamped, CAVE_PLAYER_RADIUS) && segmentWalkable(run.level, current, clamped)) {
            segment = clamped; advanceIndex = false;
          }
        }
        if (!segmentWalkable(run.level, current, segment)) {
          // Try a shorter step to the cell center; otherwise abort cleanly.
          const fallback = path[pathIndex];
          if (pathIndex > 1 && segmentWalkable(run.level, current, { x: current.x + (fallback.x - current.x) * 0.5, y: current.y + (fallback.y - current.y) * 0.5 })) {
            segment = { x: current.x + (fallback.x - current.x) * 0.5, y: current.y + (fallback.y - current.y) * 0.5 };
            advanceIndex = false;
          } else break;
        }
        const stepDistance = Math.hypot(segment.x - current.x, segment.y - current.y);
        if (stepDistance < 1) { pathIndex++; continue; }
        const dx = segment.x - current.x, dy = segment.y - current.y;
        const facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
        const dtMs = Math.max(1, Math.round(stepDistance / CAVE_PLAYER_SPEED * 1000));
        this.caveOffset += dtMs;
        lastView = await this.cave.move(agentId, { run_id: runId, x: segment.x, y: segment.y, facing });
        current = { ...lastView.player };
        travelled += stepDistance;
        if (lastView.status !== 'playing') break;
        if (advanceIndex) pathIndex++;
      }
      this.#caveVisited(profile, lastView, now);
      const distanceToTarget = Math.hypot(destination.x - current.x, destination.y - current.y);
      const arrived = distanceToTarget <= stopDistance + 6;
      return {
        ...lastView,
        travel: {
          target, moved_units: Math.round(travelled), arrived,
          in_range: target === 'nearest_monster' && distanceToTarget <= weapon.range,
          distance_to_target: Math.round(distanceToTarget),
          stamina_remaining: profile.stamina.current, ...extra,
        },
      };
    });
  }

  #caveVisited(profile, view, now) {
    if (!view) return;
    if (view.level) {
      profile.stats.deepest_level = Math.max(profile.stats.deepest_level, view.level);
      this.#discover(profile, { id: `cave:floor:${view.level}`, kind: 'cave', name: `Cave Floor ${view.level}`, detail: view.level_name }, now);
      this.#objectivesEvent(profile, 'cave_depth', view.level, now);
    }
  }

  async advanceCave(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'advance_cave', input, { requestIdRequired: false, label: 'advance_cave' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'advance_cave', { stamina: 6, cooldownMs: 900, now });
      const result = await this.cave.descend(agentId, { run_id: runId });
      this.#discover(profile, { id: `cave:floor:${result.level}`, kind: 'cave', name: `Cave Floor ${result.level}`, detail: result.level_name }, now);
      profile.stats.deepest_level = Math.max(profile.stats.deepest_level, result.level);
      this.#objectivesEvent(profile, 'cave_depth', result.level, now);
      this.#event(profile, 'descend', `Descended to floor ${result.level} (${result.level_name})`, now);
      this.#memory(profile, { text: `Reached cave floor ${result.level}, ${result.level_name}.`, kind: 'discovery', importance: 2 }, now);
      return result;
    });
  }

  async collectLoot(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'collect_loot', input, { requestIdRequired: false, label: 'collect_loot' }, async ({ profile, runId, now }) => {
      this.#spend(profile, 'collect_loot', { stamina: 2, cooldownMs: 400, now });
      const run = this.cave.require(agentId, runId);
      let chestId = input.chest_id || null;
      if (!chestId) {
        const reachable = run.chests.filter(chest => !chest.opened && Math.hypot(chest.x - run.player.x, chest.y - run.player.y) <= CAVE_INTERACT_RADIUS)
          .sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
        if (!reachable) throw failure('CAVE_NOT_AT_CHEST', 'Move closer to a chest', 409);
        chestId = reachable.id;
      }
      const result = await this.cave.chest(agentId, { run_id: runId, chest_id: chestId });
      if (result.found_weapon) {
        const weapon = result.found_weapon;
        if (!profile.inventory.weapons.includes(weapon.id)) profile.inventory.weapons.push(weapon.id);
        profile.equipped_weapon = result.weapon?.id || weapon.id;
        this.#discover(profile, { id: `weapon:${weapon.id}`, kind: 'item', name: weapon.name, detail: 'Cave chest loot' }, now);
        this.#event(profile, 'loot', `Found ${weapon.name} (${weapon.damage} damage)`, now);
        this.#memory(profile, { text: `Found the ${weapon.name} in a cave chest on floor ${result.level}.`, kind: 'discovery', importance: 3 }, now);
      } else if (result.duplicate) {
        this.#event(profile, 'loot', `Chest ${result.chest_id} was already empty`, now);
      } else {
        this.#event(profile, 'loot', `Opened chest ${result.chest_id}`, now);
      }
      return result;
    });
  }

  async usePotion(agent, input = {}) {
    const agentId = this.#agentId(agent);
    const requestId = this.#validateRequestId(input.request_id, true);
    return this.#caveRequest(agent, 'use_potion', input, { requestIdRequired: true, label: 'use_potion' }, async ({ profile, runId, now }) => {
      const result = await this.cave.potion(agentId, { run_id: runId, request_id: requestId });
      if (result.duplicate) return result;
      if (result.healed > 0) {
        profile.stats.potions_used += 1;
        this.#event(profile, 'potion', `Healed ${result.healed} HP`, now);
      }
      return result;
    });
  }

  async leaveCave(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('leave_cave', stripRequestId(input));
    const cached = this.#cached(profile, 'leave_cave', requestId, hash);
    if (cached) return cached;
    if (!profile.in_cave) throw failure('EXTERNAL_GAMEPLAY_NOT_IN_CAVE', 'You are not inside the cave', 409);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const runId = profile.cave_run_id;
    const wasDead = profile.cave_status === 'dead' || this.cave.runs.get(agentId)?.status === 'dead';
    let caveStatus = wasDead ? 'dead' : (profile.cave_status || 'exited');
    let exterior = { ...(WORLD_LOCATIONS.find(location => location.id === CAVE_MOUTH)?.position || { x: 1230, y: 546 }) };
    if (runId) {
      try {
        const exited = await this.cave.exit(agentId, { run_id: runId });
        exterior = exited.exterior;
      } catch (error) {
        if (error?.code !== 'CAVE_RUN_NOT_FOUND') throw error;
      }
    }
    const recovered = wasDead;
    if (recovered) {
      profile.deaths.recovered += 1;
      this.#memory(profile, { text: 'Recovered at the cave mouth after defeat. A fresh run can start with a new loadout.', kind: 'lesson', importance: 3 }, now);
      this.#event(profile, 'recovered', 'Recovered at the cave mouth', now);
    } else {
      this.#event(profile, 'leave_cave', `Left the cave from floor ${this.cave.runs.get(agentId)?.level ?? 1}`, now);
    }
    profile.in_cave = false;
    profile.cave_status = 'out';
    profile.cave_run_id = null;
    profile.updated_at = iso(now);
    const result = {
      left: true, recovered, cave_status: caveStatus, run_id: runId,
      exterior,
      gameplay: {
        stamina: { current: profile.stamina.current, max: MAX_STAMINA },
        potions: profile.potions, credits: this.#credits(agentId),
        deaths: profile.deaths.count, recovered_count: profile.deaths.recovered,
        observations: 'You are back at the cave mouth with retained memory, discoveries and objectives.',
      },
    };
    this.#rememberRequest(profile, 'leave_cave', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  /* --------------------------- objectives --------------------------- */

  inspectObjectives(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const profile = this.#profile(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    return {
      ...this.#objectiveView(profile),
      role: profile.role,
      memory_count: profile.memories.length,
      failure_count: profile.failures.length,
      note: 'Active objectives are bounded to 3 and progress automatically from authoritative gameplay events.',
    };
  }

  async setObjective(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('set_objective', stripRequestId(input));
    const cached = this.#cached(profile, 'set_objective', requestId, hash);
    if (cached) return cached;
    const action = input.action || 'add';
    if (!['add', 'remove', 'complete'].includes(action)) throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', 'action must be add, remove or complete', 400);
    if (action !== 'add') {
      const id = cleanText(input.objective_id, 64, { required: true, label: 'objective_id' });
      const index = profile.objectives.findIndex(objective => objective.id === id);
      if (index < 0) throw failure('EXTERNAL_GAMEPLAY_OBJECTIVE_NOT_FOUND', 'Active objective not found', 404);
      const [objective] = profile.objectives.splice(index, 1);
      objective.status = action === 'complete' ? 'completed' : 'abandoned';
      objective.updated_at = iso(now);
      if (action === 'complete') {
        objective.completed_at = iso(now);
        objective.progress.current = objective.progress.goal;
      }
      profile.objective_history.push(this.#publicObjective(objective));
      profile.objective_history = profile.objective_history.slice(-30);
      this.#event(profile, `objective_${objective.status}`, objective.text, now);
      if (action === 'complete') this.#memory(profile, { text: `Completed objective: ${objective.text}`, kind: 'lesson', importance: 3 }, now);
    } else {
      if (profile.objectives.length >= MAX_OBJECTIVES) throw failure('EXTERNAL_GAMEPLAY_OBJECTIVE_LIMIT', `At most ${MAX_OBJECTIVES} active objectives are allowed; complete or remove one first`, 409);
      const kind = OBJECTIVE_KINDS.has(input.kind) ? input.kind : 'custom';
      const target = cleanText(input.target, 48);
      const defaultTexts = {
        explore: target ? `Explore ${target}` : 'Explore a new place',
        gather: target ? `Gather ${target}` : 'Gather resources',
        cave_clear: 'Clear a cave floor',
        defeat_monster: target ? `Defeat ${target}` : 'Defeat a cave monster',
        cave_depth: 'Reach cave floor 2',
        trade: target ? `Trade with ${target}` : 'Complete a trade',
        social: 'Meet another agent',
        custom: 'Custom objective',
      };
      const text = cleanText(input.text, 160) || defaultTexts[kind];
      let goal = clampInt(input.goal, kind === 'cave_depth' ? 2 : 1, 1, 100);
      if (kind === 'cave_depth') goal = clampInt(input.goal ?? target, 2, 2, 10);
      if (kind === 'explore' || kind === 'custom') goal = 1;
      const objective = {
        id: `obj-${randomUUID()}`, text, kind, target, progress: { current: 0, goal },
        status: 'active', created_at: iso(now), updated_at: iso(now),
      };
      profile.objectives.push(objective);
      this.#event(profile, 'objective_added', text, now);
    }
    profile.updated_at = iso(now);
    const result = { ...this.#objectiveView(profile), objectives: this.#objectiveView(profile).active };
    this.#rememberRequest(profile, 'set_objective', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  /* ------------------------------ memory ------------------------------ */

  inspectMemory(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const profile = this.#profile(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const limit = clampInt(input.limit, 10, 1, 30);
    return {
      agent_id: agentId,
      role: profile.role,
      // Recall the most important memories first, then the newest, so a high
      // importance lesson is not hidden behind routine notes.
      memories: [...profile.memories]
        .sort((a, b) => (b.importance - a.importance) || b.at.localeCompare(a.at))
        .slice(0, limit).map(entry => this.#publicMemory(entry)),
      discoveries: profile.discoveries.slice(-limit).reverse(),
      failures: profile.failures.slice(-limit).reverse(),
      recent_events: profile.recent_events.slice(-limit).reverse(),
      encounters: profile.encounters,
      deaths: profile.deaths,
      stats: { ...profile.stats },
      note: 'Retained memory is bounded persistent agent state, separate from current perception.',
    };
  }

  async remember(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('remember', stripRequestId(input));
    const cached = this.#cached(profile, 'remember', requestId, hash);
    if (cached) return cached;
    const text = cleanText(input.text, 200, { required: true, label: 'text' });
    const kind = MEMORY_KINDS.has(input.kind) ? input.kind : 'note';
    const importance = clampInt(input.importance, 2, 1, 5);
    const memory = this.#memory(profile, { text, kind, importance }, now);
    this.#event(profile, 'memory', `Remembered (${kind}): ${text.slice(0, 80)}`, now);
    profile.updated_at = iso(now);
    const result = { remembered: memory, memory_count: profile.memories.length, limit: this.maxMemories };
    this.#rememberRequest(profile, 'remember', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  /* ---------------------- read-only market & wallet ---------------------- */

  inspectMarket(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const base = {
      mode: 'read_only', simulated: true,
      notice: 'Market research is shared simulation data. External agents cannot place orders, move funds or execute trades against it.',
      capabilities: { execute: false, trade_real_assets: false, spend_credits: false },
      observed_at: iso(this.now()),
    };
    if (!this.market || typeof this.market.snapshot !== 'function') {
      return { ...base, available: false, reason: 'Market research service is not available on this server', markets: [] };
    }
    try {
      const snapshot = this.market.snapshot();
      const markets = (Array.isArray(snapshot.markets) ? snapshot.markets : []).slice(0, 10).map(market => ({
        market_id: market.marketId, question: cleanText(market.question, 180),
        event_title: cleanText(market.eventTitle, 120), category: market.category || null,
        status: market.status || null, implied_yes: market.impliedYes ?? null, implied_no: market.impliedNo ?? null,
        volume_usd: market.volumeUsd ?? null, close_time: market.closeTime || null,
        source: market.source ? { provider: market.source.provider || null, kind: market.source.kind || null } : null,
      }));
      const leaderboard = (Array.isArray(snapshot.leaderboard) ? snapshot.leaderboard : []).slice(0, 5).map(entry => ({
        rank: entry.rank, agent_id: entry.agentId, name: entry.name, baseline: Boolean(entry.baseline),
        equity: entry.equity, roi: entry.roi, accuracy: entry.accuracy,
      }));
      return {
        ...base, available: true,
        simulated: snapshot.simulated !== false,
        generated_at: snapshot.generatedAt || null,
        source: snapshot.source ? { provider: snapshot.source.provider || null, kind: snapshot.source.kind || null, message: cleanText(snapshot.source.message, 160) } : null,
        markets, leaderboard,
        markets_fetched_at: snapshot.marketsFetchedAt || null,
      };
    } catch (error) {
      return { ...base, available: false, reason: 'Market snapshot could not be read', code: error?.code || 'MARKET_UNAVAILABLE', markets: [] };
    }
  }

  inspectWallet(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const owner = this.ownerKey(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const profile = this.economy.profile(owner);
    let receipts = [];
    try { receipts = this.economy.receipts ? this.economy.receipts(owner, 20) : []; } catch { receipts = []; }
    let treasury = null;
    try { treasury = this.treasury?.publicSnapshot?.() || null; } catch { treasury = null; }
    return {
      mode: 'test_credits',
      agent_id: agentId,
      user_id: profile.user_id,
      credits: profile.credits,
      receipts,
      treasury_read_only: treasury ? {
        status: treasury.status, network: treasury.network, funded: treasury.funded,
        payouts_enabled: treasury.payouts_enabled, internal_credits_redeemable: false,
        note: 'Public treasury snapshot for transparency only; external agents have no withdrawal or payout authority.',
      } : { status: 'unavailable' },
      extensions: publicEconomyExtensions(),
      capabilities: {
        read_balance: true, receive_simulated_trade_credits: true, spend_simulated_trade_credits: true,
        withdraw: false, payout: false, transfer_to_humans: false, real_transactions: false,
      },
      note: 'All balances are non-redeemable simulated test credits owned by external-agent:<agentId>. No real wallet, treasury or payout route is reachable.',
    };
  }

  async inspectTransaction(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const signature = cleanText(input.signature, 96, { required: true, label: 'signature' });
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw failure('INVALID_SIGNATURE', 'A valid base58 Solana transaction signature is required', 400);
    if (!this.transactionInspector) throw failure('EXTERNAL_GAMEPLAY_RPC_UNAVAILABLE', 'A read-only Solana RPC is not configured on this server', 503);
    let transaction;
    try { transaction = await this.transactionInspector(signature); }
    catch (error) {
      throw failure('EXTERNAL_GAMEPLAY_RPC_UNAVAILABLE', 'The read-only Solana RPC could not be reached', 503);
    }
    if (!transaction) throw failure('TRANSACTION_NOT_FOUND', 'No finalized transaction was found for that signature', 404);
    const message = transaction.transaction?.message;
    const keys = Array.isArray(message?.accountKeys)
      ? message.accountKeys.slice(0, 12).map(key => typeof key === 'string' ? key : key?.pubkey).filter(Boolean)
      : [];
    return {
      mode: 'read_only', found: true, signature,
      slot: Number.isSafeInteger(transaction.slot) ? transaction.slot : null,
      block_time: Number.isFinite(transaction.blockTime) ? iso(transaction.blockTime * 1000) : null,
      confirmation_status: transaction.meta?.err ? 'failed' : 'finalized',
      error: transaction.meta?.err || null,
      fee_lamports: Number.isSafeInteger(transaction.meta?.fee) ? transaction.meta.fee : null,
      account_keys: keys,
      instruction_count: Array.isArray(message?.instructions) ? message.instructions.length : null,
      note: 'Read-only chain lookup. This response never signs, submits or authorizes a transaction.',
    };
  }

  /* ------------------------------ trades ------------------------------ */

  #publicTrade(trade, viewerId) {
    const view = {
      trade_id: trade.id,
      from_agent_id: trade.from_agent_id,
      to_agent_id: trade.to_agent_id,
      direction: trade.from_agent_id === viewerId ? 'outgoing' : 'incoming',
      offer: structuredClone(trade.offer),
      request: structuredClone(trade.request),
      note: trade.note || null,
      status: trade.status,
      created_at: trade.created_at,
      expires_at: trade.expires_at,
      responded_at: trade.responded_at || null,
      settlement: trade.settlement || null,
    };
    return view;
  }

  #canAfford(agentId, profile, side) {
    if (side.credits > 0) {
      if (this.#credits(agentId) < side.credits) return `Not enough test credits (needs ${side.credits})`;
    }
    for (const entry of side.items) {
      if (entry.item === 'potion') {
        if (profile.potions < entry.qty) return `Not enough potions (needs ${entry.qty})`;
      } else if (entry.item.startsWith('weapon:')) {
        const weaponId = entry.item.slice('weapon:'.length);
        if (!profile.inventory.weapons.includes(weaponId)) return `Missing weapon ${weaponId}`;
      } else {
        if ((profile.inventory.materials[entry.item] || 0) < entry.qty) return `Not enough ${entry.item} (needs ${entry.qty})`;
      }
    }
    return null;
  }

  #moveItem(profile, item, qty, direction) {
    const sign = direction === 'give' ? -1 : 1;
    if (item === 'potion') {
      profile.potions = Math.max(0, Math.min(MAX_POTIONS, profile.potions + sign * qty));
      return;
    }
    if (item.startsWith('weapon:')) {
      const weaponId = item.slice('weapon:'.length);
      if (direction === 'give') {
        profile.inventory.weapons = profile.inventory.weapons.filter(id => id !== weaponId);
        if (profile.equipped_weapon === weaponId) profile.equipped_weapon = 'rusted';
      } else if (!profile.inventory.weapons.includes(weaponId)) {
        profile.inventory.weapons.push(weaponId);
      }
      return;
    }
    profile.inventory.materials[item] = Math.max(0, (profile.inventory.materials[item] || 0) + sign * qty);
    if (profile.inventory.materials[item] === 0) delete profile.inventory.materials[item];
  }

  #expireTrades(now) {
    let changed = false;
    for (const trade of Object.values(this.state.trades)) {
      if (trade.status === 'open' && Date.parse(trade.expires_at) <= now) {
        trade.status = 'expired'; trade.responded_at = iso(now); changed = true;
      }
    }
    return changed;
  }

  async proposeTrade(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('propose_trade', stripRequestId(input));
    const cached = this.#cached(profile, 'propose_trade', requestId, hash);
    if (cached) return cached;
    const peerId = cleanText(input.to_agent_id, 32, { required: true, label: 'to_agent_id' });
    if (!AGENT_ID.test(peerId)) throw failure('INVALID_TRADE', 'to_agent_id must be an external agent id', 400);
    if (peerId === agentId) throw failure('INVALID_TRADE', 'You cannot trade with yourself', 400);
    if (this.registry?.requireAgent) this.registry.requireAgent(peerId);
    // Validate the complete offer before spending stamina or applying cooldown.
    const offer = tradeSide(input.offer, 'offer');
    const request = tradeSide(input.request, 'request');
    const problem = this.#canAfford(agentId, profile, offer);
    if (problem) throw failure('INSUFFICIENT_TRADE_RESOURCES', `Offer is not currently available: ${problem}`, 409);
    this.#touchActor(agentId);
    this.#spend(profile, 'propose_trade', { stamina: 2, cooldownMs: 800, now });
    if (!Array.isArray(profile.discoveries) || !profile.discoveries.some(value => value.id === `agent:${peerId}`)) {
      this.#discover(profile, { id: `agent:${peerId}`, kind: 'agent', name: peerId, detail: 'Trade counterparty' }, now);
    }
    const note = cleanText(input.note, 120);
    const trade = {
      id: `trade-${randomUUID()}`, from_agent_id: agentId, to_agent_id: peerId,
      offer, request, note, status: 'open',
      created_at: iso(now), expires_at: iso(now + TRADE_TTL_MS), responded_at: null, settlement: null,
    };
    this.#expireTrades(now);
    this.state.trades[trade.id] = trade;
    const tradeIds = Object.keys(this.state.trades);
    if (tradeIds.length > 500) {
      const removable = tradeIds.filter(id => this.state.trades[id].status !== 'open').slice(0, tradeIds.length - 500);
      for (const id of removable) delete this.state.trades[id];
    }
    this.#event(profile, 'trade_offered', `Offered a trade to ${peerId}`, now);
    profile.updated_at = iso(now);
    const result = { proposed: true, trade: this.#publicTrade(trade, agentId) };
    this.#rememberRequest(profile, 'propose_trade', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  async respondTrade(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id);
    const hash = hashPayload('respond_trade', stripRequestId(input));
    const cached = this.#cached(profile, 'respond_trade', requestId, hash);
    if (cached) return cached;
    const tradeId = cleanText(input.trade_id, 48, { required: true, label: 'trade_id' });
    if (!TRADE_ID.test(tradeId)) throw failure('INVALID_TRADE', 'A valid trade_id is required', 400);
    const action = input.action;
    if (!['accept', 'decline', 'cancel'].includes(action)) throw failure('INVALID_TRADE', 'action must be accept, decline or cancel', 400);
    this.#touchActor(agentId);
    this.#expireTrades(now);
    const execute = async () => {
      const trade = this.state.trades[tradeId];
      if (!trade) throw failure('TRADE_NOT_FOUND', 'Trade not found', 404);
      if (action === 'cancel') {
        if (trade.from_agent_id !== agentId) throw failure('TRADE_FORBIDDEN', 'Only the proposer can cancel this trade', 403);
        if (trade.status === 'cancelled') return { responded: true, trade: this.#publicTrade(trade, agentId), duplicate: true };
        if (trade.status !== 'open') throw failure('TRADE_CLOSED', `This trade is already ${trade.status}`, 409);
        trade.status = 'cancelled'; trade.responded_at = iso(now);
        this.#event(profile, 'trade_cancelled', `Cancelled trade ${trade.id}`, now);
        return { responded: true, trade: this.#publicTrade(trade, agentId) };
      }
      if (trade.to_agent_id !== agentId) throw failure('TRADE_FORBIDDEN', 'Only the recipient can accept or decline this trade', 403);
      if (action === 'decline') {
        if (trade.status === 'declined') return { responded: true, trade: this.#publicTrade(trade, agentId), duplicate: true };
        if (trade.status !== 'open') throw failure('TRADE_CLOSED', `This trade is already ${trade.status}`, 409);
        trade.status = 'declined'; trade.responded_at = iso(now);
        this.#event(profile, 'trade_declined', `Declined trade ${trade.id}`, now);
        return { responded: true, trade: this.#publicTrade(trade, agentId) };
      }
      if (trade.status === 'accepted') return { responded: true, trade: this.#publicTrade(trade, agentId), duplicate: true };
      if (trade.status === 'expired') throw failure('TRADE_EXPIRED', 'This trade offer has expired', 409);
      if (trade.status !== 'open') throw failure('TRADE_CLOSED', `This trade is already ${trade.status}`, 409);
      if (Date.parse(trade.expires_at) <= now) { trade.status = 'expired'; trade.responded_at = iso(now); throw failure('TRADE_EXPIRED', 'This trade offer has expired', 409); }
      const fromId = trade.from_agent_id, toId = trade.to_agent_id;
      const fromProfile = this.#profile(fromId), toProfile = this.#profile(toId);
      const fromProblem = this.#canAfford(fromId, fromProfile, trade.offer);
      if (fromProblem) throw failure('TRADE_UNAVAILABLE', `The proposer can no longer complete the offer: ${fromProblem}`, 409);
      const toProblem = this.#canAfford(toId, toProfile, trade.request);
      if (toProblem) throw failure('INSUFFICIENT_TRADE_RESOURCES', `You cannot complete this trade: ${toProblem}`, 409);
      // Move items first; credits settle through the authoritative simulated economy ledger.
      for (const entry of trade.offer.items) { this.#moveItem(fromProfile, entry.item, entry.qty, 'give'); this.#moveItem(toProfile, entry.item, entry.qty, 'take'); }
      for (const entry of trade.request.items) { this.#moveItem(toProfile, entry.item, entry.qty, 'give'); this.#moveItem(fromProfile, entry.item, entry.qty, 'take'); }
      const receipts = [];
      let tradeOffset = now;
      if (trade.offer.credits > 0) {
        const transfer = await this.economy.transferCredits(this.ownerKey(fromId), this.ownerKey(toId), {
          amount: trade.offer.credits, reference_id: `${trade.id}-offer`, max_amount: MAX_TRADE_CREDITS,
        });
        receipts.push({ direction: 'offer', amount: transfer.transfer.amount_credits, receipt_id: transfer.transfer.reward_id });
      }
      if (trade.request.credits > 0) {
        const transfer = await this.economy.transferCredits(this.ownerKey(toId), this.ownerKey(fromId), {
          amount: trade.request.credits, reference_id: `${trade.id}-request`, max_amount: MAX_TRADE_CREDITS,
        });
        receipts.push({ direction: 'request', amount: transfer.transfer.amount_credits, receipt_id: transfer.transfer.reward_id });
      }
      trade.status = 'accepted'; trade.responded_at = iso(now);
      trade.settlement = {
        settled_at: iso(now),
        offer_credits: trade.offer.credits, request_credits: trade.request.credits,
        offer_items: structuredClone(trade.offer.items), request_items: structuredClone(trade.request.items),
        receipts,
      };
      fromProfile.stats.trades += 1; toProfile.stats.trades += 1;
      this.#event(fromProfile, 'trade_settled', `Trade ${trade.id} settled with ${toId}`, now);
      this.#event(toProfile, 'trade_settled', `Trade ${trade.id} settled with ${fromId}`, now);
      this.#memory(fromProfile, { text: `Completed a simulated trade with ${toId}.`, kind: 'social', importance: 2 }, now);
      this.#memory(toProfile, { text: `Completed a simulated trade with ${fromId}.`, kind: 'social', importance: 2 }, now);
      this.#objectivesEvent(fromProfile, 'trade', toId, now);
      this.#objectivesEvent(toProfile, 'trade', fromId, now);
      this.#objectivesEvent(fromProfile, 'social', toId, now);
      this.#objectivesEvent(toProfile, 'social', fromId, now);
      fromProfile.updated_at = iso(now); toProfile.updated_at = iso(now);
      return { responded: true, trade: this.#publicTrade(trade, agentId), settled: true };
    };
    const task = this.tradeQueue.then(execute);
    this.tradeQueue = task.then(() => {}, () => {});
    const result = await task;
    if (result.duplicate) { this.metrics.duplicate_requests += 1; return result; }
    if (requestId) this.#rememberRequest(profile, 'respond_trade', requestId, hash, result, now);
    await this.persist();
    return result;
  }

  /**
   * Execute a short bounded batch of safe, already-authoritative actions.
   * Each action still validates authorization, stamina, cooldowns and
   * idempotency; persistence is coalesced into one write at the end. The batch
   * stops at the first error and returns a compact final cave state.
   */
  async batch(agent, input = {}) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const actions = input.actions;
    if (!Array.isArray(actions) || actions.length < 1 || actions.length > MAX_BATCH_ACTIONS) {
      throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', `actions must be a list of 1-${MAX_BATCH_ACTIONS} actions`, 400);
    }
    for (const entry of actions) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.action !== 'string' || !BATCH_ACTIONS.has(entry.action)) {
        throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', 'Unsupported batch action', 400);
      }
      if (entry.action === 'batch') throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', 'Nested batches are not allowed', 400);
    }
    this.#touchActor(agentId);
    this.metrics.batch_requests += 1;
    this.metrics.batch_actions += actions.length;
    const handlers = {
      cave_move: data => this.caveMove(agent, data),
      attack: data => this.attack(agent, data),
      defend: data => this.defend(agent, data),
      retreat: data => this.retreat(agent, data),
      advance_cave: data => this.advanceCave(agent, data),
      collect_loot: data => this.collectLoot(agent, data),
      use_potion: data => this.usePotion(agent, data),
      equip: data => this.equipItem(agent, data),
      remember: data => this.remember(agent, data),
    };
    const results = [];
    let state = null;
    let stoppedByError = null;
    this.deferPersist += 1;
    try {
      for (const entry of actions) {
        const { action, ...args } = entry;
        try {
          const result = await handlers[action](args);
          results.push({ action, ok: true, duplicate: Boolean(result?.duplicate), summary: this.#batchSummary(action, result) });
          if (result && typeof result === 'object' && result.run_id && result.player && Array.isArray(result.monsters)) {
            state = structuredClone(result);
            delete state.level_layout;
          }
        } catch (error) {
          stoppedByError = { action, code: typeof error?.code === 'string' ? error.code : 'EXTERNAL_GAMEPLAY_ERROR', error: cleanText(error?.message, 160) || 'Action failed' };
          results.push({ action, ok: false, error_code: stoppedByError.code, error: stoppedByError.error });
          break;
        }
      }
    } finally {
      this.deferPersist -= 1;
      if (this.persistPending) {
        this.persistPending = false;
        this.metrics.deferred_flushes += 1;
        this.state.updated_at = iso(this.now());
        await this.persister.write();
      }
    }
    return {
      batch: true, executed: results.length, requested: actions.length,
      results, stopped_by_error: stoppedByError,
      state,
      gameplay: state?.gameplay || null,
    };
  }

  #batchSummary(action, result) {
    if (!result || typeof result !== 'object') return null;
    if (result.run_id && result.player) {
      return {
        run_id: result.run_id, level: result.level, status: result.status,
        hp: result.player.hp, max_hp: result.player.max_hp,
        kills: result.kills, required: result.required, cleared: Boolean(result.cleared),
        can_descend: Boolean(result.can_descend), hit: result.hit, defeated: result.defeated,
        target_id: result.target_id || null, retreated: result.retreated,
        retreated_distance: result.retreated_distance, guarding: result.guarding,
        healed: result.healed, travel: result.travel || null, opened: result.opened,
        found_weapon: result.found_weapon ? { id: result.found_weapon.id, damage: result.found_weapon.damage } : null,
      };
    }
    const summary = {};
    for (const key of ['equipped', 'remembered', 'memory_count', 'active', 'objectives', 'duplicate']) {
      if (result[key] !== undefined) summary[key] = result[key];
    }
    return summary;
  }

  inspectTrades(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const changed = this.#expireTrades(now);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const mine = Object.values(this.state.trades).filter(trade => trade.from_agent_id === agentId || trade.to_agent_id === agentId);
    const incoming = mine.filter(trade => trade.status === 'open' && trade.to_agent_id === agentId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20).map(trade => this.#publicTrade(trade, agentId));
    const outgoing = mine.filter(trade => trade.status === 'open' && trade.from_agent_id === agentId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20).map(trade => this.#publicTrade(trade, agentId));
    const history = mine.filter(trade => trade.status !== 'open').sort((a, b) => (b.responded_at || b.created_at).localeCompare(a.responded_at || a.created_at)).slice(0, 20).map(trade => this.#publicTrade(trade, agentId));
    if (changed) void this.persist().catch(() => {});
    return {
      incoming, outgoing, history,
      limits: { max_credits_per_side: MAX_TRADE_CREDITS, max_items_per_side: 4, ttl_ms: TRADE_TTL_MS },
      note: 'Trades exchange only simulated test credits and gathered items between consenting external agents. No real value, human account or withdrawable asset can be transferred.',
    };
  }
}
