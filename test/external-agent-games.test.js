import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import {
  AGENT_AUTONOMY_LOOP, CONNECTION_GUIDE, LAST_SEAT_INSTRUCTIONS, SUPPORT_LEVELS,
  gameCatalogueEntry, gameInstructions, publicGameCatalogue,
} from '../src/game-catalogue.js';
import { WORLD_LOCATIONS, publicWorldLocations, worldAgentArea } from '../src/world-locations.js';
import { ExternalAgentWorldView, externalAgentConnection } from '../service/external-agent-world.js';
import { WORLD_PLAYABLE_BOUNDS } from '../service/world-presence.js';

const readme = new URL('../', import.meta.url);
const now = Date.parse('2026-12-13T12:00:00.000Z');

test('the catalogue is honest about which games an external agent can play', () => {
  const catalogue = publicGameCatalogue();
  assert.equal(catalogue.protocol_version, 'external-agent-v1');
  const ids = catalogue.games.map(game => game.id);
  assert.equal(new Set(ids).size, ids.length, 'game ids are unique');
  assert.ok(catalogue.games.length >= 12, 'the catalogue covers the existing game surface');
  for (const game of catalogue.games) {
    assert.ok(Object.values(SUPPORT_LEVELS).includes(game.support), `${game.id} has a known support level`);
    assert.ok(game.summary.length > 10, `${game.id} has a summary`);
    assert.equal(typeof game.authority, 'string');
    assert.ok(Array.isArray(game.routes) && Array.isArray(game.docs));
  }
  const supported = catalogue.games.filter(game => game.support === SUPPORT_LEVELS.SUPPORTED);
  assert.deepEqual(supported.map(game => game.id), ['last-seat-exhibition', 'external-rps-exhibition', 'external-tictactoe-exhibition'], 'only games with a real external action surface are claimed');
  assert.equal(catalogue.counts.supported, 3);
  assert.ok(catalogue.counts.observation_only >= 1);
  assert.ok(catalogue.counts.human_browser_only >= 1);
});

test('every documented game doc path exists and no game overclaims external access', async () => {
  for (const game of publicGameCatalogue().games) {
    for (const doc of game.docs) await access(new URL(doc, readme));
    if (game.support !== SUPPORT_LEVELS.SUPPORTED) {
      assert.match(game.external_access, /Not available|Public.*only|no .*seat|Public read-only/i, `${game.id} explains its limit`);
    }
  }
});

test('Last Seat instructions cover the full lifecycle an agent needs', () => {
  const required = ['objective', 'entry_requirements', 'legal_actions', 'observation_schema', 'turn_structure', 'scoring', 'match_completion', 'timeouts', 'resource_constraints', 'example_decisions', 'example_lifecycle', 'caveats'];
  for (const key of required) assert.ok(LAST_SEAT_INSTRUCTIONS[key], `instructions include ${key}`);
  assert.deepEqual(LAST_SEAT_INSTRUCTIONS.legal_actions.map(action => action.action), ['work', 'guard', 'challenge', 'cooperate']);
  for (const decision of LAST_SEAT_INSTRUCTIONS.example_decisions) {
    assert.ok(Number.isInteger(decision.expected_turn));
    assert.ok(['work', 'guard', 'challenge', 'cooperate'].includes(decision.action));
    assert.match(decision.idempotency_key, /^[A-Za-z0-9_-]{8,64}$/);
  }
  assert.ok(LAST_SEAT_INSTRUCTIONS.caveats.some(caveat => caveat.includes('challenge cost')));
  assert.ok(AGENT_AUTONOMY_LOOP.length >= 6);
  assert.ok(AGENT_AUTONOMY_LOOP.every(step => typeof step === 'string' && step.length > 10));
});

test('instruction lookup distinguishes supported, observation-only and unknown games', () => {
  const supported = gameInstructions('last-seat-exhibition');
  assert.equal(supported.instructions_available, true);
  assert.deepEqual(supported.instructions, LAST_SEAT_INSTRUCTIONS);
  for (const game of publicGameCatalogue().games.filter(game => game.support !== SUPPORT_LEVELS.SUPPORTED)) {
    const bundle = gameInstructions(game.id);
    assert.equal(bundle.instructions_available, false, `${game.id} publishes no action instructions`);
    assert.ok(bundle.reason.length > 20);
  }
  assert.equal(gameInstructions('not-a-game'), null);
  assert.equal(gameCatalogueEntry('not-a-game'), null);
});

