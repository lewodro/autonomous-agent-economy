/**
 * Account-scoped gameplay preferences, Arena watchlists and NPC rivalry records.
 *
 * This document is deliberately separate from the farm/economy document: it
 * holds no credits, inventory, payout or treasury state. Guests keep their copy
 * in the browser; a signed-in account can merge that copy once, and the merge is
 * idempotent because watchlists union and rivalry records take the larger record
 * instead of summing them.
 */
import { createDirtyPersister } from './dirty-persister.js';

const VERSION = 1;
const WATCH_LIMIT = 24;
const RIVALRY_LIMIT = 100;
const MERGE_LIMIT = 5000;
const SAFE_ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,160}$/;
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;
const PREFERENCE_KEYS = Object.freeze(['arenaMode', 'followingOnly', 'survivalFocus']);
const ARENA_MODES = Object.freeze(['survival', 'rps', 'tictactoe']);

const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const clone = value => structuredClone(value);
const emptyProfile = () => ({ watchlist: [], rivalries: {}, preferences: {}, updated_at: null });
const emptyState = () => ({ version: VERSION, updated_at: null, accounts: {}, merge_receipts: [] });

function fail(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_GAMEPLAY_PROFILE', status: 400 });
}
function accountKey(value) {
  if (typeof value !== 'string' || !SAFE_ACCOUNT.test(value)) fail('Invalid gameplay account key');
  return value;
}

function normalizeRivalry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid rivalry record');
  const wins = count(value.wins), losses = count(value.losses);
  if (wins === null || losses === null) fail('Invalid rivalry record');
  const matches = wins + losses;
  const currentStreak = Math.min(wins, count(value.currentStreak) ?? 0);
  const bestStreak = Math.max(currentStreak, Math.min(wins, count(value.bestStreak) ?? 0));
  const lastPlayedAt = Number.isFinite(value.lastPlayedAt) && value.lastPlayedAt > 0 ? Math.floor(value.lastPlayedAt) : null;
  return { matches, wins, losses, currentStreak, bestStreak, lastPlayedAt };
}

function normalizePreferences(value, { strict = false } = {}) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) fail('Invalid gameplay preferences');
  const preferences = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!PREFERENCE_KEYS.includes(key)) {
      if (strict) fail(`Unknown gameplay preference: ${key}`);
      continue;
    }
    if (key === 'arenaMode') {
      if (raw === null) preferences[key] = null;
      else if (ARENA_MODES.includes(raw)) preferences[key] = raw;
      else fail('Invalid Arena mode preference');
    } else if (key === 'followingOnly') {
      if (typeof raw !== 'boolean') fail('Invalid following-only preference');
      preferences[key] = raw;
    } else {
      if (raw === null) preferences[key] = null;
      else if (typeof raw === 'string' && SAFE_AGENT.test(raw)) preferences[key] = raw;
      else fail('Invalid Survival focus preference');
    }
  }
  return preferences;
}

function normalizeWatchlist(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail('Invalid watchlist');
  const seen = new Set();
  const watchlist = [];
  for (const id of value) {
    if (typeof id !== 'string' || !SAFE_AGENT.test(id) || seen.has(id)) continue;
    seen.add(id);
    watchlist.push(id);
    if (watchlist.length === WATCH_LIMIT) break;
  }
  return watchlist;
}

function normalizeRivalries(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) fail('Invalid rivalry history');
  const rivalries = {};
  for (const [id, record] of Object.entries(value)) {
    if (!SAFE_AGENT.test(id) || Object.prototype.hasOwnProperty.call(rivalries, id)) continue;
    rivalries[id] = normalizeRivalry(record);
    if (Object.keys(rivalries).length === RIVALRY_LIMIT) break;
  }
  return rivalries;
}

