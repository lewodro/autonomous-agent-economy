import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InferenceGrindExperiment,
  buildGrindLeaderboards,
  defaultExperimentSettings,
  evaluateGrindAccounts,
  grindRequestId,
  grindRewardSchedule,
  grindRunId,
  grindRunKey,
  normalizeExperimentSettings,
} from '../service/inference-grind-experiment.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const RECENT = new Date(NOW - 60_000).toISOString();
const OLD = new Date(NOW - 30 * 86_400_000).toISOString();
const CREATED = new Date(NOW - 60 * 86_400_000).toISOString();

function account(key, overrides = {}) {
  return {
    key,
    provider: key.startsWith('clerk:') ? 'clerk' : 'guest',
    display_name: key.replace('clerk:', ''),
    seconds_played: 3_600,
    xp: 1_000,
    stats: {harvested: 50, sold: 20, credits_from_sales: 500},
    created_at: CREATED,
    last_seen: RECENT,
    ...overrides,
  };
}

function settings(overrides = {}) {
  return normalizeExperimentSettings({...defaultExperimentSettings(), enabled: true, ...overrides});
}

function fakeFarm(accounts) {
  return {state: {accounts: Object.fromEntries(accounts.map(item => [item.key, item]))}};
}

function fakeSettings(experiment) {
  return {snapshot: () => ({experiment})};
}

class FakeGateway {
  constructor({budget = 1_000, cap = 100, granted = []} = {}) {
    this.config = {enabled: true};
    this.budget = budget;
    this.cap = cap;
    this.grants = new Map(granted.map(grant => [grant.request_id, grant]));
  }
  async promotionSummary() {
    const total = [...this.grants.values()].reduce((sum, grant) => sum + grant.credits, 0);
    return {enabled: true, granted_credits: total, grants: this.grants.size, budget_credits: this.budget, per_account_cap: this.cap};
  }
  async promotionGrantsByRequestIds(ids) {
    return new Map(ids.filter(id => this.grants.has(id)).map(id => [id, this.grants.get(id)]));
  }
  async promotionAccountTotals(keys) {
    const totals = new Map();
    for (const grant of this.grants.values()) totals.set(grant.account_key, (totals.get(grant.account_key) || 0) + grant.credits);
    return new Map(keys.map(key => [key, totals.get(key) || 0]));
  }
  async promotionGrantsSince({since} = {}) {
    const at = Date.parse(since);
    return [...this.grants.values()].filter(grant => Number.isFinite(Date.parse(grant.created_at || '')) && Date.parse(grant.created_at) >= at);
  }
  async grantPromotion(accountKey, {credits, actor, requestId}) {
    const existing = this.grants.get(requestId);
    if (existing) return {grant: existing, duplicate: true};
    const summary = await this.promotionSummary();
    if (summary.granted_credits + credits > this.budget) throw Object.assign(new Error('budget'), {code: 'PROMO_BUDGET_EXHAUSTED'});
    const accountTotal = (await this.promotionAccountTotals([accountKey])).get(accountKey);
    if (accountTotal + credits > this.cap) throw Object.assign(new Error('cap'), {code: 'PROMO_ACCOUNT_CAP'});
    const grant = {id: `prm_${this.grants.size + 1}`, account_key: accountKey, credits, actor, request_id: requestId, created_at: new Date(NOW).toISOString()};
    this.grants.set(requestId, grant);
    return {grant, duplicate: false};
  }
}

test('experiment defaults and validation are bounded', () => {
  const defaults = defaultExperimentSettings();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.reward_credits, 100);
  assert.equal(defaults.weights.xp, 3);
  assert.equal(defaults.min_account_age_days, 1);
  assert.equal(defaults.min_actions_per_hour, 12);
  assert.equal(defaults.max_counted_seconds, 604_800);
  assert.equal(defaults.max_awards_per_utc_day, 1);
  assert.throws(() => normalizeExperimentSettings({top_n: 0}), /top_n/);
  assert.throws(() => normalizeExperimentSettings({rank_decay_bps: 500}), /rank_decay_bps/);
  assert.throws(() => normalizeExperimentSettings({weights: {xp: -1}}), /weights.xp/);
  assert.throws(() => normalizeExperimentSettings({enabled: 'yes'}), /enabled/);
  const merged = normalizeExperimentSettings({weights: {xp: 9}, top_n: 3});
  assert.equal(merged.weights.xp, 9);
  assert.equal(merged.weights.harvested, defaults.weights.harvested);
});

