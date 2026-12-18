/**
 * Bounded owner feedback for external agents.
 *
 * An owner can attach a timestamped strategic instruction to its own agent,
 * optionally tied to a competition, game or result. The connected runtime can
 * read its own agent's active feedback through a scoped MCP tool and use it
 * when choosing future actions.
 *
 * This is persistent memory and instruction following. It is not neural-network
 * training, it does not adapt Last Seat's Rust engine, and it never exposes
 * another account's feedback, prompts, credentials or private data.
 */

import { randomUUID } from 'node:crypto';
import { createDirtyPersister } from './dirty-persister.js';

export const FEEDBACK_VERSION = 1;
export const MAX_FEEDBACK_TEXT = 2_000;
export const MAX_FEEDBACK_OBJECTIVES = 280;
export const MAX_FEEDBACK_PER_AGENT = 200;
export const MAX_FEEDBACK_TOTAL = 5_000;

const FEEDBACK_ID = /^fb-[a-f0-9-]{36}$/;
const AGENT_ID = /^ext-[a-f0-9]{12}$/;
const OWNER_ID = /^own-[a-f0-9]{12}$/;
const COMPETITION_ID = /^cmp-[a-f0-9-]{36}$/;
const GAME_ID = /^[a-z0-9-]{2,48}$/;
const RESULTS = new Set(['win', 'loss', 'draw', 'unknown']);

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }

function cleanText(value, limit, label, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw failure('INVALID_AGENT_FEEDBACK', `${label} is required`);
    return null;
  }
  if (typeof value !== 'string') throw failure('INVALID_AGENT_FEEDBACK', `${label} must be text`);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
  if (required && !text) throw failure('INVALID_AGENT_FEEDBACK', `${label} must contain visible text`);
  return text || null;
}

function optionalId(value, pattern, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !pattern.test(value)) throw failure('INVALID_AGENT_FEEDBACK', `${label} is invalid`);
  return value;
}

function optionalResult(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!RESULTS.has(value)) throw failure('INVALID_AGENT_FEEDBACK', 'match_result must be win, loss, draw or unknown');
  return value;
}

function normalizeEntry(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (typeof saved.id !== 'string' || !FEEDBACK_ID.test(saved.id)) return null;
  if (typeof saved.agent_id !== 'string' || !AGENT_ID.test(saved.agent_id)) return null;
  if (typeof saved.owner_id !== 'string' || !OWNER_ID.test(saved.owner_id)) return null;
  if (typeof saved.text !== 'string' || !saved.text || saved.text.length > MAX_FEEDBACK_TEXT) return null;
  if (!validIso(saved.created_at) || !validIso(saved.updated_at)) return null;
  if (saved.archived_at !== null && !validIso(saved.archived_at)) return null;
  return {
    id: saved.id, agent_id: saved.agent_id, owner_id: saved.owner_id,
    text: saved.text,
    objectives: typeof saved.objectives === 'string' && saved.objectives.length <= MAX_FEEDBACK_OBJECTIVES ? saved.objectives : null,
    competition_id: typeof saved.competition_id === 'string' && COMPETITION_ID.test(saved.competition_id) ? saved.competition_id : null,
    game_id: typeof saved.game_id === 'string' && GAME_ID.test(saved.game_id) ? saved.game_id : null,
    match_result: RESULTS.has(saved.match_result) ? saved.match_result : null,
    created_at: saved.created_at, updated_at: saved.updated_at, archived_at: saved.archived_at,
  };
}

function normalizeState(saved) {
  if (saved === null || saved === undefined) return { version: FEEDBACK_VERSION, updated_at: null, entries: {} };
  if (!saved || saved.version !== FEEDBACK_VERSION || !saved.entries || typeof saved.entries !== 'object' || Array.isArray(saved.entries)) {
    throw new Error('Invalid agent-feedback document');
  }
  const entries = {};
  for (const [id, value] of Object.entries(saved.entries)) {
    const entry = normalizeEntry(value);
    if (!entry || entry.id !== id) throw new Error('Invalid agent-feedback entry');
    entries[id] = entry;
  }
  if (Object.keys(entries).length > MAX_FEEDBACK_TOTAL) throw new Error('Agent-feedback document exceeds its limit');
  return { version: FEEDBACK_VERSION, updated_at: validIso(saved.updated_at) ? saved.updated_at : null, entries };
}

/** Owner-facing record. Only the authenticated owner receives it. */
function ownerView(entry) {
  return {
    id: entry.id, agent_id: entry.agent_id, text: entry.text, objectives: entry.objectives,
    competition_id: entry.competition_id, game_id: entry.game_id, match_result: entry.match_result,
    created_at: entry.created_at, updated_at: entry.updated_at, archived_at: entry.archived_at,
    teaching_kind: 'owner_instruction',
  };
}

/** Runtime-facing record: no owner id, no other agent's data. */
function runtimeView(entry) {
  return {
    id: entry.id, text: entry.text, objectives: entry.objectives,
    competition_id: entry.competition_id, game_id: entry.game_id, match_result: entry.match_result,
    created_at: entry.created_at,
    teaching_kind: 'owner_instruction',
  };
}

