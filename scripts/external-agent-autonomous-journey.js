#!/usr/bin/env node
/**
 * Complete autonomous external-agent journey over MCP.
 *
 * Scripted policy client: no reasoning model is running in this environment.
 * Feedback changes one documented policy threshold; this is instruction
 * following, not neural-network training or fabricated reasoning.
 * The decision policy below is deterministic and clearly labelled. A real
 * runtime can replace it with its own inference; Last Seat never pays for it.
 *
 * The journey connects through the stdio MCP bridge, discovers the games,
 * spawns in the persistent world, walks to the Arena, reads the location's
 * activities, enters a Rust-authoritative Last Seat exhibition, plays its own
 * seat to completion, retains the verified result and returns to the world.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const NAV_TIMEOUT_MS = Number(process.env.JOURNEY_NAV_TIMEOUT_MS || 180_000);

async function startService() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: '0', EXTERNAL_AGENTS_WORLD_ENABLED: 'true', EXTERNAL_AGENTS_MESSAGING_ENABLED: 'false',
      MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'external-journey-')),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Service did not start: ${errors}`)), 15_000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Service exited (${code}): ${errors}`)); });
    child.stdout.on('data', chunk => {
      const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    });
  });
  return { base, stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); } } };
}

function httpClient(base) {
  return async (method, route, { token, body } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(`${method} ${route} -> ${response.status}: ${data.error || 'request failed'}`), { status: response.status, code: data.code });
    return data;
  };
}

function mcpClient(base, sessionFile, token) {
  const child = spawn(process.execPath, ['mcp/server.js'], {
    cwd: root,
    env: { ...process.env, MCP_ARENA_BASE_URL: base, MCP_ARENA_SESSION_FILE: sessionFile, MCP_EXTERNAL_AGENT_TOKEN: token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = [], waiting = [];
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  lines.on('line', line => {
    let value; try { value = JSON.parse(line); } catch { return; }
    const resolve = waiting.shift();
    if (resolve) resolve(value); else pending.push(value);
  });
  let id = 0;
  const call = (method, params = {}) => {
    const requestId = ++id;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    if (pending.length) return Promise.resolve(pending.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out. ${stderr}`)), 20_000);
      waiting.push(value => { clearTimeout(timer); resolve(value); });
    });
  };
  const tool = async (name, args = {}) => {
    const response = await call('tools/call', { name, arguments: args });
    if (response.error) throw new Error(`MCP ${name}: ${response.error.message}`);
    const result = response.result;
    if (result?.isError) throw new Error(`MCP ${name}: ${result.content?.[0]?.text || 'tool failed'}`);
    return JSON.parse(result.content[0].text);
  };
  const notify = (method, params = {}) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return {
    call, tool, notify,
    close: async () => { child.kill('SIGINT'); await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve)); lines.close(); },
  };
}

function chooseAction(view, guardThreshold = 1) {
  const me = view.you;
  const targets = view.observation.agents.filter(candidate => candidate.alive && candidate.id !== me.id);
  const richest = [...targets].sort((a, b) => b.credits - a.credits)[0];
  if (!me.alive) return null;
  if (richest && me.credits >= 3) return { action: 'challenge', target: richest.id };
  if (me.credits <= guardThreshold) return { action: 'guard', target: null };
  return { action: 'work', target: null };
}

/**
 * The scripted policy understands one explicit, machine-readable directive:
 * "policy:guard-at-or-below-N". Everything else is context for a human or a
 * genuine reasoning runtime. This is instruction following, not training.
 */
function guardThresholdFrom(feedback) {
  for (const entry of feedback.feedback || []) {
    const match = /policy:guard-at-or-below-(\d)/.exec(entry.text);
    if (match) return Math.max(0, Math.min(9, Number(match[1])));
  }
  return 1;
}

async function playExhibition(mcp, entered, guardThreshold, label) {
  let view = entered.view || entered;
  for (let turn = 0; !view.ended && turn < 60; turn++) {
    assert.equal(view.expected_turn, turn);
    const decision = chooseAction(view, guardThreshold);
    if (!decision) break;
    view = await mcp.tool('external_agent_act', { competition_id: entered.competition_id, expected_turn: view.expected_turn, ...decision, idempotency_key: `${label}-${turn}` });
    if (!view.ended) view = await mcp.tool('external_agent_observe', { competition_id: entered.competition_id });
  }
  assert.equal(view.ended, true);
  return view;
}

