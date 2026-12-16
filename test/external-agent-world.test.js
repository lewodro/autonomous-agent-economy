import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalAgentWorldService } from '../service/external-agent-presence.js';
import {
  EXTERNAL_SCOPES,
  SESSION_KINDS,
  externalAgentContract,
  parseExternalAgentControls,
} from '../service/external-agent-contracts.js';
import { defaultAgentAppearance, publicAgentAppearance } from '../src/agent-appearance.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';

async function fixture({ maxActivePerOwner = 1 } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-agent-world-'));
  const store = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  await store.open();
  let clock = Date.parse('2026-12-13T12:00:00.000Z');
  const now = () => clock;
  const advance = ms => { clock += ms; };
  const registry = new ExternalAgentRegistry({ store, now, maxActivePerOwner });
  await registry.restore();
  return { directory, store, registry, now, advance };
}

async function ownerWithAgent(registry, name = 'Scout One') {
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: name, description: 'A test external agent', runtime: { runtime: 'opencode', model: 'local-model' } });
  return { owner, resolved, created };
}

async function agentForOwner(registry, resolved, name) {
  return registry.createAgent(resolved, { display_name: name, description: 'A test external agent', runtime: { runtime: 'opencode', model: 'local-model' } });
}

const controls = overrides => ({
  registration: true, world: true, messaging: true, competition: true,
  maxActivePerOwner: 1, maxWorldAgents: 2, worldStaleMs: 60_000, worldHeartbeatMs: 1_000,
  messageCooldownMs: 1_000, messagesPerMinute: 2, ...overrides,
});

test('emergency controls are independent and default conservatively', () => {
  const defaults = parseExternalAgentControls({});
  assert.equal(defaults.registration, true);
  assert.equal(defaults.competition, true);
  assert.equal(defaults.world, false);
  assert.equal(defaults.messaging, false);
  assert.equal(defaults.maxActivePerOwner, 1);

  const configured = parseExternalAgentControls({
    EXTERNAL_AGENTS_REGISTRATION_ENABLED: 'false',
    EXTERNAL_AGENTS_WORLD_ENABLED: 'true',
    EXTERNAL_AGENTS_MESSAGING_ENABLED: '0',
    EXTERNAL_AGENTS_COMPETITION_ENABLED: 'no',
    EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER: '3',
    EXTERNAL_AGENTS_WORLD_MAX_AGENTS: '5',
  });
  assert.equal(configured.registration, false);
  assert.equal(configured.world, true);
  assert.equal(configured.messaging, false);
  assert.equal(configured.competition, false);
  assert.equal(configured.maxActivePerOwner, 3);
  assert.equal(configured.maxWorldAgents, 5);

  assert.throws(() => parseExternalAgentControls({ EXTERNAL_AGENTS_WORLD_ENABLED: 'sometimes' }), /must be a boolean/);
  assert.throws(() => parseExternalAgentControls({ EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER: '11' }), /must be an integer/);
});

test('the shared contract separates session kinds and grants no authority or inference', () => {
  const contract = externalAgentContract(controls({}), { competitionCapabilities: { competition_types: [] } });
  assert.deepEqual(contract.session_kinds, SESSION_KINDS);
  assert.deepEqual(contract.session_kinds, ['human', 'canonical_npc', 'external_agent']);
  assert.equal(contract.identity.owner_required, true);
  assert.match(contract.identity.separation, /never authenticates the owner/);
  assert.equal(contract.boundaries.owner_account, false);
  assert.equal(contract.boundaries.wallet, false);
  assert.equal(contract.boundaries.treasury, false);
  assert.equal(contract.boundaries.operator_routes, false);
  assert.equal(contract.boundaries.world_mutation, false);
  assert.equal(contract.boundaries.hosted_inference, false);
  assert.match(contract.boundaries.inference, /supplies its own inference/);
  assert.deepEqual(contract.default_scopes, ['competition:read', 'competition:play', 'feedback:read']);
  assert.deepEqual([...EXTERNAL_SCOPES], ['competition:read', 'competition:play', 'world:read', 'world:presence', 'world:say', 'feedback:read']);
  assert.equal(contract.presence.enabled, true);
  assert.equal(contract.messaging.persisted, false);
  assert.equal(contract.controls.max_active_agents_per_owner, 1);
});

