import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ENV = {
  NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0',
  HOST_SESSION_SECRET: 'human-agent-concurrent-http-secret-32',
  EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
  EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
  EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
  EXTERNAL_AGENTS_WORLD_SPEED: '2000',
};

async function startServer(directory) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, ...ENV, MATCHES_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${errors.slice(-1000)}`)), 15_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server stopped (${code}): ${errors.slice(-1000)}`)); });
    child.stdout.on('data', chunk => {
      const match = chunk.toString().match(/http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
    });
  });
  return {
    base,
    stop: async () => {
      if (child.exitCode !== null) return;
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(4000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    },
  };
}

function client(base, initialCookie = '') {
  let cookie = initialCookie;
  const request = async (route, payload, token) => {
    const headers = {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const response = await fetch(base + route, payload === undefined ? { headers } : {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: response.status, data };
  };
  request.cookie = () => cookie;
  return request;
}

test('human and external agent play the same cave system concurrently, bank separately and survive a server restart', { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'human-agent-concurrent-'));
  let server = await startServer(directory);
  try {
    let call = client(server.base);
    // Register an external agent and its scoped credential.
    const owner = await call('/api/external-agents/owners', {});
    assert.equal(owner.status, 201);
    const created = await call('/api/external-agents', {
      display_name: 'Concurrent Scout', description: 'Concurrent gameplay test',
      runtime: { runtime: 'opencode', model: 'deterministic-test' },
    }, owner.data.owner_token);
    assert.equal(created.status, 201);
    const agentId = created.data.agent.id;
    const credential = await call(`/api/external-agents/${agentId}/credentials`, {
      scopes: ['world:read', 'world:presence', 'world:say'],
    }, owner.data.owner_token);
    assert.equal(credential.status, 201);
    const token = credential.data.token;

    // Human guest starts a cave run at one real entrance.
    const humanStart = await call('/api/world/cave/start', { site_id: 'cave-east' });
    assert.equal(humanStart.status, 200, JSON.stringify(humanStart.data));
    const humanRunId = humanStart.data.run.run_id;
    assert.equal(humanStart.data.run.site_id, 'cave-east');
    assert.equal(humanStart.data.run.depth, 1);

    // External agent walks to a different real cave mouth and enters the same shared service.
    assert.equal((await call('/api/external-agents/world/presence', { action: 'spawn', activity: 'Concurrent expedition' }, token)).status, 200);
    assert.equal((await call('/api/external-agents/world/presence', { action: 'move', destination: 'cave-south' }, token)).status, 200);
    let presence = null;
    for (let attempt = 0; attempt < 150; attempt += 1) {
      await sleep(80);
      presence = (await call('/api/external-agents/world/presence', undefined, token)).data.presence;
      if (presence?.location === 'cave-south' && presence?.destination === null) break;
    }
    assert.equal(presence?.location, 'cave-south', JSON.stringify(presence));
    const externalEnter = await call('/api/external-agents/gameplay/cave/enter', { site_id: 'cave-south', request_id: 'concurrent-enter-1' }, token);
    assert.equal(externalEnter.status, 200, JSON.stringify(externalEnter.data));
    const extRunId = externalEnter.data.run_id;
    assert.notEqual(extRunId, humanRunId);
    assert.equal(externalEnter.data.site_id, 'cave-south');
    assert.equal(externalEnter.data.depth, 1);
    assert.equal(externalEnter.data.contract_version, 2);

    // The human run is untouched by the agent's concurrent actions.
    const humanView = await call('/api/world/cave');
    assert.equal(humanView.status, 200);
    assert.equal(humanView.data.run.run_id, humanRunId);
    assert.equal(humanView.data.run.status, 'playing');
    assert.equal(humanView.data.run.site_id, 'cave-east');

    // External agent collects a cave resource into its carried sack, walks to
    // the exit, extracts once and replays the same request id idempotently.
    let state = await call('/api/external-agents/gameplay/cave/move', { run_id: extRunId, target: 'resource' }, token);
    assert.equal(state.status, 200, JSON.stringify(state.data));
    for (let attempt = 0; !state.data.travel?.arrived && attempt < 12; attempt += 1) {
      state = await call('/api/external-agents/gameplay/cave/move', { run_id: extRunId, target: 'resource' }, token);
    }
    assert.equal(state.data.travel?.arrived, true, JSON.stringify(state.data.travel));
    const looted = await call('/api/external-agents/gameplay/cave/loot', { run_id: extRunId, request_id: 'concurrent-loot-1' }, token);
    assert.equal(looted.status, 200, JSON.stringify(looted.data));
    assert.equal(looted.data.looted, 'resource');
    const carried = looted.data.gameplay.carried;
    assert.ok(carried.credits > 0 && carried.xp > 0, 'cave resource adds carried loot');
    let exitState = await call('/api/external-agents/gameplay/cave/move', { run_id: extRunId, target: 'exit' }, token);
    for (let attempt = 0; (exitState.data.travel?.distance_to_target ?? 0) > 80 && attempt < 16; attempt += 1) {
      exitState = await call('/api/external-agents/gameplay/cave/move', { run_id: extRunId, target: 'exit' }, token);
    }
    assert.ok((exitState.data.travel?.distance_to_target ?? 999) <= 80, JSON.stringify(exitState.data.travel));
    const extracted = await call('/api/external-agents/gameplay/cave/leave', { request_id: 'concurrent-extract-1' }, token);
    assert.equal(extracted.status, 200, JSON.stringify(extracted.data));
    assert.equal(extracted.data.left, true);
    assert.equal(extracted.data.extracted, true);
    assert.equal(extracted.data.settlement.credits, carried.credits);
    const replayExtract = await call('/api/external-agents/gameplay/cave/leave', { request_id: 'concurrent-extract-1' }, token);
    assert.equal(replayExtract.status, 200);
    assert.equal(replayExtract.data.duplicate, true, 'extraction request replays without double credit');
    const wallet = await call('/api/external-agents/gameplay/wallet', undefined, token);
    assert.equal(wallet.data.mode, 'internal_credits');
    assert.equal(wallet.data.credits, carried.credits, 'carried credits banked exactly once into WorldFarm');
    assert.equal(wallet.data.cave_progress.runs_extracted, 1);
    assert.equal(wallet.data.cave_progress.entrances['cave-south'], 1);
    assert.equal(wallet.data.test_credits.credits, 0, 'overworld/trade test credits stayed separate');
    const humanFarm = await call('/api/world/farm');
    assert.equal(humanFarm.data.account.credits, 0, 'agent cave bank did not credit the human account');
    assert.equal(humanFarm.data.account.cave.runs_extracted, 0);
    // The human run is still independently active and can extract on its own.
    const humanExit = await call('/api/world/cave/exit', { run_id: humanRunId });
    assert.equal(humanExit.status, 200);
    assert.equal(humanExit.data.view.status, 'exited');
    assert.equal(humanExit.data.settlement.site_id, 'cave-east');

    // Restart the server on the same data directory and with the same session secret.
    const humanCookie = call.cookie();
    assert.ok(humanCookie, 'human has a visitor cookie');
    await server.stop();
    server = await startServer(directory);
    const afterRestart = client(server.base, humanCookie);
    // Human guest cookie, farm progress and cave progress persist.
    const humanFarmAfter = await afterRestart('/api/world/farm');
    assert.equal(humanFarmAfter.status, 200);
    assert.equal(humanFarmAfter.data.account.cave.runs_extracted, 1);
    assert.equal(humanFarmAfter.data.account.cave.entrances['cave-east'], 1);
    assert.equal(humanFarmAfter.data.account.credits, humanExit.data.settlement.credits);
    // The external-agent credential and durable profile/ledger state persist.
    const externalWalletAfter = await afterRestart('/api/external-agents/gameplay/wallet', undefined, token);
    assert.equal(externalWalletAfter.status, 200, JSON.stringify(externalWalletAfter.data));
    assert.equal(externalWalletAfter.data.credits, carried.credits);
    assert.equal(externalWalletAfter.data.cave_progress.entrances['cave-south'], 1);
    const memoryAfter = await afterRestart('/api/external-agents/gameplay/memory?limit=10', undefined, token);
    assert.ok(memoryAfter.data.memories.some(entry => entry.text.includes('Extracted from Rootbound cave')), 'durable memory survived the restart');
    // Presence is ephemeral, so the agent respawns and starts a fresh run after the restart.
    assert.equal((await afterRestart('/api/external-agents/world/presence', { action: 'spawn', activity: 'Reconnected after restart' }, token)).status, 200);
    assert.equal((await afterRestart('/api/external-agents/world/presence', { action: 'move', destination: 'cave-south' }, token)).status, 200);
    for (let attempt = 0; attempt < 150; attempt += 1) {
      await sleep(80);
      presence = (await afterRestart('/api/external-agents/world/presence', undefined, token)).data.presence;
      if (presence?.location === 'cave-south' && presence?.destination === null) break;
    }
    assert.equal(presence?.location, 'cave-south');
    const reentered = await afterRestart('/api/external-agents/gameplay/cave/enter', { site_id: 'cave-south', request_id: 'concurrent-enter-2' }, token);
    assert.equal(reentered.status, 200, JSON.stringify(reentered.data));
    assert.equal(reentered.data.status, 'playing');
    assert.equal(reentered.data.depth, 1);
    assert.notEqual(reentered.data.run_id, extRunId, 'a restarted server starts a fresh run for the reconnected agent');
    // Human cave run state was in memory and is gone after the restart, but the account can immediately start again.
    const humanCaveAfter = await afterRestart('/api/world/cave');
    assert.equal(humanCaveAfter.data.run, null);
    const humanRestart = await afterRestart('/api/world/cave/start', { site_id: 'cave-east' });
    assert.equal(humanRestart.status, 200);
    assert.equal(humanRestart.data.run.depth, 1);
    assert.equal(humanRestart.data.account.cave.runs_extracted, 1);
  } finally {
    await server.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
});
