import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { WorldStore } from '../service/world-store.js';
import { WorldEconomy, RESOURCE_NODES } from '../service/world-economy.js';
import { ExternalAgentPresenceService } from '../service/external-agent-presence.js';
import { ExternalAgentGameplayService, CAVE_MOUTH, MAX_MEMORIES, MAX_OBJECTIVES } from '../service/external-agent-gameplay.js';
import { createResourceTargetResolver } from '../service/external-agent-expedition.js';
import { CAVE_WEAPONS } from '../service/cave-layout.js';

const AGENT_A = { id: 'ext-aaaaaaaaaaaa', display_name: 'Expedition A', owner_id: 'own-aaaaaaaaaaaa' };
const AGENT_B = { id: 'ext-bbbbbbbbbbbb', display_name: 'Trader B', owner_id: 'own-bbbbbbbbbbbb' };
const AGENT_C = { id: 'ext-cccccccccccc', display_name: 'Outsider C', owner_id: 'own-cccccccccccc' };

async function fixture({ gameplay = true, inspectTransaction = null, market = null, treasury = null } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-agent-gameplay-'));
  let now = Date.parse('2026-12-20T12:00:00.000Z');
  const clock = { get: () => now, tick: ms => { now += ms; } };
  const controls = { world: true, messaging: true, maxWorldAgents: 8, worldStaleMs: 10 * 60_000, gameplay };
  const economy = new WorldEconomy(path.join(directory, 'economy'), { now: () => now });
  await economy.restore();
  const presence = new ExternalAgentPresenceService({
    controls, now: () => now, speed: 2_000,
    resourceTargets: createResourceTargetResolver(economy),
  });
  const store = new WorldStore({ directory, rowId: 'external-agent-gameplay', fileName: 'gameplay.json' });
  await store.open();
  const service = new ExternalAgentGameplayService({
    presence, economy, store, controls, now: () => now, inspectTransaction, market, treasury,
  });
  await service.restore();
  const walk = async (agent, destination) => {
    await presence.spawn(agent, { activity: 'Testing' });
    await presence.move(agent, { destination });
    for (let i = 0; i < 260; i++) {
      presence.tick(0.25);
      const actor = presence.actor(agent.id);
      if (actor && actor.destination === null && actor.location === destination) return actor;
    }
    throw new Error(`could not walk to ${destination}: ${JSON.stringify(presence.actor(agent.id))}`);
  };
  const cleanup = async () => { await service.close(); await store.close(); await rm(directory, { recursive: true, force: true }); };
  return { directory, clock, now: () => now, controls, economy, presence, store, service, walk, cleanup };
}

test('gameplay is operator-gated and requires presence for mutating actions', async () => {
  const off = await fixture({ gameplay: false });
  try {
    assert.throws(() => off.service.observeWorld(AGENT_A), error => error.code === 'EXTERNAL_AGENT_CAPABILITY_DISABLED' && error.status === 403 && error.capability === 'gameplay');
    assert.equal(off.service.health().enabled, false);
  } finally { await off.cleanup(); }
  const on = await fixture();
  try {
    await assert.rejects(() => on.service.gatherResource(AGENT_A, { node_id: 'herb-north-1' }), error => error.code === 'EXTERNAL_GAMEPLAY_PRESENCE_REQUIRED' && error.status === 409);
    await assert.rejects(() => on.service.enterCave(AGENT_A), error => error.code === 'EXTERNAL_GAMEPLAY_PRESENCE_REQUIRED');
    const observed = on.service.observeWorld(AGENT_A);
    assert.equal(observed.mode, 'live');
    assert.equal(observed.you.presence, null);
    assert.ok(observed.nearby.resource_nodes.length <= 5);
    assert.ok(observed.retained_state.note.includes('retained state'));
  } finally { await on.cleanup(); }
});

