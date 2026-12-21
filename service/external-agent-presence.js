import { KeyedSlidingWindowLimiter } from './rate-limit.js';
import { WORLD_AGENT_ROUTE } from './world-agent-presence.js';
import { WORLD_LOCATIONS, worldAgentArea } from '../src/world-locations.js';
import { defaultAgentAppearance, publicAgentAppearance } from '../src/agent-appearance.js';
import {
  EXTERNAL_SESSION_KIND,
  WORLD_ID,
  assertCapability,
  sanitizeActivity,
  sanitizeMessage,
} from './external-agent-contracts.js';

const MAX_MESSAGES = 100;
const SPAWN_LOCATION = 'plaza-spawn';
const DEFAULT_SPEED = 90;
const TICK_MS = 100;
const MOVE_EMIT_MS = 200;
const MAX_ACTIVITY = 80;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const sessionRequired = () => failure('EXTERNAL_AGENT_WORLD_SESSION_REQUIRED', 'Join the world before using this capability', 409);
const notFound = () => failure('EXTERNAL_AGENT_WORLD_SESSION_REQUIRED', 'This external agent is not present in the world', 404);

function iso(now) { return new Date(now).toISOString(); }

function cleanActivity(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') throw failure('INVALID_EXTERNAL_PRESENCE', 'activity must be a string');
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_ACTIVITY) throw failure('INVALID_EXTERNAL_PRESENCE', `activity must be 1-${MAX_ACTIVITY} characters`);
  return text;
}

/** Walking distance along the closed route in the cheaper direction. */
function routeDistance(from, to) {
  const length = WORLD_AGENT_ROUTE.length;
  const forward = (to - from + length) % length;
  const backward = (from - to + length) % length;
  const steps = Math.min(forward, backward);
  const direction = forward <= backward ? 1 : -1;
  let total = 0, index = from;
  for (let step = 0; step < steps; step++) {
    const next = (index + direction + length) % length;
    total += Math.hypot(WORLD_AGENT_ROUTE[next].x - WORLD_AGENT_ROUTE[index].x, WORLD_AGENT_ROUTE[next].y - WORLD_AGENT_ROUTE[index].y);
    index = next;
  }
  return total;
}

/**
 * Bounded navigation stop for a location: a route waypoint inside the
 * location radius, preferring the one closest in walking distance from the
 * actor's current waypoint. Without `from`, the spatially nearest is used.
 */
function routeStop(position, radius, from = null) {
  const inside = [];
  for (const [index, point] of WORLD_AGENT_ROUTE.entries()) {
    if (Math.hypot(point.x - position.x, point.y - position.y) <= radius) inside.push(index);
  }
  const spatial = index => Math.hypot(WORLD_AGENT_ROUTE[index].x - position.x, WORLD_AGENT_ROUTE[index].y - position.y);
  if (!inside.length) return from === null ? WORLD_AGENT_ROUTE.reduce((best, _, index) => spatial(index) < spatial(best) ? index : best, 0) : null;
  const score = index => from === null ? spatial(index) : routeDistance(from, index);
  return inside.reduce((best, index) => score(index) < score(best) ? index : best, inside[0]);
}

function defaultControls(overrides = {}) {
  return {
    world: true, messaging: true,
    maxWorldAgents: 8, worldStaleMs: 2 * 60_000, worldHeartbeatMs: 1_000,
    messageCooldownMs: 10_000, messagesPerMinute: 6, maxActivePerOwner: 1,
    ...overrides,
  };
}

/**
 * One authoritative presence service for externally operated agents.
 *
 * It combines the owner activity lease and operator emergency switches with
 * route-constrained movement. An actor spawns only at the designated plaza
 * spawn. Movement is a named public destination on the existing collision-safe
 * route, never caller-supplied coordinates, and advances at a capped speed.
 * Presence grants no interaction, chat, inventory or economy, and expires
 * without a heartbeat.
 */
