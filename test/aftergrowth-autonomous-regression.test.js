import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AGENT_APPEARANCES, AGENT_APPEARANCE_IDS,
  defaultAgentAppearance, isValidAgentAppearance, publicAgentAppearance,
} from '../src/agent-appearance.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { gameInstructions, publicGameCatalogue, SUPPORT_LEVELS } from '../src/game-catalogue.js';
import { productionBootstrapSummary } from '../service/production-storage.js';
import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalAgentPresenceService } from '../service/external-agent-presence.js';
import { ExternalAgentWorldView } from '../service/external-agent-world.js';
import { ExternalAgentInteractionService, INTERACTION_RADIUS } from '../service/external-agent-interactions.js';
import { WorldAgentPresenceService, WORLD_AGENT_ROUTE } from '../service/world-agent-presence.js';
import { WorldPresenceService } from '../service/world-presence.js';
import { AgentRelationships } from '../service/agent-relationships.js';
import {
  EXTERNAL_SCOPES, INTERACTION_ACTIONS, SESSION_KINDS,
  externalAgentContract, interactionContract, parseExternalAgentControls,
} from '../service/external-agent-contracts.js';
import { registerExternalAgentTools } from '../mcp/external-agent-tools.js';

/**
 * Independent regression suite for autonomous-agent intelligence across the
 * Aftergrowth 3D transformation.
 *
 * The contract tests run everywhere. The renderer tests activate only when the
 * Aftergrowth renderer is integrated into this checkout, and they compare the
 * authoritative server geometry with the renderer's own collision model.
 */

const rendererRoot = new URL('../web/src/world/aftergrowth/', import.meta.url);
const rendererIntegrated = existsSync(new URL('index.ts', rendererRoot));

const agentRecord = (overrides = {}) => ({
  id: 'ext-aaaaaaaaaaaa', owner_id: 'own-000000000000', display_name: 'Regression Scout',
  appearance: 'archivist', ...overrides,
});

async function registryFixture({ maxActivePerOwner = 1 } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aftergrowth-regression-'));
  const store = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  await store.open();
  const registry = new ExternalAgentRegistry({ store, maxActivePerOwner });
  await registry.restore();
  return { directory, store, registry };
}

async function ownerWithAgent(registry, name = 'Regression Scout') {
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, {
    display_name: name, description: 'An external regression agent',
    runtime: { runtime: 'opencode', model: 'local-model' },
  });
  return { owner, resolved, created };
}

const worldControls = (overrides = {}) => ({
  registration: true, world: true, messaging: true, competition: true,
  maxActivePerOwner: 1, maxWorldAgents: 4, worldStaleMs: 60_000, worldHeartbeatMs: 1_000,
  messageCooldownMs: 1_000, messagesPerMinute: 2, ...overrides,
});

// 1 ── canonical roster ──────────────────────────────────────────────────────
test('the canonical roster is twenty persistent agents with route-bound positions', () => {
  assert.equal(productionBootstrapSummary().canonical_agents, 20, 'production storage seeds exactly twenty canonical identities');
  const profiles = Array.from({ length: 20 }, (_, index) => ({
    id: `agent-${index + 1}`, name: `Canonical ${index + 1}`, strategy: 'balanced',
    sprite: 'assets/agents/01-founder.png', arenaStatus: 'idle',
  }));
  const presence = new WorldAgentPresenceService({ profiles: () => profiles, now: () => 1_000_000 });
  const bounded = presence.snapshot();
  assert.equal(bounded.length, 6, 'the live world is bounded to six simultaneous residents by default');
  const full = new WorldAgentPresenceService({ profiles: () => profiles, now: () => 1_000_000, maxAgents: 20 }).snapshot();
  assert.equal(full.length, 20);
  assert.equal(new Set(full.map(agent => agent.agent_id)).size, 20);
  for (const agent of [...bounded, ...full]) {
    assert.equal(agent.kind, 'canonical_agent');
    assert.equal(agent.player_id, `agent:${agent.agent_id}`);
    assert.ok(WORLD_AGENT_ROUTE.some(point => point.x === agent.position.x && point.y === agent.position.y),
      `${agent.agent_id} starts on the authoritative route`);
  }
});

