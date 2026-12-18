/**
 * World Events: recurring community competitions on top of verified activity.
 *
 * The first event is a Survival scouting championship. A settled scouting
 * report is already server-verified: the server reads final placements from
 * its own retained Survival history, caps picks at three and never accepts a
 * finished match after the fact. This service turns those reports into an
 * event standings ledger with:
 *
 * - a deterministic weekly schedule (upcoming, active, completed),
 * - explicit registration so pre-existing play never counts,
 * - one award per account and match (duplicate results are ignored),
 * - bounded participants, awards and retained history,
 * - a public board with hashed refs only, plus a private rank for the caller.
 *
 * It stores no credits, wallets or payouts. Results are exposed as evidence for
 * the existing developer-sponsored inference campaign infrastructure; awarding
 * stays with that infrastructure.
 */

import { createDirtyPersister } from './dirty-persister.js';

export const EVENTS_VERSION = 1;
export const EVENT_KIND = 'survival-scouting';
export const EVENT_WEEK_MS = 7 * 24 * 60 * 60 * 1_000;
export const EVENT_ACTIVE_MS = 5 * 24 * 60 * 60 * 1_000;
/** A Monday, so week labels and windows are stable in UTC. */
export const EVENT_ANCHOR_MS = Date.parse('2026-01-05T00:00:00.000Z');
export const EVENT_HISTORY_LIMIT = 12;
export const EVENT_PARTICIPANT_LIMIT = 2_000;
export const EVENT_AWARD_LIMIT = 5_000;
export const EVENT_WINNER_BONUS = 10;
export const EVENT_TOP3_BONUS = 4;

const SAFE_ACCOUNT = /^clerk:[A-Za-z0-9_-]{1,128}$/;
const SAFE_REF = /^player_[a-f0-9]{16}$/;
const SAFE_EVENT = /^evt-[a-z0-9-]{3,64}$/;
const SAFE_MATCH = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;
const NAME_LIMIT = 40;

function fail(code, message, status = 400) {
  throw Object.assign(new Error(message), { code, status });
}
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function cleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
  return name || null;
}
function weekStart(ms) {
  const index = Math.floor((ms - EVENT_ANCHOR_MS) / EVENT_WEEK_MS);
  return EVENT_ANCHOR_MS + index * EVENT_WEEK_MS;
}
function weekSlug(start) { return new Date(start).toISOString().slice(0, 10); }
function shortDate(ms) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function eventStatus(event, nowMs) {
  if (nowMs < Date.parse(event.starts_at)) return 'upcoming';
  if (nowMs < Date.parse(event.ends_at)) return 'active';
  return 'completed';
}

/** Points for one verified report: placement score plus bonuses for real calls. */
export function reportPoints({ score = 0, winners = 0, top3 = 0 } = {}) {
  return Math.max(0, safeCount(score)) + EVENT_WINNER_BONUS * Math.min(3, safeCount(winners)) + EVENT_TOP3_BONUS * Math.min(3, safeCount(top3));
}

function eventTemplate(startMs) {
  const endMs = startMs + EVENT_ACTIVE_MS;
  const slug = weekSlug(startMs);
  return {
    id: `evt-scout-${slug}`,
    kind: EVENT_KIND,
    title: `Scout's Table · week of ${shortDate(startMs)}`,
    description: 'Watch the autonomous agents fight in the Survival arena, call the final placements, and climb the community board.',
    rules: [
      'Register before your reports count.',
      'Each settled Survival scouting report earns its placement score: 21 minus the final placement for every pick.',
      'Winner calls add 10 points; top-3 calls add 4.',
      'One report per player per Survival match; repeats and old matches never count.',
      'Three picks per match. No entry fee, no betting, no cash prize.',
    ],
    starts_at: iso(startMs),
    ends_at: iso(endMs),
    created_at: iso(startMs),
    participants: {},
    awards: {},
    announced: {},
  };
}

function normalizeParticipant(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.ref !== 'string' || !SAFE_REF.test(entry.ref) || !validIso(entry.joined_at)) return null;
  return { ref: entry.ref, name: cleanName(entry.name) || 'Visitor', joined_at: entry.joined_at };
}

function normalizeAward(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.account_key !== 'string' || !SAFE_ACCOUNT.test(entry.account_key)) return null;
  if (typeof entry.match_id !== 'string' || !SAFE_MATCH.test(entry.match_id) || !validIso(entry.at)) return null;
  return {
    account_key: entry.account_key,
    match_id: entry.match_id,
    points: Math.min(10_000, safeCount(entry.points)),
    winners: Math.min(3, safeCount(entry.winners)),
    top3: Math.min(3, safeCount(entry.top3)),
    at: entry.at,
  };
}