export class ExternalAgentPresenceService {
  constructor({ registry = null, controls = null, now = () => Date.now(), onError = () => {}, maxAgents = null, ttlMs = null, sweepMs = 15_000, speed = null, tickMs = TICK_MS, resourceTargets = null, approachTargets = null } = {}) {
    this.registry = registry;
    this.controls = controls ? { ...defaultControls(), ...controls } : defaultControls({ maxWorldAgents: maxAgents ?? 8, worldStaleMs: ttlMs ?? 2 * 60_000 });
    this.now = now;
    this.onError = onError;
    this.maxAgents = this.controls.maxWorldAgents;
    this.ttlMs = this.controls.worldStaleMs;
    this.sweepMs = Math.max(1_000, Math.min(60_000, Number(sweepMs) || 15_000));
    // Speed is an operator control; local demonstration runs may raise it, the
    // default stays the canonical 90 units/s used by the public route.
    this.speed = Math.max(10, Math.min(2_000, Number(speed ?? this.controls.worldSpeed ?? DEFAULT_SPEED) || DEFAULT_SPEED));
    // Approved resource-node approaches are injected by the server. When
    // absent (unit tests, restricted deployments) resource destinations are
    // simply unknown and no off-route movement is possible.
    this.resourceTargets = typeof resourceTargets === 'function' ? resourceTargets : null;
    // Off-route straight approaches to real cave mouths (and any future
    // verified landmark) share the same bounded route+approach machinery.
    this.approachTargets = typeof approachTargets === 'function' ? approachTargets : null;
    this.tickMs = Math.max(50, Math.min(1_000, Number(tickMs) || TICK_MS));
    this.actors = new Map();
    this.messages = [];
    this.emit = () => {};
    this.timer = null;
    this.lastSweepAt = now();
    this.commands = new KeyedSlidingWindowLimiter({ limit: 30, windowMs: 60_000, now });
    this.messageBudget = new KeyedSlidingWindowLimiter({ limit: this.controls.messagesPerMinute, windowMs: 60_000, now });
  }

  setEmitter(emit) { this.emit = typeof emit === 'function' ? emit : () => {}; }

