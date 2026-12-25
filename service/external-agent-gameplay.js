/**
 * Bounded gameplay layer for external agents.
 *
 * External agents perceive a bounded view of the shared world, travel only on
 * the server-owned route (plus verified approaches to resource nodes and the
 * five real cave mouths), gather through the authoritative WorldEconomy, and
 * play the same cave expedition as human visitors through the shared
 * CaveService and WorldFarm. Cave floors, combat, stamina, hazards, loot,
 * extraction and death settlement are identical for humans and agents; this
 * layer adds idempotency, objectives, bounded persistent memory, discoveries
 * and simulated test-credit trades between consenting external agents.
 *
 * No arbitrary resources, teleportation, invulnerability, human-wallet access,
 * real payouts or unrestricted economic authority are granted.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createDirtyPersister } from './dirty-persister.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';
import { disabledCapability } from './external-agent-contracts.js';
import { publicEconomyExtensions } from './agent-economy-extensions.js';
import { CAVE_CONTRACT, CAVE_SITES, caveSiteById, isCaveSiteId } from '../src/gameplay-contracts.js';
import { isFloorWalkable } from './cave-generator.js';
import { EQUIPMENT } from '../src/world-equipment.js';
import { RESOURCE_NODES } from './world-economy.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';

export const GAMEPLAY_VERSION = 1;
export const GAMEPLAY_ROLES = Object.freeze([
  'explorer', 'hunter', 'miner', 'merchant', 'researcher', 'competitive_fighter', 'guide', 'strategist',
]);
export const OWNER_PREFIX = 'external-agent:';
export const MAX_STAMINA = CAVE_CONTRACT.player.max_stamina;
export const MAX_OBJECTIVES = 3;
export const MAX_MEMORIES = 50;
export const MAX_DISCOVERIES = 80;
export const MAX_FAILURES = 40;
export const MAX_EVENTS = 40;
export const MAX_TRADE_CREDITS = 25;
const TRADE_TTL_MS = 10 * 60_000;
const IDEMPOTENCY_TTL_MS = 10 * 60_000;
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
    deaths: { count: 0, last_at: null, last_level: null, last_depth: null, recovered: 0, last_run_id: null },
    stats: { gathers: 0, kills: 0, cave_runs: 0, cave_clears: 0, deepest_level: 0, potions_used: 0, trades: 0, retreats: 0, defends: 0 },
    inventory: { materials: {} },
    in_cave: false, cave_run_id: null, cave_site_id: null, cave_status: null,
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
  };
  // Legacy snapshots may contain agent-local potions/weapons. Those are
  // superseded by the shared WorldFarm equipment and consumables.
  delete profile.equipped_weapon;
  delete profile.potions;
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
  profile.cave_status = ['active', 'dead', 'out', 'exited'].includes(saved.cave_status) ? saved.cave_status : null;
  profile.cave_site_id = typeof saved.cave_site_id === 'string' && isCaveSiteId(saved.cave_site_id) ? saved.cave_site_id : null;
  return profile;
}

/* ------------------------------------------------------------------ */
/* Deterministic cave pathfinding (grid BFS over authoritative walls). */
/* ------------------------------------------------------------------ */

const CELL = 16;
function cavePath(floor, from, to) {
  if (!floor) return null;
  const radius = CAVE_CONTRACT.player.radius;
  const bounds = floor.bounds;
  const cols = Math.floor(bounds.width / CELL), rows = Math.floor(bounds.height / CELL);
  const walkable = new Uint8Array(cols * rows);
  const center = (cx, cy) => ({ x: bounds.x + cx * CELL + CELL / 2, y: bounds.y + cy * CELL + CELL / 2 });
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (isFloorWalkable(floor, center(cx, cy), radius)) walkable[cy * cols + cx] = 1;
  }
  const nearestCell = point => {
    let best = -1, bestDistance = Infinity;
    const approxX = Math.max(0, Math.min(cols - 1, Math.floor((point.x - bounds.x) / CELL)));
    const approxY = Math.max(0, Math.min(rows - 1, Math.floor((point.y - bounds.y) / CELL)));
    const scan = 6;
    for (let cy = Math.max(0, approxY - scan); cy <= Math.min(rows - 1, approxY + scan); cy++) {
      for (let cx = Math.max(0, approxX - scan); cx <= Math.min(cols - 1, approxX + scan); cx++) {
        const index = cy * cols + cx;
        if (!walkable[index]) continue;
        const p = center(cx, cy);
        const distance = Math.hypot(p.x - point.x, p.y - point.y);
        if (distance < bestDistance) { bestDistance = distance; best = index; }
      }
    }
    return best;
  };
  const start = nearestCell(from), goal = nearestCell(to);
  if (start < 0 || goal < 0) return null;
  const came = new Int32Array(cols * rows).fill(-1);
  came[start] = start;
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    if (current === goal) break;
    const cx = current % cols, cy = Math.floor(current / cols);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const next = ny * cols + nx;
      if (!walkable[next] || came[next] !== -1) continue;
      came[next] = current; queue.push(next);
    }
  }
  if (came[goal] === -1) return null;
  const cells = [];
  for (let index = goal; index !== start; index = came[index]) cells.push(index);
  cells.reverse();
  const raw = [
    { x: from.x, y: from.y },
    center(start % cols, Math.floor(start / cols)),
    ...cells.map(index => center(index % cols, Math.floor(index / cols))),
  ];
  if (isFloorWalkable(floor, to, radius)) raw.push({ x: to.x, y: to.y });
  const points = [];
  for (const point of raw) {
    const last = points[points.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 0.5) points.push(point);
  }
  return points;
}

function segmentWalkable(floor, from, to) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(distance / 6));
  for (let index = 1; index <= steps; index++) {
    const point = { x: from.x + (to.x - from.x) * index / steps, y: from.y + (to.y - from.y) * index / steps };
    if (!isFloorWalkable(floor, point, CAVE_CONTRACT.player.radius)) return false;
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
    // Only gathered materials and simulated test credits are tradable. Cave
    // loot, equipment and potions stay on the shared WorldFarm ledger and are
    // never transferred through external-agent trades.
    if (!MATERIALS.has(item)) throw failure('INVALID_TRADE', 'Unknown trade item', 400);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw failure('INVALID_TRADE', 'Material quantity must be 1-50', 400);
    const existing = items.find(value => value.item === item);
    if (existing) existing.qty += quantity; else items.push({ item, qty: quantity });
  }
  for (const entry of items) {
    if (MATERIALS.has(entry.item) && entry.qty > 50) throw failure('INVALID_TRADE', 'Material quantity must be 1-50', 400);
  }
  if (!credits && !items.length) throw failure('INVALID_TRADE', `${label} must offer or request at least one credit or item`, 400);
  return { credits, items };
}

