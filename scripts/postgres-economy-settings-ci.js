import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { EconomyOperatorSettings } from '../service/economy-operator-settings.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; economy-settings CI never falls back to in-memory storage');
const Pool = pg.Pool || pg.default?.Pool;
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OWNER = 'So11111111111111111111111111111111111111112';
const TREASURY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

async function isolatedDatabase() {
  const name = `aae_economy_${randomUUID().replaceAll('-', '')}`;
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

function base() {
  return {
    inference: {
      enabled: true,
      promoBudgetCredits: 100,
      promoPerAccountCap: 10,
      dailyRequestLimit: 20,
      creditsPerThousandTokens: 5,
      inputMicroUsdPerThousand: 2,
      outputMicroUsdPerThousand: 3,
      maxInputTokens: 2_000,
      maxOutputTokens: 500,
      model: 'deepseek-chat',
    },
    token: {mint: MINT, tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', maxAccounts: 5_000, exclusions: {owners: [], tokenAccounts: [], treasuryAddress: TREASURY, liquidityPoolOwners: []}},
  };
}

async function openSettings(connectionString, directory) {
  const store = await new WorldStore({directory, databaseUrl: connectionString}).open();
  const settings = new EconomyOperatorSettings({store, base: base()});
  await settings.open();
  return {store, settings};
}

test('operator settings persist across restart and apply to existing services', {timeout: 120_000}, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-economy-settings-'));
  let opened = null;
  try {
    opened = await openSettings(database.url, directory);
    assert.equal(opened.settings.snapshot().persistent, true);
    await opened.settings.update({
      inference: {promo_budget_credits: 900, promo_per_account_cap: 90, daily_request_limit: 55, credits_per_1k_tokens: 7},
      token: {mint: OWNER, max_accounts: 321},
      revenue: {reserve_micro_usd: 12_345_678},
      exclusions: {owners: [OWNER], treasury_address: TREASURY},
      controls: {paused: {prediction_trading: true}},
    }, {actor: 'clerk:operator_a'});
    await opened.store.close();

    opened = await openSettings(database.url, directory);
    const loaded = opened.settings.snapshot();
    assert.equal(loaded.inference.promo_budget_credits, 900);
    assert.equal(loaded.inference.promo_per_account_cap, 90);
    assert.equal(loaded.inference.daily_request_limit, 55);
    assert.equal(loaded.inference.credits_per_1k_tokens, 7);
    assert.equal(loaded.token.mint, OWNER);
    assert.equal(loaded.token.max_accounts, 321);
    assert.equal(loaded.revenue.reserve_micro_usd, 12_345_678);
    assert.equal(loaded.controls.paused.prediction_trading, true);
    const effective = opened.settings.effectiveInference(base().inference);
    assert.equal(effective.promoBudgetCredits, 900);
    assert.equal(effective.dailyRequestLimit, 55);
    const effectiveToken = opened.settings.effectiveToken(base().token);
    assert.equal(effectiveToken.mint, OWNER);
    assert.deepEqual(effectiveToken.exclusions.owners, [OWNER]);

    const audit = await opened.settings.audit({limit: 10});
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, 'clerk:operator_a');
    assert.equal(audit[0].action, 'settings_updated');
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, {recursive: true, force: true});
    await database.close();
  }
});

test('concurrent operator updates remain valid JSON and append an audit row', {timeout: 120_000}, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-economy-concurrent-'));
  let opened = null;
  try {
    opened = await openSettings(database.url, directory);
    await Promise.all(Array.from({length: 12}, (_, index) => opened.settings.update(
      {revenue: {reserve_micro_usd: index + 1}},
      {actor: `clerk:operator_${index}`},
    )));
    const loaded = await openSettings(database.url, directory);
    try {
      const reserve = loaded.settings.snapshot().revenue.reserve_micro_usd;
      assert.ok(Number.isSafeInteger(reserve) && reserve >= 1 && reserve <= 12, `unexpected reserve ${reserve}`);
      const audit = await loaded.settings.audit({limit: 100});
      assert.equal(audit.length, 12);
      assert.equal(new Set(audit.map(entry => entry.actor)).size, 12);
    } finally {
      await loaded.store.close();
    }
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, {recursive: true, force: true});
    await database.close();
  }
});