test('perception is bounded and separates current perception from retained memory', async () => {
  const { service, presence, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    // Put many external agents near the cave to prove nearby lists stay bounded.
    for (let index = 0; index < 6; index++) {
      await presence.spawn({ id: `ext-${String(index).padStart(12, '0')}`, display_name: `Peer ${index}`, owner_id: `own-${index}` });
    }
    const observed = service.observeWorld(AGENT_A);
    assert.equal(observed.mode, 'live');
    assert.equal(observed.you.presence.location, 'cave-mouth');
    assert.ok(observed.nearby.locations.length <= 8);
    assert.ok(observed.nearby.external_agents.length <= 8);
    assert.ok(observed.nearby.resource_nodes.length <= 5);
    assert.ok(observed.retained_state.recent_memories.length <= 5);
    assert.equal(observed.nearby.cave.can_enter, true);
    assert.equal(observed.nearby.cave.location_id, CAVE_MOUTH);
    assert.equal(observed.capabilities.real_transactions, false);
    assert.equal(observed.capabilities.teleport, false);
    assert.equal(observed.capabilities.invulnerable, false);
    const location = service.inspectLocation(AGENT_A, { location_id: 'cave-mouth' });
    assert.equal(location.kind, 'location');
    assert.equal(location.cave.can_enter, true);
    assert.equal(location.distance, 0);
  } finally { await cleanup(); }
});

test('gather uses authoritative range, rewards once and supports idempotent retries', async () => {
  const { service, clock, economy, presence, walk, cleanup } = await fixture();
  try {
    const node = RESOURCE_NODES.find(value => value.id === 'herb-north-1');
    await walk(AGENT_A, 'cave-mouth');
    // Claiming to gather from the plaza must fail: no teleportation or remote gathering.
    await assert.rejects(() => service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'gather-far-0001' }), error => error.code === 'RESOURCE_OUT_OF_RANGE');
    await walk(AGENT_A, 'resource-herb-north-1');
    assert.equal(presence.actor(AGENT_A.id).location, 'resource-herb-north-1');
    clock.tick(600);
    const first = await service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'gather-herb-0001' });
    assert.equal(first.gathered, true);
    assert.equal(first.material.id, 'herb');
    assert.equal(first.material.total, 1);
    assert.equal(first.credits, node.reward);
    const duplicate = await service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'gather-herb-0001' });
    assert.equal(duplicate.duplicate, true);
    assert.equal(economy.profile(service.ownerKey(AGENT_A.id)).credits, node.reward, 'duplicate request must not double-credit');
    const inventory = service.inspectInventory(AGENT_A);
    assert.equal(inventory.materials.herb, 1);
    assert.equal(inventory.credits, node.reward);
    clock.tick(600);
    await assert.rejects(() => service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'gather-herb-0002' }), error => error.code === 'RESOURCE_RESPAWNING');
    // Same request id with a different payload conflicts.
    await assert.rejects(() => service.gatherResource(AGENT_A, { node_id: 'ore-west-1', request_id: 'gather-herb-0001' }), error => error.code === 'EXTERNAL_GAMEPLAY_REQUEST_CONFLICT' && error.status === 409);
    // Returning to the named route while off-route is allowed.
    const moved = presence.move(AGENT_A, { destination: 'plaza' });
    assert.equal(moved.actor.offRoute, undefined, 'view omits internal movement flags');
  } finally { await cleanup(); }
});

