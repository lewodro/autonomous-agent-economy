import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { WorldPresenceClient } from '../web/dist/world/presence-client.js';
import { SPRITES } from '../web/dist/world/sprites.js';
import { NPC_WAYPOINTS } from '../web/dist/world/map.js';
import { WORLD_UNITS_PER_METER } from '../web/dist/world/scale.js';
import { WORLD_AGENT_ROUTE } from '../service/world-agent-presence.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { AGENT_APPEARANCES } from '../src/agent-appearance.js';
import { SESSION_KINDS, externalAgentContract } from '../service/external-agent-contracts.js';

// Phase D lives in an open PR. These guards activate automatically once it is
// merged, and stay skipped on a checkout that does not contain it.
let interactionContract = null, INTERACTION_ACTIONS = null, INTERACTION_RADIUS = null;
try { ({ interactionContract, INTERACTION_ACTIONS } = await import('../service/external-agent-contracts.js')); } catch { /* Phase D not present */ }
try { ({ INTERACTION_RADIUS } = await import('../service/external-agent-interactions.js')); } catch { /* Phase D not present */ }
import { WorldPresenceService } from '../service/world-presence.js';

/**
 * Renderer-integration compatibility guard.
 *
 * These tests encode the external-agent contracts that a presentation-layer
 * replacement must preserve. The 3D guards are skipped until the Aftergrowth
 * renderer is actually integrated, then they become active automatically.
 */

const rendererRoot = new URL('../web/src/world/aftergrowth/', import.meta.url);
const rendererIntegrated = existsSync(new URL('index.ts', rendererRoot));

class EventStream {
  listeners = new Map();
  addEventListener(type, listener) { const list = this.listeners.get(type) || []; list.push(listener); this.listeners.set(type, list); }
  close() {}
  emit(type, value) { for (const listener of this.listeners.get(type) || []) listener({ data: JSON.stringify(value) }); }
}

const player = (player_id, x) => ({
  player_id, display_name: 'Watcher 1001', avatar: 'visitor_ember', position: { x, y: 100 },
  direction: 'right', animation_state: 'walk', activity: 'Exploring', updated_at: 'now',
});
const external = (agent_id, overrides = {}) => ({
  agent_id, kind: 'external_agent', display_name: 'External Scout', appearance: 'archivist',
  sprite: 'assets/agents/18-observer.png', position: { x: 772, y: 500 }, direction: 'down',
  animation_state: 'idle', activity: 'Visiting the plaza', location: 'plaza-spawn', driver: 'agent',
  spawned_at: 'a', updated_at: 'b', expires_at: 'c', ...overrides,
});

function presenceClient() {
  const streams = [];
  const fetcher = async url => url.endsWith('/join')
    ? { ok: true, status: 201, json: async () => ({ world_id: 'main', players: [], agents: [], external_agents: [], player: player('visitor_server', 100), presence_id: 'visitor_server' }) }
    : { ok: true, status: 200, json: async () => ({ ok: true }) };
  const client = new WorldPresenceClient({
    avatar: 'visitor_ember', position: { x: 100, y: 100 }, fetcher,
    eventSource: () => { const stream = new EventStream(); streams.push(stream); return stream; },
  });
  return { client, streams };
}

test('the server navigation route and the browser waypoints stay identical', () => {
  assert.deepEqual(WORLD_AGENT_ROUTE, NPC_WAYPOINTS, 'changing one route without the other breaks canonical patrols and external navigation');
});

test('external navigation still reaches the Arena and keeps unreachable destinations explicit', () => {
  const hasStop = location => WORLD_AGENT_ROUTE.some(point => Math.hypot(point.x - location.position.x, point.y - location.position.y) <= location.radius);
  const unreachable = WORLD_LOCATIONS.filter(location => !hasStop(location)).map(location => location.id).sort();
  const caveSites = WORLD_LOCATIONS.filter(location => location.kind === 'cave').map(location => location.id);
  assert.equal(caveSites.length, 5, 'all five real cave mouths are public locations');
  assert.deepEqual(unreachable, ['compound', ...caveSites, 'plaza-spawn'].sort(), 'compound is rejected; cave mouths use verified off-route approaches; spawn uses a nearest-point fallback');
  assert.equal(hasStop(WORLD_LOCATIONS.find(location => location.id === 'arena')), true, 'the competition entrance must stay reachable');
});

