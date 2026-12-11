import test from 'node:test';
import assert from 'node:assert/strict';
import { EconomyOperatorSettings, applyOperatorControls, defaultSettings, normalizeSettings } from '../service/economy-operator-settings.js';
import { readEconomicFlags } from '../service/economy-flags.js';

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OWNER = 'So11111111111111111111111111111111111111112';
const TREASURY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

function base() {
  return {
    inference: {enabled: true, promoBudgetCredits: 100, promoPerAccountCap: 10, dailyRequestLimit: 20, creditsPerThousandTokens: 5, inputMicroUsdPerThousand: 2, outputMicroUsdPerThousand: 3, maxInputTokens: 2_000, maxOutputTokens: 500, model: 'deepseek-chat'},
    token: {mint: MINT, tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', maxAccounts: 5_000, exclusions: {owners: [], tokenAccounts: [], treasuryAddress: TREASURY, liquidityPoolOwners: []}},
  };
}

test('default settings derive from the existing service configuration', () => {
  const settings = defaultSettings(base());
  assert.equal(settings.inference.promo_budget_credits, 100);
  assert.equal(settings.inference.promo_per_account_cap, 10);
  assert.equal(settings.inference.credits_per_1k_tokens, 5);
  assert.equal(settings.token.mint, MINT);
  assert.equal(settings.token.max_accounts, 5_000);
  assert.equal(settings.exclusions.treasury_address, TREASURY);
  assert.equal(settings.controls.emergency_paused, false);
  assert.equal(settings.experiment.enabled, false);
  assert.equal(settings.experiment.top_n, 10);
  assert.equal(settings.experiment.weights.xp, 3);
  assert.equal(settings.campaign.enabled, false);
  assert.equal(settings.campaign.id, 'beta-inference-1');
});

test('validation rejects an impossible promotional cap and invalid addresses', () => {
  assert.throws(() => normalizeSettings({inference: {promo_budget_credits: 10, promo_per_account_cap: 11}}, base()), /must not exceed/);
  assert.throws(() => normalizeSettings({inference: {promo_budget_credits: 0, promo_per_account_cap: 1}}, base()), /must be 0/);
  assert.throws(() => normalizeSettings({token: {mint: 'not-a-key'}}, base()), /valid Solana public key/);
  assert.throws(() => normalizeSettings({exclusions: {owners: ['bad']}}, base()), /valid Solana public key/);
  assert.throws(() => normalizeSettings({inference: {daily_request_limit: 0}}, base()), /daily_request_limit/);
  assert.throws(() => normalizeSettings({experiment: {top_n: 0}}, base()), /experiment.top_n/);
  assert.throws(() => normalizeSettings({experiment: {weights: {xp: -1}}}, base()), /experiment.weights.xp/);
  assert.throws(() => normalizeSettings({campaign: {mode: 'always'}}, base()), /campaign.mode/);
  assert.throws(() => normalizeSettings({campaign: {budget_credits: 10, per_account_cap_credits: 11}}, base()), /must not exceed/);
});

test('in-memory updates persist for the process and apply to the existing services', async () => {
  const store = {mode: 'file'};
  const settings = new EconomyOperatorSettings({store, base: base()});
  await settings.open();
  assert.equal(settings.snapshot().persistent, false);
  const saved = await settings.update({
    inference: {promo_budget_credits: 250, promo_per_account_cap: 25},
    revenue: {reserve_micro_usd: 5_000_000},
    token: {mint: OWNER, max_accounts: 99},
    exclusions: {owners: [OWNER]},
    controls: {paused: {jupiter_swap: true}},
    experiment: {enabled: true, top_n: 3, reward_credits: 25, weights: {xp: 7}},
    campaign: {enabled: true, budget_credits: 100, per_account_cap_credits: 25, daily: {reward_credits: 3}},
  }, {actor: 'clerk:operator'});
  assert.equal(saved.inference.promo_budget_credits, 250);
  assert.equal(saved.inference.promo_per_account_cap, 25);
  assert.equal(saved.revenue.reserve_micro_usd, 5_000_000);
  assert.equal(saved.token.mint, OWNER);
  assert.equal(saved.token.max_accounts, 99);
  assert.equal(saved.controls.paused.jupiter_swap, true);
  assert.equal(saved.experiment.enabled, true);
  assert.equal(saved.experiment.top_n, 3);
  assert.equal(saved.experiment.weights.xp, 7);
  assert.equal(saved.experiment.weights.harvested, 60);
  assert.equal(saved.campaign.enabled, true);
  assert.equal(saved.campaign.budget_credits, 100);
  assert.equal(saved.campaign.per_account_cap_credits, 25);
  assert.equal(saved.campaign.daily.reward_credits, 3);
  assert.equal(saved.campaign.weekly.reward_credits, 20, 'unspecified campaign fields keep their defaults');

  const effective = settings.effectiveInference(base().inference);
  assert.equal(effective.promoBudgetCredits, 250);
  assert.equal(effective.promoPerAccountCap, 25);
  const token = settings.effectiveToken(base().token);
  assert.equal(token.mint, OWNER);
  assert.deepEqual(token.exclusions.owners, [OWNER]);
  assert.equal(token.exclusions.treasuryAddress, TREASURY);
});

test('runtime controls can only pause deployment-enabled products', () => {
  const flags = readEconomicFlags({
    WORLD_JUPITER_SWAP_ENABLED: '1',
    WORLD_PREDICTION_TRADING_ENABLED: '1',
  });
  const swap = flags.products.find(product => product.id === 'jupiter_swap');
  assert.equal(swap.preview_enabled, true);

  const paused = applyOperatorControls(flags, {paused: {jupiter_swap: true}});
  const pausedSwap = paused.products.find(product => product.id === 'jupiter_swap');
  assert.equal(pausedSwap.preview_enabled, false);
  assert.equal(pausedSwap.execution_enabled, false);
  assert.equal(pausedSwap.status, 'operator_paused');
  const prediction = paused.products.find(product => product.id === 'prediction_trading');
  assert.equal(prediction.preview_enabled, true);

  const emergency = applyOperatorControls(flags, {emergency_paused: true});
  assert.equal(emergency.emergency_paused, true);
  assert.ok(emergency.products.every(product => product.status === 'emergency_paused'));
  assert.ok(emergency.products.every(product => product.execution_enabled === false));

  const environmentPaused = readEconomicFlags({WORLD_JUPITER_SWAP_ENABLED: '1', WORLD_ECONOMIC_EMERGENCY_PAUSE: '1'});
  const cannotClear = applyOperatorControls(environmentPaused, {emergency_paused: false});
  assert.equal(cannotClear.emergency_paused, true);
  assert.ok(cannotClear.products.every(product => product.status === 'emergency_paused'));
});

test('updates require an operator actor and reject unknown groups', async () => {
  const settings = new EconomyOperatorSettings({store: {mode: 'file'}, base: base()});
  await settings.open();
  await assert.rejects(() => settings.update({revenue: {reserve_micro_usd: 1}}, {}), /operator actor/);
  await assert.rejects(() => settings.update({mystery: {}}, {actor: 'clerk:operator'}), /Unknown settings group/);
});

test('effective inference config does not enable a disabled gateway', () => {
  const settings = new EconomyOperatorSettings({store: {mode: 'file'}, base: {inference: {enabled: false}, token: base().token}});
  const effective = settings.effectiveInference({enabled: false});
  assert.deepEqual(effective, {enabled: false});
});