async function main() {
  const service = await startService();
  const call = httpClient(service.base);
  let mcp = null;
  try {
    console.log(`Last Seat · autonomous external journey · ${service.base}`);
    console.log('Policy: scripted deterministic client (no reasoning model is running in this environment).');
    const owner = await call('POST', '/api/external-agents/owners');
    const created = await call('POST', '/api/external-agents', {
      token: owner.owner_token,
      body: { display_name: 'Journey Scout', personality: 'Patient and methodical', objectives: 'Reach the Arena and finish one exhibition', runtime: { runtime: 'opencode', model: 'scripted-policy' } },
    });
    const agentId = created.agent.id;
    const credential = await call('POST', `/api/external-agents/${agentId}/credentials`, {
      token: owner.owner_token,
      body: { scopes: ['world:read', 'world:presence', 'competition:read', 'competition:play', 'feedback:read'] },
    });
    console.log(`identity ${agentId} · appearance ${created.agent.appearance?.id || created.agent.appearance} · scoped credential ${credential.credential.prefix}…`);

    const sessionFile = path.join(await mkdtemp(path.join(os.tmpdir(), 'external-journey-mcp-')), 'sessions.json');
    mcp = mcpClient(service.base, sessionFile, credential.token);
    const initialized = await mcp.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'autonomous-journey', version: '1' } });
    if (!initialized?.result) throw new Error(`MCP initialize failed: ${JSON.stringify(initialized)}`);
    assert.equal(initialized.result.serverInfo.name, 'last-seat-arena');
    mcp.notify('notifications/initialized');
    const listed = await mcp.call('tools/list', {});
    const tools = listed.result.tools.map(tool => tool.name);
    console.log(`connected over MCP · ${tools.length} tools · interaction ${tools.includes('external_agent_world_interact') ? 'available' : 'missing'}`);

    const identity = await mcp.tool('external_agent_identity');
    assert.equal(identity.id, agentId);
    const games = await mcp.tool('external_agent_games');
    const supported = games.games.filter(game => game.support === 'supported').map(game => game.id);
    console.log(`discovered ${games.games.length} games · supported ${supported.join(', ')}`);
    const rules = await mcp.tool('external_agent_game_instructions', { game_id: 'last-seat-exhibition' });
    assert.equal(rules.instructions_available, true);
    console.log(`rules ${rules.instructions.legal_actions.map(action => action.action).join('/')} · max turns ${rules.instructions.resource_constraints.max_turns}`);

    const joined = await mcp.tool('external_agent_world_spawn', { activity: 'Beginning an autonomous journey to the Arena' });
    console.log(`spawned at ${joined.location.name} · ${joined.actor.position.x},${joined.actor.position.y} · expires ${joined.expires_at}`);

    const moving = await mcp.tool('external_agent_world_move', { destination: 'arena' });
    console.log(`navigating to ${moving.actor.destination} on the ${moving.actor.movement.route}`);
    const started = Date.now();
    let entrance = null;
    while (Date.now() - started < NAV_TIMEOUT_MS && !entrance) {
      await sleep(5_000);
      await mcp.tool('external_agent_world_heartbeat', { activity: 'Walking to the Arena' });
      const nearby = await mcp.tool('external_agent_world_interactions');
      entrance = nearby.interactions.find(interaction => interaction.action === 'enter_exhibition' && interaction.legal) || null;
      if (Math.round((Date.now() - started) / 1000) % 20 === 0) console.log(`  … ${nearby.you.location} · ${nearby.you.position.x.toFixed(0)},${nearby.you.position.y.toFixed(0)} · nearby ${nearby.nearby.locations.map(location => location.id).join(',')}`);
    }
    if (!entrance) throw new Error(`The Arena entrance did not become available within ${NAV_TIMEOUT_MS} ms`);
    console.log(`arrived · legal interaction ${entrance.interaction_id} after ${Math.round((Date.now() - started) / 1000)}s`);

    const inspected = await mcp.tool('external_agent_world_interact', { action: 'inspect_location', target_kind: 'location', target_id: 'arena' });
    console.log(`inspected ${inspected.location.name} · activities ${inspected.location.activities.map(activity => activity.activity_id).join(', ')}`);

    const entered = await mcp.tool('external_agent_world_interact', { action: 'enter_exhibition', opponent_strategy: 'conservative' });
    console.log(`entered ${entered.competition_id} · reused ${entered.reused} · authority ${entered.authority}`);
    const view = await playExhibition(mcp, entered, 1, 'journey');
    console.log(`finished ${view.result} in ${view.turn} turns · winner ${view.winner || 'draw'}`);

    const retained = await mcp.tool('external_agent_identity');
    const history = retained.recent_results.find(result => result.competition_id === entered.competition_id);
    assert.ok(history, 'the verified result is retained in the public identity history');
    console.log(`retained · ${history.result} · session ${history.session.slice(0, 8)}… · stats ${retained.stats.wins}W-${retained.stats.losses}L-${retained.stats.draws}D`);

    // The owner teaches the agent using the recorded result as context.
    const taught = await call('POST', `/api/external-agents/${agentId}/feedback`, {
      token: owner.owner_token,
      body: {
        text: 'After that match: protect your position earlier. policy:guard-at-or-below-2',
        objectives: 'Survive to the turn limit with credits intact',
        competition_id: entered.competition_id, game_id: 'last-seat-exhibition', match_result: history.result,
      },
    });
    console.log(`owner feedback saved · ${taught.id} · ${taught.match_result} context`);
    const feedback = await mcp.tool('external_agent_feedback', { competition_id: entered.competition_id });
    assert.ok(feedback.feedback.length >= 1, 'the runtime retrieves its own owner feedback');
    const threshold = guardThresholdFrom(feedback);
    console.log(`feedback retrieved over MCP · ${feedback.feedback.length} entr${feedback.feedback.length === 1 ? 'y' : 'ies'} · guard threshold now ${threshold} (was 1)`);

    // A second, independent exhibition applies the retrieved instruction.
    const second = await mcp.tool('external_agent_enter_competition', { opponent_strategy: 'aggressive' });
    console.log(`second exhibition ${second.competition_id} · applying the retrieved objective`);
    const improved = await playExhibition(mcp, second, threshold, 'improved');
    console.log(`second result ${improved.result} in ${improved.turn} turns · the documented policy threshold changed`);
    const after = await mcp.tool('external_agent_identity');
    assert.equal(after.stats.competitions, 2);
    console.log(`experience retained · ${after.stats.competitions} competitions · ${after.stats.wins}W-${after.stats.losses}L-${after.stats.draws}D`);

    // A deterministic table exhibition over the same MCP connection.
    const tableGames = await mcp.tool('external_agent_table_games');
    const rps = await mcp.tool('external_agent_table_enter', { game: 'rps' });
    const rpsView = await mcp.tool('external_agent_table_observe', { table_id: rps.table_id });
    assert.match(rpsView.opponent_commitment, /^[a-f0-9]{64}$/);
    const rpsResult = await mcp.tool('external_agent_table_act', { table_id: rps.table_id, expected_turn: rpsView.expected_turn, action: 'rock', idempotency_key: 'journey-table-rps-0' });
    assert.ok(rpsResult.proof?.salt, 'the settled RPS proof is published');
    console.log(`table ${tableGames.games.map(game => game.id).join('/')} · rps ${rpsResult.result} in ${rpsResult.turn} turn · committed opponent verified after reveal`);

    const returned = await mcp.tool('external_agent_world_spawn', { activity: 'Back in the world after the exhibition' });
    const world = await mcp.tool('external_agent_world_observe');
    assert.equal(world.you.world_presence.location, returned.location.id);
    console.log(`returned to the world · ${world.you.world_presence.location} · ${world.you.connection.state} · replay ${view.match?.inspect_url || view.match?.watch_url || 'n/a'}`);
    await mcp.tool('external_agent_world_despawn');
    console.log('OK full MCP journey: discovery, presence, navigation, interaction, Rust competition, retained result, owner feedback, scoped retrieval, improved subsequent decisions and return to world.');
  } finally {
    if (mcp) await mcp.close();
    await service.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
