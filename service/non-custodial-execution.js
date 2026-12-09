/**
 * Non-custodial execution readiness.
 *
 * This module prepares the validation and authorization boundaries a future
 * Jupiter integration would need. It deliberately contains no path that signs,
 * simulates-and-sends, submits or executes a transaction.
 *
 * Verified against https://developers.jup.ag/docs on 2026-12-09:
 * - Swap V2 `/order` returns a transaction only when `taker` is supplied;
 *   `/execute` submits the user-signed transaction.
 * - Prediction v1 builds unsigned transactions and explicitly never holds keys.
 * - Perps API is still documented as work in progress.
 */

import { createPublicKey, verify } from 'node:crypto';
import { validPublicKey } from './solana-transaction.js';
import { decodeBase58 } from './forecast-commitment.js';

export const EXECUTION_DISABLED = true;
export const VERIFIED_AT = '2026-12-09';
export const PERPS_API_STATUS = 'work_in_progress';
export const MAX_TRANSACTION_BYTES = 2_048;

export const JUPITER_VERIFIED_FACTS = Object.freeze({
  swap: {
    api: 'Swap API V2',
    base_url: 'https://api.jup.ag/swap/v2',
    quote: 'GET /order without taker returns a quote and transaction:null',
    execution_flow: 'GET /order with taker, user signs, POST /execute',
    platform_fee_bps: {jupiter_tokens: 0, pegged: 0, sol_stable: 2, lst_stable: 5, default: 10, new_token_24h: 50},
    integrator_fee: 'Referral program, 50-255 bps; Jupiter keeps 20%; referral accounts must exist before use',
    key_custody: 'Jupiter never needs the user private key; the wallet signs the returned transaction',
  },
  prediction: {
    api: 'Prediction API v1 (beta)',
    base_url: 'https://api.jup.ag/prediction/v1',
    minimum_order_usd: 5,
    settlement_mints: ['JupUSD', 'USDC'],
    restricted_buy_regions: ['US', 'KR', 'AU'],
    fee_model: 'Executed buys/sells only, charged in the deposit mint, rounded up to the cent; no claim fee',
    key_custody: 'Unsigned transactions are returned; the application/wallet signs',
  },
  perpetuals: {
    api_status: PERPS_API_STATUS,
    official_rest_endpoint_claimed: false,
    note: 'Jupiter documents the Perps API as work in progress and points to community Anchor IDL parsing for the on-chain program.',
  },
});

function base64Bytes(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const bytes = Buffer.from(value, 'base64');
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

function string(value, name, {max = 500} = {}) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw Object.assign(new Error(`${name} is required`), {code: 'INVALID_WALLET_PROOF', status: 400});
  }
  return value.trim();
}

/**
 * Canonical challenge text that a wallet signs with `signMessage`. It binds the
 * account, wallet, domain, purpose and expiry so a signature cannot be replayed
 * across another account or another product.
 */
export function walletChallengeMessage({domain, accountKey, walletAddress, nonce, issuedAt, expiresAt, purpose = 'non-custodial-execution'}) {
  const address = string(walletAddress, 'walletAddress');
  if (!validPublicKey(address)) throw Object.assign(new Error('walletAddress must be a valid Solana public key'), {code: 'INVALID_WALLET_PROOF', status: 400});
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(String(nonce || ''))) throw Object.assign(new Error('A valid nonce is required'), {code: 'INVALID_WALLET_PROOF', status: 400});
  const issued = string(issuedAt, 'issuedAt', {max: 40});
  const expires = string(expiresAt, 'expiresAt', {max: 40});
  if (!Number.isFinite(Date.parse(issued)) || !Number.isFinite(Date.parse(expires))) throw Object.assign(new Error('issuedAt and expiresAt must be ISO timestamps'), {code: 'INVALID_WALLET_PROOF', status: 400});
  return [
    'Last Seat wallet ownership proof',
    `domain: ${string(domain, 'domain', {max: 200})}`,
    `account: ${string(accountKey, 'accountKey', {max: 200})}`,
    `wallet: ${address}`,
    `purpose: ${string(purpose, 'purpose', {max: 100})}`,
    `nonce: ${nonce}`,
    `issued_at: ${issued}`,
    `expires_at: ${expires}`,
  ].join('\n');
}