export class ExternalAgentGameplayService {
  constructor({
    registry = null, presence, economy, store, controls = null, cave = null, farm = null,
    market = null, treasury = null, inspectTransaction = null,
    now = () => Date.now(), logger = console, onError = () => {},
    maxMemories = MAX_MEMORIES, persistRetryMs = 2_000,
  } = {}) {
    if (!presence || typeof presence.actor !== 'function') throw new Error('External gameplay requires world presence');
    if (!economy || typeof economy.gather !== 'function') throw new Error('External gameplay requires the world economy');
    if (!cave || typeof cave.start !== 'function' || !cave.runs) throw new Error('External gameplay requires the authoritative CaveService');
    if (!farm || typeof farm.loadout !== 'function' || typeof farm.view !== 'function') throw new Error('External gameplay requires WorldFarm');
    if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') throw new Error('External gameplay requires a persistent store');
    this.registry = registry;
    this.presence = presence;
    this.economy = economy;
    this.cave = cave;
    this.farm = farm;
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
    this.persister = createDirtyPersister({ save: () => this.store.save(this.state), event: 'external_agent_gameplay_save_failed', logger, retryMs: persistRetryMs });
    this.limiter = new KeyedSlidingWindowLimiter({ limit: 360, windowMs: 60_000, now });
    this.tradeQueue = Promise.resolve();
  }

  farmIdentity(agentId) {
    return { key: `external:${agentId}`, provider: 'external_agent', subject: agentId, name: `Agent ${agentId.slice(-4).toUpperCase()}` };
  }

  #farmView(agentId) { return this.farm.view(this.farmIdentity(agentId)); }

  #farmLoadout(agentId) { return this.farm.loadout(this.farmIdentity(agentId)); }

  #gameCredits(agentId) {
    try { return this.#farmView(agentId).credits; } catch { return 0; }
  }

  #publicWeapon(weapon) {
    if (!weapon || !weapon.id) return null;
    return { id: weapon.id, name: weapon.name, damage: weapon.damage, range: weapon.range };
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
      persistence: this.persister.status(),
      limits: {
        max_stamina: MAX_STAMINA, max_objectives: MAX_OBJECTIVES,
        max_memories: this.maxMemories, max_trade_credits: MAX_TRADE_CREDITS,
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
    profile.idempotency.push({ key: requestId, action, hash, at: iso(now), response: structuredClone(response) });
    const cutoff = now - IDEMPOTENCY_TTL_MS;
    profile.idempotency = profile.idempotency.filter(entry => Date.parse(entry.at) >= cutoff).slice(-50);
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

  #caveRunSummary(agentId) {
    const run = this.cave.runs.get(agentId);
    if (!run) return null;
    const view = this.cave.view(run);
    return {
      run_id: view.run_id, status: view.status, site_id: view.site_id, depth: view.depth, level: view.depth,
      level_name: view.level_name, hp: view.player.hp, max_hp: view.player.max_hp,
      stamina: view.player.stamina, max_stamina: view.player.max_stamina,
      monsters_alive: view.monsters.filter(monster => monster.alive).length,
      kills: view.kills, required: view.required, cleared: view.cleared, can_descend: view.can_descend,
      carried: structuredClone(view.carried), stats: { ...view.stats },
      settlement: view.settlement ? structuredClone(view.settlement) : null,
    };
  }

