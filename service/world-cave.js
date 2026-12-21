/**
 * Server-authoritative cave expeditions (gameplay contract v2).
 *
 * The server owns positions, health, stamina, monster AI, resource nodes,
 * hazards, relics, carried loot and death/extraction settlement. Clients send
 * intents and paint the returned view; they can never forge health, loot or a
 * kill. Active run state stays in memory (bounded by a reset window and a run
 * cap), while banked loot and cave progress are committed durably through
 * WorldFarm with idempotent run-keyed receipts.
 */
import { randomUUID } from 'node:crypto';
import {
  CAVE_CONTRACT, CAVE_LOOT_ITEMS, CAVE_SITES, GAMEPLAY_CONTRACT_VERSION,
  caveSiteById, isCaveSiteId,
} from '../src/gameplay-contracts.js';
import {
  CAVE_INTERACT_RADIUS, CAVE_MAX_HP, CAVE_PLAYER_RADIUS, CAVE_PLAYER_SPEED, CAVE_RESET_MS,
  CAVE_START_WEAPON, CAVE_WEAPONS,
} from './cave-layout.js';
import { caveFloorCache, generateCaveFloor, isFloorWalkable, publicFloorLayout } from './cave-generator.js';

const RUN_ID = /^cave-[a-f0-9-]{36}$/;
const REQUEST_ID = /^[a-zA-Z0-9_-]{8,96}$/;
const REAL_ID = /^[a-zA-Z0-9_-]{1,96}$/;
const PLAYER_CAP = CAVE_CONTRACT.player;
const RUN_CAP = CAVE_CONTRACT.run;
const MAX_RUNS = CAVE_CONTRACT.max_active_runs;
const point = value => value && typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y);
const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const cloneItems = items => Object.fromEntries(CAVE_LOOT_ITEMS.map(kind => [kind, Math.max(0, Math.floor(Number(items?.[kind]) || 0))]));
const emptyCarried = () => ({ credits: 0, xp: 0, items: cloneItems(null), relics: [] });
const cloneCarried = carried => ({
  credits: carried.credits, xp: carried.xp, items: cloneItems(carried.items), relics: [...carried.relics],
});

export class CaveService {
  constructor({
    now = () => Date.now(), resetMs = CAVE_RESET_MS, maxRuns = MAX_RUNS,
    cache = caveFloorCache, onDefeat = null, onExtract = null, onReward = null, onPotion = null,
  } = {}) {
    if (!Number.isInteger(resetMs) || resetMs < 60_000) throw new Error('Invalid cave reset interval');
    this.now = now; this.resetMs = resetMs; this.maxRuns = maxRuns; this.cache = cache;
    this.onDefeat = onDefeat; this.onExtract = onExtract; this.onReward = onReward; this.onPotion = onPotion;
    this.runs = new Map();
  }

  prune() {
    const now = this.now();
    for (const [visitorId, run] of this.runs) {
      if (now - run.lastActiveAt > this.resetMs) this.runs.delete(visitorId);
    }
    while (this.runs.size > this.maxRuns) {
      const oldest = [...this.runs.entries()].sort((a, b) => a[1].lastActiveAt - b[1].lastActiveAt)[0];
      if (!oldest) break;
      this.runs.delete(oldest[0]);
    }
  }

  checkVisitor(visitorId) {
    if (typeof visitorId !== 'string' || !REAL_ID.test(visitorId)) throw fail('INVALID_VISITOR', 'Invalid cave visitor', 400);
  }

  require(visitorId, runId, { allowDead = false } = {}) {
    this.checkVisitor(visitorId);
    const run = this.runs.get(visitorId);
    if (!run || run.id !== runId) throw fail('CAVE_RUN_NOT_FOUND', 'That cave run is no longer available', 404);
    if (run.status !== 'playing' && !(allowDead && run.status === 'dead')) throw fail('CAVE_RUN_ENDED', 'The cave run has ended', 409);
    return run;
  }

  createFloorState(floor) {
    return {
      floor,
      monsters: floor.monsters.map(monster => ({
        id: monster.id, kind: monster.kind, boss: Boolean(monster.boss),
        x: monster.x, y: monster.y, home: { x: monster.x, y: monster.y },
        hp: monster.hp, maxHp: monster.hp, damage: monster.damage, speed: monster.speed,
        aggro: monster.aggro, range: monster.range, cooldownMs: monster.cooldownMs,
        reward: monster.reward, xp: monster.xp, alive: true, state: 'idle', lastAttack: 0, hitUntil: 0,
      })),
      resources: floor.resources.map(resource => ({ ...resource, gathered: false })),
      chests: floor.chests.map(chest => ({ ...chest, opened: false })),
      relic: floor.relic ? { ...floor.relic, collected: false } : null,
      kills: 0, killed: new Set(), hazardLastHit: new Map(),
    };
  }