export function buildWalletChallenge(input) {
  const message = walletChallengeMessage(input);
  return {
    purpose: input.purpose || 'non-custodial-execution',
    domain: input.domain,
    account_key: input.accountKey,
    wallet_address: input.walletAddress,
    nonce: input.nonce,
    issued_at: input.issuedAt,
    expires_at: input.expiresAt,
    message,
    algorithm: 'ed25519',
  };
}

/**
 * Verify a `signMessage` signature over the canonical challenge. This proves
 * control of the wallet at a point in time; it does not authorize a trade.
 */
export function verifyWalletOwnership({challenge, signature, now = Date.now()} = {}) {
  if (!challenge || typeof challenge.message !== 'string' || !validPublicKey(challenge.wallet_address)) {
    throw Object.assign(new Error('A wallet challenge is required'), {code: 'INVALID_WALLET_PROOF', status: 400});
  }
  const expiresAt = Date.parse(challenge.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) throw Object.assign(new Error('Wallet challenge has expired'), {code: 'WALLET_CHALLENGE_EXPIRED', status: 401});
  const issuedAt = Date.parse(challenge.issued_at);
  if (!Number.isFinite(issuedAt) || issuedAt > now + 60_000) throw Object.assign(new Error('Wallet challenge issue time is invalid'), {code: 'INVALID_WALLET_PROOF', status: 400});
  const expected = walletChallengeMessage({
    domain: challenge.domain,
    accountKey: challenge.account_key,
    walletAddress: challenge.wallet_address,
    nonce: challenge.nonce,
    issuedAt: challenge.issued_at,
    expiresAt: challenge.expires_at,
    purpose: challenge.purpose,
  });
  if (expected !== challenge.message) throw Object.assign(new Error('Wallet challenge text was modified'), {code: 'INVALID_WALLET_PROOF', status: 400});
  const sig = typeof signature === 'string' ? Buffer.from(signature, 'base64') : null;
  if (!sig || sig.length !== 64) throw Object.assign(new Error('A 64-byte base64 Ed25519 signature is required'), {code: 'INVALID_WALLET_PROOF', status: 400});
  const publicBytes = decodeBase58(challenge.wallet_address);
  if (!publicBytes || publicBytes.length !== 32) throw Object.assign(new Error('Wallet public key is invalid'), {code: 'INVALID_WALLET_PROOF', status: 400});
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicBytes)]),
    format: 'der',
    type: 'spki',
  });
  if (!verify(null, Buffer.from(expected, 'utf8'), key, sig)) {
    throw Object.assign(new Error('Wallet ownership signature did not verify'), {code: 'WALLET_PROOF_FAILED', status: 401});
  }
  return {
    verified: true,
    wallet_address: challenge.wallet_address,
    account_key: challenge.account_key,
    domain: challenge.domain,
    purpose: challenge.purpose,
    expires_at: challenge.expires_at,
    signing_boundary: 'The user wallet proved ownership. No transaction was signed, submitted or executed.',
  };
}

/**
 * Structural validation of a Jupiter order before it is ever shown to a wallet.
 * Instruction-level decoding must still be performed by an audited Solana SDK
 * immediately before signing; this helper refuses to pretend it can do that.
 */
