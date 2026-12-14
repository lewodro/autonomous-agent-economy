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
    env: { ...process.env, PORT: '0', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'external-agent-http-')) },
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

    const entered = await call('POST', '/api/external-agents/competitions', { token: agentToken, body: { opponent_strategy: 'conservative' } });
    assert.equal(entered.status, 201, entered.text);
    const competitionId = entered.data.competition_id;
    assert.match(competitionId, /^cmp-/);
    assert.equal(entered.data.you.id, agentId);

    // Remote Streamable HTTP MCP: authenticate with the same scoped credential.
    const mcp = async payload => {
      const response = await fetch(base + '/api/external-agents/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${agentToken}`, 'MCP-Protocol-Version': '2025-03-26',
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
    const remoteIdentity = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'external_agent_identity', arguments: {} } });
    assert.equal(mcpJson(remoteIdentity.text).result.content[0].text.includes(agentId), true);

    const secondAgent = await call('POST', '/api/external-agents', { token: owner.data.owner_token, body: { display_name: 'Second Scout' } });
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
    assert.equal(owned.data.agents.length, 2);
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

    const revoked = await call('DELETE', `/api/external-agents/${agentId}/credentials/${credentialId}`, { token: owner.data.owner_token });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.revoked, true);
    const afterRevoke = await call('GET', '/api/external-agents/me', { token: agentToken });
    assert.equal(afterRevoke.status, 401);
  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
});
