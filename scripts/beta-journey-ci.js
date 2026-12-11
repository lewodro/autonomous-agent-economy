/**
 * End-to-end signed-in beta journey against real PostgreSQL.
 *
 * Two authenticated accounts meet in the shared world: chat, friend request and
 * acceptance, verified play (objectives, achievements, active time), campaign
 * eligibility, an operator-approved promotional grant, and spending that grant
 * on a hosted model request. The provider is a local fake; no network is used.
 *
 * This is the service-level equivalent of the browser journey. The browser and
 * Clerk steps are listed in docs/launch-readiness.md for the operator.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { SocialWorld } from '../service/social-world.js';
import { GameplayProgress } from '../service/gameplay-progress.js';
import { InferenceCreditGateway } from '../service/inference-credit-gateway.js';
import { EconomyOperatorSettings } from '../service/economy-operator-settings.js';
import { InferenceCampaign } from '../service/inference-campaigns.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; the beta journey never falls back to in-memory storage');
const Pool = pg.Pool || pg.default?.Pool;

async function isolatedDatabase() {
  const name = `aae_beta_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`create database "${name}"`);
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async close() {
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]);
      await admin.query(`drop database if exists "${name}"`);
      await admin.end();
    },
  };
}

const accountA = {key: 'clerk:beta-journey-a', provider: 'clerk', subject: 'beta-journey-a'};
const accountB = {key: 'clerk:beta-journey-b', provider: 'clerk', subject: 'beta-journey-b'};
const inferenceConfig = {
  enabled: true,
  baseUrl: 'https://models.example/v1',
  keyEnv: 'AAE_BETA_JOURNEY_KEY',
  model: 'deepseek-flash',
  maxInputTokens: 2_000,
  maxOutputTokens: 500,
  creditsPerThousandTokens: 1,
  inputMicroUsdPerThousand: 300,
  outputMicroUsdPerThousand: 1_200,
  dailyRequestLimit: 20,
  promoBudgetCredits: 500,
  promoPerAccountCap: 50,
  timeoutMs: 5_000,
};

test('a signed-in player can socialise, progress, earn a campaign grant and spend it on inference', {timeout: 180_000}, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-beta-journey-'));
  const priorKey = process.env.AAE_BETA_JOURNEY_KEY;
  process.env.AAE_BETA_JOURNEY_KEY = 'test-secret';
  let now = Date.parse('2026-12-11T12:00:00.000Z');
  const clock = () => now;
  const stores = [];
  const makeStore = async (rowId, fileName) => {
    const store = await new WorldStore({ directory: path.join(directory, 'world'), databaseUrl: database.url, rowId, fileName }).open();
    stores.push(store);
    return store;
  };
  try {
    const store = await makeStore('main', 'world-farm.json');
    const farm = new WorldFarm(store);
    await farm.restore();
    for (const identity of [accountA, accountB]) {
      const farmAccount = farm.account(identity);
      farmAccount.provider = 'clerk';
      farmAccount.created_at = new Date(now - 30 * 86_400_000).toISOString();
      farmAccount.last_seen = new Date(now).toISOString();
    }
    await farm.persist();

    // 1-3. Two signed-in players chat and become friends.
    const socialStore = await makeStore('social', 'social.json');
    const social = new SocialWorld(socialStore);
    await social.restore();
    social.account(accountA.key, 'Ada');
    social.account(accountB.key, 'Borg');
    const sent = await social.send({ accountKey: accountA.key, displayName: 'Ada', channel: 'global', text: 'Hello from the beta journey' });
    assert.equal(sent.message.text, 'Hello from the beta journey');
    const heard = social.history({ accountKey: accountB.key, channel: 'global' });
    assert.equal(heard.at(-1).text, 'Hello from the beta journey');
    const refA = social.me(accountA.key).ref;
    const refB = social.me(accountB.key).ref;
    await social.requestFriend(accountA.key, refB);
    await social.acceptFriend(accountB.key, refA);
    assert.equal(social.me(accountA.key).friends[0].ref, refB);
    assert.equal(JSON.stringify(social.me(accountA.key)).includes('clerk:'), false, 'public social views use hashed refs');

    // 4-5. Verified play: harvests, sales, active time and a shared table match.
    const progressStore = await makeStore('gameplay-progress', 'gameplay-progress.json');
    const progress = new GameplayProgress(progressStore, { now: clock });
    await progress.restore();
    await progress.observeFarm(accountA.key, { display_name: 'Ada', level: 3, stats: { harvested: 0, sold: 0, planted: 0 }, quests: {}, discovery: { sites: [] } });
    await progress.observeFarm(accountA.key, { display_name: 'Ada', level: 3, stats: { harvested: 50, sold: 25, planted: 10 }, quests: {}, discovery: { sites: [] } });
    for (let index = 0; index < 60; index += 1) {
      now += 30_000;
      const report = await progress.recordActive(accountA.key, { seconds: 30, inputs: 8 });
      assert.equal(report.accepted_seconds, 30, 'verified input earns bounded active time');
    }
    await progress.recordTableMatch(accountA.key, { matchId: `ttt-${randomUUID()}`, win: true });
    const season = progress.publicPlayer(accountA.key);
    assert.ok(season.activity.active_seconds.today >= 1_800);
    assert.ok(season.achievements.unlocked >= 3, 'harvest, sale and activity achievements unlocked');
    assert.ok(season.objectives.day.items.filter(item => item.complete).length >= 1);
    assert.ok(season.objectives.week.items.filter(item => item.complete).length >= 4);

    // 6-7. The developer campaign finds the player eligible and the operator approves.
    const settings = new EconomyOperatorSettings({ store, base: { inference: inferenceConfig, token: {} } });
    await settings.open();
    await settings.update({
      inference: { promo_budget_credits: 500, promo_per_account_cap: 50 },
      campaign: {
        enabled: true, budget_credits: 500, per_account_cap_credits: 50, mode: 'approval',
        daily: { min_active_seconds: 300, min_objectives: 1, reward_credits: 5 },
        weekly: { min_active_seconds: 1_800, min_objectives: 4, reward_credits: 20 },
        achievement: { min_unlocked: 3, reward_credits: 10 },
      },
    }, { actor: 'clerk:operator' });
    const gateway = new InferenceCreditGateway({ store, farm, config: inferenceConfig, fetchImpl: async () => new Response(JSON.stringify({
      id: 'beta-journey-provider', choices: [{ message: { content: 'The seat is warm.' } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }) });
    await gateway.open();
    const campaign = new InferenceCampaign({ progress, gateway, settings, now: clock });
    const plan = await campaign.plan();
    assert.equal(plan.executable, true);
    assert.equal(plan.pending_credits, 35);
    assert.equal(JSON.stringify(plan).includes('clerk:'), false, 'the campaign plan never exposes account keys');
    const awarded = await campaign.award({ actor: 'clerk:operator', confirm: true });
    assert.equal(awarded.awarded_credits, 35);
    assert.equal(awarded.failed.length, 0);
    const replay = await campaign.award({ actor: 'clerk:operator', confirm: true });
    assert.equal(replay.awarded.length, 0, 'repeating the approval never double-pays');
    assert.equal(replay.duplicates.length, 3);
    const afterGrant = farm.view(accountA);
    assert.equal(afterGrant.inference_promo_credits, 35);
    assert.equal(afterGrant.payout_eligible_credits, 0, 'promotional inference credits are never payout-eligible');

    // 8. Spend the grant on a hosted conversation request.
    const before = farm.view(accountA).inference_promo_credits;
    const completion = await gateway.complete(accountA, { request_id: `beta-journey-${randomUUID()}`, prompt: 'Explain the Last Seat experiment in one sentence.' });
    assert.equal(completion.status, 'SUCCEEDED');
    assert.equal(completion.text, 'The seat is warm.');
    assert.ok(completion.billed_credits >= 1);
    assert.ok(farm.view(accountA).inference_promo_credits < before, 'the promotional balance paid for the request');
    assert.equal(farm.view(accountA).payout_eligible_credits, 0);
  } finally {
    for (const store of stores.reverse()) await store.close().catch(() => {});
    if (priorKey === undefined) delete process.env.AAE_BETA_JOURNEY_KEY; else process.env.AAE_BETA_JOURNEY_KEY = priorKey;
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});
