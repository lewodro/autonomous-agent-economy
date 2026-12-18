/**
 * Social World: authenticated chat, friends, blocks, reports and moderation.
 *
 * The service is deliberately separate from the farm/economy document. It
 * stores no balances, wallets, payouts or signing material. Account keys are
 * used only as internal indexes; every public projection exposes the hashed
 * `player_…` reference that leaderboards and progress already use.
 *
 * Chat is bounded twice: by count and by age. Nearby messages carry a position
 * so they can be filtered by distance and shown as speech bubbles, but they
 * expire quickly. Guests may read; only signed-in accounts may write.
 */

import { createHash, randomUUID } from 'node:crypto';
import { playerRef } from './gameplay-progress.js';
import { createDirtyPersister } from './dirty-persister.js';

export const SOCIAL_VERSION = 1;
export const CHAT_MAX_LENGTH = 240;
export const CHAT_CHANNELS = Object.freeze(['global', 'nearby']);
export const NEARBY_CHAT_RADIUS = 460;
export const GLOBAL_HISTORY_LIMIT = 300;
export const NEARBY_HISTORY_LIMIT = 200;
export const GLOBAL_MESSAGE_TTL_MS = 24 * 60 * 60 * 1_000;
export const NEARBY_MESSAGE_TTL_MS = 2 * 60 * 60 * 1_000;
export const REPORT_REASONS = Object.freeze(['spam', 'harassment', 'impersonation', 'other']);
const ACCOUNT_LIMIT = 50_000;
const REPORT_LIMIT = 500;
const HISTORY_PAGE = 60;
const SAFE_ACCOUNT = /^clerk:[A-Za-z0-9_-]{1,128}$/;
const SAFE_REF = /^player_[a-f0-9]{16}$/;
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;
const SAFE_MESSAGE_ID = /^msg_[a-f0-9-]{36}$/;
const SAFE_REPORT_ID = /^rep_[a-f0-9-]{36}$/;
const SAFE_NONCE = /^[A-Za-z0-9_-]{8,64}$/;
const NAME_LIMIT = 40;
const MIN_MESSAGE_INTERVAL_MS = 1_200;
const BURST_WINDOW_MS = 10_000;
const BURST_LIMIT = 5;
const MINUTE_WINDOW_MS = 60_000;
const MINUTE_LIMIT = 20;
const DUPLICATE_WINDOW_MS = 30_000;
const NPC_ANNOUNCEMENT_COOLDOWN_MS = 3 * 60_000;

function fail(code, message, status = 400) {
  throw Object.assign(new Error(message), { code, status });
}
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function iso(ms) {
  return new Date(ms).toISOString();
}
function validIso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/**
 * Removes control characters, zero-width and bidirectional override marks,
 * collapses whitespace and caps the length. Rendering always uses textContent,
 * so this is defence in depth rather than the only protection.
 */
export function sanitizeChatText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX_LENGTH);
}

export function publicDisplayName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
  return name || null;
}

function emptyAccount(key, name, nowMs) {
  return {
    key,
    ref: playerRef(key),
    display_name: publicDisplayName(name) || `Visitor ${playerRef(key).slice(-4).toUpperCase()}`,
    created_at: iso(nowMs),
    updated_at: iso(nowMs),
    friends: {},
    incoming: {},
    outgoing: {},
    blocked: {},
    muted: {},
    settings: { share_activity: true, show_online: true },
    last_read: { global: null, nearby: null },
    timeout_until: null,
    timeout_reason: null,
  };
}
function emptyState() {
  return { version: SOCIAL_VERSION, updated_at: null, next_seq: 1, messages: [], reports: [], accounts: {} };
}

