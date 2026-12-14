import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

async function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'economy-http-')), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup failed: ${errors}`)), 8000);
      child.once('exit', () => { clearTimeout(timer); reject(new Error(errors)); });
      child.stdout.on('data', chunk => {
        const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
        if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
      });
    });
    return { base, async stop() { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } } };
  } catch (error) {
    if (child.exitCode === null) child.kill('SIGTERM');
    throw error;
  }
}

async function getJson(url, init) {
  const response = await fetch(url, init);
  return { status: response.status, body: await response.json() };
}

test('public economy status is honest by default and previews stay disabled', { timeout: 30_000 }, async () => {
  const server = await startServer();
  try {
    const economy = await getJson(`${server.base}/api/economy/public`);
    assert.equal(economy.status, 200);
    assert.equal(economy.body.flags.emergency_paused, false);
    assert.equal(economy.body.flags.real_trading_implemented, false);
    assert.equal(economy.body.flags.reward_execution_implemented, false);
    assert.equal(economy.body.grind.enabled, false);
    assert.ok(Array.isArray(economy.body.grind.boards.overall));
    assert.equal('account_key' in (economy.body.grind.boards.overall[0] || {}), false);
    const grind = await getJson(`${server.base}/api/economy/grind`);
    assert.equal(grind.status, 200);
    assert.equal(grind.body.enabled, false);
    assert.match(grind.body.note, /Never a token, SOL payout or investment/);
    assert.equal(JSON.stringify(grind.body).includes('clerk:'), false);
    const campaign = await getJson(`${server.base}/api/economy/campaign`);
    assert.equal(campaign.status, 200);
    assert.equal(campaign.body.enabled, false);
    assert.equal(campaign.body.summary.active, false);
    assert.match(campaign.body.credits_note, /Never transferable/);
    assert.equal(JSON.stringify(campaign.body).includes('clerk:'), false);
    const status = await getJson(`${server.base}/api/status`);
    assert.equal(status.status, 200);
    assert.ok(['operational', 'degraded'].includes(status.body.status));
    assert.ok(status.body.components.some(component => component.id === 'agent_markets'));
    assert.ok(status.body.components.some(component => component.id === 'payouts' && component.state === 'disabled'));
    assert.ok(status.body.components.some(component => component.id === 'external_agents' && component.state === 'enabled'));
    assert.equal(status.body.external_agents.enabled, false, 'world presence is opt-in');
    assert.equal(status.body.external_agents.messaging_enabled, false);
    assert.equal(status.body.external_agents.registration_enabled, true);
    assert.equal(status.body.external_agents.limits.max_active_agents_per_owner, 1);
    assert.equal(status.body.external_agents.inference, 'self-funded by the external runtime');
    assert.match(status.body.note, /simulated/);
    assert.equal(Number.isInteger(status.body.uptime_seconds), true);
    assert.ok(Number.isFinite(Date.parse(status.body.started_at)));
    const statusPage = await fetch(`${server.base}/status`);
    assert.equal(statusPage.status, 200);
    assert.match(await statusPage.text(), /LAST SEAT STATUS/);
    const statsPage = await fetch(`${server.base}/stats`);
    assert.equal(statsPage.status, 200);
    assert.match(await statsPage.text(), /LAST SEAT STATISTICS/);
    const products = Object.fromEntries(economy.body.flags.products.map(product => [product.id, product]));
    assert.equal(products.jupiter_swap.status, 'disabled');
    assert.equal(products.prediction_trading.status, 'disabled');
    assert.equal(products.perpetual_trading.status, 'disabled');
    assert.match(products.perpetual_trading.note, /paper ledger/);
    assert.equal(products.sol_rewards.execution_enabled, false);
    assert.equal(products.hosted_inference.execution_enabled, false);
    assert.equal(economy.body.jupiter.perpetual.status, 'not_available');
    assert.equal(economy.body.jupiter.swap.execution_in_this_build, false);
    assert.equal(economy.body.revenue.available, false);
    assert.equal(economy.body.payout_execution_enabled, false);
    assert.ok(economy.body.labels.live && economy.body.labels.recorded && economy.body.labels.preview && economy.body.labels.disabled);
    assert.ok(economy.body.treasury && typeof economy.body.treasury.status === 'string');

    const swap = await getJson(`${server.base}/api/economy/preview/swap`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputMint: 'bad', outputMint: 'bad', amount: '1' }),
    });
    assert.equal(swap.status, 503);
    assert.equal(swap.body.code, 'PRODUCT_DISABLED');

    const prediction = await getJson(`${server.base}/api/economy/preview/prediction?market=anything`);
    assert.equal(prediction.status, 503);
    assert.equal(prediction.body.code, 'PRODUCT_DISABLED');
  } finally {
    await server.stop();
  }
});

test('operator revenue and reward interfaces require an authenticated allowlisted operator', { timeout: 30_000 }, async () => {
  const server = await startServer();
  try {
    const revenue = await getJson(`${server.base}/api/operator/revenue`);
    assert.equal(revenue.status, 401);

    const forged = await getJson(`${server.base}/api/operator/revenue`, {
      headers: { Authorization: `Bearer ${'x'.repeat(40)}` },
    });
    assert.equal(forged.status, 401);

    const page = await fetch(`${server.base}/operator/payouts`);
    assert.equal(page.status, 403);
  } finally {
    await server.stop();
  }
});

test('operator economy console and settings require an authenticated allowlisted operator', { timeout: 30_000 }, async () => {
  const server = await startServer();
  try {
    const page = await fetch(`${server.base}/operator/economy`);
    assert.equal(page.status, 403);

    for (const path of ['/api/operator/economy', '/api/operator/economy/settings', '/api/operator/economy/readiness', '/api/operator/economy/grind', '/api/operator/economy/campaign']) {
      const response = await getJson(`${server.base}${path}`);
      assert.equal(response.status, 401);
    }
    const settings = await getJson(`${server.base}/api/operator/economy/settings`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({revenue: {reserve_micro_usd: 1}}),
    });
    assert.equal(settings.status, 401);
  } finally {
    await server.stop();
  }
});

test('emergency pause overrides enabled preview flags', { timeout: 30_000 }, async () => {
  const server = await startServer({
    WORLD_JUPITER_SWAP_ENABLED: '1',
    WORLD_PREDICTION_TRADING_ENABLED: '1',
    WORLD_ECONOMIC_EMERGENCY_PAUSE: '1',
  });
  try {
    const economy = await getJson(`${server.base}/api/economy/public`);
    assert.equal(economy.status, 200);
    assert.equal(economy.body.flags.emergency_paused, true);
    assert.ok(economy.body.flags.products.every(product => product.status === 'emergency_paused'));
    assert.ok(economy.body.flags.products.every(product => product.execution_enabled === false));

    const swap = await getJson(`${server.base}/api/economy/preview/swap`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputMint: 'bad', outputMint: 'bad', amount: '1' }),
    });
    assert.equal(swap.status, 503);
    assert.equal(swap.body.code, 'PRODUCT_DISABLED');
  } finally {
    await server.stop();
  }
});

test('enabled preview flags validate input without any execution path', { timeout: 30_000 }, async () => {
  const server = await startServer({ WORLD_JUPITER_SWAP_ENABLED: '1', WORLD_PREDICTION_TRADING_ENABLED: '1' });
  try {
    const swap = await getJson(`${server.base}/api/economy/preview/swap`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputMint: 'not-a-mint', outputMint: 'also-not-a-mint', amount: '1' }),
    });
    assert.equal(swap.status, 400);
    assert.equal(swap.body.code, 'INVALID_TRADE_INPUT');

    const prediction = await getJson(`${server.base}/api/economy/preview/prediction?market=${encodeURIComponent('bad market!')}`);
    assert.equal(prediction.status, 400);
    assert.equal(prediction.body.code, 'INVALID_TRADE_INPUT');

    const economy = await getJson(`${server.base}/api/economy/public`);
    const swapProduct = economy.body.flags.products.find(product => product.id === 'jupiter_swap');
    assert.equal(swapProduct.status, 'preview_only');
    assert.equal(swapProduct.execution_enabled, false);
  } finally {
    await server.stop();
  }
});