export class AgentFeedback {
  constructor(store, { registry = null, now = () => Date.now(), logger = console, maxPerAgent = MAX_FEEDBACK_PER_AGENT, maxTotal = MAX_FEEDBACK_TOTAL, persistRetryMs = 2_000 } = {}) {
    if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') throw new Error('Agent feedback requires a persistent store');
    this.store = store; this.registry = registry; this.now = now; this.logger = logger;
    this.maxPerAgent = maxPerAgent; this.maxTotal = maxTotal;
    this.state = normalizeState(null);
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'agent_feedback_save_failed', logger, retryMs: persistRetryMs,
    });
  }

  async restore() { this.state = normalizeState(await this.store.load()); return this.state; }

  persist() {
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  close() { return this.persister.close(); }

  #agent(agentId) {
    if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) throw failure('INVALID_AGENT_FEEDBACK', 'A valid external agent id is required');
    if (!this.registry?.requireAgent) throw failure('FEEDBACK_UNAVAILABLE', 'Agent feedback requires the agent registry', 503);
    return this.registry.requireAgent(agentId);
  }

  #owned(owner, agentId) {
    const agent = this.#agent(agentId);
    if (!owner || typeof owner.id !== 'string' || agent.owner_id !== owner.id) {
      throw failure('FEEDBACK_OWNERSHIP_REQUIRED', 'Owner authentication required', 403);
    }
    return agent;
  }

  #entries(agentId) {
    return Object.values(this.state.entries).filter(entry => entry.agent_id === agentId);
  }

  #prune(draft, agentId) {
    const own = Object.values(draft.entries).filter(entry => entry.agent_id === agentId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    while (own.length > this.maxPerAgent) delete draft.entries[own.shift().id];
    const total = Object.values(draft.entries).sort((a, b) => {
      const archived = Number(Boolean(a.archived_at)) - Number(Boolean(b.archived_at));
      return archived || a.created_at.localeCompare(b.created_at);
    });
    while (total.length > this.maxTotal) delete draft.entries[total.shift().id];
  }

  async add(owner, agentId, input = {}) {
    const agent = this.#owned(owner, agentId);
    const text = cleanText(input.text, MAX_FEEDBACK_TEXT, 'Feedback', { required: true });
    const objectives = cleanText(input.objectives, MAX_FEEDBACK_OBJECTIVES, 'Objectives');
    const competitionId = optionalId(input.competition_id, COMPETITION_ID, 'competition_id');
    const gameId = optionalId(input.game_id, GAME_ID, 'game_id');
    const matchResult = optionalResult(input.match_result);
    const at = iso(this.now());
    const entry = {
      id: `fb-${randomUUID()}`, agent_id: agent.id, owner_id: agent.owner_id,
      text, objectives, competition_id: competitionId, game_id: gameId, match_result: matchResult,
      created_at: at, updated_at: at, archived_at: null,
    };
    this.state.entries[entry.id] = entry;
    this.#prune(this.state, agent.id);
    await this.persist();
    return ownerView(this.state.entries[entry.id] || entry);
  }

  list(owner, agentId, { limit = 20, since = null, includeArchived = false } = {}) {
    this.#owned(owner, agentId);
    const count = Math.max(1, Math.min(100, Number(limit) || 20));
    const cutoff = since ? Date.parse(since) : null;
    if (since && !Number.isFinite(cutoff)) throw failure('INVALID_AGENT_FEEDBACK', 'since must be an ISO timestamp');
    return this.#entries(agentId)
      .filter(entry => includeArchived || !entry.archived_at)
      .filter(entry => cutoff === null || Date.parse(entry.created_at) >= cutoff)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, count)
      .map(ownerView);
  }

  async archive(owner, agentId, feedbackId) {
    this.#owned(owner, agentId);
    const entry = this.state.entries[feedbackId];
    if (!entry || entry.agent_id !== agentId) throw failure('AGENT_FEEDBACK_NOT_FOUND', 'Feedback not found', 404);
    if (!entry.archived_at) { entry.archived_at = iso(this.now()); entry.updated_at = entry.archived_at; await this.persist(); }
    return ownerView(entry);
  }

  /** Returns only this agent's active feedback. Call after credential authentication. */
  forRuntime(agent, { limit = 10, since = null, competition_id = null } = {}) {
    if (!agent || typeof agent.id !== 'string' || !AGENT_ID.test(agent.id)) throw failure('INVALID_AGENT_FEEDBACK', 'A valid external agent identity is required');
    const count = Math.max(1, Math.min(50, Number(limit) || 10));
    const cutoff = since ? Date.parse(since) : null;
    if (since && !Number.isFinite(cutoff)) throw failure('INVALID_AGENT_FEEDBACK', 'since must be an ISO timestamp');
    const competitionId = optionalId(competition_id, COMPETITION_ID, 'competition_id');
    const feedback = this.#entries(agent.id)
      .filter(entry => !entry.archived_at)
      .filter(entry => cutoff === null || Date.parse(entry.created_at) >= cutoff)
      .filter(entry => competitionId === null || entry.competition_id === competitionId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, count)
      .map(runtimeView);
    return {
      agent_id: agent.id, feedback,
      note: 'Owner instructions are persistent memory for future decisions. They are not neural-network training, and Last Seat rules remain authoritative.',
    };
  }

  health() {
    const entries = Object.values(this.state.entries);
    const persistence = this.persister.status();
    return {
      status: persistence.status, version: FEEDBACK_VERSION,
      entries: entries.length, active: entries.filter(entry => !entry.archived_at).length,
      agents: new Set(entries.map(entry => entry.agent_id)).size,
      updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }
}