  floorStateFor(run, depth) {
    let state = run.visited.get(depth);
    if (!state) {
      const floor = generateCaveFloor(run.siteId, depth, this.cache);
      state = this.createFloorState(floor);
      run.visited.set(depth, state);
    }
    return state;
  }

  current(run) {
    return run.visited.get(run.depth);
  }

  weapon(run) {
    if (run.equippedWeapon) return { ...run.equippedWeapon };
    return CAVE_WEAPONS[run.weaponId] ?? CAVE_WEAPONS[CAVE_START_WEAPON];
  }

  playerAtEntry(run, floor) {
    const maxHp = CAVE_MAX_HP + Math.round(run.loadout?.armor?.bonus_hp || 0);
    run.player = {
      x: floor.entry.x, y: floor.entry.y, facing: 'down',
      hp: maxHp, max_hp: maxHp, stamina: PLAYER_CAP.max_stamina, max_stamina: PLAYER_CAP.max_stamina,
      lastStaminaUseAt: 0,
    };
  }

  view(run) {
    const state = this.current(run), config = state.floor, weapon = this.weapon(run), now = this.now();
    const cleared = state.kills >= config.required;
    const view = {
      contract_version: GAMEPLAY_CONTRACT_VERSION,
      run_id: run.id, site_id: run.siteId, site_name: caveSiteById(run.siteId)?.label ?? run.siteId,
      seed: run.seed, depth: run.depth, level: run.depth, level_name: config.name,
      // Clients paint this layout directly; there is no second hand-maintained map.
      level_layout: publicFloorLayout(config),
      status: run.status,
      player: {
        x: run.player.x, y: run.player.y, facing: run.player.facing,
        hp: run.player.hp, max_hp: run.player.max_hp,
        stamina: Math.round(run.player.stamina), max_stamina: run.player.max_stamina,
        hit: Boolean(run.lastHitAt && now - run.lastHitAt < 220),
      },
      monsters: state.monsters.map(monster => ({
        id: monster.id, kind: monster.kind, boss: Boolean(monster.boss),
        x: Math.round(monster.x), y: Math.round(monster.y), hp: monster.hp, max_hp: monster.maxHp,
        alive: monster.alive, state: monster.state, hit: monster.hitUntil > now, hit_until: monster.hitUntil,
      })),
      resources: state.resources.map(resource => ({
        id: resource.id, kind: resource.kind, variant: resource.variant, label: resource.label,
        x: resource.x, y: resource.y, credits: resource.credits, xp: resource.xp, item: resource.item,
        gathered: resource.gathered,
      })),
      hazards: config.hazards.map(hazard => ({ ...hazard })),
      relic: state.relic ? {
        id: state.relic.id, relic_id: state.relic.relic_id, name: state.relic.name,
        x: state.relic.x, y: state.relic.y, credits: state.relic.credits, xp: state.relic.xp,
        collected: state.relic.collected,
      } : null,
      chests: state.chests.map(chest => ({ id: chest.id, x: chest.x, y: chest.y, opened: chest.opened })),
      kills: state.kills, required: config.required, cleared,
      can_descend: cleared && run.depth < CAVE_CONTRACT.max_depth,
      max_depth: CAVE_CONTRACT.max_depth,
      weapon: { id: weapon.id, name: weapon.name, damage: weapon.damage, range: weapon.range },
      armor: run.loadout?.armor ? { id: run.loadout.armor.id, name: run.loadout.armor.name, mitigation: run.loadout.armor.mitigation } : null,
      potion: { available: run.loadout?.potion?.available || 0, heal: run.loadout?.potion?.heal || 0 },
      carried: cloneCarried(run.carried),
      stats: {
        kills: run.stats.kills, gathered: run.stats.gathered,
        depth_reached: run.stats.depth_reached, relics: run.carried.relics.length, deaths: run.deaths,
      },
      guarding: Boolean(run.guardUntil && now < run.guardUntil),
      guard_ms_remaining: Math.max(0, (run.guardUntil || 0) - now),
      reset_at: new Date(run.lastActiveAt + this.resetMs).toISOString(),
    };
    if (run.settlement) view.settlement = run.settlement;
    if (run.status === 'dead') view.respawn = { available: true, deaths: run.deaths };
    if (run.banked) view.banked = run.banked;
    return view;
  }

  async settleDeath(run, cause = 'monster') {
    if (run.status === 'dead' && run.defeatSettled) return;
    const now = this.now();
    const firstDeath = run.status !== 'dead';
    run.status = 'dead';
    run.lastActiveAt = now;
    if (firstDeath) run.deaths += 1;
    if (run.defeatSettled) return;
    run.defeatSettled = true;
    const carried = cloneCarried(run.carried);
    const payload = {
      visitorId: run.visitorId, runId: run.id, requestId: `${run.id}:death:${run.deaths}`,
      siteId: run.siteId, depth: run.stats.depth_reached, carried, credential: run.credential, cause,
    };
    let settled = null;
    try {
      settled = await this.onDefeat?.(payload) ?? null;
    } catch (error) {
      // A failed durable settlement must not leave a dead player frozen in a
      // playing state; record the failure so the next death/settlement retries.
      run.defeatSettled = false;
      run.settlement = { kind: 'death', pending: true, error: error?.code || 'SETTLEMENT_FAILED' };
      throw error;
    }
    run.carried = emptyCarried();
    run.deathSummary = {
      carried_lost: carried,
      lost_credits: settled?.lost_credits ?? 0,
      credits_after: settled?.credits ?? null,
    };
    run.settlement = { kind: 'death', ...run.deathSummary, ...(settled || {}) };
  }

