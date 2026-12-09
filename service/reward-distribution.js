/**
 * Disabled, pure scheduling helper for future SOL reward distributions.
 *
 * This module computes a *dry-run* allocation proposal. It cannot move SOL,
 * create payout rows, sign transactions, contact Solana or choose a provider.
 * Callers must separately obtain explicit operator and user approval through
 * an existing payout process; none is implemented here.
 */

import { validPublicKey } from './solana-transaction.js';

export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const SOL_REWARD_FORMULAS = Object.freeze(['equal', 'pro_rata', 'fixed']);
export const REWARD_DISTRIBUTION_DISABLED = true;

function integer(value, name, {min = 0n} = {}) {
  if (value === null || value === undefined || value === '') throw new Error(`${name} must be an integer`);
  if (typeof value === 'bigint') { if (value < min) throw new Error(`${name} must be >= ${min}`); return value; }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`${name} must be a safe integer`);
    const result = BigInt(value); if (result < min) throw new Error(`${name} must be >= ${min}`); return result;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error(`${name} must be a base-10 integer`);
  const result = BigInt(value); if (result < min) throw new Error(`${name} must be >= ${min}`); return result;
}

/** Convert a non-negative decimal SOL amount to lamports without floating point. */
export function solToLamports(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new Error('SOL amount must be finite and non-negative');
    value = String(value);
  }
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim())) throw new Error('SOL amount must be a non-negative decimal string');
  const [whole, fractional = ''] = value.trim().split('.');
  if (fractional.length > 9) throw new Error('SOL amount has more than nine decimal places');
  return BigInt(whole) * LAMPORTS_PER_SOL + BigInt((fractional + '000000000').slice(0, 9));
}

function rewardAmount(name, explicit) {
  if (explicit !== undefined && explicit !== null) return integer(explicit, name);
  throw new Error(`${name} is required`);
}

function sharesOf(holder, field = 'shares') {
  const value = holder?.[field] ?? holder?.token_amount ?? holder?.tokenAmount ?? 0;
  if (value === null || value === undefined || value === '') return 0n;
  return integer(value, `holder.${field}`);
}

function addressOf(holder, requireVerifiedWallet) {
  if (!requireVerifiedWallet) return holder?.wallet_address || holder?.address || holder?.public_wallet || holder?.wallet || null;
  const address = holder?.wallet_address || holder?.address;
  return address || null;
}

/** Reuse the same durable verified-primary-link predicate as SOL payouts. */
export function rewardWalletStillVerified(account, address) {
  return account?.wallet_status === 'verified'
    && (account.wallet_address || account.address) === address
    && account.wallet_links?.some(link => link.primary && link.chain === 'solana' && link.address === address && link.verified_at) === true;
}

function ineligibilityReasons(holder, {shares, formula, eligibility}) {
  const reasons = [];
  const minShares = integer(eligibility.minShares ?? 1, 'eligibility.minShares');
  if (holder?.eligible === false || holder?.opted_out === true || holder?.optOut === true) reasons.push('holder_opted_out');
  if (shares < minShares) reasons.push(shares <= 0n ? 'no_shares' : 'below_min_shares');
  if (formula.kind === 'pro_rata' && shares <= 0n) reasons.push('no_positive_share_weight');

  const requireVerifiedWallet = eligibility.requireVerifiedWallet !== false;
  const address = addressOf(holder, requireVerifiedWallet);
  if (!address) reasons.push('no_wallet_address');
  else if (!validPublicKey(address)) reasons.push('invalid_solana_wallet');
  if (requireVerifiedWallet && (!address || !rewardWalletStillVerified(holder, address))) reasons.push('wallet_not_verified');

  const allowlist = eligibility.allowlistedAddresses || eligibility.allowlist || [];
  if (allowlist.length && (!address || !allowlist.includes(address))) reasons.push('not_allowlisted');
  const blocklist = eligibility.blocklistedAddresses || eligibility.blocklist || [];
  if (address && blocklist.includes(address)) reasons.push('blocklisted');
  if (eligibility.requireUnlockedShares === true && holder?.shares_locked === true) reasons.push('shares_locked');
  return {reasons, address};
}

function largestRemainderAllocate(rewardPool, weights) {
  // weights: positive BigInt. Floor allocations and leave any remainder
  // honestly unallocated.
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);
  if (rewardPool <= 0n || totalWeight <= 0n) return {allocations: weights.map(() => 0n), dustLamports: rewardPool};
  const raw = weights.map(weight => rewardPool * weight);
  const allocations = raw.map(value => value / totalWeight);
  // Leave any remainder honestly unallocated. Largest-remainder rounding would
  // require a separate approval choice; don't silently round up any recipient.
  return {allocations};
}

