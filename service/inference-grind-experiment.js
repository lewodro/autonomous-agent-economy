/**
 * Developer-funded inference grind league (experiment).
 *
 * The league ranks signed-in players from persisted world-farming activity and
 * pays the winners with promotional inference credits through the existing
 * InferenceCreditGateway. It is deliberately not a token, SOL or payout
 * programme:
 *
 * - Rewards are spend-only inference credits and are never payout-eligible.
 * - Only `clerk:` accounts can win, so every grant is attached to a signed-in
 *   identity rather than an anonymous guest or a wallet address.
 * - The operator must explicitly enable the experiment and confirm each award
 *   run. Nothing here signs, trades, spends treasury funds or moves SOL.
 * - Award request ids are deterministic per run and rank, so retries are
 *   idempotent through the gateway's existing unique grant constraint.
 *
 * The work window is limited by the data the world already persists:
 * lifetime `seconds_played`, XP, harvest/sale counters and `last_seen`. There is
 * no per-day activity ledger, so the league uses a recency gate plus minimum
 * play time and grind actions instead of pretending to know exact weekly hours.
 */

import { createHash, randomUUID } from 'node:crypto';

export const GRIND_SETTINGS_VERSION = 1;
export const GRIND_WEIGHT_KEYS = Object.freeze([
  'seconds_played',
  'xp',
  'harvested',
  'sold',
  'credits_from_sales',
]);

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function integer(value, name, {min = 0, max = MAX_SAFE} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Object.assign(new Error(`${name} must be an integer between ${min} and ${max}`), {code: 'INVALID_GRIND_SETTING', status: 400});
  }
  return value;
}

function boolean(value, name) {
  if (typeof value !== 'boolean') throw Object.assign(new Error(`${name} must be a boolean`), {code: 'INVALID_GRIND_SETTING', status: 400});
  return value;
}

export function defaultExperimentSettings() {
  return {
    version: GRIND_SETTINGS_VERSION,
    enabled: false,
    top_n: 10,
    min_seconds_played: 1_800,
    active_within_days: 7,
    min_grind_actions: 20,
    reward_credits: 100,
    rank_decay_bps: 8_000,
    weights: {
      seconds_played: 1,
      xp: 3,
      harvested: 60,
      sold: 25,
      credits_from_sales: 2,
    },
  };
}

export function normalizeExperimentSettings(input, current = defaultExperimentSettings()) {
  const merged = {...current, ...(input || {})};
  const weights = {...current.weights, ...(input?.weights || {})};
  const normalized = {
    version: GRIND_SETTINGS_VERSION,
    enabled: boolean(merged.enabled ?? false, 'experiment.enabled'),
    top_n: integer(merged.top_n, 'experiment.top_n', {min: 1, max: 50}),
    min_seconds_played: integer(merged.min_seconds_played, 'experiment.min_seconds_played', {min: 0, max: 31_536_000}),
    active_within_days: integer(merged.active_within_days, 'experiment.active_within_days', {min: 1, max: 365}),
    min_grind_actions: integer(merged.min_grind_actions, 'experiment.min_grind_actions', {min: 0, max: 10_000_000}),
    reward_credits: integer(merged.reward_credits, 'experiment.reward_credits', {min: 1, max: 1_000_000}),
    rank_decay_bps: integer(merged.rank_decay_bps, 'experiment.rank_decay_bps', {min: 1_000, max: 10_000}),
    weights: Object.fromEntries(GRIND_WEIGHT_KEYS.map(key => [key, integer(weights[key], `experiment.weights.${key}`, {min: 0, max: 1_000_000})])),
  };
  const total = grindRewardSchedule(normalized).reduce((sum, reward) => sum + reward, 0);
  if (!Number.isSafeInteger(total)) throw Object.assign(new Error('experiment reward schedule exceeds safe integer precision'), {code: 'INVALID_GRIND_SETTING', status: 400});
  return normalized;
}

/** Deterministic descending prize ladder; the top rank receives reward_credits. */
export function grindRewardSchedule(settings) {
  const schedule = [];
  let amount = settings.reward_credits;
  for (let index = 0; index < settings.top_n; index += 1) {
    schedule.push(amount);
    amount = Math.max(1, Math.floor((amount * settings.rank_decay_bps) / 10_000));
  }
  return schedule;
}

