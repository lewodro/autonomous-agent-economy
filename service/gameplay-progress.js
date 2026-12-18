/**
 * Account-scoped gameplay progression, verified activity and season objectives.
 *
 * This document is deliberately separate from the farm/economy document. It
 * holds no credits, inventory, treasury, payout or signing state. Its only job
 * is to make play visible and to give the later reward layer an honest,
 * server-owned record it can read:
 *
 * - daily and weekly objectives (reset on UTC boundaries)
 * - bounded, de-duplicated activity history
 * - server-verified active seconds with anti-AFK limits and daily/weekly caps
 * - competitive records for table matches, NPC rivalries and Survival scouting
 * - achievements and weekly leaderboards with hashed public references
 *
 * Guests never reach this store: the HTTP layer only calls it for `clerk:`
 * accounts. Everything here is recognition and progression, never a balance.
 */

import { createHash } from 'node:crypto';
import { createDirtyPersister } from './dirty-persister.js';

export const PROGRESS_VERSION = 1;
export const SEASON_ID = 'season-1';
export const SEASON_TITLE = 'Season 1 · The Outer Loop';

export const MAX_ACTIVE_REPORT_SECONDS = 30;
export const DAILY_ACTIVE_CAP_SECONDS = 2 * 60 * 60;
export const WEEKLY_ACTIVE_CAP_SECONDS = 10 * 60 * 60;
const MIN_ACTIVE_REPORT_INTERVAL_MS = 5_000;
const HISTORY_LIMIT = 120;
const SCOUT_LIMIT = 3;
const SCOUT_RECORD_LIMIT = 30;
const SEEN_MATCH_LIMIT = 120;
const NAME_LIMIT = 60;
const ACCOUNT_LIMIT = 50_000;
const SAFE_ACCOUNT = /^clerk:[A-Za-z0-9_-]{1,128}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;

const COUNT_METRICS = Object.freeze([
  'active_seconds', 'harvests', 'sales', 'plantings', 'quests', 'discoveries',
  'rps_matches', 'rps_wins', 'ttt_matches', 'ttt_wins', 'scouting_matches',
  'scouting_winners',
]);

export const DAILY_OBJECTIVES = Object.freeze([
  { id: 'daily-active', title: 'Stretch your legs', detail: 'Play actively for five minutes.', metric: 'active_seconds', target: 300, unit: 'seconds', points: 10 },
  { id: 'daily-harvest', title: 'Bring in the crop', detail: 'Harvest three crops.', metric: 'harvests', target: 3, unit: 'crops', points: 10 },
  { id: 'daily-sell', title: 'Work the stalls', detail: 'Sell three produce at the bazaar.', metric: 'sales', target: 3, unit: 'sales', points: 10 },
  { id: 'daily-explore', title: 'One more landmark', detail: 'Discover one new place.', metric: 'discoveries', target: 1, unit: 'places', points: 10 },
  { id: 'daily-spar', title: 'Answer the challenge', detail: 'Finish one NPC rivalry match.', metric: 'rps_matches', target: 1, unit: 'matches', points: 10 },
]);

export const WEEKLY_OBJECTIVES = Object.freeze([
  { id: 'weekly-active', title: 'Regular visitor', detail: 'Play actively for thirty minutes across the week.', metric: 'active_seconds', target: 1_800, unit: 'seconds', points: 25 },
  { id: 'weekly-harvest', title: 'Field season', detail: 'Harvest twenty crops.', metric: 'harvests', target: 20, unit: 'crops', points: 25 },
  { id: 'weekly-sell', title: 'Market regular', detail: 'Sell ten produce.', metric: 'sales', target: 10, unit: 'sales', points: 25 },
  { id: 'weekly-quest', title: 'Marlow’s list', detail: 'Complete one world quest.', metric: 'quests', target: 1, unit: 'quests', points: 25 },
  { id: 'weekly-scout', title: 'Read the field', detail: 'Settle two Survival scouting reports.', metric: 'scouting_matches', target: 2, unit: 'matches', points: 25 },
  { id: 'weekly-table', title: 'Take a seat', detail: 'Finish one shared Tic-Tac-Toe match.', metric: 'ttt_matches', target: 1, unit: 'matches', points: 25 },
  { id: 'weekly-explore', title: 'Chart the roads', detail: 'Discover five places.', metric: 'discoveries', target: 5, unit: 'places', points: 25 },
]);

/**
 * Achievements are pure recognition. Metrics come from authoritative world
 * actions or clearly labelled account-synced records, never from a browser
 * balance or a client-supplied reward total.
 */
