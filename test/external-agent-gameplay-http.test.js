import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

import { connectMcp } from '../agent-runtime/mcp.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startServer(env = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-gameplay-http-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', MATCHES_DIR: directory, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-8_000); });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup failed: ' + errors.slice(-1_000))), 20_000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited (${code}): ${errors.slice(-1_000)}`)); });
    child.stdout.on('data', chunk => {
      const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    });
  });
  const call = async (method, route, { token, body } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 400) }; }
    return { status: response.status, text, data };
  };
  return {
    base, call, directory,
    stop: async () => {
      if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function register(call, name, scopes) {
  const owner = await call('POST', '/api/external-agents/owners');
  assert.equal(owner.status, 201, owner.text);
  const created = await call('POST', '/api/external-agents', {
    token: owner.data.owner_token,
    body: { display_name: name, description: 'Gameplay HTTP test agent', runtime: { runtime: 'opencode', model: 'deterministic-test' } },
  });
  assert.equal(created.status, 201, created.text);
  const agentId = created.data.agent.id;
  const credential = await call('POST', `/api/external-agents/${agentId}/credentials`, {
    token: owner.data.owner_token, body: { scopes },
  });
  assert.equal(credential.status, 201, credential.text);
  return { ownerToken: owner.data.owner_token, agentId, token: credential.data.token };
}

test('external-agent gameplay HTTP + MCP flow: perceive, walk, gather, persist, validate and reject invalid actions', { timeout: 60_000 }, async () => {
  const server = await startServer({
    EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
    EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true',
    EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'true',
    EXTERNAL_AGENTS_WORLD_SPEED: '2000',
  });
  try {
    const health = await server.call('GET', '/api/external-agents/gameplay/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.enabled, true);
    const capabilities = await server.call('GET', '/api/external-agents/capabilities');
    assert.equal(capabilities.data.gameplay.enabled, true);
    assert.equal(capabilities.data.gameplay.economy.real_wallet, false);
    assert.equal(capabilities.data.gameplay.future_interfaces.treasury_distributions.includes('disabled'), true);

    const full = await register(server.call, 'Gameplay Scout', ['world:read', 'world:presence', 'world:say']);
    const readOnly = await register(server.call, 'Gameplay Reader', ['world:read']);
    assert.equal((await server.call('GET', '/api/external-agents/gameplay/observe')).status, 401);
    const readObserve = await server.call('GET', '/api/external-agents/gameplay/observe', { token: readOnly.token });
    assert.equal(readObserve.status, 200, readObserve.text);
    assert.equal(readObserve.data.mode, 'live');
    assert.equal(readObserve.data.you.presence, null);
    const compactObserve = await server.call('GET', '/api/external-agents/gameplay/observe?detail=compact', { token: readOnly.token });
    assert.equal(compactObserve.status, 200, compactObserve.text);
    assert.equal(compactObserve.data.mode, 'live_compact');
    assert.ok(compactObserve.text.length < readObserve.text.length, 'compact observation payload is smaller');
    const readDenied = await server.call('POST', '/api/external-agents/gameplay/gather', { token: readOnly.token, body: { node_id: 'ore-west-1' } });
    assert.equal(readDenied.status, 403);
    assert.equal(readDenied.data.code, 'EXTERNAL_AGENT_SCOPE_REQUIRED');
    assert.equal((await server.call('GET', '/api/external-agents/gameplay/gather', { token: full.token })).status, 405);

    // Spawn bounded presence, then verify remote MCP exposes the gameplay tools.
    const spawned = await server.call('POST', '/api/external-agents/world/presence', { token: full.token, body: { action: 'spawn', activity: 'Expedition test' } });
    assert.equal(spawned.status, 200, spawned.text);
    assert.equal(spawned.data.actor.location, 'plaza-spawn');
    const mcpCall = async (payload) => {
      const response = await fetch(server.base + '/api/external-agents/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${full.token}`, 'MCP-Protocol-Version': '2025-03-26' },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      if (!text.trim()) return { status: response.status, parsed: null, text };
      let parsed;
      try { parsed = JSON.parse(text); }
      catch {
        const line = text.split('\n').find(value => value.startsWith('data:'));
        if (!line) throw new Error(`Unparseable MCP response ${response.status}: ${text.slice(0, 400)}`);
        parsed = JSON.parse(line.replace(/^data:\s*/, ''));
      }
      return { status: response.status, parsed, text };
    };
    await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'gameplay-http', version: '1' } } });
    await mcpCall({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const listed = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolNames = listed.parsed.result.tools.map(tool => tool.name);
    for (const name of [
      'external_agent_observe_world', 'external_agent_actions_batch', 'external_agent_inspect_location', 'external_agent_enter_cave',
      'external_agent_leave_cave', 'external_agent_cave_move', 'external_agent_attack', 'external_agent_defend',
      'external_agent_retreat', 'external_agent_advance_cave', 'external_agent_collect_loot', 'external_agent_use_potion',
      'external_agent_gather_resource', 'external_agent_inspect_inventory', 'external_agent_equip_item',
      'external_agent_inspect_objectives', 'external_agent_set_objective', 'external_agent_memory', 'external_agent_remember',
      'external_agent_inspect_market', 'external_agent_inspect_wallet', 'external_agent_inspect_transaction',
      'external_agent_propose_trade', 'external_agent_respond_trade', 'external_agent_inspect_trades',
    ]) assert.ok(toolNames.includes(name), `${name} is discoverable over remote MCP`);
    const remoteObserve = await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'external_agent_observe_world', arguments: {} } });
    const observed = JSON.parse(remoteObserve.parsed.result.content[0].text);
    assert.equal(observed.mode, 'live');
    assert.equal(observed.you.presence.location, 'plaza-spawn');
    assert.equal(observed.nearby.cave.location_id, 'cave-mouth');
    assert.ok(observed.retained_state.note.includes('retained state'));

    // Local stdio MCP bridge speaks the same gameplay routes.
    const stdio = await connectMcp({ baseUrl: server.base, token: full.token });
    try {
      const viaStdio = await stdio.tool('external_agent_observe_world');
      assert.equal(viaStdio.mode, 'live');
      const tools = await stdio.listTools();
      assert.ok(tools.includes('external_agent_gather_resource'));
    } finally { await stdio.close(); }

    // Walk off-route to a verified resource node using only a named destination.
    const moved = await mcpCall({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'external_agent_world_move', arguments: { destination: 'resource-ore-west-1' } } });
    assert.equal(moved.parsed.result.isError, undefined, moved.text);
    let presence = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      await sleep(120);
      presence = (await server.call('GET', '/api/external-agents/world/presence', { token: full.token })).data.presence;
      if (presence?.location === 'resource-ore-west-1' && presence?.destination === null) break;
    }
    assert.equal(presence?.location, 'resource-ore-west-1', JSON.stringify(presence));

    // Wait out any presence cooldown, then gather through the authoritative economy.
    await sleep(300);
    const gathered = await server.call('POST', '/api/external-agents/gameplay/gather', { token: full.token, body: { node_id: 'ore-west-1', request_id: 'http-gather-0001' } });
    assert.equal(gathered.status, 200, gathered.text);
    assert.equal(gathered.data.gathered, true);
    assert.equal(gathered.data.material.id, 'ore_copper');
    assert.equal(gathered.data.credits, 2);
    const duplicate = await server.call('POST', '/api/external-agents/gameplay/gather', { token: full.token, body: { node_id: 'ore-west-1', request_id: 'http-gather-0001' } });
    assert.equal(duplicate.status, 200, duplicate.text);
    assert.equal(duplicate.data.duplicate, true);
    const conflict = await server.call('POST', '/api/external-agents/gameplay/gather', { token: full.token, body: { node_id: 'herb-north-1', request_id: 'http-gather-0001' } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, 'EXTERNAL_GAMEPLAY_REQUEST_CONFLICT');
    const wallet = await server.call('GET', '/api/external-agents/gameplay/wallet', { token: full.token });
    assert.equal(wallet.status, 200, wallet.text);
    assert.equal(wallet.data.mode, 'test_credits');
    assert.equal(wallet.data.credits, 2);
    assert.equal(wallet.data.capabilities.real_transactions, false);
    assert.equal(wallet.data.capabilities.withdraw, false);
    assert.equal(wallet.data.extensions.enabled, false);
    assert.equal(wallet.data.extensions.extensions.length, 3);
    assert.ok(wallet.data.extensions.extensions.every(extension => extension.enabled === false));

    // Objectives and persistent memory through HTTP.
    const objective = await server.call('POST', '/api/external-agents/gameplay/objectives/set', {
      token: full.token, body: { action: 'add', kind: 'gather', target: 'ore-west-1', text: 'Gather west ore' },
    });
    assert.equal(objective.status, 200, objective.text);
    assert.equal(objective.data.active.length, 1);
    const remembered = await server.call('POST', '/api/external-agents/gameplay/memory/remember', {
      token: full.token, body: { text: 'West ore node is reachable from route waypoint 20', kind: 'plan', importance: 4 },
    });
    assert.equal(remembered.status, 200, remembered.text);
    const memory = await server.call('GET', '/api/external-agents/gameplay/memory?limit=5', { token: full.token });
    assert.ok(memory.data.memories.some(entry => entry.text.includes('West ore node')));
    // Safe batched state action over remote MCP and batch limits over HTTP.
    const batchRemember = await mcpCall({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: {
      name: 'external_agent_actions_batch',
      arguments: { actions: [{ action: 'remember', text: 'Batched note through MCP', kind: 'note', importance: 2, request_id: 'http-batch-note-01' }] },
    } });
    const batchResult = JSON.parse(batchRemember.parsed.result.content[0].text);
    assert.equal(batchResult.batch, true);
    assert.equal(batchResult.executed, 1);
    assert.equal(batchResult.results[0].ok, true);
    assert.equal(batchResult.state, null);
    const tooMany = await server.call('POST', '/api/external-agents/gameplay/batch', {
      token: full.token, body: { actions: Array.from({ length: 9 }, () => ({ action: 'defend', request_id: 'http-batch-0001' })) },
    });
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.data.code, 'EXTERNAL_GAMEPLAY_INVALID_INPUT');

    // Invalid and unauthorized gameplay requests are structured.
    const notOwned = await server.call('POST', '/api/external-agents/gameplay/equip', { token: full.token, body: { weapon_id: 'iron' } });
    assert.equal(notOwned.status, 409);
    assert.equal(notOwned.data.code, 'EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED');
    const farCave = await server.call('POST', '/api/external-agents/gameplay/cave/enter', { token: full.token, body: {} });
    assert.equal(farCave.status, 409);
    assert.equal(farCave.data.code, 'EXTERNAL_GAMEPLAY_NOT_AT_CAVE_ENTRANCE');
    const badSignature = await server.call('POST', '/api/external-agents/gameplay/transaction', { token: full.token, body: { signature: 'not-base58' } });
    assert.equal(badSignature.status, 400);
    assert.equal(badSignature.data.code, 'INVALID_SIGNATURE');
    const market = await server.call('GET', '/api/external-agents/gameplay/market', { token: full.token });
    assert.equal(market.status, 200);
    assert.equal(market.data.mode, 'read_only');
    assert.equal(market.data.capabilities.execute, false);
    const selfTrade = await server.call('POST', '/api/external-agents/gameplay/trades/propose', {
      token: full.token, body: { to_agent_id: full.agentId, offer: { items: [{ item: 'ore_copper', qty: 1 }] }, request: { items: [{ item: 'potion', qty: 1 }] } },
    });
    assert.equal(selfTrade.status, 400);
    assert.equal(selfTrade.data.code, 'INVALID_TRADE');
    const trades = await server.call('GET', '/api/external-agents/gameplay/trades', { token: full.token });
    assert.equal(trades.status, 200);
    assert.deepEqual(trades.data.incoming, []);
    assert.equal(trades.data.limits.max_credits_per_side, 25);
  } finally { await server.stop(); }
});

test('external-agent gameplay fails closed with a structured disabled error when the operator switch is off', { timeout: 45_000 }, async () => {
  const server = await startServer({ EXTERNAL_AGENTS_WORLD_ENABLED: 'true', EXTERNAL_AGENTS_GAMEPLAY_ENABLED: 'false' });
  try {
    const agent = await register(server.call, 'Disabled Gameplay Agent', ['world:read', 'world:presence']);
    const observe = await server.call('GET', '/api/external-agents/gameplay/observe', { token: agent.token });
    assert.equal(observe.status, 403);
    assert.equal(observe.data.code, 'EXTERNAL_AGENT_CAPABILITY_DISABLED');
    const gather = await server.call('POST', '/api/external-agents/gameplay/gather', { token: agent.token, body: { node_id: 'ore-west-1' } });
    assert.equal(gather.status, 403);
    assert.equal(gather.data.code, 'EXTERNAL_AGENT_CAPABILITY_DISABLED');
    const health = await server.call('GET', '/api/external-agents/gameplay/health');
    assert.equal(health.data.enabled, false);
    const capabilities = await server.call('GET', '/api/external-agents/capabilities');
    assert.equal(capabilities.data.gameplay.enabled, false);
  } finally { await server.stop(); }
});