function finiteCount(value, max = MAX_SAFE) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(max, Math.floor(number));
}

function safeScore(components, weights) {
  let score = 0;
  for (const key of GRIND_WEIGHT_KEYS) {
    const product = components[key] * weights[key];
    score = Math.min(MAX_SAFE, score + (Number.isSafeInteger(product) ? product : MAX_SAFE));
  }
  return score;
}

export function accountRef(accountKey) {
  return `grind_${createHash('sha256').update(String(accountKey)).digest('hex').slice(0, 16)}`;
}

export function grindLevel(xp) {
  return 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 40));
}

function publicName(value) {
  return String(value || 'Farmer')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 60) || 'Farmer';
}

function evaluateAccount(account, settings, nowMs) {
  const secondsPlayed = finiteCount(account?.seconds_played);
  const xp = finiteCount(account?.xp);
  const harvested = finiteCount(account?.stats?.harvested);
  const sold = finiteCount(account?.stats?.sold);
  const creditsFromSales = finiteCount(account?.stats?.credits_from_sales);
  const components = {seconds_played: secondsPlayed, xp, harvested, sold, credits_from_sales: creditsFromSales};
  const score = safeScore(components, settings.weights);
  const lastSeenMs = Date.parse(account?.last_seen || '');
  const activeSeconds = settings.active_within_days * 86_400;
  const grindActions = harvested + sold;
  let reason = null;
  if (typeof account?.key !== 'string' || !account.key.startsWith('clerk:') || account.provider !== 'clerk') reason = 'SIGN_IN_REQUIRED';
  else if (!Number.isFinite(lastSeenMs)) reason = 'NO_ACTIVITY';
  else if (Math.max(0, nowMs - lastSeenMs) > activeSeconds * 1_000) reason = 'INACTIVE';
  else if (secondsPlayed < settings.min_seconds_played) reason = 'PLAYTIME_BELOW_MINIMUM';
  else if (grindActions < settings.min_grind_actions) reason = 'GRIND_ACTIONS_BELOW_MINIMUM';
  return {
    account_key: account.key,
    account_ref: accountRef(account.key),
    display_name: publicName(account.display_name),
    level: grindLevel(xp),
    score,
    seconds_played: secondsPlayed,
    xp,
    harvested,
    sold,
    credits_from_sales: creditsFromSales,
    last_seen: account.last_seen || null,
    eligible: reason === null,
    reason,
  };
}

function byScore(a, b) {
  return b.score - a.score
    || b.seconds_played - a.seconds_played
    || b.xp - a.xp
    || b.harvested - a.harvested
    || a.account_key.localeCompare(b.account_key);
}

function bySeconds(a, b) {
  return b.seconds_played - a.seconds_played || b.score - a.score || a.account_key.localeCompare(b.account_key);
}

function byXp(a, b) {
  return b.xp - a.xp || b.score - a.score || a.account_key.localeCompare(b.account_key);
}

function byHarvest(a, b) {
  return b.harvested - a.harvested || b.score - a.score || a.account_key.localeCompare(b.account_key);
}

/** Evaluate every persisted account without exposing account keys in public views. */
export function evaluateGrindAccounts({accounts, settings, now = Date.now()}) {
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const entries = Object.values(accounts || {})
    .filter(account => account && typeof account === 'object')
    .map(account => evaluateAccount(account, settings, Number.isFinite(nowMs) ? nowMs : Date.now()));
  return entries;
}

function rankEntries(entries) {
  return [...entries]
    .sort(byScore)
    .map((entry, index) => ({...entry, rank: index + 1}));
}

export function publicGrindEntry(entry) {
  return {
    rank: entry.rank ?? null,
    account_ref: entry.account_ref,
    display_name: entry.display_name,
    level: entry.level,
    score: entry.score,
    seconds_played: entry.seconds_played,
    xp: entry.xp,
    harvested: entry.harvested,
    sold: entry.sold,
  };
}

