import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InferenceCampaign,
  campaignAccountRef,
  campaignRequestId,
  defaultCampaignSettings,
  normalizeCampaignSettings,
} from '../service/inference-campaigns.js';
import { dayKey, weekKey } from '../service/gameplay-progress.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const DAY = dayKey(NOW);
const WEEK = weekKey(NOW);

function campaign(overrides = {}) {
  return normalizeCampaignSettings({...defaultCampaignSettings(), enabled: true, ...overrides});
}

function progress(accounts) {
  return {rewardAccounts: () => accounts};
}

function account(key, overrides = {}) {
  return {
    key,
    display_name: key.replace('clerk:', ''),
    level: 3,
    season_points: 250,
    achievements_unlocked: 4,
    day: {id: DAY, active_seconds: 400, objectives: 2},
    week: {id: WEEK, active_seconds: 2_000, objectives: 5},
    ...overrides,
  };
}

function settings(config) {
  return {snapshot: () => ({campaign: config})};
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
  async promotionGrantsByPrefix(prefix) {
    return [...this.grants.values()].filter(grant => grant.request_id.startsWith(prefix));
  }
  async grantPromotion(accountKey, {credits, reason, actor, requestId}) {
    const existing = this.grants.get(requestId);
    if (existing) return {grant: existing, duplicate: true};
    const total = [...this.grants.values()].reduce((sum, grant) => sum + grant.credits, 0);
    if (total + credits > this.budget) throw Object.assign(new Error('budget'), {code: 'PROMO_BUDGET_EXHAUSTED'});
    const accountTotal = [...this.grants.values()].filter(grant => grant.account_key === accountKey).reduce((sum, grant) => sum + grant.credits, 0);
    if (accountTotal + credits > this.cap) throw Object.assign(new Error('cap'), {code: 'PROMO_ACCOUNT_CAP'});
    const grant = {id: `prm_${this.grants.size + 1}`, account_key: accountKey, credits, reason, actor, request_id: requestId, created_at: new Date(NOW).toISOString()};
    this.grants.set(requestId, grant);
    return {grant, duplicate: false};
  }
}

function runner({config = campaign(), accounts = [account('clerk:one')], gateway = new FakeGateway(), paused = () => false} = {}) {
  return new InferenceCampaign({progress: progress(accounts), gateway, settings: settings(config), now: () => NOW, paused});
}

test('campaign defaults are off and validation is bounded', () => {
  const defaults = defaultCampaignSettings();
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.mode, 'approval');
  assert.equal(defaults.budget_credits, 500);
  assert.equal(defaults.per_account_cap_credits, 50);
  assert.throws(() => normalizeCampaignSettings({id: 'X'}), /campaign.id/);
  assert.throws(() => normalizeCampaignSettings({daily: {reward_credits: -1}}), /reward_credits/);
  assert.throws(() => normalizeCampaignSettings({mode: 'automatic'}), /campaign.mode/);
  assert.throws(() => normalizeCampaignSettings({budget_credits: 10, per_account_cap_credits: 20}), /must not exceed/);
  assert.throws(() => normalizeCampaignSettings({enabled: true, budget_credits: 0}), /budget_credits must be positive/);
  assert.throws(() => normalizeCampaignSettings({enabled: true, daily: {reward_credits: 0}, weekly: {reward_credits: 0}, achievement: {reward_credits: 0}, event: {reward_credits: 0}}), /At least one campaign reward/);
  assert.throws(() => normalizeCampaignSettings({starts_at: '2026-12-11T00:00:00Z', ends_at: '2026-12-10T00:00:00Z'}), /ends_at must be after/);
});

test('request ids are deterministic per campaign, window and account', () => {
  const a = campaignRequestId('beta', 'day', DAY, 'clerk:one');
  const b = campaignRequestId('beta', 'day', DAY, 'clerk:one');
  const c = campaignRequestId('beta', 'day', DAY, 'clerk:two');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^campaign-beta-day-2026-12-10-[a-f0-9]{16}$/);
  assert.equal(campaignAccountRef('clerk:one').includes('clerk'), false);
});

test('public rules expose criteria but never account keys', async () => {
  const service = runner();
  const rules = service.publicRules();
  assert.equal(rules.id, 'beta-inference-1');
  assert.equal(rules.daily.reward_credits, 5);
  assert.match(rules.credits_note, /Never transferable/);
  const status = await service.publicStatus();
  assert.equal(status.granted_credits, 0);
  assert.equal(status.remaining_credits, 500);
  assert.equal(JSON.stringify({rules, status}).includes('clerk:'), false);
});

test('a plan pays verified daily, weekly and achievement criteria transparently', async () => {
  const service = runner();
  const plan = await service.plan();
  assert.equal(plan.campaign.id, 'beta-inference-1');
  assert.equal(plan.window.day, DAY);
  assert.equal(plan.window.week, WEEK);
  assert.equal(plan.players.length, 1);
  assert.deepEqual(plan.awards.map(award => award.kind).sort(), ['achievement', 'day', 'week']);
  assert.deepEqual(plan.awards.map(award => award.reward_credits).sort((a, b) => a - b), [5, 10, 20]);
  assert.equal(plan.pending_credits, 35);
  assert.equal(plan.executable, true);
  assert.equal(JSON.stringify(plan).includes('clerk:'), false);
});

