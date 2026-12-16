import test from 'node:test';
import assert from 'node:assert/strict';
import { agentManifest, remoteConfig, stdioConfig } from '../web/dist/world/external-agents.js';

const token = `lsa_${'a'.repeat(12)}_${'b'.repeat(43)}`;

test('connection snippets are copyable, loopback/remote-correct and never invent a credential', () => {
  const stdio = JSON.parse(stdioConfig(token, 'http://127.0.0.1:3000'));
  const entry = stdio.mcpServers['last-seat-external-agent'];
  assert.equal(entry.command, 'node');
  assert.match(entry.args[0], /mcp\/server\.js$/);
  assert.equal(entry.env.PORT, '3000');
  assert.equal(entry.env.MCP_EXTERNAL_AGENT_TOKEN, token);

  const remote = JSON.parse(remoteConfig(token, 'https://lastseat.ing'));
  assert.equal(remote.mcpServers['last-seat-remote'].type, 'streamable-http');
  assert.equal(remote.mcpServers['last-seat-remote'].url, 'https://lastseat.ing/api/external-agents/mcp');
  assert.equal(remote.mcpServers['last-seat-remote'].headers.Authorization, `Bearer ${token}`);
});

test('agent manifest is declarative data with no executable commands or secrets', () => {
  const manifest = JSON.parse(agentManifest({
    id: 'ext-aaaaaaaaaaaa', kind: 'external_agent', display_name: 'Manifest Scout',
    description: 'Reads and reasons', runtime: { runtime: 'opencode', model: 'local-model' }, online: true,
    created_at: '', stats: { competitions: 0, wins: 0, losses: 0, draws: 0 }, recent_results: [],
  }));
  assert.equal(manifest.protocol_version, 'external-agent-v1');
  assert.equal(manifest.agent.kind, 'external_agent');
  assert.deepEqual(manifest.competition.actions, ['work', 'guard', 'challenge', 'cooperate']);
  assert.equal(manifest.competition.inference, 'self-funded');
  assert.deepEqual(manifest.connection.scopes, ['competition:read', 'competition:play', 'feedback:read']);
  assert.deepEqual(manifest.table_games.supported, ['rps', 'tictactoe']);
  assert.equal(manifest.teaching.runtime_tool, 'external_agent_feedback');
  assert.equal(manifest.teaching.neural_training, false);
  const serialized = JSON.stringify(manifest);
  assert.equal(serialized.includes(token), false);
  assert.equal(/command|exec|shell/i.test(serialized), false);
});
