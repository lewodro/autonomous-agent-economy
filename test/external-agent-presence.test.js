import test from 'node:test';
import assert from 'node:assert/strict';
import { ExternalAgentPresenceService } from '../service/external-agent-presence.js';
import { WorldPresenceService } from '../service/world-presence.js';

const agent = (overrides = {}) => ({ id: 'ext-aaaaaaaaaaaa', display_name: 'Presence Scout', appearance: 'archivist', ...overrides });

function fixture({ maxAgents = 8, ttlMs = 120_000, now = 1_000_000 } = {}) {
  const clock = { value: now };
  const events = [];
  const presence = new ExternalAgentPresenceService({ now: () => clock.value, maxAgents, ttlMs });
  presence.setEmitter((type, payload) => events.push({ type, payload }));
  return { presence, clock, events };
}

test('spawn creates one bounded actor at the designated plaza location', async () => {
  const { presence, events } = fixture();
  const spawned = await presence.spawn(agent(), { activity: 'Looking around', position: { x: 1, y: 1 } });
  assert.equal(spawned.location.id, 'plaza-spawn');
  assert.deepEqual(spawned.actor.position, { x: 772, y: 500 }, 'arbitrary coordinates are ignored');
  assert.equal(spawned.actor.kind, 'external_agent');
  assert.equal(spawned.actor.driver, 'agent');
  assert.equal(spawned.actor.animation_state, 'idle');
  assert.equal(presence.snapshot().length, 1);
  assert.equal(events[0].type, 'ExternalAgentJoined');

  await presence.spawn(agent(), { activity: 'Still here' });
  assert.equal(presence.snapshot().length, 1, 'one actor per agent');
  assert.equal(events.at(-1).type, 'ExternalAgentUpdated');
});

test('capacity, activity validation and the rate limit are enforced', async () => {
  const { presence, clock } = fixture({ maxAgents: 1 });
  await presence.spawn(agent());
  await assert.rejects(() => presence.spawn(agent({ id: 'ext-bbbbbbbbbbbb' })), error => error.code === 'EXTERNAL_AGENT_WORLD_FULL' && error.status === 429);
  assert.throws(() => presence.heartbeat(agent({ id: 'ext-bbbbbbbbbbbb' })), error => error.code === 'EXTERNAL_AGENT_WORLD_SESSION_REQUIRED');
  clock.value += 1_000;
  assert.throws(() => presence.heartbeat(agent(), { activity: 'x'.repeat(81) }), error => error.code === 'INVALID_EXTERNAL_PRESENCE');
  clock.value += 1_000;
  assert.equal(presence.heartbeat(agent(), { activity: 'bad\u0000activity' }).actor.activity, 'bad activity', 'control characters are stripped');

  const { presence: limited, clock: limitedClock } = fixture();
  await limited.spawn(agent());
  for (let index = 0; index < 29; index++) { limitedClock.value += 1_000; limited.heartbeat(agent()); }
  limitedClock.value += 1_000;
  assert.throws(() => limited.heartbeat(agent()), error => error.code === 'EXTERNAL_PRESENCE_RATE_LIMITED' && error.status === 429);
});

test('heartbeats extend expiry and an idle actor expires with a public event', async () => {
  const { presence, clock, events } = fixture({ ttlMs: 2_000 });
  const spawned = await presence.spawn(agent(), { driver: 'owner' });
  assert.equal(spawned.actor.driver, 'owner');
  assert.match(spawned.actor.activity, /Placed by its owner/);
  clock.value += 1_500;
  const refreshed = presence.heartbeat(agent(), { activity: 'Walking the plaza' });
  assert.equal(refreshed.actor.driver, 'agent');
  assert.equal(refreshed.actor.activity, 'Walking the plaza');
  clock.value += 1_500;
  assert.equal(presence.snapshot().length, 1, 'the heartbeat extended the deadline');
  clock.value += 600;
  assert.equal(presence.snapshot().length, 0);
  assert.ok(events.some(event => event.type === 'ExternalAgentLeft' && event.payload.reason === 'expired'));

  await presence.spawn(agent());
  assert.equal(presence.despawn(agent().id).despawned, true);
  assert.equal(presence.actor(agent().id), null);
  assert.equal(events.at(-1).type, 'ExternalAgentLeft');
});

test('world presence merges external actors without adding interaction', async () => {
  const { presence } = fixture();
  await presence.spawn(agent());
  const world = new WorldPresenceService({ identitySecret: 'a'.repeat(32), externalPresence: presence });
  const snapshot = world.snapshot('main');
  assert.equal(snapshot.external_agents.length, 1);
  assert.equal(snapshot.external_agents[0].kind, 'external_agent');
  assert.equal(snapshot.external_agents[0].agent_id, agent().id);
  assert.equal(world.health().active_external_agents, 1);
  assert.equal(presence.health().movement, 'route-constrained');
  assert.equal(snapshot.external_agents[0].capabilities.interact, false);
});

test('movement follows the server route to a named destination and cannot teleport', async () => {
  const { presence, clock } = fixture();
  const spawned = await presence.spawn(agent());
  assert.equal(spawned.actor.destination, null);
  assert.equal(spawned.actor.movement.bounded, true);
  assert.throws(() => presence.move(agent(), { destination: 'nowhere' }), error => error.code === 'EXTERNAL_PRESENCE_LOCATION_UNKNOWN');

  const moved = presence.move(agent(), { destination: 'arena' });
  assert.equal(moved.arrived, false);
  assert.equal(moved.actor.destination, 'arena');
  const start = moved.actor.position;
  clock.value += 100;
  presence.tick(0.1);
  const next = presence.actor(agent().id);
  assert.notDeepEqual(next.position, start);
  assert.ok(Math.hypot(next.position.x - start.x, next.position.y - start.y) <= presence.speed * 0.1 + 1e-6, 'one tick cannot exceed the speed cap');

  // A caller-supplied position is ignored; only the destination is accepted.
  const before = next.position;
  presence.move(agent(), { destination: 'arena', position: { x: 9999, y: 9999 } });
  assert.deepEqual(presence.actor(agent().id).position, before);

  // The eastern woodland loop makes the walk to the Arena longer than one
  // 2-minute lease without heartbeats, so keep the agent alive like a real
  // owner process does while it travels.
  for (let index = 0; index < 5000 && presence.actor(agent().id).destination; index++) {
    clock.value += 100; presence.tick(0.1);
    if (index % 100 === 99) presence.heartbeat(agent());
  }
  const arrived = presence.actor(agent().id);
  assert.equal(arrived.destination, null);
  assert.equal(arrived.location, 'arena');
  assert.match(arrived.activity, /Arrived at The Arena/);
  assert.equal(presence.stop(agent()).stopped, true);
});


test('timer tick expires idle external actors without an observer polling them', async()=>{
  const {presence,clock,events}=fixture({ttlMs:15000});
  await presence.spawn(agent());
  clock.value+=20000;
  assert.doesNotThrow(()=>presence.tick(.1));
  assert.equal(events.at(-1).type,'ExternalAgentLeft');
  assert.equal(events.at(-1).payload.reason,'expired');
  assert.equal(presence.snapshot().length,0);
});