  /** Advances passive monster/hazard AI and stamina without a background timer. */
  async advance(run) {
    if (run.status !== 'playing') return;
    const now = this.now();
    const dt = Math.min(0.4, Math.max(0, (now - run.lastTick) / 1000));
    run.lastTick = now; run.lastActiveAt = now;
    const state = this.current(run), floor = state.floor, player = run.player;
    const armorMitigation = Math.max(0, run.loadout?.armor?.mitigation || 0);
    const guarding = run.guardUntil && now < run.guardUntil;
    // Guard stance adds a bounded window of extra mitigation on top of armor.
    const mitigation = Math.min(guarding ? PLAYER_CAP.guard_max_mitigation : 0.6, armorMitigation + (guarding ? PLAYER_CAP.guard_mitigation : 0));
    // Stamina recovers after a short pause from sprinting, attacking or gathering.
    if (now - player.lastStaminaUseAt >= PLAYER_CAP.stamina_regen_delay_ms) {
      player.stamina = Math.min(player.max_stamina, player.stamina + PLAYER_CAP.stamina_regen_per_second * dt);
    }
    // Environmental hazards tick once per second while the visitor stands inside.
    for (const hazard of floor.hazards) {
      if (Math.hypot(player.x - hazard.x, player.y - hazard.y) > hazard.radius) continue;
      const last = state.hazardLastHit.get(hazard.id) ?? 0;
      if (now - last < hazard.cooldown_ms) continue;
      state.hazardLastHit.set(hazard.id, now);
      const damage = Math.max(1, Math.round(hazard.damage * (1 - mitigation)));
      player.hp = Math.max(0, player.hp - damage);
      run.lastHitAt = now; run.lastHitBy = hazard.id;
      if (player.hp <= 0) { await this.settleDeath(run, hazard.kind); return; }
    }
    for (const monster of state.monsters) {
      if (!monster.alive) continue;
      const dx = player.x - monster.x, dy = player.y - monster.y;
      const distance = Math.hypot(dx, dy);
      if (distance > monster.aggro * 2.2) {
        monster.x = monster.home.x; monster.y = monster.home.y; monster.state = 'idle';
        continue;
      }
      if (distance > monster.aggro) { monster.state = 'idle'; continue; }
      monster.state = distance <= monster.range ? 'attack' : 'chase';
      if (distance <= monster.range) {
        if (now - monster.lastAttack >= monster.cooldownMs) {
          monster.lastAttack = now;
          const damage = Math.max(1, Math.round(monster.damage * (1 - mitigation)));
          player.hp = Math.max(0, player.hp - damage);
          run.lastHitAt = now; run.lastHitBy = monster.id;
          if (player.hp <= 0) { await this.settleDeath(run, monster.kind); return; }
        }
        continue;
      }
      const step = Math.min(monster.speed * dt, distance - monster.range * 0.8);
      const nx = monster.x + (dx / distance) * step, ny = monster.y + (dy / distance) * step;
      if (isFloorWalkable(floor, { x: nx, y: monster.y })) monster.x = nx;
      if (isFloorWalkable(floor, { x: monster.x, y: ny })) monster.y = ny;
    }
  }

  /** Only bounded, known numbers from a server-issued loadout are accepted. */
  sanitizeLoadout(value) {
    if (!value || typeof value !== 'object') return null;
    const limit = (number, min, max) => Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
    const weapon = value.weapon && typeof value.weapon === 'object' ? {
      id: String(value.weapon.id || 'rusted').slice(0, 48),
      name: String(value.weapon.name || 'Blade').slice(0, 48),
      damage: Math.round(limit(Number(value.weapon.damage), 1, 40)),
      range: Math.round(limit(Number(value.weapon.range), 40, 110)),
    } : null;
    const armor = value.armor && typeof value.armor === 'object' ? {
      id: String(value.armor.id || 'armor').slice(0, 48),
      name: String(value.armor.name || 'Armor').slice(0, 48),
      mitigation: limit(Number(value.armor.mitigation), 0, 0.6),
      bonus_hp: Math.round(limit(Number(value.armor.bonus_hp), 0, 20)),
    } : null;
    const potion = {
      available: Math.round(limit(Number(value.potion?.available), 0, 9)),
      heal: Math.round(limit(Number(value.potion?.heal), 0, 80)),
    };
    return { weapon, armor, potion };
  }