function normalizeEvent(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (typeof saved.id !== 'string' || !SAFE_EVENT.test(saved.id)) return null;
  if (!validIso(saved.starts_at) || !validIso(saved.ends_at) || Date.parse(saved.ends_at) <= Date.parse(saved.starts_at)) return null;
  const event = eventTemplate(Date.parse(saved.starts_at));
  event.id = saved.id;
  event.ends_at = new Date(Date.parse(saved.ends_at)).toISOString();
  event.kind = EVENT_KIND;
  if (typeof saved.title === 'string' && saved.title.trim()) event.title = saved.title.trim().slice(0, 120);
  if (typeof saved.description === 'string' && saved.description.trim()) event.description = saved.description.trim().slice(0, 300);
  if (Array.isArray(saved.rules)) {
    const rules = saved.rules.filter(rule => typeof rule === 'string' && rule.trim()).slice(0, 10).map(rule => rule.trim().slice(0, 200));
    if (rules.length) event.rules = rules;
  }
  for (const [key, value] of Object.entries(saved.participants || {})) {
    if (!SAFE_ACCOUNT.test(key)) continue;
    const participant = normalizeParticipant(value);
    if (participant) event.participants[key] = participant;
    if (Object.keys(event.participants).length >= EVENT_PARTICIPANT_LIMIT) break;
  }
  const awards = Array.isArray(saved.awards) ? saved.awards : Object.values(saved.awards || {});
  for (const value of awards.slice(-EVENT_AWARD_LIMIT)) {
    const award = normalizeAward(value);
    if (award) event.awards[`${award.account_key}|${award.match_id}`] = award;
  }
  for (const phase of ['opened', 'closed']) if (saved.announced?.[phase]) event.announced[phase] = true;
  return event;
}

function emptyState() { return { version: EVENTS_VERSION, updated_at: null, events: [] }; }

function normalizeState(saved) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== EVENTS_VERSION || !Array.isArray(saved.events)) {
    throw new Error('Invalid world events document');
  }
  const state = emptyState();
  if (validIso(saved.updated_at)) state.updated_at = saved.updated_at;
  const seen = new Set();
  for (const raw of saved.events.slice(-40)) {
    const event = normalizeEvent(raw);
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    state.events.push(event);
  }
  state.events.sort((left, right) => Date.parse(left.starts_at) - Date.parse(right.starts_at));
  return state;
}

