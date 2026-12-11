/**
 * Developer-sponsored inference campaign.
 *
 * This is the operator workflow on top of services that already exist:
 * - `GameplayProgress` owns verified activity, season objectives and
 *   achievements (anti-AFK caps included).
 * - `InferenceCreditGateway` owns the single promotional-credit ledger, its
 *   global budget, per-account cap and idempotent request ids.
 *
 * This module only decides who qualifies for the campaign, computes a
 * transparent reward, and asks the gateway to grant it. It never creates a
 * second ledger, a token, a SOL reward or a payout. Promotional inference
 * credits are spend-only and never payout-eligible.
 *
 * Award request ids are deterministic per campaign, window and account, so a
 * retry (or an automatic run racing an operator run) reuses the existing grant.
 */

import { createHash } from 'node:crypto';
import { dayKey, weekKey } from './gameplay-progress.js';

export const CAMPAIGN_SETTINGS_VERSION = 1;
const CAMPAIGN_ID = /^[a-z0-9][a-z0-9-]{2,40}$/;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function fail(message, code = 'INVALID_CAMPAIGN_SETTING') {
  throw Object.assign(new Error(message), {code, status: 400});
}
function integer(value, name, {min = 0, max = MAX_SAFE} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${name} must be an integer between ${min} and ${max}`);
  return value;
}
function boolean(value, name) {
  if (typeof value !== 'boolean') fail(`${name} must be a boolean`);
  return value;
}
function timestamp(value, name) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail(`${name} must be an ISO timestamp or null`);
  return new Date(Date.parse(value)).toISOString();
}
function title(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120) fail('campaign.title must be a non-empty string of at most 120 characters');
  return value.trim();
}

function defaultWindow(reward, minActive, minObjectives) {
  return {min_active_seconds: minActive, min_objectives: minObjectives, reward_credits: reward};
}

/**
 * Off by default. The seeded values are a deliberately small public-beta
 * campaign: 500 spend-only credits in total, at most 50 per account, with
 * rewards tied to verified daily/weekly objectives rather than screen time.
 */
export function defaultCampaignSettings() {
  return {
    version: CAMPAIGN_SETTINGS_VERSION,
    enabled: false,
    id: 'beta-inference-1',
    title: 'Public beta · play and earn AI inference',
    starts_at: null,
    ends_at: null,
    mode: 'approval',
    budget_credits: 500,
    per_account_cap_credits: 50,
    max_grants_per_run: 10,
    daily: defaultWindow(5, 300, 1),
    weekly: defaultWindow(20, 1_800, 4),
    achievement: {min_unlocked: 3, reward_credits: 10},
    event: {min_points: 10, reward_credits: 15},
  };
}

export function normalizeCampaignSettings(input, current = defaultCampaignSettings()) {
  const merged = {...current, ...(input || {})};
  const daily = {...current.daily, ...(input?.daily || {})};
  const weekly = {...current.weekly, ...(input?.weekly || {})};
  const achievement = {...current.achievement, ...(input?.achievement || {})};
  const event = {...current.event, ...(input?.event || {})};
  const startsAt = timestamp(merged.starts_at, 'campaign.starts_at');
  const endsAt = timestamp(merged.ends_at, 'campaign.ends_at');
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) fail('campaign.ends_at must be after campaign.starts_at');
  const budget = integer(merged.budget_credits, 'campaign.budget_credits', {min: 0, max: 1_000_000_000});
  const perAccount = integer(merged.per_account_cap_credits, 'campaign.per_account_cap_credits', {min: 0, max: 1_000_000_000});
  if (budget > 0 && perAccount > budget) fail('campaign.per_account_cap_credits must not exceed campaign.budget_credits');
  const normalized = {
    version: CAMPAIGN_SETTINGS_VERSION,
    enabled: boolean(merged.enabled ?? false, 'campaign.enabled'),
    id: String(merged.id || ''),
    title: title(merged.title),
    starts_at: startsAt,
    ends_at: endsAt,
    mode: merged.mode === 'auto' || merged.mode === 'approval' ? merged.mode : fail('campaign.mode must be approval or auto'),
    budget_credits: budget,
    per_account_cap_credits: perAccount,
    max_grants_per_run: integer(merged.max_grants_per_run, 'campaign.max_grants_per_run', {min: 1, max: 100}),
    daily: {
      min_active_seconds: integer(daily.min_active_seconds, 'campaign.daily.min_active_seconds', {min: 0, max: 86_400}),
      min_objectives: integer(daily.min_objectives, 'campaign.daily.min_objectives', {min: 0, max: 20}),
      reward_credits: integer(daily.reward_credits, 'campaign.daily.reward_credits', {min: 0, max: 1_000_000}),
    },
    weekly: {
      min_active_seconds: integer(weekly.min_active_seconds, 'campaign.weekly.min_active_seconds', {min: 0, max: 604_800}),
      min_objectives: integer(weekly.min_objectives, 'campaign.weekly.min_objectives', {min: 0, max: 50}),
      reward_credits: integer(weekly.reward_credits, 'campaign.weekly.reward_credits', {min: 0, max: 1_000_000}),
    },
    achievement: {
      min_unlocked: integer(achievement.min_unlocked, 'campaign.achievement.min_unlocked', {min: 0, max: 100}),
      reward_credits: integer(achievement.reward_credits, 'campaign.achievement.reward_credits', {min: 0, max: 1_000_000}),
    },
    event: {
      min_points: integer(event.min_points, 'campaign.event.min_points', {min: 0, max: 1_000_000}),
      reward_credits: integer(event.reward_credits, 'campaign.event.reward_credits', {min: 0, max: 1_000_000}),
    },
  };
  if (!CAMPAIGN_ID.test(normalized.id)) fail('campaign.id must be 3-41 lowercase letters, numbers or dashes');
  if (normalized.enabled) {
    if (budget === 0) fail('campaign.budget_credits must be positive before the campaign can be enabled');
    if (perAccount === 0) fail('campaign.per_account_cap_credits must be positive before the campaign can be enabled');
    if (!normalized.daily.reward_credits && !normalized.weekly.reward_credits && !normalized.achievement.reward_credits && !normalized.event.reward_credits) {
      fail('At least one campaign reward must be positive before the campaign can be enabled');
    }
    if (normalized.mode === 'auto' && normalized.max_grants_per_run > 25) fail('Automatic campaigns are limited to 25 grants per run');
  }
  return normalized;
}

export function campaignAccountRef(accountKey) {
  return `campaign_${createHash('sha256').update(String(accountKey)).digest('hex').slice(0, 16)}`;
}

export function campaignRequestId(campaignId, kind, windowId, accountKey) {
  const suffix = campaignAccountRef(accountKey).slice('campaign_'.length);
  const requestId = `campaign-${campaignId}-${kind}-${windowId}-${suffix}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{7,95}$/.test(requestId)) fail('Derived campaign request id is outside the gateway limits', 'INVALID_CAMPAIGN_REQUEST_ID');
  return requestId;
}