  resetRunAtEntrance(run) {
    run.depth = 1;
    run.visited = new Map();
    this.floorStateFor(run, 1);
    this.playerAtEntry(run, run.visited.get(1).floor);
    run.carried = emptyCarried();
    run.stats = { kills: 0, gathered: 0, depth_reached: 1 };
    run.killed = new Set();
    run.guardUntil = 0; run.retreats.clear();
    run.attacks.clear(); run.gathers.clear(); run.potions.clear();
    if (run.relics) run.relics.clear();
    run.lastTick = this.now();
  }

  async start(visitorId, input = {}) {
    this.prune(); this.checkVisitor(visitorId);
    if (!point(input.exterior)) throw fail('INVALID_EXTERIOR', 'A saved exterior position is required', 400);
    if (!input.credential || typeof input.credential.economyOwner !== 'string'
      || !input.credential.farmIdentity || typeof input.credential.farmIdentity.key !== 'string') {
      throw fail('INVALID_CREDENTIAL', 'Cave runs require a server-issued credit identity', 400);
    }
    const requestedSite = input.site_id ?? input.siteId ?? 'cave-north';
    if (!isCaveSiteId(requestedSite)) throw fail('CAVE_UNKNOWN_SITE', 'That cave entrance is not known', 404);
    const loadout = this.sanitizeLoadout(input.loadout);
    const now = this.now();
    let existing = this.runs.get(visitorId);
    if (existing && existing.status === 'playing') throw fail('CAVE_ALREADY_ACTIVE', 'Leave the current cave run first', 409);
    // A caller that explicitly asks for a fresh run skips resuming a previous
    // exited/dead run (used by external agents starting a new expedition).
    if (input.fresh === true && existing && (existing.status === 'exited' || existing.status === 'dead')) {
      this.runs.delete(visitorId);
      existing = undefined;
    }
    // A dead visitor returning to the entrance respawns in the same run.
    if (existing && existing.status === 'dead') {
      existing.siteId = existing.siteId || requestedSite;
      existing.exterior = { x: input.exterior.x, y: input.exterior.y };
      existing.status = 'playing';
      if (loadout) existing.loadout = loadout;
      existing.equippedWeapon = loadout?.weapon ? { ...loadout.weapon } : existing.equippedWeapon;
      existing.defeatSettled = false; existing.extractSettled = false;
      existing.settlement = null; existing.banked = null; existing.deathSummary = null;
      this.resetRunAtEntrance(existing);
      existing.lastActiveAt = now;
      return { run: this.view(existing), resumed: false, respawned: true };
    }
    if (existing && existing.status === 'exited' && now - existing.lastActiveAt <= this.resetMs) {
      existing.status = 'playing'; existing.exterior = { x: input.exterior.x, y: input.exterior.y };
      existing.lastActiveAt = existing.lastTick = now;
      if (loadout) {
        existing.loadout = loadout;
        existing.equippedWeapon = loadout.weapon ? { ...loadout.weapon } : null;
      }
      if (existing.player.hp <= 0) existing.player.hp = existing.player.max_hp;
      existing.player.stamina = existing.player.max_stamina;
      await this.advance(existing);
      return { run: this.view(existing), resumed: true, respawned: false };
    }
    const siteId = requestedSite, seed = generateCaveFloor(siteId, 1, this.cache).seed;
    const baseWeapon = loadout?.weapon ? { ...loadout.weapon } : null;
    const maxHp = CAVE_MAX_HP + Math.round(loadout?.armor?.bonus_hp || 0);
    const run = {
      id: `cave-${randomUUID()}`, visitorId, status: 'playing',
      siteId, seed, depth: 1,
      exterior: { x: input.exterior.x, y: input.exterior.y },
      credential: {
        farmIdentity: { ...input.credential.farmIdentity },
        economyOwner: input.credential.economyOwner,
      },
      player: {
        x: 0, y: 0, facing: 'down', hp: maxHp, max_hp: maxHp,
        stamina: PLAYER_CAP.max_stamina, max_stamina: PLAYER_CAP.max_stamina, lastStaminaUseAt: 0,
      },
      visited: new Map(),
      loadout, equippedWeapon: baseWeapon, weaponId: CAVE_START_WEAPON,
      carried: emptyCarried(),
      stats: { kills: 0, gathered: 0, depth_reached: 1 },
      deaths: 0, extracts: 0, guardUntil: 0, retreats: new Map(),
      startedAt: now, lastActiveAt: now, lastTick: now, lastHitAt: 0, lastHitBy: null,
      defeatSettled: false, extractSettled: false, settlement: null, banked: null, deathSummary: null,
      attacks: new Map(), gathers: new Map(), potions: new Map(),
    };
    const first = this.floorStateFor(run, 1);
    this.playerAtEntry(run, first.floor);
    this.runs.set(visitorId, run);
    this.prune();
    return { run: this.view(run), resumed: false, respawned: false };
  }

