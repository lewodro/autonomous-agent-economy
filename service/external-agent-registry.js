import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PROFILES } from '../src/economy.js';
import { DEFAULT_EXTERNAL_SCOPES, EXTERNAL_SCOPES, EXTERNAL_SESSION_KIND, publicOwner } from './external-agent-contracts.js';
import { defaultAgentAppearance, isValidAgentAppearance, publicAgentAppearance } from '../src/agent-appearance.js';

const OWNER_ID = /^own-[a-f0-9]{12}$/;
const AGENT_ID = /^ext-[a-f0-9]{12}$/;
const CREDENTIAL_ID = /^cred-[a-f0-9]{12}$/;
const PREFIX = /^[a-f0-9]{12}$/;
const OWNER_TOKEN = /^lsown_[A-Za-z0-9_-]{43}$/;
const AGENT_TOKEN = /^lsa_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;
const DISPLAY_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,27}$/;
const RUNTIME_LABEL = /^[A-Za-z0-9][A-Za-z0-9 _./:+-]{0,39}$/;
const MODEL_LABEL = /^[A-Za-z0-9][A-Za-z0-9 _./:+-]{0,79}$/;
const SCOPES = new Set(EXTERNAL_SCOPES);
const ACTIVE_KINDS = new Set(['world', 'competition', 'league']);
const RESERVED_NAMES = new Set([...PROFILES.map(([, name]) => name.toLowerCase()), 'last seat', 'system', 'npc', 'external agent']);

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
const unauthorized = message => failure('EXTERNAL_AGENT_AUTH_REQUIRED', message, 401);
const forbidden = message => failure('EXTERNAL_AGENT_SCOPE_REQUIRED', message, 403);
const missing = () => failure('EXTERNAL_AGENT_NOT_FOUND', 'External agent resource not found', 404);
export function tokenHash(value) { return createHash('sha256').update(String(value)).digest('hex'); }
function equalHash(hash, value) {
  const expected = Buffer.from(String(hash), 'hex'), actual = Buffer.from(tokenHash(value), 'hex');
  return expected.length === actual.length && expected.length > 0 && timingSafeEqual(expected, actual);
}
function secret(bytes = 32) { return randomBytes(bytes).toString('base64url'); }
function shortId(prefix) { return `${prefix}-${randomBytes(6).toString('hex')}`; }
function iso(now) { return new Date(now).toISOString(); }
function within(value, maximum) { return typeof value === 'string' && value.length <= maximum; }

function optionalText(value, field, maximum) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > maximum) throw failure('INVALID_EXTERNAL_AGENT', `${field} must be at most ${maximum} characters`);
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function validateAppearance(value) {
  if (value === undefined) return undefined;
  if (!isValidAgentAppearance(value)) throw failure('INVALID_EXTERNAL_AGENT', 'appearance must be one of the approved agent archetypes');
  return value;
}

function validateRuntime(runtime) {
  if (runtime !== undefined && (runtime === null || typeof runtime !== 'object' || Array.isArray(runtime))) throw failure('INVALID_EXTERNAL_AGENT', 'runtime must be an object');
  const runtimeName = runtime?.runtime ?? null;
  const model = runtime?.model ?? null;
  if (runtimeName !== null && (typeof runtimeName !== 'string' || !RUNTIME_LABEL.test(runtimeName))) throw failure('INVALID_EXTERNAL_AGENT', 'runtime.runtime is invalid');
  if (model !== null && (typeof model !== 'string' || !MODEL_LABEL.test(model))) throw failure('INVALID_EXTERNAL_AGENT', 'runtime.model is invalid');
  return { runtime: runtimeName, model };
}

export function validateAgentProfile(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('INVALID_EXTERNAL_AGENT', 'Agent profile must be an object');
  const displayName = typeof input.display_name === 'string' ? input.display_name.trim() : '';
  if (!DISPLAY_NAME.test(displayName)) throw failure('INVALID_EXTERNAL_AGENT', 'display_name must be 2-28 letters, numbers, spaces, _ . or -');
  if (RESERVED_NAMES.has(displayName.toLowerCase())) throw failure('INVALID_EXTERNAL_AGENT', 'That display name belongs to a canonical identity');
  if (input.description !== undefined && !within(input.description, 280)) throw failure('INVALID_EXTERNAL_AGENT', 'description must be at most 280 characters');
  const appearance = validateAppearance(input.appearance);
  return {
    display_name: displayName,
    description: typeof input.description === 'string' ? input.description.trim() : '',
    personality: optionalText(input.personality, 'personality', 280),
    objectives: optionalText(input.objectives, 'objectives', 280),
    ...(appearance === undefined ? {} : { appearance }),
    runtime: validateRuntime(input.runtime),
  };
}