test('prize ladder decays deterministically and never drops below one credit', () => {
  const schedule = grindRewardSchedule({top_n: 4, reward_credits: 10, rank_decay_bps: 5_000});
  assert.deepEqual(schedule, [10, 5, 2, 1]);
  assert.ok(grindRewardSchedule({top_n: 10, reward_credits: 1, rank_decay_bps: 1_000}).every(value => value === 1));
});

test('ranking keeps signed-in recent grinders and excludes guests, idle and low-activity accounts', () => {
  const config = settings();
  const accounts = {
    'clerk:best': account('clerk:best', {seconds_played: 7_200, xp: 2_000, stats: {harvested: 100, sold: 40, credits_from_sales: 900}}),
    'clerk:longest': account('clerk:longest', {seconds_played: 20_000, xp: 100, stats: {harvested: 100, sold: 0, credits_from_sales: 20}}),
    'clerk:guestlike': account('clerk:guestlike', {provider: 'guest'}),
    'clerk:inactive': account('clerk:inactive', {last_seen: OLD}),
    'clerk:new': account('clerk:new', {seconds_played: 60, stats: {harvested: 1, sold: 0, credits_from_sales: 1}}),
    'guest:anon': account('guest:anon'),
  };
  const entries = evaluateGrindAccounts({accounts, settings: config, now: NOW});
  const reasons = Object.fromEntries(entries.map(entry => [entry.account_key, entry.reason]));
  assert.equal(reasons['clerk:guestlike'], 'SIGN_IN_REQUIRED');
  assert.equal(reasons['clerk:inactive'], 'INACTIVE');
  assert.equal(reasons['clerk:new'], 'PLAYTIME_BELOW_MINIMUM');
  assert.equal(reasons['guest:anon'], 'SIGN_IN_REQUIRED');
  assert.equal(reasons['clerk:best'], null);
  const leaderboard = buildGrindLeaderboards({accounts, settings: config, now: NOW, limit: 10});
  assert.equal(leaderboard.eligible_count, 2);
  assert.deepEqual(leaderboard.boards.longest.map(entry => entry.account_ref).length, 2);
  assert.equal(leaderboard.boards.longest[0].display_name, 'longest');
  assert.equal(leaderboard.boards.best[0].display_name, 'best');
  assert.equal(JSON.stringify(leaderboard).includes('clerk:'), false);
});

test('minimum grind actions prevents pure idle-time claims', () => {
  const config = settings({min_grind_actions: 100});
  const entries = evaluateGrindAccounts({
    accounts: {'clerk:idle': account('clerk:idle', {seconds_played: 100_000, stats: {harvested: 0, sold: 0, credits_from_sales: 0}})},
    settings: config,
    now: NOW,
  });
  assert.equal(entries[0].reason, 'GRIND_ACTIONS_BELOW_MINIMUM');
});

test('AFK protection rejects low action density even when play time is high', () => {
  const config = settings({min_grind_actions: 5, min_actions_per_hour: 12});
  const entries = evaluateGrindAccounts({
    accounts: {'clerk:afk': account('clerk:afk', {seconds_played: 7_200, stats: {harvested: 5, sold: 0, credits_from_sales: 5}})},
    settings: config,
    now: NOW,
  });
  assert.equal(entries[0].reason, 'ACTION_RATE_BELOW_MINIMUM');
  assert.equal(entries[0].actions_per_hour, 2.5);
});

test('new accounts cannot claim a grind prize immediately', () => {
  const entries = evaluateGrindAccounts({
    accounts: {'clerk:fresh': account('clerk:fresh', {created_at: new Date(NOW - 3_600_000).toISOString()})},
    settings: settings(),
    now: NOW,
  });
  assert.equal(entries[0].reason, 'ACCOUNT_TOO_NEW');
  assert.equal(entries[0].account_age_days, 0.04);
});

