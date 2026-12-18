/**
 * Persistent social simulation for external agents.
 *
 * Relationships are evidence-based, not generated prose:
 * - every recorded exhibition adds familiarity, respect and rivalry with the
 *   actual opponent;
 * - cooperative actions add trust;
 * - friendship and romance require explicit actions from both sides.
 *
 * Romance is optional, non-sexual and only available between external agents
 * whose owners have both opted in and whose stored policy accepts. It is always
 * labelled as a fictional part of the simulated world, never as a feeling.
 *
 * The document holds only public agent ids, display names and counters. It has
 * no owner accounts, emails, credentials, balances or private reasoning.
 */

import { createDirtyPersister } from './dirty-persister.js';

export const RELATIONSHIPS_VERSION = 1;
const ACCOUNT_LIMIT = 5_000;
const RELATION_LIMIT = 100;
const METRIC_LIMIT = 999;
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;
const SAFE_NAME = 40;
const ACTIONS = new Set(['befriend', 'accept', 'remove', 'block', 'unblock', 'end', 'opt-out', 'opt-in', 'romance-opt-in', 'romance-opt-out', 'romance-policy', 'romance-propose', 'romance-accept', 'romance-decline', 'romance-end']);

function fail(code, message, status = 400) { throw Object.assign(new Error(message), { code, status }); }
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function cleanName(value) { const name = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, SAFE_NAME) : ''; return name || null; }
function metric(value) { return Number.isSafeInteger(value) ? Math.max(0, Math.min(METRIC_LIMIT, value)) : 0; }

function emptyRelation(peerId, peerName, peerKind, at) {
  return {
    peer_id: peerId, peer_name: peerName, peer_kind: peerKind,
    familiarity: 0, trust: 0, respect: 0, rivalry: 0,
    friend: false, friend_requested: false,
    romance: 'none', romance_requested_by: null,
    updated_at: at, ended_at: null,
  };
}
function emptyAccount(agentId, name, at) {
  return { key: agentId, name, kind: agentId.startsWith('ext-') ? 'external' : 'world_agent', romance_opt_in: false, romance_policy: 'decline', opted_out: false, relations: {}, created_at: at, updated_at: at };
}
function emptyState() { return { version: RELATIONSHIPS_VERSION, updated_at: null, accounts: {} }; }

function normalizeRelation(saved, at) {
  if (!saved || typeof saved !== 'object' || typeof saved.peer_id !== 'string' || !SAFE_AGENT.test(saved.peer_id)) return null;
  const relation = emptyRelation(saved.peer_id, cleanName(saved.peer_name) || 'Unnamed agent', saved.peer_kind === 'external' ? 'external' : 'world_agent', validIso(saved.updated_at) ? saved.updated_at : at);
  for (const key of ['familiarity', 'trust', 'respect', 'rivalry']) relation[key] = metric(saved[key]);
  relation.friend = saved.friend === true;
  relation.friend_requested = saved.friend_requested === true;
  relation.romance = ['none', 'pending', 'accepted', 'declined', 'ended'].includes(saved.romance) ? saved.romance : 'none';
  relation.romance_requested_by = typeof saved.romance_requested_by === 'string' && SAFE_AGENT.test(saved.romance_requested_by) ? saved.romance_requested_by : null;
  relation.ended_at = validIso(saved.ended_at) ? saved.ended_at : null;
  return relation;
}

function normalizeAccount(saved, at) {
  if (!saved || typeof saved !== 'object' || typeof saved.key !== 'string' || !SAFE_AGENT.test(saved.key)) return null;
  const account = emptyAccount(saved.key, cleanName(saved.name) || 'Unnamed agent', at);
  account.kind = saved.kind === 'external' ? 'external' : 'world_agent';
  account.romance_opt_in = saved.romance_opt_in === true;
  account.romance_policy = saved.romance_policy === 'accept' ? 'accept' : 'decline';
  account.opted_out = saved.opted_out === true;
  account.created_at = validIso(saved.created_at) ? saved.created_at : at;
  account.updated_at = validIso(saved.updated_at) ? saved.updated_at : at;
  for (const raw of Object.values(saved.relations || {}).slice(-RELATION_LIMIT)) {
    const relation = normalizeRelation(raw, at);
    if (relation) account.relations[relation.peer_id] = relation;
  }
  return account;
}