export function validateJupiterOrderForWallet({order, expected = {}, walletAddress, maxTransactionBytes = MAX_TRANSACTION_BYTES} = {}) {
  if (!validPublicKey(walletAddress)) throw Object.assign(new Error('A valid user wallet address is required'), {code: 'INVALID_TRADE_INPUT', status: 400});
  if (!order || typeof order !== 'object') throw Object.assign(new Error('A Jupiter order is required'), {code: 'INVALID_PROVIDER_RESPONSE', status: 502});
  const transaction = base64Bytes(order.transaction);
  if (!transaction) throw Object.assign(new Error('Jupiter did not return a signable transaction'), {code: 'ORDER_NOT_SIGNABLE', status: 409});
  if (transaction.length > maxTransactionBytes) throw Object.assign(new Error('Jupiter transaction exceeds the configured size limit'), {code: 'ORDER_TOO_LARGE', status: 502});
  const requestId = string(order.requestId, 'order.requestId', {max: 200});
  if (expected.inputMint && order.inputMint && order.inputMint !== expected.inputMint) throw Object.assign(new Error('Order input mint changed'), {code: 'ORDER_MISMATCH', status: 409});
  if (expected.outputMint && order.outputMint && order.outputMint !== expected.outputMint) throw Object.assign(new Error('Order output mint changed'), {code: 'ORDER_MISMATCH', status: 409});
  if (expected.amount && order.inAmount && String(order.inAmount) !== String(expected.amount)) throw Object.assign(new Error('Order input amount changed'), {code: 'ORDER_MISMATCH', status: 409});
  if (order.taker && order.taker !== walletAddress) throw Object.assign(new Error('Order taker is not the connected wallet'), {code: 'ORDER_TAKER_MISMATCH', status: 409});
  if (order.signatureFeePayer && order.signatureFeePayer !== walletAddress) {
    // Gasless sponsors are legitimate, but the user must still be the signer.
    // The caller has to display the sponsor explicitly before signing.
  }
  return {
    valid: true,
    preview_only: true,
    executable: false,
    request_id: requestId,
    transaction_bytes: transaction.length,
    transaction_version: order.transactionVersion ?? null,
    fee_payer_is_user: !order.signatureFeePayer || order.signatureFeePayer === walletAddress,
    fee_bps: Number.isFinite(Number(order.feeBps)) ? Number(order.feeBps) : null,
    fee_mint: typeof order.feeMint === 'string' ? order.feeMint : null,
    warnings: [
      'Structural validation only. Decode and inspect the transaction with an audited Solana SDK immediately before signing.',
      'Re-quote before signing; the order can expire or move outside slippage.',
      'Never accept a private key, seed phrase or server-side signer for a user trade.',
    ],
    signing_boundary: {
      signer: walletAddress,
      server_can_sign: false,
      server_holds_user_key: false,
      transaction_returned_to_wallet: true,
    },
  };
}

export function confirmationPolicy({signature, cluster = 'mainnet-beta', commitment = 'confirmed'} = {}) {
  if (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{40,100}$/.test(signature)) {
    throw Object.assign(new Error('A valid Solana transaction signature is required'), {code: 'INVALID_SIGNATURE', status: 400});
  }
  if (!['devnet', 'testnet', 'mainnet-beta'].includes(cluster)) throw Object.assign(new Error('Unsupported Solana cluster'), {code: 'INVALID_CLUSTER', status: 400});
  if (!['processed', 'confirmed', 'finalized'].includes(commitment)) throw Object.assign(new Error('Unsupported commitment level'), {code: 'INVALID_COMMITMENT', status: 400});
  return {
    signature,
    cluster,
    commitment,
    rpc_method: 'getSignatureStatuses',
    explorer_url: `https://solscan.io/tx/${signature}${cluster === 'devnet' ? '?cluster=devnet' : cluster === 'testnet' ? '?cluster=testnet' : ''}`,
    terminal_states: ['confirmed', 'finalized', 'failed'],
    timeout_ms: 45_000,
    note: 'Confirmation is read-only. A submitted transaction is not settled revenue and never counts as recognised revenue before treasury verification.',
  };
}

export function classifyConfirmation(status) {
  if (!status) return 'pending';
  if (status.err) return 'failed';
  if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') return 'confirmed';
  if (status.confirmationStatus === 'processed') return 'processed';
  return 'pending';
}

/** Hard stop used by any future execution route. There is no bypass in this build. */
export function assertExecutionAllowed() {
  throw Object.assign(new Error('Real trade execution is disabled in this build'), {code: 'EXECUTION_DISABLED', status: 503});
}

export function executionReadinessReport() {
  return {
    execution_enabled: false,
    real_trading_implemented: false,
    verified_at: VERIFIED_AT,
    facts: JUPITER_VERIFIED_FACTS,
    prepared: {
      transaction_validation: 'Structural order validation plus mandatory audited SDK instruction decode before signing',
      wallet_ownership: 'Ed25519 signMessage challenge bound to domain, account, wallet, purpose and expiry',
      signing_boundary: 'Only the user wallet signs; the server never receives private keys or seed phrases',
      confirmation: 'Read-only getSignatureStatuses polling; failed/expired transactions are never counted as revenue',
    },
    blockers: [
      'Real execution routes and UI are intentionally absent.',
      'An audited Solana transaction decoder/simulator must validate instructions, programs and token deltas before signing.',
      'Wallet Standard signMessage/signTransaction integration must be reviewed against supported wallets.',
      'Prediction buys are restricted in the US, South Korea and Australia; jurisdictional policy is required.',
      'Jupiter Perps REST API is work in progress; perps would require on-chain IDL parsing and a separate risk review.',
      'Fee, custody, sanctions, tax and consumer-protection review must complete before any mainnet activation.',
    ],
  };
}
