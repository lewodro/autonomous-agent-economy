#!/usr/bin/env node
/**
 * Controlled local-model comparison for Agent Markets.
 *
 * Fetches one live Jupiter snapshot, then runs a fresh research round for each
 * configured local model against the exact same markets. No model output is
 * overridden and no hosted API is called unless the operator explicitly sets
 * a base URL. Results are recorded verbatim.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { JupiterMarketDataClient } from '../service/market-data.js';
import { MarketResearchService } from '../service/market-research.js';
import { marketModelConfig } from '../service/market-model.js';

const root = path.resolve(new URL('../', import.meta.url).pathname);
const arg = (name, fallback) => {
  const match = process.argv.find(value => value.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3) : fallback;
};
const flags = new Set(process.argv.filter(value => value.startsWith('--') && !value.includes('=')));
const models = (arg('models', 'qwen2.5:1.5b,qwen2.5:3b') || '').split(',').map(value => value.trim()).filter(Boolean);
const marketCount = Math.max(1, Math.min(4, Number(arg('markets', '3')) || 3));
const out = path.resolve(root, arg('out', 'docs/evidence/model-comparison.json'));
const work = path.join(os.tmpdir(), `agent-markets-model-comparison-${Date.now()}`);
const baseUrl = process.env.MARKET_MODEL_BASE_URL || 'http://127.0.0.1:11434/v1';

if (!models.length) throw new Error('No models configured for comparison');
if (flags.has('--help')) {
  console.log(`Usage: node scripts/market-model-comparison.js [--models=a,b] [--markets=N] [--out=PATH]

Uses the same live Jupiter markets for every local model. Only the configured
OpenAI-compatible endpoint is called; no model output is modified.`);
  process.exit(0);
}

await mkdir(work, { recursive: true });
const client = new JupiterMarketDataClient({
  apiKey: process.env.JUPITER_PREDICTION_API_KEY || '',
  minRequestIntervalMs: process.env.JUPITER_PREDICTION_API_KEY ? 250 : 2_100,
});
const snapshot = await client.discoverMarkets({ limit: marketCount, includeOrderbook: true, includeHistory: true });
if (!snapshot.markets.length || snapshot.source.kind !== 'live') throw new Error('No live Jupiter snapshot is available; comparison aborted');
const marketIds = snapshot.markets.map(market => market.marketId);
console.log(JSON.stringify({event: 'pinned_snapshot', source: snapshot.source, markets: snapshot.markets.map(market => ({marketId: market.marketId, question: market.question, impliedYes: market.impliedYes}))}, null, 2));

const pinnedClient = {
  async discoverMarkets() { return snapshot; },
  async getMarket(marketId) {
    const market = snapshot.markets.find(item => item.marketId === marketId);
    if (market) return {market, source: market.source};
    return client.getMarket(marketId);
  },
  async getOrderbook(marketId) { return client.getOrderbook(marketId); },
  async getForecast(marketId) { return client.getForecast(marketId); },
};

const results = [];
for (const model of models) {
  const directory = path.join(work, model.replace(/[^a-zA-Z0-9]/g, '-'));
  await mkdir(directory, { recursive: true });
  const store = new WorldStore({ directory, rowId: 'model-comparison', fileName: 'state.json' });
  const config = marketModelConfig({
    ...process.env,
    MARKET_MODEL_BASE_URL: baseUrl,
    MARKET_MODEL_NAME: model,
    MARKET_MODELS_ENABLED: '1',
    MARKET_MODEL_MAX_TOKENS: String(process.env.MARKET_MODEL_MAX_TOKENS || 800),
    MARKET_MODEL_RETRIES: String(process.env.MARKET_MODEL_RETRIES || 2),
  }, {production: false});
  if (!config.configured) throw new Error(`Model ${model} is not configured: ${config.reason}`);
  const service = new MarketResearchService({store, marketData: pinnedClient, modelConfig: config, production: false, marketLimit: marketCount});
  await service.open();
  const {round} = await service.runRound({marketIds, trigger: `comparison:${model}`, force: true});
  const all = service.publicDecisions({limit: 100});
  const modelDecisions = all.filter(decision => !decision.baseline);
  const baseline = all.filter(decision => decision.baseline);
  const latencies = modelDecisions.map(decision => decision.model?.latencyMs).filter(value => Number.isFinite(value));
  const deviation = modelDecisions.map(decision => Math.abs((decision.forecast?.probabilityYes ?? 0) - (decision.market?.impliedYes ?? 0))).filter(Number.isFinite);
  const mean = values => values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10_000) / 10_000 : null;
  results.push({
    model,
    configured: config.configured,
    provider: config.provider,
    round: {id: round.id, decisions: round.decisions, skipped: round.skipped, errors: round.errors},
    modelDecisions: {
      count: modelDecisions.length,
      abstentions: modelDecisions.filter(decision => decision.execution?.status !== 'filled').length,
      fills: modelDecisions.filter(decision => decision.execution?.status === 'filled').length,
      meanAbsoluteDeviationFromImplied: mean(deviation),
      meanLatencyMs: mean(latencies),
      meanRationaleLength: mean(modelDecisions.map(decision => decision.forecast?.rationale?.length || 0).filter(Boolean)),
      decisions: modelDecisions.map(decision => ({
        agentId: decision.agentId, marketId: decision.marketId,
        probabilityYes: decision.forecast?.probabilityYes ?? null,
        impliedYes: decision.market?.impliedYes ?? null,
        action: decision.forecast?.action ?? null,
        execution: decision.execution?.status ?? null,
        rationale: decision.forecast?.rationale ?? null,
        latencyMs: decision.model?.latencyMs ?? null,
      })),
    },
    baseline: {
      count: baseline.length,
      fills: baseline.filter(decision => decision.execution?.status === 'filled').length,
      meanAbsoluteDeviationFromImplied: mean(baseline.map(decision => Math.abs(decision.forecast?.probabilityYes - decision.market?.impliedYes))),
    },
  });
  console.log(JSON.stringify({event: 'model_result', model, decisions: modelDecisions.length, abstentions: modelDecisions.filter(decision => decision.execution?.status !== 'filled').length, fills: modelDecisions.filter(decision => decision.execution?.status === 'filled').length, errors: round.errors}, null, 2));
}

const artifact = {
  generatedAt: new Date().toISOString(),
  simulated: true,
  disclaimer: 'Local models only. No hosted API key was used. Model output was never overridden; abstentions and failures are recorded verbatim.',
  endpoint: baseUrl,
  liveSource: snapshot.source,
  markets: snapshot.markets.map(market => ({marketId: market.marketId, question: market.question, impliedYes: market.impliedYes, closeTime: market.closeTime, trend: market.trend})),
  marketIds,
  results,
};
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, `${JSON.stringify(artifact, null, 2)}\n`);
await rm(work, { recursive: true, force: true });
console.log(JSON.stringify({event: 'comparison_complete', out, models: results.map(item => ({model: item.model, decisions: item.modelDecisions.count, abstentions: item.modelDecisions.abstentions, deviation: item.modelDecisions.meanAbsoluteDeviationFromImplied, latency: item.modelDecisions.meanLatencyMs}))}, null, 2));