/** Public boards. Only eligible players are shown, so near-misses are never shamed. */
export function buildGrindLeaderboards({accounts, settings, now = Date.now(), limit = 25}) {
  const bounded = Math.max(1, Math.min(50, Number(limit) || 25));
  const entries = evaluateGrindAccounts({accounts, settings, now});
  const eligible = rankEntries(entries.filter(entry => entry.eligible));
  const pick = (list, sorter) => [...list].sort(sorter).slice(0, bounded).map((entry, index) => publicGrindEntry({...entry, rank: index + 1}));
  return {
    enabled: settings.enabled,
    eligible_count: eligible.length,
    excluded_count: entries.length - eligible.length,
    boards: {
      overall: eligible.slice(0, bounded).map(publicGrindEntry),
      longest: pick(eligible, bySeconds),
      best: pick(eligible, byXp),
      harvest: pick(eligible, byHarvest),
    },
    rewards: grindRewardSchedule(settings),
    rules: {
      top_n: settings.top_n,
      min_seconds_played: settings.min_seconds_played,
      active_within_days: settings.active_within_days,
      min_grind_actions: settings.min_grind_actions,
      reward_credits: settings.reward_credits,
      rank_decay_bps: settings.rank_decay_bps,
      credits: 'spend-only promotional inference credits; never payout-eligible',
    },
    generated_at: new Date(Number.isFinite(now) ? now : Date.now()).toISOString(),
  };
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{5,60}$/;

export function grindRunId(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') {
    return `grind-${new Date(now).toISOString().slice(0, 10)}`;
  }
  if (typeof value !== 'string' || !RUN_ID.test(value)) {
    throw Object.assign(new Error('run_id must be 6-61 characters of letters, numbers, colon, underscore or dash'), {code: 'INVALID_RUN_ID', status: 400});
  }
  return value;
}

export function grindRequestId(runId, rank) {
  const requestId = `grind-${runId}-${rank}`;
  if (requestId.length < 8 || requestId.length > 96) throw Object.assign(new Error('Derived grant request id is outside the gateway limits'), {code: 'INVALID_RUN_ID', status: 400});
  return requestId;
}

function grindReason(entry, runId, topN) {
  const reason = `Grind league ${runId} rank ${entry.rank}/${topN}: ${entry.seconds_played}s active, ${entry.xp} XP, ${entry.harvested} harvests, ${entry.sold} sales`;
  return reason.slice(0, 240);
}

/**
 * Server-side service wrapper. Ranking is pure; funding is delegated to the
 * existing promotional gateway so there is exactly one promo ledger and cap.
 */
export class InferenceGrindExperiment {
  constructor({farm, gateway, settings, now = () => Date.now()}) {
    if (!farm) throw new Error('InferenceGrindExperiment requires a WorldFarm');
    if (!gateway) throw new Error('InferenceGrindExperiment requires an InferenceCreditGateway');
    if (!settings?.snapshot) throw new Error('InferenceGrindExperiment requires EconomyOperatorSettings');
    this.farm = farm;
    this.gateway = gateway;
    this.settings = settings;
    this.now = now;
  }

  get config() {
    return this.settings.snapshot().experiment || defaultExperimentSettings();
  }

  leaderboard({limit = 25} = {}) {
    const config = this.config;
    return buildGrindLeaderboards({accounts: this.farm.state?.accounts || {}, settings: config, now: this.now(), limit});
  }

