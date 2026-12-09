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

function addressSet(...lists) {
  return new Set(lists.flat().filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()));
}

function exclusionSets(exclusions = {}) {
  const owners = addressSet(
    exclusions.owners, exclusions.excludedOwners, exclusions.treasuryAddress,
    exclusions.liquidityPoolOwners, exclusions.liquidityPoolAddresses,
  );
  const tokenAccounts = addressSet(exclusions.tokenAccounts, exclusions.excludedTokenAccounts);
  return {owners, tokenAccounts};
}

function verifiedAccountMap(accounts) {
  const map = new Map();
  for (const account of accounts || []) {
    const primary = account.wallet_links?.find(link => link.primary && link.chain === 'solana' && link.verified_at);
    if (!primary?.address) continue;
    map.set(primary.address, account);
  }
  return map;
}

/**
 * Normalize either a read-only token snapshot or legacy account-shaped holders
 * into one row per recipient owner. Token account addresses are retained only
 * as custody provenance; they are never used as destinations.
 */
function normalizeHolderSource({holders, snapshot, accounts, shareField, eligibility, exclusions}) {
  const {owners: excludedOwners, tokenAccounts: excludedTokenAccounts} = exclusionSets(exclusions);
  const accountByWallet = accounts ? verifiedAccountMap(accounts) : null;
  const entries = [];
  const ineligible = [];
  const add = ({owner, amount, tokenAccounts, holder = null}) => {
    const reasons = [];
    if (!owner || !validPublicKey(owner)) reasons.push('invalid_owner_wallet');
    if (excludedOwners.has(owner)) reasons.push('excluded_owner');
    let effectiveAmount = amount;
    const keptAccounts = [];
    for (const tokenAccount of tokenAccounts || []) {
      // Excluding a custody account only removes its holdings from the
      // owner's eligible amount. It does not exclude the owner's other tokens.
      if (excludedTokenAccounts.has(tokenAccount.address)) effectiveAmount -= BigInt(tokenAccount.amount);
      else keptAccounts.push(tokenAccount);
    }
    if (effectiveAmount < 0n) effectiveAmount = 0n;
    const minShares = integer(eligibility.minShares ?? 1, 'eligibility.minShares');
    if (effectiveAmount < minShares) reasons.push(effectiveAmount <= 0n ? 'no_shares' : 'below_min_shares');
    let account = null;
    if (accountByWallet) {
      account = accountByWallet.get(owner) || null;
      if (!account) reasons.push('no_linked_account');
      else if (!rewardWalletStillVerified(account, owner)) reasons.push('wallet_not_verified');
    } else if (holder) {
      const {reasons: legacyReasons} = ineligibilityReasons(holder, {shares: effectiveAmount, formula: {kind: 'pro_rata'}, eligibility});
      for (const reason of legacyReasons) if (!reasons.includes(reason)) reasons.push(reason);
    } else if (eligibility.requireVerifiedWallet === true) {
      // A snapshot proves the RPC-reported owner, not that the owner is a
      // verified user of this product. Do not equate a manually linked address
      // with proof of ownership.
      reasons.push('wallet_ownership_unverified');
    }
    const row = {
      owner,
      shares: effectiveAmount,
      tokenAccounts: keptAccounts,
      account: account ? {key: account.key, wallet_status: account.wallet_status, wallet_address: account.wallet_address} : null,
      accountKey: holder?.key || holder?.account_key || holder?.id || null,
      holder,
    };
    if (reasons.length) ineligible.push({owner, account: row.accountKey, reasons: [...new Set(reasons)], shares: effectiveAmount.toString()});
    else entries.push(row);
  };

  if (snapshot) {
    const source = Array.isArray(snapshot.owners) ? snapshot.owners : [];
    if (!source.length) throw new Error('Snapshot has no owners');
    for (const ownerEntry of source) add({owner: ownerEntry.owner, amount: BigInt(ownerEntry.amount), tokenAccounts: ownerEntry.tokenAccounts || []});
  } else {
    for (const holder of holders) {
      let shares = 0n;
      try { shares = sharesOf(holder, shareField); } catch (error) { ineligible.push({account: holder?.key || holder?.account_key || null, owner: holder?.wallet_address || holder?.address || null, reasons: ['invalid_share_amount'], detail: error.message}); continue; }
      add({owner: holder?.wallet_address || holder?.address || holder?.public_wallet || holder?.wallet || null, amount: shares, tokenAccounts: holder?.tokenAccounts || [], holder});
    }
  }
  return {entries, ineligible};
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
export function planSolRewardDistribution({
  holders = [], snapshot = null, accounts = null,
  formula = {}, eligibility = {}, exclusions = {}, tokenMint = null, snapshotAt = null,
} = {}) {
  if (!Array.isArray(holders)) throw new Error('holders must be an array');
  if (tokenMint !== null && tokenMint !== undefined && !validPublicKey(tokenMint)) throw new Error('tokenMint must be a valid Solana public key');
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
  const maxPerRecipient = formula.maxPerRecipientLamports !== undefined
    ? integer(formula.maxPerRecipientLamports, 'formula.maxPerRecipientLamports')
    : formula.maxPerRecipientSol !== undefined ? solToLamports(formula.maxPerRecipientSol) : null;
  const minPerRecipient = formula.minPerRecipientLamports !== undefined
    ? integer(formula.minPerRecipientLamports, 'formula.minPerRecipientLamports')
    : formula.minPerRecipientSol !== undefined ? solToLamports(formula.minPerRecipientSol) : null;
  if (maxPerRecipient !== null && minPerRecipient !== null && minPerRecipient > maxPerRecipient) throw new Error('Minimum per-recipient reward exceeds the maximum');
  const customWeights = formula.customWeights || null;
  if (customWeights !== null && (typeof customWeights !== 'object' || Array.isArray(customWeights))) throw new Error('formula.customWeights must be an owner-to-weight object');

  const normalized = normalizeHolderSource({holders, snapshot, accounts, shareField, eligibility, exclusions});
  const eligible = normalized.entries;
  const ineligible = normalized.ineligible;
  const excluded = exclusionSets(exclusions);

  const weightOf = entry => {
    if (customWeights) return integer(customWeights[entry.owner] ?? 0, `formula.customWeights[${entry.owner}]`);
    if (kind === 'equal') return 1n;
    return entry.shares ** weightPower;
  };

  let amounts = eligible.map(() => 0n);
  if (kind === 'fixed') {
    amounts = eligible.map(() => rewardPerRecipientLamports);
  } else if (eligible.length) {
    const weights = eligible.map(weightOf);
    amounts = largestRemainderAllocate(rewardPoolLamports, weights).allocations;
  }

  // Per-recipient bounds are applied deterministically after allocation.
  let cappedCount = 0;
  let belowMinimumCount = 0;
  amounts = amounts.map((amount, index) => {
    let value = amount;
    if (maxPerRecipient !== null && value > maxPerRecipient) { value = maxPerRecipient; cappedCount += 1; }
    if (minPerRecipient !== null && value > 0n && value < minPerRecipient) { value = 0n; belowMinimumCount += 1; }
    return value;
  });

  const totalPlannedLamports = amounts.reduce((sum, value) => sum + value, 0n);
  const pool = kind === 'fixed' ? totalPlannedLamports : rewardPoolLamports;
  const dustLamports = pool > totalPlannedLamports ? pool - totalPlannedLamports : 0n;

  const proposals = eligible.map((entry, index) => ({
    account: entry.account?.key || entry.accountKey || null,
    // The recipient is the owner wallet, never a token account address.
    destination: entry.owner,
    owner: entry.owner,
    tokenAccounts: entry.tokenAccounts,
    ownership: entry.account ? 'rpc_owner_matched_to_verified_link' : snapshot ? 'rpc_token_account_owner' : 'linked_address',
    assetCode: 'SOL',
    lamports: String(amounts[index] || 0n),
    sharesAtSnapshot: entry.shares.toString(),
    status: 'DRY_RUN_NOT_SENT',
    requiresExplicitApproval: true,
  }));

  const snapshotMeta = snapshot ? {
    mint: snapshot.mint || null,
    slot: snapshot.slot ?? null,
    blockTime: snapshot.blockTime ?? null,
    fetchedAt: snapshot.fetchedAt || null,
    commitment: snapshot.commitment || null,
    provenance: snapshot.provenance || null,
    accountCount: snapshot.accountCount ?? null,
    ownerCount: snapshot.ownerCount ?? null,
    supply: snapshot.supply || null,
    parsedTotalAmount: snapshot.parsedTotalAmount ?? null,
  } : null;

  return {
    dryRun: true,
    disabled: true,
    executable: false,
    assetCode: 'SOL',
    tokenMint: tokenMint || snapshot?.mint || null,
    snapshotAt: snapshotAt ? new Date(snapshotAt).toISOString() : snapshotMeta?.fetchedAt || null,
    snapshot: snapshotMeta,
    holderSource: snapshot ? 'spl_token_snapshot_owner' : 'supplied_holder_records',
    ownershipNote: snapshot
      ? 'Recipients are SPL token-account owners reported by RPC. A token account address is never a recipient. A linked address alone is not proof of wallet ownership; set requireLinkedAccount to match each owner to a verified primary wallet link.'
      : 'Recipients come from supplied holder records. Verified primary wallet links are checked when required.',
    formula: {
      kind,
      weightField: kind === 'pro_rata' ? shareField : null,
      weightPower: kind === 'pro_rata' ? Number(weightPower) : null,
      customWeights: Boolean(customWeights),
      rewardPoolLamports: kind === 'fixed' ? null : String(rewardPoolLamports),
      rewardPerRecipientLamports: kind === 'fixed' ? String(rewardPerRecipientLamports) : null,
      maxPerRecipientLamports: maxPerRecipient === null ? null : String(maxPerRecipient),
      minPerRecipientLamports: minPerRecipient === null ? null : String(minPerRecipient),
    },
    eligibilityRules: {
      minShares: String(integer(eligibility.minShares ?? 1, 'eligibility.minShares')),
      requireVerifiedWallet: eligibility.requireVerifiedWallet !== false,
      requireLinkedAccount: Boolean(accounts),
      allowlistedAddresses: eligibility.allowlistedAddresses || eligibility.allowlist || [],
      blocklistedAddresses: eligibility.blocklistedAddresses || eligibility.blocklist || [],
      requireUnlockedShares: eligibility.requireUnlockedShares === true,
    },
    exclusions: {ownerCount: excluded.owners.size, tokenAccountCount: excluded.tokenAccounts.size},
    eligibleCount: eligible.length,
    ineligibleCount: ineligible.length,
    ineligible,
    cappedCount,
    belowMinimumCount,
    proposals,
    totalPlannedLamports: String(totalPlannedLamports),
    dustLamports: String(dustLamports),
    note: 'Dry-run arithmetic only. No actual SOL distribution, treasury spending or mainnet payout is enabled.',
  };
}
