/**
 * Revenue-backed reward distribution preview.
 *
 * Pure arithmetic only. It converts already-recognised, already-reserved
 * project revenue into a dry-run SOL reward pool. It never creates a payout,
 * signs, submits, spends treasury funds or treats paper/simulated balances as
 * revenue.
 */

const LAMPORTS_PER_SOL = 1_000_000_000n;

function integer(value, name, {min = 0, max = Number.MAX_SAFE_INTEGER} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Object.assign(new Error(`${name} must be an integer between ${min} and ${max}`), {code: 'INVALID_REVENUE_DISTRIBUTION', status: 400});
  }
  return value;
}

function solString(lamports) {
  const whole = lamports / LAMPORTS_PER_SOL;
  const fractional = String(lamports % LAMPORTS_PER_SOL).padStart(9, '0');
  return `${whole}.${fractional}`;
}

/**
 * @param {object} input
 * @param {object} input.summary Result of RevenueLedger.summary().
 * @param {number} [input.reserveMicroUsd] Additional reserve held back for this preview.
 * @param {number} [input.shareBps] Share of distributable revenue to allocate (1..10000).
 * @param {number} input.microUsdPerSol Operator-supplied conversion rate. There is no price oracle in this build.
 */
export function previewRevenueDistribution({summary, reserveMicroUsd = 0, shareBps = 10_000, microUsdPerSol} = {}) {
  if (!summary || summary.unit !== 'micro_usd') {
    throw Object.assign(new Error('A micro-USD revenue summary is required'), {code: 'INVALID_REVENUE_DISTRIBUTION', status: 400});
  }
  const distributable = integer(summary.distributable_micro_usd, 'summary.distributable_micro_usd');
  const reserve = integer(reserveMicroUsd, 'reserveMicroUsd');
  const share = integer(shareBps, 'shareBps', {min: 1, max: 10_000});
  const rate = integer(microUsdPerSol, 'microUsdPerSol', {min: 1, max: 1_000_000_000_000_000});
  const available = Math.max(0, distributable - reserve);
  const budgetMicroUsd = Math.floor(available * share / 10_000);
  // BigInt keeps micro-USD -> lamports exact and avoids float drift.
  const lamports = (BigInt(budgetMicroUsd) * LAMPORTS_PER_SOL) / BigInt(rate);
  const rewardPoolSol = solString(lamports);
  return {
    preview_only: true,
    executable: false,
    execution_disabled_reason: 'Revenue previews cannot sign, transfer or spend treasury funds. Real distribution requires separate operator, legal and security approval.',
    unit: 'micro_usd',
    revenue: {
      gross_revenue_micro_usd: summary.gross_revenue_micro_usd,
      net_revenue_micro_usd: summary.net_revenue_micro_usd,
      distributable_micro_usd: distributable,
      pending_verification_micro_usd: summary.pending_verification_micro_usd,
      onchain_verified_revenue_micro_usd: summary.onchain_verified_revenue_micro_usd,
      offchain_recorded_revenue_micro_usd: summary.offchain_recorded_revenue_micro_usd,
    },
    policy: {
      additional_reserve_micro_usd: reserve,
      available_after_reserve_micro_usd: available,
      distribution_share_bps: share,
      conversion_micro_usd_per_sol: rate,
      conversion_source: 'operator_supplied',
    },
    reward_pool: {
      budget_micro_usd: budgetMicroUsd,
      budget_usd: `${Math.floor(budgetMicroUsd / 1_000_000)}.${String(budgetMicroUsd % 1_000_000).padStart(6, '0')}`,
      lamports: lamports.toString(),
      sol: rewardPoolSol,
      rounded_down_lamports: true,
    },
    notes: [
      'Only recognised revenue is used. Pending on-chain receipts, paper profits, simulated balances, deposits and trading volume are excluded.',
      'The SOL conversion rate is supplied by the operator; this build has no price oracle and cannot infer a market rate.',
      'The resulting SOL amount is a dry-run reward pool for the existing preview batch planner only.',
    ],
  };
}