  #caveEntrances(agentId, actor, profile) {
    return CAVE_SITES.map(site => {
      const distance = actor ? Math.round(Math.hypot(actor.position.x - site.exterior.x, actor.position.y - site.exterior.y)) : null;
      return {
        location_id: site.id, site_id: site.id, name: site.label, position: { ...site.exterior },
        distance, can_enter: Boolean(actor && distance !== null && distance <= 90 && !profile.in_cave),
      };
    }).sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  }

  observeWorld(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    const now = this.now();
    const profile = this.#profile(agentId);
    const actor = this.presence.actor(agentId);
    if (actor) this.presence.keepAlive?.(agentId);
    const origin = actor?.position || null;
    const farm = this.#farmView(agentId);
    const loadout = this.#farmLoadout(agentId);
    const caveRun = this.#caveRunSummary(agentId);
    if (!caveRun && Number.isFinite(profile.stamina?.current)) {
      profile.stamina.current = MAX_STAMINA;
      profile.stamina.updated_at = now;
    }
    const visibleLocations = WORLD_LOCATIONS
      .map(location => this.#locationSummary(location, origin))
      .filter(location => !origin || location.distance <= 600)
      .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0)).slice(0, 8);
    const caves = this.#caveEntrances(agentId, actor, profile);
    const nearestCave = caves[0] || null;
    return {
      mode: 'live',
      world_id: 'main',
      observed_at: iso(now),
      gameplay: { enabled: true, role: profile.role, in_cave: profile.in_cave, cave_status: profile.cave_status, cave_site_id: profile.cave_site_id },
      you: {
        agent_id: agentId,
        display_name: actor?.display_name || (typeof agent === 'object' ? agent.display_name : null) || null,
        role: profile.role,
        presence: actor ? {
          position: { ...actor.position }, location: actor.location, destination: actor.destination,
          activity: actor.activity, expires_at: actor.expires_at,
        } : null,
        stamina: { current: caveRun ? caveRun.stamina : Math.round(profile.stamina.current), max: caveRun ? caveRun.max_stamina : MAX_STAMINA },
        equipped_weapon: this.#publicWeapon(loadout.weapon),
        potions: Math.max(0, Math.floor(farm.inventory.health_potion || 0)),
        credits: farm.credits,
        test_credits: this.#credits(agentId),
        xp: farm.xp,
        level: farm.level,
        cave_progress: { ...farm.cave },
        in_cave: profile.in_cave,
        cave_run: caveRun,
        health: caveRun ? `${caveRun.hp}/${caveRun.max_hp} HP` : 'full',
      },
      nearby: {
        radius: 360,
        locations: visibleLocations,
        resource_nodes: this.#resourceNodes(origin, 5),
        caves,
        cave: nearestCave ? {
          location_id: nearestCave.location_id, site_id: nearestCave.site_id, name: nearestCave.name,
          position: nearestCave.position, distance: nearestCave.distance, can_enter: nearestCave.can_enter,
        } : null,
        ...this.#nearbyEntities(actor, agent),
      },
      objectives: this.#objectiveView(profile).active,
      retained_state: {
        note: 'Nearby entities, locations, resource nodes and cave entrances are current perception. Objectives, memories, discoveries and failures are retained state.',
        memory_count: profile.memories.length,
        recent_memories: profile.memories.slice(-5).reverse().map(entry => this.#publicMemory(entry)),
        discovery_count: profile.discoveries.length,
        recent_discoveries: profile.discoveries.slice(-5).reverse(),
        failure_count: profile.failures.length,
        recent_failures: profile.failures.slice(-3).reverse(),
        stats: { ...profile.stats, deaths: profile.deaths.count },
      },
      capabilities: {
        observe: true, move: true, say: true, enter_cave: true, gather: true, cave_gather: true,
        fight: true, retreat: true, defend: true, loot: true, extract: true, respawn: true, trade: true,
        market_research: 'read_only', wallet: 'internal_and_test_credits_read_only',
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
        can_gather: Boolean(node.available && actor && distance !== null && actor.location === id),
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
      cave: isCaveSiteId(location.id) ? {
        site_id: location.id, name: location.name, max_depth: CAVE_CONTRACT.max_depth, depth_cap: CAVE_CONTRACT.max_depth,
        procedural: true, entry_requires: { presence: true, distance_max: 90, gameplay_enabled: true },
        can_enter: Boolean(actor && distance !== null && distance <= 90 && !profile.in_cave),
        note: `Procedural cave with depths 1-${CAVE_CONTRACT.max_depth}. Deeper floors are harder; extraction at the depth 1 entrance banks carried loot.`,
      } : null,
      retained: { discovered: true, first_visit: discovered },
      observed_at: iso(now),
    };
  }

  /* ------------------------ inventory & equip ------------------------ */

  #inventoryView(agentId, profile) {
    const farm = this.#farmView(agentId);
    const loadout = this.#farmLoadout(agentId);
    const run = this.cave.runs.get(agentId);
    const weapons = Object.entries(EQUIPMENT)
      .filter(([id, item]) => item.slot === 'weapon' && (farm.equipment.owned[id] || 0) > 0)
      .map(([id, item]) => ({ id, name: item.name, damage: item.damage, range: item.range }));
    return {
      agent_id: agentId,
      role: profile.role,
      equipped_weapon: this.#publicWeapon(loadout.weapon),
      weapons,
      materials: Object.fromEntries(Object.entries(profile.inventory.materials).filter(([, qty]) => qty > 0)),
      potions: Math.max(0, Math.floor(farm.inventory.health_potion || 0)),
      credits: farm.credits,
      test_credits: this.#credits(agentId),
      xp: farm.xp,
      level: farm.level,
      cave_progress: { ...farm.cave },
      stamina: run ? { current: Math.round(run.player.stamina), max: run.player.max_stamina } : { current: MAX_STAMINA, max: MAX_STAMINA },
      in_cave: profile.in_cave,
      cave_run: this.#caveRunSummary(agentId),
      stats: { ...profile.stats, cave_kills: farm.stats.cave_kills, cave_runs_banked: farm.stats.cave_runs, cave_deaths: farm.stats.cave_deaths },
      note: 'Equipment, potions and banked cave credits use the shared WorldFarm account. Materials and test credits come from overworld gathering and simulated trades.',
    };
  }

  inspectInventory(agent) {
    this.#enabled();
    const agentId = this.#agentId(agent);
    this.#rate(agentId);
    if (this.presence.actor(agentId)) this.presence.keepAlive?.(agentId);
    const profile = this.#profile(agentId);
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
    const itemId = cleanText(input.item_id ?? input.weapon_id, 48, { required: true, label: 'item_id' });
    const item = EQUIPMENT[itemId];
    if (!item) throw failure('EXTERNAL_GAMEPLAY_UNKNOWN_WEAPON', 'Unknown weapon', 404);
    if (item.slot !== 'weapon') throw failure('EXTERNAL_GAMEPLAY_INVALID_WEAPON', 'Choose a weapon to equip', 400);
    const live = this.cave.runs.get(agentId);
    if (live && live.status === 'playing') throw failure('EXTERNAL_GAMEPLAY_IN_CAVE', 'Finish or leave the current cave run before changing equipment', 409);
    const farm = this.#farmView(agentId);
    if ((farm.equipment.owned[itemId] || 0) < 1) throw failure('EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED', 'You do not own that weapon', 409);
    try {
      await this.farm.equipmentCommand(this.farmIdentity(agentId), {
        action: 'equip', item_id: itemId,
        request_id: `equip-${requestId || randomUUID().replaceAll('-', '').slice(0, 24)}`,
      });
    } catch (error) {
      if (error?.code === 'NOT_OWNED') throw failure('EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED', 'You do not own that weapon', 409);
      throw error;
    }
    profile.stats.deepest_level = Math.max(profile.stats.deepest_level || 0, farm.cave?.deepest_depth || 0);
    this.#event(profile, 'equip', `Equipped ${item.name}`, now);
    profile.updated_at = iso(now);
    const response = { equipped: this.#publicWeapon(this.#farmLoadout(agentId).weapon), inventory: this.#inventoryView(agentId, profile) };
    this.#rememberRequest(profile, 'equip', requestId, hash, response, now);
    await this.persist();
    return response;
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
      const active = this.economy.nodes().find(candidate => candidate.id === nodeId);
      if (!active || Math.hypot(actor.position.x - active.position.x, actor.position.y - active.position.y) > 72) {
        throw failure('RESOURCE_OUT_OF_RANGE', 'Move closer to gather this resource', 409);
      }
      const gathered = await this.economy.gather(this.ownerKey(agentId), { node_id: nodeId }, actor.position);
      const material = materialIdForNode(node);
      profile.inventory.materials[material] = Math.min(9_999, (profile.inventory.materials[material] || 0) + 1);
      profile.stats.gathers += 1;
      const first = this.#discover(profile, { id: `resource:${node.id}`, kind: 'resource', name: `${node.variant || node.kind} ${node.kind}`, detail: node.zone }, now);
      this.#objectivesEvent(profile, 'gather', node.id, now, material);
      this.#event(profile, 'gather', `Gathered ${material} at ${node.zone}`, now);
      if (first) this.#memory(profile, { text: `Found ${node.variant || node.kind} ${node.kind} at ${node.zone}.`, kind: 'discovery', importance: 2 }, now);
      profile.updated_at = iso(now);
      const farm = this.#farmView(agentId);
      const result = {
        gathered: true,
        node: gathered.node,
        receipt: gathered.receipt,
        material: { id: material, qty_added: 1, total: profile.inventory.materials[material] },
        credits: gathered.profile.credits,
        test_credits: gathered.profile.credits,
        game_credits: farm.credits,
        gameplay: {
          stamina: { current: MAX_STAMINA, max: MAX_STAMINA },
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

  #gameplayExtras(agentId, profile, view = null, now = this.now()) {
    const farm = this.#farmView(agentId);
    const loadout = this.#farmLoadout(agentId);
    const run = this.cave.runs.get(agentId);
    const caveView = view ?? (run ? this.cave.view(run) : null);
    const stamina = caveView?.player
      ? { current: Math.round(caveView.player.stamina), max: caveView.player.max_stamina }
      : { current: MAX_STAMINA, max: MAX_STAMINA };
    return {
      stamina,
      potions: Math.max(0, Math.floor(farm.inventory.health_potion || 0)),
      credits: farm.credits,
      test_credits: this.#credits(agentId),
      xp: farm.xp,
      level: farm.level,
      equipped_weapon: this.#publicWeapon(loadout.weapon),
      cave_progress: { ...farm.cave },
      carried: caveView?.carried ? structuredClone(caveView.carried) : null,
      objectives: this.#objectiveView(profile).active,
      recent_memories: profile.memories.slice(-3).reverse().map(entry => this.#publicMemory(entry)),
      observed_at: iso(now),
    };
  }

  async #handleCaveDefeat(agentId, runId, view = null) {
    const now = this.now();
    const profile = this.#profile(agentId);
    if (profile.deaths.last_run_id === runId) return;
    const run = this.cave.runs.get(agentId);
    const depth = Number(view?.depth ?? run?.depth ?? 1);
    profile.deaths.count += 1;
    profile.deaths.last_at = iso(now);
    profile.deaths.last_depth = depth;
    profile.deaths.last_level = depth;
    profile.deaths.last_run_id = runId;
    profile.cave_status = 'dead';
    profile.in_cave = Boolean(run);
    const settlement = view?.settlement || run?.settlement || null;
    const toll = Number(settlement?.lost_credits ?? 0);
    const carried = settlement?.carried_lost?.credits ?? run?.settlement?.carried_lost?.credits ?? 0;
    this.#failure(profile, 'CAVE_DEFEAT', `Defeated on cave depth ${depth}`, now);
    this.#memory(profile, {
      text: `Defeated on cave depth ${depth}. Carried loot (${Number(carried) || 0} CR) was lost and a rescue toll of ${toll} CR was applied; banked credits, equipment and XP were kept.`,
      kind: 'danger', importance: 4,
    }, now);
    this.#event(profile, 'death', `Cave run ${runId} ended in defeat on depth ${depth}`, now);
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
    const requested = input.site_id === undefined || input.site_id === null
      ? null : cleanText(input.site_id, 32, { required: true, label: 'site_id' });
    let site = null;
    if (requested) {
      if (!isCaveSiteId(requested)) throw failure('CAVE_UNKNOWN_SITE', 'That cave entrance is not known', 404);
      site = caveSiteById(requested);
    } else {
      const nearest = CAVE_SITES.map(candidate => ({
        site: candidate, distance: Math.hypot(actor.position.x - candidate.exterior.x, actor.position.y - candidate.exterior.y),
      })).sort((a, b) => a.distance - b.distance)[0];
      if (nearest && nearest.distance <= 90) site = nearest.site;
      else if (isCaveSiteId(actor.location)) site = caveSiteById(actor.location);
    }
    if (!site) throw failure('EXTERNAL_GAMEPLAY_NOT_AT_CAVE_ENTRANCE', 'Move to one of the five cave mouths before entering the cave', 409);
    const distance = Math.hypot(actor.position.x - site.exterior.x, actor.position.y - site.exterior.y);
    if (distance > 90) throw failure('EXTERNAL_GAMEPLAY_NOT_AT_CAVE_ENTRANCE', `Move to ${site.label} before entering the cave (${Math.round(distance)} units away)`, 409);
    // Reconnect/resume: a live run owned by this agent is returned unchanged.
    const existing = this.cave.runs.get(agentId);
    if (existing && existing.status === 'playing') {
      const snapshot = await this.cave.snapshot(agentId);
      const runView = snapshot.run;
      profile.in_cave = true;
      profile.cave_status = 'active';
      profile.cave_run_id = runView.run_id;
      profile.cave_site_id = runView.site_id;
      profile.updated_at = iso(now);
      const result = { ...runView, resumed: true, site_name: site.label, gameplay: this.#gameplayExtras(agentId, profile, runView, now) };
      this.#rememberRequest(profile, 'enter_cave', requestId, hash, result, now);
      await this.persist();
      return result;
    }
    const started = await this.cave.start(agentId, {
      exterior: { ...site.exterior },
      site_id: site.id,
      fresh: true,
      credential: { farmIdentity: this.farmIdentity(agentId), economyOwner: this.ownerKey(agentId) },
      loadout: this.#farmLoadout(agentId),
    });
    const runView = started.run;
    profile.in_cave = true;
    profile.cave_status = 'active';
    profile.cave_run_id = runView.run_id;
    profile.cave_site_id = site.id;
    profile.stats.cave_runs += 1;
    this.#discover(profile, { id: `location:${site.id}`, kind: 'location', name: site.label, detail: 'cave entrance' }, now);
    this.#discover(profile, { id: 'cave:entrance', kind: 'cave', name: 'Cave Entrance', detail: `Depth 1-${CAVE_CONTRACT.max_depth} procedural caves` }, now);
    this.#caveVisited(profile, runView, now);
    this.#event(profile, 'enter_cave', `Entered ${site.label} at depth 1`, now);
    this.#memory(profile, { text: `Entered ${site.label} at depth 1 with a ${runView.weapon.name}. Extract at the depth 1 entrance to bank carried loot.`, kind: 'discovery', importance: 2 }, now);
    profile.updated_at = iso(now);
    const result = { ...runView, resumed: false, site_name: site.label, gameplay: this.#gameplayExtras(agentId, profile, runView, now) };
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
      result = await fn({ agentId, profile, runId, now, requestId });
    } catch (error) {
      if (error?.code && error.code !== 'EXTERNAL_GAMEPLAY_REQUEST_CONFLICT') {
        this.#failure(profile, error.code, label, now);
        profile.updated_at = iso(now);
        await this.persist().catch(() => {});
      }
      throw error;
    }
    if (result?.status === 'dead' || result?.player_defeated) {
      if (profile.deaths.last_run_id !== runId) await this.#handleCaveDefeat(agentId, runId, result);
      profile.cave_status = 'dead';
    }
    this.#syncCaveProfile(agentId, profile, result, now);
    const response = { ...result, gameplay: this.#gameplayExtras(agentId, profile, result, now) };
    return response;
  }

  #syncCaveProfile(agentId, profile, result, now) {
    const run = this.cave.runs.get(agentId);
    if (run) {
      if (run.status === 'playing') profile.cave_status = 'active';
      if (run.status === 'dead') profile.cave_status = 'dead';
      profile.cave_run_id = run.id;
      profile.cave_site_id = run.siteId;
      profile.stamina = { current: Math.round(run.player.stamina), updated_at: now };
      profile.stats.deepest_level = Math.max(profile.stats.deepest_level || 0, run.stats?.depth_reached || run.depth || 1);
    }
    if (result?.player?.stamina !== undefined) profile.stamina = { current: Math.round(result.player.stamina), updated_at: now };
    if (result?.depth) {
      profile.stats.deepest_level = Math.max(profile.stats.deepest_level || 0, result.depth);
      this.#caveVisited(profile, result, now);
    }
    profile.updated_at = iso(now);
    return result;
  }

  async #caveRequest(agent, action, input, options, fn) {
    const agentId = this.#agentId(agent);
    const profile = this.#profile(agentId);
    const requestId = this.#validateRequestId(input.request_id, options.requestIdRequired);
    const hash = hashPayload(action, stripRequestId(input));
    const result = await this.#caveAction(agent, action, input, fn, options);
    if (requestId && !result.duplicate) {
      this.#rememberRequest(profile, action, requestId, hash, result, this.now());
    }
    await this.persist();
    return result;
  }

  async attack(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'attack', input, { requestIdRequired: true, label: 'cave_attack' }, async ({ runId, now }) => {
      const result = await this.cave.attack(agentId, { run_id: runId, request_id: input.request_id });
      if (result.duplicate) return result;
      const profile = this.#profile(agentId);
      const run = this.cave.runs.get(agentId);
      const target = run ? this.cave.current(run)?.monsters.find(monster => monster.id === result.target_id) : null;
      if (result.hit && result.target_id) {
        profile.encounters.total += 1;
        profile.encounters.last = { monster_id: result.target_id, kind: target?.kind || 'unknown', at: iso(now), depth: result.depth };
        this.#discover(profile, { id: `monster:${target?.kind || result.target_id}`, kind: 'monster', name: target?.kind || result.target_id, detail: `Cave depth ${result.depth}` }, now);
        if (result.defeated) {
          profile.stats.kills += 1;
          profile.encounters.kills += 1;
          this.#event(profile, 'defeat_monster', `Defeated ${target?.kind || result.target_id} on depth ${result.depth}`, now);
          this.#objectivesEvent(profile, 'defeat_monster', result.target_id, now, target?.kind);
          if (result.reward) this.#event(profile, 'reward', `Carried +${result.reward.credits} CR and +${result.reward.xp} XP`, now);
          if (target?.boss) this.#memory(profile, { text: `Defeated the ${target.kind} boss on cave depth ${result.depth}.`, kind: 'lesson', importance: 4 }, now);
        }
        if (result.cleared) {
          const firstClear = !profile.discoveries.some(value => value.id === `cave:cleared:${result.depth}`);
          if (firstClear) {
            profile.discoveries.push({ id: `cave:cleared:${result.depth}`, kind: 'cave', name: `Cleared cave depth ${result.depth}`, detail: result.level_name, at: iso(now) });
            if (profile.discoveries.length > MAX_DISCOVERIES) profile.discoveries.splice(0, profile.discoveries.length - MAX_DISCOVERIES);
            profile.stats.cave_clears += 1;
            this.#event(profile, 'floor_cleared', `Cleared cave depth ${result.depth}`, now);
            this.#objectivesEvent(profile, 'cave_clear', String(result.depth), now);
          }
        }
      }
      void profile;
      return result;
    });
  }

  async defend(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'defend', input, { requestIdRequired: false, label: 'cave_defend' }, async ({ profile, runId, now }) => {
      const result = await this.cave.defend(agentId, { run_id: runId, ...(input.request_id ? { request_id: input.request_id } : {}) });
      if (!result.player_defeated && result.guarding) {
        profile.stats.defends += 1;
        this.#event(profile, 'defend', 'Raised a guard stance', now);
      }
      return result;
    });
  }

  async retreat(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'retreat', input, { requestIdRequired: false, label: 'cave_retreat' }, async ({ profile, runId, now }) => {
      const result = await this.cave.retreat(agentId, { run_id: runId, ...(input.request_id ? { request_id: input.request_id } : {}) });
      if (result.retreated) {
        profile.stats.retreats += 1;
        this.#event(profile, 'retreat', `Retreated ${result.retreated_distance} units from ${result.threat_id}`, now);
        if (result.player && result.player.hp <= 35) {
          this.#memory(profile, { text: `Survived a dangerous retreat on depth ${result.depth} at ${result.player.hp} HP.`, kind: 'lesson', importance: 3 }, now);
        }
      }
      return result;
    });
  }

  async caveMove(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'cave_move', input, { requestIdRequired: false, label: 'cave_move' }, async ({ profile, runId, now }) => {
      const run = this.cave.require(agentId, runId);
      const state = this.cave.current(run), floor = state.floor;
      const radius = CAVE_CONTRACT.player.radius;
      const target = cleanText(input.target, 32, { required: true, label: 'target' });
      const directions = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
      if (directions[target]) {
        const direction = directions[target];
        const step = 26;
        const before = { x: run.player.x, y: run.player.y };
        const next = { x: Math.round(before.x + direction.x * step), y: Math.round(before.y + direction.y * step) };
        if (!isFloorWalkable(floor, next, radius)) throw failure('CAVE_WALL', 'Cave walls block that move', 409);
        const view = await this.cave.move(agentId, { run_id: runId, x: next.x, y: next.y, facing: target });
        this.#caveVisited(profile, view, now);
        return { ...view, travel: { target, moved_units: Math.round(Math.hypot(view.player.x - before.x, view.player.y - before.y)), arrived: false, in_range: false } };
      }
      const living = state.monsters.filter(monster => monster.alive);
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
        const chest = state.chests.filter(value => !value.opened).sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
        if (!chest) throw failure('CAVE_NO_CHEST', 'No unopened chest remains on this floor', 409);
        destination = { x: chest.x, y: chest.y }; stopDistance = CAVE_CONTRACT.player.interact_radius - 24; extra = { chest_id: chest.id };
      } else if (target === 'resource') {
        const resource = state.resources.filter(value => !value.gathered).sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
        if (!resource) throw failure('CAVE_NO_RESOURCE', 'No ungathered resource remains on this floor', 409);
        destination = { x: resource.x, y: resource.y }; stopDistance = CAVE_CONTRACT.player.gather_radius - 24; extra = { resource_id: resource.id };
      } else if (target === 'relic') {
        const relic = state.relic;
        if (!relic || relic.collected) throw failure('CAVE_RELIC_NOT_FOUND', 'There is no relic to collect on this floor', 409);
        destination = { x: relic.x, y: relic.y }; stopDistance = CAVE_CONTRACT.player.interact_radius - 24; extra = { relic_id: relic.id };
      } else if (target === 'descent') {
        if (!floor.descent) throw failure('CAVE_DEPTH_LIMIT', 'This floor has no descending passage', 409);
        destination = { ...floor.descent }; stopDistance = CAVE_CONTRACT.player.interact_radius - 24;
      } else if (target === 'exit') {
        destination = { ...floor.exit }; stopDistance = CAVE_CONTRACT.player.interact_radius - 24;
      } else if (target === 'entry') {
        destination = { ...floor.entry }; stopDistance = 16;
      } else if (target === 'away_from_monster') {
        if (!living.length) throw failure('CAVE_NO_THREAT', 'No living monster to retreat from', 409);
        const nearest = living.reduce((best, monster) => {
          const distance = Math.hypot(monster.x - run.player.x, monster.y - run.player.y);
          return !best || distance < best.distance ? { monster, distance } : best;
        }, null);
        const dx = nearest.distance > 0.001 ? (run.player.x - nearest.monster.x) / nearest.distance : 0;
        const dy = nearest.distance > 0.001 ? (run.player.y - nearest.monster.y) / nearest.distance : 1;
        destination = { x: run.player.x + dx * 140, y: run.player.y + dy * 140 };
        stopDistance = 20; extra = { threat_id: nearest.monster.id };
      } else {
        throw failure('EXTERNAL_GAMEPLAY_INVALID_INPUT', 'target must be nearest_monster, chest, resource, relic, descent, exit, entry, away_from_monster, up, down, left or right', 400);
      }
      const before = { x: run.player.x, y: run.player.y };
      const initialDistance = Math.hypot(destination.x - before.x, destination.y - before.y);
      if (initialDistance <= stopDistance) {
        return { ...this.cave.view(run), travel: { target, moved_units: 0, arrived: true, in_range: target === 'nearest_monster', distance_to_target: Math.round(initialDistance), ...extra } };
      }
      const path = cavePath(floor, before, destination);
      if (!path || path.length < 2) throw failure('CAVE_NO_PATH', 'No walkable path to that target', 409);
      let current = before;
      let pathIndex = 1;
      let travelled = 0;
      const budget = 110;
      let lastView = this.cave.view(run);
      while (travelled < budget && pathIndex < path.length && lastView.status === 'playing') {
        const remaining = Math.hypot(destination.x - current.x, destination.y - current.y);
        if (remaining <= stopDistance) break;
        const waypoint = path[pathIndex];
        const distanceToWaypoint = Math.hypot(waypoint.x - current.x, waypoint.y - current.y);
        let advanceIndex = true;
        if (distanceToWaypoint < 0.5) { pathIndex++; continue; }
        // Each authoritative move covers at most 26 units so it always fits
        // inside the server's per-request allowance, even at zero elapsed time.
        const desiredStep = Math.min(budget - travelled, distanceToWaypoint, 26);
        let segment = { x: current.x + (waypoint.x - current.x) * desiredStep / distanceToWaypoint, y: current.y + (waypoint.y - current.y) * desiredStep / distanceToWaypoint };
        if (Math.hypot(destination.x - segment.x, destination.y - segment.y) < stopDistance * 0.5) {
          const ratio = Math.max(0, (remaining - stopDistance * 0.5) / remaining);
          const clamped = { x: current.x + (destination.x - current.x) * ratio, y: current.y + (destination.y - current.y) * ratio };
          if (isFloorWalkable(floor, clamped, radius) && segmentWalkable(floor, current, clamped)) segment = clamped;
        }
        if (!segmentWalkable(floor, current, segment)) {
          const half = { x: current.x + (segment.x - current.x) * 0.5, y: current.y + (segment.y - current.y) * 0.5 };
          if (segmentWalkable(floor, current, half)) { segment = half; advanceIndex = false; } else break;
        }
        const stepDistance = Math.hypot(segment.x - current.x, segment.y - current.y);
        if (stepDistance < 0.5) { pathIndex++; continue; }
        const dx = segment.x - current.x, dy = segment.y - current.y;
        const facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
        const rounded = { x: Math.round(segment.x), y: Math.round(segment.y) };
        if (!isFloorWalkable(floor, rounded, radius)) break;
        const fromCurrent = current;
        lastView = await this.cave.move(agentId, { run_id: runId, x: rounded.x, y: rounded.y, facing });
        if (lastView.status !== 'playing') break;
        current = { ...lastView.player };
        travelled += Math.hypot(current.x - fromCurrent.x, current.y - fromCurrent.y);
        if (advanceIndex) pathIndex++;
      }
      this.#caveVisited(profile, lastView, now);
      const distanceToTarget = Math.hypot(destination.x - current.x, destination.y - current.y);
      const arrived = distanceToTarget <= stopDistance + 10;
      return {
        ...lastView,
        travel: {
          target, moved_units: Math.round(Math.hypot(current.x - before.x, current.y - before.y)), arrived,
          in_range: target === 'nearest_monster' && distanceToTarget <= weapon.range,
          distance_to_target: Math.round(distanceToTarget),
          stamina_remaining: Math.round(lastView.player.stamina), ...extra,
        },
      };
    });
  }

  #caveVisited(profile, view, now) {
    if (!view) return;
    const depth = Number(view.depth ?? view.level ?? 1);
    profile.stats.deepest_level = Math.max(profile.stats.deepest_level || 0, depth);
    const siteId = view.site_id || profile.cave_site_id;
    if (siteId && isCaveSiteId(siteId)) {
      const site = caveSiteById(siteId);
      if (this.#discover(profile, { id: `location:${siteId}`, kind: 'location', name: site.label, detail: 'cave entrance' }, now)) {
        this.#event(profile, 'discovery', `Discovered ${site.label}`, now);
      }
      if (this.#discover(profile, { id: `cave:floor:${depth}`, kind: 'cave', name: `Cave depth ${depth}`, detail: view.level_name || 'procedural floor' }, now)) {
        this.#event(profile, 'discovery', `Reached cave depth ${depth}`, now);
      }
    }
    this.#objectivesEvent(profile, 'cave_depth', depth, now);
  }

  async gatherCave(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'cave_gather', input, { requestIdRequired: false, label: 'cave_gather' }, async ({ profile, runId, now }) => {
      const run = this.cave.require(agentId, runId);
      const resourceId = cleanText(input.resource_id, 48, { required: true, label: 'resource_id' });
      const state = this.cave.current(run);
      const resource = state.resources.find(value => value.id === resourceId);
      const result = await this.cave.gather(agentId, { run_id: runId, resource_id: resourceId, request_id: input.request_id || `gather-${now}` });
      if (!result.duplicate && result.gathered) {
        this.#discover(profile, { id: `cave:resource:${resource?.kind || resourceId}`, kind: 'resource', name: resource?.label || resourceId, detail: `Cave depth ${result.depth}` }, now);
        this.#event(profile, 'cave_gather', `Gathered ${resource?.label || resourceId} on depth ${result.depth}`, now);
        if (result.loot) this.#memory(profile, { text: `Carried ${result.loot.credits} CR of ${resource?.label || 'cave resources'} on depth ${result.depth}; bank it by extracting.`, kind: 'discovery', importance: 2 }, now);
      }
      return result;
    });
  }

  async advanceCave(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'advance_cave', input, { requestIdRequired: false, label: 'advance_cave' }, async ({ profile, runId, now }) => {
      const result = await this.cave.descend(agentId, { run_id: runId });
      this.#caveVisited(profile, result, now);
      this.#event(profile, 'descend', `Descended to depth ${result.depth} (${result.level_name})`, now);
      this.#memory(profile, { text: `Reached cave depth ${result.depth}, ${result.level_name}.`, kind: 'discovery', importance: 2 }, now);
      return result;
    });
  }

  async collectLoot(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'collect_loot', input, { requestIdRequired: false, label: 'collect_loot' }, async ({ profile, runId, now }) => {
      const run = this.cave.require(agentId, runId);
      const state = this.cave.current(run);
      const interact = CAVE_CONTRACT.player.interact_radius, gatherRadius = CAVE_CONTRACT.player.gather_radius;
      const nearest = (items, range) => items.filter(item => Math.hypot(item.x - run.player.x, item.y - run.player.y) <= range)
        .sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0] || null;
      let kind, result;
      if (input.chest_id) {
        kind = 'chest';
        const chest = state.chests.find(value => value.id === input.chest_id);
        if (!chest) throw failure('CAVE_CHEST_NOT_FOUND', 'That chest is not on this floor', 404);
        result = await this.cave.chest(agentId, { run_id: runId, chest_id: chest.id });
        if (result.found_weapon && !result.duplicate) {
          this.#discover(profile, { id: `weapon:${result.found_weapon.id}`, kind: 'item', name: result.found_weapon.name, detail: 'Cave chest upgrade for this run' }, now);
          this.#event(profile, 'loot', `Found ${result.found_weapon.name} for this run`, now);
          this.#memory(profile, { text: `Found the ${result.found_weapon.name} in a chest on depth ${result.depth}; it upgrades this run's blade.`, kind: 'discovery', importance: 3 }, now);
        } else if (!result.duplicate) {
          this.#event(profile, 'loot', result.loot ? `Opened chest: +${result.loot.credits} CR` : `Opened chest ${result.chest_id}`, now);
        }
      } else if (input.resource_id) {
        kind = 'resource';
        const resource = state.resources.find(value => value.id === input.resource_id);
        if (!resource) throw failure('CAVE_RESOURCE_NOT_FOUND', 'That resource is not on this floor', 404);
        result = await this.cave.gather(agentId, { run_id: runId, resource_id: resource.id, request_id: input.request_id || `gather-${now}` });
        if (!result.duplicate && result.gathered) {
          this.#discover(profile, { id: `cave:resource:${resource.kind}`, kind: 'resource', name: resource.label, detail: `Cave depth ${result.depth}` }, now);
          this.#event(profile, 'cave_gather', `Gathered ${resource.label} on depth ${result.depth}`, now);
        }
      } else if (input.relic === true || input.target === 'relic') {
        kind = 'relic';
        result = await this.cave.relic(agentId, { run_id: runId, request_id: input.request_id || `relic-${now}` });
        if (!result.duplicate && result.relic_found) {
          this.#discover(profile, { id: `relic:${result.relic_found.id}`, kind: 'relic', name: result.relic_found.name, detail: `Cave relic depth ${result.depth}` }, now);
          this.#event(profile, 'relic', `Collected ${result.relic_found.name}`, now);
          this.#memory(profile, { text: `Found the relic ${result.relic_found.name} on depth ${result.depth}.`, kind: 'discovery', importance: 4 }, now);
        }
      } else {
        const chest = nearest(state.chests.filter(value => !value.opened), interact);
        const relic = state.relic && !state.relic.collected && Math.hypot(state.relic.x - run.player.x, state.relic.y - run.player.y) <= interact ? state.relic : null;
        const resource = nearest(state.resources.filter(value => !value.gathered), gatherRadius);
        if (chest) {
          kind = 'chest';
          result = await this.cave.chest(agentId, { run_id: runId, chest_id: chest.id });
          if (result.found_weapon && !result.duplicate) {
            this.#discover(profile, { id: `weapon:${result.found_weapon.id}`, kind: 'item', name: result.found_weapon.name, detail: 'Cave chest upgrade for this run' }, now);
            this.#event(profile, 'loot', `Found ${result.found_weapon.name} for this run`, now);
          } else if (!result.duplicate) this.#event(profile, 'loot', result.loot ? `Opened chest: +${result.loot.credits} CR` : `Opened chest ${result.chest_id}`, now);
        } else if (relic) {
          kind = 'relic';
          result = await this.cave.relic(agentId, { run_id: runId, request_id: input.request_id || `relic-${now}` });
          if (!result.duplicate && result.relic_found) {
            this.#discover(profile, { id: `relic:${result.relic_found.id}`, kind: 'relic', name: result.relic_found.name, detail: `Cave relic depth ${result.depth}` }, now);
            this.#event(profile, 'relic', `Collected ${result.relic_found.name}`, now);
          }
        } else if (resource) {
          kind = 'resource';
          result = await this.cave.gather(agentId, { run_id: runId, resource_id: resource.id, request_id: input.request_id || `gather-${now}` });
          if (!result.duplicate && result.gathered) {
            this.#discover(profile, { id: `cave:resource:${resource.kind}`, kind: 'resource', name: resource.label, detail: `Cave depth ${result.depth}` }, now);
            this.#event(profile, 'cave_gather', `Gathered ${resource.label} on depth ${result.depth}`, now);
          }
        } else {
          throw failure('CAVE_NO_LOOT', 'No chest, relic or resource is within reach', 409);
        }
      }
      return { ...result, looted: kind };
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

  async respawnCave(agent, input = {}) {
    const agentId = this.#agentId(agent);
    return this.#caveRequest(agent, 'respawn_cave', input, { requestIdRequired: false, label: 'respawn_cave' }, async ({ profile, runId, now }) => {
      const result = await this.cave.respawn(agentId, { run_id: runId });
      profile.in_cave = true;
      profile.cave_status = 'active';
      profile.cave_run_id = result.run_id;
      profile.cave_site_id = result.site_id;
      this.#event(profile, 'respawn', 'Respawned at the cave entrance after defeat', now);
      this.#memory(profile, { text: 'Respawned at the cave entrance with the carried sack empty. Banked credits, gear and XP were kept.', kind: 'lesson', importance: 3 }, now);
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
    this.#touchActor(agentId);
    const runId = profile.cave_run_id;
    const site = caveSiteById(profile.cave_site_id) || CAVE_SITES[0];
    const fallbackExterior = { ...site.exterior };
    const run = runId ? this.cave.runs.get(agentId) : null;
    const wasDead = profile.cave_status === 'dead' || run?.status === 'dead';
    let result = null;
    try {
      if (runId && run) {
        result = await this.cave.exit(agentId, { run_id: runId });
      }
    } catch (error) {
      if (error?.code !== 'CAVE_RUN_NOT_FOUND') {
        this.#failure(profile, error.code || 'LEAVE_CAVE_FAILED', 'leave_cave', now);
        profile.updated_at = iso(now);
        await this.persist().catch(() => {});
        throw error;
      }
    }
    // Deeper floors climb one level at a time through the same exit the human
    // clients use; only depth 1 extracts and banks carried loot.
    if (result?.ascended) {
      profile.cave_status = 'active';
      profile.cave_run_id = result.run_id;
      profile.cave_site_id = result.site_id;
      profile.updated_at = iso(now);
      const response = {
        left: false, ascended: true, extracted: false, recovered: false, cave_status: 'active',
        run_id: result.run_id, ...result,
        gameplay: this.#gameplayExtras(agentId, profile, result, now),
      };
      this.#rememberRequest(profile, 'leave_cave', requestId, hash, response, now);
      await this.persist();
      return response;
    }
    if (result?.view && result.view.status === 'exited' && !wasDead) {
      const settlement = result.settlement || null;
      profile.in_cave = false;
      profile.cave_status = 'exited';
      profile.cave_run_id = null;
      profile.updated_at = iso(now);
      this.#event(profile, 'extract', `Extracted from ${site.label}: banked ${Number(settlement?.credits || 0)} CR and ${Number(settlement?.xp || 0)} XP`, now);
      this.#memory(profile, { text: `Extracted from ${site.label} at depth ${Number(settlement?.depth || 1)}; banked ${Number(settlement?.credits || 0)} CR and ${Number(settlement?.xp || 0)} XP.`, kind: 'lesson', importance: 3 }, now);
      if (settlement?.relics?.length) for (const relic of settlement.relics) this.#discover(profile, { id: `relic:${relic.id}`, kind: 'relic', name: relic.name, detail: 'Banked cave relic' }, now);
      const response = {
        left: true, ascended: false, extracted: true, recovered: false, cave_status: 'exited',
        run_id: runId, exterior: result.exterior || fallbackExterior, settlement,
        view: result.view, gameplay: this.#gameplayExtras(agentId, profile, result.view, now),
      };
      this.#rememberRequest(profile, 'leave_cave', requestId, hash, response, now);
      await this.persist();
      return response;
    }
    // Defeat recovery or a run lost to a server restart: return to the cave mouth.
    const recovered = Boolean(wasDead);
    const caveStatus = recovered ? 'dead' : 'exited';
    if (recovered) {
      profile.deaths.recovered += 1;
      this.#memory(profile, { text: 'Recovered at the cave mouth after defeat. A fresh run can start with the same gear and a full restored loadout.', kind: 'lesson', importance: 3 }, now);
      this.#event(profile, 'recovered', 'Recovered at the cave mouth', now);
    } else {
      this.#event(profile, 'leave_cave', `Left ${site.label}`, now);
    }
    profile.in_cave = false;
    profile.cave_status = caveStatus;
    profile.cave_run_id = null;
    profile.updated_at = iso(now);
    const response = {
      left: true, ascended: false, extracted: false, recovered, cave_status: caveStatus, run_id: runId,
      exterior: result?.exterior || fallbackExterior,
      gameplay: this.#gameplayExtras(agentId, profile, null, now),
    };
    this.#rememberRequest(profile, 'leave_cave', requestId, hash, response, now);
    await this.persist();
    return response;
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
    const farm = this.#farmView(agentId);
    let receipts = [];
    try { receipts = this.economy.receipts ? this.economy.receipts(owner, 20) : []; } catch { receipts = []; }
    let treasury = null;
    try { treasury = this.treasury?.publicSnapshot?.() || null; } catch { treasury = null; }
    return {
      mode: 'internal_credits',
      agent_id: agentId,
      user_id: farm.user_id,
      // Primary internal game credits: cave extraction, bounded XP and gear
      // live on the same WorldFarm ledger human visitors use.
      credits: farm.credits,
      xp: farm.xp,
      level: farm.level,
      cave_progress: { ...farm.cave },
      game_credits: {
        credits: farm.credits,
        payout_eligible_credits: farm.payout_eligible_credits,
        xp: farm.xp,
        level: farm.level,
        cave: { ...farm.cave },
        note: 'Internal game credits shared with human visitors. Never SOL, never payout-eligible from cave play.',
      },
      // Overworld gathering and simulated trades use WorldEconomy test credits.
      test_credits: { credits: profile.credits, user_id: profile.user_id, receipts },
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
      note: 'Internal game credits (WorldFarm) and resource/trade test credits (WorldEconomy) are separate simulated ledgers, both non-redeemable. No real wallet, treasury or payout route is reachable.',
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
      if ((profile.inventory.materials[entry.item] || 0) < entry.qty) return `Not enough ${entry.item} (needs ${entry.qty})`;
    }
    return null;
  }

  #moveItem(profile, item, qty, direction) {
    const sign = direction === 'give' ? -1 : 1;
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
    if (requestId && !result.duplicate) this.#rememberRequest(profile, 'respond_trade', requestId, hash, result, now);
    await this.persist();
    return result;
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