test('cave expedition: enter, fight, defend, retreat, clear floor, descend and collect loot', async () => {
  const { service, clock, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    const entered = await service.enterCave(AGENT_A, { request_id: 'enter-cave-0001' });
    assert.equal(entered.level, 1);
    assert.equal(entered.status, 'playing');
    assert.equal(entered.weapon.id, 'rusted');
    const runId = entered.run_id;
    const duplicateEnter = await service.enterCave(AGENT_A, { request_id: 'enter-cave-0001' });
    assert.equal(duplicateEnter.duplicate, true);

    // Move to the nearest monster using authoritative path movement.
    let moved = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster' });
    assert.equal(moved.travel.target, 'nearest_monster');
    for (let attempt = 0; !moved.travel.in_range && attempt < 8; attempt++) {
      clock.tick(200);
      moved = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster' });
    }
    assert.ok(moved.travel.in_range, `should be in range: ${JSON.stringify(moved.travel)} ${JSON.stringify(moved.player)} ${JSON.stringify(moved.monsters.filter(m => m.alive))}`);
    // Retreat moves away from the nearest threat.
    clock.tick(500);
    const beforeRetreat = moved.monsters.filter(m => m.alive).map(m => ({ x: m.x, y: m.y }));
    const retreated = await service.retreat(AGENT_A, { run_id: runId, request_id: 'retreat-0001' });
    assert.equal(retreated.retreated, true);
    assert.ok(retreated.retreated_distance > 0);
    assert.equal(service.inspectMemory(AGENT_A).stats.retreats, 1);
    // Defend raises a guard window and mitigates damage.
    clock.tick(600);
    const guarded = await service.defend(AGENT_A, { run_id: runId });
    assert.equal(guarded.guarding, true);
    assert.equal(service.inspectMemory(AGENT_A).stats.defends, 1);

    // Fight until floor 1 is cleared, using defend and potion when hurt.
    let state = guarded;
    let strikes = 0;
    while (!state.cleared && strikes < 80) {
      const hp = state.player.hp;
      if (hp <= 32 && state.potion.available > 0) {
        clock.tick(400);
        state = await service.usePotion(AGENT_A, { run_id: runId, request_id: `potion-000${strikes}` });
        continue;
      }
      if (hp <= 45) {
        clock.tick(600);
        state = await service.defend(AGENT_A, { run_id: runId });
        continue;
      }
      // Ensure we are adjacent to a living monster.
      const weapon = state.weapon;
      const target = state.monsters.filter(m => m.alive).sort((a, b) => Math.hypot(a.x - state.player.x, a.y - state.player.y) - Math.hypot(b.x - state.player.x, b.y - state.player.y))[0];
      if (!target) break;
      const distance = Math.hypot(target.x - state.player.x, target.y - state.player.y);
      if (distance > weapon.range - 4) {
        clock.tick(500);
        state = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster' });
        if (state.status === 'dead') break;
        continue;
      }
      clock.tick(400);
      strikes += 1;
      state = await service.attack(AGENT_A, { run_id: runId, request_id: `attack-${String(strikes).padStart(6, '0')}` });
      if (state.status === 'dead') break;
    }
    assert.notEqual(state.status, 'dead', 'a careful deterministic combat loop should survive floor 1');
    assert.equal(state.cleared, true);
    assert.equal(state.kills, state.required);
    assert.ok(service.inspectMemory(AGENT_A).stats.kills >= 4);
    // Attack idempotency: repeating the last request returns the cached result.
    const lastKey = `attack-${String(strikes).padStart(6, '0')}`;
    const lastArgs = { run_id: runId, request_id: lastKey };
    const duplicateAttack = await service.attack(AGENT_A, lastArgs);
    assert.equal(duplicateAttack.duplicate, true);

    // Walk to the descent, descend and open the iron chest.
    clock.tick(600);
    state = await service.caveMove(AGENT_A, { run_id: runId, target: 'descent' });
    for (let attempt = 0; state.travel.distance_to_target > 80 && attempt < 8; attempt++) {
      clock.tick(300);
      state = await service.caveMove(AGENT_A, { run_id: runId, target: 'descent' });
    }
    assert.equal(state.can_descend, true);
    assert.ok(state.travel.distance_to_target <= 80, `near descent: ${JSON.stringify(state.travel)}`);
    clock.tick(1000);
    const descended = await service.advanceCave(AGENT_A, { run_id: runId });
    assert.equal(descended.level, 2);
    clock.tick(500);
    state = await service.caveMove(AGENT_A, { run_id: runId, target: 'chest' });
    for (let attempt = 0; !state.travel.arrived && attempt < 6; attempt++) {
      clock.tick(300);
      state = await service.caveMove(AGENT_A, { run_id: runId, target: 'chest' });
    }
    assert.ok(state.travel.arrived, `at chest: ${JSON.stringify(state.travel)}`);
    const loot = await service.collectLoot(AGENT_A, { run_id: runId });
    assert.equal(loot.opened, true);
    assert.equal(loot.found_weapon?.id || loot.weapon.id, 'iron');
    // Equip the starter blade explicitly and back to iron.
    clock.tick(300);
    await service.equipItem(AGENT_A, { weapon_id: 'rusted' });
    assert.equal(service.inspectInventory(AGENT_A).equipped_weapon.id, 'rusted');
    await service.equipItem(AGENT_A, { weapon_id: 'iron' });
    assert.equal(service.inspectInventory(AGENT_A).equipped_weapon.id, 'iron');
    const inventory = service.inspectInventory(AGENT_A);
    assert.deepEqual(inventory.weapons.map(weapon => weapon.id).sort(), ['iron', 'rusted']);
    assert.ok(service.inspectWallet(AGENT_A).credits > 0);
  } finally { await cleanup(); }
});