  async plan({runId, limit = 25} = {}) {
    const config = this.config;
    const resolvedRunId = grindRunId(runId, this.now());
    const leaderboard = this.leaderboard({limit: Math.max(limit, config.top_n)});
    const eligible = rankEntries(evaluateGrindAccounts({accounts: this.farm.state?.accounts || {}, settings: config, now: this.now()}).filter(entry => entry.eligible));
    const winners = eligible.slice(0, config.top_n);
    const schedule = grindRewardSchedule(config);
    const requestIds = winners.map((_, index) => grindRequestId(resolvedRunId, index + 1));
    const enabled = Boolean(this.gateway.config?.enabled);
    let promotion = {enabled: false, granted_credits: 0, budget_credits: 0, per_account_cap: 0};
    let existing = new Map();
    let accountTotals = new Map();
    if (enabled) {
      promotion = await this.gateway.promotionSummary();
      if (typeof this.gateway.promotionGrantsByRequestIds === 'function') {
        existing = await this.gateway.promotionGrantsByRequestIds(requestIds);
      }
      if (typeof this.gateway.promotionAccountTotals === 'function') {
        accountTotals = await this.gateway.promotionAccountTotals(winners.map(winner => winner.account_key));
      }
    }
    const awards = winners.map((winner, index) => {
      const reward = schedule[index];
      const requestId = requestIds[index];
      const prior = existing.get(requestId) || null;
      const alreadyGranted = Number(accountTotals.get(winner.account_key) || 0);
      const capRemaining = Math.max(0, Number(promotion.per_account_cap || 0) - alreadyGranted);
      return {
        ...winner,
        reward_credits: reward,
        request_id: requestId,
        existing_grant: prior,
        account_granted_credits: alreadyGranted,
        cap_remaining_credits: promotion.per_account_cap ? capRemaining : null,
        cap_blocked: Boolean(!prior && promotion.per_account_cap && reward > capRemaining),
      };
    });
    const pending = awards.filter(award => !award.existing_grant && !award.cap_blocked);
    const pendingCredits = pending.reduce((sum, award) => sum + award.reward_credits, 0);
    const blockers = [];
    if (!config.enabled) blockers.push({code: 'EXPERIMENT_DISABLED', message: 'Enable the grind experiment in settings before awarding credits.'});
    if (!enabled) blockers.push({code: 'INFERENCE_DISABLED', message: 'Hosted inference (and therefore promotional credits) is disabled by deployment configuration.'});
    else if (!(promotion.budget_credits > 0)) blockers.push({code: 'PROMOTION_NOT_FUNDED', message: 'The global promotional inference budget is zero.'});
    if (winners.length === 0) blockers.push({code: 'NO_ELIGIBLE_PLAYERS', message: 'No signed-in player meets the play-time, activity and grind-action thresholds yet.'});
    const remaining = Math.max(0, Number(promotion.budget_credits || 0) - Number(promotion.granted_credits || 0));
    if (pendingCredits > remaining) blockers.push({code: 'INSUFFICIENT_PROMO_BUDGET', message: `This run needs ${pendingCredits} credits but only ${remaining} remain in the promotional budget.`, needed_credits: pendingCredits, remaining_credits: remaining});
    if (awards.length > 0 && awards.every(award => award.cap_blocked)) blockers.push({code: 'PER_ACCOUNT_CAP', message: 'Every winner has reached the per-account promotional cap.'});
    return {
      run_id: resolvedRunId,
      enabled: config.enabled,
      gateway_enabled: enabled,
      generated_at: new Date(this.now()).toISOString(),
      rules: leaderboard.rules,
      schedule,
      promotion: {granted_credits: Number(promotion.granted_credits || 0), budget_credits: Number(promotion.budget_credits || 0), per_account_cap: Number(promotion.per_account_cap || 0), remaining_credits: remaining},
      winners,
      awards,
      boards: leaderboard.boards,
      pending_credits: pendingCredits,
      blockers,
      executable: blockers.length === 0 && pending.length > 0,
    };
  }

  async award({runId, actor, confirm} = {}) {
    if (confirm !== true) throw Object.assign(new Error('Awarding requires confirm: true'), {code: 'CONFIRMATION_REQUIRED', status: 400});
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), {code: 'INVALID_ACTOR', status: 403});
    const plan = await this.plan({runId});
    if (plan.blockers.length) {
      throw Object.assign(new Error(plan.blockers[0].message), {code: plan.blockers[0].code, status: 409, plan});
    }
    const awarded = [];
    const duplicates = [];
    const failed = [];
    for (const award of plan.awards) {
      if (award.existing_grant) {
        duplicates.push({...award, grant: award.existing_grant});
        continue;
      }
      if (award.cap_blocked) {
        failed.push({...award, code: 'PER_ACCOUNT_CAP'});
        continue;
      }
      try {
        const result = await this.gateway.grantPromotion(award.account_key, {
          credits: award.reward_credits,
          reason: grindReason(award, plan.run_id, plan.rules.top_n),
          actor,
          requestId: award.request_id,
        });
        (result.duplicate ? duplicates : awarded).push({...award, grant: result.grant});
      } catch (error) {
        failed.push({...award, code: error.code || 'GRANT_FAILED', message: error.message});
      }
    }
    return {
      run_id: plan.run_id,
      actor,
      awarded,
      duplicates,
      failed,
      awarded_credits: awarded.reduce((sum, award) => sum + award.reward_credits, 0),
      duplicate_credits: duplicates.reduce((sum, award) => sum + award.reward_credits, 0),
      pending_credits: plan.pending_credits,
      plan,
      completed_at: new Date(this.now()).toISOString(),
      batch_reference: `grind_${randomUUID()}`,
    };
  }
}