export function campaignGrantPrefix(campaignId) {
  return `campaign-${campaignId}-`;
}

function windowResets(kind, windowId) {
  const start = Date.parse(`${windowId}T00:00:00.000Z`);
  return new Date(start + (kind === 'day' ? 86_400_000 : 7 * 86_400_000)).toISOString();
}

function publicWindow(window, definition, kind, windowId) {
  return {
    id: windowId,
    resets_at: windowResets(kind, windowId),
    active_seconds: window?.active_seconds || 0,
    objectives_completed: window?.objectives || 0,
    min_active_seconds: definition.min_active_seconds,
    min_objectives: definition.min_objectives,
    reward_credits: definition.reward_credits,
    eligible: Boolean(window && window.active_seconds >= definition.min_active_seconds && window.objectives >= definition.min_objectives && definition.reward_credits > 0),
  };
}

/**
 * Server-side campaign runner. Ranking is pure; granting is delegated to the
 * existing promotional gateway so there is exactly one promo ledger and cap.
 */
export class InferenceCampaign {
  constructor({progress, gateway, settings, events = null, now = () => Date.now(), logger = console, paused = () => false}) {
    if (!progress || typeof progress.rewardAccounts !== 'function') throw new Error('InferenceCampaign requires GameplayProgress');
    if (!gateway) throw new Error('InferenceCampaign requires an InferenceCreditGateway');
    if (!settings?.snapshot) throw new Error('InferenceCampaign requires EconomyOperatorSettings');
    this.progress = progress;
    this.gateway = gateway;
    this.settings = settings;
    this.now = now;
    this.logger = logger;
    this.paused = paused;
    this.events = events && (typeof events.rewardAccounts === 'function' || typeof events.eligibility === 'function') ? events : null;
  }

