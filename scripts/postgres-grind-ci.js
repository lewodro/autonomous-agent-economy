import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { InferenceCreditGateway } from '../service/inference-credit-gateway.js';
import { EconomyOperatorSettings } from '../service/economy-operator-settings.js';
import { InferenceGrindExperiment } from '../service/inference-grind-experiment.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; grind-league CI never falls back to in-memory storage');
const Pool = pg.Pool || pg.default?.Pool;

async function isolatedDatabase() {
  const name = `aae_grind_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({connectionString: databaseUrl, max: 1});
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

const inference = {
  enabled: true,
  promoBudgetCredits: 100,
  promoPerAccountCap: 50,
  dailyRequestLimit: 20,
  creditsPerThousandTokens: 5,
  inputMicroUsdPerThousand: 2,
  outputMicroUsdPerThousand: 3,
  maxInputTokens: 2_000,
  maxOutputTokens: 500,
  model: 'deepseek-chat',
};

function recent(days = 0) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function player(key, {seconds, xp, harvested, sold, lastSeen = recent()}) {
  const identity = {key, provider: 'clerk', subject: key.slice(6), name: key.slice(6)};
  return {identity, seconds, xp, harvested, sold, lastSeen};
}

test('grind awards persist, are idempotent, spend-only and respect the existing promo ledger', {timeout: 120_000}, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-grind-'));
  let store = null;
  try {
    store = await new WorldStore({directory, databaseUrl: database.url}).open();
    const farm = new WorldFarm(store);
    await farm.restore();
    for (const item of [
      player('clerk:grind-one', {seconds: 7_200, xp: 2_000, harvested: 100, sold: 40}),
      player('clerk:grind-two', {seconds: 5_400, xp: 1_000, harvested: 60, sold: 20}),
      player('clerk:grind-idle', {seconds: 90_000, xp: 10, harvested: 0, sold: 0}),
    ]) {
      const account = farm.account(item.identity);
      account.provider = 'clerk';
      account.display_name = item.identity.name;
      account.created_at = recent(30);
      account.seconds_played = item.seconds;
      account.xp = item.xp;
      account.stats = {planted: item.harvested, harvested: item.harvested, sold: item.sold, credits_from_sales: item.sold * 5};
      account.last_seen = item.lastSeen;
    }
    await farm.persist();

    const settings = new EconomyOperatorSettings({store, base: {inference, token: {}}});
    await settings.open();
    await settings.update({
      experiment: {
        enabled: true,
        top_n: 2,
        min_seconds_played: 60,
        min_grind_actions: 5,
        active_within_days: 7,
        reward_credits: 10,
        rank_decay_bps: 5_000,
        weights: {seconds_played: 1, xp: 3, harvested: 60, sold: 25, credits_from_sales: 2},
      },
    }, {actor: 'clerk:operator'});

    const gateway = new InferenceCreditGateway({store, farm, config: inference});
    await gateway.open();
    const experiment = new InferenceGrindExperiment({farm, gateway, settings});

    const leaderboard = experiment.leaderboard({limit: 10});
    assert.equal(leaderboard.eligible_count, 2, 'the idle account with no harvests is excluded');
    assert.equal(JSON.stringify(leaderboard).includes('clerk:grind-one'), false, 'public boards never expose account keys');

    const plan = await experiment.plan({runId: 'grind-postgres-001'});
    assert.equal(plan.executable, true);
    assert.equal(plan.pending_credits, 15);
    assert.deepEqual(plan.awards.map(award => award.reward_credits), [10, 5]);

    const first = await experiment.award({runId: 'grind-postgres-001', actor: 'clerk:operator', confirm: true});
    assert.equal(first.awarded.length, 2);
    assert.equal(first.awarded_credits, 15);
    assert.equal(first.failed.length, 0);
    const view = farm.view({key: 'clerk:grind-one', provider: 'clerk'});
    assert.equal(view.inference_promo_credits, 10);
    assert.equal(view.payout_eligible_credits, 0, 'promotional inference credits are never payout-eligible');

    const replay = await experiment.award({runId: 'grind-postgres-001', actor: 'clerk:operator', confirm: true});
    assert.equal(replay.awarded.length, 0);
    assert.equal(replay.duplicates.length, 2);
    assert.equal((await gateway.promotionSummary()).granted_credits, 15, 'a retry never double-pays');

    await store.close();
    store = null;

    store = await new WorldStore({directory, databaseUrl: database.url}).open();
    const restoredFarm = new WorldFarm(store);
    await restoredFarm.restore();
    const restoredSettings = new EconomyOperatorSettings({store, base: {inference, token: {}}});
    await restoredSettings.open();
    const restoredGateway = new InferenceCreditGateway({store, farm: restoredFarm, config: inference});
    await restoredGateway.open();
    const restored = new InferenceGrindExperiment({farm: restoredFarm, gateway: restoredGateway, settings: restoredSettings});
    assert.equal(restoredSettings.snapshot().experiment.enabled, true, 'league settings survive a restart');
    const restoredReplay = await restored.award({runId: 'grind-postgres-001', actor: 'clerk:operator', confirm: true});
    assert.equal(restoredReplay.awarded.length, 0);
    assert.equal(restoredReplay.duplicates.length, 2, 'idempotency survives a restart');
  } finally {
    if (store) await store.close();
    await rm(directory, {recursive: true, force: true});
    await database.close();
  }
});