export const ACHIEVEMENT_CATALOG = Object.freeze([
  { id: 'first-harvest', name: 'FIRST CUT', description: 'Harvest your first crop.', category: 'farm', metric: 'harvests', target: 1 },
  { id: 'field-hand', name: 'FIELD HAND', description: 'Harvest fifty crops.', category: 'farm', metric: 'harvests', target: 50 },
  { id: 'market-trader', name: 'MARKET TRADER', description: 'Sell twenty-five produce.', category: 'farm', metric: 'sales', target: 25 },
  { id: 'first-quest', name: 'HELPING HAND', description: 'Complete a world quest.', category: 'quests', metric: 'quests', target: 1 },
  { id: 'quest-runner', name: 'QUEST RUNNER', description: 'Complete every currently available world quest.', category: 'quests', metric: 'quests', target: 3 },
  { id: 'pathfinder', name: 'PATHFINDER', description: 'Record ten places in the journal.', category: 'exploration', metric: 'discoveries', target: 10 },
  { id: 'outer-loop', name: 'OUTER LOOP', description: 'Record twenty places in the journal.', category: 'exploration', metric: 'discoveries', target: 20 },
  { id: 'steady-visitor', name: 'STEADY VISITOR', description: 'Accumulate one hour of verified active play.', category: 'activity', metric: 'active_minutes', target: 60 },
  { id: 'rival', name: 'RIVAL', description: 'Finish five NPC rivalry matches.', category: 'arena', metric: 'rps_matches', target: 5 },
  { id: 'rival-ace', name: 'RIVAL ACE', description: 'Win ten NPC rivalry matches.', category: 'arena', metric: 'rps_wins', target: 10 },
  { id: 'table-player', name: 'TABLE PLAYER', description: 'Finish a shared Tic-Tac-Toe match.', category: 'arena', metric: 'ttt_matches', target: 1 },
  { id: 'table-champion', name: 'TABLE CHAMPION', description: 'Win a shared Tic-Tac-Toe match.', category: 'arena', metric: 'ttt_wins', target: 1 },
  { id: 'scout-eye', name: 'SCOUT EYE', description: 'Settle a Survival scouting report.', category: 'survival', metric: 'scouting_matches', target: 1 },
  { id: 'winner-caller', name: 'WINNER CALLER', description: 'Call a Survival match winner.', category: 'survival', metric: 'scouting_winners', target: 1 },
  { id: 'daily-regular', name: 'DAILY REGULAR', description: 'Complete seven daily objectives.', category: 'season', metric: 'daily_objectives', target: 7 },
  { id: 'weekly-regular', name: 'WEEKLY REGULAR', description: 'Complete four weekly objectives.', category: 'season', metric: 'weekly_objectives', target: 4 },
]);

export function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Week key is the UTC Monday date, so the label is stable across time zones. */
export function weekKey(ms) {
  const date = new Date(ms);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - sinceMonday)).toISOString().slice(0, 10);
}

export function dayResetsAt(ms) {
  const date = new Date(ms);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString();
}

export function weekResetsAt(ms) {
  const monday = weekKey(ms);
  const date = new Date(`${monday}T00:00:00.000Z`);
  return new Date(date.getTime() + 7 * 86_400_000).toISOString();
}

function fail(message, code = 'INVALID_PROGRESS_REQUEST') {
  throw Object.assign(new Error(message), { code, status: 400 });
}
function clone(value) {
  return structuredClone(value);
}
function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function publicName(value) {
  return String(value || 'Farmer')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, NAME_LIMIT) || 'Farmer';
}
export function playerRef(accountKey) {
  return `player_${createHash('sha256').update(String(accountKey)).digest('hex').slice(0, 16)}`;
}
function zeroCounters() {
  return Object.fromEntries(COUNT_METRICS.map(metric => [metric, 0]));
}
function zeroTotals() {
  const totals = zeroCounters();
  totals.daily_objectives = 0;
  totals.weekly_objectives = 0;
  totals.season_points = 0;
  totals.scouting_score = 0;
  totals.scouting_best = 0;
  totals.scouting_picks = 0;
  totals.scouting_top3 = 0;
  totals.ttt_draws = 0;
  return totals;
}
function newWindow(kind, id, nowMs) {
  return {
    kind,
    id,
    started_at: new Date(nowMs).toISOString(),
    resets_at: kind === 'day' ? dayResetsAt(nowMs) : weekResetsAt(nowMs),
    counters: zeroCounters(),
    completed: {},
  };
}
function emptyAccount(key, nowMs, name = null) {
  return {
    key,
    display_name: publicName(name),
    created_at: new Date(nowMs).toISOString(),
    updated_at: new Date(nowMs).toISOString(),
    level: 1,
    totals: zeroTotals(),
    active: { total_seconds: 0, last_report_at: null },
    windows: {
      day: newWindow('day', dayKey(nowMs), nowMs),
      week: newWindow('week', weekKey(nowMs), nowMs),
    },
    farm: { initialized: false, harvests: 0, sales: 0, plantings: 0, quests: 0, discoveries: 0 },
    achievements: {},
    scouting: {},
    seen_matches: {},
    history: [],
  };
}
function emptyState() {
  return { version: PROGRESS_VERSION, updated_at: null, accounts: {} };
}

