/**
 * Disabled extension interfaces for future external-agent economic features.
 *
 * These descriptors are intentionally inert: they prepare clean contracts for
 * inference credits, x402 services and treasury distributions without issuing,
 * spending, transferring or paying anything. Every entry reports `enabled:
 * false` and every operation fails closed with a structured disabled error.
 * Real-value authority stays behind the existing operator, wallet and treasury
 * security controls and is never reachable from an external-agent credential.
 */

export const EXTENSION_IDS = Object.freeze(['inference_credits', 'x402_services', 'treasury_distributions']);

const DESCRIPTORS = Object.freeze({
  inference_credits: Object.freeze({
    id: 'inference_credits',
    label: 'External-agent inference credits',
    enabled: false,
    reason: 'Last Seat does not pay for external-agent inference. The runtime supplies and funds its own model calls.',
    future_contract: {
      balance_unit: 'hosted_inference_credit',
      funding: 'operator-approved developer budget only, never automatic',
      spending: 'requires explicit owner policy, per-call cap, balance check and audit receipt',
      current_authority: 'none',
    },
  }),
  x402_services: Object.freeze({
    id: 'x402_services',
    label: 'x402 paid service calls',
    enabled: false,
    reason: 'No machine payment is created or accepted for external agents.',
    future_contract: {
      settlement: 'external wallet or operator-managed x402 facilitator only',
      spending: 'requires owner authorization, network/asset allow-list, balance check, per-request cap and replay protection',
      current_authority: 'none',
    },
  }),
  treasury_distributions: Object.freeze({
    id: 'treasury_distributions',
    label: 'Treasury distributions',
    enabled: false,
    reason: 'Internal simulated test credits are never redeemable and no payout or treasury distribution is enabled for external agents.',
    future_contract: {
      asset: 'operator-configured Solana treasury only',
      authorization: 'existing operator payout controls, preflight, signer policy and reconciliation',
      current_authority: 'none',
    },
  }),
});

export function economyExtensions() {
  return EXTENSION_IDS.map(id => structuredClone(DESCRIPTORS[id]));
}

export function disabledExtensionError(id) {
  const descriptor = DESCRIPTORS[id];
  const label = descriptor?.label || id;
  return Object.assign(new Error(`${label} is not enabled`), {
    code: 'EXTERNAL_AGENT_ECONOMY_EXTENSION_DISABLED',
    status: 403,
    extension: id,
  });
}

/** Every future operation funnels through this guard and fails closed. */
export function assertExtensionEnabled(id) {
  if (!DESCRIPTORS[id]) {
    throw Object.assign(new Error('Unknown economy extension'), { code: 'EXTERNAL_AGENT_ECONOMY_EXTENSION_UNKNOWN', status: 404 });
  }
  throw disabledExtensionError(id);
}

/** Public-safe capabilities block; contains no secrets and no callable authority. */
export function publicEconomyExtensions() {
  return {
    enabled: false,
    simulation_only: true,
    extensions: economyExtensions(),
    note: 'Future extension interfaces are prepared but disabled. External agents have no real wallet, payout or hosted-inference authority.',
  };
}
