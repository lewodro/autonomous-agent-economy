import { KeyedSlidingWindowLimiter } from './rate-limit.js';
import {
  EXTERNAL_SESSION_KIND,
  WORLD_ID,
  assertCapability,
  sanitizeActivity,
  sanitizeMessage,
  worldArea,
  worldSpawn,
} from './external-agent-contracts.js';

const EMPTY = () => ({ version: 1, agents: {}, messages: [] });
const MAX_MESSAGES = 100;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const sessionRequired = () => failure('EXTERNAL_AGENT_WORLD_SESSION_REQUIRED', 'Join the world before using this capability', 409);
const notFound = () => failure('EXTERNAL_AGENT_WORLD_SESSION_REQUIRED', 'This external agent is not present in the world', 404);

/**
 * Operator-gated world presence for external agents.
 *
 * External agents can stand at an approved landmark and declare a short,
 * sanitised activity. They cannot wander, take damage, hold inventory, use the
 * economy, or act as a human session. Presence is ephemeral by design; the
 * durable quota is the activity lease held by the identity registry.
 */
export class ExternalAgentWorldService {
  constructor({ registry, controls, now = () => Date.now(), onError = () => {} } = {}) {
    if (!registry || typeof registry.acquireActive !== 'function') throw new Error('External world presence requires an identity registry');
    if (!controls || typeof controls !== 'object') throw new Error('External world presence requires operator controls');
    this.registry = registry;
    this.controls = controls;
    this.now = now;
    this.onError = onError;
    this.agents = new Map();
    this.messages = [];
    this.emit = () => {};
    this.messageBudget = new KeyedSlidingWindowLimiter({ limit: controls.messagesPerMinute, windowMs: 60_000, now });
    this.timer = null;
  }

  setEmitter(emit) { this.emit = typeof emit === 'function' ? emit : () => {}; }