test('activity below the thresholds is not rewarded', async () => {
  const service = runner({accounts: [account('clerk:idle', {day: {id: DAY, active_seconds: 30, objectives: 0}, week: {id: WEEK, active_seconds: 60, objectives: 0}, achievements_unlocked: 0})]});
  const plan = await service.plan();
  assert.equal(plan.awards.length, 0);
  assert.ok(plan.blockers.some(blocker => blocker.code === 'NO_ELIGIBLE_PLAYERS' && !plan.executable));
});

test('a disabled campaign or missing inference blocks before any grant', async () => {
  const disabled = runner({config: campaign({enabled: false})});
  assert.ok((await disabled.plan()).blockers.some(blocker => blocker.code === 'CAMPAIGN_DISABLED'));
  await assert.rejects(disabled.award({actor: 'clerk:operator', confirm: true}), error => error.code === 'CAMPAIGN_DISABLED');

  const gateway = new FakeGateway();
  gateway.config = {enabled: false};
  const inferenceOff = runner({gateway});
  assert.ok((await inferenceOff.plan()).blockers.some(blocker => blocker.code === 'INFERENCE_DISABLED'));
});

test('an emergency or operator pause blocks campaign grants', async () => {
  const service = runner({paused: () => true});
  const plan = await service.plan();
  assert.ok(plan.blockers.some(blocker => blocker.code === 'EMERGENCY_PAUSED'));
  assert.equal(plan.executable, false);
  await assert.rejects(service.award({actor: 'clerk:operator', confirm: true}), error => error.code === 'EMERGENCY_PAUSED');
  assert.equal((await service.publicStatus()).active, false);
});

test('awarding is idempotent, budget-aware and never payout-eligible', async () => {
  const gateway = new FakeGateway({budget: 1_000, cap: 100});
  const service = runner({gateway});
  await assert.rejects(service.award({actor: 'clerk:operator'}), error => error.code === 'CONFIRMATION_REQUIRED');
  const first = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(first.awarded.length, 3);
  assert.equal(first.awarded_credits, 35);
  assert.equal(first.failed.length, 0);

  const replay = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(replay.awarded.length, 0);
  assert.equal(replay.duplicates.length, 3);
  assert.equal([...gateway.grants.values()].reduce((sum, grant) => sum + grant.credits, 0), 35);
  assert.equal('payout_eligible_credits' in first.awarded[0], false);
});

test('per-account and per-campaign caps skip only the blocked awards', async () => {
  const gateway = new FakeGateway({budget: 1_000, cap: 100, granted: [
    {id: 'prm_prior', account_key: 'clerk:one', credits: 48, request_id: 'campaign-beta-inference-1-week-2026-12-03-aaaaaaaaaaaaaaaa', actor: 'clerk:operator', created_at: new Date(NOW).toISOString()},
  ]});
  const service = runner({gateway});
  const plan = await service.plan();
  assert.equal(plan.campaign_ledger.granted_credits, 48);
  assert.equal(plan.campaign_ledger.remaining_credits, 452);
  const day = plan.awards.find(award => award.kind === 'day');
  assert.equal(day.cap_remaining_credits, 2);
  assert.equal(day.cap_blocked, true, 'a 5-credit award cannot fit in the 2 remaining per-account credits');
  const weekly = plan.awards.find(award => award.kind === 'week');
  assert.equal(weekly.cap_blocked, true, 'a 20-credit award cannot fit either');
  const achievement = plan.awards.find(award => award.kind === 'achievement');
  assert.equal(achievement.cap_blocked, true);

  const tight = new FakeGateway({budget: 1_000, cap: 100, granted: [
    {id: 'prm_prior', account_key: 'clerk:one', credits: 90, request_id: 'campaign-beta-inference-1-week-2026-12-03-bbbbbbbbbbbbbbbb', actor: 'clerk:operator', created_at: new Date(NOW).toISOString()},
  ]});
  const partial = await runner({config: campaign({per_account_cap_credits: 100}), gateway: tight}).award({actor: 'clerk:operator', confirm: true});
  assert.equal(partial.awarded.length, 1, 'the 10-credit achievement fits the remaining 10 campaign credits');
  assert.equal(partial.awarded[0].kind, 'achievement');
  assert.equal(partial.awarded_credits, 10);
  assert.equal(partial.skipped.length, 2, 'the 20-credit weekly award and the 5-credit daily award no longer fit');
  assert.deepEqual(partial.skipped.map(award => award.kind).sort(), ['day', 'week']);
  assert.equal(partial.failed.length, 0);
});