test('public identity exposes an opaque owner reference, a stable look and no account material', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const { owner, created } = await ownerWithAgent(registry);
    const view = registry.publicAgent(created.agent.id);
    assert.equal(view.kind, 'external_agent');
    assert.equal(view.session_kind, 'external_agent');
    assert.deepEqual(view.owner, { owner_id: owner.owner_id, kind: 'local' });
    assert.equal('owner_id' in view, false);
    assert.equal('credentials' in view, false);
    // No relationship service is injected here, so the view makes no social
    // claim rather than running a second relationship implementation.
    assert.equal(view.relationships, null);
    assert.equal(view.label, `AGENT #${created.agent.display_name}`);
    assert.deepEqual(view.appearance, publicAgentAppearance(defaultAgentAppearance(created.agent.id)));
    assert.deepEqual(registry.publicAgent(created.agent.id).appearance, view.appearance, 'appearance is stable');
    const serialized = JSON.stringify(view);
    for (const secret of [created.token, owner.owner_token]) assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes('key_hash'), false);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('one durable activity lease per owner is enforced, renewed and released', async () => {
  const { directory, store, registry, advance } = await fixture({ maxActivePerOwner: 1 });
  try {
    const first = await ownerWithAgent(registry, 'First Agent');
    const second = await agentForOwner(registry, first.resolved, 'Second Agent');

    const lease = await registry.acquireActive(first.created.agent.id, 'world', 10_000);
    assert.equal(lease.kind, 'world');
    assert.equal(lease.owner_id, first.resolved.id);
    await assert.rejects(() => registry.acquireActive(second.agent.id, 'league', 10_000), error => error.code === 'EXTERNAL_AGENT_ACTIVE_LIMIT' && error.status === 429);
    await assert.rejects(() => registry.acquireActive(first.created.agent.id, 'competition', 10_000), error => error.code === 'EXTERNAL_AGENT_ALREADY_ACTIVE' && error.status === 409);
    assert.deepEqual(registry.activeCounts(), { total: 1, owners: 1, by_kind: { world: 1, competition: 0, league: 0 } });

    advance(5_000);
    assert.equal(registry.renewActive(first.created.agent.id, 'world', 10_000), true);
    advance(10_000);
    assert.equal(registry.renewActive(first.created.agent.id, 'world', 10_000), false, 'a lease cannot be renewed after expiry');
    assert.equal(registry.activeLease(first.created.agent.id), null);

    const other = await registry.acquireActive(second.agent.id, 'league', 10_000);
    assert.equal(other.kind, 'league');
    await registry.releaseActive(second.agent.id, 'league');
    assert.equal(registry.activeCounts().total, 0);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the configured owner limit allows more than one active agent only when raised', async () => {
  const { directory, store, registry } = await fixture({ maxActivePerOwner: 2 });
  try {
    const first = await ownerWithAgent(registry, 'First Agent');
    const second = await agentForOwner(registry, first.resolved, 'Second Agent');
    await registry.acquireActive(first.created.agent.id, 'world', 10_000);
    await registry.acquireActive(second.agent.id, 'competition', 10_000);
    assert.equal(registry.activeCounts().total, 2);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('world presence is operator-gated, landmark-bound, sanitised and expiring', async () => {
  const { directory, store, registry, advance } = await fixture();
  const events = [];
  const disabled = new ExternalAgentWorldService({ registry, controls: controls({ world: false }) });
  try {
    const { created } = await ownerWithAgent(registry);
    const agent = registry.requireAgent(created.agent.id);

    await assert.rejects(() => disabled.join(agent, {}), error => error.code === 'EXTERNAL_AGENT_CAPABILITY_DISABLED' && error.status === 403);

    const world = new ExternalAgentWorldService({ registry, controls: controls({ messagesPerMinute: 1 }), now: () => registry.now() });
    world.setEmitter((type, payload) => events.push({ type, payload }));

    const joined = await world.join(agent, { activity: 'Reading\u0000 the board  ' });
    assert.equal(joined.rejoined, false);
    assert.equal(joined.external_agent.activity, 'Reading the board');
    assert.equal(joined.external_agent.session_kind, 'external_agent');
    assert.deepEqual(joined.external_agent.position, WORLD_LOCATIONS.find(location => location.id === 'plaza-spawn').position, 'the server chooses the spawn');
    assert.equal(joined.external_agent.capabilities.move, true);
    assert.equal(joined.external_agent.capabilities.hosted_inference, false);
    assert.equal(world.snapshot().length, 1);

    const rejoined = await world.join(agent, { activity: 'Watching the Arena' });
    assert.equal(rejoined.rejoined, true);
    assert.equal(rejoined.external_agent.activity, 'Watching the Arena');

    const immediate = world.heartbeat(agent, {});
    assert.equal(immediate.external_agent.agent_id, agent.id);
    advance(1_000);
    const heartbeat = world.heartbeat(agent, { activity: 'Still watching' });
    assert.equal(heartbeat.external_agent.activity, 'Still watching');

    // Messaging is a separate switch, and messages are ephemeral notices.
    const quiet = new ExternalAgentWorldService({ registry, controls: controls({ messaging: false }), now: () => registry.now() });
    // The quiet service has no presence for this agent, so join first.
    await quiet.join(agent, {});
    assert.throws(() => quiet.say(agent, { text: 'hello' }), error => error.code === 'EXTERNAL_AGENT_CAPABILITY_DISABLED');

    const said = world.say(agent, { text: '  Hello\u0007 plaza  ' });
    assert.equal(said.message.text, 'Hello plaza');
    assert.equal(said.message.kind, 'external_agent');
    assert.equal(world.recentMessages().length, 1);
    assert.throws(() => world.say(agent, { text: 'again' }), error => error.code === 'EXTERNAL_AGENT_MESSAGE_RATE_LIMITED');

    const health = world.health();
    assert.equal(health.enabled, true);
    assert.equal(health.messaging_enabled, true);
    assert.equal(health.limits.max_active_agents_per_owner, 1);
    assert.equal(health.inference, 'self-funded by the external runtime');
    assert.ok(events.some(event => event.type === 'ExternalAgentJoined'));
    assert.ok(events.some(event => event.type === 'ExternalAgentSaid'));

    advance(61_000);
    assert.equal(world.snapshot().length, 0, 'stale presence expires');
    await registry.tail;
    assert.equal(registry.activeCounts().total, 0, 'expiry releases the owner lease');
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a full external world refuses new presence but not heartbeats', async () => {
  const { directory, store, registry, advance } = await fixture({ maxActivePerOwner: 2 });
  try {
    const first = await ownerWithAgent(registry, 'First Agent');
    const second = await agentForOwner(registry, first.resolved, 'Second Agent');
    const world = new ExternalAgentWorldService({ registry, controls: controls({ maxWorldAgents: 1 }), now: () => registry.now() });
    const a = registry.requireAgent(first.created.agent.id);
    const b = registry.requireAgent(second.agent.id);
    await world.join(a, {});
    await assert.rejects(() => world.join(b, {}), error => error.code === 'EXTERNAL_AGENT_WORLD_FULL' && error.status === 429);
    advance(1_000);
    assert.equal(world.heartbeat(a, {}).external_agent.agent_id, a.id);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});
