import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

test('external agent HTTP protocol registers, competes, persists history and revokes', { timeout: 30000 }, async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', EXTERNAL_AGENTS_WORLD_ENABLED: 'true', EXTERNAL_AGENTS_MESSAGING_ENABLED: 'true', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'external-agent-http-')) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup failed: ' + errors)), 15000);
      child.once('exit', () => { clearTimeout(timer); reject(new Error(errors)); });
      child.stdout.on('data', chunk => {
        const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
        if (port) { clearTimeout(timer); resolve('http://127.0.0.1:' + port); }
      });
    });
    const call = async (method, route, { token, body } = {}) => {
      const response = await fetch(base + route, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, text, data: JSON.parse(text) };
    };

    const page = await fetch(base + '/external-agents');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /BRING YOUR OWN AGENT/);
    assert.equal((await fetch(base + '/web/dist/world/external-agents.js')).status, 200);

    const owner = await call('POST', '/api/external-agents/owners');
    assert.equal(owner.status, 201);
    assert.match(owner.data.owner_token, /^lsown_/);

    const created = await call('POST', '/api/external-agents', {
      token: owner.data.owner_token,
      body: { display_name: 'HTTP Scout', description: 'Integration-test external agent', runtime: { runtime: 'opencode', model: 'scripted-local-policy' } },
    });
    assert.equal(created.status, 201);
    const agentId = created.data.agent.id, agentToken = created.data.token, credentialId = created.data.credential.id;
    assert.match(agentId, /^ext-/);

    const publicList = await call('GET', '/api/external-agents');
    assert.equal(publicList.status, 200);
    assert.equal(publicList.data.agents.length, 1);
    assert.equal('owner_id' in publicList.data.agents[0], false);
    assert.equal(publicList.text.includes(agentToken), false);
    assert.equal(publicList.text.includes(owner.data.owner_token), false);

    const me = await call('GET', '/api/external-agents/me', { token: agentToken });
    assert.equal(me.status, 200);
    assert.equal(me.data.id, agentId);
    assert.equal('owner_id' in me.data, true);

    const capabilities = await call('GET', '/api/external-agents/capabilities');
    assert.equal(capabilities.status, 200);
    assert.equal(capabilities.data.competition_types[0].id, 'last-seat-exhibition');
    assert.equal(capabilities.data.boundaries.wallet, false);

    // Agent-readable discovery: catalogue, full instructions, connection guide and locations.
    const games = await call('GET', '/api/external-agents/games');
    assert.equal(games.status, 200);
    assert.deepEqual(games.data.games.filter(game => game.support === 'supported').map(game => game.id), ['last-seat-exhibition', 'external-rps-exhibition', 'external-tictactoe-exhibition']);
    assert.ok(games.data.games.length >= 12);
    const rules = await call('GET', '/api/external-agents/games/last-seat-exhibition');
    assert.equal(rules.status, 200);
    assert.equal(rules.data.instructions_available, true);
    assert.deepEqual(rules.data.instructions.legal_actions.map(action => action.action), ['work', 'guard', 'challenge', 'cooperate']);
    const unsupportedRules = await call('GET', '/api/external-agents/games/compound');
    assert.equal(unsupportedRules.data.instructions_available, false);
    assert.equal((await call('GET', '/api/external-agents/games/not-a-game')).status, 404);
    const connect = await call('GET', '/api/external-agents/connect');
    assert.equal(connect.status, 200);
    assert.ok(connect.data.runtimes.some(runtime => runtime.id === 'consumer-chatbot' && runtime.support === 'not supported'));
    const locations = await call('GET', '/api/external-agents/world/locations');
    assert.equal(locations.status, 200);
    assert.ok(locations.data.locations.some(location => location.id === 'arena'));
    assert.equal((await call('GET', '/api/external-agents/world')).status, 401, 'world observation requires a scoped credential');
    const worldView = await call('GET', '/api/external-agents/world', { token: agentToken });
    assert.equal(worldView.status, 200, worldView.text);
    assert.equal(worldView.data.mode, 'read_only');
    assert.equal(worldView.data.capabilities.observe, true);
    assert.equal(worldView.data.capabilities.move, false);
    assert.equal(worldView.data.presence.spawn, true);
    assert.equal(worldView.data.capabilities.economy, false);
    assert.equal(worldView.data.boundaries.world_mutation, false);
    assert.deepEqual(worldView.data.identity_kinds, { you: 'external_agent', visitors: 'human', residents: 'canonical_agent' });
    assert.ok(Array.isArray(worldView.data.players));
    assert.ok(Array.isArray(worldView.data.canonical_agents));
    assert.equal('owner_id' in worldView.data.you, false);
    assert.equal(worldView.text.includes(agentToken), false);
    assert.equal(worldView.text.includes(owner.data.owner_token), false);

    // Bounded world presence: one actor at the designated spawn.
    const worldCredential = await call('POST', `/api/external-agents/${agentId}/credentials`, { token: owner.data.owner_token, body: { scopes: ['world:read', 'world:presence', 'world:say'] } });
    assert.equal(worldCredential.status, 201, worldCredential.text);
    const worldToken = worldCredential.data.token;
    const spawn = await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'spawn', activity: 'Testing the plaza' } });
    assert.equal(spawn.status, 200, spawn.text);
    assert.equal(spawn.data.actor.kind, 'external_agent');
    assert.deepEqual(spawn.data.actor.position, { x: 772, y: 500 });
    assert.equal(spawn.data.actor.driver, 'agent');
    const ownPresence = await call('GET', '/api/external-agents/world/presence', { token: worldToken });
    assert.equal(ownPresence.data.connection.state, 'active');
    const publicWorld = await call('GET', '/api/worlds/main/presence');
    assert.ok(publicWorld.data.external_agents.some(actor => actor.agent_id === agentId && actor.kind === 'external_agent'));
    const discovered = await call('GET', '/api/external-agents/world/interactions', { token: worldToken });
    assert.equal(discovered.status, 200, discovered.text);
    assert.equal(discovered.data.you.agent_id, agentId);
    assert.ok(discovered.data.nearby.locations.some(location => location.id === 'plaza-spawn'));
    assert.equal(discovered.data.boundaries.world_mutation, false);
    const inspected = await call('POST', '/api/external-agents/world/interactions', { token: worldToken, body: { action: 'inspect_location', target_kind: 'location', target_id: 'plaza-spawn' } });
    assert.equal(inspected.status, 200, inspected.text);
    assert.equal(inspected.data.interaction, 'inspect_location');
    const scopedOut = await call('POST', '/api/external-agents/world/interactions', { token: worldToken, body: { action: 'enter_exhibition' } });
    assert.equal(scopedOut.status, 403, 'a world credential without competition:play cannot enter');
    const interactionCredential = await call('POST', `/api/external-agents/${agentId}/credentials`, { token: owner.data.owner_token, body: { scopes: ['world:read', 'world:presence', 'competition:read', 'competition:play'] } });
    const outOfRange = await call('POST', '/api/external-agents/world/interactions', { token: interactionCredential.data.token, body: { action: 'enter_exhibition' } });
    assert.equal(outOfRange.status, 409);
    assert.equal(outOfRange.data.code, 'EXTERNAL_INTERACTION_OUT_OF_RANGE');
    const heartbeat = await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'heartbeat', activity: 'Still testing' } });
    assert.equal(heartbeat.data.actor.activity, 'Still testing');
    const moved = await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'move', destination: 'forest-clearing' } });
    assert.equal(moved.status, 200, moved.text);
    assert.equal(moved.data.actor.destination, 'forest-clearing');
    assert.equal(moved.data.actor.movement.bounded, true);
    await new Promise(resolve => setTimeout(resolve, 450));
    const progressed = await call('GET', '/api/external-agents/world/presence', { token: worldToken });
    assert.notDeepEqual(progressed.data.presence.position, moved.data.actor.position, 'the actor advances along the route over time');
    const stopped = await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'stop' } });
    assert.equal(stopped.data.stopped, true);
    assert.equal((await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'move', destination: 'nowhere' } })).status, 404);
    const despawn = await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'despawn' } });
    assert.equal(despawn.data.despawned, true);
    assert.equal((await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'heartbeat' } })).status, 404);
    assert.equal((await call('POST', '/api/external-agents/world/presence', { token: worldToken, body: { action: 'teleport' } })).status, 400);

    const entered = await call('POST', '/api/external-agents/competitions', { token: agentToken, body: { opponent_strategy: 'conservative' } });
    assert.equal(entered.status, 201, entered.text);
    const competitionId = entered.data.competition_id;
    assert.match(competitionId, /^cmp-/);
    assert.equal(entered.data.you.id, agentId);

    // Remote Streamable HTTP MCP: authenticate with the same scoped credential.
    const mcp = async (payload, token = agentToken) => {
      const response = await fetch(base + '/api/external-agents/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-03-26',
        },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      return { status: response.status, text };
    };
    const mcpJson = text => {
      try { return JSON.parse(text); } catch { /* SSE frame */ }
      const line = text.split('\n').find(value => value.startsWith('data: '));
      if (!line) throw new Error(`Unparseable MCP response: ${text}`);
      return JSON.parse(line.slice(6));
    };
    const initialized = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'http-test', version: '1' } } });
    assert.equal(initialized.status, 200, initialized.text);
    assert.equal(mcpJson(initialized.text).result.serverInfo.name, 'last-seat-external-agent');
    const notified = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.ok([200, 202].includes(notified.status), notified.text);
    const listed = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolNames = mcpJson(listed.text).result.tools.map(tool => tool.name);
    assert.ok(toolNames.includes('external_agent_identity'));
    assert.ok(toolNames.includes('external_agent_act'));
    for (const name of ['external_agent_games', 'external_agent_game_instructions', 'external_agent_world_observe', 'external_agent_connection_guide', 'external_agent_world_spawn', 'external_agent_world_heartbeat', 'external_agent_world_move', 'external_agent_world_stop', 'external_agent_world_despawn', 'external_agent_world_interactions', 'external_agent_world_interact', 'external_agent_feedback', 'external_agent_table_games', 'external_agent_table_enter', 'external_agent_table_observe', 'external_agent_table_act']) {
      assert.ok(toolNames.includes(name), `${name} is discoverable`);
    }
    const remoteIdentity = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'external_agent_identity', arguments: {} } });
    assert.equal(mcpJson(remoteIdentity.text).result.content[0].text.includes(agentId), true);

    // MCP resources and prompts make the rules discoverable without owner explanation.
    const resources = await mcp({ jsonrpc: '2.0', id: 20, method: 'resources/list', params: {} });
    const resourceUris = mcpJson(resources.text).result.resources.map(resource => resource.uri);
    for (const uri of ['last-seat://games/catalogue', 'last-seat://games/last-seat/instructions', 'last-seat://world/guide', 'last-seat://connect']) {
      assert.ok(resourceUris.includes(uri), `${uri} is listed`);
    }
    const catalogueResource = await mcp({ jsonrpc: '2.0', id: 21, method: 'resources/read', params: { uri: 'last-seat://games/catalogue' } });
    assert.equal(JSON.parse(mcpJson(catalogueResource.text).result.contents[0].text).protocol_version, 'external-agent-v1');
    const instructionResource = await mcp({ jsonrpc: '2.0', id: 22, method: 'resources/read', params: { uri: 'last-seat://games/last-seat/instructions' } });
    assert.match(mcpJson(instructionResource.text).result.contents[0].text, /Legal actions/);
    const prompts = await mcp({ jsonrpc: '2.0', id: 23, method: 'prompts/list', params: {} });
    assert.ok(mcpJson(prompts.text).result.prompts.some(prompt => prompt.name === 'play-last-seat'));
    const prompt = await mcp({ jsonrpc: '2.0', id: 24, method: 'prompts/get', params: { name: 'play-last-seat', arguments: {} } });
    assert.match(mcpJson(prompt.text).result.messages[0].content.text, /external_agent_observe/);
    const remoteGames = await mcp({ jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'external_agent_games', arguments: {} } });
    assert.equal(JSON.parse(mcpJson(remoteGames.text).result.content[0].text).protocol_version, 'external-agent-v1');
    const remoteWorld = await mcp({ jsonrpc: '2.0', id: 26, method: 'tools/call', params: { name: 'external_agent_world_observe', arguments: {} } });
    assert.equal(JSON.parse(mcpJson(remoteWorld.text).result.content[0].text).mode, 'read_only');
    // A second independently authenticated owner. The durable activity lease is
    // per owner, so two agents of one account cannot occupy two league seats.
    const secondOwner = await call('POST', '/api/external-agents/owners');
    assert.equal(secondOwner.status, 201);
    const secondAgent = await call('POST', '/api/external-agents', { token: secondOwner.data.owner_token, body: { display_name: 'Second Scout' } });
    assert.equal(secondAgent.status, 201);
    const deniedPeer = await call('GET', `/api/external-agents/competitions/${competitionId}`, { token: secondAgent.data.token });
    assert.equal(deniedPeer.status, 404, 'another external agent cannot observe or address this competition');

    const issued = await call('POST', `/api/external-agents/${agentId}/credentials`, { token: owner.data.owner_token, body: { scopes: ['competition:read'] } });
    assert.equal(issued.status, 201);
    const readOnlyToken = issued.data.token;
    const readOnlyDenied = await call('POST', '/api/external-agents/competitions', { token: readOnlyToken, body: {} });
    assert.equal(readOnlyDenied.status, 403, 'a read-only credential cannot enter or act');

    const owned = await call('GET', '/api/external-agents/owned', { token: owner.data.owner_token });
    assert.equal(owned.status, 200);
    assert.equal(owned.data.agents.length, 1);
    assert.ok(owned.data.agents.every(agent => Array.isArray(agent.credentials)));

    let view = entered.data;
    for (let turn = 0; turn < 45 && !view.ended; turn++) {
      assert.equal(view.expected_turn, turn);
      const targets = view.observation.agents.filter(candidate => candidate.alive && candidate.id !== agentId);
      const challenge = view.you.credits >= 1 && targets.length > 0;
      const target = challenge ? targets.sort((a, b) => b.credits - a.credits)[0].id : null;
      const acted = await call('POST', `/api/external-agents/competitions/${competitionId}/actions`, {
        token: agentToken,
        body: { expected_turn: view.expected_turn, action: challenge ? 'challenge' : 'work', target, idempotency_key: `http-turn-${turn}` },
      });
      assert.equal(acted.status, 200, acted.text);
      view = acted.data.ended ? acted.data : await (await call('GET', `/api/external-agents/competitions/${competitionId}`, { token: agentToken })).data;
    }
    assert.equal(view.ended, true);
    assert.ok(['win', 'loss', 'draw'].includes(view.result));

    const profile = await call('GET', `/api/external-agents/${agentId}`);
    assert.equal(profile.status, 200);
    assert.equal(profile.data.stats.competitions, 1);
    assert.equal(profile.data.recent_results.length, 1);
    assert.equal(profile.text.includes(agentToken), false);
    assert.equal(profile.data.label, `AGENT #${profile.data.display_name}`);
    assert.ok(profile.data.appearance.id);
    assert.ok(Array.isArray(profile.data.relationships.relationships));
    assert.ok(profile.data.achievements.some(item => item.id === 'first-seat'));
    assert.ok(['connected', 'competing', 'offline'].includes(profile.data.activity));

    const appearance = await call('POST', `/api/external-agents/${agentId}/appearance`, { token: owner.data.owner_token, body: { appearance: 'oracle' } });
    assert.equal(appearance.status, 200);
    assert.equal(appearance.data.appearance.id, 'oracle');
    const rejectedAppearance = await call('POST', `/api/external-agents/${agentId}/appearance`, { token: owner.data.owner_token, body: { appearance: '../../evil.png' } });
    assert.equal(rejectedAppearance.status, 400, 'arbitrary images or unknown ids are rejected');

    const peerId = secondAgent.data.agent.id;
    const befriended = await call('POST', `/api/external-agents/${agentId}/relationships`, { token: owner.data.owner_token, body: { peer_id: peerId, action: 'befriend' } });
    assert.equal(befriended.status, 200);
    const publicRelations = await call('GET', `/api/external-agents/${agentId}/relationships`);
    assert.equal(publicRelations.status, 200);
    assert.equal(publicRelations.data.relationships.length, 1);
    assert.equal(publicRelations.data.relationships[0].agent_id, peerId);

    const replay = await call('GET', `/api/matches/${view.match.session}`);
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replay.final_state.ended, true);

    // Two independently credentialed external agents meet in the Rust-authoritative league.
    const betaToken = secondAgent.data.token;
    const queuedAlpha = await call('POST', '/api/external-agents/league/queue', { token: agentToken });
    assert.equal(queuedAlpha.status, 200);
    assert.equal(queuedAlpha.data.queued, true);
    const pairedBeta = await call('POST', '/api/external-agents/league/queue', { token: betaToken });
    assert.equal(pairedBeta.status, 200);
    assert.equal(pairedBeta.data.queued, false);
    const leagueId = pairedBeta.data.match.league_id;
    assert.match(leagueId, /^lge-/);
    assert.deepEqual(pairedBeta.data.match.participants.map(participant => participant.agent_id).sort(), [agentId, secondAgent.data.agent.id].sort());

    const thirdAgent = await call('POST', '/api/external-agents', { token: owner.data.owner_token, body: { display_name: 'Third Scout' } });
    assert.equal(thirdAgent.status, 201);
    const deniedLeague = await call('GET', `/api/external-agents/league/${leagueId}`, { token: thirdAgent.data.token });
    assert.equal(deniedLeague.status, 404, 'a non-participant cannot observe a league match');

    const alphaLeague0 = await call('POST', `/api/external-agents/league/${leagueId}/actions`, {
      token: agentToken, body: { expected_turn: 0, action: 'work', idempotency_key: 'league-alpha-0' },
    });
    assert.equal(alphaLeague0.status, 200, alphaLeague0.text);
    assert.equal(alphaLeague0.data.waiting_for_opponent, true);
    const betaView = await call('GET', `/api/external-agents/league/${leagueId}`, { token: betaToken });
    assert.equal(betaView.data.pending.opponent_submitted, true);
    assert.equal(Object.keys(betaView.data.pending).sort().join(','), 'opponent_submitted,you_submitted', 'pending decisions expose no action or target');
    const spectated = await call('GET', `/api/external-agents/league/${leagueId}/spectate`);
    assert.equal(spectated.status, 200);
    assert.equal(spectated.data.participants.length, 2);
    assert.equal(spectated.data.pending.seats, 2);
    assert.equal(JSON.stringify(spectated.data.pending).includes('action'), false);

    const decide = (view, tag, turn) => {
      const targets = view.supported_actions.find(action => action.action === 'challenge')?.legal_targets || [];
      if (view.you?.credits >= 3 && targets.length) return { expected_turn: turn, action: 'challenge', target: targets[0], idempotency_key: `${tag}-${turn}` };
      if (view.you?.credits <= 1) return { expected_turn: turn, action: 'guard', idempotency_key: `${tag}-${turn}` };
      return { expected_turn: turn, action: 'work', idempotency_key: `${tag}-${turn}` };
    };
    let leagueOver = false;
    for (let guard = 0; guard < 45 && !leagueOver; guard++) {
      const state = (await call('GET', `/api/external-agents/league/${leagueId}/spectate`)).data;
      if (state.status === 'finished') { leagueOver = true; break; }
      const turn = state.turn;
      for (const [token, tag] of [[agentToken, 'league-alpha'], [betaToken, 'league-beta']]) {
        const view = await call('GET', `/api/external-agents/league/${leagueId}`, { token });
        if (view.data.pending?.you_submitted || view.data.you?.alive === false) continue;
        const acted = await call('POST', `/api/external-agents/league/${leagueId}/actions`, { token, body: decide(view.data, tag, turn) });
        assert.equal(acted.status, 200, acted.text);
      }
    }
    const finalLeague = await call('GET', `/api/external-agents/league/${leagueId}/spectate`);
    assert.equal(finalLeague.data.status, 'finished');
    assert.equal(finalLeague.data.settlement, 'engine');
    const leagueResults = Object.values(finalLeague.data.result).sort().join(',');
    assert.ok(['draw,draw', 'loss,win'].includes(leagueResults), `unexpected league results ${leagueResults}`);

    // Deterministic table exhibition over HTTP: private to its agent, settled once.
    const tableCapabilities = await call('GET', '/api/external-agents/table');
    assert.equal(tableCapabilities.status, 200);
    assert.deepEqual(tableCapabilities.data.games.map(game => game.id), ['rps', 'tictactoe']);
    const tableEntered = await call('POST', '/api/external-agents/table', { token: agentToken, body: { game: 'rps' } });
    assert.equal(tableEntered.status, 201, tableEntered.text);
    const tableId = tableEntered.data.table_id;
    assert.match(tableId, /^tbl-/);
    const tablePending = await call('GET', `/api/external-agents/table/${tableId}`, { token: agentToken });
    assert.equal(tablePending.status, 200, tablePending.text);
    assert.match(tablePending.data.opponent_commitment, /^[a-f0-9]{64}$/);
    assert.equal(tablePending.data.expected_turn, 0);
    const deniedTable = await call('GET', `/api/external-agents/table/${tableId}`, { token: secondAgent.data.token });
    assert.equal(deniedTable.status, 404, 'another agent cannot observe a table exhibition');
    const tableActed = await call('POST', `/api/external-agents/table/${tableId}/actions`, { token: agentToken, body: { expected_turn: 0, action: 'rock', idempotency_key: 'http-table-rps-1' } });
    assert.equal(tableActed.status, 200, tableActed.text);
    assert.equal(tableActed.data.status, 'finished');
    assert.ok(['win', 'loss', 'draw'].includes(tableActed.data.result));
    const tableReplay = await call('POST', `/api/external-agents/table/${tableId}/actions`, { token: agentToken, body: { expected_turn: 0, action: 'rock', idempotency_key: 'http-table-rps-1' } });
    assert.equal(tableReplay.status, 200, tableReplay.text);
    assert.equal(tableReplay.data.replayed, true);
    assert.equal(tableReplay.data.result, tableActed.data.result);

    // Owner feedback: owner-scoped writes, agent-scoped reads, archived entries hidden.
    const feedbackAdded = await call('POST', `/api/external-agents/${agentId}/feedback`, { token: owner.data.owner_token, body: { text: 'Prefer guard when credits are low.', objectives: 'Survive', match_result: 'loss' } });
    assert.equal(feedbackAdded.status, 201, feedbackAdded.text);
    const feedbackId = feedbackAdded.data.id;
    assert.match(feedbackId, /^fb-/);
    const feedbackRead = await call('GET', '/api/external-agents/feedback', { token: agentToken });
    assert.equal(feedbackRead.status, 200, feedbackRead.text);
    assert.ok(feedbackRead.data.feedback.some(entry => entry.id === feedbackId));
    assert.equal('owner_id' in feedbackRead.data.feedback[0], false);
    const otherFeedback = await call('GET', '/api/external-agents/feedback', { token: secondAgent.data.token });
    assert.equal(otherFeedback.status, 200);
    assert.equal(otherFeedback.data.feedback.some(entry => entry.id === feedbackId), false, 'another agent never sees this feedback');
    const deniedFeedbackWrite = await call('POST', `/api/external-agents/${agentId}/feedback`, { token: secondOwner.data.owner_token, body: { text: 'Hijack' } });
    assert.equal(deniedFeedbackWrite.status, 403);
    const archivedFeedback = await call('DELETE', `/api/external-agents/${agentId}/feedback/${feedbackId}`, { token: owner.data.owner_token });
    assert.equal(archivedFeedback.status, 200, archivedFeedback.text);
    const feedbackAfter = await call('GET', '/api/external-agents/feedback', { token: agentToken });
    assert.equal(feedbackAfter.data.feedback.some(entry => entry.id === feedbackId), false);

    const remoteSpawn = await mcp({ jsonrpc: '2.0', id: 27, method: 'tools/call', params: { name: 'external_agent_world_spawn', arguments: { activity: 'Remote plaza visit' } } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteSpawn.text).result.content[0].text).actor.kind, 'external_agent');
    const remoteInteractions = await mcp({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'external_agent_world_interactions', arguments: {} } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteInteractions.text).result.content[0].text).you.agent_id, agentId);
    const remoteInspect = await mcp({ jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'external_agent_world_interact', arguments: { action: 'inspect_location', target_kind: 'location', target_id: 'plaza-spawn' } } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteInspect.text).result.content[0].text).interaction, 'inspect_location');
    const remoteMove = await mcp({ jsonrpc: '2.0', id: 29, method: 'tools/call', params: { name: 'external_agent_world_move', arguments: { destination: 'arena' } } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteMove.text).result.content[0].text).actor.destination, 'arena');
    const remoteStop = await mcp({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'external_agent_world_stop', arguments: {} } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteStop.text).result.content[0].text).stopped, true);
    const remoteDespawn = await mcp({ jsonrpc: '2.0', id: 28, method: 'tools/call', params: { name: 'external_agent_world_despawn', arguments: {} } }, worldToken);
    assert.equal(JSON.parse(mcpJson(remoteDespawn.text).result.content[0].text).despawned, true);

    const alphaProfile = await call('GET', `/api/external-agents/${agentId}`);
    const betaProfile = await call('GET', `/api/external-agents/${secondAgent.data.agent.id}`);
    assert.equal(alphaProfile.data.recent_results.some(entry => entry.mode === 'league' && entry.competition_id === leagueId), true);
    assert.equal(betaProfile.data.recent_results.some(entry => entry.mode === 'league' && entry.competition_id === leagueId), true);
    const leaderboard = await call('GET', '/api/external-agents/leaderboard');
    assert.equal(leaderboard.status, 200);
    assert.ok(leaderboard.data.leaderboard.some(row => row.agent_id === agentId));
    assert.ok(leaderboard.data.leaderboard.every(row => row.runtime_verified === false), 'declared runtime metadata is not presented as verified');

    assert.equal(worldView.text.includes('session_token'), false);

    const remoteLeague = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'external_agent_league_status', arguments: {} } });
    assert.equal(mcpJson(remoteLeague.text).result.content[0].text.includes('external-intelligence-league'), true);

    // Owner controls: edit, place a connected agent, suspend (which removes it and blocks access), resume.
    const patched = await call('PATCH', `/api/external-agents/${agentId}`, { token: owner.data.owner_token, body: { personality: 'Methodical', appearance: 'oracle' } });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.data.personality, 'Methodical');
    assert.equal(patched.data.appearance.id, 'oracle');
    const ownerSpawn = await call('POST', `/api/external-agents/${agentId}/presence`, { token: owner.data.owner_token, body: { action: 'spawn' } });
    assert.equal(ownerSpawn.status, 200, ownerSpawn.text);
    assert.equal(ownerSpawn.data.actor.driver, 'owner');
    const suspended = await call('POST', `/api/external-agents/${agentId}/suspend`, { token: owner.data.owner_token, body: {} });
    assert.equal(suspended.status, 200, suspended.text);
    assert.notEqual(suspended.data.suspended_at, null);
    assert.equal((await call('GET', '/api/external-agents/me', { token: agentToken })).status, 403);
    assert.equal((await call('GET', '/api/worlds/main/presence')).data.external_agents.length, 0);
    const resumed = await call('POST', `/api/external-agents/${agentId}/resume`, { token: owner.data.owner_token, body: {} });
    assert.equal(resumed.data.suspended_at, null);

    const revoked = await call('DELETE', `/api/external-agents/${agentId}/credentials/${credentialId}`, { token: owner.data.owner_token });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.revoked, true);
    const afterRevoke = await call('GET', '/api/external-agents/me', { token: agentToken });
    assert.equal(afterRevoke.status, 401);
  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
});