test('one run cannot exceed the campaign per-account cap', async () => {
  const gateway = new FakeGateway({budget: 1_000, cap: 100});
  const service = runner({config: campaign({per_account_cap_credits: 25}), gateway});
  const plan = await service.plan();
  assert.deepEqual(plan.awards.filter(award => !award.cap_blocked && !award.existing_grant).map(award => award.reward_credits), [20, 5],
    'the weekly award consumes the cap before the smaller daily award is considered');
  const result = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(result.awarded.length, 2);
  assert.equal(result.awarded_credits, 25);
  assert.equal(result.skipped.length, 1);
});

test('the campaign budget is a hard stop across runs', async () => {
  const gateway = new FakeGateway({budget: 1_000, cap: 100});
  const service = runner({config: campaign({budget_credits: 25, per_account_cap_credits: 25}), accounts: [account('clerk:one'), account('clerk:two')], gateway});
  const result = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(result.awarded_credits, 25, 'only awards that fit the remaining campaign budget are granted');
  assert.ok(result.skipped.some(award => award.code === 'INSUFFICIENT_CAMPAIGN_BUDGET'));
  const plan = await service.plan();
  assert.equal(plan.campaign_ledger.remaining_credits, 0);
  const again = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(again.awarded.length, 0, 'an exhausted campaign budget pays nothing');
  assert.equal(again.awarded_credits, 0);
});

test('max_grants_per_run bounds one award batch', async () => {
  const accounts = Array.from({length: 10}, (_, index) => account(`clerk:player${index}`));
  const service = runner({config: campaign({max_grants_per_run: 4}), accounts});
  const result = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(result.awarded.length, 4);
  assert.equal(result.awarded_credits, 80, 'the four highest-value awards are the 20-credit weekly ones');
});

test('auto mode is a no-op unless explicitly enabled and runs bounded grants', async () => {
  const approval = runner();
  assert.deepEqual(await approval.autoTick(), {skipped: true, reason: 'auto_not_enabled'});

  const auto = runner({config: campaign({mode: 'auto', max_grants_per_run: 2})});
  const result = await auto.autoTick();
  assert.equal(result.awarded.length, 2);
  assert.equal(result.awarded_credits, 30);
  assert.equal(result.actor, 'system:auto-campaign');

  const replay = await auto.autoTick();
  assert.equal(replay.awarded.length, 1, 'the remaining un-granted award runs next');
  const settled = await auto.autoTick();
  assert.equal(settled.skipped, true);
});

test('a new day or week produces a new deterministic window award', async () => {
  let now = NOW;
  const accounts = [account('clerk:one')];
  const gateway = new FakeGateway();
  const service = new InferenceCampaign({
    progress: {rewardAccounts: () => accounts.map(entry => ({...entry, day: {id: dayKey(now), active_seconds: 400, objectives: 2}, week: {id: weekKey(now), active_seconds: 2_000, objectives: 5}}))},
    gateway,
    settings: settings(campaign()),
    now: () => now,
  });
  const first = await service.award({actor: 'clerk:operator', confirm: true});
  assert.equal(first.awarded.length, 3);
  now += 86_400_000;
  const next = await service.plan();
  assert.equal(next.window.day, dayKey(now));
  const dayAward = next.awards.find(award => award.kind === 'day');
  assert.equal(dayAward.existing_grant, null);
  assert.notEqual(dayAward.request_id, first.awarded.find(award => award.kind === 'day').request_id);
});

function events(results) {
  return {rewardAccounts: () => new Map(results.length ? [['clerk:one', results]] : [])};
}

test('completed World Events results are an eligible campaign input', async () => {
  const service = new InferenceCampaign({
    progress: progress([account('clerk:one')]),
    gateway: new FakeGateway(),
    settings: settings(campaign()),
    events: events([{event_id: 'evt-scout-2026-12-08', title: "Scout's Table", rank: 2, points: 12, matches: 3}]),
    now: () => NOW,
  });
  const plan = await service.plan();
  const eventAward = plan.awards.find(award => award.kind === 'event');
  assert.ok(eventAward, 'a completed event with enough points produces an award');
  assert.equal(eventAward.reward_credits, 15);
  assert.equal(eventAward.window_id, 'evt-scout-2026-12-08');
  assert.match(eventAward.request_id, /^campaign-beta-inference-1-event-evt-scout-2026-12-08-[a-f0-9]{16}$/);
  assert.equal(plan.players[0].event.results[0].rank, 2);
  const result = await service.award({actor: 'clerk:operator', confirm: true});
  assert.ok(result.awarded.some(award => award.kind === 'event'));
});

test('event results below the point threshold or without matches are not rewarded', async () => {
  const service = new InferenceCampaign({
    progress: progress([account('clerk:one')]),
    gateway: new FakeGateway(),
    settings: settings(campaign()),
    events: events([
      {event_id: 'evt-scout-2026-12-01', title: 'Low', rank: 9, points: 4, matches: 3},
      {event_id: 'evt-scout-2026-11-24', title: 'Registered only', rank: null, points: 0, matches: 0},
    ]),
    now: () => NOW,
  });
  const plan = await service.plan();
  assert.equal(plan.awards.some(award => award.kind === 'event'), false);
});
