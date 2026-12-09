import test from 'node:test';
import assert from 'node:assert/strict';
import { publicEconomicFlags, readEconomicFlags } from '../service/economy-flags.js';
import {
  JUPITER_CAPABILITIES, previewJupiterSwap, previewPredictionMarket, readTradingConfig,
} from '../service/trade-readiness.js';
import { summarizeRevenue, sourceKind } from '../service/revenue-ledger.js';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('economic product flags default off, never enable real trading, and describe perps honestly', () => {
  const flags = readEconomicFlags({});
  assert.equal(flags.emergency_paused, false);
  assert.equal(flags.real_trading_implemented, false);
  assert.equal(flags.reward_execution_implemented, false);
  const byId = Object.fromEntries(flags.products.map(product => [product.id, product]));
  assert.equal(byId.jupiter_swap.preview_enabled, false);
  assert.equal(byId.jupiter_swap.execution_enabled, false);
  assert.equal(byId.prediction_trading.execution_enabled, false);
  assert.equal(byId.perpetual_trading.status, 'disabled');
  assert.match(byId.perpetual_trading.note, /work in progress/);
  assert.equal(byId.sol_rewards.execution_enabled, false);
  assert.equal(byId.hosted_inference.execution_enabled, false);
  const publicFlags = publicEconomicFlags(flags);
  assert.deepEqual(Object.keys(publicFlags.products[0]).sort(), ['execution_enabled', 'id', 'label', 'note', 'preview_enabled', 'status']);
});

test('enabling preview flags does not create an execution path; emergency pause wins', () => {
  const flags = readEconomicFlags({ WORLD_JUPITER_SWAP_ENABLED: '1', WORLD_PREDICTION_TRADING_ENABLED: '1' });
  const swap = flags.products.find(product => product.id === 'jupiter_swap');
  assert.equal(swap.preview_enabled, true);
  assert.equal(swap.execution_enabled, false);
  assert.equal(swap.status, 'preview_only');
  const paused = readEconomicFlags({ WORLD_JUPITER_SWAP_ENABLED: '1', WORLD_ECONOMIC_EMERGENCY_PAUSE: '1' });
  const pausedSwap = paused.products.find(product => product.id === 'jupiter_swap');
  assert.equal(pausedSwap.preview_enabled, false);
  assert.equal(pausedSwap.status, 'emergency_paused');
  assert.throws(() => readEconomicFlags({ WORLD_JUPITER_SWAP_ENABLED: 'yes' }), /must be 0 or 1/);
  assert.throws(() => readEconomicFlags({ WORLD_ECONOMIC_EMERGENCY_PAUSE: '2' }), /must be 0 or 1/);
});

test('swap preview sends a quote-only request and discards any transaction', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return jsonResponse({
      inAmount: '100000000', outAmount: '11680143', otherAmountThreshold: '11621742', slippageBps: 50,
      priceImpact: -0.12, feeBps: 2, router: 'metis', platformFee: { amount: '23264', feeBps: 2, feeMint: USDC },
      signatureFeeLamports: 5000, prioritizationFeeLamports: 1000, rentFeeLamports: 0,
      transaction: 'SHOULD-NOT-LEAVE-THIS-MODULE', requestId: 'req-1',
      routePlan: [{ swapInfo: { label: 'Raydium' }, percent: 100, bps: 10000 }],
    });
  };
  const config = { ...readTradingConfig({}), now: () => Date.parse('2026-12-09T00:00:00.000Z') };
  const preview = await previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '100000000', slippageBps: 50 }, { fetchImpl, config });
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://api.jup.ag/swap/v2/order');
  assert.equal(url.searchParams.get('inputMint'), SOL);
  assert.equal(url.searchParams.get('taker'), null);
  assert.equal(calls[0].init.headers['x-api-key'], undefined);
  assert.equal(preview.preview_only, true);
  assert.equal(preview.executable, false);
  assert.equal(preview.quote.out_amount, '11680143');
  assert.equal(preview.quote.minimum_out_amount, '11621742');
  assert.equal(preview.quote.router, 'metis');
  assert.equal(preview.risks.price_impact_pct, -0.12);
  assert.equal(preview.risks.estimated_total_fee_lamports, 6000);
  assert.equal(JSON.stringify(preview).includes('SHOULD-NOT'), false);
  assert.equal(preview.fetched_at, '2026-12-09T00:00:00.000Z');
});