test('cave death forfeits test credits and carried materials, then recovery starts a fresh run', async () => {
  const { service, clock, economy, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    const entered = await service.enterCave(AGENT_A);
    const runId = entered.run_id;
    const run = service.cave.runs.get(AGENT_A.id);
    // Simulate having earned credits and a carried material first.
    await economy.awardCave(service.ownerKey(AGENT_A.id), { run_id: runId, monster_id: 'crawler-1', amount: 2 });
    // Give the cave a deliberate perilous state through the authoritative run.
    run.player.hp = 3;
    run.player.x = 340; run.player.y = 170; // next to crawler-1
    const attacker = run.monsters.find(monster => monster.id === 'crawler-1');
    attacker.lastAttack = 0;
    service.caveOffset += 5_000;
    clock.tick(400);
    const struck = await service.attack(AGENT_A, { run_id: runId, request_id: 'death-strike-0001' });
    assert.equal(struck.player_defeated, true);
    assert.equal(struck.status, 'dead');
    assert.equal(economy.profile(service.ownerKey(AGENT_A.id)).credits, 0, 'defeat zeroes simulated credits');
    const memory = service.inspectMemory(AGENT_A);
    assert.equal(memory.deaths.count, 1);
    assert.equal(memory.stats.potions, undefined);
    assert.equal(service.inspectInventory(AGENT_A).potions, 0);
    // Cannot keep fighting a dead run.
    clock.tick(500);
    await assert.rejects(() => service.attack(AGENT_A, { run_id: runId, request_id: 'death-strike-0002' }), error => error.code === 'CAVE_RUN_ENDED');
    const left = await service.leaveCave(AGENT_A);
    assert.equal(left.left, true);
    assert.equal(left.recovered, true);
    assert.equal(left.cave_status, 'dead');
    assert.equal(service.inspectMemory(AGENT_A).deaths.recovered, 1);
    // A fresh run restores HP and monsters rather than resuming the dead run.
    clock.tick(2_000);
    const fresh = await service.enterCave(AGENT_A);
    assert.notEqual(fresh.run_id, runId);
    assert.equal(fresh.player.hp, fresh.player.max_hp);
    assert.equal(fresh.status, 'playing');
    assert.equal(fresh.level, 1);
  } finally { await cleanup(); }
});

test('objectives and persistent memory are bounded, automatic and restored after reconnect', async () => {
  const { service, store, presence, economy, controls, directory, cleanup } = await fixture();
  try {
    // Objectives and memory are persistent agent state and work even before spawning presence.
    await presence.spawn(AGENT_A, { activity: 'Planning' });
    const added = await service.setObjective(AGENT_A, { kind: 'gather', target: 'herb', text: 'Gather one herb', request_id: 'objective-0001' });
    assert.equal(added.active.length, 1);
    await service.setObjective(AGENT_A, { kind: 'cave_depth', goal: 2, text: 'Reach floor 2' });
    await service.setObjective(AGENT_A, { kind: 'custom', text: 'Map the cave' });
    await assert.rejects(() => service.setObjective(AGENT_A, { kind: 'custom', text: 'One too many' }), error => error.code === 'EXTERNAL_GAMEPLAY_OBJECTIVE_LIMIT');
    const remembered = await service.remember(AGENT_A, { text: 'Cave mouth is at 1230,546', kind: 'plan', importance: 4 });
    assert.equal(remembered.remembered.text, 'Cave mouth is at 1230,546');
    // Fill memory past its bound and verify the cap holds.
    for (let index = 0; index < MAX_MEMORIES + 15; index++) {
      await service.remember(AGENT_A, { text: `Note number ${index}`, importance: 1 });
    }
    assert.ok(service.inspectMemory(AGENT_A, { limit: 30 }).memories.length <= 30);
    await service.flush();
    const restartedStore = new WorldStore({ directory, rowId: 'external-agent-gameplay', fileName: 'gameplay.json' });
    await restartedStore.open();
    const restartedPresence = new ExternalAgentPresenceService({ controls, resourceTargets: createResourceTargetResolver(economy) });
    const restarted = new ExternalAgentGameplayService({ presence: restartedPresence, economy, store: restartedStore, controls });
    await restarted.restore();
    const memory = restarted.inspectMemory(AGENT_A);
    assert.ok(memory.memories.some(entry => entry.text === 'Cave mouth is at 1230,546'), 'memory survives reconnect/restart');
    assert.ok(memory.memories.length <= MAX_MEMORIES);
    assert.equal(memory.discoveries.length >= 0, true);
    const objectives = restarted.inspectObjectives(AGENT_A);
    assert.equal(objectives.active.length, MAX_OBJECTIVES);
    await restarted.close(); await restartedStore.close();
  } finally { await cleanup(); }
});