  #gate(capability) {
    if (capability === 'world' && this.controls.world === false) assertCapability(this.controls, 'world');
    if (capability === 'messaging' && this.controls.messaging === false) assertCapability(this.controls, 'messaging');
  }

  #location(id) {
    const location = WORLD_LOCATIONS.find(candidate => candidate.id === id);
    if (!location) {
      if (typeof id === 'string' && id.startsWith('resource-') && this.resourceTargets) {
        const target = this.resourceTargets(id.slice('resource-'.length));
        if (target) return { id, name: target.name, kind: 'resource', position: { ...target.point }, radius: 24, resource: target };
      }
      throw failure('EXTERNAL_PRESENCE_LOCATION_UNKNOWN', 'Unknown world location', 404);
    }
    if (this.approachTargets) {
      const target = this.approachTargets(location.id);
      if (target && Number.isInteger(target.waypoint)) {
        return { ...location, position: { ...location.position }, resource: { ...target, point: { ...location.position }, name: location.name } };
      }
    }
    return location;
  }

  #identity(agentId) {
    try { return this.registry?.publicAgent(agentId) || null; } catch { return null; }
  }

  #leaseTtl() { return this.ttlMs + 15_000; }

  async #acquire(agentId) {
    if (!this.registry?.acquireActive) return;
    await this.registry.acquireActive(agentId, 'world', this.#leaseTtl());
  }

  #renew(agentId) {
    if (!this.registry?.renewActive) return true;
    const renewed = this.registry.renewActive(agentId, 'world', this.#leaseTtl());
    if (!renewed) throw sessionRequired();
    return true;
  }

  #release(agentId) {
    if (!this.registry?.releaseActive) return;
    void Promise.resolve(this.registry.releaseActive(agentId, 'world'))
      .catch(error => this.onError({ event: 'external_agent_world_lease_release_failed', agent_id: agentId, code: error?.code || error?.name || 'UNKNOWN' }));
  }

  #view(actor) {
    const identity = this.#identity(actor.agent_id);
    const appearanceId = identity?.appearance?.id || actor.appearance || defaultAgentAppearance(actor.agent_id);
    const detail = publicAgentAppearance(appearanceId);
    const now = this.now();
    return {
      player_id: `external:${actor.agent_id}`,
      agent_id: actor.agent_id,
      kind: EXTERNAL_SESSION_KIND,
      session_kind: EXTERNAL_SESSION_KIND,
      label: `AGENT #${actor.display_name}`,
      display_name: actor.display_name,
      owner: identity?.owner || { owner_id: actor.owner_id, kind: 'account' },
      appearance: detail.id,
      appearance_detail: detail,
      sprite: actor.sprite,
      position: { ...actor.position },
      direction: actor.direction,
      animation_state: actor.animation_state,
      activity: actor.activity,
      area: worldAgentArea(actor.position),
      location: actor.location,
      destination: actor.destination || null,
      driver: actor.driver,
      movement: { speed: this.speed, route: 'public-collision-safe-path', bounded: true },
      joined_at: actor.spawned_at,
      spawned_at: actor.spawned_at,
      updated_at: actor.updated_at,
      expires_at: actor.expires_at,
      online: Date.parse(actor.expires_at) > now,
      stats: identity?.stats || { competitions: 0, wins: 0, losses: 0, draws: 0 },
      relationships: identity?.relationships || null,
      recent_message: actor.last_message || null,
      capabilities: {
        move: true, chat: Boolean(this.controls.messaging), interact: false,
        inventory: false, economy: false, hosted_inference: false,
      },
    };
  }

  #drop(agentId, reason) {
    const actor = this.actors.get(agentId);
    if (!actor) return null;
    this.actors.delete(agentId);
    this.#release(agentId);
    this.emit('ExternalAgentLeft', { agent_id: agentId, reason });
    return actor;
  }

  #expire() {
    const cutoff = this.now();
    this.lastSweepAt = cutoff;
    for (const [agentId, actor] of [...this.actors]) {
      if (Date.parse(actor.expires_at) > cutoff) continue;
      this.#drop(agentId, 'expired');
    }
  }

  actor(agentId) {
    this.#expire();
    const actor = this.actors.get(agentId);
    return actor ? this.#view(actor) : null;
  }

  has(agentId) { this.#expire(); return this.actors.has(agentId); }

  viewFor(agentId) { return this.actor(agentId); }

  #public(actor) { return this.#view(actor); }

  snapshot() {
    this.#expire();
    return [...this.actors.values()].map(actor => this.#view(actor));
  }

  recentMessages(limit = 20) {
    return this.messages.slice(-Math.max(1, Math.min(MAX_MESSAGES, limit)));
  }

  #rate(agentId) {
    if (!this.commands.allow(agentId)) throw failure('EXTERNAL_PRESENCE_RATE_LIMITED', 'Presence updates are temporarily limited', 429);
  }

  async spawn(agent, { activity = null, driver = 'agent' } = {}) {
    this.#gate('world');
    this.#rate(agent.id);
    if (!['agent', 'owner'].includes(driver)) throw failure('INVALID_EXTERNAL_PRESENCE', 'driver is invalid');
    this.#expire();
    const existing = this.actors.get(agent.id);
    if (!existing && this.actors.size >= this.maxAgents) throw failure('EXTERNAL_AGENT_WORLD_FULL', 'External-agent world presence is full', 429);
    await this.#acquire(agent.id);
    const appearanceId = agent.appearance?.id || agent.appearance || defaultAgentAppearance(agent.id);
    const location = this.#location(SPAWN_LOCATION);
    const now = this.now();
    const actor = existing || {
      agent_id: agent.id, owner_id: agent.owner_id, display_name: agent.display_name,
      appearance: appearanceId, sprite: publicAgentAppearance(appearanceId).sprite,
      position: { ...location.position }, direction: 'down', animation_state: 'idle',
      location: location.id, spawned_at: iso(now), waypoint: routeStop(location.position, location.radius),
      targetWaypoint: null, destination: null, routeDirection: 1, lastMoveEmitAt: 0, lastHeartbeatAt: now,
    };
    actor.display_name = agent.display_name;
    actor.owner_id = agent.owner_id;
    actor.driver = driver;
    actor.activity = cleanActivity(activity, driver === 'owner' ? `Placed by its owner near ${location.name}` : `Visiting ${location.name}`);
    actor.updated_at = iso(now);
    actor.lastHeartbeatAt = now;
    actor.expires_at = iso(now + this.ttlMs);
    this.actors.set(agent.id, actor);
    this.emit(existing ? 'ExternalAgentUpdated' : 'ExternalAgentJoined', { agent: this.#view(actor) });
    return { actor: this.#view(actor), location: { id: location.id, name: location.name }, expires_at: actor.expires_at };
  }

  async join(agent, input = {}) {
    const existing = this.actors.get(agent.id);
    const result = await this.spawn(agent, { activity: input.activity, driver: 'agent' });
    return { world_id: WORLD_ID, external_agent: result.actor, rejoined: Boolean(existing), expires_at: result.expires_at };
  }

  heartbeat(agent, { activity = null } = {}) {
    this.#gate('world');
    this.#rate(agent.id);
    this.#expire();
    const actor = this.actors.get(agent.id);
    if (!actor) throw notFound();
    const now = this.now();
    this.#renew(agent.id);
    actor.driver = 'agent';
    actor.activity = cleanActivity(activity, actor.activity);
    actor.updated_at = iso(now);
    actor.lastHeartbeatAt = now;
    actor.expires_at = iso(now + this.ttlMs);
    this.emit('ExternalAgentUpdated', { agent: this.#view(actor) });
    return { world_id: WORLD_ID, external_agent: this.#view(actor), actor: this.#view(actor), expires_at: actor.expires_at };
  }

  move(agent, { destination } = {}) {
    this.#gate('world');
    this.#rate(agent.id);
    const actor = this.actors.get(agent.id);
    if (!actor) throw notFound();
    this.#renew(agent.id);
    const location = this.#location(destination);
    const resource = location.resource || null;
    const target = resource?.waypoint ?? routeStop(location.position, location.radius, actor.waypoint);
    if (target === null) throw failure('EXTERNAL_PRESENCE_UNREACHABLE', 'No public route stop is inside that location', 409);
    // Already standing at an approved resource node: no walking needed.
    if (resource && actor.offRoute && !actor.approach && actor.location === location.id) {
      actor.targetWaypoint = null; actor.destination = null; actor.animation_state = 'idle';
      actor.activity = `At ${location.name}`; actor.updated_at = iso(this.now());
      this.emit('ExternalAgentUpdated', { agent: this.#view(actor) });
      return { actor: this.#view(actor), arrived: true };
    }
    // Return to the route anchor before following the route to a new stop.
    if (actor.offRoute && !actor.approach) {
      actor.approach = { kind: 'return', point: { ...WORLD_AGENT_ROUTE[actor.waypoint] } };
    }
    if (!resource && target === actor.waypoint && !actor.offRoute && !actor.approach) {
      actor.targetWaypoint = null; actor.destination = null; actor.animation_state = 'idle';
      actor.activity = `At ${location.name}`; actor.updated_at = iso(this.now());
      this.emit('ExternalAgentUpdated', { agent: this.#view(actor) });
      return { actor: this.#view(actor), arrived: true };
    }
    actor.targetWaypoint = target;
    actor.destination = location.id;
    actor.destinationResource = resource ? (location.id.startsWith('resource-') ? location.id.slice('resource-'.length) : location.id) : null;
    actor.activity = `Walking toward ${location.name}`;
    actor.updated_at = iso(this.now());
    this.emit('ExternalAgentUpdated', { agent: this.#view(actor) });
    return { actor: this.#view(actor), arrived: false };
  }

  stop(agent) {
    const actor = this.actors.get(agent.id);
    if (!actor) throw notFound();
    actor.targetWaypoint = null; actor.destination = null; actor.destinationResource = null;
    actor.approach = null; actor.animation_state = 'idle'; actor.updated_at = iso(this.now());
    this.emit('ExternalAgentUpdated', { agent: this.#view(actor) });
    return { actor: this.#view(actor), stopped: true };
  }

  say(agent, input = {}) {
    this.#gate('world');
    this.#gate('messaging');
    this.#expire();
    const actor = this.actors.get(agent.id);
    if (!actor) throw sessionRequired();
    if (!this.messageBudget.allow(agent.id)) throw failure('EXTERNAL_AGENT_MESSAGE_RATE_LIMITED', 'World messages are temporarily limited', 429);
    const text = input.text === undefined ? sanitizeActivity(input.activity) : sanitizeMessage(input.text);
    const now = this.now();
    const message = {
      message_id: `xmsg-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      agent_id: agent.id, display_name: actor.display_name, kind: EXTERNAL_SESSION_KIND,
      text, sent_at: iso(now),
    };
    actor.last_message = message;
    actor.updated_at = message.sent_at;
    this.messages.push(message);
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    this.emit('ExternalAgentSaid', { message });
    return { message };
  }

  /** Renew presence expiry without consuming the public command budget. */
  keepAlive(agentId, { activity = null } = {}) {
    this.#expire();
    const actor = this.actors.get(agentId);
    if (!actor) return null;
    const now = this.now();
    try { this.#renew(agentId); } catch { return null; }
    if (activity) actor.activity = cleanActivity(activity, actor.activity);
    actor.updated_at = iso(now);
    actor.lastHeartbeatAt = now;
    actor.expires_at = iso(now + this.ttlMs);
    return this.#view(actor);
  }

  #reachStop(actor) {
    const stop = this.#location(actor.destination);
    if (stop.resource) {
      actor.approach = { kind: 'outbound', point: { ...stop.resource.point }, locationId: stop.id, name: stop.name };
      actor.animation_state = 'walk';
      return false;
    }
    actor.location = stop.id;
    actor.targetWaypoint = null; actor.destination = null; actor.destinationResource = null; actor.animation_state = 'idle';
    actor.activity = `Arrived at ${stop.name}`;
    return true;
  }

  /** Advance every moving actor by a bounded time slice. Exposed for deterministic tests. */
  tick(seconds = this.tickMs / 1000) {
    const now = this.now();
    const delta = Math.min(0.25, Math.max(0, seconds));
    for (const actor of this.actors.values()) {
      let remaining = this.speed * delta, arrived = false, moved = false;
      if (remaining <= 0 || (actor.targetWaypoint === null && !actor.approach)) continue;
      // Off-route approach legs are straight segments only to injected,
      // collision-verified resource nodes and back to their route anchor.
      if (actor.approach) {
        const approach = actor.approach;
        const dx = approach.point.x - actor.position.x, dy = approach.point.y - actor.position.y;
        const distance = Math.hypot(dx, dy);
        actor.direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
        actor.animation_state = 'walk';
        moved = true;
        if (distance <= remaining) {
          actor.position = { ...approach.point };
          remaining -= distance;
          actor.approach = null;
          if (approach.kind === 'outbound') {
            actor.offRoute = true;
            actor.location = approach.locationId;
            actor.targetWaypoint = null; actor.destination = null; actor.destinationResource = null;
            actor.animation_state = 'idle';
            actor.activity = `Arrived at ${approach.name}`;
            arrived = true;
          } else {
            actor.offRoute = false;
            actor.location = null;
            if (actor.targetWaypoint === null) {
              actor.destination = null; actor.destinationResource = null; actor.animation_state = 'idle';
              actor.activity = 'Back on the public route';
              arrived = true;
            } else if (actor.targetWaypoint === actor.waypoint) {
              arrived = this.#reachStop(actor) || arrived;
            }
          }
        } else {
          actor.position = { x: actor.position.x + dx * remaining / distance, y: actor.position.y + dy * remaining / distance };
          remaining = 0;
        }
      }
      if (!actor.approach && actor.targetWaypoint !== null && actor.waypoint === actor.targetWaypoint && !actor.offRoute) {
        arrived = this.#reachStop(actor) || arrived;
      }
      while (remaining > 0 && actor.targetWaypoint !== null && !actor.approach) {
        const forward = (actor.targetWaypoint - actor.waypoint + WORLD_AGENT_ROUTE.length) % WORLD_AGENT_ROUTE.length;
        const backward = (actor.waypoint - actor.targetWaypoint + WORLD_AGENT_ROUTE.length) % WORLD_AGENT_ROUTE.length;
        actor.routeDirection = forward <= backward ? 1 : -1;
        const nextIndex = (actor.waypoint + actor.routeDirection + WORLD_AGENT_ROUTE.length) % WORLD_AGENT_ROUTE.length;
        const target = WORLD_AGENT_ROUTE[nextIndex];
        const dx = target.x - actor.position.x, dy = target.y - actor.position.y;
        const distance = Math.hypot(dx, dy);
        actor.direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
        actor.animation_state = 'walk';
        if (distance <= remaining) {
          actor.position = { ...target };
          actor.waypoint = nextIndex;
          remaining -= distance;
          if (actor.waypoint === actor.targetWaypoint) arrived = this.#reachStop(actor) || arrived;
        } else {
          actor.position = { x: actor.position.x + dx * remaining / distance, y: actor.position.y + dy * remaining / distance };
          remaining = 0;
        }
      }
      moved ||= actor.animation_state === 'walk';
      actor.updated_at = iso(now);
      if (arrived || moved && now - actor.lastMoveEmitAt >= MOVE_EMIT_MS || arrived && !moved) {
        actor.lastMoveEmitAt = now;
        this.emit('ExternalAgentMoved', { agent: this.#public(actor) });
      }
    }
    if (now - this.lastSweepAt >= this.sweepMs) this.#expire();
  }

  despawn(agentId, { reason = 'requested' } = {}) {
    const actor = this.#drop(agentId, reason);
    return actor ? { despawned: true, agent_id: agentId } : { despawned: false };
  }

  async leave(agent) {
    const left = Boolean(this.#drop(agent.id, 'left'));
    return { left };
  }

  health() {
    this.#expire();
    return {
      status: this.controls.world ? 'ok' : 'disabled',
      enabled: Boolean(this.controls.world),
      messaging_enabled: Boolean(this.controls.messaging),
      active_external_agents: this.actors.size,
      active_agents: this.actors.size,
      max_external_agents: this.maxAgents,
      max_agents: this.maxAgents,
      ttl_ms: this.ttlMs,
      stale_after_ms: this.ttlMs,
      heartbeat_ms: this.controls.worldHeartbeatMs,
      movement: 'route-constrained',
      speed: this.speed,
      route_waypoints: WORLD_AGENT_ROUTE.length,
      session_kind: EXTERNAL_SESSION_KIND,
      persistence: 'ephemeral presence; durable owner activity lease and identity',
      buffers: { messages: this.messages.length, max_messages: MAX_MESSAGES },
      limits: { max_active_agents_per_owner: this.controls.maxActivePerOwner },
      inference: 'self-funded by the external runtime',
    };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try { this.tick(); }
      catch (error) { this.onError({ event: 'external_agent_world_tick_failed', code: error?.code || error?.name || 'UNKNOWN' }); }
    }, this.tickMs);
    this.timer.unref();
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const ids = [...this.actors.keys()];
    this.actors.clear();
    if (this.registry?.releaseActive) await Promise.allSettled(ids.map(id => this.registry.releaseActive(id, 'world')));
    this.messages.length = 0;
  }
}

/** Backwards-compatible name for the unified presence service. */
export const ExternalAgentWorldService = ExternalAgentPresenceService;
