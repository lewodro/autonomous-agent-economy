import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentRelationships } from '../service/agent-relationships.js';

class MemoryStore {
  state = null;
  async load() { return this.state === null ? null : structuredClone(this.state); }
  async save(state) { this.state = structuredClone(state); }
}
const A = 'ext-aaaaaaaaaaaa', B = 'ext-bbbbbbbbbbbb', NPC = 'agent-1';

async function service() {
  let now = Date.parse('2026-12-13T10:00:00.000Z');
  const store = new MemoryStore();
  const relationships = new AgentRelationships(store, { now: () => now, logger: { error() {} } });
  await relationships.restore();
  return { store, relationships, advance: ms => { now += ms; } };
}

test('recorded exhibitions build familiarity, respect and rivalry symmetrically', async () => {
  const { relationships } = await service();
  await relationships.recordEncounter({ agentId: A, peer: { id: NPC, name: 'Founder' }, result: 'win' });
  const view = relationships.view(A);
  const relation = view.relationships[0];
  assert.equal(relation.agent_id, NPC);
  assert.equal(relation.display_name, 'Founder');
  assert.equal(relation.familiarity, 1);
  assert.equal(relation.respect, 2);
  assert.equal(relation.rivalry, 2);
  assert.equal(relation.friendship, 'met');
  assert.match(relation.note, /do not have feelings/);
  assert.equal(JSON.stringify(view).includes('clerk:'), false);
  assert.equal(JSON.stringify(view).includes('owner'), false);
});

test('repeated encounters can grow a friendship, and explicit requests are mutual', async () => {
  const { relationships } = await service();
  for (let index = 0; index < 5; index += 1) {
    await relationships.recordEncounter({ agentId: A, peer: { id: NPC, name: 'Founder' }, result: index % 2 ? 'draw' : 'win' });
  }
  assert.equal(relationships.view(A).relationships[0].friendship, 'friends', 'real repeated matches with a draw grow trust');
  relationships.account(B, 'Bo');
  await relationships.action(A, B, 'befriend');
  assert.equal(relationships.view(B).relationships[0].friendship, 'requested');
  await relationships.action(B, A, 'accept');
  assert.equal(relationships.view(A).relationships.find(item => item.agent_id === B).friendship, 'friends');
  assert.equal(relationships.view(B).relationships.find(item => item.agent_id === A).friendship, 'friends');
});

test('fictional romance needs both owners opted in and both policies to accept', async () => {
  const { relationships } = await service();
  relationships.account(A, 'Ada'); relationships.account(B, 'Bo');
  await assert.rejects(() => relationships.action(A, B, 'romance-propose'), /Both owners must enable/);
  await relationships.action(A, B, 'romance-opt-in');
  await relationships.action(B, A, 'romance-opt-in');
  await relationships.action(A, B, 'romance-propose');
  await assert.rejects(() => relationships.action(B, A, 'romance-accept'), /policies must accept/);
  await relationships.action(A, B, 'romance-policy', 'accept');
  await relationships.action(B, A, 'romance-policy', 'accept');
  await relationships.action(B, A, 'romance-accept');
  assert.equal(relationships.view(A).relationships.find(item => item.agent_id === B).fictional_romance, 'accepted');
  assert.equal(relationships.view(B).relationships.find(item => item.agent_id === A).fictional_romance, 'accepted');
  await relationships.action(A, B, 'romance-end');
  assert.equal(relationships.view(A).relationships.find(item => item.agent_id === B).fictional_romance, 'ended', 'the bond is terminated but the acquaintance remains');
});

test('opt-out, blocking and ending stop future visible relationships', async () => {
  const { relationships } = await service();
  await relationships.recordEncounter({ agentId: A, peer: { id: NPC, name: 'Founder' }, result: 'win' });
  await relationships.action(A, NPC, 'block');
  assert.equal(relationships.view(A).relationships.some(item => item.agent_id === NPC), false);
  await relationships.action(A, NPC, 'unblock');
  await relationships.action(A, NPC, 'opt-out');
  await relationships.recordEncounter({ agentId: A, peer: { id: NPC, name: 'Founder' }, result: 'win' });
  assert.equal(relationships.view(A).opted_out, true);
});

test('relationships persist across a restart and stay bounded', async () => {
  const { relationships, store } = await service();
  await relationships.recordEncounter({ agentId: A, peer: { id: NPC, name: 'Founder' }, result: 'loss' });
  await relationships.persist();
  const document = JSON.stringify(store.state);
  for (const forbidden of ['credits', 'wallet', 'payout', 'email', 'credential']) assert.equal(document.includes(forbidden), false, forbidden);
  const restored = new AgentRelationships(store, { now: () => Date.parse('2026-12-13T11:00:00.000Z'), logger: { error() {} } });
  await restored.restore();
  assert.equal(restored.view(A).relationships[0].familiarity, 1);
  assert.equal(restored.view(A).relationships[0].rivalry, 1);
  assert.equal(await restored.recordEncounter({ agentId: A, peer: { id: A, name: 'self' }, result: 'win' }), null, 'self encounters are ignored');
});