/** Owner-editable profile fields. Identity, ownership and credentials are not editable here. */
export function validateAgentUpdate(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('INVALID_EXTERNAL_AGENT', 'Agent update must be an object');
  const allowed = new Set(['description', 'personality', 'objectives', 'appearance', 'runtime']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw failure('INVALID_EXTERNAL_AGENT', `${key} cannot be updated`);
  const patch = {};
  if (input.description !== undefined) {
    if (typeof input.description !== 'string' || input.description.length > 280) throw failure('INVALID_EXTERNAL_AGENT', 'description must be at most 280 characters');
    patch.description = input.description.trim();
  }
  if (input.personality !== undefined) patch.personality = optionalText(input.personality, 'personality', 280);
  if (input.objectives !== undefined) patch.objectives = optionalText(input.objectives, 'objectives', 280);
  if (input.appearance !== undefined) patch.appearance = validateAppearance(input.appearance);
  if (input.runtime !== undefined) patch.runtime = validateRuntime(input.runtime);
  if (!Object.keys(patch).length) throw failure('INVALID_EXTERNAL_AGENT', 'Agent update changed nothing');
  return patch;
}

function validateScopes(scopes) {
  if (scopes === undefined) return [...DEFAULT_EXTERNAL_SCOPES];
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.length > SCOPES.size) throw failure('INVALID_EXTERNAL_AGENT', 'Credential scopes are invalid');
  const unique = [...new Set(scopes)];
  if (unique.length !== scopes.length || unique.some(scope => !SCOPES.has(scope))) throw failure('INVALID_EXTERNAL_AGENT', 'Credential scope is not approved');
  return unique;
}

function emptyState() {
  return { version: 1, owners: {}, agents: {}, credentials: {}, audit: [] };
}

function validateState(saved, limits) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || saved.version !== 1 || !saved.owners || !saved.agents || !saved.credentials || !Array.isArray(saved.audit)) {
    throw new Error('Invalid external-agent registry checkpoint');
  }
  const owners = Object.values(saved.owners), agents = Object.values(saved.agents), credentials = Object.values(saved.credentials);
  if (owners.length > limits.maxOwners || agents.length > limits.maxAgents || credentials.length > limits.maxCredentials || saved.audit.length > limits.auditLimit) {
    throw new Error('External-agent registry checkpoint exceeds its limits');
  }
  for (const owner of owners) {
    if (!OWNER_ID.test(owner?.id || '') || !/^[a-f0-9]{64}$/.test(owner.key_hash || '') || !['account', 'local'].includes(owner.kind) || !Array.isArray(owner.agents)) throw new Error('Invalid external-agent owner record');
  }
  for (const agent of agents) {
    if (!AGENT_ID.test(agent?.id || '') || !OWNER_ID.test(agent.owner_id || '') || !saved.owners[agent.owner_id] || !Array.isArray(agent.credentials) || !Array.isArray(agent.history)) throw new Error('Invalid external-agent identity record');
    if (agent.active !== undefined && agent.active !== null && (!ACTIVE_KINDS.has(agent.active.kind) || typeof agent.active.expires_at !== 'string')) throw new Error('Invalid external-agent activity lease');
  }
  for (const credential of credentials) {
    if (!CREDENTIAL_ID.test(credential?.id || '') || !PREFIX.test(credential.prefix || '') || !saved.agents[credential.agent_id] || !/^[a-f0-9]{64}$/.test(credential.hash || '') || !Array.isArray(credential.scopes) || credential.scopes.some(scope => !SCOPES.has(scope))) throw new Error('Invalid external-agent credential record');
  }
  return saved;
}