test('play time used for scoring is capped so idle accumulation cannot dominate', () => {
  const config = settings({max_counted_seconds: 10_000});
  const entries = evaluateGrindAccounts({
    accounts: {
      'clerk:a': account('clerk:a', {seconds_played: 1_000_000, xp: 0, stats: {harvested: 50, sold: 20, credits_from_sales: 0}}),
      'clerk:b': account('clerk:b', {seconds_played: 10_000, xp: 0, stats: {harvested: 50, sold: 20, credits_from_sales: 0}}),
    },
    settings: config,
    now: NOW,
  });
  const a = entries.find(entry => entry.account_key === 'clerk:a');
  const b = entries.find(entry => entry.account_key === 'clerk:b');
  assert.equal(a.counted_seconds, 10_000);
  assert.equal(b.counted_seconds, 10_000);
  assert.equal(a.score, b.score);
});

test('award runs are limited per UTC day while retries of the same run stay idempotent', async () => {
  const config = settings({top_n: 1, reward_credits: 5});
  const accounts = [account('clerk:one')];
  const gateway = new FakeGateway({budget: 100, cap: 50});
  const experiment = new InferenceGrindExperiment({farm: fakeFarm(accounts), gateway, settings: fakeSettings(config), now: () => NOW});

  const first = await experiment.award({runId: 'grind-morning', actor: 'clerk:operator', confirm: true});
  assert.equal(first.awarded.length, 1);

  const retry = await experiment.plan({runId: 'grind-morning'});
  assert.equal(retry.award_runs_today, 1);
  assert.equal(retry.executable, false, 'the only pending award is already granted');
  assert.equal(retry.blockers.some(blocker => blocker.code === 'DAILY_RUN_LIMIT'), false);

  const second = await experiment.plan({runId: 'grind-evening'});
  assert.equal(second.award_runs_today, 1);
  assert.ok(second.blockers.some(blocker => blocker.code === 'DAILY_RUN_LIMIT'));
  await assert.rejects(
    experiment.award({runId: 'grind-evening', actor: 'clerk:operator', confirm: true}),
    error => error.code === 'DAILY_RUN_LIMIT',
  );
  assert.equal(gateway.grants.size, 1);
});

test('request ids collapse to a run key for daily accounting', () => {
  assert.equal(grindRunKey('grind-grind-2026-12-10-1'), 'grind-grind-2026-12-10');
  assert.equal(grindRunKey('promo-2026-12-10-user'), null);
});

test('award requests are deterministic per run and rank', () => {
  assert.equal(grindRunId('grind-2026-12-10'), 'grind-2026-12-10');
  assert.equal(grindRunId(undefined, NOW), 'grind-2026-12-10');
  assert.equal(grindRequestId('grind-2026-12-10', 1), 'grind-grind-2026-12-10-1');
  assert.throws(() => grindRunId('x'), /run_id/);
  assert.throws(() => grindRequestId(`x${'y'.repeat(90)}`, 1), /request id/);
});

test('plan exposes blockers instead of paying when the league is not ready', async () => {
  const disabled = new InferenceGrindExperiment({farm: fakeFarm([account('clerk:a')]), gateway: new FakeGateway(), settings: fakeSettings(settings({enabled: false})), now: () => NOW});
  const blocked = await disabled.plan({runId: 'grind-2026-12-10'});
  assert.equal(blocked.executable, false);
  assert.ok(blocked.blockers.some(blocker => blocker.code === 'EXPERIMENT_DISABLED'));

  const empty = new InferenceGrindExperiment({farm: fakeFarm([]), gateway: new FakeGateway(), settings: fakeSettings(settings()), now: () => NOW});
  const noPlayers = await empty.plan();
  assert.ok(noPlayers.blockers.some(blocker => blocker.code === 'NO_ELIGIBLE_PLAYERS'));

  const gateway = new FakeGateway();
  gateway.config = {enabled: false};
  const inferenceOff = new InferenceGrindExperiment({farm: fakeFarm([account('clerk:a')]), gateway, settings: fakeSettings(settings()), now: () => NOW});
  const off = await inferenceOff.plan();
  assert.ok(off.blockers.some(blocker => blocker.code === 'INFERENCE_DISABLED'));
});

