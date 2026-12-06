#!/usr/bin/env node
/**
 * Reproducible Agent Markets demo.
 *
 * Reads live, public Jupiter prediction-market data, asks the configured
 * OpenAI-compatible model endpoint for three independent probability
 * forecasts, and records strictly simulated paper trades. It never signs or
 * submits an order and never touches wallets, gameplay credits or treasury
 * funds.
 *
 * Local model example (Ollama):
 *   ollama serve
 *   MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
 *   MARKET_MODEL_NAME=qwen2.5:3b MARKET_MODELS_ENABLED=1 \
 *   node scripts/market-research-demo.js --rounds=1
 *
 * Hosted model example:
 *   OPENAI_API_KEY=... MARKET_MODEL_NAME=gpt-4o-mini \
 *   MARKET_MODELS_ENABLED=1 node scripts/market-research-demo.js
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorldStore } from '../service/world-store.js';
import { JupiterMarketDataClient } from '../service/market-data.js';
import { MarketResearchService } from '../service/market-research.js';
import { marketModelConfig } from '../service/market-model.js';

const root = fileURLToPath(new URL('../', import.meta.url));

function arg(name, fallback = null) {
  const prefix = `--${name}=`;
  const match = process.argv.find(value => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const flags = new Set(process.argv.filter(value => value.startsWith('--') && !value.includes('=')));
const rounds = Math.max(1, Math.min(5, Number(arg('rounds', '1')) || 1));
const markets = Math.max(1, Math.min(6, Number(arg('markets', '3')) || 3));
const requireModels = flags.has('--require-models');
const reset = flags.has('--reset');
const directory = path.resolve(root, arg('dir', 'artifacts/market-research-demo'));
const artifact = path.resolve(root, arg('out', 'artifacts/market-research-demo.json'));

if (flags.has('--help')) {
  console.log(`Usage: node scripts/market-research-demo.js [options]

  --rounds=N          Research rounds to run (1-5, default 1)
  --markets=N         Live markets per round (1-6, default 3)
  --dir=PATH          Durable demo state directory (default artifacts/market-research-demo)
  --out=PATH          JSON artifact path (default artifacts/market-research-demo.json)
  --require-models    Exit non-zero when no model endpoint is configured
  --reset             Delete the demo state before starting
  --help              Show this help

Environment:
  MARKET_MODEL_BASE_URL   OpenAI-compatible base URL (default https://api.openai.com/v1)
  MARKET_MODEL_API_KEY_ENV  Name of the credential variable (default OPENAI_API_KEY)
  MARKET_MODEL_NAME       Model identifier
  MARKET_MODELS_ENABLED   Set to 1 to opt in on non-loopback endpoints
  JUPITER_PREDICTION_API_KEY  Optional Jupiter key; keyless works at 0.5 RPS

The demo is paper-only. It cannot place real orders or move funds. Forecast
hashes in the artifact can be committed with scripts/market-commitment-demo.js.`);
  process.exit(0);
}

const config = marketModelConfig(process.env, { production: false });
const warnings = [];
if (!config.configured) {
  warnings.push(`Model agents are unavailable: ${config.reason}`);
  if (requireModels) {
    console.error(JSON.stringify({ error: 'MODEL_NOT_CONFIGURED', reason: config.reason }, null, 2));
    process.exit(2);
  }
}

if (reset) await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });

const store = new WorldStore({
  directory,
  rowId: 'market-research-demo',
  fileName: 'market-research-demo.json',
});
const marketData = new JupiterMarketDataClient({
  apiKey: process.env.JUPITER_PREDICTION_API_KEY || '',
  minRequestIntervalMs: process.env.JUPITER_PREDICTION_API_KEY ? 250 : 2_100,
});
const service = new MarketResearchService({
  store,
  marketData,
  production: false,
  startingCash: Number(process.env.MARKET_RESEARCH_STARTING_CASH || 1000),
  marketLimit: markets,
});

console.log(JSON.stringify({
  event: 'market_research_demo_start',
  simulated: true,
  directory,
  artifact,
  rounds,
  markets,
  model: { configured: config.configured, provider: config.provider, model: config.configured ? config.model : null, reason: config.reason },
  warnings,
}, null, 2));

await service.open();

for (let round = 1; round <= rounds; round += 1) {
  // Force a refresh between rounds so each decision uses an observed snapshot,
  // never a cached price from before a previous round's decisions.
  const refreshed = await service.refresh({ force: true });
  console.log(JSON.stringify({
    event: 'market_snapshot',
    round,
    source: refreshed.source.kind,
    fetchedAt: refreshed.source.fetchedAt,
    markets: refreshed.markets.map(market => ({
      marketId: market.marketId,
      question: market.question,
      impliedYes: market.impliedYes,
      closeTime: market.closeTime,
      volumeUsd: market.volumeUsd,
      liquidityUsd: market.liquidity?.totalUsd ?? null,
      sourceKind: market.source?.kind,
    })),
  }, null, 2));

  const { round: result } = await service.runRound({ trigger: `demo-round-${round}`, force: true });
  console.log(JSON.stringify({ event: 'research_round', ...result }, null, 2));
}

const snapshot = service.snapshot();
const artifactPayload = {
  generatedAt: snapshot.generatedAt,
  simulated: true,
  disclaimer: 'All positions, fees and payouts are simulated research accounting. No orders, wallets, gameplay credits, user funds or treasury assets are involved.',
  model: {
    configured: snapshot.capabilities.modelsConfigured,
    provider: snapshot.capabilities.modelProvider,
    name: snapshot.capabilities.modelName,
    reason: snapshot.capabilities.modelReason,
  },
  source: snapshot.source,
  markets: snapshot.markets,
  leaderboard: snapshot.leaderboard,
  decisions: service.publicDecisions({ limit: 500 }),
  rounds: snapshot.rounds,
  resolutions: snapshot.resolutions,
  watchlist: snapshot.watchlist,
  scheduler: snapshot.scheduler,
  commitments: snapshot.commitments,
  capabilities: snapshot.capabilities,
  feedback: snapshot.feedback,
};
await mkdir(path.dirname(artifact), { recursive: true });
await writeFile(artifact, `${JSON.stringify(artifactPayload, null, 2)}\n`, { mode: 0o644 });

console.log(JSON.stringify({
  event: 'market_research_demo_complete',
  artifact,
  simulated: true,
  sourceKind: snapshot.source.kind,
  decisions: snapshot.recentDecisions.length,
  leaderboard: snapshot.leaderboard,
  modelConfigured: snapshot.capabilities.modelsConfigured,
  warnings,
}, null, 2));

if (snapshot.source.kind === 'unavailable') {
  console.error('No live market snapshot was available; the demo did not fabricate one.');
  process.exit(1);
}