  get config() {
    return this.settings.snapshot().campaign || defaultCampaignSettings();
  }

  publicRules() {
    const config = this.config;
    return {
      enabled: config.enabled,
      id: config.id,
      title: config.title,
      starts_at: config.starts_at,
      ends_at: config.ends_at,
      mode: config.mode,
      budget_credits: config.budget_credits,
      per_account_cap_credits: config.per_account_cap_credits,
      daily: {...config.daily},
      weekly: {...config.weekly},
      achievement: {...config.achievement},
      event: {...config.event, source: 'completed World Events results (Survival scouting championship)'},
      credits_note: 'Spend-only promotional inference credits for hosted conversations. Never transferable, token, SOL or payout-eligible.',
      verification: {
        activity: 'server-verified active seconds with input required, daily 2h and weekly 10h caps',
        objectives: 'server-owned daily and weekly objectives',
        achievements: 'server-owned achievement catalog',
      },
    };
  }

  /** Public aggregate only: no account keys, no per-account balances. */
  async publicStatus() {
    const config = this.config;
    let granted = 0;
    let grants = 0;
    if (this.gateway.config?.enabled && typeof this.gateway.promotionGrantsByPrefix === 'function') {
      const rows = await this.gateway.promotionGrantsByPrefix(campaignGrantPrefix(config.id), {limit: 5_000});
      granted = rows.reduce((sum, row) => sum + (Number(row.credits) || 0), 0);
      grants = rows.length;
    }
    return {
      granted_credits: granted,
      remaining_credits: Math.max(0, config.budget_credits - granted),
      grants,
      active: config.enabled && !this.paused()
        && (!config.starts_at || this.now() >= Date.parse(config.starts_at))
        && (!config.ends_at || this.now() < Date.parse(config.ends_at)),
    };
  }

  async _ledger(config) {
    const promotion = await this.gateway.promotionSummary();
    const prefix = campaignGrantPrefix(config.id);
    const rows = typeof this.gateway.promotionGrantsByPrefix === 'function'
      ? await this.gateway.promotionGrantsByPrefix(prefix, {limit: 5_000})
      : [];
    const byAccount = new Map();
    let total = 0;
    for (const row of rows) {
      const credits = Number(row.credits) || 0;
      total += credits;
      byAccount.set(row.account_key, (byAccount.get(row.account_key) || 0) + credits);
    }
    return {promotion, prefix, rows, byAccount, total};
  }