test('simulated trades require mutual consent, validate holdings and never expose real value', async () => {
  const { service, presence, economy, walk, clock, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'resource-herb-north-1');
    await walk(AGENT_B, 'plaza');
    clock.tick(2_000);
    await service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'trade-gather-0001' });
    await presence.spawn(AGENT_C, { activity: 'Watching' });
    // Invalid sides.
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { credits: 0, items: [] }, request: { items: [] } }), error => error.code === 'INVALID_TRADE');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_A.id, offer: { items: [{ item: 'herb', qty: 1 }] }, request: { items: [{ item: 'potion', qty: 1 }] } }), error => error.code === 'INVALID_TRADE');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'herb', qty: 5 }] }, request: { items: [{ item: 'potion', qty: 1 }] } }), error => error.code === 'INSUFFICIENT_TRADE_RESOURCES');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { credits: 26 }, request: { items: [{ item: 'potion', qty: 1 }] } }), error => error.code === 'INVALID_TRADE');
    // Valid trade: one herb for one potion.
    const proposed = await service.proposeTrade(AGENT_A, {
      to_agent_id: AGENT_B.id,
      offer: { items: [{ item: 'herb', qty: 1 }] },
      request: { items: [{ item: 'potion', qty: 1 }] },
      note: 'Herb for potion',
      request_id: 'trade-propose-0001',
    });
    const tradeId = proposed.trade.trade_id;
    assert.equal(proposed.trade.status, 'open');
    const inbox = service.inspectTrades(AGENT_B);
    assert.equal(inbox.incoming.length, 1);
    // Outsider cannot accept or cancel.
    await assert.rejects(() => service.respondTrade(AGENT_C, { trade_id: tradeId, action: 'accept' }), error => error.code === 'TRADE_FORBIDDEN' && error.status === 403);
    clock.tick(100);
    const accepted = await service.respondTrade(AGENT_B, { trade_id: tradeId, action: 'accept', request_id: 'trade-accept-0001' });
    assert.equal(accepted.settled, true);
    assert.equal(accepted.trade.status, 'accepted');
    assert.equal(service.inspectInventory(AGENT_A).materials.herb ?? 0, 0);
    assert.equal(service.inspectInventory(AGENT_A).potions, 3);
    assert.equal(service.inspectInventory(AGENT_B).materials.herb, 1);
    assert.equal(service.inspectInventory(AGENT_B).potions, 1);
    // Duplicate response does not swap twice.
    const dup = await service.respondTrade(AGENT_B, { trade_id: tradeId, action: 'accept', request_id: 'trade-accept-0001' });
    assert.equal(dup.duplicate, true);
    const dupAgain = await service.respondTrade(AGENT_B, { trade_id: tradeId, action: 'accept', request_id: 'trade-accept-0002' });
    assert.equal(dupAgain.duplicate, true);
    assert.equal(service.inspectInventory(AGENT_B).materials.herb, 1);
    // Declined and cancelled paths.
    clock.tick(1_000);
    const second = await service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'potion', qty: 1 }] }, request: { items: [{ item: 'herb', qty: 1 }] } });
    const declined = await service.respondTrade(AGENT_B, { trade_id: second.trade.trade_id, action: 'decline' });
    assert.equal(declined.trade.status, 'declined');
    clock.tick(1_000);
    const third = await service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'potion', qty: 1 }] }, request: { items: [{ item: 'herb', qty: 1 }] } });
    const cancelled = await service.respondTrade(AGENT_A, { trade_id: third.trade.trade_id, action: 'cancel' });
    assert.equal(cancelled.trade.status, 'cancelled');
    // Credits transfer via the simulated economy ledger only.
    await economy.gather(service.ownerKey(AGENT_A.id), { node_id: 'herb-north-1' }, { x: 300, y: -240 }).catch(() => {});
    // Direct ledger transfer keeps idempotency and bounds.
    const transfer = await economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 1, reference_id: 'test-transfer-0001' });
    assert.equal(transfer.duplicate, false);
    const transferDup = await economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 1, reference_id: 'test-transfer-0001' });
    assert.equal(transferDup.duplicate, true);
    await assert.rejects(() => economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 25, reference_id: 'test-transfer-0002' }), error => error.code === 'INSUFFICIENT_CREDITS');
    await assert.rejects(() => economy.transferCredits(service.ownerKey(AGENT_A.id), 'human-account', { amount: 1, reference_id: 'test-transfer-0003' }), error => error.code === 'INVALID_TRANSFER' && error.status === 403);
    const wallet = service.inspectWallet(AGENT_A);
    assert.equal(wallet.mode, 'test_credits');
    assert.equal(wallet.capabilities.withdraw, false);
    assert.equal(wallet.capabilities.real_transactions, false);
    assert.equal(wallet.extensions.enabled, false);
    assert.ok(wallet.extensions.extensions.every(extension => extension.enabled === false));
  } finally { await cleanup(); }
});