function normalizeHistoryEntry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.type !== 'string' || !SAFE_ID.test(value.type)) return null;
  const at = typeof value.at === 'string' && Number.isFinite(Date.parse(value.at)) ? value.at : null;
  if (!at) return null;
  return {
    id: typeof value.id === 'string' && value.id.length <= 80 ? value.id : `evt_${createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12)}`,
    type: value.type,
    at,
    trust: value.trust === 'account' ? 'account' : 'server',
    count: safeCount(value.count),
    detail: typeof value.detail === 'string' ? value.detail.slice(0, 160) : null,
    match_id: typeof value.match_id === 'string' && SAFE_ID.test(value.match_id) ? value.match_id : null,
  };
}

function normalizeWindow(value, kind) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string') return null;
  const counters = zeroCounters();
  for (const metric of COUNT_METRICS) counters[metric] = safeCount(value.counters?.[metric]);
  const completed = {};
  for (const [id, at] of Object.entries(value.completed || {})) {
    if (SAFE_ID.test(id) && typeof at === 'string') completed[id] = at;
  }
  return {
    kind,
    id: value.id,
    started_at: typeof value.started_at === 'string' ? value.started_at : null,
    resets_at: typeof value.resets_at === 'string' ? value.resets_at : null,
    counters,
    completed,
  };
}

function normalizeAccount(saved, nowMs) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !SAFE_ACCOUNT.test(saved.key)) return null;
  const account = emptyAccount(saved.key, nowMs, saved.display_name);
  if (typeof saved.created_at === 'string' && Number.isFinite(Date.parse(saved.created_at))) account.created_at = saved.created_at;
  if (typeof saved.updated_at === 'string' && Number.isFinite(Date.parse(saved.updated_at))) account.updated_at = saved.updated_at;
  account.level = Math.max(1, safeCount(saved.level) || 1);
  account.active.total_seconds = safeCount(saved.active?.total_seconds);
  account.active.last_report_at = Number.isFinite(saved.active?.last_report_at) ? saved.active.last_report_at : null;
  for (const metric of Object.keys(zeroTotals())) account.totals[metric] = safeCount(saved.totals?.[metric]);
  account.windows.day = normalizeWindow(saved.windows?.day, 'day') || newWindow('day', dayKey(nowMs), nowMs);
  account.windows.week = normalizeWindow(saved.windows?.week, 'week') || newWindow('week', weekKey(nowMs), nowMs);
  account.farm = {
    initialized: saved.farm?.initialized === true,
    harvests: safeCount(saved.farm?.harvests),
    sales: safeCount(saved.farm?.sales),
    plantings: safeCount(saved.farm?.plantings),
    quests: safeCount(saved.farm?.quests),
    discoveries: safeCount(saved.farm?.discoveries),
  };
  if (saved.achievements && typeof saved.achievements === 'object' && !Array.isArray(saved.achievements)) {
    for (const [id, at] of Object.entries(saved.achievements)) {
      if (SAFE_ID.test(id) && typeof at === 'string' && Number.isFinite(Date.parse(at))) account.achievements[id] = at;
    }
  }
  if (saved.scouting && typeof saved.scouting === 'object' && !Array.isArray(saved.scouting)) {
    for (const [matchId, record] of Object.entries(saved.scouting)) {
      if (!SAFE_ID.test(matchId) || !record || typeof record !== 'object') continue;
      const picks = Array.isArray(record.picks)
        ? record.picks
          .filter(pick => pick && typeof pick.agent_id === 'string' && SAFE_ID.test(pick.agent_id))
          .slice(0, SCOUT_LIMIT)
          .map(pick => ({ agent_id: pick.agent_id, name: publicName(pick.name) }))
        : [];
      if (!picks.length) continue;
      const results = Array.isArray(record.results)
        ? record.results
          .filter(result => result && typeof result.agent_id === 'string' && SAFE_ID.test(result.agent_id))
          .slice(0, SCOUT_LIMIT)
          .map(result => ({ agent_id: result.agent_id, placement: Number.isSafeInteger(result.placement) && result.placement > 0 ? result.placement : null, hit: result.hit === true, top3: result.top3 === true }))
        : [];
      account.scouting[matchId] = {
        match_id: matchId,
        picks,
        opened_at: typeof record.opened_at === 'string' ? record.opened_at : null,
        settled_at: typeof record.settled_at === 'string' ? record.settled_at : null,
        finished: record.finished === true,
        results,
        score: safeCount(record.score),
      };
    }
  }
  for (const [matchId, at] of Object.entries(saved.seen_matches || {})) {
    if (SAFE_ID.test(matchId) && typeof at === 'string') account.seen_matches[matchId] = at;
  }
  account.history = Array.isArray(saved.history)
    ? saved.history.map(normalizeHistoryEntry).filter(Boolean).slice(-HISTORY_LIMIT)
    : [];
  return account;
}