  async snapshot(visitorId) {
    this.prune(); this.checkVisitor(visitorId);
    const run = this.runs.get(visitorId);
    if (!run) return { run: null };
    if (run.status === 'playing') await this.advance(run);
    else if (run.status === 'dead' && !run.defeatSettled) await this.settleDeath(run, 'retry');
    return { run: this.view(run) };
  }

  async move(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (!point(input) || !Number.isFinite(input.x) || !Number.isFinite(input.y)) throw fail('INVALID_MOVE', 'A cave move needs finite coordinates', 400);
    const state = this.current(run), floor = state.floor, now = this.now();
    const elapsed = Math.max(0, now - run.lastTick) / 1000;
    const wantsSprint = input.sprint === true && run.player.stamina > 0.5;
    const speed = wantsSprint ? PLAYER_CAP.sprint_speed : PLAYER_CAP.speed;
    const step = Math.hypot(input.x - run.player.x, input.y - run.player.y);
    if (step > speed * elapsed + 28) throw fail('CAVE_MOVE_TOO_FAR', 'That cave move is not possible', 409);
    if (!isFloorWalkable(floor, input, CAVE_PLAYER_RADIUS)) throw fail('CAVE_WALL', 'Cave walls block that move', 409);
    run.player.x = input.x; run.player.y = input.y;
    if (['up', 'down', 'left', 'right'].includes(input.facing)) run.player.facing = input.facing;
    if (wantsSprint && step > 0) {
      run.player.stamina = Math.max(0, run.player.stamina - PLAYER_CAP.sprint_drain_per_second * Math.min(elapsed, 0.5));
      run.player.lastStaminaUseAt = now;
    }
    await this.advance(run);
    return { ...this.view(run), sprinting: wantsSprint && step > 0 };
  }