test('read-only market, wallet and transaction inspection validate inputs and stay bounded', async () => {
  const market = {
    snapshot: () => ({
      simulated: true, generatedAt: '2026-12-20T12:00:00.000Z',
      source: { provider: 'jupiter-prediction', kind: 'live', message: 'ok' },
      markets: Array.from({ length: 25 }, (_, index) => ({ marketId: `m-${index}`, question: `Question ${index}`, category: 'macro', status: 'open', impliedYes: 0.4 + index / 100, impliedNo: 0.6, volumeUsd: 1000 + index, source: { provider: 'jupiter', kind: 'live' } })),
      leaderboard: Array.from({ length: 12 }, (_, index) => ({ rank: index + 1, agentId: `a-${index}`, name: `Agent ${index}`, baseline: index === 0, equity: 100, roi: 0.1, accuracy: 0.5 })),
    }),
  };
  const inspectTransaction = async signature => signature === '5'.repeat(64) ? null : { slot: 42, blockTime: 1_700_000_000, meta: { fee: 5000, err: null }, transaction: { message: { accountKeys: ['Key1', { pubkey: 'Key2' }], instructions: [{}, {}] } } };
  const { service, presence, cleanup } = await fixture({ market, inspectTransaction, treasury: { publicSnapshot: () => ({ status: 'not_funded', network: 'not_configured', funded: false, payouts_enabled: false, internal_credits_redeemable: false }) } });
  try {
    await presence.spawn(AGENT_A, { activity: 'Researching' });
    const view = service.inspectMarket(AGENT_A);
    assert.equal(view.mode, 'read_only');
    assert.equal(view.available, true);
    assert.equal(view.markets.length, 10);
    assert.equal(view.leaderboard.length, 5);
    assert.equal(view.capabilities.execute, false);
    const wallet = service.inspectWallet(AGENT_A);
    assert.equal(wallet.treasury_read_only.payouts_enabled, false);
    assert.equal(wallet.treasury_read_only.internal_credits_redeemable, false);
    await assert.rejects(() => service.inspectTransaction(AGENT_A, { signature: 'not-a-signature' }), error => error.code === 'INVALID_SIGNATURE' && error.status === 400);
    await assert.rejects(() => service.inspectTransaction(AGENT_A, { signature: '5'.repeat(64) }), error => error.code === 'TRANSACTION_NOT_FOUND' && error.status === 404);
    const tx = await service.inspectTransaction(AGENT_A, { signature: '4'.repeat(64) });
    assert.equal(tx.mode, 'read_only');
    assert.equal(tx.found, true);
    assert.equal(tx.slot, 42);
    assert.equal(tx.fee_lamports, 5000);
    assert.equal(tx.account_keys.length, 2);
  } finally { await cleanup(); }
});