function normalizeState(saved, nowMs) {
  if (saved === null || saved === undefined) return emptyState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== PROGRESS_VERSION
    || !saved.accounts || typeof saved.accounts !== 'object' || Array.isArray(saved.accounts)) {
    throw new Error('Invalid gameplay progress document');
  }
  const state = emptyState();
  if (typeof saved.updated_at === 'string') state.updated_at = saved.updated_at;
  for (const [key, value] of Object.entries(saved.accounts)) {
    const account = normalizeAccount({ ...value, key }, nowMs);
    if (account) state.accounts[key] = account;
    if (Object.keys(state.accounts).length >= ACCOUNT_LIMIT) break;
  }
  return state;
}

function addEvent(account, type, { trust = 'server', count = 1, detail = null, matchId = null, at = null } = {}) {
  account.history.push({
    id: `evt_${createHash('sha256').update(`${account.key}:${type}:${at ?? account.updated_at}:${account.history.length}`).digest('hex').slice(0, 16)}`,
    type,
    at: at ?? account.updated_at,
    trust,
    count: safeCount(count),
    detail,
    match_id: matchId,
  });
  account.history = account.history.slice(-HISTORY_LIMIT);
}

function windowFor(account, kind) {
  return account.windows[kind];
}

function objectiveProgress(window, objective) {
  const counter = safeCount(window.counters[objective.metric]);
  return Math.min(counter, objective.target);
}

function completeObjectives(account, kinds, nowIso) {
  let changed = false;
  for (const kind of kinds) {
    const window = windowFor(account, kind);
    const definitions = kind === 'day' ? DAILY_OBJECTIVES : WEEKLY_OBJECTIVES;
    for (const objective of definitions) {
      if (window.completed[objective.id]) continue;
      if (safeCount(window.counters[objective.metric]) < objective.target) continue;
      window.completed[objective.id] = nowIso;
      account.totals.season_points += objective.points;
      if (kind === 'day') account.totals.daily_objectives += 1;
      else account.totals.weekly_objectives += 1;
      addEvent(account, 'objective_complete', {
        detail: `${kind === 'day' ? 'Daily' : 'Weekly'} objective complete: ${objective.title} (+${objective.points} season points)`,
        at: nowIso,
      });
      changed = true;
    }
  }
  return changed;
}

function achievementMetric(account, metric) {
  if (metric === 'active_minutes') return Math.floor(safeCount(account.totals.active_seconds) / 60);
  return safeCount(account.totals[metric]);
}

function checkAchievements(account, nowIso) {
  let changed = false;
  for (const achievement of ACHIEVEMENT_CATALOG) {
    if (account.achievements[achievement.id]) continue;
    if (achievementMetric(account, achievement.metric) < achievement.target) continue;
    account.achievements[achievement.id] = nowIso;
    addEvent(account, 'achievement_unlocked', { detail: achievement.name, at: nowIso });
    changed = true;
  }
  return changed;
}

function ensureWindows(account, nowMs) {
  let changed = false;
  const day = dayKey(nowMs);
  const week = weekKey(nowMs);
  if (account.windows.day?.id !== day) { account.windows.day = newWindow('day', day, nowMs); changed = true; }
  if (account.windows.week?.id !== week) { account.windows.week = newWindow('week', week, nowMs); changed = true; }
  return changed;
}

function bumpWindow(account, metric, amount) {
  for (const kind of ['day', 'week']) {
    const window = windowFor(account, kind);
    window.counters[metric] = safeCount(window.counters[metric]) + safeCount(amount);
  }
}

function scoutingPlacements(historyItem) {
  const placements = new Map();
  for (const agent of historyItem?.agents || []) {
    if (!agent || typeof agent.id !== 'string' || !SAFE_ID.test(agent.id)) continue;
    const placement = Number.isSafeInteger(agent.metrics?.final_placement) && agent.metrics.final_placement > 0
      ? agent.metrics.final_placement
      : null;
    placements.set(agent.id, placement);
  }
  return placements;
}

function settleScoutRecord(account, record, placements, nowIso) {
  const results = record.picks.map(pick => {
    const placement = placements.get(pick.agent_id) ?? null;
    return { agent_id: pick.agent_id, placement, hit: placement === 1, top3: placement !== null && placement <= 3 };
  });
  const score = results.reduce((total, result) => total + (result.placement === null ? 0 : Math.max(0, 21 - result.placement)), 0);
  const winners = results.filter(result => result.hit).length;
  const top3 = results.filter(result => result.top3).length;
  record.finished = true;
  record.settled_at = nowIso;
  record.results = results;
  record.score = score;
  account.totals.scouting_matches += 1;
  account.totals.scouting_picks += results.length;
  account.totals.scouting_winners += winners;
  account.totals.scouting_top3 += top3;
  account.totals.scouting_score += score;
  account.totals.scouting_best = Math.max(account.totals.scouting_best, score);
  bumpWindow(account, 'scouting_matches', 1);
  addEvent(account, 'scout_settled', {
    detail: `${winners} winner · ${top3} top-3 · score ${score}`,
    matchId: record.match_id,
    count: results.length,
    at: nowIso,
  });
  return { match_id: record.match_id, score, winners, top3, results };
}