/**
 * Produce a bounded, reproducible DRY RUN. No actual distribution is sent.
 *
 * formula:
 * - kind: 'equal' | 'pro_rata' | 'fixed'
 * - rewardPoolLamports: total pool for equal/pro_rata (or rewardPoolSol)
 * - rewardPerRecipientLamports: fixed payment per eligible holder
 *   (or rewardPerRecipientSol)
 * - weightField: integer share field (default 'shares')
 * - weightPower: integer exponent for pro_rata (0=equal, 1=linear, 2=quadratic)
 *
 * eligibility:
 * - minShares (default 1)
 * - requireVerifiedWallet (default true)
 * - allowlistedAddresses / blocklistedAddresses
 * - requireUnlockedShares (optional)
 */
export function planSolRewardDistribution({holders = [], formula = {}, eligibility = {}, snapshotAt = null} = {}) {
  if (!Array.isArray(holders)) throw new Error('holders must be an array');
  const kind = formula.kind || 'pro_rata';
  if (!SOL_REWARD_FORMULAS.includes(kind)) throw new Error(`formula.kind must be one of ${SOL_REWARD_FORMULAS.join(', ')}`);
  const shareField = formula.weightField || 'shares';
  const weightPower = integer(formula.weightPower ?? 1, 'formula.weightPower');
  if (weightPower > 8n) throw new Error('formula.weightPower must be <= 8');
  const rewardPoolLamports = kind === 'fixed'
    ? 0n
    : rewardAmount('formula.rewardPoolLamports', formula.rewardPoolLamports ?? (formula.rewardPoolSol !== undefined ? solToLamports(formula.rewardPoolSol) : undefined));
  const rewardPerRecipientLamports = kind === 'fixed'
    ? rewardAmount('formula.rewardPerRecipientLamports', formula.rewardPerRecipientLamports ?? (formula.rewardPerRecipientSol !== undefined ? solToLamports(formula.rewardPerRecipientSol) : undefined))
    : 0n;

  const eligible = [];
  const ineligible = [];
  for (const holder of holders) {
    let shares = 0n;
    try { shares = sharesOf(holder, shareField); } catch (error) { ineligible.push({account: holder?.key || holder?.account_key || null, reasons: ['invalid_share_amount'], detail: error.message}); continue; }
    const {reasons, address} = ineligibilityReasons(holder, {shares, formula: {kind}, eligibility});
    const row = {account: holder?.key || holder?.account_key || holder?.id || null, address};
    if (reasons.length) ineligible.push({...row, shares: String(shares), reasons}); else eligible.push({...row, shares, holder});
  }

  let amounts = eligible.map(() => 0n);
  let dustLamports = 0n;
  if (kind === 'fixed') {
    amounts = eligible.map(() => rewardPerRecipientLamports);
  } else if (eligible.length) {
    let weights;
    if (kind === 'equal') weights = eligible.map(() => 1n);
    else weights = eligible.map(({shares}) => shares ** weightPower); // shares >= 1; exponent 0 => 1
    const allocation = largestRemainderAllocate(rewardPoolLamports, weights);
    // All eligible pro-rata holders have positive shares; equal always does.
    amounts = allocation.allocations;
    dustLamports = rewardPoolLamports - amounts.reduce((sum, value) => sum + value, 0n);
  }

  const proposals = eligible.map(({account, address, shares}, index) => ({
    account,
    destination: address,
    assetCode: 'SOL',
    lamports: String(amounts[index] || 0n),
    sharesAtSnapshot: String(shares),
    status: 'DRY_RUN_NOT_SENT',
    requiresExplicitApproval: true,
  }));
  const totalPlannedLamports = amounts.reduce((sum, value) => sum + value, 0n);
  return {
    dryRun: true,
    disabled: true,
    executable: false,
    assetCode: 'SOL',
    snapshotAt: snapshotAt ? new Date(snapshotAt).toISOString() : null,
    formula: {kind, weightField: kind === 'pro_rata' ? shareField : null, weightPower: kind === 'pro_rata' ? Number(weightPower) : null, rewardPoolLamports: kind === 'fixed' ? null : String(rewardPoolLamports), rewardPerRecipientLamports: kind === 'fixed' ? String(rewardPerRecipientLamports) : null},
    eligibilityRules: {minShares: String(integer(eligibility.minShares ?? 1, 'eligibility.minShares')), requireVerifiedWallet: eligibility.requireVerifiedWallet !== false, allowlistedAddresses: eligibility.allowlistedAddresses || eligibility.allowlist || [], blocklistedAddresses: eligibility.blocklistedAddresses || eligibility.blocklist || [], requireUnlockedShares: eligibility.requireUnlockedShares === true},
    eligibleCount: eligible.length,
    ineligibleCount: ineligible.length,
    ineligible,
    proposals,
    totalPlannedLamports: String(totalPlannedLamports),
    dustLamports: String(kind === 'fixed' ? 0n : dustLamports),
    note: 'Dry-run arithmetic only. No actual SOL distribution, treasury spending or mainnet payout is enabled.',
  };
}