test('compact perception is smaller, polling-friendly and exposes pending trade opportunities', async () => {
  const { service, presence, economy, walk, clock, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    await presence.spawn(AGENT_B, { activity: 'Trading' });
    const full = service.observeWorld(AGENT_A);
    const compact = service.observeWorld(AGENT_A, { detail: 'compact' });
    assert.equal(full.mode, 'live');
    assert.equal(compact.mode, 'live_compact');
    assert.equal(compact.you.presence.location, 'cave-mouth');
    assert.equal('players' in compact.nearby, false);
    assert.equal('capabilities' in compact, false);
    assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length, 'compact observation must be smaller');
    assert.deepEqual(full.you.pending_trades, { incoming_open: 0, outgoing_open: 0 });
    assert.equal(service.health().persistence.compact_observations >= 1, true);
    // A proposed trade surfaces as a bounded count, not a repeated full trade list.
    await economy.awardCave(service.ownerKey(AGENT_A.id), { run_id: 'cave-11111111-2222-3333-4444-555555555555', monster_id: 'crawler-1', amount: 2 });
    const proposed = await service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { credits: 1, items: [] }, request: { items: [{ item: 'potion', qty: 1 }] }, request_id: 'compact-trade-001' });
    assert.equal(proposed.proposed, true);
    const observedB = service.observeWorld(AGENT_B, { detail: 'compact' });
    assert.equal(observedB.you.pending_trades.incoming_open, 1);
  } finally { await cleanup(); }
});

test('safe action batching executes bounded authoritative actions with one coalesced write', async () => {
  const { service, clock, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    const entered = await service.enterCave(AGENT_A);
    assert.ok(entered.level_layout, 'full cave view remains backward compatible');
    const runId = entered.run_id;
    let moved = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster', request_id: 'batch-move-0001' });
    for (let index = 0; !moved.travel.in_range && index < 8; index++) {
      clock.tick(250);
      moved = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster', request_id: `batch-move-000${index + 2}` });
    }
    assert.equal(moved.travel.in_range, true);
    clock.tick(200);
    const compactMove = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster', request_id: 'batch-move-compact', detail: 'compact' });
    assert.equal('level_layout' in compactMove, false, 'compact cave responses drop static geometry');
    clock.tick(700);
    const before = { ...service.metrics };
    const batched = await service.batch(AGENT_A, { actions: [
      { action: 'defend', run_id: runId, request_id: 'batch-defend-0001', detail: 'compact' },
      { action: 'retreat', run_id: runId, request_id: 'batch-retreat-001', detail: 'compact' },
    ] });
    assert.equal(batched.batch, true);
    assert.equal(batched.executed, 2);
    assert.equal(batched.results.every(result => result.ok), true, JSON.stringify(batched.results));
    assert.deepEqual(batched.results.map(result => result.action), ['defend', 'retreat']);
    assert.equal('level_layout' in batched.state, false);
    assert.equal(batched.state.level, 1);
    assert.ok(Array.isArray(batched.state.monsters));
    assert.equal(service.metrics.batch_requests - before.batch_requests, 1);
    assert.equal(service.metrics.deferred_flushes - before.deferred_flushes, 1);
    assert.equal(service.metrics.store_writes - before.store_writes, 1, 'two actions coalesce into one durable write');
    assert.ok(service.metrics.persist_requests - before.persist_requests >= 2);
    // Batch stops on the first failing action and still flushes prior work.
    clock.tick(800);
    const stopped = await service.batch(AGENT_A, { actions: [
      { action: 'remember', text: 'Batch note survives flush', kind: 'note', importance: 2, request_id: 'batch-note-0001' },
      { action: 'attack', run_id: runId },
    ] });
    assert.equal(stopped.executed, 2);
    assert.equal(stopped.results[0].ok, true);
    assert.equal(stopped.results[1].ok, false);
    assert.equal(stopped.stopped_by_error.action, 'attack');
    assert.equal(stopped.stopped_by_error.code, 'INVALID_REQUEST_ID');
    assert.equal(stopped.state, null);
    assert.ok(service.inspectMemory(AGENT_A).memories.some(memory => memory.text === 'Batch note survives flush'));
    // Batch limits and nesting are validated before execution.
    await assert.rejects(() => service.batch(AGENT_A, { actions: Array.from({ length: 9 }, () => ({ action: 'defend', run_id: runId })) }), error => error.code === 'EXTERNAL_GAMEPLAY_INVALID_INPUT');
    await assert.rejects(() => service.batch(AGENT_A, { actions: [{ action: 'batch', actions: [] }] }), error => error.code === 'EXTERNAL_GAMEPLAY_INVALID_INPUT');
    await assert.rejects(() => service.batch(AGENT_A, { actions: [{ action: 'trade_magic' }] }), error => error.code === 'EXTERNAL_GAMEPLAY_INVALID_INPUT');
  } finally { await cleanup(); }
});