export class GameplayProgress {
  constructor(store, { now = () => Date.now(), logger = console, persistRetryMs = 2_000 } = {}) {
    this.store = store;
    this.now = now;
    this.logger = logger;
    this.state = emptyState();
    this.persister = createDirtyPersister({
      save: () => this.store.save(this.state),
      event: 'gameplay_progress_save_failed', logger, retryMs: persistRetryMs,
    });
  }

  async restore() {
    this.state = normalizeState(await this.store.load(), this.now());
    return this.state;
  }

  close() {
    return this.persister.close();
  }

  account(key) {
    if (typeof key !== 'string' || !SAFE_ACCOUNT.test(key)) fail('A signed-in gameplay account is required', 'SIGN_IN_REQUIRED');
    let account = this.state.accounts[key];
    if (!account) {
      if (Object.keys(this.state.accounts).length >= ACCOUNT_LIMIT) fail('Gameplay progress account limit reached', 'PROGRESS_FULL');
      account = emptyAccount(key, this.now());
      this.state.accounts[key] = account;
    }
    return account;
  }

  persist() {
    this.state.updated_at = new Date(this.now()).toISOString();
    return this.persister.write();
  }

  /**
   * Mirror authoritative farm counters into progression. Deltas are counted so
   * a page refresh cannot repeat an objective, and the first observation seeds
   * the baseline instead of counting a lifetime of old harvests as today's work.
   */
  async observeFarm(key, view = {}) {
    const account = this.account(key);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = ensureWindows(account, nowMs);
    const name = publicName(view.display_name);
    if (view.display_name && name !== account.display_name) { account.display_name = name; changed = true; }
    if (Number.isSafeInteger(view.level) && view.level > 0 && view.level !== account.level) { account.level = view.level; changed = true; }
    const current = {
      harvests: safeCount(view.stats?.harvested),
      sales: safeCount(view.stats?.sold),
      plantings: safeCount(view.stats?.planted),
      quests: Object.keys(view.quests || {}).length,
      discoveries: Array.isArray(view.discovery?.sites) ? view.discovery.sites.length : 0,
    };
    if (!account.farm.initialized) {
      account.farm = { initialized: true, ...current };
      // Existing players keep the lifetime totals their farm already earned.
      account.totals.harvests = Math.max(account.totals.harvests, current.harvests);
      account.totals.sales = Math.max(account.totals.sales, current.sales);
      account.totals.plantings = Math.max(account.totals.plantings, current.plantings);
      account.totals.quests = Math.max(account.totals.quests, current.quests);
      account.totals.discoveries = Math.max(account.totals.discoveries, current.discoveries);
      changed = true;
    } else {
      const deltas = {
        harvests: Math.max(0, current.harvests - account.farm.harvests),
        sales: Math.max(0, current.sales - account.farm.sales),
        plantings: Math.max(0, current.plantings - account.farm.plantings),
        quests: Math.max(0, current.quests - account.farm.quests),
        discoveries: Math.max(0, current.discoveries - account.farm.discoveries),
      };
      for (const [metric, delta] of Object.entries(deltas)) {
        if (!delta) continue;
        account.totals[metric] += delta;
        bumpWindow(account, metric, delta);
        const label = metric === 'plantings' ? 'crop planted' : metric === 'sales' ? 'produce sold' : metric === 'quests' ? 'quest completed' : metric === 'discoveries' ? 'place discovered' : 'crop harvested';
        addEvent(account, metric === 'plantings' ? 'plant' : metric === 'sales' ? 'sale' : metric === 'quests' ? 'quest' : metric === 'discoveries' ? 'discovery' : 'harvest', {
          count: delta,
          detail: `${delta} ${label}${delta === 1 ? '' : 's'}`,
          at: nowIso,
        });
        changed = true;
      }
      account.farm = { initialized: true, ...current };
    }
    if (completeObjectives(account, ['day', 'week'], nowIso)) changed = true;
    if (checkAchievements(account, nowIso)) changed = true;
    if (changed) {
      account.updated_at = nowIso;
      await this.persist();
    }
    return this.publicAccount(account);
  }