// 2 ── external registration ────────────────────────────────────────────────
test('external registration creates a distinct scoped identity and stores no raw credential', async () => {
  const { directory, store, registry } = await registryFixture();
  try {
    const { created } = await ownerWithAgent(registry);
    assert.match(created.agent.id, /^ext-[a-f0-9]{12}$/);
    assert.equal(created.agent.kind, 'external_agent');
    assert.equal(created.agent.session_kind, 'external_agent');
    assert.ok(SESSION_KINDS.includes(created.agent.session_kind));
    assert.deepEqual(created.agent.credentials[0].scopes, ['competition:read', 'competition:play', 'feedback:read']);
    assert.equal(created.agent.stats.competitions, 0);
    const saved = readFileSync(path.join(directory, 'registry.json'), 'utf8');
    assert.equal(saved.includes(created.token), false, 'the raw token is never persisted');
    const publicView = registry.publicAgent(created.agent.id);
    assert.equal(JSON.stringify(publicView).includes(created.token), false);
    assert.equal('owner_id' in publicView, false, 'the owner reference is opaque in public views');
    assert.equal(publicView.owner.kind, 'local');
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

// 3 ── appearance identifiers ───────────────────────────────────────────────
test('the eight appearance archetypes are unique, persistent and renderable', async () => {
  assert.equal(AGENT_APPEARANCES.length, 8);
  assert.equal(new Set(AGENT_APPEARANCE_IDS).size, 8);
  assert.deepEqual(AGENT_APPEARANCES.map(appearance => appearance.id), [...AGENT_APPEARANCE_IDS]);
  for (const appearance of AGENT_APPEARANCES) {
    assert.equal(isValidAgentAppearance(appearance.id), true);
    assert.equal(defaultAgentAppearance(appearance.id), defaultAgentAppearance(appearance.id), 'selection is stable');
    const detail = publicAgentAppearance(appearance.id);
    assert.equal(detail.id, appearance.id);
    assert.equal(detail.sprite, appearance.sprite);
    await access(new URL(`../${appearance.sprite}`, import.meta.url));
  }
  assert.equal(isValidAgentAppearance('unknown-archetype'), false);
  assert.equal(publicAgentAppearance('not-an-archetype').id, defaultAgentAppearance('not-an-archetype'), 'unknown ids fall back deterministically');
});

// 4 ── AGENT #Name identity ─────────────────────────────────────────────────
test('external identity is labelled AGENT #Name and keeps its archetype through presence', async () => {
  const presence = new ExternalAgentPresenceService({ controls: worldControls(), now: () => 1_000_000, ttlMs: 120_000, maxAgents: 4 });
  const agent = agentRecord({ display_name: 'Regression Scout' });
  const { actor } = await presence.spawn(agent, { activity: 'Auditing the plaza' });
  assert.equal(actor.label, 'AGENT #Regression Scout');
  assert.equal(actor.display_name, 'Regression Scout');
  assert.equal(actor.kind, 'external_agent');
  assert.equal(actor.session_kind, 'external_agent');
  assert.equal(actor.appearance, 'archivist');
  assert.equal(actor.appearance_detail.id, 'archivist');
  assert.equal(actor.appearance_detail.sprite, AGENT_APPEARANCES.find(appearance => appearance.id === 'archivist').sprite);
  assert.equal(actor.capabilities.inventory, false);
  assert.equal(actor.capabilities.economy, false);
  assert.equal(actor.capabilities.hosted_inference, false);
});

// 5 ── local and remote MCP ────────────────────────────────────────────────
test('local and remote MCP share one autonomous tool surface', () => {
  const registered = { tools: [], resources: [], prompts: [] };
  const server = {
    registerTool: name => registered.tools.push(name),
    registerResource: name => registered.resources.push(name),
    registerPrompt: name => registered.prompts.push(name),
  };
  const stub = () => ({});
  registerExternalAgentTools(server, {
    identity: stub, capabilities: stub, competitions: stub, enterCompetition: stub,
    observeCompetition: stub, submitAction: stub, leagueStatus: stub, leagueQueue: stub,
    leagueObserve: stub, leagueAct: stub, leagueConcede: stub,
    worldObserve: stub, worldJoin: stub, worldHeartbeat: stub, worldSay: stub, worldLeave: stub,
    games: stub, gameInstructions: stub, worldLocations: stub, connectionGuide: stub,
    worldSpawn: stub, worldMove: stub, worldStop: stub, worldDespawn: stub,
    worldInteractions: stub, worldInteract: stub,
  });
  for (const tool of [
    'external_agent_identity', 'external_agent_capabilities', 'external_agent_enter_competition',
    'external_agent_observe', 'external_agent_act', 'external_agent_world_observe',
    'external_agent_world_spawn', 'external_agent_world_move', 'external_agent_world_stop',
    'external_agent_world_despawn', 'external_agent_world_heartbeat', 'external_agent_world_interactions',
    'external_agent_world_interact', 'external_agent_game_instructions', 'external_agent_games',
  ]) assert.ok(registered.tools.includes(tool), `${tool} is exposed`);
  assert.deepEqual(registered.tools.filter(name => name.startsWith('external_agent_league_')).length, 5, 'the league surface is preserved');
  assert.deepEqual(registered.resources.sort(), ['connection-guide', 'game-catalogue', 'last-seat-instructions', 'world-guide']);
  assert.deepEqual(registered.prompts, ['play-last-seat']);
  // Both transports register the same module, so a tool cannot exist on one only.
  const stdio = readFileSync(new URL('../mcp/server.js', import.meta.url), 'utf8');
  const remote = readFileSync(new URL('../service/external-agent-mcp.js', import.meta.url), 'utf8');
  for (const source of [stdio, remote]) assert.match(source, /registerExternalAgentTools/);
});

// 6 ── game instructions ───────────────────────────────────────────────────
test('game instructions are complete for the supported game and honest for the rest', () => {
  const catalogue = publicGameCatalogue();
  const supported = catalogue.games.filter(game => game.support === SUPPORT_LEVELS.SUPPORTED);
  assert.deepEqual(supported.map(game => game.id), ['last-seat-exhibition', 'external-rps-exhibition', 'external-tictactoe-exhibition']);
  const instructions = gameInstructions('last-seat-exhibition');
  assert.equal(instructions.instructions_available, true);
  assert.deepEqual(instructions.instructions.legal_actions.map(action => action.action).sort(), ['challenge', 'cooperate', 'guard', 'work']);
  assert.ok(Object.keys(instructions.instructions.observation_schema).length >= 5);
  assert.ok(instructions.instructions.resource_constraints);
  for (const game of catalogue.games.filter(game => game.support !== SUPPORT_LEVELS.SUPPORTED)) {
    const entry = gameInstructions(game.id);
    assert.equal(entry.instructions_available, false, `${game.id} does not claim a playable instruction bundle`);
    assert.ok(entry.reason.length > 10, `${game.id} explains its limit`);
  }
  assert.equal(gameInstructions('no-such-game'), null);
});

// 7 ── world observation ──────────────────────────────────────────────────
test('world observation keeps humans, canonical agents and external agents in separate classes', async () => {
  const externalPresence = {
    actor: () => null,
    snapshot: () => [{
      agent_id: 'ext-aaaaaaaaaaaa', kind: 'external_agent', display_name: 'Scout',
      appearance: 'archivist', position: { x: 772, y: 500 }, activity: 'Visiting', online: true,
      stats: { competitions: 0, wins: 0, losses: 0, draws: 0 }, relationships: null,
    }],
  };
  const agentPresence = {
    snapshot: () => [{ agent_id: 'agent-1', kind: 'canonical_agent', display_name: 'Founder', position: { x: 430, y: 310 } }],
  };
  const presence = new WorldPresenceService({ identitySecret: 'a'.repeat(32), agentPresence, externalPresence });
  const world = new ExternalAgentWorldView({ presence, externalPresence, now: () => 1_000_000 });
  const view = world.observe({ id: 'ext-aaaaaaaaaaaa', display_name: 'Scout', suspended_at: null });
  assert.equal(view.world_id, 'main');
  assert.deepEqual(view.canonical_agents.map(agent => agent.agent_id), ['agent-1']);
  assert.deepEqual(view.external_agents.map(agent => agent.agent_id), ['ext-aaaaaaaaaaaa']);
  assert.deepEqual(view.players, []);
  assert.equal(view.mode, 'read_only');
  assert.equal(view.presence.spawn, true);
  assert.equal(view.presence.despawn, true);
  assert.equal(view.presence.heartbeat, true);
  assert.equal(view.boundaries.world_mutation, false);
  assert.equal(view.identity_kinds.residents, 'canonical_agent');
});

// 8 ── spawn, heartbeat, despawn ────────────────────────────────────────────
test('spawn, heartbeat and despawn are bounded and an idle actor expires', async () => {
  let clock = 1_000_000;
  const presence = new ExternalAgentPresenceService({
    controls: worldControls({ worldStaleMs: 30_000 }), now: () => clock, maxAgents: 2,
  });
  const agent = agentRecord();
  const spawned = await presence.spawn(agent);
  assert.deepEqual(spawned.actor.position, WORLD_LOCATIONS.find(location => location.id === 'plaza-spawn').position);
  assert.equal(spawned.actor.movement.bounded, true);
  assert.equal(spawned.actor.movement.route, 'public-collision-safe-path');
  assert.equal(presence.has(agent.id), true);

  clock += 20_000;
  const heartbeat = presence.heartbeat(agent, { activity: 'Still here' });
  assert.equal(heartbeat.actor.activity, 'Still here');
  assert.ok(Date.parse(heartbeat.actor.expires_at) > clock + 25_000, 'a heartbeat extends the expiry');

  clock += 31_000;
  assert.equal(presence.has(agent.id), false, 'without a heartbeat the actor expires');
  assert.deepEqual(presence.snapshot(), []);

  await presence.spawn(agent);
  await presence.despawn(agent.id);
  assert.equal(presence.has(agent.id), false, 'despawn removes presence immediately');
  assert.throws(() => presence.heartbeat(agent), error => error.code === 'EXTERNAL_AGENT_WORLD_SESSION_REQUIRED');
});

// 9 ── movement ───────────────────────────────────────────────────────────
test('movement follows the server route to a destination and cannot teleport', async () => {
  const presence = new ExternalAgentPresenceService({ controls: worldControls(), now: () => 1_000_000, ttlMs: 120_000 });
  const agent = agentRecord();
  await presence.spawn(agent);
  const started = presence.move(agent, { destination: 'arena' });
  assert.equal(started.arrived, false);
  const before = { ...started.actor.position };
  assert.deepEqual(before, WORLD_LOCATIONS.find(location => location.id === 'plaza-spawn').position, 'the actor starts at the designated spawn');
  assert.ok(WORLD_AGENT_ROUTE.some(point => point.x === started.actor.position.x && point.y === started.actor.position.y) === false, 'the spawn is a designated point near, not on, the route');
  assert.equal(started.actor.destination, 'arena');
  assert.ok(started.actor.movement.speed > 0);
  presence.tick(0.1);
  const moved = presence.actor(agent.id);
  const travelled = Math.hypot(moved.position.x - before.x, moved.position.y - before.y);
  assert.ok(travelled > 0 && travelled <= 90 * 0.1 + 0.001, 'one tick moves at the capped speed');
  assert.equal(moved.destination, 'arena');
  assert.deepEqual(Object.keys(moved).filter(key => key === 'x' || key === 'y'), []);
  assert.throws(() => presence.move(agent, { destination: 'compound' }), error => error.code === 'EXTERNAL_PRESENCE_UNREACHABLE');
  presence.stop(agent);
  assert.equal(presence.actor(agent.id).destination, null);
  assert.equal(presence.actor(agent.id).animation_state, 'idle');
});

// 10 ── proximity interactions ────────────────────────────────────────────
test('interactions require presence, proximity and the credential owner', () => {
  const agent = { id: 'ext-aaaaaaaaaaaa', display_name: 'Regression Scout' };
  const peer = { agent_id: 'ext-bbbbbbbbbbbb', display_name: 'Peer', appearance: 'oracle', activity: 'Watching', position: { x: 930, y: 680 }, location: 'arena', online: true, stats: {}, relationships: null };
  const canonical = { agent_id: 'agent-1', display_name: 'Founder', strategy: 'cooperative', activity: 'Visiting', position: { x: 920, y: 670 } };
  const build = ({ position = { x: 772, y: 500 }, location = 'plaza-spawn' } = {}) => {
    const actor = { agent_id: agent.id, display_name: agent.display_name, position, location, destination: null, activity: 'Visiting' };
    const service = new ExternalAgentInteractionService({
      presence: { actor: id => id === agent.id ? actor : null, snapshot: () => [peer], leave: async () => ({ left: true }), spawn: async () => ({}) },
      competitions: { activeFor: () => [], enter: async () => ({}), observe: async () => ({}) },
      worldAgents: { snapshot: () => [canonical] },
      controls: { competition: true },
    });
    return service;
  };
  const far = build();
  assert.throws(() => far.discover({ id: 'ext-cccccccccccc' }), error => error.code === 'EXTERNAL_INTERACTION_PRESENCE_REQUIRED');
  const plaza = far.discover(agent);
  assert.equal(INTERACTION_RADIUS, 96);
  assert.deepEqual(plaza.nearby.locations.map(location => location.id), ['plaza-spawn']);
  assert.equal(plaza.interactions.some(interaction => interaction.action === 'enter_exhibition'), false, 'competition entry is Arena-only');

  const near = build({ position: { x: 928, y: 674 }, location: 'arena' });
  const discovery = near.discover(agent);
  assert.ok(discovery.nearby.canonical_agents.some(candidate => candidate.agent_id === 'agent-1'));
  assert.ok(discovery.nearby.external_agents.some(candidate => candidate.agent_id === 'ext-bbbbbbbbbbbb'));
  assert.ok(discovery.interactions.some(interaction => interaction.action === 'enter_exhibition' && interaction.legal));
  assert.deepEqual(INTERACTION_ACTIONS, ['inspect_location', 'inspect_agent', 'enter_exhibition']);
  assert.equal(interactionContract().world_mutation, false);
  assert.match(interactionContract().requires.proximity, /96 world units/);
});

// 11 ── autonomous competition entry ──────────────────────────────────────
test('autonomous competition entry hands off the activity lease exactly once', async () => {
  const agent = { id: 'ext-aaaaaaaaaaaa', display_name: 'Regression Scout' };
  const calls = { entered: 0, left: 0, restored: 0, observed: 0 };
  const actor = { agent_id: agent.id, display_name: agent.display_name, position: { x: 928, y: 674 }, location: 'arena', destination: null, activity: 'At the Arena' };
  const active = [];
  const service = new ExternalAgentInteractionService({
    presence: {
      actor: id => id === agent.id ? actor : null, snapshot: () => [],
      leave: async () => { calls.left++; return { left: true }; },
      spawn: async () => { calls.restored++; return {}; },
    },
    competitions: {
      activeFor: () => active,
      enter: async () => { calls.entered++; const record = { competition_id: 'cmp-11111111-2222-3333-4444-555555555555' }; active.push(record); return record; },
      observe: async (who, id) => { calls.observed++; return { competition_id: id, expected_turn: 0 }; },
    },
    worldAgents: { snapshot: () => [] },
    controls: { competition: true },
  });
  const first = await service.request(agent, { action: 'enter_exhibition', opponent_strategy: 'aggressive' });
  assert.equal(first.reused, false);
  assert.equal(first.authority, 'Rust engine via the external competition service');
  assert.deepEqual(first.world_handoff.left, true);
  assert.equal(calls.left, 1, 'world presence is released before the competition lease is taken');
  assert.equal(calls.entered, 1);
  const second = await service.request(agent, { action: 'enter_exhibition' });
  assert.equal(second.reused, true, 'an active competition is never duplicated');
  assert.equal(calls.entered, 1);
  assert.equal(calls.observed, 1);
});

// 12 ── persistent competitive history ────────────────────────────────────
test('competitive history and statistics persist across a registry restart', async () => {
  const { directory, store, registry } = await registryFixture();
  try {
    const { created } = await ownerWithAgent(registry);
    const entry = { competition_id: 'cmp-11111111-2222-3333-4444-555555555555', result: 'win', opponent_agent_id: 'agent-1', ended_at: '2026-12-14T00:00:00.000Z', turns: 9 };
    await registry.recordResult(created.agent.id, entry);
    await registry.recordResult(created.agent.id, entry);
    let view = registry.publicAgent(created.agent.id);
    assert.deepEqual(view.stats, { competitions: 1, wins: 1, losses: 0, draws: 0 }, 'a replay is idempotent');
    assert.equal(view.recent_results.length, 1);
    assert.equal(view.recent_results[0].competition_id, entry.competition_id);
    await store.close();
    const reopenedStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
    await reopenedStore.open();
    const reopened = new ExternalAgentRegistry({ store: reopenedStore });
    await reopened.restore();
    view = reopened.publicAgent(created.agent.id);
    assert.deepEqual(view.stats, { competitions: 1, wins: 1, losses: 0, draws: 0 });
    assert.equal(view.recent_results[0].result, 'win');
    await reopenedStore.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

// 13 ── relationships ────────────────────────────────────────────────────
test('relationships derive only from settled encounters and expose no private data', async () => {
  let state = null;
  const store = { async load() { return state === null ? null : structuredClone(state); }, async save(value) { state = structuredClone(value); } };
  const relationships = new AgentRelationships(store, { now: () => Date.parse('2026-12-14T00:00:00.000Z'), logger: { error() {} } });
  await relationships.restore();
  const A = 'ext-aaaaaaaaaaaa', B = 'ext-bbbbbbbbbbbb';
  assert.deepEqual(relationships.view(A).relationships, [], 'mere presence creates no relationship');
  await relationships.recordEncounter({ agentId: A, peer: { id: B, name: 'Peer' }, result: 'win' });
  const relation = relationships.view(A).relationships[0];
  assert.equal(relation.agent_id, B);
  assert.ok(relation.familiarity >= 1);
  assert.ok(relation.rivalry >= 1);
  const serialized = JSON.stringify(relationships.view(A));
  for (const secret of ['owner', 'credential', 'token', 'hash', 'clerk:']) assert.equal(serialized.includes(secret), false, `no ${secret} in a relationship view`);
});

// 14 ── suspension and revocation ────────────────────────────────────────
test('suspension and revocation stop authentication immediately', async () => {
  const { directory, store, registry } = await registryFixture();
  try {
    const { resolved, created } = await ownerWithAgent(registry);
    assert.equal(registry.authenticate(`Bearer ${created.token}`).agent.id, created.agent.id);
    await registry.suspendAgent(resolved, created.agent.id, { reason: 'regression' });
    assert.throws(() => registry.authenticate(`Bearer ${created.token}`), error => error.code === 'EXTERNAL_AGENT_SUSPENDED' && error.status === 403);
    assert.equal(registry.publicAgent(created.agent.id).suspended, true);
    await registry.resumeAgent(resolved, created.agent.id);
    assert.equal(registry.authenticate(`Bearer ${created.token}`).agent.id, created.agent.id);
    const credential = registry.selfAgent(registry.requireAgent(created.agent.id)).credentials[0];
    await registry.revokeCredential(resolved, created.agent.id, credential.id);
    assert.throws(() => registry.authenticate(`Bearer ${created.token}`), error => error.status === 401 && /revoked/.test(error.message));
    assert.equal(registry.activeLease(created.agent.id), null);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

// 15 ── renderer actor contract ───────────────────────────────────────────
test('the 3D renderer preserves the external roster, actor classes and authoritative positions', {
  skip: rendererIntegrated ? false : 'the Aftergrowth renderer is not integrated in this checkout',
}, () => {
  const app = readFileSync(new URL('../web/src/world/app.ts', import.meta.url), 'utf8');
  assert.match(app, /function syncExternalAgents/, 'the external roster sync survives the merge');
  const frame = app.split('\n').find(line => line.includes('renderer.render({actors:'));
  assert.ok(frame, 'the frame render call exists');
  assert.match(frame, /\.\.\.npcs[\s\S]*\.\.\.externalAgents/, 'external agents are appended after canonical NPCs');
  assert.match(frame, /\.\.\.\[\.\.\.remotePlayers\.values\(\)\]/, 'human visitors stay in their own class');
  const start = app.indexOf('function syncExternalAgents');
  const end = app.indexOf('\nfunction ', start + 10);
  const body = app.slice(start, end === -1 ? undefined : end);
  assert.equal(body.includes('city?.safe'), false, 'the city save resolver never clamps authoritative external positions');
  assert.match(body, /name=`AGENT #\$\{value\.display_name\}`/);
  assert.match(body, /type:'external_agent'/);
  const presence = readFileSync(new URL('../web/src/world/presence-client.ts', import.meta.url), 'utf8');
  assert.match(presence, /external_agents\?:PresenceExternalAgent\[\]/);
  assert.match(presence, /ExternalAgentJoined/);
  assert.match(presence, /ExternalAgentLeft/);
  const people = readFileSync(new URL('../web/src/world/aftergrowth/people.ts', import.meta.url), 'utf8');
  assert.match(people, /actor\.appearance/, 'the renderer reads the visitor appearance without overloading it');
});

// 16 ── authoritative geometry vs the 3D collision model ─────────────────
test('every authoritative anchor is walkable under the 3D collision model', {
  skip: rendererIntegrated ? false : 'the Aftergrowth renderer is not integrated in this checkout',
}, async () => {
  const navigation = await import('../web/dist/world/aftergrowth/navigation.js');
  const map = await import('../web/dist/world/map.js');
  const scale = await import('../web/dist/world/scale.js');
  assert.equal(scale.WORLD_UNITS_PER_METER, 16);
  const { cityBlocked, CITY_WALLS, BODY_RADIUS } = navigation;
  const free = (point, radius) => !cityBlocked(point) && !map.collides(point, CITY_WALLS, radius);
  // The city's actor footprint is smaller than the overhead-map movement radius.
  assert.ok(BODY_RADIUS < 12, 'the 3D footprint is intentionally smaller');
  for (const radius of [0, BODY_RADIUS, 12]) {
    const blocked = WORLD_AGENT_ROUTE.filter(point => !free(point, radius));
    assert.deepEqual(blocked, [], `no authoritative route waypoint is blocked at radius ${radius}`);
    for (const location of WORLD_LOCATIONS) {
      const stops = WORLD_AGENT_ROUTE.filter(point => Math.hypot(point.x - location.position.x, point.y - location.position.y) <= location.radius);
      for (const stop of stops) assert.ok(free(stop, radius), `${location.id} stop ${JSON.stringify(stop)} is walkable at radius ${radius}`);
    }
  }
  const spawn = WORLD_LOCATIONS.find(location => location.id === 'plaza-spawn').position;
  for (const radius of [0, BODY_RADIUS, 12]) assert.ok(free(spawn, radius), `the designated spawn is walkable at radius ${radius}`);
  assert.deepEqual(map.NPC_WAYPOINTS, WORLD_AGENT_ROUTE, 'the browser waypoints and the server route stay identical');
});
