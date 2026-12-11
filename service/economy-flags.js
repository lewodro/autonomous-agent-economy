/**
 * Independent feature flags and public capability descriptions for economic
 * products. Enabling a flag never enables real execution by itself: this
 * change contains no transaction signing or submission path for trading.
 *
 * Flags default to off, and the emergency pause disables every product.
 */

export const REAL_TRADING_IMPLEMENTED = false;
export const REWARD_EXECUTION_IMPLEMENTED = false;

const FLAG_NAMES = Object.freeze({
  swap: 'WORLD_JUPITER_SWAP_ENABLED',
  prediction: 'WORLD_PREDICTION_TRADING_ENABLED',
  perpetual: 'WORLD_PERPETUAL_TRADING_ENABLED',
  rewards: 'WORLD_SOL_REWARDS_ENABLED',
  inference: 'WORLD_INFERENCE_CREDITS_ENABLED',
  payouts: 'WORLD_SOL_PAYOUTS_ENABLED',
});

function flag(env, name) {
  const value = env[name];
  if (value === undefined) return false;
  if (!['0', '1'].includes(value)) throw new Error(`${name} must be 0 or 1`);
  return value === '1';
}

export function readEconomicFlags(env = process.env) {
  const emergencyPaused = env.WORLD_ECONOMIC_EMERGENCY_PAUSE === '1';
  if (env.WORLD_ECONOMIC_EMERGENCY_PAUSE !== undefined && !['0', '1'].includes(env.WORLD_ECONOMIC_EMERGENCY_PAUSE)) {
    throw new Error('WORLD_ECONOMIC_EMERGENCY_PAUSE must be 0 or 1');
  }
  const requested = {
    swap: flag(env, FLAG_NAMES.swap),
    prediction: flag(env, FLAG_NAMES.prediction),
    perpetual: flag(env, FLAG_NAMES.perpetual),
    rewards: flag(env, FLAG_NAMES.rewards),
    inference: flag(env, FLAG_NAMES.inference),
    payouts: flag(env, FLAG_NAMES.payouts),
  };
  const jupiterApiKeyConfigured = typeof env.JUPITER_API_KEY === 'string' && env.JUPITER_API_KEY.trim().length > 0;
  const product = (id, label, requestedOn, { preview = true, execution = false, note }) => ({
    id,
    label,
    requested: requestedOn && !emergencyPaused,
    preview_enabled: preview && requestedOn && !emergencyPaused,
    execution_enabled: execution,
    status: emergencyPaused ? 'emergency_paused' : !requestedOn ? 'disabled' : execution ? 'enabled' : 'preview_only',
    note,
  });
  return {
    emergency_paused: emergencyPaused,
    jupiter_api_key_configured: jupiterApiKeyConfigured,
    real_trading_implemented: REAL_TRADING_IMPLEMENTED,
    reward_execution_implemented: REWARD_EXECUTION_IMPLEMENTED,
    products: [
      product('jupiter_swap', 'Jupiter spot swap preview', requested.swap, {
        note: 'Read-only Jupiter Swap V2 quote preview. No wallet signing, /execute call or transaction submission exists in this build.',
      }),
      product('prediction_trading', 'Jupiter prediction market preview', requested.prediction, {
        note: 'Read-only Prediction API market preview (beta). Buy orders are not built or submitted. Jupiter restricts buys from the US, South Korea and Australia.',
      }),
      product('perpetual_trading', 'Jupiter perpetuals', false, {
        preview: false,
        note: 'No real perp execution exists. A separate paper ledger (MARKET_PERP_PAPER_ENABLED, GET /api/market-research/perps) observes Jupiter Perps reference prices and simulates positions; it sends no orders and claims no funding rate or executable quote.',
      }),
      product('sol_rewards', 'SOL holder rewards', requested.rewards, {
        preview: false,
        note: 'Dry-run holder previews only. No signing, transfer or treasury spend.',
      }),
      product('hosted_inference', 'Hosted agent inference', requested.inference, {
        preview: false,
        execution: requested.inference,
        note: 'Account-scoped conversations paid from internal credits. Disabled until configured and funded.',
      }),
      product('sol_payouts', 'SOL payout queue', requested.payouts, {
        preview: false,
        execution: requested.payouts,
        note: 'Existing payout service. Mainnet activation requires separate operator, legal and security approval.',
      }),
    ],
  };
}

export function publicEconomicFlags(flags = readEconomicFlags()) {
  return {
    emergency_paused: flags.emergency_paused,
    real_trading_implemented: flags.real_trading_implemented,
    reward_execution_implemented: flags.reward_execution_implemented,
    products: flags.products.map(({ id, label, preview_enabled, execution_enabled, status, note }) => ({
      id, label, preview_enabled, execution_enabled, status, note,
    })),
  };
}