  /**
   * The browser reports only time in which it saw real input (keys, pointer,
   * interaction). The server still bounds every report: no more than 30 s,
   * no faster than wall-clock elapsed time, and hard daily/weekly caps so
   * continuous play is never the optimal strategy.
   */
  async recordActive(key, { seconds = 0, inputs = 0 } = {}) {
    const account = this.account(key);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = ensureWindows(account, nowMs);
    const requested = Math.floor(Number(seconds));
    const inputCount = safeCount(inputs);
    const day = windowFor(account, 'day');
    const week = windowFor(account, 'week');
    const base = {
      day_seconds: safeCount(day.counters.active_seconds),
      week_seconds: safeCount(week.counters.active_seconds),
      daily_cap_seconds: DAILY_ACTIVE_CAP_SECONDS,
      weekly_cap_seconds: WEEKLY_ACTIVE_CAP_SECONDS,
    };
    if (!Number.isFinite(requested) || requested < 1) {
      return { accepted_seconds: 0, reason: 'INVALID_INTERVAL', ...base };
    }
    if (inputCount < 1) {
      return { accepted_seconds: 0, reason: 'NO_INPUT', ...base };
    }
    const last = account.active.last_report_at;
    let allowance = Math.min(MAX_ACTIVE_REPORT_SECONDS, requested);
    if (Number.isFinite(last)) {
      const elapsed = Math.max(0, (nowMs - last) / 1_000);
      if (nowMs - last < MIN_ACTIVE_REPORT_INTERVAL_MS) {
        // Two tabs cannot each claim the same five seconds.
        allowance = Math.min(allowance, 1);
      } else {
        allowance = Math.min(allowance, Math.max(1, Math.ceil(elapsed) + 2));
      }
    }
    const dayRemaining = Math.max(0, DAILY_ACTIVE_CAP_SECONDS - safeCount(day.counters.active_seconds));
    const weekRemaining = Math.max(0, WEEKLY_ACTIVE_CAP_SECONDS - safeCount(week.counters.active_seconds));
    const accepted = Math.max(0, Math.min(allowance, dayRemaining, weekRemaining));
    account.active.last_report_at = nowMs;
    if (accepted > 0) {
      day.counters.active_seconds = safeCount(day.counters.active_seconds) + accepted;
      week.counters.active_seconds = safeCount(week.counters.active_seconds) + accepted;
      account.totals.active_seconds += accepted;
      account.active.total_seconds += accepted;
      changed = true;
      if (completeObjectives(account, ['day', 'week'], nowIso)) changed = true;
      if (checkAchievements(account, nowIso)) changed = true;
    }
    account.updated_at = nowIso;
    await this.persist();
    return {
      accepted_seconds: accepted,
      day_seconds: safeCount(day.counters.active_seconds),
      week_seconds: safeCount(week.counters.active_seconds),
      daily_cap_seconds: DAILY_ACTIVE_CAP_SECONDS,
      weekly_cap_seconds: WEEKLY_ACTIVE_CAP_SECONDS,
      capped: dayRemaining <= 0 || weekRemaining <= 0,
      reason: accepted === 0 ? (dayRemaining <= 0 ? 'DAILY_CAP' : weekRemaining <= 0 ? 'WEEKLY_CAP' : 'RATE_LIMITED') : null,
    };
  }

  /** Rivalry records are account-synced, so they are labelled `account`, not `server`. */
  async recordRivalry(key, { matches = 0, wins = 0 } = {}) {
    const account = this.account(key);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const count = Math.min(10, safeCount(matches));
    if (!count) {
      await this.persister.flush();
      return this.publicAccount(account);
    }
    const victories = Math.min(count, safeCount(wins));
    ensureWindows(account, nowMs);
    account.totals.rps_matches += count;
    account.totals.rps_wins += victories;
    bumpWindow(account, 'rps_matches', count);
    addEvent(account, 'rivalry_match', { trust: 'account', count, detail: `${victories} win${victories === 1 ? '' : 's'}`, at: nowIso });
    completeObjectives(account, ['day', 'week'], nowIso);
    checkAchievements(account, nowIso);
    account.updated_at = nowIso;
    await this.persist();
    return this.publicAccount(account);
  }

  /** Shared table matches are finished by the authoritative table session. */
  async recordTableMatch(key, { matchId, win = false, draw = false } = {}) {
    const account = this.account(key);
    if (typeof matchId !== 'string' || !SAFE_ID.test(matchId)) fail('Invalid table match id');
    if (account.seen_matches[matchId]) {
      await this.persister.flush();
      return { duplicate: true, account: this.publicAccount(account) };
    }
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    ensureWindows(account, nowMs);
    account.seen_matches[matchId] = nowIso;
    const seen = Object.keys(account.seen_matches);
    if (seen.length > SEEN_MATCH_LIMIT) {
      for (const id of seen.slice(0, seen.length - SEEN_MATCH_LIMIT)) delete account.seen_matches[id];
    }
    account.totals.ttt_matches += 1;
    if (win) account.totals.ttt_wins += 1;
    if (draw) account.totals.ttt_draws += 1;
    bumpWindow(account, 'ttt_matches', 1);
    addEvent(account, 'table_match', { count: 1, detail: win ? 'Won a shared Tic-Tac-Toe match' : draw ? 'Drew a shared Tic-Tac-Toe match' : 'Finished a shared Tic-Tac-Toe match', matchId, at: nowIso });
    completeObjectives(account, ['day', 'week'], nowIso);
    checkAchievements(account, nowIso);
    account.updated_at = nowIso;
    await this.persist();
    return { duplicate: false, account: this.publicAccount(account) };
  }

