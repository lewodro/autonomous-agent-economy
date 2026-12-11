/**
 * Read-only Jupiter previews. These functions never build an executable order,
 * sign a transaction, call swap `/execute` or submit anything to Solana.
 *
 * API facts verified against https://developers.jup.ag/docs on 2026-12-09:
 * - Swap API V2: GET https://api.jup.ag/swap/v2/order (quote without `taker`).
 * - Prediction API (beta): https://api.jup.ag/prediction/v1, prices in micro USD.
 * - Perps API: documented as work in progress; no REST integration is claimed.
 */

import { validPublicKey } from './solana-transaction.js';

export const JUPITER_SWAP_BASE = 'https://api.jup.ag/swap/v2';
export const JUPITER_PREDICTION_BASE = 'https://api.jup.ag/prediction/v1';
export const PREDICTION_MIN_ORDER_USD = 5;
export const PREDICTION_RESTRICTED_REGIONS = Object.freeze(['US', 'KR', 'AU']);

export function readTradingConfig(env = process.env) {
  const maxSlippageBps = Number(env.WORLD_JUPITER_MAX_SLIPPAGE_BPS || '100');
  if (!Number.isInteger(maxSlippageBps) || maxSlippageBps < 1 || maxSlippageBps > 1_000) {
    throw new Error('WORLD_JUPITER_MAX_SLIPPAGE_BPS must be an integer between 1 and 1000');
  }
  const timeoutMs = Number(env.WORLD_JUPITER_TIMEOUT_MS || '8000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 30_000) throw new Error('WORLD_JUPITER_TIMEOUT_MS must be between 1000 and 30000');
  return {
    swapBaseUrl: JUPITER_SWAP_BASE,
    predictionBaseUrl: JUPITER_PREDICTION_BASE,
    apiKey: typeof env.JUPITER_API_KEY === 'string' && env.JUPITER_API_KEY.trim() ? env.JUPITER_API_KEY.trim() : null,
    maxSlippageBps,
    timeoutMs,
    now: () => Date.now(),
  };
}

function integerString(value, name) {
  const text = String(value ?? '');
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n) throw Object.assign(new Error(`${name} must be a positive integer string`), { code: 'INVALID_TRADE_INPUT', status: 400 });
  return text;
}

function moneyNumber(value, name, { signed = false } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || (!signed && number < 0)) throw Object.assign(new Error(`${name} must be a ${signed ? 'finite' : 'non-negative'} number`), { code: 'INVALID_PROVIDER_RESPONSE', status: 502 });
  return number;
}

async function providerJson(response, maxBytes = 256_000) {
  const declared = Number(response.headers?.get?.('content-length') || 0);
  if (declared > maxBytes) throw Object.assign(new Error('Jupiter response exceeds the configured limit'), { code: 'PROVIDER_RESPONSE_TOO_LARGE', status: 502 });
  const text = await response.text();
  if (Buffer.byteLength(text) > maxBytes) throw Object.assign(new Error('Jupiter response exceeds the configured limit'), { code: 'PROVIDER_RESPONSE_TOO_LARGE', status: 502 });
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('Jupiter returned invalid JSON'), { code: 'PROVIDER_INVALID_RESPONSE', status: 502 }); }
}

function providerFailure(status, body) {
  const detail = typeof body?.error === 'string' ? body.error.slice(0, 240) : `HTTP ${status}`;
  return Object.assign(new Error(`Jupiter preview unavailable: ${detail}`), { code: 'JUPITER_UNAVAILABLE', status: status === 429 ? 429 : 502 });
}

async function call(config, fetchImpl, url) {
  const headers = { accept: 'application/json' };
  if (config.apiKey) headers['x-api-key'] = config.apiKey;
  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs) });
  } catch (error) {
    throw Object.assign(new Error('Jupiter preview request failed'), { code: 'JUPITER_UNAVAILABLE', status: 502, cause: error });
  }
  const body = await providerJson(response);
  if (!response.ok) throw providerFailure(response.status, body);
  return body;
}

/**
 * Quote-only swap preview. If Jupiter ever returns a transaction for a quote
 * without a taker, it is deliberately discarded and never returned.
 */