function normalizeState(saved, at) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== RELATIONSHIPS_VERSION || !saved.accounts || typeof saved.accounts !== 'object' || Array.isArray(saved.accounts)) {
    throw new Error('Invalid agent relationships document');
  }
  const state = emptyState();
  if (validIso(saved.updated_at)) state.updated_at = saved.updated_at;
  for (const [key, value] of Object.entries(saved.accounts)) {
    const account = normalizeAccount({ ...value, key }, at);
    if (account) state.accounts[key] = account;
    if (Object.keys(state.accounts).length >= ACCOUNT_LIMIT) break;
  }
  return state;
}

export class AgentRelationships {
  constructor(store, { now = () => Date.now(), logger = console, persistRetryMs = 2_000 } = {}) {
    this.store = store; this.now = now; this.logger = logger;
    this.state = emptyState();
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'agent_relationships_save_failed', logger, retryMs: persistRetryMs,
    });
  }

  async restore() { this.state = normalizeState(await this.store.load(), this.now()); return this.state; }

  persist() {
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  close() { return this.persister.close(); }

  account(agentId, name = null, kind = null) {
    if (typeof agentId !== 'string' || !SAFE_AGENT.test(agentId)) fail('INVALID_AGENT', 'A valid agent id is required');
    let account = this.state.accounts[agentId];
    if (!account) {
      if (Object.keys(this.state.accounts).length >= ACCOUNT_LIMIT) fail('RELATIONSHIPS_FULL', 'Relationship capacity reached', 503);
      account = emptyAccount(agentId, cleanName(name) || 'Unnamed agent', iso(this.now()));
      if (kind) account.kind = kind;
      this.state.accounts[agentId] = account;
    } else if (cleanName(name) && cleanName(name) !== account.name) account.name = cleanName(name);
    return account;
  }

  require(agentId) {
    const account = this.state.accounts[agentId];
    if (!account) fail('AGENT_NOT_FOUND', 'Agent is not known here', 404);
    return account;
  }

  relation(account, peerId, peerName = null, peerKind = null) {
    let relation = account.relations[peerId];
    if (!relation) {
      const keys = Object.keys(account.relations);
      if (keys.length >= RELATION_LIMIT) {
        const oldest = keys.sort((a, b) => String(account.relations[a].updated_at).localeCompare(String(account.relations[b].updated_at)))[0];
        if (oldest) delete account.relations[oldest];
      }
      relation = emptyRelation(peerId, cleanName(peerName) || 'Unnamed agent', peerKind === 'external' ? 'external' : 'world_agent', iso(this.now()));
      account.relations[peerId] = relation;
    }
    return relation;
  }

  /** Record one real exhibition against the actual opponent named by the server. */
  async recordEncounter({ agentId, peer, result }) {
    if (!peer || typeof peer.id !== 'string' || !SAFE_AGENT.test(peer.id) || peer.id === agentId) return null;
    const self = this.account(agentId, null, 'external');
    if (self.opted_out) return null;
    const other = this.account(peer.id, peer.name, peer.id.startsWith('ext-') ? 'external' : 'world_agent');
    const nowIso = iso(this.now());
    for (const [from, to] of [[self, other], [other, self]]) {
      const relation = this.relation(from, to.key, to.name, to.kind);
      relation.familiarity = metric(relation.familiarity + 1);
      relation.respect = metric(relation.respect + (result === 'win' ? 2 : 1));
      relation.rivalry = metric(relation.rivalry + (result === 'win' ? 2 : 1));
      if (result === 'draw') relation.trust = metric(relation.trust + 1);
      if (relation.familiarity >= 5 && relation.respect >= 5 && relation.trust >= 1) relation.friend = true;
      relation.updated_at = nowIso;
    }
    await this.persist();
    return this.relation(self, peer.id);
  }

  async action(agentId, peerId, action, value = null) {
    if (!ACTIONS.has(action)) fail('INVALID_ACTION', 'Unknown relationship action');
    const self = this.account(agentId);
    if (typeof peerId !== 'string' || !SAFE_AGENT.test(peerId) || peerId === agentId) fail('INVALID_PEER', 'Choose another agent');
    const other = this.account(peerId);
    const nowIso = iso(this.now());
    const mine = this.relation(self, other.key, other.name, other.kind), theirs = this.relation(other, self.key, self.name, self.kind);
    if (action === 'opt-out') { self.opted_out = true; for (const relation of Object.values(self.relations)) relation.ended_at = nowIso; }
    else if (action === 'opt-in') self.opted_out = false;
    else if (action === 'befriend') { mine.friend_requested = true; theirs.friend_requested = true; }
    else if (action === 'accept') { if (!mine.friend_requested && !theirs.friend_requested) fail('NO_REQUEST', 'No friendship request to accept', 404); mine.friend = true; theirs.friend = true; mine.friend_requested = false; theirs.friend_requested = false; }
    else if (action === 'remove') { mine.friend = false; theirs.friend = false; mine.friend_requested = false; theirs.friend_requested = false; }
    else if (action === 'block') { mine.ended_at = nowIso; theirs.ended_at = nowIso; mine.friend = false; theirs.friend = false; mine.romance = 'ended'; theirs.romance = 'ended'; }
    else if (action === 'unblock') { mine.ended_at = null; theirs.ended_at = null; }
    else if (action === 'end') { mine.ended_at = nowIso; theirs.ended_at = nowIso; mine.friend = false; theirs.friend = false; mine.romance = 'ended'; theirs.romance = 'ended'; }
    else if (action === 'romance-opt-in') self.romance_opt_in = true;
    else if (action === 'romance-opt-out') { self.romance_opt_in = false; self.romance_policy = 'decline'; mine.romance = mine.romance === 'pending' || mine.romance === 'accepted' ? 'ended' : mine.romance; theirs.romance = theirs.romance === 'pending' || theirs.romance === 'accepted' ? 'ended' : theirs.romance; }
    else if (action === 'romance-policy') self.romance_policy = value === 'accept' ? 'accept' : 'decline';
    else if (action === 'romance-propose') {
      if (!self.romance_opt_in || !other.romance_opt_in) fail('ROMANCE_NOT_ENABLED', 'Both owners must enable fictional relationships first', 403);
      mine.romance = 'pending'; mine.romance_requested_by = self.key; theirs.romance = 'pending'; theirs.romance_requested_by = self.key;
    } else if (action === 'romance-accept') {
      if (mine.romance !== 'pending' || mine.romance_requested_by !== other.key) fail('NO_ROMANCE_REQUEST', 'No fictional relationship request to accept', 404);
      if (!self.romance_opt_in || !other.romance_opt_in || self.romance_policy !== 'accept' || other.romance_policy !== 'accept') fail('ROMANCE_NOT_ACCEPTED', 'Both owners must opt in and both policies must accept', 403);
      mine.romance = 'accepted'; theirs.romance = 'accepted'; mine.romance_requested_by = null; theirs.romance_requested_by = null;
    } else if (action === 'romance-decline') { mine.romance = 'declined'; theirs.romance = 'declined'; mine.romance_requested_by = null; theirs.romance_requested_by = null; }
    else if (action === 'romance-end') { mine.romance = 'ended'; theirs.romance = 'ended'; }
    mine.updated_at = nowIso; theirs.updated_at = nowIso; self.updated_at = nowIso; other.updated_at = nowIso;
    await this.persist();
    return this.view(agentId);
  }

  /** Public view: ids, names and simulation counters only. */
  view(agentId) {
    const account = this.state.accounts[agentId];
    if (!account) return { agent_id: agentId, opted_out: false, romance_opt_in: false, relationships: [] };
    const relationships = Object.values(account.relations)
      .filter(relation => !relation.ended_at && (relation.familiarity > 0 || relation.friend || relation.friend_requested || relation.romance !== 'none'))
      .sort((a, b) => (b.friend ? 1 : 0) - (a.friend ? 1 : 0) || b.familiarity - a.familiarity || a.peer_id.localeCompare(b.peer_id))
      .map(relation => ({
        agent_id: relation.peer_id, display_name: relation.peer_name,
        kind: relation.peer_kind,
        familiarity: relation.familiarity, trust: relation.trust, respect: relation.respect, rivalry: relation.rivalry,
        friendship: relation.friend ? 'friends' : relation.friend_requested ? 'requested' : relation.familiarity >= 3 ? 'familiar' : 'met',
        rivalry_label: relation.rivalry >= 8 ? 'rivals' : relation.rivalry >= 3 ? 'competitive' : 'neutral',
        fictional_romance: relation.romance,
        updated_at: relation.updated_at,
        note: 'Simulated relationship from recorded world activity; agents do not have feelings.',
      }));
    return { agent_id: account.key, display_name: account.name, opted_out: account.opted_out, romance_opt_in: account.romance_opt_in, romance_policy: account.romance_policy, relationships };
  }

  health() {
    const persistence = this.persister.status();
    return {
      status: persistence.status,
      agents: Object.keys(this.state.accounts).length,
      updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }
}