function normalizeMessage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.id !== 'string' || !SAFE_MESSAGE_ID.test(value.id)) return null;
  if (!CHAT_CHANNELS.includes(value.channel) || !validIso(value.at)) return null;
  const text = sanitizeChatText(value.text);
  if (!text) return null;
  const speaker = value.speaker === 'npc' ? 'npc' : 'player';
  const senderKey = speaker === 'player' && typeof value.sender_key === 'string' && SAFE_ACCOUNT.test(value.sender_key) ? value.sender_key : null;
  if (speaker === 'player' && !senderKey) return null;
  const position = value.position && Number.isFinite(value.position.x) && Number.isFinite(value.position.y)
    ? { x: Math.round(value.position.x * 10) / 10, y: Math.round(value.position.y * 10) / 10 }
    : null;
  return {
    id: value.id,
    seq: safeCount(value.seq),
    channel: value.channel,
    speaker,
    sender_key: senderKey,
    sender_ref: senderKey ? playerRef(senderKey) : null,
    sender_name: speaker === 'npc' ? publicDisplayName(value.sender_name) : publicDisplayName(value.sender_name) || 'Visitor',
    agent_id: speaker === 'npc' && typeof value.agent_id === 'string' && SAFE_AGENT.test(value.agent_id) ? value.agent_id : null,
    presence_id: typeof value.presence_id === 'string' && value.presence_id.length <= 80 ? value.presence_id : null,
    position,
    text,
    at: value.at,
    nonce: typeof value.nonce === 'string' && SAFE_NONCE.test(value.nonce) ? value.nonce : null,
  };
}

function normalizeKeyMap(value, nowMs) {
  const result = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [key, entry] of Object.entries(value)) {
    if (!SAFE_ACCOUNT.test(key)) continue;
    const at = validIso(entry?.at) ? entry.at : iso(nowMs);
    result[key] = { at };
  }
  return result;
}

function normalizeAccount(saved, nowMs) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !SAFE_ACCOUNT.test(saved.key)) return null;
  const account = emptyAccount(saved.key, saved.display_name, nowMs);
  if (validIso(saved.created_at)) account.created_at = saved.created_at;
  if (validIso(saved.updated_at)) account.updated_at = saved.updated_at;
  account.friends = normalizeKeyMap(saved.friends, nowMs);
  account.incoming = normalizeKeyMap(saved.incoming, nowMs);
  account.outgoing = normalizeKeyMap(saved.outgoing, nowMs);
  account.blocked = normalizeKeyMap(saved.blocked, nowMs);
  account.muted = normalizeKeyMap(saved.muted, nowMs);
  account.settings = {
    share_activity: saved.settings?.share_activity !== false,
    show_online: saved.settings?.show_online !== false,
  };
  for (const channel of CHAT_CHANNELS) {
    const id = saved.last_read?.[channel];
    if (typeof id === 'string' && SAFE_MESSAGE_ID.test(id)) account.last_read[channel] = id;
  }
  if (validIso(saved.timeout_until)) account.timeout_until = saved.timeout_until;
  if (typeof saved.timeout_reason === 'string') account.timeout_reason = saved.timeout_reason.slice(0, 120);
  return account;
}

function normalizeReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.id !== 'string' || !SAFE_REPORT_ID.test(value.id)) return null;
  if (!SAFE_ACCOUNT.test(value.reporter_key) || !SAFE_ACCOUNT.test(value.target_key)) return null;
  if (!validIso(value.at)) return null;
  return {
    id: value.id,
    reporter_key: value.reporter_key,
    target_key: value.target_key,
    message_id: typeof value.message_id === 'string' && SAFE_MESSAGE_ID.test(value.message_id) ? value.message_id : null,
    reason: REPORT_REASONS.includes(value.reason) ? value.reason : 'other',
    note: sanitizeChatText(value.note || '').slice(0, 160) || null,
    status: value.status === 'resolved' ? 'resolved' : 'open',
    at: value.at,
  };
}

function normalizeState(saved, nowMs) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== SOCIAL_VERSION
    || !Array.isArray(saved.messages) || !saved.accounts || typeof saved.accounts !== 'object' || Array.isArray(saved.accounts)) {
    throw new Error('Invalid social world document');
  }
  const state = emptyState();
  state.next_seq = Math.max(1, safeCount(saved.next_seq) || 1);
  if (validIso(saved.updated_at)) state.updated_at = saved.updated_at;
  const cutoff = { global: nowMs - GLOBAL_MESSAGE_TTL_MS, nearby: nowMs - NEARBY_MESSAGE_TTL_MS };
  for (const raw of saved.messages.slice(-(GLOBAL_HISTORY_LIMIT + NEARBY_HISTORY_LIMIT))) {
    const message = normalizeMessage(raw);
    if (message && Date.parse(message.at) >= cutoff[message.channel]) state.messages.push(message);
  }
  for (const raw of Array.isArray(saved.reports) ? saved.reports.slice(-REPORT_LIMIT) : []) {
    const report = normalizeReport(raw);
    if (report) state.reports.push(report);
  }
  for (const [key, value] of Object.entries(saved.accounts)) {
    const account = normalizeAccount({ ...value, key }, nowMs);
    if (account) state.accounts[key] = account;
    if (Object.keys(state.accounts).length >= ACCOUNT_LIMIT) break;
  }
  return state;
}