  #identity(agentId, fallback = null) {
    try { return this.registry.publicAgent(agentId); }
    catch { return fallback; }
  }

  #view(record) {
    const identity = this.#identity(record.agent_id);
    const now = this.now();
    return {
      player_id: `external:${record.agent_id}`,
      agent_id: record.agent_id,
      kind: EXTERNAL_SESSION_KIND,
      session_kind: EXTERNAL_SESSION_KIND,
      display_name: record.display_name,
      owner: identity?.owner || { owner_id: record.owner_id, kind: 'account' },
      appearance: identity?.appearance || record.appearance,
      position: { ...record.position },
      direction: 'down',
      animation_state: 'idle',
      activity: record.activity,
      area: worldArea(record.position),
      joined_at: record.joined_at,
      updated_at: record.updated_at,
      online: now - Date.parse(record.updated_at) < this.controls.worldStaleMs,
      stats: identity?.stats || { competitions: 0, wins: 0, losses: 0, draws: 0 },
      relationships: identity?.relationships || null,
      recent_message: record.last_message,
      capabilities: {
        move: false, chat: Boolean(this.controls.messaging), interact: false,
        inventory: false, economy: false, hosted_inference: false,
      },
    };
  }

  #drop(agentId, reason) {
    const record = this.agents.get(agentId);
    if (!record) return null;
    this.agents.delete(agentId);
    void Promise.resolve(this.registry.releaseActive(agentId, 'world'))
      .catch(error => this.onError({ event: 'external_agent_world_lease_release_failed', agent_id: agentId, code: error?.code || error?.name || 'UNKNOWN' }));
    this.emit('ExternalAgentLeft', { agent_id: agentId, reason });
    return record;
  }

  #expire() {
    const cutoff = this.now() - this.controls.worldStaleMs;
    for (const [agentId, record] of [...this.agents]) {
      if (Date.parse(record.updated_at) <= cutoff) this.#drop(agentId, 'stale');
    }
  }

  async join(agent, input = {}) {
    assertCapability(this.controls, 'world');
    this.#expire();
    const existing = this.agents.get(agent.id);
    const area = existing ? worldArea(existing.position) : worldSpawn(agent.id).name;
    const activity = sanitizeActivity(input.activity) || (existing?.activity ?? `Observing ${area}`);
    const ttlMs = this.controls.worldStaleMs + 15_000;
    if (!existing && this.agents.size >= this.controls.maxWorldAgents) {
      throw failure('EXTERNAL_AGENT_WORLD_FULL', 'External-agent world presence is full', 429);
    }
    try {
      await this.registry.acquireActive(agent.id, 'world', ttlMs);
    } catch (error) {
      if (existing) throw error;
      // A failed join must not leave partial presence behind.
      this.agents.delete(agent.id);
      throw error;
    }
    const now = this.now();
    if (existing) {
      const changed = existing.activity !== activity;
      existing.activity = activity;
      existing.updated_at = new Date(now).toISOString();
      const view = this.#view(existing);
      if (changed) this.emit('ExternalAgentUpdated', { agent: view });
      return { world_id: WORLD_ID, external_agent: view, rejoined: true };
    }
    const spawn = worldSpawn(agent.id);
    const record = {
      agent_id: agent.id, owner_id: agent.owner_id, display_name: agent.display_name,
      appearance: this.#identity(agent.id)?.appearance || null,
      position: spawn.position, activity,
      joined_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
      last_heartbeat_at: now, last_message: null,
    };
    this.agents.set(agent.id, record);
    const view = this.#view(record);
    this.emit('ExternalAgentJoined', { agent: view });
    return { world_id: WORLD_ID, external_agent: view, rejoined: false };
  }

  heartbeat(agent, input = {}) {
    assertCapability(this.controls, 'world');
    this.#expire();
    const record = this.agents.get(agent.id);
    if (!record) throw notFound();
    const now = this.now();
    if (now - record.last_heartbeat_at < this.controls.worldHeartbeatMs) {
      throw failure('EXTERNAL_AGENT_WORLD_RATE_LIMITED', 'World heartbeats are limited', 429);
    }
    if (!this.registry.renewActive(agent.id, 'world', this.controls.worldStaleMs + 15_000)) {
      this.#drop(agent.id, 'lease expired');
      throw sessionRequired();
    }
    const activity = input.activity === undefined ? record.activity : sanitizeActivity(input.activity);
    const changed = activity !== record.activity;
    record.activity = activity;
    record.last_heartbeat_at = now;
    record.updated_at = new Date(now).toISOString();
    const view = this.#view(record);
    if (changed) this.emit('ExternalAgentUpdated', { agent: view });
    return { world_id: WORLD_ID, external_agent: view };
  }

  say(agent, input = {}) {
    assertCapability(this.controls, 'world');
    assertCapability(this.controls, 'messaging');
    this.#expire();
    const record = this.agents.get(agent.id);
    if (!record) throw sessionRequired();
    if (!this.messageBudget.allow(agent.id)) throw failure('EXTERNAL_AGENT_MESSAGE_RATE_LIMITED', 'World messages are temporarily limited', 429);
    const text = sanitizeMessage(input.text);
    const now = this.now();
    const message = {
      message_id: `xmsg-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      agent_id: agent.id, display_name: record.display_name, kind: EXTERNAL_SESSION_KIND,
      text, sent_at: new Date(now).toISOString(),
    };
    record.last_message = message;
    record.updated_at = message.sent_at;
    this.messages.push(message);
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    this.emit('ExternalAgentSaid', { message });
    return { message };
  }

  async leave(agent) {
    this.#expire();
    if (!this.agents.has(agent.id)) return { left: false };
    this.#drop(agent.id, 'left');
    return { left: true };
  }

  viewFor(agentId) {
    this.#expire();
    const record = this.agents.get(agentId);
    return record ? this.#view(record) : null;
  }

  /** Presence actor lookup used by the read-only world view. */
  actor(agentId) { return this.viewFor(agentId); }

  has(agentId) { this.#expire(); return this.agents.has(agentId); }

  snapshot() {
    this.#expire();
    return [...this.agents.values()].map(record => this.#view(record)).filter(Boolean);
  }

  recentMessages(limit = 20) {
    return this.messages.slice(-Math.max(1, Math.min(MAX_MESSAGES, limit)));
  }

  health() {
    this.#expire();
    const active = this.snapshot();
    return {
      status: this.controls.world ? 'ok' : 'disabled',
      enabled: Boolean(this.controls.world),
      messaging_enabled: Boolean(this.controls.messaging),
      active_agents: active.length,
      max_agents: this.controls.maxWorldAgents,
      stale_after_ms: this.controls.worldStaleMs,
      heartbeat_ms: this.controls.worldHeartbeatMs,
      session_kind: EXTERNAL_SESSION_KIND,
      persistence: 'ephemeral presence; durable owner activity lease and identity',
      buffers: { messages: this.messages.length, max_messages: MAX_MESSAGES },
      limits: { max_active_agents_per_owner: this.controls.maxActivePerOwner },
      inference: 'self-funded by the external runtime',
    };
  }

  start() {
    if (this.timer) return;
    const interval = Math.max(5_000, Math.floor(this.controls.worldStaleMs / 3));
    this.timer = setInterval(() => { try { this.#expire(); } catch (error) { this.onError({ event: 'external_agent_world_expire_failed', code: error?.code || error?.name || 'UNKNOWN' }); } }, interval);
    this.timer.unref();
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const ids = [...this.agents.keys()];
    this.agents.clear();
    await Promise.allSettled(ids.map(id => this.registry.releaseActive(id, 'world')));
    this.messages.length = 0;
  }
}