export class WorldEvents {
  constructor(store, { now = () => Date.now(), logger = console, persistRetryMs = 2_000 } = {}) {
    this.store = store;
    this.now = now;
    this.logger = logger;
    this.state = emptyState();
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'world_events_save_failed', logger, retryMs: persistRetryMs,
    });
  }

  async restore() {
    this.state = normalizeState(await this.store.load());
    this.schedule();
    return this.state;
  }

  persist() {
    this.state.updated_at = iso(this.now());
    return this.persister.write();
  }

  close() {
    return this.persister.close();
  }

  /**
   * Ensures the current and next weekly events exist. Past events stay for the
   * history board, trimmed to a bounded window.
   */
  schedule() {
    const nowMs = this.now();
    const currentStart = weekStart(nowMs);
    const wanted = [currentStart - EVENT_WEEK_MS, currentStart, currentStart + EVENT_WEEK_MS];
    let changed = false;
    for (const start of wanted) {
      const template = eventTemplate(start);
      if (this.state.events.some(event => event.id === template.id)) continue;
      this.state.events.push(template);
      changed = true;
    }
    const currentEnd = currentStart + EVENT_ACTIVE_MS;
    const keepFrom = currentEnd - EVENT_HISTORY_LIMIT * EVENT_WEEK_MS;
    const kept = this.state.events.filter(event => Date.parse(event.ends_at) >= keepFrom).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    if (kept.length !== this.state.events.length) { this.state.events = kept; changed = true; } else this.state.events = kept;
    return changed;
  }

  /** Advance the recurring calendar; the server calls this on its minute tick. */
  async tick() {
    const changed = this.schedule();
    if (changed) await this.persist();
    return changed;
  }

  activeEvent(nowMs = this.now()) {
    return this.state.events.find(event => eventStatus(event, nowMs) === 'active') || null;
  }
  upcomingEvent(nowMs = this.now()) {
    return this.state.events.filter(event => eventStatus(event, nowMs) === 'upcoming').sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0] || null;
  }
  completedEvents(nowMs = this.now()) {
    return this.state.events.filter(event => eventStatus(event, nowMs) === 'completed').sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
  }
  findEvent(id) {
    return this.state.events.find(event => event.id === id) || null;
  }
  requireEvent(id) {
    const event = typeof id === 'string' ? this.findEvent(id) : null;
    if (!event) fail('EVENT_NOT_FOUND', 'That event no longer exists', 404);
    return event;
  }

  register(accountKey, { ref, name, eventId = null } = {}) {
    if (typeof accountKey !== 'string' || !SAFE_ACCOUNT.test(accountKey)) fail('SIGN_IN_REQUIRED', 'Sign in to join an event', 401);
    if (typeof ref !== 'string' || !SAFE_REF.test(ref)) fail('INVALID_IDENTITY', 'A public profile reference is required');
    const event = this.requireEvent(eventId ?? this.activeEvent()?.id ?? this.upcomingEvent()?.id);
    if (eventStatus(event, this.now()) === 'completed') fail('EVENT_ENDED', 'That event has already finished', 409);
    if (!event.participants[accountKey]) {
      if (Object.keys(event.participants).length >= EVENT_PARTICIPANT_LIMIT) fail('EVENT_FULL', 'This event is full', 503);
      event.participants[accountKey] = { ref, name: cleanName(name) || 'Visitor', joined_at: iso(this.now()) };
    }
    return { event_id: event.id, joined_at: event.participants[accountKey].joined_at };
  }

  /**
   * Records one settled scouting report. The caller passes the match id, so a
   * repeated settlement (route retry, restart, second tab) can never double
   * count. Only registered players inside the active window earn points.
   */
  async recordScout({ accountKey, matchId, score = 0, winners = 0, top3 = 0 }) {
    if (typeof accountKey !== 'string' || !SAFE_ACCOUNT.test(accountKey)) return null;
    if (typeof matchId !== 'string' || !SAFE_MATCH.test(matchId)) return null;
    const nowMs = this.now();
    const event = this.activeEvent(nowMs);
    if (!event) return null;
    const participant = event.participants[accountKey];
    if (!participant || Date.parse(participant.joined_at) > nowMs) return null;
    const awardKey = `${accountKey}|${matchId}`;
    if (event.awards[awardKey]) {
      await this.persister.flush();
      return { duplicate: true, event_id: event.id };
    }
    const award = { account_key: accountKey, match_id: matchId, points: Math.min(10_000, reportPoints({ score, winners, top3 })), winners: Math.min(3, safeCount(winners)), top3: Math.min(3, safeCount(top3)), at: iso(nowMs) };
    event.awards[awardKey] = award;
    const keys = Object.keys(event.awards);
    if (keys.length > EVENT_AWARD_LIMIT) {
      for (const key of keys.slice(0, keys.length - EVENT_AWARD_LIMIT)) delete event.awards[key];
    }
    await this.persist();
    return { duplicate: false, event_id: event.id, points: award.points };
  }

  /** Aggregates awards per participant. Internal account keys never leave here. */
  rankings(event) {
    const totals = new Map();
    for (const award of Object.values(event.awards)) {
      const participant = event.participants[award.account_key];
      if (!participant) continue;
      const entry = totals.get(award.account_key) || { ref: participant.ref, name: participant.name, points: 0, matches: 0, winners: 0, top3: 0, last_at: null, joined_at: participant.joined_at };
      entry.points += award.points;
      entry.matches += 1;
      entry.winners += award.winners;
      entry.top3 += award.top3;
      if (!entry.last_at || award.at > entry.last_at) entry.last_at = award.at;
      totals.set(award.account_key, entry);
    }
    return [...totals.entries()]
      .sort(([, left], [, right]) => right.points - left.points || right.winners - left.winners || right.top3 - left.top3
        || String(left.last_at || '').localeCompare(String(right.last_at || '')) || left.ref.localeCompare(right.ref))
      .map(([accountKey, entry], index) => ({ rank: index + 1, account_key: accountKey, ...entry }));
  }

  publicStandings(event, { accountKey = null, limit = 10 } = {}) {
    const ranked = this.rankings(event), me = accountKey ? ranked.find(entry => entry.account_key === accountKey) : null;
    const strip = ({ account_key, ...entry }) => entry;
    return {
      entries: ranked.slice(0, Math.max(1, Math.min(50, limit))).map(strip),
      you: me ? strip(me) : null,
      participants: Object.keys(event.participants).length,
      scored_players: ranked.length,
    };
  }

  publicEvent(event, { accountKey = null, limit = 10 } = {}) {
    const nowMs = this.now(), status = eventStatus(event, nowMs);
    const start = Date.parse(event.starts_at), end = Date.parse(event.ends_at);
    return {
      id: event.id,
      kind: event.kind,
      title: event.title,
      description: event.description,
      rules: [...event.rules],
      status,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      server_time: iso(nowMs),
      countdown_ms: status === 'upcoming' ? Math.max(0, start - nowMs) : status === 'active' ? Math.max(0, end - nowMs) : 0,
      registered: Boolean(accountKey && event.participants[accountKey]),
      ...this.publicStandings(event, { accountKey, limit }),
    };
  }

  board(accountKey = null, { limit = 8 } = {}) {
    const nowMs = this.now();
    const active = this.activeEvent(nowMs), upcoming = this.upcomingEvent(nowMs);
    return {
      server_time: iso(nowMs),
      active: active ? this.publicEvent(active, { accountKey, limit }) : null,
      upcoming: upcoming ? this.publicEvent(upcoming, { accountKey, limit }) : null,
      completed: this.completedEvents(nowMs).slice(0, 5).map(event => this.publicEvent(event, { accountKey, limit: 3 })),
    };
  }

  /** Read-only evidence for the existing promotional campaign infrastructure. */
  eligibility(accountKey) {
    if (typeof accountKey !== 'string' || !SAFE_ACCOUNT.test(accountKey)) return [];
    const nowMs = this.now();
    return this.state.events
      .filter(event => eventStatus(event, nowMs) === 'completed' && event.participants[accountKey])
      .sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at))
      .slice(0, 6)
      .map(event => {
        const ranked = this.rankings(event), position = ranked.findIndex(entry => entry.account_key === accountKey);
        const me = position >= 0 ? ranked[position] : null;
        return {
          event_id: event.id, title: event.title, starts_at: event.starts_at, ends_at: event.ends_at,
          registered: true, rank: me?.rank || null, points: me?.points || 0, matches: me?.matches || 0,
          winners: me?.winners || 0, top3: me?.top3 || 0, participants: Object.keys(event.participants).length,
          note: 'Evidence only. The developer-sponsored inference campaign decides rewards; this event grants nothing.',
        };
      });
  }

  /**
   * Completed-event results for every participant, grouped by account key.
   * Rankings are computed once per event instead of once per account, which
   * keeps the campaign's read of the event ledger bounded. Server-side only:
   * keys never leave this map.
   */
  rewardAccounts() {
    const nowMs = this.now(), byAccount = new Map();
    for (const event of this.state.events) {
      if (eventStatus(event, nowMs) !== 'completed') continue;
      for (const entry of this.rankings(event)) {
        const list = byAccount.get(entry.account_key) || [];
        list.push({event_id: event.id, title: event.title, rank: entry.rank, points: entry.points,
          matches: entry.matches, winners: entry.winners, top3: entry.top3});
        byAccount.set(entry.account_key, list);
      }
    }
    return byAccount;
  }

  /** Lifetime event record for a public profile. */
  profileSummary(accountKey) {
    if (typeof accountKey !== 'string' || !SAFE_ACCOUNT.test(accountKey)) return { events: 0, best_rank: null, points: 0 };
    let events = 0, bestRank = null, points = 0;
    for (const event of this.state.events) {
      if (!event.participants[accountKey]) continue;
      if (eventStatus(event, this.now()) !== 'completed') continue;
      events += 1;
      const ranked = this.rankings(event), index = ranked.findIndex(entry => entry.account_key === accountKey);
      const me = index >= 0 ? ranked[index] : null;
      points += me?.points || 0;
      if (me && (bestRank === null || me.rank < bestRank)) bestRank = me.rank;
    }
    return { events, best_rank: bestRank, points };
  }

  /**
   * Phase announcements are drained once per event and returned as chat lines.
   * The server voices them through Marlow, the plaza's existing quest giver.
   */
  drainAnnouncements() {
    const nowMs = this.now(), lines = [];
    for (const event of this.state.events) {
      const status = eventStatus(event, nowMs);
      if (status === 'active' && !event.announced.opened) {
        event.announced.opened = true;
        lines.push({ sourceId: `event:${event.id}:open`, text: `${event.title} is open. Register at the event board, then scout the Survival arena.` });
      }
      if (status === 'completed' && !event.announced.closed && event.announced.opened) {
        event.announced.closed = true;
        const leader = this.rankings(event)[0];
        lines.push({ sourceId: `event:${event.id}:close`, text: leader ? `${event.title} finished. ${leader.name} led with ${leader.points} points.` : `${event.title} finished with no scored reports.` });
      }
    }
    return lines;
  }

  health() {
    const persistence = this.persister.status();
    return {
      status: persistence.status,
      events: this.state.events.length,
      active: Boolean(this.activeEvent()),
      updated_at: this.state.updated_at,
      ...(persistence.status === 'degraded' ? { persistence_pending: true, persistence_error: persistence.error } : {}),
    };
  }
}