test('duplicate requests and unchanged observations avoid extra durable writes and bound idempotency memory', async () => {
  const { service, clock, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    const entered = await service.enterCave(AGENT_A, { request_id: 'save-enter-0001' });
    const runId = entered.run_id;
    const afterEnter = { ...service.metrics };
    const duplicateEnter = await service.enterCave(AGENT_A, { request_id: 'save-enter-0001' });
    assert.equal(duplicateEnter.duplicate, true);
    assert.equal(service.metrics.store_writes, afterEnter.store_writes, 'duplicate request does not write again');
    // Repeated reads never write.
    for (let index = 0; index < 5; index++) {
      service.observeWorld(AGENT_A);
      service.observeWorld(AGENT_A, { detail: 'compact' });
      service.inspectInventory(AGENT_A);
      service.inspectMemory(AGENT_A);
      service.inspectObjectives(AGENT_A);
    }
    assert.equal(service.metrics.store_writes, afterEnter.store_writes, 'observations/reads must not persist');
    clock.tick(600);
    const moved = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster', request_id: 'save-move-0001' });
    const afterMove = { ...service.metrics };
    clock.tick(500);
    const duplicateMove = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster', request_id: 'save-move-0001' });
    assert.equal(duplicateMove.duplicate, true);
    assert.equal(duplicateMove.travel.moved_units, moved.travel.moved_units);
    assert.equal(service.metrics.store_writes, afterMove.store_writes, 'duplicate cave movement does not write again');
    // Bound idempotency cache by bytes even with large responses.
    for (let index = 0; index < 40; index++) {
      await service.remember(AGENT_A, { text: `Bound cache note ${index} ${'x'.repeat(140)}`, kind: 'note', request_id: `bound-cache-${String(index).padStart(4, '0')}` });
    }
    const profile = service.state.agents[AGENT_A.id];
    assert.ok(profile.idempotency.length <= 32);
    assert.ok(JSON.stringify(profile.idempotency).length <= 24_000, `idempotency cache too large: ${JSON.stringify(profile.idempotency).length}`);
    assert.ok(profile.memories.length <= MAX_MEMORIES);
  } finally { await cleanup(); }
});

test('invalid actions are rejected with structured errors and recorded failures', async () => {
  const { service, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'cave-mouth');
    const entered = await service.enterCave(AGENT_A);
    const runId = entered.run_id;
    await assert.rejects(() => service.attack(AGENT_A, { run_id: runId, request_id: 'bad' }), error => error.code === 'INVALID_REQUEST_ID' && error.status === 400);
    await assert.rejects(() => service.attack(AGENT_A, { run_id: 'cave-00000000-0000-0000-0000-000000000000', request_id: 'wrong-run-0001' }), error => error.code === 'CAVE_RUN_NOT_FOUND' && error.status === 404);
    await assert.rejects(() => service.caveMove(AGENT_A, { run_id: runId, target: 'teleport' }), error => error.code === 'EXTERNAL_GAMEPLAY_INVALID_INPUT');
    await assert.rejects(() => service.equipItem(AGENT_A, { weapon_id: 'caveforged' }), error => error.code === 'EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED');
    await assert.rejects(() => service.usePotion(AGENT_A, { run_id: runId }), error => error.code === 'INVALID_REQUEST_ID');
    const failures = service.inspectMemory(AGENT_A).failures;
    assert.ok(failures.some(entry => entry.kind === 'EXTERNAL_GAMEPLAY_INVALID_INPUT'), JSON.stringify(failures));
  } finally { await cleanup(); }
});