  async attack(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Attack request ID must be 8-96 safe characters', 400);
    const cached = run.attacks.get(input.request_id);
    if (cached) return { ...cached, duplicate: true };
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), hit: false, player_defeated: true };
    const state = this.current(run);
    const weapon = this.weapon(run);
    const target = state.monsters
      .filter(monster => monster.alive && Math.hypot(monster.x - run.player.x, monster.y - run.player.y) <= weapon.range)
      .sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
    if (!target) throw fail('CAVE_NO_TARGET', 'No monster is within reach', 409);
    const now = this.now();
    const cost = PLAYER_CAP.attack_stamina;
    const exhausted = run.player.stamina < cost;
    if (!exhausted) {
      run.player.stamina = Math.max(0, run.player.stamina - cost);
      run.player.lastStaminaUseAt = now;
    }
    const damage = Math.max(1, Math.round(weapon.damage * (exhausted ? 0.6 : 1)));
    target.hp = Math.max(0, target.hp - damage);
    target.hitUntil = now + 180;
    let reward = null;
    if (target.hp === 0) {
      target.alive = false; target.state = 'dead';
      if (!state.killed.has(target.id)) {
        state.killed.add(target.id);
        state.kills = state.killed.size;
        run.stats.kills += 1;
      }
      const creditsBefore = run.carried.credits, xpBefore = run.carried.xp;
      run.carried.credits = Math.min(RUN_CAP.carry_cap_credits, run.carried.credits + target.reward);
      run.carried.xp = Math.min(RUN_CAP.carry_cap_xp, run.carried.xp + target.xp);
      reward = {
        monster_id: target.id, kind: target.kind, credits: run.carried.credits - creditsBefore,
        xp: run.carried.xp - xpBefore, reward_key: `${run.id}:${run.depth}:${target.id}`,
      };
      try {
        await this.onReward?.({ visitorId, runId: run.id, siteId: run.siteId, depth: run.depth, credential: run.credential, ...reward });
      } catch { /* telemetry only; loot is settled durably at extraction */ }
    }
    const result = { ...this.view(run), hit: true, target_id: target.id, defeated: target.hp === 0, reward, exhausted };
    run.attacks.set(input.request_id, result);
    if (run.attacks.size > 64) run.attacks.delete(run.attacks.keys().next().value);
    return result;
  }

  async gather(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Gather request ID must be 8-96 safe characters', 400);
    const cached = run.gathers.get(input.request_id);
    if (cached) return { ...cached, duplicate: true };
    if (typeof input.resource_id !== 'string' || !REAL_ID.test(input.resource_id)) throw fail('CAVE_INVALID_RESOURCE', 'A resource ID is required', 400);
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), gathered: false, player_defeated: true };
    const state = this.current(run);
    const resource = state.resources.find(value => value.id === input.resource_id);
    if (!resource) throw fail('CAVE_RESOURCE_NOT_FOUND', 'That resource is not on this floor', 404);
    if (resource.gathered) return { ...this.view(run), gathered: true, resource_id: resource.id, duplicate: true };
    if (Math.hypot(run.player.x - resource.x, run.player.y - resource.y) > PLAYER_CAP.gather_radius) throw fail('CAVE_NOT_AT_RESOURCE', 'Move closer to gather this resource', 409);
    const now = this.now();
    resource.gathered = true;
    run.player.stamina = Math.max(0, run.player.stamina - PLAYER_CAP.gather_stamina);
    run.player.lastStaminaUseAt = now;
    const creditsBefore = run.carried.credits, xpBefore = run.carried.xp;
    run.carried.credits = Math.min(RUN_CAP.carry_cap_credits, run.carried.credits + resource.credits);
    run.carried.xp = Math.min(RUN_CAP.carry_cap_xp, run.carried.xp + resource.xp);
    run.carried.items[resource.item] = (run.carried.items[resource.item] || 0) + 1;
    run.stats.gathered += 1;
    const loot = {
      credits: run.carried.credits - creditsBefore, xp: run.carried.xp - xpBefore,
      item: resource.item, variant: resource.variant ?? null,
    };
    const result = { ...this.view(run), gathered: true, resource_id: resource.id, loot };
    run.gathers.set(input.request_id, result);
    if (run.gathers.size > 64) run.gathers.delete(run.gathers.keys().next().value);
    return result;
  }

  async relic(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Relic request ID must be 8-96 safe characters', 400);
    const cached = run.relics?.get(input.request_id);
    if (cached) return { ...cached, duplicate: true };
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), collected: false, player_defeated: true };
    const state = this.current(run), relic = state.relic;
    if (!relic) throw fail('CAVE_RELIC_NOT_FOUND', 'There is no relic on this floor', 404);
    if (relic.collected) return { ...this.view(run), collected: true, duplicate: true };
    if (Math.hypot(run.player.x - relic.x, run.player.y - relic.y) > CAVE_INTERACT_RADIUS) throw fail('CAVE_NOT_AT_RELIC', 'Move closer to the relic', 409);
    relic.collected = true;
    const creditsBefore = run.carried.credits, xpBefore = run.carried.xp;
    run.carried.credits = Math.min(RUN_CAP.carry_cap_credits, run.carried.credits + relic.credits);
    run.carried.xp = Math.min(RUN_CAP.carry_cap_xp, run.carried.xp + relic.xp);
    run.carried.items.relic += 1;
    if (!run.carried.relics.includes(relic.relic_id)) run.carried.relics.push(relic.relic_id);
    const found = {
      id: relic.relic_id, name: relic.name,
      credits: run.carried.credits - creditsBefore, xp: run.carried.xp - xpBefore,
    };
    const result = { ...this.view(run), collected: true, relic_found: found };
    run.relics ||= new Map();
    run.relics.set(input.request_id, result);
    if (run.relics.size > 32) run.relics.delete(run.relics.keys().next().value);
    return result;
  }

  /** Raise a short guard stance; monster and hazard damage is mitigated while active. */
  async defend(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (input.request_id !== undefined && (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id))) {
      throw fail('INVALID_REQUEST_ID', 'Defend request ID must be 8-96 safe characters', 400);
    }
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), guarding: false, player_defeated: true };
    const now = this.now();
    run.player.stamina = Math.max(0, run.player.stamina - PLAYER_CAP.defend_stamina);
    run.player.lastStaminaUseAt = now;
    run.guardUntil = now + PLAYER_CAP.guard_ms;
    run.lastActiveAt = now;
    return {
      ...this.view(run), guarding: true,
      guard_until: new Date(run.guardUntil).toISOString(), guard_ms: PLAYER_CAP.guard_ms,
    };
  }

  /** Bounded wall-safe step away from the nearest living hostile. */
  async retreat(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (input.request_id !== undefined && (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id))) {
      throw fail('INVALID_REQUEST_ID', 'Retreat request ID must be 8-96 safe characters', 400);
    }
    const cacheKey = input.request_id || null;
    if (cacheKey && run.retreats.has(cacheKey)) return { ...run.retreats.get(cacheKey), duplicate: true };
    const elapsed = Math.max(0, this.now() - run.lastTick) / 1000;
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), retreated: false, player_defeated: true };
    const state = this.current(run), floor = state.floor;
    // One retreat step obeys the same movement allowance as a walk request.
    const allowances = Math.min(160, PLAYER_CAP.speed * elapsed + 28);
    const living = state.monsters.filter(monster => monster.alive);
    if (!living.length) throw fail('CAVE_NO_THREAT', 'No living monster to retreat from', 409);
    const nearest = living.reduce((best, monster) => {
      const distance = Math.hypot(monster.x - run.player.x, monster.y - run.player.y);
      return !best || distance < best.distance ? { monster, distance } : best;
    }, null);
    const awayX = nearest.distance > 0.001 ? (run.player.x - nearest.monster.x) / nearest.distance : 0;
    const awayY = nearest.distance > 0.001 ? (run.player.y - nearest.monster.y) / nearest.distance : 1;
    const angles = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.0, -2.0, Math.PI];
    let best = null;
    for (const angle of angles) {
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const dx = awayX * cos - awayY * sin, dy = awayX * sin + awayY * cos;
      for (let step = allowances; step >= 8; step -= 8) {
        const target = { x: run.player.x + dx * step, y: run.player.y + dy * step };
        if (!isFloorWalkable(floor, target, CAVE_PLAYER_RADIUS)) continue;
        const midpoint = { x: run.player.x + dx * step / 2, y: run.player.y + dy * step / 2 };
        if (!isFloorWalkable(floor, midpoint, CAVE_PLAYER_RADIUS)) continue;
        const clearance = living.reduce((min, monster) => Math.min(min, Math.hypot(monster.x - target.x, monster.y - target.y)), Infinity);
        if (!best || clearance > best.clearance) best = { target, dx, dy, step, clearance };
        break;
      }
    }
    if (!best) throw fail('CAVE_WALL', 'Cave walls leave no room to retreat', 409);
    const before = { x: run.player.x, y: run.player.y };
    run.player.x = best.target.x; run.player.y = best.target.y;
    run.player.facing = Math.abs(best.dx) > Math.abs(best.dy) ? (best.dx < 0 ? 'left' : 'right') : (best.dy < 0 ? 'up' : 'down');
    run.lastTick = this.now(); run.lastActiveAt = this.now();
    const result = {
      ...this.view(run), retreated: true, threat_id: nearest.monster.id,
      retreated_distance: Math.round(Math.hypot(run.player.x - before.x, run.player.y - before.y)),
      from: before, to: { x: run.player.x, y: run.player.y },
    };
    if (cacheKey) {
      run.retreats.set(cacheKey, result);
      if (run.retreats.size > 32) run.retreats.delete(run.retreats.keys().next().value);
    }
    return result;
  }

  async descend(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    const state = this.current(run), floor = state.floor;
    if (run.depth >= CAVE_CONTRACT.max_depth) throw fail('CAVE_DEPTH_LIMIT', `Caves go as deep as depth ${CAVE_CONTRACT.max_depth}`, 409);
    if (state.kills < floor.required) throw fail('CAVE_FLOOR_SEALED', `Defeat ${floor.required - state.kills} more monster${floor.required - state.kills === 1 ? '' : 's'} to open the passage`, 409);
    if (Math.hypot(run.player.x - floor.descent.x, run.player.y - floor.descent.y) > CAVE_INTERACT_RADIUS) throw fail('CAVE_NOT_AT_DESCENT', 'Find the descending passage first', 409);
    const nextDepth = run.depth + 1;
    const nextState = this.floorStateFor(run, nextDepth);
    const now = this.now();
    run.depth = nextDepth;
    run.player.x = nextState.floor.entry.x; run.player.y = nextState.floor.entry.y;
    run.player.facing = 'down';
    run.stats.depth_reached = Math.max(run.stats.depth_reached, nextDepth);
    run.attacks.clear(); run.gathers.clear(); run.potions.clear();
    if (run.relics) run.relics.clear();
    run.lastTick = now; run.lastActiveAt = now;
    return this.view(run);
  }

  async chest(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (typeof input.chest_id !== 'string' || !REAL_ID.test(input.chest_id)) throw fail('CAVE_INVALID_CHEST', 'A chest ID is required', 400);
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), opened: false, player_defeated: true };
    const state = this.current(run);
    const chest = state.chests.find(value => value.id === input.chest_id);
    if (!chest) throw fail('CAVE_CHEST_NOT_FOUND', 'That chest is not on this floor', 404);
    if (Math.hypot(run.player.x - chest.x, run.player.y - chest.y) > CAVE_INTERACT_RADIUS) throw fail('CAVE_NOT_AT_CHEST', 'Move closer to the chest', 409);
    if (chest.opened) return { ...this.view(run), opened: true, chest_id: chest.id, duplicate: true };
    chest.opened = true;
    let foundWeapon = null;
    if (chest.weapon) {
      const found = CAVE_WEAPONS[chest.weapon];
      const current = this.weapon(run);
      if (found && found.damage > current.damage) {
        if (run.equippedWeapon) run.equippedWeapon = { id: found.id, name: found.name, damage: found.damage, range: found.range };
        else run.weaponId = found.id;
        foundWeapon = { ...found };
      }
    }
    const creditsBefore = run.carried.credits, xpBefore = run.carried.xp;
    run.carried.credits = Math.min(RUN_CAP.carry_cap_credits, run.carried.credits + (chest.credits || 0));
    run.carried.xp = Math.min(RUN_CAP.carry_cap_xp, run.carried.xp + (chest.xp || 0));
    const loot = chest.credits || chest.xp
      ? { credits: run.carried.credits - creditsBefore, xp: run.carried.xp - xpBefore }
      : null;
    return { ...this.view(run), opened: true, chest_id: chest.id, found_weapon: foundWeapon, loot };
  }

  /** Consumables settle through the farm ledger before the cave heals the player. */
  async potion(visitorId, input = {}) {
    this.prune();
    const run = this.require(visitorId, input.run_id);
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)) throw fail('INVALID_REQUEST_ID', 'Potion request ID must be 8-96 safe characters', 400);
    const cached = run.potions.get(input.request_id);
    if (cached) return { ...cached, duplicate: true };
    await this.advance(run);
    if (run.status !== 'playing') return { ...this.view(run), healed: 0, player_defeated: true };
    if (!run.loadout?.potion?.available) throw fail('CAVE_NO_POTION', 'You have no health potions', 409);
    if (!this.onPotion) throw fail('CAVE_NO_POTION', 'Potions are unavailable on this server', 503);
    const settled = await this.onPotion({ visitorId, runId: run.id, credential: run.credential, requestId: input.request_id });
    const heal = Math.max(0, Math.round(settled?.heal || run.loadout.potion.heal));
    run.loadout.potion.available -= 1;
    const before = run.player.hp;
    run.player.hp = Math.min(run.player.max_hp || CAVE_MAX_HP, before + heal);
    const result = { ...this.view(run), healed: run.player.hp - before, potion_heal: heal };
    run.potions.set(input.request_id, result);
    if (run.potions.size > 32) run.potions.delete(run.potions.keys().next().value);
    return result;
  }

  async respawn(visitorId, input = {}) {
    this.prune();
    this.checkVisitor(visitorId);
    const run = this.runs.get(visitorId);
    if (!run || run.id !== input.run_id) throw fail('CAVE_RUN_NOT_FOUND', 'That cave run is no longer available', 404);
    if (run.status !== 'dead') throw fail('CAVE_NOT_DEAD', 'Only a defeated visitor can respawn', 409);
    if (!run.defeatSettled) throw fail('CAVE_SETTLEMENT_PENDING', 'The previous defeat is still settling', 409);
    const now = this.now();
    run.status = 'playing';
    run.defeatSettled = false; run.extractSettled = false; run.settlement = null; run.banked = null; run.deathSummary = null;
    this.resetRunAtEntrance(run);
    run.lastActiveAt = now;
    return { ...this.view(run), respawned: true };
  }

  /**
   * Leaving the floor upward. On depth 1 this is extraction: carried loot is
   * banked once through WorldFarm. On deeper floors it ascends one level while
   * keeping the run alive. A defeated run may leave without further penalty.
   */
  async exit(visitorId, input = {}) {
    this.prune();
    this.checkVisitor(visitorId);
    const run = this.runs.get(visitorId);
    if (!run || run.id !== input.run_id) throw fail('CAVE_RUN_NOT_FOUND', 'That cave run is no longer available', 404);
    const now = this.now();
    if (run.status === 'dead') {
      run.status = 'exited'; run.lastActiveAt = now;
      return { view: this.view(run), exterior: { ...run.exterior } };
    }
    if (run.status !== 'playing') throw fail('CAVE_RUN_ENDED', 'The cave run has ended', 409);
    const state = this.current(run), floor = state.floor;
    if (Math.hypot(run.player.x - floor.exit.x, run.player.y - floor.exit.y) > CAVE_INTERACT_RADIUS) throw fail('CAVE_NOT_AT_EXIT', 'Return to the entrance to climb out', 409);
    if (run.depth > 1) {
      const fromDepth = run.depth, previousDepth = run.depth - 1;
      const previousState = this.floorStateFor(run, previousDepth);
      run.depth = previousDepth;
      run.player.x = previousState.floor.descent.x; run.player.y = previousState.floor.descent.y;
      run.player.facing = 'down';
      run.attacks.clear(); run.gathers.clear(); run.potions.clear();
      if (run.relics) run.relics.clear();
      run.lastTick = now; run.lastActiveAt = now;
      return { ...this.view(run), ascended: true, from_depth: fromDepth };
    }
    if (!run.extractSettled) {
      run.extractSettled = true;
      const extractNumber = (run.extracts || 0) + 1;
      const carried = cloneCarried(run.carried);
      const payload = {
        visitorId, runId: run.id, requestId: `${run.id}:extract:${extractNumber}`,
        siteId: run.siteId, depth: run.stats.depth_reached,
        carried, stats: { ...run.stats }, credential: run.credential,
      };
      let settled = null;
      try {
        settled = await this.onExtract?.(payload) ?? null;
      } catch (error) {
        run.extractSettled = false;
        throw error;
      }
      run.extracts = extractNumber;
      run.banked = {
        credits: carried.credits, xp: carried.xp, items: carried.items, relics: carried.relics,
        depth: run.stats.depth_reached, kills: run.stats.kills, gathered: run.stats.gathered,
        ...(settled || {}),
      };
      run.settlement = { kind: 'extraction', ...run.banked };
      run.carried = emptyCarried();
    }
    run.status = 'exited'; run.lastActiveAt = now;
    return { view: this.view(run), exterior: { ...run.exterior }, settlement: run.settlement };
  }
}

export { CAVE_SITES };
