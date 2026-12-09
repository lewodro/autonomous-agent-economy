/**
 * Bounded forecast-commitment signer policy.
 *
 * The existing ForecastCommitmentService signs a tiny memo transaction with a
 * dedicated key. This module adds the policy a future mainnet signer must pass:
 * a wallet that is not the treasury, a daily fee budget, a per-transaction cap,
 * a minimum balance reserve, explicit confirmation and public verification.
 *
 * No key file is read here. No signature is produced. Mainnet signing is hard
 * disabled in this build and the treasury credentials are never referenced or
 * loaded.
 */

import { validPublicKey } from './solana-transaction.js';

export const FORECAST_MAINNET_SIGNING_ENABLED = false;
export const FORECAST_PUBLIC_VERIFY_PATH = '/api/agent-markets/v1/forecast-commitments/:hash';
export const FORECAST_MAX_TRANSACTION_BYTES = 1_232;

function integer(value, name, {min = 0, max = Number.MAX_SAFE_INTEGER} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Object.assign(new Error(`${name} must be an integer between ${min} and ${max}`), {code: 'INVALID_FORECAST_POLICY', status: 400});
  }
  return value;
}

function address(value, name) {
  if (typeof value !== 'string' || !validPublicKey(value)) throw Object.assign(new Error(`${name} must be a valid Solana public key`), {code: 'INVALID_FORECAST_POLICY', status: 400});
  return value;
}

export function readForecastSignerPolicy(env = process.env) {
  const treasuryAddresses = [
    env.WORLD_TREASURY_ADDRESS,
    env.WORLD_PAYOUT_TREASURY_ADDRESS,
    env.WORLD_REWARD_TREASURY_ADDRESS,
  ].filter(Boolean);
  const walletAddress = env.MARKET_COMMITMENT_WALLET_ADDRESS || null;
  const dailyBudgetLamports = Number(env.MARKET_COMMITMENT_DAILY_FEE_BUDGET_LAMPORTS || '0');
  const perTransactionCapLamports = Number(env.MARKET_COMMITMENT_MAX_FEE_LAMPORTS || '0');
  const minimumBalanceLamports = Number(env.MARKET_COMMITMENT_MIN_BALANCE_LAMPORTS || '0');
  const cluster = env.MARKET_COMMITMENT_CLUSTER === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  const walletIsTreasury = Boolean(walletAddress && treasuryAddresses.includes(walletAddress));
  const blockers = [];
  if (!walletAddress) blockers.push('A dedicated forecast signer wallet address is not configured.');
  else if (!validPublicKey(walletAddress)) blockers.push('The dedicated forecast signer wallet address is invalid.');
  if (walletIsTreasury) blockers.push('The forecast signer must never be a treasury address.');
  if (!(dailyBudgetLamports > 0)) blockers.push('A positive daily transaction-fee budget is required.');
  if (!(perTransactionCapLamports > 0)) blockers.push('A positive per-transaction fee cap is required.');
  if (perTransactionCapLamports > dailyBudgetLamports && dailyBudgetLamports > 0) blockers.push('The per-transaction cap must not exceed the daily fee budget.');
  if (cluster === 'mainnet-beta') blockers.push('Mainnet forecast signing is disabled in this build.');
  return {
    mainnet_signing_enabled: FORECAST_MAINNET_SIGNING_ENABLED,
    mainnet_requested: cluster === 'mainnet-beta',
    cluster,
    wallet_address: walletAddress,
    wallet_is_treasury: walletIsTreasury,
    dedicated_wallet: Boolean(walletAddress && !walletIsTreasury),
    keyfile_configured: Boolean(env.MARKET_COMMITMENT_KEYFILE),
    keyfile_is_treasury_credential: false,
    daily_fee_budget_lamports: Number.isSafeInteger(dailyBudgetLamports) ? dailyBudgetLamports : 0,
    per_transaction_cap_lamports: Number.isSafeInteger(perTransactionCapLamports) ? perTransactionCapLamports : 0,
    minimum_balance_lamports: Number.isSafeInteger(minimumBalanceLamports) ? minimumBalanceLamports : 0,
    max_transaction_bytes: FORECAST_MAX_TRANSACTION_BYTES,
    confirmation: {commitment: 'confirmed', verify_method: 'getSignatureStatuses', public_verify_path: FORECAST_PUBLIC_VERIFY_PATH},
    blockers,
  };
}