  async plan() {
    const config = this.config;
    const nowMs = this.now();
    const day = dayKey(nowMs);
    const week = weekKey(nowMs);
    const blockers = [];
    if (!config.enabled) blockers.push({code: 'CAMPAIGN_DISABLED', message: 'Enable the campaign in operator settings before awarding credits.'});
    if (this.paused()) blockers.push({code: 'EMERGENCY_PAUSED', message: 'The economic emergency pause or an operator pause is active.'});
    if (config.starts_at && nowMs < Date.parse(config.starts_at)) blockers.push({code: 'CAMPAIGN_NOT_STARTED', message: `The campaign starts ${config.starts_at}.`});
    if (config.ends_at && nowMs >= Date.parse(config.ends_at)) blockers.push({code: 'CAMPAIGN_ENDED', message: `The campaign ended ${config.ends_at}.`});
    const gatewayEnabled = Boolean(this.gateway.config?.enabled);
    let ledger = {promotion: {enabled: false, granted_credits: 0, budget_credits: 0, per_account_cap: 0}, rows: [], byAccount: new Map(), total: 0};
    if (gatewayEnabled) {
      ledger = await this._ledger(config);
      if (!(ledger.promotion.budget_credits > 0)) blockers.push({code: 'PROMOTION_NOT_FUNDED', message: 'The global promotional inference budget is zero.'});
    } else {
      blockers.push({code: 'INFERENCE_DISABLED', message: 'Hosted inference (and therefore promotional credits) is disabled by deployment configuration.'});
    }
    const remaining = Math.max(0, config.budget_credits - ledger.total);
    const accounts = this.progress.rewardAccounts(nowMs);
    // Read the event ledger once per plan; eligibility() is the fallback for
    // older event services.
    const eventByAccount = this.events
      ? (typeof this.events.rewardAccounts === 'function'
        ? this.events.rewardAccounts()
        : new Map(accounts.map(account => [account.key, this.events.eligibility(account.key)])))
      : new Map();
    const players = [];
    const awards = [];
    for (const account of accounts) {
      const dayAward = publicWindow(account.day, config.daily, 'day', day);
      const weekAward = publicWindow(account.week, config.weekly, 'week', week);
      const achievement = {
        unlocked: account.achievements_unlocked,
        min_unlocked: config.achievement.min_unlocked,
        reward_credits: config.achievement.reward_credits,
        eligible: account.achievements_unlocked >= config.achievement.min_unlocked && config.achievement.reward_credits > 0,
      };
      // World Events expose completed, server-verified results as evidence.
      // The campaign only reads them; the event service never grants credits.
      const eventResults = eventByAccount.get(account.key) || [];
      const rows = [];
      if (config.daily.reward_credits > 0) rows.push({kind: 'day', window_id: dayAward.id, ...dayAward});
      if (config.weekly.reward_credits > 0) rows.push({kind: 'week', window_id: weekAward.id, ...weekAward});
      if (config.achievement.reward_credits > 0) rows.push({kind: 'achievement', window_id: 'all', ...achievement});
      if (config.event.reward_credits > 0) {
        for (const result of eventResults) {
          if (!result.event_id || !(result.matches > 0) || result.points < config.event.min_points) continue;
          rows.push({kind: 'event', window_id: result.event_id, event_title: result.title, event_rank: result.rank,
            event_points: result.points, reward_credits: config.event.reward_credits, eligible: true});
        }
      }
      const player = {
        account_ref: campaignAccountRef(account.key),
        display_name: account.display_name,
        level: account.level,
        season_points: account.season_points,
        campaign_granted_credits: ledger.byAccount.get(account.key) || 0,
        day: dayAward,
        week: weekAward,
        achievement,
        event: {results: eventResults.map(result => ({event_id: result.event_id, title: result.title, rank: result.rank, points: result.points, matches: result.matches}))},
        awards: [],
      };
      // Awards for one account are evaluated richest-first and consume the
      // campaign per-account cap as they go, so the preview cannot promise two
      // awards that together exceed the cap.
      let capRemaining = Math.max(0, config.per_account_cap_credits - player.campaign_granted_credits);
      for (const row of [...rows].sort((a, b) => b.reward_credits - a.reward_credits)) {
        const requestId = campaignRequestId(config.id, row.kind, row.window_id, account.key);
        const prior = ledger.rows.find(grant => grant.request_id === requestId) || null;
        const capBlocked = Boolean(!prior && row.reward_credits > capRemaining);
        const award = {
          account_ref: player.account_ref,
          display_name: player.display_name,
          level: player.level,
          kind: row.kind,
          window_id: row.window_id,
          reward_credits: row.reward_credits,
          request_id: requestId,
          eligible: row.eligible,
          existing_grant: prior,
          cap_remaining_credits: capRemaining,
          cap_blocked: capBlocked,
        };
        if (!prior && !capBlocked) capRemaining -= row.reward_credits;
        player.awards.push(award);
        if (award.eligible) awards.push(award);
      }
      players.push(player);
    }
    const pending = awards.filter(award => !award.existing_grant && !award.cap_blocked);
    const pendingCredits = pending.reduce((sum, award) => sum + award.reward_credits, 0);
    if (pendingCredits > remaining) blockers.push({code: 'INSUFFICIENT_CAMPAIGN_BUDGET', message: `Pending awards need ${pendingCredits} credits but ${remaining} remain in this campaign.`, needed_credits: pendingCredits, remaining_credits: remaining});
    if (!pending.length) blockers.push({code: 'NO_ELIGIBLE_PLAYERS', message: 'No signed-in player meets the campaign criteria in this window yet.'});
    return {
      campaign: {id: config.id, title: config.title, enabled: config.enabled, mode: config.mode, starts_at: config.starts_at, ends_at: config.ends_at, budget_credits: config.budget_credits, per_account_cap_credits: config.per_account_cap_credits},
      window: {day, week},
      generated_at: new Date(nowMs).toISOString(),
      promotion: {enabled: gatewayEnabled, granted_credits: Number(ledger.promotion.granted_credits || 0), budget_credits: Number(ledger.promotion.budget_credits || 0), per_account_cap: Number(ledger.promotion.per_account_cap || 0)},
      campaign_ledger: {granted_credits: ledger.total, remaining_credits: remaining, grants: ledger.rows.length},
      players,
      awards,
      pending_credits: pendingCredits,
      blockers,
      executable: pending.length > 0 && !blockers.some(blocker => ['CAMPAIGN_DISABLED', 'CAMPAIGN_NOT_STARTED', 'CAMPAIGN_ENDED', 'EMERGENCY_PAUSED', 'INFERENCE_DISABLED', 'PROMOTION_NOT_FUNDED'].includes(blocker.code)),
    };
  }

