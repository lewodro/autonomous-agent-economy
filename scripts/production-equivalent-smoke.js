/**
 * Production-equivalent startup check.
 *
 * Boots the real server in NODE_ENV=production against an isolated PostgreSQL
 * database with the paper market, perpetual, research scheduler, hosted
 * inference, developer campaign, World Events and external-agent exhibition
 * configured. It makes no paid model call:
 * the model key is a placeholder and the first scheduled round is 30 minutes
 * away. It verifies the public diagnostics, then shuts the server down and
 * asserts a clean exit.
 *
 * Usage: DATABASE_URL=postgres://... node scripts/production-equivalent-smoke.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { EconomyOperatorSettings } from '../service/economy-operator-settings.js';
import { accountCookie } from '../service/world-identity.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the production-equivalent check');
const root = fileURLToPath(new URL('../', import.meta.url));
const Pool = pg.Pool || pg.default?.Pool;

const inferenceBase = {
  enabled: true, promoBudgetCredits: 500, promoPerAccountCap: 50, dailyRequestLimit: 20,
  creditsPerThousandTokens: 1, inputMicroUsdPerThousand: 300, outputMicroUsdPerThousand: 1_200,
  maxInputTokens: 2_000, maxOutputTokens: 500, model: 'deepseek-flash',
};

async function isolatedDatabase() {
  const name = `aae_prodlike_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`create database "${name}"`);
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async close() {
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]);
      await admin.query(`drop database if exists "${name}"`);
      await admin.end();
    },
  };
}

async function getJson(url) {
  const response = await fetch(url, {signal: AbortSignal.timeout(20_000)});
  return {status: response.status, body: await response.json()};
}

const database = await isolatedDatabase();
const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-prodlike-'));
const seeded = await new WorldStore({directory, databaseUrl: database.url}).open();
const seedSettings = new EconomyOperatorSettings({store: seeded, base: {inference: inferenceBase, token: {}}});
await seedSettings.open();
await seedSettings.update({
  inference: { promo_budget_credits: 500, promo_per_account_cap: 50 },
  campaign: {
    enabled: true, mode: 'approval', budget_credits: 500, per_account_cap_credits: 50,
    daily: {min_active_seconds: 300, min_objectives: 1, reward_credits: 5},
    weekly: {min_active_seconds: 1_800, min_objectives: 4, reward_credits: 20},
    achievement: {min_unlocked: 3, reward_credits: 10},
    event: {min_points: 10, reward_credits: 15},
  },
}, {actor: 'clerk:production-equivalent-check'});
await seeded.close();

const child = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: 'production', PORT: '0', MATCHES_DIR: directory, DATABASE_URL: database.url,
    PUBLIC_ORIGIN: 'https://lastseat.ing', HOST_SESSION_SECRET: 'production-equivalent-check-session-secret',
    MARKET_RESEARCH_OPERATOR_TOKEN: 'production-equivalent-operator-token',
    ENABLE_PUBLIC_MODEL_INFERENCE: 'false', PREDICTIONS_ENABLED: 'false', WORLD_SOL_PAYOUTS_ENABLED: '0',
    MARKET_MODELS_ENABLED: '1', MARKET_MODEL_BASE_URL: 'https://api.deepseek.com', MARKET_MODEL_NAME: 'deepseek-flash',
    MARKET_MODEL_API_KEY_ENV: 'DEEPSEEK_API_KEY', DEEPSEEK_API_KEY: 'not-a-real-key',
    MARKET_MODEL_INPUT_COST_PER_MTOK: '0.30', MARKET_MODEL_OUTPUT_COST_PER_MTOK: '1.20',
    MARKET_INFERENCE_DAILY_USD: '2', MARKET_INFERENCE_TOTAL_USD: '20',
    MARKET_RESEARCH_MARKET_LIMIT: '4', MARKET_MONITOR_LIMIT: '6', MARKET_QUOTE_REFRESH_MS: '12000',
    MARKET_DISCOVERY_MS: '600000', MARKET_RESEARCH_AUTO_MS: '1800000', MARKET_RESEARCH_AUTO_ROUNDS: '1',
    MARKET_PERP_PAPER_ENABLED: '1', EXTERNAL_AGENTS_ALLOW_LOCAL_OWNER: '1',
    WORLD_INFERENCE_CREDITS_ENABLED: '1', WORLD_INFERENCE_BASE_URL: 'https://models.example/v1',
    WORLD_INFERENCE_API_KEY_ENV: 'DEEPSEEK_API_KEY', WORLD_INFERENCE_MODEL: 'deepseek-flash',
    WORLD_INFERENCE_CREDITS_PER_1K_TOKENS: '1', WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS: '300',
    WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS: '1200', WORLD_INFERENCE_DAILY_REQUESTS_PER_ACCOUNT: '20',
    WORLD_INFERENCE_PROMO_BUDGET_CREDITS: '500', WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP: '50',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stdout = '', stderr = '';
child.stdout.on('data', chunk => { stdout += chunk; });
child.stderr.on('data', chunk => { stderr += chunk; });

try {
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`production-equivalent server did not start:\n${stdout}\n${stderr}`)), 60_000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`server exited during startup (${code}):\n${stdout}\n${stderr}`)); });
    child.stdout.on('data', () => {
      const match = stdout.match(/"port":(\d+)/);
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
    });
  });
  assert.doesNotMatch(stderr, /Session recovery failed/);
  const health = await getJson(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.production_storage.mode, 'postgres');
  assert.equal(health.body.world_farm.storage, 'postgres');
  assert.equal(health.body.social.status, 'ok');
  assert.equal(health.body.world_events.status, 'ok');

  const status = await getJson(`${base}/api/status`);
  assert.equal(status.status, 200);
  assert.equal(status.body.startup_phase, 'ready');
  assert.equal(status.body.commit, null, 'no commit is invented outside Render');
  assert.equal(status.body.database.mode, 'postgres');
  assert.equal(status.body.database.row_id, 'main');
  assert.ok(Number.isInteger(status.body.uptime_seconds));
  const component = id => status.body.components.find(item => item.id === id);
  assert.equal(component('world').state, 'operational');
  assert.equal(component('social').state, 'operational');
  assert.equal(component('world_events').state, 'operational');
  assert.equal(component('agent_markets').state, 'operational');
  assert.equal(component('perp_paper').state, 'enabled');
  assert.equal(component('inference').state, 'enabled');
  assert.equal(component('campaign').state, 'enabled');
  assert.equal(component('payouts').state, 'disabled');
  assert.equal(status.body.market_research.scheduler.autoRefreshMs, 1_800_000);
  assert.equal(status.body.market_research.scheduler.discoveryMs, 600_000);
  assert.equal(status.body.market_research.scheduler.quoteRefreshMs, 12_000);
  assert.equal(status.body.market_research.scheduler.autoRounds, true);
  assert.equal(status.body.market_research.spend.dailyLimitUsd, 2);
  assert.equal(status.body.market_research.spend.totalLimitUsd, 20);
  assert.equal(status.body.spending.campaign.enabled, true);

  const campaign = await getJson(`${base}/api/economy/campaign`);
  assert.equal(campaign.status, 200);
  assert.equal(campaign.body.enabled, true);
  assert.equal(campaign.body.summary.remaining_credits, 500);
  const economy = await getJson(`${base}/api/economy/public`);
  assert.equal(economy.status, 200);
  assert.equal(economy.body.payout_execution_enabled, false);
  // Read-only Jupiter discovery (no model call) through the operator route.
  const refresh = await fetch(`${base}/api/market-research/refresh`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'x-market-research-token': 'production-equivalent-operator-token'}, body: '{}',
  });
  const refreshBody = await refresh.json().catch(() => ({}));
  let markets = await getJson(`${base}/api/market-research/snapshot`);
  assert.equal(markets.status, 200);
  for (let attempt = 0; attempt < 20 && refresh.ok && !(markets.body.markets || []).length; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 1_000));
    markets = await getJson(`${base}/api/market-research/snapshot`);
  }
  let perps = await getJson(`${base}/api/market-research/perps`);
  assert.equal(perps.status, 200);
  assert.equal(perps.body.paperOnly, true);
  // The paper ledger's first Jupiter observation is asynchronous; the venue is
  // external, so a still-empty list is reported rather than treated as a
  // startup failure.
  for (let attempt = 0; attempt < 20 && !(perps.body.markets || []).length; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 1_000));
    perps = await getJson(`${base}/api/market-research/perps`);
  }
  const page = await fetch(`${base}/status`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /LAST SEAT STATUS/);

  // External agent exhibition: owner bootstrap, scoped credentials, a real
  // Rust-backed competition turn, scope enforcement and revocation.
  const ownerResponse = await fetch(`${base}/api/external-agents/owners`, {method: 'POST'});
  assert.equal(ownerResponse.status, 201);
  const owner = await ownerResponse.json();
  assert.match(owner.owner_token, /^lsown_/);
  const ownerAuth = {Authorization: `Bearer ${owner.owner_token}`};
  const agentResponse = await fetch(`${base}/api/external-agents`, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...ownerAuth},
    body: JSON.stringify({display_name: 'Smoke Agent', runtime: {runtime: 'smoke', model: 'smoke-1'}}),
  });
  assert.equal(agentResponse.status, 201);
  const agent = await agentResponse.json();
  assert.match(agent.token, /^lsa_/);
  const agentAuth = {Authorization: `Bearer ${agent.token}`};
  const competitionResponse = await fetch(`${base}/api/external-agents/competitions`, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...agentAuth},
    body: JSON.stringify({opponent_strategy: 'conservative'}),
  });
  assert.equal(competitionResponse.status, 201);
  const competition = await competitionResponse.json();
  assert.equal(competition.status, 'active');
  const viewResponse = await fetch(`${base}/api/external-agents/competitions/${competition.competition_id}`, {headers: agentAuth});
  assert.equal(viewResponse.status, 200);
  const view = await viewResponse.json();
  assert.ok(Number.isSafeInteger(view.expected_turn));
  const actionResponse = await fetch(`${base}/api/external-agents/competitions/${competition.competition_id}/actions`, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...agentAuth},
    body: JSON.stringify({action: 'work', expected_turn: view.expected_turn, idempotency_key: 'smoke-action-1'}),
  });
  assert.equal(actionResponse.status, 200);
  const acted = await actionResponse.json();
  assert.equal(acted.applied_turn, view.expected_turn);

  const owned = await (await fetch(`${base}/api/external-agents/owned`, {headers: ownerAuth})).json();
  assert.equal(owned.agents.length, 1);
  const readCredential = await (await fetch(`${base}/api/external-agents/${owned.agents[0].id}/credentials`, {
    method: 'POST', headers: {'Content-Type': 'application/json', ...ownerAuth}, body: JSON.stringify({scopes: ['competition:read']}),
  })).json();
  const readAuth = {Authorization: `Bearer ${readCredential.token}`};
  assert.equal((await fetch(`${base}/api/external-agents/competitions`, {headers: readAuth})).status, 200);
  assert.equal((await fetch(`${base}/api/external-agents/competitions`, {method: 'POST', headers: {'Content-Type': 'application/json', ...readAuth}, body: '{}'})).status, 403);
  const playCredential = owned.agents[0].credentials.find(credential => credential.scopes.includes('competition:play'));
  const revoke = await fetch(`${base}/api/external-agents/${owned.agents[0].id}/credentials/${playCredential.id}`, {method: 'DELETE', headers: ownerAuth});
  assert.equal(revoke.status, 200);
  assert.equal((await fetch(`${base}/api/external-agents/competitions`, {headers: agentAuth})).status, 401, 'a revoked credential is rejected');

  // Database connection interruption and recovery: every server backend is
  // terminated, then a signed-in write and the Arena must recover.
  const admin = new Pool({connectionString: database.url, max: 1});
  const killed = await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()');
  await admin.end();
  assert.ok(killed.rowCount > 0, 'the interruption really terminated server connections');
  const secret = 'production-equivalent-check-session-secret';
  const cookie = accountCookie('clerk:prodlike-check', {NODE_ENV: 'production', HOST_SESSION_SECRET: secret}, Date.now()).split(';')[0];
  let chatStatus = 0;
  for (let attempt = 0; attempt < 20 && chatStatus !== 200; attempt += 1) {
    const response = await fetch(`${base}/api/world/chat`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie},
      body: JSON.stringify({channel: 'global', text: 'recovery check'}),
    });
    chatStatus = response.status;
    if (chatStatus !== 200) await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.equal(chatStatus, 200, 'a signed-in chat write succeeds after every database connection is terminated');
  let arenaState = 'degraded';
  for (let attempt = 0; attempt < 60 && arenaState !== 'operational'; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 1_000));
    const current = await getJson(`${base}/api/status`);
    arenaState = current.body.components.find(item => item.id === 'arena')?.state || 'degraded';
  }
  assert.equal(arenaState, 'operational', 'Arena rooms recover after the connection interruption');
  const recovered = await getJson(`${base}/api/status`);
  assert.equal(recovered.body.database.pool.waiting, 0, 'the shared pool drains its waiters');

  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, `clean shutdown expected:\n${stdout}\n${stderr}`);
  assert.match(stdout, /server_shutdown_complete/);
  console.log(JSON.stringify({ok: true, commit: null, marketsRefresh: refresh.ok ? 'ok' : (refreshBody.code || refresh.status), markets: markets.body.markets?.length ?? 0, perpMarkets: perps.body.markets?.length ?? 0}));
} finally {
  if (child.exitCode === null) child.kill('SIGKILL');
  await rm(directory, {recursive: true, force: true});
  await database.close();
}