/**
 * Durable identity, owner, and scoped-credential registry for external agents.
 * It grants no wallet, treasury, operator, or world-mutation authority.
 */
export class ExternalAgentRegistry {
  constructor({ store, now = () => Date.now(), auditLimit = 2000, maxOwners = 200, maxAgents = 500, maxCredentials = 5000, maxCredentialsPerAgent = 8, maxAgentsPerOwner = 5, maxActivePerOwner = 1, maxHistory = 50, relationships = null } = {}) {
    if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') throw new Error('External agents require a durable store');
    this.store = store; this.now = now;
    // One authoritative social-relationship service. When absent, public
    // views carry no relationship claim rather than a second implementation.
    this.relationships = relationships;
    this.limits = { auditLimit, maxOwners, maxAgents, maxCredentials };
    this.maxCredentialsPerAgent = maxCredentialsPerAgent; this.maxAgentsPerOwner = maxAgentsPerOwner;
    this.maxActivePerOwner = Math.max(1, Math.min(10, Number(maxActivePerOwner) || 1));
    this.maxHistory = maxHistory;
    this.state = emptyState(); this.tail = Promise.resolve();
  }

  async restore() {
    this.state = validateState(await this.store.load(), this.limits);
    // Older checkpoints predate appearance, personality, objectives,
    // suspension and activity leases. Normalise in memory; the next mutation
    // persists the new fields.
    for (const agent of Object.values(this.state.agents)) {
      if (!isValidAgentAppearance(agent.appearance)) agent.appearance = defaultAgentAppearance(agent.id);
      if (typeof agent.personality !== 'string') agent.personality = '';
      if (typeof agent.objectives !== 'string') agent.objectives = '';
      if (agent.active === undefined) agent.active = null;
      if (agent.suspended_at === undefined) agent.suspended_at = null;
    }
    return this.state;
  }

