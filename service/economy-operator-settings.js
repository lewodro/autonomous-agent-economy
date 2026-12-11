/**
 * Persisted, operator-editable economic settings.
 *
 * This is a thin configuration layer over the existing services. It does not
 * replace accounting: inference budgets are applied to the existing
 * InferenceCreditGateway, reward exclusions/token settings feed the existing
 * snapshot and batch planner, and feature controls only pause products that
 * the deployment environment already enabled.
 *
 * Safety properties:
 * - No private key, seed phrase or treasury credential is accepted or stored.
 * - Runtime controls can pause a product or trigger the emergency pause, but
 *   they can never enable a product that the environment did not enable.
 * - Real trading, payout and reward execution flags cannot be enabled here.
 * - Every mutation is validated and written to an operator audit table.
 */

import { validPublicKey } from './solana-transaction.js';
import { defaultExperimentSettings, normalizeExperimentSettings } from './inference-grind-experiment.js';
import { defaultCampaignSettings, normalizeCampaignSettings } from './inference-campaigns.js';

export const SETTINGS_VERSION = 1;
export const PRODUCT_IDS = Object.freeze([
  'jupiter_swap',
  'prediction_trading',
  'perpetual_trading',
  'sol_rewards',
  'hosted_inference',
  'sol_payouts',
]);