function publicMessage(message, viewerKey, accountOf) {
  const viewer = viewerKey ? accountOf(viewerKey) : null;
  const mine = Boolean(viewer && message.sender_key === viewer.key);
  return {
    id: message.id,
    seq: message.seq,
    channel: message.channel,
    speaker: message.speaker,
    sender: message.speaker === 'player' ? { ref: message.sender_ref, name: message.sender_name } : null,
    agent_id: message.agent_id,
    presence_id: message.presence_id,
    position: message.channel === 'nearby' ? message.position : null,
    text: message.text,
    at: message.at,
    mine,
  };
}

export class SocialWorld {
  constructor(store, { now = () => Date.now(), logger = console, nearbyRadius = NEARBY_CHAT_RADIUS, persistRetryMs = 2_000 } = {}) {
    if (!Number.isFinite(nearbyRadius) || nearbyRadius < 64) throw new Error('Social chat requires a positive nearby radius');
    this.store = store;
    this.now = now;
    this.logger = logger;
    this.nearbyRadius = nearbyRadius;
    this.state = emptyState();
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'social_world_save_failed', logger, retryMs: persistRetryMs,
    });
    this.rate = new Map();
    this.lastNpcAnnouncementAt = 0;
  }

  async restore() {
    this.state = normalizeState(await this.store.load(), this.now());
    return this.state;
  }

  persist() {
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  close() {
    return this.persister.close();
  }

  /** Register or refresh the public identity for a signed-in account. */
  account(key, name = null) {
    if (typeof key !== 'string' || !SAFE_ACCOUNT.test(key)) fail('SIGN_IN_REQUIRED', 'A signed-in account is required', 401);
    let account = this.state.accounts[key];
    if (!account) {
      if (Object.keys(this.state.accounts).length >= ACCOUNT_LIMIT) fail('SOCIAL_FULL', 'Social account limit reached', 503);
      account = emptyAccount(key, name, this.now());
      this.state.accounts[key] = account;
    } else {
      const next = publicDisplayName(name);
      if (next && next !== account.display_name) { account.display_name = next; account.updated_at = iso(this.now()); }
    }
    return account;
  }

  resolveRef(ref) {
    if (typeof ref !== 'string' || !SAFE_REF.test(ref)) return null;
    for (const account of Object.values(this.state.accounts)) if (account.ref === ref) return account;
    return null;
  }

  messageView(accountKey, message) {
    return publicMessage(message, accountKey, key => this.state.accounts[key]);
  }

  nameOf(key) {
    return this.state.accounts[key]?.display_name || 'Visitor';
  }

  isBlocked(a, b) {
    if (!a || !b) return false;
    const left = this.state.accounts[a], right = this.state.accounts[b];
    return Boolean(left?.blocked?.[b] || right?.blocked?.[a]);
  }

  isMuted(viewerKey, senderKey) {
    if (!viewerKey || !senderKey) return false;
    return Boolean(this.state.accounts[viewerKey]?.muted?.[senderKey]);
  }

  isTimedOut(account) {
    return Boolean(account.timeout_until && Date.parse(account.timeout_until) > this.now());
  }

  rateLimit(key, text) {
    const nowMs = this.now();
    const entry = this.rate.get(key) || { times: [], lastAt: 0, lastText: null, lastTextAt: 0 };
    const times = entry.times.filter(at => nowMs - at < MINUTE_WINDOW_MS);
    if (nowMs - entry.lastAt < MIN_MESSAGE_INTERVAL_MS) fail('CHAT_RATE_LIMITED', 'You are sending messages too quickly', 429);
    if (times.filter(at => nowMs - at < BURST_WINDOW_MS).length >= BURST_LIMIT) fail('CHAT_RATE_LIMITED', 'You are sending messages too quickly', 429);
    if (times.length >= MINUTE_LIMIT) fail('CHAT_RATE_LIMITED', 'Chat is limited to 20 messages per minute', 429);
    if (entry.lastText === text && nowMs - entry.lastTextAt < DUPLICATE_WINDOW_MS) fail('CHAT_DUPLICATE', 'That message was just sent', 409);
    entry.times = [...times, nowMs];
    entry.lastAt = nowMs;
    entry.lastText = text;
    entry.lastTextAt = nowMs;
    this.rate.set(key, entry);
    if (this.rate.size > ACCOUNT_LIMIT) this.rate.clear();
  }

  /** Append one bounded message and publish it to live listeners. */
  async append(message) {
    this.state.messages.push(message);
    this.state.next_seq = Math.max(this.state.next_seq, message.seq + 1);
    this.pruneMessages();
    await this.persist();
    return message;
  }

  pruneMessages() {
    const nowMs = this.now();
    const cutoff = { global: nowMs - GLOBAL_MESSAGE_TTL_MS, nearby: nowMs - NEARBY_MESSAGE_TTL_MS };
    const kept = this.state.messages.filter(message => Date.parse(message.at) >= cutoff[message.channel]);
    const byChannel = { global: 0, nearby: 0 };
    const limit = { global: GLOBAL_HISTORY_LIMIT, nearby: NEARBY_HISTORY_LIMIT };
    for (let index = kept.length - 1; index >= 0; index -= 1) {
      const channel = kept[index].channel;
      byChannel[channel] += 1;
      if (byChannel[channel] > limit[channel]) kept.splice(index, 1);
    }
    this.state.messages = kept;
  }

  async send({ accountKey, displayName = null, presenceId = null, position = null, channel = 'global', text, nonce = null }) {
    const account = this.account(accountKey, displayName);
    if (this.isTimedOut(account)) fail('CHAT_TIMEOUT', 'Chat is temporarily restricted for this account', 403);
    if (!CHAT_CHANNELS.includes(channel)) fail('INVALID_CHANNEL', 'Unknown chat channel');
    const clean = sanitizeChatText(text);
    if (!clean) fail('INVALID_MESSAGE', 'Write a short message first');
    const safeNonce = typeof nonce === 'string' && SAFE_NONCE.test(nonce) ? nonce : null;
    if (safeNonce) {
      const existing = this.state.messages.find(message => message.sender_key === accountKey && message.nonce === safeNonce);
      if (existing) {
        // A previous attempt may have mutated memory and failed to persist.
        // Never confirm the duplicate until that state is durable.
        await this.persister.flush();
        return { message: existing, duplicate: true };
      }
    }
    if (channel === 'nearby' && (!presenceId || !position)) fail('PRESENCE_REQUIRED', 'Enter the world to use nearby chat', 409);
    const nowMs = this.now();
    this.rateLimit(accountKey, clean);
    const message = {
      id: `msg_${randomUUID()}`,
      seq: this.state.next_seq,
      channel,
      speaker: 'player',
      sender_key: accountKey,
      sender_ref: account.ref,
      sender_name: account.display_name,
      agent_id: null,
      presence_id: presenceId,
      position: channel === 'nearby' ? { x: Math.round(position.x * 10) / 10, y: Math.round(position.y * 10) / 10 } : null,
      text: clean,
      at: iso(nowMs),
      nonce: safeNonce,
    };
    account.updated_at = message.at;
    await this.append(message);
    return { message, duplicate: false };
  }

  /**
   * A real recorded event becomes an occasional NPC line. The caller supplies
   * the actual result text; this method only enforces identity, de-duplication
   * and a global cooldown so bots never flood the chat.
   */
  async announce({ agentId, name, text, sourceId }) {
    if (typeof agentId !== 'string' || !SAFE_AGENT.test(agentId)) return null;
    const speaker = publicDisplayName(name);
    const clean = sanitizeChatText(text);
    if (!speaker || !clean) return null;
    const sourceNonce = typeof sourceId === 'string' ? createHash('sha256').update(sourceId).digest('hex').slice(0, 32) : null;
    if (sourceNonce && this.state.messages.some(message => message.speaker === 'npc' && message.nonce === sourceNonce)) {
      await this.persister.flush();
      return null;
    }
    const nowMs = this.now();
    if (nowMs - this.lastNpcAnnouncementAt < NPC_ANNOUNCEMENT_COOLDOWN_MS) return null;
    this.lastNpcAnnouncementAt = nowMs;
    const message = {
      id: `msg_${randomUUID()}`,
      seq: this.state.next_seq,
      channel: 'global',
      speaker: 'npc',
      sender_key: null,
      sender_ref: null,
      sender_name: speaker,
      agent_id: agentId,
      presence_id: null,
      position: null,
      text: clean,
      at: iso(nowMs),
      nonce: sourceNonce,
    };
    await this.append(message);
    return message;
  }

  visibleTo(viewerKey, message) {
    if (message.speaker !== 'player') return true;
    if (!message.sender_key) return true;
    if (viewerKey && message.sender_key === viewerKey) return true;
    if (this.isBlocked(viewerKey, message.sender_key)) return false;
    if (this.isMuted(viewerKey, message.sender_key)) return false;
    return true;
  }

  history({ accountKey = null, channel = 'global', position = null, after = null, limit = 40 } = {}) {
    if (!CHAT_CHANNELS.includes(channel)) fail('INVALID_CHANNEL', 'Unknown chat channel');
    const bounded = Math.max(1, Math.min(HISTORY_PAGE, Number(limit) || 40));
    const viewerKey = accountKey || null;
    const afterSeq = Number.isSafeInteger(Number(after)) ? Number(after) : 0;
    const list = this.state.messages.filter(message => {
      if (message.channel !== channel) return false;
      if (message.seq <= afterSeq) return false;
      if (!this.visibleTo(viewerKey, message)) return false;
      if (channel === 'nearby') {
        if (!position || !message.position) return false;
        if (Math.hypot(message.position.x - position.x, message.position.y - position.y) > this.nearbyRadius) return false;
      }
      return true;
    });
    return list.slice(-bounded).map(message => publicMessage(message, viewerKey, key => this.state.accounts[key]));
  }

  async markRead(accountKey, channel, messageId) {
    const account = this.account(accountKey);
    if (!CHAT_CHANNELS.includes(channel)) fail('INVALID_CHANNEL', 'Unknown chat channel');
    if (messageId !== null && (typeof messageId !== 'string' || !SAFE_MESSAGE_ID.test(messageId))) fail('INVALID_MESSAGE', 'Unknown message');
    account.last_read[channel] = messageId;
    account.updated_at = iso(this.now());
    await this.persist();
  }

  #target(accountKey, ref) {
    this.account(accountKey);
    const target = this.resolveRef(ref);
    if (!target) fail('PLAYER_NOT_FOUND', 'That player is not known here', 404);
    if (target.key === accountKey) fail('SELF_TARGET', 'You cannot do that to yourself', 409);
    return target;
  }

  async requestFriend(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (this.isBlocked(accountKey, target.key)) fail('BLOCKED', 'Friend requests are blocked between these accounts', 403);
    if (account.friends[target.key]) {
      await this.persister.flush();
      return { status: 'friends' };
    }
    if (account.incoming[target.key]) return this.acceptFriend(accountKey, ref);
    const nowIso = iso(this.now());
    account.outgoing[target.key] = { at: nowIso };
    target.incoming[accountKey] = { at: nowIso };
    account.updated_at = nowIso;
    await this.persist();
    return { status: 'requested' };
  }

  async acceptFriend(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (!account.incoming[target.key]) fail('NO_REQUEST', 'No pending friend request', 404);
    if (this.isBlocked(accountKey, target.key)) fail('BLOCKED', 'Friend requests are blocked between these accounts', 403);
    const nowIso = iso(this.now());
    delete account.incoming[target.key];
    delete target.outgoing[accountKey];
    account.friends[target.key] = { at: nowIso };
    target.friends[accountKey] = { at: nowIso };
    account.updated_at = nowIso; target.updated_at = nowIso;
    await this.persist();
    return { status: 'friends' };
  }

  async declineFriend(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (!account.incoming[target.key]) fail('NO_REQUEST', 'No pending friend request', 404);
    delete account.incoming[target.key];
    delete target.outgoing[accountKey];
    await this.persist();
    return { status: 'declined' };
  }

  async removeFriend(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (!account.friends[target.key]) fail('NOT_FRIENDS', 'That player is not on your friend list', 404);
    delete account.friends[target.key];
    delete target.friends[accountKey];
    await this.persist();
    return { status: 'removed' };
  }

  async block(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    const nowIso = iso(this.now());
    account.blocked[target.key] = { at: nowIso };
    delete account.friends[target.key]; delete target.friends[accountKey];
    delete account.incoming[target.key]; delete target.outgoing[accountKey];
    delete account.outgoing[target.key]; delete target.incoming[accountKey];
    account.updated_at = nowIso;
    await this.persist();
    return { status: 'blocked' };
  }

  async unblock(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (!account.blocked[target.key]) fail('NOT_BLOCKED', 'That player is not blocked', 404);
    delete account.blocked[target.key];
    await this.persist();
    return { status: 'unblocked' };
  }

  async mute(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    account.muted[target.key] = { at: iso(this.now()) };
    await this.persist();
    return { status: 'muted' };
  }

  async unmute(accountKey, ref) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    delete account.muted[target.key];
    await this.persist();
    return { status: 'unmuted' };
  }

  async report(accountKey, { ref, messageId = null, reason = 'other', note = '' }) {
    const account = this.account(accountKey), target = this.#target(accountKey, ref);
    if (!REPORT_REASONS.includes(reason)) fail('INVALID_REASON', 'Choose a report reason');
    if (messageId !== null && (typeof messageId !== 'string' || !SAFE_MESSAGE_ID.test(messageId))) fail('INVALID_MESSAGE', 'Unknown message');
    const nowMs = this.now();
    const recent = this.state.reports.filter(item => item.reporter_key === accountKey && nowMs - Date.parse(item.at) < 60 * 60 * 1_000);
    if (recent.length >= 10) fail('REPORT_RATE_LIMITED', 'Too many reports; try again later', 429);
    if (recent.some(item => item.target_key === target.key && item.message_id === messageId)) {
      await this.persister.flush();
      return { status: 'already_reported' };
    }
    this.state.reports.push({
      id: `rep_${randomUUID()}`, reporter_key: accountKey, target_key: target.key, message_id: messageId,
      reason, note: sanitizeChatText(note).slice(0, 160) || null, status: 'open', at: iso(nowMs),
    });
    this.state.reports = this.state.reports.slice(-REPORT_LIMIT);
    await this.persist();
    return { status: 'reported' };
  }

  async updateSettings(accountKey, settings = {}) {
    const account = this.account(accountKey);
    if (settings.share_activity !== undefined) {
      if (typeof settings.share_activity !== 'boolean') fail('INVALID_SETTING', 'share_activity must be boolean');
      account.settings.share_activity = settings.share_activity;
    }
    if (settings.show_online !== undefined) {
      if (typeof settings.show_online !== 'boolean') fail('INVALID_SETTING', 'show_online must be boolean');
      account.settings.show_online = settings.show_online;
    }
    await this.persist();
    return account.settings;
  }

  /** Public self view: friends, requests, mutes and blocks, never account keys. */
  me(accountKey, { onlineRefs = new Set() } = {}) {
    const account = this.account(accountKey);
    const person = key => {
      const other = this.state.accounts[key];
      return { ref: other?.ref || playerRef(key), name: other?.display_name || 'Visitor', online: other ? onlineRefs.has(other.ref) : false };
    };
    const map = source => Object.entries(source).map(([key, entry]) => ({ ...person(key), at: entry.at }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return {
      ref: account.ref,
      display_name: account.display_name,
      settings: { ...account.settings },
      friends: map(account.friends),
      incoming: map(account.incoming),
      outgoing: map(account.outgoing),
      blocked: map(account.blocked),
      muted: map(account.muted),
      last_read: { ...account.last_read },
      timeout: this.isTimedOut(account) ? { until: account.timeout_until, reason: account.timeout_reason } : null,
    };
  }

  /** Viewer-relative public profile base; the server adds progress and rivalry data. */
  profileBase(viewerKey, ref, { onlineRefs = new Set() } = {}) {
    const target = this.resolveRef(ref);
    if (!target) fail('PLAYER_NOT_FOUND', 'That player is not known here', 404);
    const viewer = viewerKey ? this.state.accounts[viewerKey] : null;
    return {
      ref: target.ref,
      display_name: target.display_name,
      member_since: target.created_at,
      online: target.settings.show_online ? onlineRefs.has(target.ref) : false,
      shows_online: target.settings.show_online,
      shares_activity: target.settings.share_activity,
      relationship: {
        friend: Boolean(viewer?.friends[target.key]),
        incoming_request: Boolean(viewer?.incoming[target.key]),
        outgoing_request: Boolean(viewer?.outgoing[target.key]),
        blocked: Boolean(viewer?.blocked[target.key]),
        muted: Boolean(viewer?.muted[target.key]),
        you: viewer?.key === target.key,
      },
    };
  }

  onlineCounts(worldPresence, worldId = 'main') {
    try {
      const snapshot = worldPresence.snapshot(worldId);
      const players = snapshot.players.length;
      const agents = snapshot.agents.length;
      return { players, agents, total: players + agents };
    } catch { return { players: 0, agents: 0, total: 0 }; }
  }

  operatorSnapshot({ limit = 50 } = {}) {
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50));
    return {
      reports: this.state.reports.slice(-bounded).reverse().map(report => ({
        id: report.id, reason: report.reason, note: report.note, status: report.status, at: report.at,
        message_id: report.message_id,
        reporter: this.nameOf(report.reporter_key), reporter_ref: playerRef(report.reporter_key),
        target: this.nameOf(report.target_key), target_ref: playerRef(report.target_key),
      })),
      recent_messages: this.state.messages.slice(-bounded).reverse().map(message => ({
        id: message.id, channel: message.channel, speaker: message.speaker, text: message.text, at: message.at,
        sender: message.sender_name, sender_ref: message.sender_ref, agent_id: message.agent_id,
      })),
      accounts: Object.keys(this.state.accounts).length,
      open_reports: this.state.reports.filter(report => report.status === 'open').length,
    };
  }

  async operatorAction(action, input = {}) {
    const nowMs = this.now();
    if (action === 'delete-message') {
      if (typeof input.message_id !== 'string' || !SAFE_MESSAGE_ID.test(input.message_id)) fail('INVALID_MESSAGE', 'Unknown message');
      const before = this.state.messages.length;
      this.state.messages = this.state.messages.filter(message => message.id !== input.message_id);
      if (this.state.messages.length === before) fail('MESSAGE_NOT_FOUND', 'That message is no longer retained', 404);
      await this.persist();
      return { deleted: input.message_id };
    }
    if (action === 'timeout') {
      const target = this.resolveRef(input.ref);
      if (!target) fail('PLAYER_NOT_FOUND', 'That player is not known here', 404);
      const minutes = Math.max(1, Math.min(1_440, Number(input.minutes) || 10));
      target.timeout_until = iso(nowMs + minutes * 60_000);
      target.timeout_reason = sanitizeChatText(input.reason || 'Moderator review').slice(0, 120) || 'Moderator review';
      await this.persist();
      return { ref: target.ref, until: target.timeout_until, reason: target.timeout_reason };
    }
    if (action === 'clear-timeout') {
      const target = this.resolveRef(input.ref);
      if (!target) fail('PLAYER_NOT_FOUND', 'That player is not known here', 404);
      target.timeout_until = null; target.timeout_reason = null;
      await this.persist();
      return { ref: target.ref, cleared: true };
    }
    if (action === 'resolve-report') {
      if (typeof input.report_id !== 'string' || !SAFE_REPORT_ID.test(input.report_id)) fail('INVALID_REPORT', 'Unknown report');
      const report = this.state.reports.find(item => item.id === input.report_id);
      if (!report) fail('REPORT_NOT_FOUND', 'That report is no longer retained', 404);
      report.status = 'resolved';
      await this.persist();
      return { report_id: report.id, status: report.status };
    }
    fail('UNKNOWN_ACTION', 'Unknown moderation action');
  }

  health() {
    const persistence = this.persister.status();
    return {
      status: persistence.status,
      accounts: Object.keys(this.state.accounts).length,
      messages: this.state.messages.length,
      open_reports: this.state.reports.filter(report => report.status === 'open').length,
      updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }

}
