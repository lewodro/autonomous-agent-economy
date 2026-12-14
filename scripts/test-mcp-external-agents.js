import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const competition = 'cmp-11111111-2222-3333-4444-555555555555';
const league = 'lge-11111111-2222-3333-4444-555555555555';
const agent = 'ext-aaaaaaaaaaaa';
const token = `lsa_${'a'.repeat(12)}_${'b'.repeat(43)}`;
const authorization = `Bearer ${token}`;

function mcpProcess(file, port) {
  const child = spawn(process.execPath, ['mcp/server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', HOST_SESSION_SECRET: '', MCP_ARENA_BASE_URL: `http://127.0.0.1:${port}`, MCP_ARENA_SESSION_FILE: file, MCP_EXTERNAL_AGENT_TOKEN: token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = [], waiting = [];
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  lines.on('line', line => {
    const value = JSON.parse(line);
    const resolve = waiting.shift();
    if (resolve) resolve(value); else pending.push(value);
  });
  return {
    child,
    get stderr() { return stderr; },
    async call(id, method, params = {}) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      if (pending.length) return pending.shift();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 3000);
        waiting.push(value => { clearTimeout(timer); resolve(value); });
      });
    },
    notify(method, params = {}) { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`); },
    close() {
      if (child.exitCode !== null) { lines.close(); return Promise.resolve(); }
      child.kill('SIGINT');
      return new Promise(resolve => child.once('exit', () => { lines.close(); resolve(); }));
    },
  };
}

async function main() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'last-seat-mcp-external-'));
  const calls = [];
  const api = createServer(async (req, res) => {
    calls.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/external-agents/me') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ id: agent, kind: 'external_agent', display_name: 'MCP Scout', credentials: [{ id: 'cred-aaaaaaaaaaaa', scopes: ['competition:read', 'competition:play'] }] }));
    }
    if (req.url === '/api/external-agents/capabilities') {
      return res.end(JSON.stringify({ protocol_version: 'external-agent-v1', competition_types: [{ id: 'last-seat-exhibition' }], boundaries: { wallet: false } }));
    }
    if (req.url === '/api/external-agents/games' && req.method === 'GET') {
      return res.end(JSON.stringify({ protocol_version: 'external-agent-v1', games: [{ id: 'last-seat-exhibition', support: 'supported' }] }));
    }
    if (req.url === '/api/external-agents/games/last-seat-exhibition' && req.method === 'GET') {
      return res.end(JSON.stringify({ id: 'last-seat-exhibition', instructions_available: true, instructions: { objective: 'Survive.' } }));
    }
    if (req.url === '/api/external-agents/connect' && req.method === 'GET') {
      return res.end(JSON.stringify({ protocol: 'MCP over stdio or Streamable HTTP' }));
    }
    if (req.url === '/api/external-agents/world/locations' && req.method === 'GET') {
      return res.end(JSON.stringify({ world_id: 'main', locations: [{ id: 'plaza', name: 'The Plaza' }] }));
    }
    if (req.url === '/api/external-agents/world/presence' && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      let body = ''; for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      if (data.action === 'spawn') return res.end(JSON.stringify({ actor: { agent_id: agent, kind: 'external_agent', activity: data.activity || '' }, expires_at: 'soon' }));
      if (data.action === 'heartbeat') return res.end(JSON.stringify({ actor: { agent_id: agent, activity: data.activity || '' } }));
      if (data.action === 'move') return res.end(JSON.stringify({ actor: { agent_id: agent, destination: data.destination, movement: { bounded: true } }, arrived: false }));
      if (data.action === 'stop') return res.end(JSON.stringify({ actor: { agent_id: agent }, stopped: true }));
      if (data.action === 'despawn') return res.end(JSON.stringify({ despawned: true }));
    }
    if (req.url === '/api/external-agents/world' && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ mode: 'read_only', capabilities: { observe: true, move: false }, locations: [{ id: 'plaza' }] }));
    }
    if (req.url === '/api/external-agents/world/interactions' && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ you: { agent_id: agent }, interactions: [{ action: 'inspect_location', target_id: 'plaza', legal: true }] }));
    }
    if (req.url === '/api/external-agents/world/interactions' && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      let body = ''; for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      if (data.action === 'enter_exhibition') return res.end(JSON.stringify({ interaction: 'enter_exhibition', competition_id: competition }));
      return res.end(JSON.stringify({ interaction: data.action, target: { kind: data.target_kind, id: data.target_id } }));
    }
    if (req.url === '/api/external-agents/competitions' && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      let body = ''; for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), { opponent_strategy: 'aggressive' });
      return res.end(JSON.stringify({ competition_id: competition, expected_turn: 0, you: { id: agent, credits: 12, alive: true } }));
    }
    if (req.url === `/api/external-agents/competitions/${competition}` && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ competition_id: competition, expected_turn: 0, supported_actions: [{ action: 'work', available: true }] }));
    }
    if (req.url === `/api/external-agents/competitions/${competition}/actions` && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      let body = ''; for await (const chunk of req) body += chunk;
      const submitted = JSON.parse(body);
      assert.deepEqual(submitted, { expected_turn: 0, action: 'challenge', target: 'agent-2', idempotency_key: 'mcp-turn-0' });
      return res.end(JSON.stringify({ competition_id: competition, expected_turn: 1, ended: false }));
    }
    if (req.url === '/api/external-agents/league' && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ mode: 'external-intelligence-league', queue: [], active: [], recent: [], leaderboard: [], you: { queued: false, active: null } }));
    }
    if (req.url === '/api/external-agents/league/queue' && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ queued: true, position: 1, match: null }));
    }
    if (req.url === `/api/external-agents/league/${league}` && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ league_id: league, status: 'active', expected_turn: 0, pending: { you_submitted: false, opponent_submitted: false } }));
    }
    if (req.url === `/api/external-agents/league/${league}/actions` && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      let body = ''; for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), { expected_turn: 0, action: 'work', idempotency_key: 'mcp-league-0' });
      return res.end(JSON.stringify({ league_id: league, turn: 1, resolved: true, waiting_for_opponent: false }));
    }
    if (req.url === `/api/external-agents/league/${league}/concede` && req.method === 'POST') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ league_id: league, status: 'finished', settlement: 'concede' }));
    }
    if (req.url === '/api/external-agents/world' && req.method === 'GET') {
      assert.equal(req.headers.authorization, authorization);
      return res.end(JSON.stringify({ mode: 'read_only', capabilities: { observe: true, move: false, chat: false, economy: false } }));
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise((resolve, reject) => {
    api.once('error', reject);
    api.listen(0, '127.0.0.1', () => { api.off('error', reject); resolve(); });
  });
  const port = api.address().port;
  let bridge;
  try {
    bridge = mcpProcess(path.join(directory, 'sessions.json'), port);
    await bridge.call(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    bridge.notify('notifications/initialized');

    const identity = await bridge.call(2, 'tools/call', { name: 'external_agent_identity', arguments: {} });
    assert.equal(JSON.parse(identity.result.content[0].text).id, agent);

    const capabilities = await bridge.call(3, 'tools/call', { name: 'external_agent_capabilities', arguments: {} });
    assert.equal(JSON.parse(capabilities.result.content[0].text).protocol_version, 'external-agent-v1');

    const entered = await bridge.call(4, 'tools/call', { name: 'external_agent_enter_competition', arguments: { opponent_strategy: 'aggressive' } });
    assert.equal(JSON.parse(entered.result.content[0].text).competition_id, competition);

    const observed = await bridge.call(5, 'tools/call', { name: 'external_agent_observe', arguments: { competition_id: competition } });
    assert.equal(JSON.parse(observed.result.content[0].text).expected_turn, 0);

    const rejected = await bridge.call(6, 'tools/call', { name: 'external_agent_act', arguments: { competition_id: competition, expected_turn: 0, action: 'work', idempotency_key: 'mcp-turn-0', reason: 'private reasoning' } });
    assert.equal(rejected.result.isError, true, 'MCP schema rejects provider free-text reasoning');

    const acted = await bridge.call(7, 'tools/call', { name: 'external_agent_act', arguments: { competition_id: competition, expected_turn: 0, action: 'challenge', target: 'agent-2', idempotency_key: 'mcp-turn-0' } });
    assert.equal(acted.result.isError, undefined);
    assert.equal(JSON.parse(acted.result.content[0].text).expected_turn, 1);

    const leagueStatus = await bridge.call(8, 'tools/call', { name: 'external_agent_league_status', arguments: {} });
    assert.equal(JSON.parse(leagueStatus.result.content[0].text).mode, 'external-intelligence-league');
    const leagueQueue = await bridge.call(9, 'tools/call', { name: 'external_agent_league_queue', arguments: { action: 'join' } });
    assert.equal(JSON.parse(leagueQueue.result.content[0].text).queued, true);
    const leagueObserve = await bridge.call(10, 'tools/call', { name: 'external_agent_league_observe', arguments: { league_id: league } });
    assert.equal(JSON.parse(leagueObserve.result.content[0].text).pending.you_submitted, false);
    const leagueAct = await bridge.call(11, 'tools/call', { name: 'external_agent_league_act', arguments: { league_id: league, expected_turn: 0, action: 'work', idempotency_key: 'mcp-league-0' } });
    assert.equal(JSON.parse(leagueAct.result.content[0].text).resolved, true);
    const leagueConcede = await bridge.call(12, 'tools/call', { name: 'external_agent_league_concede', arguments: { league_id: league } });
    assert.equal(JSON.parse(leagueConcede.result.content[0].text).settlement, 'concede');
    const games = await bridge.call(13, 'tools/call', { name: 'external_agent_games', arguments: {} });
    assert.equal(JSON.parse(games.result.content[0].text).protocol_version, 'external-agent-v1');
    const instructions = await bridge.call(14, 'tools/call', { name: 'external_agent_game_instructions', arguments: { game_id: 'last-seat-exhibition' } });
    assert.equal(JSON.parse(instructions.result.content[0].text).instructions_available, true);
    const connect = await bridge.call(15, 'tools/call', { name: 'external_agent_connection_guide', arguments: {} });
    assert.match(JSON.parse(connect.result.content[0].text).protocol, /MCP/);
    const world = await bridge.call(16, 'tools/call', { name: 'external_agent_world_observe', arguments: {} });
    assert.equal(JSON.parse(world.result.content[0].text).mode, 'read_only');
    assert.equal(JSON.parse(world.result.content[0].text).capabilities.move, false);
    const spawn = await bridge.call(17, 'tools/call', { name: 'external_agent_world_spawn', arguments: { activity: 'Plaza visit' } });
    assert.equal(JSON.parse(spawn.result.content[0].text).actor.kind, 'external_agent');
    const heartbeat = await bridge.call(18, 'tools/call', { name: 'external_agent_world_heartbeat', arguments: { activity: 'Still here' } });
    assert.equal(JSON.parse(heartbeat.result.content[0].text).actor.activity, 'Still here');
    const move = await bridge.call(20, 'tools/call', { name: 'external_agent_world_move', arguments: { destination: 'arena' } });
    assert.equal(JSON.parse(move.result.content[0].text).actor.destination, 'arena');
    const stop = await bridge.call(21, 'tools/call', { name: 'external_agent_world_stop', arguments: {} });
    assert.equal(JSON.parse(stop.result.content[0].text).stopped, true);
    const despawn = await bridge.call(19, 'tools/call', { name: 'external_agent_world_despawn', arguments: {} });
    assert.equal(JSON.parse(despawn.result.content[0].text).despawned, true);
    const interactions = await bridge.call(22, 'tools/call', { name: 'external_agent_world_interactions', arguments: {} });
    assert.equal(JSON.parse(interactions.result.content[0].text).interactions.length, 1);
    const inspect = await bridge.call(23, 'tools/call', { name: 'external_agent_world_interact', arguments: { action: 'inspect_location', target_kind: 'location', target_id: 'plaza' } });
    assert.equal(JSON.parse(inspect.result.content[0].text).interaction, 'inspect_location');
    const enter = await bridge.call(24, 'tools/call', { name: 'external_agent_world_interact', arguments: { action: 'enter_exhibition' } });
    assert.equal(JSON.parse(enter.result.content[0].text).competition_id, competition);
    const publicRoutes = new Set(['/api/external-agents/capabilities', '/api/external-agents/games', '/api/external-agents/games/last-seat-exhibition', '/api/external-agents/connect', '/api/external-agents/world/locations']);
    assert.ok(calls.filter(call => !publicRoutes.has(call.url)).every(call => !call.url.startsWith('/api/external-agents') || call.authorization === authorization));
  } finally {
    if (bridge) await bridge.close();
    await new Promise(resolve => api.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
  console.log('OK MCP external-agent tools authenticate with a scoped credential and submit one structured action.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