  async award({actor, confirm} = {}) {
    if (confirm !== true) throw Object.assign(new Error('Awarding requires confirm: true'), {code: 'CONFIRMATION_REQUIRED', status: 400});
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), {code: 'INVALID_ACTOR', status: 403});
    const plan = await this.plan();
    const blocking = plan.blockers.filter(blocker => ['CAMPAIGN_DISABLED', 'CAMPAIGN_NOT_STARTED', 'CAMPAIGN_ENDED', 'EMERGENCY_PAUSED', 'INFERENCE_DISABLED', 'PROMOTION_NOT_FUNDED'].includes(blocker.code));
    if (blocking.length) throw Object.assign(new Error(blocking[0].message), {code: blocking[0].code, status: 409, plan});
    const config = this.config;
    const pending = plan.awards.filter(award => !award.existing_grant && !award.cap_blocked)
      .sort((a, b) => b.reward_credits - a.reward_credits || a.account_ref.localeCompare(b.account_ref))
      .slice(0, config.max_grants_per_run);
    // The public plan carries hashed references only. Resolve the hidden
    // account key server-side, at grant time, and never return it.
    const keyByRef = new Map(this.progress.rewardAccounts(this.now()).map(entry => [campaignAccountRef(entry.key), entry.key]));
    let remaining = plan.campaign_ledger.remaining_credits;
    const awarded = [];
    const duplicates = [];
    const failed = [];
    const skipped = [];
    for (const award of plan.awards.filter(item => item.existing_grant)) duplicates.push(award);
    for (const award of plan.awards.filter(item => !item.existing_grant && item.cap_blocked)) skipped.push({...award, code: 'PER_ACCOUNT_CAP'});
    for (const award of pending) {
      if (award.reward_credits > remaining) {
        skipped.push({...award, code: 'INSUFFICIENT_CAMPAIGN_BUDGET'});
        continue;
      }
      try {
        const accountKey = keyByRef.get(award.account_ref);
        if (!accountKey) throw Object.assign(new Error('Campaign account reference could not be resolved'), {code: 'CAMPAIGN_ACCOUNT_UNRESOLVED'});
        const result = await this.gateway.grantPromotion(accountKey, {
          credits: award.reward_credits,
          reason: `Inference campaign ${config.id} ${award.kind} ${award.window_id}: ${award.display_name} level ${award.level}`.slice(0, 240),
          actor,
          requestId: award.request_id,
        });
        if (result.duplicate) duplicates.push({...award, grant: result.grant});
        else {
          awarded.push({...award, grant: result.grant});
          remaining = Math.max(0, remaining - award.reward_credits);
        }
      } catch (error) {
        failed.push({...award, code: error.code || 'GRANT_FAILED', message: error.message});
      }
    }
    return {
      campaign_id: config.id,
      actor,
      awarded,
      duplicates,
      failed,
      skipped,
      awarded_credits: awarded.reduce((sum, award) => sum + award.reward_credits, 0),
      plan,
      completed_at: new Date(this.now()).toISOString(),
    };
  }

  /** Bounded automatic run. Re-reads settings every tick; idle unless auto. */
  async autoTick() {
    const config = this.config;
    if (!config.enabled || config.mode !== 'auto') return {skipped: true, reason: 'auto_not_enabled'};
    const plan = await this.plan();
    if (!plan.executable) return {skipped: true, blockers: plan.blockers.map(blocker => blocker.code)};
    return this.award({actor: 'system:auto-campaign', confirm: true});
  }
}
