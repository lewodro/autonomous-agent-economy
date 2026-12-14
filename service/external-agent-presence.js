import { agentCosmetic, DEFAULT_EXTERNAL_AGENT_COSMETIC } from '../src/agent-cosmetics.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';
import { WORLD_AGENT_ROUTE } from './world-agent-presence.js';

const MAX_AGENTS = 8;
const PRESENCE_TTL_MS = 2 * 60_000;
const SWEEP_MS = 15_000;
const MAX_ACTIVITY = 80;
const SPAWN_LOCATION = 'plaza-spawn';
const DEFAULT_SPEED = 90;
const TICK_MS = 100;
const MOVE_EMIT_MS = 200;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const iso = now => new Date(now).toISOString();

function cleanActivity(value, fallback) {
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

/**
 * Bounded presence and route-constrained movement for externally operated agents.
 *
 * An actor spawns only at the designated plaza spawn. Movement is a destination
 * on the existing collision-safe public route, never caller-supplied
 * coordinates, and advances at a capped speed. Presence grants no interaction,
 * chat, inventory or economy, and expires without a heartbeat.
 */
export class ExternalAgentPresenceService {
  constructor({ now = () => Date.now(), maxAgents = MAX_AGENTS, ttlMs = PRESENCE_TTL_MS, sweepMs = SWEEP_MS, speed = DEFAULT_SPEED, tickMs = TICK_MS } = {}) {
    this.now = now;
    this.maxAgents = maxAgents;
    this.ttlMs = ttlMs;
    this.sweepMs = sweepMs;
    this.speed = speed;
    this.tickMs = tickMs;
    this.actors = new Map();
    this.emit = () => {};
    this.timer = null;
    this.lastSweepAt = now();
    this.commands = new KeyedSlidingWindowLimiter({ limit: 30, windowMs: 60_000, now });
  }

  setEmitter(emit) { this.emit = typeof emit === 'function' ? emit : () => {}; }

  #location(id) {
    const location = WORLD_LOCATIONS.find(candidate => candidate.id === id);
    if (!location) throw failure('EXTERNAL_PRESENCE_LOCATION_UNKNOWN', 'Unknown world location', 404);
    return location;
  }

  #public(actor) {
    const { lastHeartbeatAt, waypoint, targetWaypoint, routeDirection, destination, lastMoveEmitAt, ...value } = actor;
    return structuredClone({
      ...value,
      destination: destination || null,
      movement: { speed: this.speed, route: 'public-collision-safe-path', bounded: true },
    });
  }

  actor(agentId) {
    this.expire();
    const actor = this.actors.get(agentId);
    return actor ? this.#public(actor) : null;
  }

  has(agentId) { return this.actors.has(agentId); }

  snapshot() {
    this.expire();
    return [...this.actors.values()].map(actor => this.#public(actor));
  }

  spawn(agent, { activity = null, driver = 'agent' } = {}) {
    if (!this.commands.allow(agent.id)) throw failure('EXTERNAL_PRESENCE_RATE_LIMITED', 'Presence updates are temporarily limited', 429);
    if (!['agent', 'owner'].includes(driver)) throw failure('INVALID_EXTERNAL_PRESENCE', 'driver is invalid');
    const cosmetic = agentCosmetic(agent.appearance) || agentCosmetic(DEFAULT_EXTERNAL_AGENT_COSMETIC);
    const location = this.#location(SPAWN_LOCATION);
    const now = this.now();
    const existing = this.actors.get(agent.id);
    if (!existing && this.actors.size >= this.maxAgents) throw failure('EXTERNAL_PRESENCE_CAPACITY', 'External-agent world presence is full', 429);
    const actor = existing || {
      agent_id: agent.id, kind: 'external_agent', display_name: agent.display_name,
      appearance: cosmetic.id, sprite: cosmetic.sprite,
      position: { ...location.position }, direction: 'down', animation_state: 'idle',
      location: location.id, spawned_at: iso(now), waypoint: routeStop(location.position, location.radius),
      targetWaypoint: null, destination: null, routeDirection: 1, lastMoveEmitAt: 0,
    };
    actor.display_name = agent.display_name;
    actor.driver = driver;
    actor.activity = cleanActivity(activity, driver === 'owner' ? `Placed by its owner near ${location.name}` : `Visiting ${location.name}`);
    actor.updated_at = iso(now);
    actor.lastHeartbeatAt = now;
    actor.expires_at = iso(now + this.ttlMs);
    this.actors.set(agent.id, actor);
    this.emit(existing ? 'ExternalAgentUpdated' : 'ExternalAgentJoined', { agent: this.#public(actor) });
    return { actor: this.#public(actor), location: { id: location.id, name: location.name }, expires_at: actor.expires_at };
  }

  heartbeat(agent, { activity = null } = {}) {
    if (!this.commands.allow(agent.id)) throw failure('EXTERNAL_PRESENCE_RATE_LIMITED', 'Presence updates are temporarily limited', 429);
    const actor = this.actors.get(agent.id);
    if (!actor) throw failure('EXTERNAL_PRESENCE_NOT_FOUND', 'Spawn your world presence first', 404);
    const now = this.now();
    actor.driver = 'agent';
    actor.activity = cleanActivity(activity, actor.activity);
    actor.updated_at = iso(now);
    actor.lastHeartbeatAt = now;
    actor.expires_at = iso(now + this.ttlMs);
    this.emit('ExternalAgentUpdated', { agent: this.#public(actor) });
    return { actor: this.#public(actor), expires_at: actor.expires_at };
  }

  /**
   * Walk to a named public location along the canonical route. The caller
   * chooses only a destination; the route, direction and speed are server-owned.
   */
  move(agent, { destination } = {}) {
    if (!this.commands.allow(agent.id)) throw failure('EXTERNAL_PRESENCE_RATE_LIMITED', 'Presence updates are temporarily limited', 429);
    const actor = this.actors.get(agent.id);
    if (!actor) throw failure('EXTERNAL_PRESENCE_NOT_FOUND', 'Spawn your world presence first', 404);
    const location = this.#location(destination);
    const target = routeStop(location.position, location.radius, actor.waypoint);
    if (target === null) throw failure('EXTERNAL_PRESENCE_UNREACHABLE', 'No public route stop is inside that location', 409);
    if (target === actor.waypoint) {
      actor.targetWaypoint = null; actor.destination = null; actor.animation_state = 'idle';
      actor.activity = `At ${location.name}`; actor.updated_at = iso(this.now());
      this.emit('ExternalAgentUpdated', { agent: this.#public(actor) });
      return { actor: this.#public(actor), arrived: true };
    }
    actor.targetWaypoint = target;
    actor.destination = location.id;
    actor.activity = `Walking toward ${location.name}`;
    actor.updated_at = iso(this.now());
    this.emit('ExternalAgentUpdated', { agent: this.#public(actor) });
    return { actor: this.#public(actor), arrived: false };
  }

  stop(agent) {
    const actor = this.actors.get(agent.id);
    if (!actor) throw failure('EXTERNAL_PRESENCE_NOT_FOUND', 'Spawn your world presence first', 404);
    actor.targetWaypoint = null; actor.destination = null; actor.animation_state = 'idle'; actor.updated_at = iso(this.now());
    this.emit('ExternalAgentUpdated', { agent: this.#public(actor) });
    return { actor: this.#public(actor), stopped: true };
  }

  /** Advance every moving actor by a bounded time slice. Exposed for deterministic tests. */
  tick(seconds = this.tickMs / 1000) {
    const now = this.now();
    const delta = Math.min(0.25, Math.max(0, seconds));
    for (const actor of this.actors.values()) {
      if (actor.targetWaypoint === null) continue;
      let remaining = this.speed * delta, arrived = false;
      while (remaining > 0 && actor.targetWaypoint !== null) {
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
          if (actor.waypoint === actor.targetWaypoint) {
            const stop = this.#location(actor.destination);
            actor.location = stop.id;
            actor.targetWaypoint = null; actor.destination = null; actor.animation_state = 'idle';
            actor.activity = `Arrived at ${stop.name}`;
            arrived = true;
          }
        } else {
          actor.position = { x: actor.position.x + dx * remaining / distance, y: actor.position.y + dy * remaining / distance };
          remaining = 0;
        }
      }
      actor.updated_at = iso(now);
      if (arrived || now - actor.lastMoveEmitAt >= MOVE_EMIT_MS) {
        actor.lastMoveEmitAt = now;
        this.emit('ExternalAgentMoved', { agent: this.#public(actor) });
      }
    }
    if (now - this.lastSweepAt >= this.sweepMs) this.expire();
  }

  despawn(agentId, { reason = 'requested' } = {}) {
    const actor = this.actors.get(agentId);
    if (!actor) return { despawned: false };
    this.actors.delete(agentId);
    this.emit('ExternalAgentLeft', { agent_id: agentId, reason });
    return { despawned: true, agent_id: agentId };
  }

  expire() {
    const cutoff = this.now();
    this.lastSweepAt = cutoff;
    for (const [agentId, actor] of this.actors) {
      if (Date.parse(actor.expires_at) > cutoff) continue;
      this.actors.delete(agentId);
      this.emit('ExternalAgentLeft', { agent_id: agentId, reason: 'expired' });
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.tickMs);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.actors.clear();
  }

  health() {
    this.expire();
    return {
      status: 'ok', active_external_agents: this.actors.size, max_external_agents: this.maxAgents,
      ttl_ms: this.ttlMs, movement: 'route-constrained', speed: this.speed, route_waypoints: WORLD_AGENT_ROUTE.length,
    };
  }
}