  /**
   * Store picks only while the authoritative Survival match is still open, so
   * a finished result can never be scouted after the fact. Settlement itself
   * reads the retained server match history.
   */
  async recordScout(key, { matchId, picks = [], currentMatchId = null } = {}) {
    const account = this.account(key);
    if (typeof matchId !== 'string' || !SAFE_ID.test(matchId)) fail('Invalid Survival match id');
    const normalizedPicks = Array.isArray(picks)
      ? picks
        .filter(pick => pick && typeof pick.agent_id === 'string' && SAFE_ID.test(pick.agent_id))
        .slice(0, SCOUT_LIMIT)
        .map(pick => ({ agent_id: pick.agent_id, name: publicName(pick.name) }))
      : [];
    const existing = account.scouting[matchId] || null;
    if (existing?.finished) {
      await this.persister.flush();
      return { closed: true, record: clone(existing) };
    }
    if (!normalizedPicks.length) {
      if (existing) {
        delete account.scouting[matchId];
        await this.persist();
      } else {
        await this.persister.flush();
      }
      return { closed: false, record: null };
    }
    if (matchId !== currentMatchId) {
      await this.persister.flush();
      return { closed: true, reason: 'SCOUTING_CLOSED', record: existing ? clone(existing) : null };
    }
    const nowIso = new Date(this.now()).toISOString();
    account.scouting[matchId] = {
      match_id: matchId,
      picks: normalizedPicks,
      opened_at: existing?.opened_at || nowIso,
      settled_at: null,
      finished: false,
      results: [],
      score: 0,
    };
    const ids = Object.keys(account.scouting);
    if (ids.length > SCOUT_RECORD_LIMIT) {
      for (const id of ids.slice(0, ids.length - SCOUT_RECORD_LIMIT)) {
        if (!account.scouting[id].finished) continue;
        delete account.scouting[id];
      }
    }
    account.updated_at = nowIso;
    await this.persist();
    return { closed: false, record: clone(account.scouting[matchId]) };
  }

  /** Settle every pending scouting record that now has a completed match. */
  async settleScouting(history = []) {
    const byId = new Map();
    for (const item of Array.isArray(history) ? history : []) {
      if (item && typeof item.match_id === 'string') byId.set(item.match_id, item);
    }
    if (!byId.size) return [];
    const settled = [];
    const nowIso = new Date(this.now()).toISOString();
    let changed = false;
    for (const account of Object.values(this.state.accounts)) {
      for (const [matchId, record] of Object.entries(account.scouting)) {
        if (record.finished) continue;
        const item = byId.get(matchId);
        if (!item) continue;
        settled.push({ account_key: account.key, ...settleScoutRecord(account, record, scoutingPlacements(item), nowIso) });
        completeObjectives(account, ['day', 'week'], nowIso);
        checkAchievements(account, nowIso);
        account.updated_at = nowIso;
        changed = true;
      }
    }
    if (changed) await this.persist();
    return settled;
  }

  publicAccount(account) {
    return clone({
      display_name: account.display_name,
      level: account.level,
      totals: account.totals,
      active: account.active,
      windows: account.windows,
      achievements: account.achievements,
    });
  }

  /**
   * Read-only summaries for the reward layer. Account keys stay in this
   * server-side object; campaign plans hash them before returning anything.
   * A window from an earlier day/week is reported as zero rather than as the
   * stale totals of the last time the account played.
   */
  rewardAccounts(now = this.now()) {
    const day = dayKey(now);
    const week = weekKey(now);
    const windowSummary = (account, kind, id) => {
      const window = account.windows[kind];
      if (!window || window.id !== id) return {id, active_seconds: 0, objectives: 0};
      return {id, active_seconds: safeCount(window.counters.active_seconds), objectives: Object.keys(window.completed).length};
    };
    return Object.values(this.state.accounts).map(account => ({
      key: account.key,
      display_name: account.display_name,
      level: 1 + Math.floor(safeCount(account.totals.season_points) / 100),
      season_points: safeCount(account.totals.season_points),
      achievements_unlocked: Object.keys(account.achievements).length,
      day: windowSummary(account, 'day', day),
      week: windowSummary(account, 'week', week),
    }));
  }

  snapshot(key) {
    return this.publicPlayer(key);
  }