const MAX_LIST = 2_000;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function integer(value, name, {min = 0, max = MAX_SAFE} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Object.assign(new Error(`${name} must be an integer between ${min} and ${max}`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  return value;
}

function boolean(value, name) {
  if (typeof value !== 'boolean') throw Object.assign(new Error(`${name} must be a boolean`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  return value;
}

function text(value, name, {max = 200, nullable = false} = {}) {
  if (value === null && nullable) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw Object.assign(new Error(`${name} must be a non-empty string of at most ${max} characters`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  return value.trim();
}

function publicKey(value, name, {nullable = true} = {}) {
  if ((value === null || value === undefined || value === '') && nullable) return null;
  if (typeof value !== 'string' || !validPublicKey(value.trim())) {
    throw Object.assign(new Error(`${name} must be a valid Solana public key`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  return value.trim();
}

function addressList(value, name) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw Object.assign(new Error(`${name} must be an array of Solana public keys`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  if (value.length > MAX_LIST) throw Object.assign(new Error(`${name} has too many entries`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  return [...new Set(value.map((item, index) => publicKey(item, `${name}[${index}]`, {nullable: false})))].sort();
}

function defaultInference(base) {
  if (!base?.enabled) {
    return {
      promo_budget_credits: 0,
      promo_per_account_cap: 0,
      daily_request_limit: 20,
      credits_per_1k_tokens: 1,
      input_micro_usd_per_1k_tokens: 0,
      output_micro_usd_per_1k_tokens: 0,
      max_input_tokens: 2_000,
      max_output_tokens: 500,
    };
  }
  return {
    promo_budget_credits: Number(base.promoBudgetCredits) || 0,
    promo_per_account_cap: Number(base.promoPerAccountCap) || 0,
    daily_request_limit: Number(base.dailyRequestLimit) || 20,
    credits_per_1k_tokens: Number(base.creditsPerThousandTokens) || 1,
    input_micro_usd_per_1k_tokens: Number(base.inputMicroUsdPerThousand) || 0,
    output_micro_usd_per_1k_tokens: Number(base.outputMicroUsdPerThousand) || 0,
    max_input_tokens: Number(base.maxInputTokens) || 2_000,
    max_output_tokens: Number(base.maxOutputTokens) || 500,
  };
}

function defaultToken(base) {
  return {
    mint: base?.mint || null,
    token_program_id: base?.tokenProgramId || 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    max_accounts: Number(base?.maxAccounts) || 5_000,
  };
}

function defaultExclusions(base) {
  const exclusions = base?.exclusions || {};
  return {
    owners: addressList(exclusions.owners || [], 'exclusions.owners'),
    token_accounts: addressList(exclusions.tokenAccounts || [], 'exclusions.token_accounts'),
    treasury_address: publicKey(exclusions.treasuryAddress, 'exclusions.treasury_address'),
    liquidity_pool_owners: addressList(exclusions.liquidityPoolOwners || [], 'exclusions.liquidity_pool_owners'),
  };
}

function defaultControls() {
  return {
    emergency_paused: false,
    paused: Object.fromEntries(PRODUCT_IDS.map(id => [id, false])),
  };
}

export function defaultSettings({inference, token} = {}) {
  return {
    version: SETTINGS_VERSION,
    inference: defaultInference(inference),
    token: defaultToken(token),
    revenue: {reserve_micro_usd: 0},
    exclusions: defaultExclusions(token),
    controls: defaultControls(),
    experiment: defaultExperimentSettings(),
    campaign: defaultCampaignSettings(),
  };
}

function normalizeInference(input, current) {
  const merged = {...current, ...(input || {})};
  const promoBudget = integer(merged.promo_budget_credits, 'inference.promo_budget_credits', {min: 0, max: 1_000_000_000_000});
  const perAccount = integer(merged.promo_per_account_cap, 'inference.promo_per_account_cap', {min: 0, max: 1_000_000_000_000});
  if (promoBudget === 0 && perAccount !== 0) {
    throw Object.assign(new Error('inference.promo_per_account_cap must be 0 when the global promotional budget is 0'), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  if (promoBudget > 0 && perAccount > promoBudget) {
    throw Object.assign(new Error('inference.promo_per_account_cap must not exceed the global promotional budget'), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  return {
    promo_budget_credits: promoBudget,
    promo_per_account_cap: perAccount,
    daily_request_limit: integer(merged.daily_request_limit, 'inference.daily_request_limit', {min: 1, max: 100_000}),
    credits_per_1k_tokens: integer(merged.credits_per_1k_tokens, 'inference.credits_per_1k_tokens', {min: 1, max: 1_000_000_000}),
    input_micro_usd_per_1k_tokens: integer(merged.input_micro_usd_per_1k_tokens, 'inference.input_micro_usd_per_1k_tokens', {min: 0, max: 1_000_000_000}),
    output_micro_usd_per_1k_tokens: integer(merged.output_micro_usd_per_1k_tokens, 'inference.output_micro_usd_per_1k_tokens', {min: 0, max: 1_000_000_000}),
    max_input_tokens: integer(merged.max_input_tokens, 'inference.max_input_tokens', {min: 1, max: 1_000_000}),
    max_output_tokens: integer(merged.max_output_tokens, 'inference.max_output_tokens', {min: 1, max: 1_000_000}),
  };
}

function normalizeToken(input, current) {
  const merged = {...current, ...(input || {})};
  return {
    mint: publicKey(merged.mint, 'token.mint'),
    token_program_id: publicKey(merged.token_program_id, 'token.token_program_id', {nullable: false}),
    max_accounts: integer(merged.max_accounts, 'token.max_accounts', {min: 1, max: 100_000}),
  };
}

function normalizeRevenue(input, current) {
  const merged = {...current, ...(input || {})};
  return {reserve_micro_usd: integer(merged.reserve_micro_usd, 'revenue.reserve_micro_usd', {min: 0, max: MAX_SAFE})};
}

function normalizeExclusions(input, current) {
  const merged = {...current, ...(input || {})};
  return {
    owners: addressList(merged.owners, 'exclusions.owners'),
    token_accounts: addressList(merged.token_accounts, 'exclusions.token_accounts'),
    treasury_address: publicKey(merged.treasury_address, 'exclusions.treasury_address'),
    liquidity_pool_owners: addressList(merged.liquidity_pool_owners, 'exclusions.liquidity_pool_owners'),
  };
}

function normalizeControls(input, current) {
  const merged = {...current, ...(input || {})};
  const pausedInput = {...current.paused, ...(input?.paused || {})};
  const paused = {};
  for (const id of PRODUCT_IDS) paused[id] = pausedInput[id] === undefined ? false : boolean(pausedInput[id], `controls.paused.${id}`);
  return {emergency_paused: boolean(merged.emergency_paused ?? false, 'controls.emergency_paused'), paused};
}

export function normalizeSettings(input, base = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Settings must be an object'), {code: 'INVALID_ECONOMY_SETTING', status: 400});
  }
  const defaults = defaultSettings(base);
  return {
    version: SETTINGS_VERSION,
    inference: normalizeInference(input.inference, defaults.inference),
    token: normalizeToken(input.token, defaults.token),
    revenue: normalizeRevenue(input.revenue, defaults.revenue),
    exclusions: normalizeExclusions(input.exclusions, defaults.exclusions),
    controls: normalizeControls(input.controls, defaults.controls),
    experiment: normalizeExperimentSettings(input.experiment, defaults.experiment),
    campaign: normalizeCampaignSettings(input.campaign, defaults.campaign),
  };
}

/**
 * Overlay runtime pauses onto environment-derived flags.
 *
 * The runtime layer can only reduce capability. `requested`/`preview_enabled`
 * stay false, execution stays false, and an environment emergency pause cannot
 * be cleared from the operator UI.
 */
export function applyOperatorControls(flags, controls = {}) {
  const emergencyPaused = Boolean(flags?.emergency_paused || controls.emergency_paused);
  const paused = controls.paused || {};
  const products = (flags?.products || []).map(product => {
    const platformPaused = paused[product.id] === true;
    if (!emergencyPaused && !platformPaused) return product;
    return {
      ...product,
      requested: false,
      preview_enabled: false,
      execution_enabled: false,
      status: emergencyPaused ? 'emergency_paused' : 'operator_paused',
    };
  });
  return {...flags, emergency_paused: emergencyPaused, products};
}

export class EconomyOperatorSettings {
  constructor({store, base = {}, now = () => Date.now()} = {}) {
    if (!store) throw new Error('EconomyOperatorSettings requires a WorldStore');
    this.store = store;
    this.base = base;
    this.now = now;
    this.settings = defaultSettings(base);
    this.opened = false;
  }

  get available() { return this.store.mode === 'postgres'; }

  async open() {
    if (this.available) {
      await this.store.pool.query(`create table if not exists world_economy_operator_settings(
        id text primary key,settings jsonb not null,updated_by text,updated_at timestamptz not null default now())`);
      await this.store.pool.query(`create table if not exists world_economy_operator_audit(
        id bigserial primary key,actor text not null,action text not null,details jsonb,
        created_at timestamptz not null default now())`);
      const found = await this.store.pool.query("select settings from world_economy_operator_settings where id='default'");
      if (found.rows[0]) {
        try { this.settings = normalizeSettings(found.rows[0].settings, this.base); }
        catch { this.settings = defaultSettings(this.base); }
      }
    }
    this.opened = true;
    return this.snapshot();
  }

  snapshot() {
    return structuredClone({...this.settings, persistent: this.available});
  }

  effectiveInference(base = this.base.inference) {
    if (!base?.enabled) return base;
    const s = this.settings.inference;
    return {
      ...base,
      promoBudgetCredits: s.promo_budget_credits,
      promoPerAccountCap: s.promo_per_account_cap,
      dailyRequestLimit: s.daily_request_limit,
      creditsPerThousandTokens: s.credits_per_1k_tokens,
      inputMicroUsdPerThousand: s.input_micro_usd_per_1k_tokens,
      outputMicroUsdPerThousand: s.output_micro_usd_per_1k_tokens,
      maxInputTokens: s.max_input_tokens,
      maxOutputTokens: s.max_output_tokens,
    };
  }

  effectiveToken(base = this.base.token) {
    const s = this.settings.token;
    return {
      ...base,
      mint: s.mint,
      tokenProgramId: s.token_program_id,
      maxAccounts: s.max_accounts,
      exclusions: this.effectiveExclusions(base),
    };
  }

  effectiveExclusions(base = this.base.token) {
    const s = this.settings.exclusions;
    const baseExclusions = base?.exclusions || {};
    return {
      owners: [...new Set([...(baseExclusions.owners || []), ...s.owners])].sort(),
      tokenAccounts: [...new Set([...(baseExclusions.tokenAccounts || []), ...s.token_accounts])].sort(),
      treasuryAddress: s.treasury_address || baseExclusions.treasuryAddress || null,
      liquidityPoolOwners: [...new Set([...(baseExclusions.liquidityPoolOwners || []), ...s.liquidity_pool_owners])].sort(),
    };
  }

  async update(patch, {actor} = {}) {
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), {code: 'INVALID_ACTOR', status: 403});
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Object.assign(new Error('Settings must be an object'), {code: 'INVALID_ECONOMY_SETTING', status: 400});
    const allowed = new Set(['inference', 'token', 'revenue', 'exclusions', 'controls', 'experiment', 'campaign']);
    for (const key of Object.keys(patch)) if (!allowed.has(key)) throw Object.assign(new Error(`Unknown settings group: ${key}`), {code: 'INVALID_ECONOMY_SETTING', status: 400});
    const next = normalizeSettings({
      inference: {...this.settings.inference, ...(patch.inference || {})},
      token: {...this.settings.token, ...(patch.token || {})},
      revenue: {...this.settings.revenue, ...(patch.revenue || {})},
      exclusions: {...this.settings.exclusions, ...(patch.exclusions || {})},
      controls: {...this.settings.controls, ...(patch.controls || {}), paused: {...this.settings.controls.paused, ...(patch.controls?.paused || {})}},
      experiment: {...this.settings.experiment, ...(patch.experiment || {}), weights: {...this.settings.experiment.weights, ...(patch.experiment?.weights || {})}},
      campaign: {...this.settings.campaign, ...(patch.campaign || {}), daily: {...this.settings.campaign.daily, ...(patch.campaign?.daily || {})}, weekly: {...this.settings.campaign.weekly, ...(patch.campaign?.weekly || {})}, achievement: {...this.settings.campaign.achievement, ...(patch.campaign?.achievement || {})}},
    }, this.base);
    if (this.available) {
      await this.store.pool.query(`insert into world_economy_operator_settings(id,settings,updated_by,updated_at)
        values('default',$1::jsonb,$2,now())
        on conflict(id) do update set settings=excluded.settings,updated_by=excluded.updated_by,updated_at=now()`,
      [JSON.stringify(next), actor]);
      await this.store.pool.query("insert into world_economy_operator_audit(actor,action,details) values($1,'settings_updated',$2::jsonb)",
        [actor, JSON.stringify({changed: Object.keys(patch), controls: next.controls, revenue: next.revenue, token: {mint: next.token.mint, max_accounts: next.token.max_accounts}, experiment: next.experiment})]);
    }
    this.settings = next;
    return this.snapshot();
  }

  async audit({limit = 50} = {}) {
    if (!this.available) return [];
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50));
    const result = await this.store.pool.query('select actor,action,details,created_at from world_economy_operator_audit order by created_at desc,id desc limit $1', [bounded]);
    return result.rows;
  }
}