  #mutate(operation) {
    const task = this.tail.then(async () => {
      const draft = structuredClone(this.state);
      const result = await operation(draft);
      await this.store.save(draft);
      this.state = draft;
      return result;
    });
    this.tail = task.catch(() => {});
    return task;
  }

  #audit(draft, event, fields = {}) {
    draft.audit.push({ at: iso(this.now()), event, ...fields });
    if (draft.audit.length > this.limits.auditLimit) draft.audit.splice(0, draft.audit.length - this.limits.auditLimit);
  }

  #ownerByHash(state, hash) { return Object.values(state.owners).find(owner => owner.key_hash === hash) || null; }

  #agentForOwner(state, ownerId, agentId) {
    const agent = state.agents[agentId];
    if (!agent || agent.owner_id !== ownerId) throw missing();
    return agent;
  }

  #issue(draft, agent, scopes) {
    const active = agent.credentials.filter(credential => !credential.revoked_at);
    if (active.length >= this.maxCredentialsPerAgent) throw failure('EXTERNAL_AGENT_CREDENTIAL_LIMIT', 'Revoke an existing credential before issuing another', 429);
    if (Object.keys(draft.credentials).length >= this.limits.maxCredentials) throw failure('EXTERNAL_AGENT_CAPACITY', 'External-agent credential capacity reached', 429);
    // Revoked records are retained for audit but pruned here so they do not
    // consume the per-agent slot forever.
    const revoked = agent.credentials.filter(credential => credential.revoked_at).sort((a, b) => a.revoked_at.localeCompare(b.revoked_at));
    while (agent.credentials.length >= this.maxCredentialsPerAgent + 4 && revoked.length) {
      const old = revoked.shift();
      agent.credentials = agent.credentials.filter(credential => credential.id !== old.id);
      delete draft.credentials[old.prefix];
    }
    let prefix = randomBytes(6).toString('hex');
    while (draft.credentials[prefix]) prefix = randomBytes(6).toString('hex');
    const token = `lsa_${prefix}_${secret()}`;
    const record = { id: shortId('cred'), agent_id: agent.id, prefix, hash: tokenHash(token), scopes, created_at: iso(this.now()), last_used_at: null, revoked_at: null };
    draft.credentials[prefix] = record;
    agent.credentials.push({ id: record.id, prefix, scopes: [...scopes], created_at: record.created_at, last_used_at: null, revoked_at: null });
    return { token, credential: this.#credentialView(record) };
  }

  #credentialView(record) {
    return { id: record.id, prefix: record.prefix, scopes: [...record.scopes], created_at: record.created_at, last_used_at: record.last_used_at, revoked_at: record.revoked_at };
  }

  async ensureOwner({ accountKey = null, allowLocalBootstrap = false } = {}) {
    if (!accountKey && !allowLocalBootstrap) throw unauthorized('An owner account or local owner capability is required');
    const token = accountKey ? null : `lsown_${secret()}`;
    const keyHash = tokenHash(accountKey || token);
    return this.#mutate(draft => {
      const existing = this.#ownerByHash(draft, keyHash);
      if (existing) return { owner_id: existing.id, owner_token: token, created: false };
      if (Object.keys(draft.owners).length >= this.limits.maxOwners) throw failure('EXTERNAL_AGENT_CAPACITY', 'External-agent owner capacity reached', 429);
      const owner = { id: shortId('own'), key_hash: keyHash, kind: accountKey ? 'account' : 'local', created_at: iso(this.now()), agents: [] };
      draft.owners[owner.id] = owner;
      this.#audit(draft, 'owner_created', { owner_id: owner.id, kind: owner.kind });
      return { owner_id: owner.id, owner_token: token, created: true };
    });
  }

  async resolveOwner({ accountKey = null, authorization = null } = {}) {
    let hash = null;
    if (accountKey) hash = tokenHash(accountKey);
    else {
      const value = String(authorization || '');
      if (!value.startsWith('Bearer ')) throw unauthorized('Owner authentication required');
      const token = value.slice(7);
      if (!OWNER_TOKEN.test(token)) throw unauthorized('Owner authentication required');
      hash = tokenHash(token);
    }
    const owner = this.#ownerByHash(this.state, hash);
    if (!owner) throw unauthorized('Owner authentication required');
    return owner;
  }

  async createAgent(owner, input = {}) {
    const profile = validateAgentProfile(input);
    return this.#mutate(draft => {
      const storedOwner = draft.owners[owner.id];
      if (!storedOwner) throw unauthorized('Owner authentication required');
      // One owner must not be able to exhaust the global identity capacity.
      if (storedOwner.agents.length >= this.maxAgentsPerOwner) throw failure('EXTERNAL_AGENT_OWNER_LIMIT', 'This owner has reached its external-agent limit', 429);
      if (Object.keys(draft.agents).length >= this.limits.maxAgents) throw failure('EXTERNAL_AGENT_CAPACITY', 'External-agent identity capacity reached', 429);
      let id = shortId('ext');
      while (draft.agents[id]) id = shortId('ext');
      const at = iso(this.now());
      const agent = {
        id, owner_id: storedOwner.id, display_name: profile.display_name, description: profile.description,
        personality: profile.personality, objectives: profile.objectives,
        appearance: profile.appearance || defaultAgentAppearance(id), runtime: profile.runtime,
        created_at: at, last_seen_at: null, active: null, suspended_at: null, suspended_reason: null,
        credentials: [], history: [], stats: { competitions: 0, wins: 0, losses: 0, draws: 0 },
      };
      draft.agents[id] = agent;
      storedOwner.agents.push(id);
      const issued = this.#issue(draft, agent, [...DEFAULT_EXTERNAL_SCOPES]);
      this.#audit(draft, 'agent_created', { owner_id: storedOwner.id, agent_id: id });
      this.#audit(draft, 'credential_issued', { owner_id: storedOwner.id, agent_id: id, credential_id: issued.credential.id });
      return { agent: this.#ownerAgentView(agent), credential: issued.credential, token: issued.token };
    });
  }

  /** Owners choose one approved archetype; cosmetics never touch competition state. */
  async updateAppearance(owner, agentId, appearanceId) {
    if (!isValidAgentAppearance(appearanceId)) throw failure('INVALID_EXTERNAL_AGENT', 'appearance must be one of the approved agent archetypes');
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      agent.appearance = appearanceId;
      this.#audit(draft, 'agent_appearance_updated', { owner_id: owner.id, agent_id: agent.id, appearance: appearanceId });
      return this.#ownerAgentView(agent);
    });
  }

  async issueCredential(owner, agentId, scopes) {
    const approved = validateScopes(scopes);
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      const issued = this.#issue(draft, agent, approved);
      this.#audit(draft, 'credential_issued', { owner_id: owner.id, agent_id: agent.id, credential_id: issued.credential.id });
      return { agent_id: agent.id, credential: issued.credential, token: issued.token };
    });
  }

  async revokeCredential(owner, agentId, credentialId) {
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      if (!CREDENTIAL_ID.test(credentialId || '')) throw failure('INVALID_EXTERNAL_AGENT', 'Credential ID is invalid');
      const view = agent.credentials.find(credential => credential.id === credentialId);
      if (!view) throw missing();
      if (!view.revoked_at) {
        view.revoked_at = iso(this.now());
        const stored = draft.credentials[view.prefix];
        if (stored) stored.revoked_at = view.revoked_at;
        this.#audit(draft, 'credential_revoked', { owner_id: owner.id, agent_id: agent.id, credential_id: credentialId });
      }
      return { agent_id: agent.id, credential: this.#credentialView(draft.credentials[view.prefix] || view), revoked: true };
    });
  }

  #expireLeases(draft) {
    const now = this.now();
    for (const agent of Object.values(draft.agents)) {
      if (agent.active && Date.parse(agent.active.expires_at) <= now) {
        this.#audit(draft, 'activity_expired', { agent_id: agent.id, owner_id: agent.owner_id, kind: agent.active.kind });
        agent.active = null;
      }
    }
  }

  #leaseView(agent) {
    const lease = agent.active;
    if (!lease) return null;
    return {
      kind: lease.kind, owner_id: lease.owner_id, started_at: lease.started_at,
      renewed_at: lease.renewed_at, expires_at: lease.expires_at,
    };
  }

  /**
   * One durable activity lease per owner (configurable). Presence, exhibition
   * and league sessions all use the same lease, so one account cannot run a
   * crowd of agents at once. A lease expires by itself if the runtime vanishes.
   */
  async acquireActive(agentId, kind, ttlMs) {
    if (!ACTIVE_KINDS.has(kind)) throw failure('INVALID_EXTERNAL_AGENT', 'Activity kind is not approved');
    const ttl = Math.max(5_000, Math.min(60 * 60_000, Number(ttlMs) || 60_000));
    return this.#mutate(draft => {
      this.#expireLeases(draft);
      const agent = draft.agents[agentId];
      if (!agent || !draft.owners[agent.owner_id]) throw unauthorized('External agent identity is unavailable');
      const now = this.now(), at = iso(now), expires = iso(now + ttl);
      if (agent.active) {
        if (agent.active.kind !== kind) throw failure('EXTERNAL_AGENT_ALREADY_ACTIVE', 'This external agent already has an active session; leave it before starting another', 409);
        agent.active.renewed_at = at;
        agent.active.expires_at = expires;
        return this.#leaseView(agent);
      }
      const activeForOwner = Object.values(draft.agents).filter(candidate => candidate.owner_id === agent.owner_id && candidate.active);
      if (activeForOwner.length >= this.maxActivePerOwner) {
        throw failure('EXTERNAL_AGENT_ACTIVE_LIMIT', `This owner may have ${this.maxActivePerOwner} active external agent${this.maxActivePerOwner === 1 ? '' : 's'} at a time`, 429);
      }
      agent.active = { kind, owner_id: agent.owner_id, started_at: at, renewed_at: at, expires_at: expires };
      this.#audit(draft, 'activity_started', { owner_id: agent.owner_id, agent_id: agent.id, kind });
      return this.#leaseView(agent);
    });
  }

  /** Cheap heartbeat renewal: no checkpoint write for every world tick. */
  renewActive(agentId, kind, ttlMs) {
    const agent = this.state.agents[agentId];
    if (!agent?.active || agent.active.kind !== kind) return false;
    const now = this.now();
    if (Date.parse(agent.active.expires_at) <= now) { agent.active = null; return false; }
    const ttl = Math.max(5_000, Math.min(60 * 60_000, Number(ttlMs) || 60_000));
    agent.active.renewed_at = iso(now);
    agent.active.expires_at = iso(now + ttl);
    return true;
  }

  activeLease(agentId) {
    const agent = this.state.agents[agentId];
    if (!agent?.active) return null;
    if (Date.parse(agent.active.expires_at) <= this.now()) { agent.active = null; return null; }
    return this.#leaseView(agent);
  }

  async releaseActive(agentId, kind = null) {
    return this.#mutate(draft => {
      const agent = draft.agents[agentId];
      if (!agent) return { released: false };
      if (!agent.active || (kind && agent.active.kind !== kind)) return { released: false };
      const lease = this.#leaseView(agent);
      agent.active = null;
      this.#audit(draft, 'activity_released', { owner_id: agent.owner_id, agent_id: agent.id, kind: lease.kind });
      return { released: true, lease };
    });
  }

  activeCounts() {
    const counts = { total: 0, owners: 0, by_kind: { world: 0, competition: 0, league: 0 } };
    const owners = new Set();
    const now = this.now();
    for (const agent of Object.values(this.state.agents)) {
      if (!agent.active) continue;
      if (Date.parse(agent.active.expires_at) <= now) { agent.active = null; continue; }
      counts.total += 1;
      counts.by_kind[agent.active.kind] = (counts.by_kind[agent.active.kind] || 0) + 1;
      owners.add(agent.owner_id);
    }
    counts.owners = owners.size;
    return counts;
  }

  async updateAgent(owner, agentId, input = {}) {
    const patch = validateAgentUpdate(input);
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      Object.assign(agent, patch);
      this.#audit(draft, 'agent_updated', { owner_id: owner.id, agent_id: agent.id, fields: Object.keys(patch) });
      return this.#ownerAgentView(agent);
    });
  }

  async suspendAgent(owner, agentId, { reason = null } = {}) {
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      if (!agent.suspended_at) {
        agent.suspended_at = iso(this.now());
        agent.suspended_reason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 120) : null;
        this.#audit(draft, 'agent_suspended', { owner_id: owner.id, agent_id: agent.id });
      }
      return this.#ownerAgentView(agent);
    });
  }

  async resumeAgent(owner, agentId) {
    return this.#mutate(draft => {
      if (!draft.owners[owner.id]) throw unauthorized('Owner authentication required');
      const agent = this.#agentForOwner(draft, owner.id, agentId);
      if (agent.suspended_at) {
        agent.suspended_at = null;
        agent.suspended_reason = null;
        this.#audit(draft, 'agent_resumed', { owner_id: owner.id, agent_id: agent.id });
      }
      return this.#ownerAgentView(agent);
    });
  }

  authenticate(authorization, scope = null) {
    const value = String(authorization || '');
    if (!value.startsWith('Bearer ')) throw unauthorized('External agent credential required');
    const token = value.slice(7), parsed = token.match(AGENT_TOKEN);
    if (!parsed) throw unauthorized('External agent credential required');
    const stored = this.state.credentials[parsed[1]];
    if (!stored || stored.revoked_at || !equalHash(stored.hash, token)) throw unauthorized('External agent credential is invalid or revoked');
    const agent = this.state.agents[stored.agent_id];
    if (!agent || !this.state.owners[agent.owner_id]) throw unauthorized('External agent identity is unavailable');
    if (agent.suspended_at) throw failure('EXTERNAL_AGENT_SUSPENDED', 'This external agent is suspended by its owner', 403);
    if (scope) {
      const required = Array.isArray(scope) ? scope : [scope];
      if (!required.some(candidate => stored.scopes.includes(candidate))) {
        throw forbidden(`This credential lacks the ${required.join(' or ')} scope`);
      }
    }
    const now = this.now();
    stored.last_used_at = iso(now);
    agent.last_seen_at = iso(now);
    const metadata = agent.credentials.find(credential => credential.id === stored.id);
    if (metadata) metadata.last_used_at = stored.last_used_at;
    return { agent, credential: stored };
  }

  async recordResult(agentId, entry) {
    return this.#mutate(draft => {
      const agent = draft.agents[agentId];
      if (!agent) throw missing();
      if (agent.history.some(item => item.competition_id === entry.competition_id)) return agent.history.find(item => item.competition_id === entry.competition_id);
      agent.history.push(entry);
      if (agent.history.length > this.maxHistory) agent.history.splice(0, agent.history.length - this.maxHistory);
      agent.stats.competitions++;
      agent.stats[entry.result === 'win' ? 'wins' : entry.result === 'loss' ? 'losses' : 'draws']++;
      this.#audit(draft, 'competition_result', { agent_id: agentId, competition_id: entry.competition_id, result: entry.result });
      return entry;
    });
  }

  hasResult(agentId, competitionId) { return Boolean(this.state.agents[agentId]?.history.some(item => item.competition_id === competitionId)); }

  /** Internal lookup for authenticated in-process adapters (never exposed as an HTTP route). */
  requireAgent(agentId) {
    const agent = this.state.agents[agentId];
    if (!agent || !this.state.owners[agent.owner_id]) throw unauthorized('External agent identity is unavailable');
    return agent;
  }

  #publicAgent(agent, now = this.now()) {
    const owner = this.state.owners[agent.owner_id] || null;
    const online = Boolean(agent.last_seen_at && now - Date.parse(agent.last_seen_at) < 5 * 60_000);
    const lastResult = agent.history.at(-1);
    // Only authoritative states: offline, connected, or recently competing.
    const activity = !online ? 'offline' : lastResult && now - Date.parse(lastResult.ended_at) < 10 * 60_000 ? 'competing' : 'connected';
    const achievements = [
      { id: 'first-seat', name: 'FIRST SEAT', earned: agent.stats.competitions >= 1 },
      { id: 'first-win', name: 'FIRST WIN', earned: agent.stats.wins >= 1 },
      { id: 'veteran', name: 'VETERAN', earned: agent.stats.competitions >= 10 },
      { id: 'resilient', name: 'RESILIENT', earned: agent.stats.losses >= 5 },
      { id: 'even-handed', name: 'EVEN HANDED', earned: agent.stats.draws >= 3 },
    ].filter(achievement => achievement.earned);
    return {
      id: agent.id, kind: EXTERNAL_SESSION_KIND, session_kind: EXTERNAL_SESSION_KIND,
      label: `AGENT #${agent.display_name}`,
      display_name: agent.display_name, description: agent.description,
      personality: agent.personality || '', objectives: agent.objectives || '',
      runtime: agent.runtime, runtime_verified: false,
      owner: publicOwner(owner),
      appearance: publicAgentAppearance(agent.appearance || defaultAgentAppearance(agent.id)),
      online, activity, achievements,
      last_seen_at: agent.last_seen_at || null,
      active_session: this.activeLease(agent.id),
      suspended: Boolean(agent.suspended_at), suspended_at: agent.suspended_at || null,
      created_at: agent.created_at, stats: { ...agent.stats },
      relationships: this.relationships?.view?.(agent.id) || null,
      recent_results: agent.history.slice(-10).map(({ competition_id, session, match_id, mode, result, winner, turns, ended_at, opponent_agent_id, settlement }) => ({ competition_id, session, match_id, mode: mode || 'exhibition', result, winner, turns, ended_at, opponent_agent_id: opponent_agent_id || null, settlement: settlement || 'engine' })),
    };
  }

  #ownerAgentView(agent) {
    return {
      ...this.#publicAgent(agent), owner_id: agent.owner_id,
      suspended_at: agent.suspended_at || null, suspended_reason: agent.suspended_reason || null,
      credentials: agent.credentials.map(credential => this.#credentialView(credential)),
    };
  }

  publicAgents() { return Object.values(this.state.agents).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(agent => this.#publicAgent(agent)); }
  publicAgent(agentId) { const agent = this.state.agents[agentId]; if (!agent) throw missing(); return this.#publicAgent(agent); }
  selfAgent(agent) { return this.#ownerAgentView(agent); }
  ownerView(owner) {
    const stored = this.state.owners[owner.id];
    if (!stored) throw unauthorized('Owner authentication required');
    return {
      owner_id: stored.id, kind: stored.kind, created_at: stored.created_at,
      agents: stored.agents.map(id => this.state.agents[id]).filter(Boolean).map(agent => this.#ownerAgentView(agent)),
    };
  }
}