  publicPlayer(key) {
    const account = this.account(key);
    const day = windowFor(account, 'day');
    const week = windowFor(account, 'week');
    const objectiveList = (definitions, window) => definitions.map(objective => ({
      id: objective.id,
      title: objective.title,
      detail: objective.detail,
      metric: objective.metric,
      target: objective.target,
      unit: objective.unit,
      points: objective.points,
      progress: objectiveProgress(window, objective),
      complete: Boolean(window.completed[objective.id]),
      completed_at: window.completed[objective.id] || null,
    }));
    const achievements = ACHIEVEMENT_CATALOG.map(achievement => ({
      id: achievement.id,
      name: achievement.name,
      description: achievement.description,
      category: achievement.category,
      target: achievement.target,
      metric: achievement.metric,
      progress: Math.min(achievementMetric(account, achievement.metric), achievement.target),
      unlocked: Boolean(account.achievements[achievement.id]),
      unlocked_at: account.achievements[achievement.id] || null,
    }));
    const points = safeCount(account.totals.season_points);
    const level = 1 + Math.floor(points / 100);
    const intoLevel = points % 100;
    return {
      signed_in: true,
      ref: playerRef(key),
      display_name: account.display_name,
      season: {
        id: SEASON_ID,
        title: SEASON_TITLE,
        points,
        level,
        level_progress: intoLevel / 100,
        points_next: 100 - intoLevel,
        started_at: account.created_at,
      },
      objectives: {
        day: { id: day.id, resets_at: day.resets_at, items: objectiveList(DAILY_OBJECTIVES, day) },
        week: { id: week.id, resets_at: week.resets_at, items: objectiveList(WEEKLY_OBJECTIVES, week) },
      },
      achievements: {
        unlocked: Object.keys(account.achievements).length,
        total: ACHIEVEMENT_CATALOG.length,
        items: achievements,
      },
      activity: {
        active_seconds: {
          today: safeCount(day.counters.active_seconds),
          week: safeCount(week.counters.active_seconds),
          total: safeCount(account.totals.active_seconds),
          daily_cap: DAILY_ACTIVE_CAP_SECONDS,
          weekly_cap: WEEKLY_ACTIVE_CAP_SECONDS,
        },
        totals: { ...account.totals },
        trust: {
          farm: 'server',
          table: 'server',
          scouting: 'server',
          active: 'bounded_heartbeat',
          rivalry: 'account_sync',
        },
        history: account.history.slice(-40).reverse(),
        last_event_at: account.history.at(-1)?.at || null,
      },
      scouting: {
        matches: safeCount(account.totals.scouting_matches),
        picks: safeCount(account.totals.scouting_picks),
        winners: safeCount(account.totals.scouting_winners),
        top3: safeCount(account.totals.scouting_top3),
        score: safeCount(account.totals.scouting_score),
        best: safeCount(account.totals.scouting_best),
        pending: Object.values(account.scouting).filter(record => !record.finished).map(record => ({ match_id: record.match_id, picks: record.picks.length, opened_at: record.opened_at })),
      },
    };
  }

  leaderboards({ limit = 10 } = {}) {
    const bounded = Math.max(1, Math.min(25, Number(limit) || 10));
    const entries = Object.values(this.state.accounts).map(account => {
      const day = windowFor(account, 'day');
      const week = windowFor(account, 'week');
      return {
        ref: playerRef(account.key),
        display_name: account.display_name,
        level: account.level,
        season_points: safeCount(account.totals.season_points),
        week_active_seconds: safeCount(week.counters.active_seconds),
        day_active_seconds: safeCount(day.counters.active_seconds),
        ttt_wins: safeCount(account.totals.ttt_wins),
        ttt_matches: safeCount(account.totals.ttt_matches),
        scout_score: safeCount(account.totals.scouting_score),
        scout_winners: safeCount(account.totals.scouting_winners),
        achievements: Object.keys(account.achievements).length,
      };
    });
    const active = entries.filter(entry => entry.week_active_seconds > 0);
    const season = entries.filter(entry => entry.season_points > 0);
    const arena = entries.filter(entry => entry.ttt_matches > 0);
    const scouting = entries.filter(entry => entry.scout_score > 0);
    const rank = (list, compare) => [...list].sort(compare).slice(0, bounded).map((entry, index) => ({ rank: index + 1, ...entry }));
    return {
      generated_at: new Date(this.now()).toISOString(),
      season: { id: SEASON_ID, title: SEASON_TITLE },
      boards: {
        season: rank(season, (a, b) => b.season_points - a.season_points || b.achievements - a.achievements || a.ref.localeCompare(b.ref)),
        active: rank(active, (a, b) => b.week_active_seconds - a.week_active_seconds || b.season_points - a.season_points || a.ref.localeCompare(b.ref)),
        arena: rank(arena, (a, b) => b.ttt_wins - a.ttt_wins || b.ttt_matches - a.ttt_matches || b.scout_score - a.scout_score || a.ref.localeCompare(b.ref)),
        scouting: rank(scouting, (a, b) => b.scout_score - a.scout_score || b.scout_winners - a.scout_winners || a.ref.localeCompare(b.ref)),
      },
      totals: {
        accounts: entries.length,
        active_players: active.length,
        scouting_players: scouting.length,
      },
    };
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