test('swap preview validates mints, amounts and slippage bounds', async () => {
  const fetchImpl = async () => jsonResponse({});
  await assert.rejects(previewJupiterSwap({ inputMint: 'bad', outputMint: USDC, amount: '1' }, { fetchImpl }), error => error.code === 'INVALID_TRADE_INPUT');
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: SOL, amount: '1' }, { fetchImpl }), /must differ/);
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '0' }, { fetchImpl }), error => error.code === 'INVALID_TRADE_INPUT');
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '1', slippageBps: 5000 }, { fetchImpl }), /slippageBps/);
  assert.throws(() => readTradingConfig({ WORLD_JUPITER_MAX_SLIPPAGE_BPS: '9000' }), /between 1 and 1000/);
});

test('provider failure and malformed quotes surface as bounded errors', async () => {
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '1' }, { fetchImpl: async () => jsonResponse({ error: 'rate limited' }, 429) }), error => error.code === 'JUPITER_UNAVAILABLE' && error.status === 429);
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '1' }, { fetchImpl: async () => jsonResponse({ outAmount: '1.5' }) }), error => error.code === 'INVALID_TRADE_INPUT');
  await assert.rejects(previewJupiterSwap({ inputMint: SOL, outputMint: USDC, amount: '1' }, { fetchImpl: async () => new Response('not json', { status: 200 }) }), error => error.code === 'PROVIDER_INVALID_RESPONSE');
});

test('prediction preview reads micro-USD prices and discloses region and beta rules', async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /\/prediction\/v1\/markets\/POLY-601826$/);
    return jsonResponse({
      title: 'Flávio Bolsonaro', status: 'open',
      pricing: { buyYesPriceUsd: 850000, buyNoPriceUsd: 151000, sellYesPriceUsd: 849000 },
    });
  };
  const preview = await previewPredictionMarket('POLY-601826', { fetchImpl, config: readTradingConfig({}) });
  assert.equal(preview.preview_only, true);
  assert.equal(preview.executable, false);
  assert.equal(preview.market.buy_yes_price_micro_usd, '850000');
  assert.equal(preview.market.implied_yes_probability, 0.85);
  assert.deepEqual(preview.execution_rules.restricted_regions, ['US', 'KR', 'AU']);
  assert.equal(preview.execution_rules.minimum_order_usd, 5);
  assert.equal(JUPITER_CAPABILITIES.perpetual.status, 'not_available');
  assert.equal(JUPITER_CAPABILITIES.swap.execution_in_this_build, false);
});

test('revenue summary excludes pending on-chain receipts and never counts paper values', () => {
  const summary = summarizeRevenue([
    { source: 'hosted_inference', status: 'recorded', amount_micro_usd: 100_000_000 },
    { source: 'jupiter_integration_fee', status: 'verified', amount_micro_usd: 50_000_000, on_chain_signature: 'sig' },
    { source: 'jupiter_integration_fee', status: 'pending_verification', amount_micro_usd: 25_000_000, on_chain_signature: 'pending' },
    { source: 'refund', status: 'recorded', amount_micro_usd: 10_000_000 },
    { source: 'operating_cost', status: 'recorded', amount_micro_usd: 5_000_000 },
    { source: 'network_fee', status: 'recorded', amount_micro_usd: 1_000_000 },
  ], { reserveMicroUsd: 20_000_000 });
  assert.equal(summary.gross_revenue_micro_usd, 150_000_000);
  assert.equal(summary.gross_revenue_usd, '150.000000');
  assert.equal(summary.pending_verification_micro_usd, 25_000_000);
  assert.equal(summary.onchain_verified_revenue_micro_usd, 50_000_000);
  assert.equal(summary.offchain_recorded_revenue_micro_usd, 100_000_000);
  assert.equal(summary.refunds_micro_usd, 10_000_000);
  assert.equal(summary.operating_costs_micro_usd, 5_000_000);
  assert.equal(summary.net_revenue_micro_usd, 134_000_000);
  assert.equal(summary.distributable_micro_usd, 114_000_000);
  assert.match(summary.note, /never revenue/);
  assert.throws(() => sourceKind('paper_profit'), error => error.code === 'INVALID_REVENUE_SOURCE');
  assert.equal(sourceKind('refund'), 'refund');
  assert.equal(sourceKind('other_project_revenue'), 'revenue');
});

test('revenue summary reports a negative net honestly and never makes distributable negative', () => {
  const summary = summarizeRevenue([
    { source: 'hosted_inference', status: 'recorded', amount_micro_usd: 5_000_000 },
    { source: 'operating_cost', status: 'recorded', amount_micro_usd: 9_000_000 },
  ]);
  assert.equal(summary.gross_revenue_micro_usd, 5_000_000);
  assert.equal(summary.net_revenue_micro_usd, -4_000_000);
  assert.equal(summary.net_revenue_usd, '-4.000000');
  assert.equal(summary.distributable_micro_usd, 0);
  assert.equal(summary.distributable_usd, '0.000000');
});