function normalizeProfile(value, { strict = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid gameplay profile');
  return {
    watchlist: normalizeWatchlist(value.watchlist),
    rivalries: normalizeRivalries(value.rivalries),
    preferences: normalizePreferences(value.preferences, { strict }),
    updated_at: typeof value.updated_at === 'string' ? value.updated_at : null,
  };
}

function normalizeState(saved) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== VERSION
    || !saved.accounts || typeof saved.accounts !== 'object' || Array.isArray(saved.accounts)
    || !Array.isArray(saved.merge_receipts) || saved.merge_receipts.length > MERGE_LIMIT) {
    throw new Error('Invalid gameplay profile document');
  }
  const state = emptyState();
  if (typeof saved.updated_at === 'string') state.updated_at = saved.updated_at;
  for (const [key, profile] of Object.entries(saved.accounts)) {
    if (!SAFE_ACCOUNT.test(key)) throw new Error('Invalid gameplay account key');
    state.accounts[key] = normalizeProfile(profile);
  }
  for (const receipt of saved.merge_receipts) {
    if (!receipt || typeof receipt !== 'object' || typeof receipt.key !== 'string' || receipt.key.length > 360) {
      throw new Error('Invalid gameplay merge receipt');
    }
    state.merge_receipts.push({ key: receipt.key, merged_at: typeof receipt.merged_at === 'string' ? receipt.merged_at : null });
  }
  return state;
}

/** Union the watchlist and keep the stronger aggregate record; never add matches twice. */
function mergeRivalry(account, guest) {
  if (!account) return guest;
  if (!guest) return account;
  const stronger = account.matches >= guest.matches ? account : guest;
  return {
    matches: stronger.matches,
    wins: stronger.wins,
    losses: stronger.losses,
    currentStreak: stronger.currentStreak,
    bestStreak: Math.max(account.bestStreak, guest.bestStreak),
    lastPlayedAt: Math.max(account.lastPlayedAt || 0, guest.lastPlayedAt || 0) || null,
  };
}

export function mergeGameplayProfiles(account, guest) {
  const watchlist = [...new Set([...(account.watchlist || []), ...(guest.watchlist || [])])].slice(0, WATCH_LIMIT);
  const rivalries = { ...(guest.rivalries || {}) };
  for (const [id, record] of Object.entries(account.rivalries || {})) {
    rivalries[id] = mergeRivalry(record, rivalries[id]);
  }
  const entries = Object.entries(rivalries)
    .sort((a, b) => (b[1].matches - a[1].matches) || ((b[1].lastPlayedAt || 0) - (a[1].lastPlayedAt || 0)))
    .slice(0, RIVALRY_LIMIT);
  return {
    watchlist,
    rivalries: Object.fromEntries(entries),
    preferences: { ...(guest.preferences || {}), ...(account.preferences || {}) },
    updated_at: account.updated_at || guest.updated_at || null,
  };
}

export class GameplayProfile {
  constructor(store, { now = () => new Date().toISOString(), logger = console, persistRetryMs = 2_000 } = {}) {
    this.store = store;
    this.now = now;
    this.logger = logger;
    this.state = emptyState();
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'gameplay_profile_save_failed', logger, retryMs: persistRetryMs,
    });
  }

  async restore() {
    this.state = normalizeState(await this.store.load());
    return this.state;
  }

  close() {
    return this.persister.close();
  }

  profile(key) {
    accountKey(key);
    return Object.prototype.hasOwnProperty.call(this.state.accounts, key)
      ? clone(this.state.accounts[key])
      : emptyProfile();
  }

  persist() {
    this.state.updated_at = this.now();
    return this.persister.write();
  }

  async apply(key, action, input = {}) {
    accountKey(key);
    if (!['watchlist', 'rivalry', 'preference', 'migrate'].includes(action)) fail('Unknown gameplay profile action');
    const current = this.profile(key);
    let next = current;
    if (action === 'watchlist') {
      next = { ...current, watchlist: normalizeWatchlist(input.agents) };
    } else if (action === 'rivalry') {
      if (typeof input.agent_id !== 'string' || !SAFE_AGENT.test(input.agent_id)) fail('Invalid rivalry agent');
      next = { ...current, rivalries: { ...current.rivalries, [input.agent_id]: mergeRivalry(current.rivalries[input.agent_id], normalizeRivalry(input.record)) } };
    } else if (action === 'preference') {
      if (!PREFERENCE_KEYS.includes(input.key)) fail('Unknown gameplay preference');
      next = { ...current, preferences: { ...current.preferences, ...normalizePreferences({ [input.key]: input.value }, { strict: true }) } };
    } else {
      next = mergeGameplayProfiles(current, normalizeProfile(input.profile, { strict: true }));
    }
    next.updated_at = this.now();
    this.state.accounts[key] = next;
    await this.persist();
    return { profile: clone(next) };
  }

  health() {
    const persistence = this.persister.status();
    return {
      status: persistence.status,
      accounts: Object.keys(this.state.accounts).length,
      updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }
}