export async function previewJupiterSwap({ inputMint, outputMint, amount, slippageBps } = {}, { fetchImpl = fetch, config = readTradingConfig() } = {}) {
  if (!validPublicKey(inputMint) || !validPublicKey(outputMint)) throw Object.assign(new Error('Both mints must be valid Solana public keys'), { code: 'INVALID_TRADE_INPUT', status: 400 });
  if (inputMint === outputMint) throw Object.assign(new Error('Input and output mints must differ'), { code: 'INVALID_TRADE_INPUT', status: 400 });
  const inAmount = integerString(amount, 'amount');
  const slippage = slippageBps === undefined ? 50 : Number(slippageBps);
  if (!Number.isInteger(slippage) || slippage < 0 || slippage > config.maxSlippageBps) {
    throw Object.assign(new Error(`slippageBps must be an integer between 0 and ${config.maxSlippageBps}`), { code: 'INVALID_TRADE_INPUT', status: 400 });
  }
  const params = new URLSearchParams({ inputMint, outputMint, amount: inAmount, slippageBps: String(slippage) });
  const url = `${config.swapBaseUrl}/order?${params}`;
  const body = await call(config, fetchImpl, url);
  if (body?.error) throw providerFailure(200, body);
  const outAmount = integerString(body?.outAmount, 'outAmount');
  const minimumOut = body?.otherAmountThreshold === undefined ? null : integerString(body?.otherAmountThreshold, 'otherAmountThreshold');
  const priceImpactPct = moneyNumber(body?.priceImpact, 'priceImpact', { signed: true });
  const feeBps = moneyNumber(body?.feeBps, 'feeBps');
  const fees = {
    signature_fee_lamports: moneyNumber(body?.signatureFeeLamports, 'signatureFeeLamports'),
    prioritization_fee_lamports: moneyNumber(body?.prioritizationFeeLamports, 'prioritizationFeeLamports'),
    rent_fee_lamports: moneyNumber(body?.rentFeeLamports, 'rentFeeLamports'),
  };
  const totalFeeLamports = Object.values(fees).reduce((sum, value) => sum + (value || 0), 0);
  return {
    kind: 'jupiter_swap_quote',
    preview_only: true,
    executable: false,
    execution_disabled_reason: 'Trading execution is not implemented; this build only requests a quote without a taker.',
    provider: { name: 'Jupiter', api: 'Swap API V2', endpoint: '/swap/v2/order', documentation: 'https://developers.jup.ag/docs/swap' },
    fetched_at: new Date(config.now()).toISOString(),
    quote: {
      input_mint: inputMint,
      output_mint: outputMint,
      in_amount: inAmount,
      out_amount: outAmount,
      minimum_out_amount: minimumOut,
      slippage_bps: slippage,
      router: typeof body?.router === 'string' ? body.router : null,
      route: Array.isArray(body?.routePlan) ? body.routePlan.slice(0, 8).map(step => ({
        label: typeof step?.swapInfo?.label === 'string' ? step.swapInfo.label.slice(0, 80) : null,
        percent: moneyNumber(step?.percent, 'route.percent'),
        bps: moneyNumber(step?.bps, 'route.bps'),
      })) : [],
      platform_fee_bps: feeBps,
      platform_fee_amount: body?.platformFee?.amount === undefined ? null : String(body.platformFee.amount),
      fee_mint: typeof body?.feeMint === 'string' ? body.feeMint : null,
      quote_expires_at: typeof body?.expireAt === 'string' ? body.expireAt : null,
    },
    risks: {
      price_impact_pct: priceImpactPct,
      slippage_bps: slippage,
      estimated_total_fee_lamports: totalFeeLamports,
      estimated_fee_breakdown: fees,
      warning: priceImpactPct !== null && priceImpactPct < -2 ? 'Quoted price impact is above 2%; review size and route before any future execution.' : null,
    },
    disclosures: [
      'Quote only. No transaction was built, signed, submitted or executed.',
      'Quotes can change before any future signing; re-quote immediately before authorization.',
      'Platform, priority, rent and network fees reduce the effective outcome.',
      'Jupiter is a third-party service; availability and terms are controlled by Jupiter.',
    ],
  };
}

/** Read-only prediction market preview. Never calls POST /orders or /execute. */
export async function previewPredictionMarket(marketId, { fetchImpl = fetch, config = readTradingConfig() } = {}) {
  const id = String(marketId || '').trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw Object.assign(new Error('A valid market id is required'), { code: 'INVALID_TRADE_INPUT', status: 400 });
  const body = await call(config, fetchImpl, `${config.predictionBaseUrl}/markets/${encodeURIComponent(id)}`);
  const market = body?.data?.market || body?.market || body?.data || body || {};
  const pricing = market.pricing || body?.pricing || null;
  const micro = value => {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value);
    if (!/^\d+$/.test(text)) throw Object.assign(new Error('Prediction price is not an integer micro-USD value'), { code: 'INVALID_PROVIDER_RESPONSE', status: 502 });
    return text;
  };
  const buyYes = micro(pricing?.buyYesPriceUsd), buyNo = micro(pricing?.buyNoPriceUsd);
  return {
    kind: 'jupiter_prediction_market',
    preview_only: true,
    executable: false,
    provider: { name: 'Jupiter', api: 'Prediction API (beta)', endpoint: '/prediction/v1/markets', documentation: 'https://developers.jup.ag/docs/prediction' },
    fetched_at: new Date(config.now()).toISOString(),
    market: {
      market_id: id,
      title: typeof market.title === 'string' ? market.title.slice(0, 300) : null,
      status: typeof market.status === 'string' ? market.status : null,
      buy_yes_price_micro_usd: buyYes,
      buy_no_price_micro_usd: buyNo,
      implied_yes_probability: buyYes === null ? null : Number(buyYes) / 1_000_000,
    },
    execution_rules: {
      minimum_order_usd: PREDICTION_MIN_ORDER_USD,
      restricted_regions: [...PREDICTION_RESTRICTED_REGIONS],
      settled_in: ['JupUSD', 'USDC'],
      note: 'No order is built or submitted. Region eligibility is enforced by Jupiter for buy orders.',
    },
    disclosures: [
      'Beta API. Response shapes may change without notice.',
      'A prediction-market probability is not the underlying asset price.',
      'No transaction was built, signed or submitted.',
    ],
  };
}

export const JUPITER_CAPABILITIES = Object.freeze({
  swap: { status: 'available', api: 'Swap API V2', endpoints: ['GET /swap/v2/order'], execution_in_this_build: false },
  prediction: { status: 'beta', api: 'Prediction API v1', endpoints: ['GET /events', 'GET /markets/{id}', 'GET /orderbook/{id}'], execution_in_this_build: false },
  perpetual: { status: 'not_available', note: 'No real perp trading exists. A separate paper ledger reads Jupiter Perps market stats and pool info for SOL/BTC/ETH reference prices; no order endpoint is called, and funding rate, open interest and executable quotes are not claimed.' },
});