test('awarding is idempotent, budget-aware and never touches economic credits', async () => {
  const config = settings({top_n: 2, reward_credits: 10, rank_decay_bps: 5_000});
  const accounts = [
    account('clerk:one', {seconds_played: 9_000, xp: 2_000}),
    account('clerk:two', {seconds_played: 8_000, xp: 1_500}),
    account('clerk:three', {seconds_played: 7_000, xp: 1_000}),
  ];
  const gateway = new FakeGateway({budget: 100, cap: 50});
  const experiment = new InferenceGrindExperiment({farm: fakeFarm(accounts), gateway, settings: fakeSettings(config), now: () => NOW});

  const plan = await experiment.plan({runId: 'grind-2026-12-10'});
  assert.equal(plan.executable, true);
  assert.equal(plan.awards.length, 2);
  assert.equal(plan.pending_credits, 15);
  assert.deepEqual(plan.awards.map(award => award.reward_credits), [10, 5]);

  await assert.rejects(experiment.award({runId: 'grind-2026-12-10', actor: 'clerk:operator'}), error => error.code === 'CONFIRMATION_REQUIRED');
  const first = await experiment.award({runId: 'grind-2026-12-10', actor: 'clerk:operator', confirm: true});
  assert.equal(first.awarded.length, 2);
  assert.equal(first.awarded_credits, 15);
  assert.equal(first.failed.length, 0);

  const replay = await experiment.award({runId: 'grind-2026-12-10', actor: 'clerk:operator', confirm: true});
  assert.equal(replay.awarded.length, 0);
  assert.equal(replay.duplicates.length, 2);
  assert.equal([...gateway.grants.values()].reduce((sum, grant) => sum + grant.credits, 0), 15);
  assert.equal('payout_eligible_credits' in first.awarded[0], false);
});

test('per-account caps skip only the capped winner and keep the rest awarded', async () => {
  const config = settings({top_n: 2, reward_credits: 10, rank_decay_bps: 5_000});
  const accounts = [
    account('clerk:one', {seconds_played: 9_000, xp: 2_000}),
    account('clerk:two', {seconds_played: 8_000, xp: 1_500}),
  ];
  const gateway = new FakeGateway({budget: 100, cap: 10, granted: [{id: 'prm_prior', account_key: 'clerk:one', credits: 6, request_id: 'promo-prior-001', actor: 'clerk:operator'}]});
  const experiment = new InferenceGrindExperiment({farm: fakeFarm(accounts), gateway, settings: fakeSettings(config), now: () => NOW});
  const plan = await experiment.plan({runId: 'grind-2026-12-10'});
  assert.equal(plan.awards[0].cap_remaining_credits, 4);
  assert.equal(plan.awards[0].cap_blocked, true);
  assert.equal(plan.awards[1].cap_blocked, false);
  assert.equal(plan.pending_credits, 5);
  const result = await experiment.award({runId: 'grind-2026-12-10', actor: 'clerk:operator', confirm: true});
  assert.equal(result.awarded.length, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].code, 'PER_ACCOUNT_CAP');
});

test('insufficient budget blocks the whole run before any grant is attempted', async () => {
  const config = settings({top_n: 3, reward_credits: 10, rank_decay_bps: 10_000});
  const accounts = [account('clerk:one'), account('clerk:two'), account('clerk:three')];
  const gateway = new FakeGateway({budget: 20, cap: 100});
  const experiment = new InferenceGrindExperiment({farm: fakeFarm(accounts), gateway, settings: fakeSettings(config), now: () => NOW});
  const plan = await experiment.plan({runId: 'grind-2026-12-10'});
  assert.ok(plan.blockers.some(blocker => blocker.code === 'INSUFFICIENT_PROMO_BUDGET'));
  await assert.rejects(experiment.award({runId: 'grind-2026-12-10', actor: 'clerk:operator', confirm: true}), error => error.code === 'INSUFFICIENT_PROMO_BUDGET');
  assert.equal(gateway.grants.size, 0);
});
