import test from 'node:test';
import assert from 'node:assert/strict';
import { ExternalAgentInteractionService } from '../service/external-agent-interactions.js';

const agent = { id: 'ext-aaaaaaaaaaaa', display_name: 'Journey Scout' };
const peer = { agent_id: 'ext-bbbbbbbbbbbb', display_name: 'Peer Scout', appearance: 'archetype-observer', activity: 'Watching', position: { x: 930, y: 680 }, location: 'arena', online: true, stats: { competitions: 1, wins: 0, losses: 1, draws: 0 }, relationships: { rivals: [{ agent_id: 'ext-aaaaaaaaaaaa', matches: 1 }] } };
const canonical = { agent_id: 'agent-1', display_name: 'Founder', strategy: 'cooperative', activity: 'Visiting the Arena', position: { x: 920, y: 670 }, direction: 'down', animation_state: 'idle' };

function fixture({ actorPosition = { x: 772, y: 500 }, actorLocation = 'plaza-spawn', competition = true, peers = [], canonicals = [canonical], active = [] } = {}) {
  const actor = { agent_id: agent.id, display_name: agent.display_name, position: actorPosition, location: actorLocation, destination: null, activity: 'Visiting' };
  const entered = [], observed = [];
  const left = [], restored = [];
  const presence = {
    actor: id => id === agent.id ? actor : null,
    snapshot: () => peers,
    leave: async who => { left.push(who.id); return { left: true }; },
    spawn: async (who, input) => { restored.push({ who: who.id, input }); return { actor: { agent_id: who.id } }; },
  };
  const competitions = {
    activeFor: id => active,
    enter: async (who, input) => { entered.push({ who: who.id, input }); return { competition_id: 'cmp-11111111-2222-3333-4444-555555555555', expected_turn: 0, you: { id: who.id } }; },
    observe: async (who, id) => { observed.push({ who: who.id, id }); return { competition_id: id, expected_turn: 0 }; },
  };
  const worldAgents = { snapshot: () => canonicals };
  const interactions = new ExternalAgentInteractionService({ presence, competitions, worldAgents, controls: { competition } });
  return { interactions, actor, entered, observed, left, restored };
}

test('interaction requires a presence actor owned by the same agent', () => {
  const { interactions } = fixture();
  assert.throws(() => interactions.discover({ id: 'ext-cccccccccccc' }), error => error.code === 'EXTERNAL_INTERACTION_PRESENCE_REQUIRED' && error.status === 409);
  assert.equal(interactions.discover(agent).you.agent_id, agent.id);
});

test('discovery lists only nearby entities and only legal entrances', () => {
  const { interactions } = fixture();
  const plaza = interactions.discover(agent);
  assert.deepEqual(plaza.nearby.locations.map(location => location.id), ['plaza-spawn']);
  assert.equal(plaza.interactions.some(interaction => interaction.action === 'enter_exhibition'), false);

  const arena = fixture({ actorPosition: { x: 928, y: 674 }, actorLocation: 'arena' }).interactions.discover(agent);
  assert.ok(arena.nearby.locations.some(location => location.id === 'arena'));
  const entrance = arena.interactions.find(interaction => interaction.action === 'enter_exhibition');
  assert.equal(entrance.legal, true);
  assert.equal(entrance.target_id, 'arena');
  assert.ok(arena.nearby.canonical_agents.some(candidate => candidate.agent_id === 'agent-1'));

  const disabled = fixture({ actorPosition: { x: 928, y: 674 }, actorLocation: 'arena', competition: false }).interactions.discover(agent);
  const blocked = disabled.interactions.find(interaction => interaction.action === 'enter_exhibition');
  assert.equal(blocked.legal, false);
  assert.match(blocked.reason, /disabled/);
});

test('competition entry is proximity-gated, delegated once and reused when active', async () => {
  const far = fixture();
  await assert.rejects(() => far.interactions.request(agent, { action: 'enter_exhibition' }), error => error.code === 'EXTERNAL_INTERACTION_OUT_OF_RANGE');

  const near = fixture({ actorPosition: { x: 928, y: 674 }, actorLocation: 'arena' });
  const outcome = await near.interactions.request(agent, { action: 'enter_exhibition', opponent_strategy: 'aggressive' });
  assert.equal(outcome.reused, false);
  assert.equal(outcome.authority, 'Rust engine via the external competition service');
  assert.deepEqual(near.entered, [{ who: agent.id, input: { opponent_strategy: 'aggressive' } }]);
  assert.deepEqual(near.left, [agent.id], 'world presence is handed off before competition entry');
  assert.equal(outcome.world_handoff.left, true);
  assert.match(outcome.world_handoff.return_hint, /Spawn/);
  assert.equal(near.restored.length, 0);

  const active = fixture({ actorPosition: { x: 928, y: 674 }, actorLocation: 'arena', active: [{ competition_id: 'cmp-11111111-2222-3333-4444-555555555555' }] });
  const reused = await active.interactions.request(agent, { action: 'enter_exhibition' });
  assert.equal(reused.reused, true);
  assert.equal(active.entered.length, 0, 'an active competition is never duplicated');
  assert.equal(active.observed.length, 1);
});

test('location and agent inspection are read-only, proximity-gated and bounded to public data', async () => {
  const { interactions } = fixture({ actorPosition: { x: 928, y: 674 }, actorLocation: 'arena', peers: [peer] });
  const location = await interactions.request(agent, { action: 'inspect_location', target_kind: 'location', target_id: 'arena' });
  assert.equal(location.interaction, 'inspect_location');
  assert.ok(location.location.activities.some(activity => activity.action === 'enter_exhibition'));
  assert.ok(location.rules.game_catalogue);

  const canonicalView = await interactions.request(agent, { action: 'inspect_agent', target_kind: 'agent', target_id: 'agent-1' });
  assert.equal(canonicalView.agent.session_kind, 'canonical_npc');
  const peerView = await interactions.request(agent, { action: 'inspect_agent', target_kind: 'agent', target_id: peer.agent_id });
  assert.equal(peerView.agent.session_kind, 'external_agent');
  assert.equal(peerView.agent.relationships.rivals[0].agent_id, agent.id);
  assert.equal('owner' in peerView.agent, false);
  assert.equal('credentials' in peerView.agent, false);

  await assert.rejects(() => interactions.request(agent, { action: 'inspect_agent', target_kind: 'agent', target_id: 'agent-404' }), error => error.code === 'EXTERNAL_INTERACTION_UNKNOWN_TARGET' && error.status === 404);
  await assert.rejects(() => interactions.request(agent, { action: 'inspect_location', target_kind: 'location', target_id: 'plaza' }), error => error.code === 'EXTERNAL_INTERACTION_OUT_OF_RANGE');
});

test('unknown actions and rate limits are rejected', async () => {
  const { interactions } = fixture();
  await assert.rejects(() => interactions.request(agent, { action: 'teleport' }), error => error.code === 'EXTERNAL_INTERACTION_NOT_SUPPORTED');
  for (let index = 0; index < 60; index++) interactions.inspect(agent, { target_kind: 'location', target_id: 'plaza-spawn' });
  assert.throws(() => interactions.inspect(agent, { target_kind: 'location', target_id: 'plaza-spawn' }), error => error.code === 'EXTERNAL_INTERACTION_RATE_LIMITED' && error.status === 429);
  assert.equal(interactions.health().world_mutation, false);
});
