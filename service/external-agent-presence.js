import { agentCosmetic, DEFAULT_EXTERNAL_AGENT_COSMETIC } from '../src/agent-cosmetics.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';

const MAX_AGENTS = 8;
const PRESENCE_TTL_MS = 2 * 60_000;
const SWEEP_MS = 15_000;
const MAX_ACTIVITY = 80;
const SPAWN_LOCATION = 'plaza-spawn';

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

/**
 * Bounded presence for externally operated agents.
 *
 * A presence actor is created only at the designated plaza spawn, never from
 * arbitrary coordinates. It is one actor per agent, expires without a
 * heartbeat, and grants no movement, interaction, chat or economy. Phase C
 * would add route-based movement; this service deliberately has none.
 */
export class ExternalAgentPresenceService {
  constructor({ now = () => Date.now(), maxAgents = MAX_AGENTS, ttlMs = PRESENCE_TTL_MS, sweepMs = SWEEP_MS } = {}) {
    this.now = now;
    this.maxAgents = maxAgents;
    this.ttlMs = ttlMs;
    this.sweepMs = sweepMs;
    this.actors = new Map();
    this.emit = () => {};
    this.timer = null;
    this.commands = new KeyedSlidingWindowLimiter({ limit: 30, windowMs: 60_000, now });
  }

  setEmitter(emit) { this.emit = typeof emit === 'function' ? emit : () => {}; }

  #location() {
    const location = WORLD_LOCATIONS.find(candidate => candidate.id === SPAWN_LOCATION);
    if (!location) throw new Error('External presence requires the designated plaza spawn');
    return location;
  }

  #public(actor) {
    const { lastHeartbeatAt, ...value } = actor;
    return structuredClone(value);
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
    const location = this.#location();
    const now = this.now();
    const existing = this.actors.get(agent.id);
    if (!existing && this.actors.size >= this.maxAgents) throw failure('EXTERNAL_PRESENCE_CAPACITY', 'External-agent world presence is full', 429);
    const actor = existing || {
      agent_id: agent.id, kind: 'external_agent', display_name: agent.display_name,
      appearance: cosmetic.id, sprite: cosmetic.sprite,
      position: { ...location.position }, direction: 'down', animation_state: 'idle',
      location: location.id, spawned_at: iso(now),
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

  despawn(agentId, { reason = 'requested' } = {}) {
    const actor = this.actors.get(agentId);
    if (!actor) return { despawned: false };
    this.actors.delete(agentId);
    this.emit('ExternalAgentLeft', { agent_id: agentId, reason });
    return { despawned: true, agent_id: agentId };
  }

  expire() {
    const cutoff = this.now();
    for (const [agentId, actor] of this.actors) {
      if (Date.parse(actor.expires_at) > cutoff) continue;
      this.actors.delete(agentId);
      this.emit('ExternalAgentLeft', { agent_id: agentId, reason: 'expired' });
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.expire(), this.sweepMs);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.actors.clear();
  }

  health() {
    this.expire();
    return { status: 'ok', active_external_agents: this.actors.size, max_external_agents: this.maxAgents, ttl_ms: this.ttlMs, movement: false };
  }
}