test('every external appearance id resolves to an existing browser sprite', () => {
  assert.equal(AGENT_APPEARANCES.length, 8);
  assert.equal(new Set(AGENT_APPEARANCES.map(appearance => appearance.id)).size, 8);
  for (const appearance of AGENT_APPEARANCES) {
    assert.ok(SPRITES.some(sprite => sprite.sheet === '/' + appearance.sprite), `${appearance.id} resolves to ${appearance.sprite}`);
  }
});

test('the shared world-to-metre conversion stays at the documented value', () => {
  assert.equal(WORLD_UNITS_PER_METER, 16);
});

test('the interaction contract keeps presence, proximity and no world mutation', {
  skip: interactionContract && INTERACTION_RADIUS ? false : 'Phase D is not merged in this checkout',
}, () => {
  assert.deepEqual(interactionContract().actions, [...INTERACTION_ACTIONS]);
  assert.equal(interactionContract().world_mutation, false);
  assert.equal(INTERACTION_RADIUS, 96);
  assert.equal(Math.round(INTERACTION_RADIUS / WORLD_UNITS_PER_METER * 100) / 100, 6, '96 world units is 6 metres');
});

test('external agents remain a distinct session kind with no economic authority', () => {
  const contract = externalAgentContract({
    world: true, messaging: false, registration: true, competition: true,
    maxActivePerOwner: 1, worldHeartbeatMs: 3_000, worldStaleMs: 60_000, maxWorldAgents: 12,
  });
  assert.deepEqual(contract.session_kinds, SESSION_KINDS);
  assert.deepEqual(contract.session_kinds, ['human', 'canonical_npc', 'external_agent']);
  assert.equal(contract.boundaries.wallet, false);
  assert.equal(contract.boundaries.treasury, false);
  assert.equal(contract.boundaries.operator_routes, false);
  assert.equal(contract.boundaries.world_mutation, false);
  assert.equal(contract.boundaries.human_session, false);
  assert.equal(contract.boundaries.canonical_npc_identity, false);
});

test('the presence snapshot keeps external agents in their own array', () => {
  const externalPresence = { snapshot: () => [external('ext-aaaaaaaaaaaa')] };
  const world = new WorldPresenceService({ identitySecret: 'a'.repeat(32), externalPresence });
  const snapshot = world.snapshot('main');
  assert.deepEqual(snapshot.external_agents.map(actor => actor.agent_id), ['ext-aaaaaaaaaaaa']);
  assert.deepEqual(snapshot.agents, [], 'external agents are never canonical NPCs');
  assert.deepEqual(snapshot.players, [], 'external agents are never human visitors');
});

test('the browser presence client parses the external roster without mixing actor classes', async () => {
  const { client, streams } = presenceClient();
  await client.connect();
  streams[0].emit('WorldJoined', { world_id: 'main', players: [player('visitor_server', 120)], agents: [], external_agents: [external('ext-aaaaaaaaaaaa')] });
  assert.deepEqual(client.snapshot().external_agents?.map(actor => actor.agent_id), ['ext-aaaaaaaaaaaa']);
  assert.equal(client.snapshot().agents.length, 0);
  streams[0].emit('ExternalAgentUpdated', { world_id: 'main', agent: external('ext-aaaaaaaaaaaa', { activity: 'Walking toward The Arena' }) });
  assert.equal(client.snapshot().external_agents?.[0].activity, 'Walking toward The Arena');
  streams[0].emit('ExternalAgentLeft', { world_id: 'main', agent_id: 'ext-aaaaaaaaaaaa' });
  assert.equal(client.snapshot().external_agents?.length, 0);
  await client.leave();
});

test('the 3D integration preserves the external roster and authoritative positions', {
  skip: rendererIntegrated ? false : '3D renderer is not integrated in this checkout',
}, () => {
  const app = readFileSync(new URL('../web/src/world/app.ts', import.meta.url), 'utf8');
  assert.match(app, /function syncExternalAgents/, 'main external roster sync must survive the merge');
  const frameLine = app.split('\n').find(line => line.includes('renderer.render({actors:'));
  assert.ok(frameLine, 'the frame render call exists');
  assert.match(frameLine, /\.\.\.npcs[\s\S]*\.\.\.externalAgents/, 'external agents are appended after canonical NPCs');
  const start = app.indexOf('function syncExternalAgents');
  const end = app.indexOf('\nfunction ', start + 10);
  const body = app.slice(start, end === -1 ? undefined : end);
  assert.equal(body.includes('city?.safe'), false, 'the city save resolver must never clamp authoritative external positions');
  const presence = readFileSync(new URL('../web/src/world/presence-client.ts', import.meta.url), 'utf8');
  assert.match(presence, /external_agents\?:PresenceExternalAgent\[\]/);
});