/**
 * Validate a prospective commitment payment against the policy. `cluster` is
 * explicit so a devnet transaction can never silently use mainnet limits.
 */
export function validateForecastCommitmentSpend({policy, feeLamports, spentTodayLamports = 0, walletAddress, treasuryAddresses = [], cluster = 'devnet'} = {}) {
  if (!policy) throw Object.assign(new Error('A forecast signer policy is required'), {code: 'INVALID_FORECAST_POLICY', status: 400});
  const fee = integer(feeLamports, 'feeLamports', {min: 0, max: 1_000_000_000});
  const spent = integer(spentTodayLamports, 'spentTodayLamports', {min: 0, max: Number.MAX_SAFE_INTEGER});
  const signer = address(walletAddress, 'walletAddress');
  if (treasuryAddresses.includes(signer) || policy.wallet_is_treasury) {
    throw Object.assign(new Error('Forecast commitments must not be signed by a treasury wallet'), {code: 'TREASURY_SIGNER_REJECTED', status: 403});
  }
  if (policy.wallet_address && signer !== policy.wallet_address) {
    throw Object.assign(new Error('Signer does not match the dedicated forecast wallet'), {code: 'SIGNER_MISMATCH', status: 403});
  }
  if (cluster === 'mainnet-beta' && !FORECAST_MAINNET_SIGNING_ENABLED) {
    throw Object.assign(new Error('Mainnet forecast signing is disabled in this build'), {code: 'MAINNET_SIGNING_DISABLED', status: 503});
  }
  if (!(policy.per_transaction_cap_lamports > 0) || fee > policy.per_transaction_cap_lamports) {
    throw Object.assign(new Error('Forecast transaction fee exceeds the per-transaction cap'), {code: 'FORECAST_FEE_CAP_EXCEEDED', status: 409});
  }
  if (!(policy.daily_fee_budget_lamports > 0) || spent + fee > policy.daily_fee_budget_lamports) {
    throw Object.assign(new Error('Forecast daily transaction-fee budget is exhausted'), {code: 'FORECAST_DAILY_BUDGET_EXHAUSTED', status: 409});
  }
  return {
    allowed: true,
    cluster,
    wallet_address: signer,
    fee_lamports: fee,
    spent_today_lamports: spent,
    remaining_today_lamports: policy.daily_fee_budget_lamports - spent - fee,
    signing_boundary: 'Only the dedicated commitment wallet signs a memo transaction. Treasury credentials are never used.',
  };
}

export function forecastPublicVerification({hash, signature = null, cluster = 'devnet', memo = null} = {}) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash)) throw Object.assign(new Error('A SHA-256 commitment hash is required'), {code: 'INVALID_FORECAST_HASH', status: 400});
  if (signature !== null && (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{40,100}$/.test(signature))) {
    throw Object.assign(new Error('A valid Solana signature is required'), {code: 'INVALID_SIGNATURE', status: 400});
  }
  return {
    hash: hash.toLowerCase(),
    signature,
    cluster,
    memo,
    verification: {
      public_path: FORECAST_PUBLIC_VERIFY_PATH.replace(':hash', hash.toLowerCase()),
      on_chain: Boolean(signature),
      explorer_url: signature ? `https://solscan.io/tx/${signature}${cluster === 'devnet' ? '?cluster=devnet' : ''}` : null,
      method: 'Recompute the canonical SHA-256 hash and optionally confirm the memo signature on Solana.',
    },
    execution_disabled: true,
  };
}