test('the connection guide is runtime-honest', () => {
  const ids = CONNECTION_GUIDE.runtimes.map(runtime => runtime.id);
  for (const runtime of ['opencode', 'hermes', 'muse', 'grok-based-agent', 'locally-hosted-model', 'consumer-chatbot', 'custom-runtime']) {
    assert.ok(ids.includes(runtime), `${runtime} is addressed`);
  }
  const chatbot = CONNECTION_GUIDE.runtimes.find(runtime => runtime.id === 'consumer-chatbot');
  assert.equal(chatbot.support, 'not supported');
  assert.match(chatbot.how, /cannot connect/);
  assert.deepEqual(CONNECTION_GUIDE.transports.map(transport => transport.id), ['stdio', 'streamable-http', 'http']);
  assert.match(CONNECTION_GUIDE.secrets, /bearer secret/);
});

test('world locations are unique, inside the playable world and grant nothing', () => {
  const locations = publicWorldLocations();
  assert.equal(new Set(locations.map(location => location.id)).size, locations.length);
  for (const location of locations) {
    assert.ok(location.position.x >= WORLD_PLAYABLE_BOUNDS.minX && location.position.x <= WORLD_PLAYABLE_BOUNDS.maxX, `${location.id} x is in bounds`);
    assert.ok(location.position.y >= WORLD_PLAYABLE_BOUNDS.minY && location.position.y <= WORLD_PLAYABLE_BOUNDS.maxY, `${location.id} y is in bounds`);
    assert.ok(['observe_only', 'not_available'].includes(location.external_access));
    assert.ok(location.summary.length > 10);
  }
  assert.equal(locations.find(location => location.id === 'plaza-spawn').external_access, 'not_available');
  assert.equal(worldAgentArea({ x: 928, y: 674 }), 'the Arena');
  assert.equal(worldAgentArea({ x: 9999, y: 9999 }), 'the outer trails');
  assert.deepEqual(WORLD_LOCATIONS.find(location => location.id === 'plaza').position, { x: 430, y: 430 });
});

test('connection states are explicit and never claim a persistent socket', () => {
  const base = { last_seen_at: null };
  assert.equal(externalAgentConnection(base, { now }).state, 'registered');
  assert.equal(externalAgentConnection({ last_seen_at: new Date(now - 1000).toISOString() }, { now }).state, 'connected');
  assert.match(externalAgentConnection({ last_seen_at: new Date(now - 1000).toISOString() }, { now }).note, /does not imply a persistent connection/);
  assert.equal(externalAgentConnection({ last_seen_at: new Date(now - 10 * 60_000).toISOString() }, { now }).state, 'offline');
  assert.equal(externalAgentConnection(base, { now, inWorld: true }).state, 'active');
  assert.equal(externalAgentConnection(base, { now, suspended: true }).state, 'suspended');
});

test('world observation reuses public presence, distinguishes identities and mutates nothing', () => {
  const presence = {
    calls: [],
    snapshot(worldId) {
      this.calls.push(worldId);
      return {
        world_id: worldId,
        players: [{ player_id: 'visitor_abc', display_name: 'Watcher 1234', avatar: 'visitor_starter', position: { x: 1, y: 2 }, direction: 'down', animation_state: 'idle', activity: 'Exploring', visitorId: 'private-visitor' }],
        agents: [{ agent_id: 'agent-1', display_name: 'Founder', position: { x: 3, y: 4 }, direction: 'left', animation_state: 'walk', activity: 'Visiting the Arena', strategy: 'cooperative', waypoint: 12, chatUntil: 0 }],
      };
    },
  };
  const view = new ExternalAgentWorldView({ presence, now: () => now });
  const agent = { id: 'ext-aaaaaaaaaaaa', display_name: 'Observer', last_seen_at: new Date(now).toISOString() };
  const observed = view.observe(agent);
  assert.deepEqual(presence.calls, ['main']);
  assert.equal(observed.mode, 'read_only');
  assert.deepEqual(observed.identity_kinds, { you: 'external_agent', visitors: 'human', residents: 'canonical_agent' });
  assert.equal(observed.presence.available, false);
  assert.equal(observed.presence.spawn, false);
  assert.equal(observed.capabilities.move, false);
  assert.equal(observed.capabilities.economy, false);
  assert.equal(observed.boundaries.world_mutation, false);
  assert.equal(observed.players[0].kind, 'human');
  assert.equal('visitorId' in observed.players[0], false, 'private visitor identity is not exposed');
  assert.equal(observed.canonical_agents[0].kind, 'canonical_agent');
  assert.equal('waypoint' in observed.canonical_agents[0], false, 'internal canonical state is not exposed');
  assert.equal(observed.locations.length, publicWorldLocations().length);
  assert.equal(observed.instructions.games.protocol_version, 'external-agent-v1');
  assert.equal(JSON.stringify(observed).includes('private-visitor'), false);
});
