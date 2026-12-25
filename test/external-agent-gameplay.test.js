import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { CaveService } from '../service/world-cave.js';
import { WorldEconomy, RESOURCE_NODES } from '../service/world-economy.js';
import { ExternalAgentPresenceService } from '../service/external-agent-presence.js';
import { ExternalAgentGameplayService, MAX_MEMORIES, MAX_OBJECTIVES } from '../service/external-agent-gameplay.js';
import { createResourceTargetResolver, createCaveApproachResolver } from '../service/external-agent-expedition.js';
import { CAVE_CONTRACT, isCaveSiteId } from '../src/gameplay-contracts.js';

const AGENT_A = { id: 'ext-aaaaaaaaaaaa', display_name: 'Expedition A', owner_id: 'own-aaaaaaaaaaaa' };
const AGENT_B = { id: 'ext-bbbbbbbbbbbb', display_name: 'Trader B', owner_id: 'own-bbbbbbbbbbbb' };
const AGENT_C = { id: 'ext-cccccccccccc', display_name: 'Outsider C', owner_id: 'own-cccccccccccc' };
const CAVE = 'cave-south';

async function fixture({ gameplay = true, inspectTransaction = null, market = null, treasury = null } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-agent-gameplay-'));
  let now = Date.parse('2026-12-21T12:00:00.000Z');
  const clock = { get: () => now, tick: ms => { now += ms; } };
  const controls = { world: true, messaging: true, maxWorldAgents: 8, worldStaleMs: 30 * 60_000, gameplay };
  const economy = new WorldEconomy(path.join(directory, 'economy'), { now: () => now });
  await economy.restore();
  const farmStore = new WorldStore({ directory: path.join(directory, 'farm') });
  await farmStore.open();
  const farm = new WorldFarm(farmStore, { now: () => now });
  await farm.restore();
  const cave = new CaveService({
    now: () => now,
    onExtract: async ({ runId, requestId, siteId, depth, carried, stats, credential }) => {
      const result = await farm.settleCaveExtraction(credential.farmIdentity, {
        run_id: runId, request_id: requestId || runId, site_id: siteId, depth,
        credits: carried.credits, xp: carried.xp, items: carried.items, relics: carried.relics,
        kills: stats.kills, gathered: stats.gathered,
      });
      return result.settlement;
    },
    onDefeat: async ({ runId, requestId, siteId, depth, carried, credential }) => {
      const result = await farm.settleCaveDeath(credential.farmIdentity, {
        run_id: runId, request_id: requestId || runId, site_id: isCaveSiteId(siteId) ? siteId : 'cave-north', depth,
        carried_credits: carried.credits, carried_items: carried.items,
      });
      return { lost_credits: result.lost_credits, credits: result.credits };
    },
    onPotion: async ({ runId, credential, requestId }) => farm.usePotion(credential.farmIdentity, { action: 'use_potion', request_id: requestId, run_id: runId }),
  });
  const presence = new ExternalAgentPresenceService({
    controls, now: () => now, speed: 2_000,
    resourceTargets: createResourceTargetResolver(economy),
    approachTargets: createCaveApproachResolver(),
  });
  const store = new WorldStore({ directory, rowId: 'external-agent-gameplay', fileName: 'gameplay.json' });
  await store.open();
  const service = new ExternalAgentGameplayService({
    presence, economy, cave, farm, store, controls, now: () => now, inspectTransaction, market, treasury,
  });
  await service.restore();
  const walk = async (agent, destination) => {
    if (!presence.actor(agent.id)) await presence.spawn(agent, { activity: 'Testing' });
    else presence.keepAlive?.(agent.id);
    await presence.move(agent, { destination });
    for (let i = 0; i < 500; i++) {
      presence.tick(0.25);
      const actor = presence.actor(agent.id);
      if (actor && actor.destination === null && actor.location === destination) return actor;
    }
    throw new Error(`could not walk to ${destination}: ${JSON.stringify(presence.actor(agent.id))}`);
  };
  const cleanup = async () => {
    await service.close(); await store.close();
    await farm.close(); await farmStore.close();
    await economy.close();
    await rm(directory, { recursive: true, force: true });
  };
  return { directory, clock, now: () => now, controls, economy, farm, cave, presence, store, service, walk, cleanup };
}

async function approachNearestMonster(service, agent, clock, runId) {
  let state = await service.caveMove(agent, { run_id: runId, target: 'nearest_monster' });
  for (let attempt = 0; !state.travel.in_range && attempt < 10; attempt += 1) {
    clock.tick(250);
    state = await service.caveMove(agent, { run_id: runId, target: 'nearest_monster' });
  }
  assert.ok(state.travel.in_range, `should be in range: ${JSON.stringify(state.travel)}`);
  return state;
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
    assert.equal(observed.capabilities.extract, true);
    assert.equal(observed.capabilities.real_transactions, false);
  } finally { await on.cleanup(); }
});

test('perception exposes the five real cave mouths and stays bounded', async () => {
  const { service, presence, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, CAVE);
    const observed = service.observeWorld(AGENT_A);
    assert.equal(observed.you.presence.location, CAVE);
    assert.equal(observed.nearby.caves.length, 5);
    assert.equal(observed.nearby.cave.location_id, CAVE);
    assert.equal(observed.nearby.cave.can_enter, true);
    assert.ok(observed.nearby.locations.length <= 8);
    const location = service.inspectLocation(AGENT_A, { location_id: CAVE });
    assert.equal(location.cave.site_id, CAVE);
    assert.equal(location.cave.max_depth, CAVE_CONTRACT.max_depth);
    assert.equal(location.cave.can_enter, true);
    assert.equal(location.cave.procedural, true);
    const moved = presence.move(AGENT_A, { destination: 'plaza' });
    assert.equal(moved.actor.offRoute, undefined, 'view omits internal movement flags');
  } finally { await cleanup(); }
});

test('gather uses the authoritative economy, rewards once and keeps ledgers separate', async () => {
  const { service, economy, walk, clock, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'resource-herb-north-1');
    const node = RESOURCE_NODES.find(value => value.id === 'herb-north-1');
    const first = await service.gatherResource(AGENT_A, { node_id: node.id, request_id: 'gather-req-0001' });
    assert.equal(first.gathered, true);
    assert.equal(first.credits, node.reward, 'overworld gather pays WorldEconomy test credits');
    assert.equal(first.test_credits, node.reward);
    assert.equal(first.game_credits, 0, 'WorldFarm game credits stay untouched by overworld gathering');
    assert.equal(first.material.id, 'herb');
    assert.equal(economy.profile(service.ownerKey(AGENT_A.id)).credits, node.reward);
    const duplicate = await service.gatherResource(AGENT_A, { node_id: node.id, request_id: 'gather-req-0001' });
    assert.equal(duplicate.duplicate, true);
    assert.equal(economy.profile(service.ownerKey(AGENT_A.id)).credits, node.reward, 'duplicate request must not double-credit');
    const inventory = service.inspectInventory(AGENT_A);
    assert.equal(inventory.materials.herb, 1);
    assert.equal(inventory.test_credits, node.reward);
    assert.equal(inventory.credits, 0);
    assert.equal(inventory.equipped_weapon.id, 'wooden_sword');
    assert.equal(inventory.potions, 0, 'agents start with the same shared loadout as new human accounts');
    await assert.rejects(() => service.gatherResource(AGENT_A, { node_id: node.id, request_id: 'gather-req-0002' }), error => error.code === 'RESOURCE_RESPAWNING');
    assert.equal(economy.profile(service.ownerKey(AGENT_A.id)).credits, node.reward);
    clock.tick(100);
  } finally { await cleanup(); }
});

test('cave expedition: enter, fight, defend, retreat, clear, descend, loot and extract through WorldFarm', async () => {
  const { service, farm, clock, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, CAVE);
    const entered = await service.enterCave(AGENT_A, { request_id: 'enter-cave-0001' });
    assert.equal(entered.depth, 1);
    assert.equal(entered.site_id, CAVE);
    assert.equal(entered.status, 'playing');
    assert.equal(entered.weapon.id, 'wooden_sword');
    assert.equal(entered.player.max_hp, 100);
    assert.equal(entered.gameplay.potions, 0);
    const runId = entered.run_id;
    const duplicateEnter = await service.enterCave(AGENT_A, { request_id: 'enter-cave-0001' });
    assert.equal(duplicateEnter.duplicate, true);

    let moved = await approachNearestMonster(service, AGENT_A, clock, runId);
    assert.equal(moved.travel.target, 'nearest_monster');
    // Retreat moves away from the nearest threat using the shared movement rules.
    clock.tick(500);
    const retreated = await service.retreat(AGENT_A, { run_id: runId, request_id: 'retreat-0001' });
    assert.equal(retreated.retreated, true);
    assert.ok(retreated.retreated_distance > 0);
    assert.equal(service.inspectMemory(AGENT_A).stats.retreats, 1);
    // Defend raises a guard window shared with human visitors.
    clock.tick(600);
    const guarded = await service.defend(AGENT_A, { run_id: runId });
    assert.equal(guarded.guarding, true);
    assert.equal(guarded.guard_ms, CAVE_CONTRACT.player.guard_ms);
    assert.equal(service.inspectMemory(AGENT_A).stats.defends, 1);
    assert.ok(guarded.player.stamina < CAVE_CONTRACT.player.max_stamina, 'guard spends the shared stamina pool');

    // Fight until depth 1 is cleared with deterministic decisions.
    let state = guarded;
    let strikes = 0;
    while (!state.cleared && strikes < 160) {
      if (state.status === 'dead') break;
      const hp = state.player.hp;
      if (hp <= 48 && !state.guarding) {
        clock.tick(120);
        state = await service.defend(AGENT_A, { run_id: runId });
        continue;
      }
      const target = state.monsters.filter(m => m.alive).sort((a, b) => Math.hypot(a.x - state.player.x, a.y - state.player.y) - Math.hypot(b.x - state.player.x, b.y - state.player.y))[0];
      if (!target) break;
      const distance = Math.hypot(target.x - state.player.x, target.y - state.player.y);
      if (distance > state.weapon.range - 4) {
        clock.tick(300);
        state = await service.caveMove(AGENT_A, { run_id: runId, target: 'nearest_monster' });
        continue;
      }
      clock.tick(300);
      strikes += 1;
      state = await service.attack(AGENT_A, { run_id: runId, request_id: `attack-${String(strikes).padStart(6, '0')}` });
    }
    assert.notEqual(state.status, 'dead', 'a careful deterministic combat loop should survive depth 1');
    assert.equal(state.cleared, true);
    assert.equal(state.kills, state.required);
    assert.ok(service.inspectMemory(AGENT_A).stats.kills >= 4);
    assert.ok(state.gameplay.carried.credits > 0, 'kills add carried loot instead of immediate credits');
    assert.equal(state.gameplay.credits, 0, 'nothing is banked before extraction');
    // Attack idempotency: repeating the last request returns the cached result.
    const lastKey = `attack-${String(strikes).padStart(6, '0')}`;
    const duplicateAttack = await service.attack(AGENT_A, { run_id: runId, request_id: lastKey });
    assert.equal(duplicateAttack.duplicate, true);

    // Descend to depth 2 and open the iron chest.
    clock.tick(600);
    state = await service.caveMove(AGENT_A, { run_id: runId, target: 'descent' });
    for (let attempt = 0; state.travel.distance_to_target > 80 && attempt < 10; attempt += 1) {
      clock.tick(300);
      state = await service.caveMove(AGENT_A, { run_id: runId, target: 'descent' });
    }
    assert.equal(state.can_descend, true);
    assert.ok(state.travel.distance_to_target <= 80, `near descent: ${JSON.stringify(state.travel)}`);
    clock.tick(1000);
    const descended = await service.advanceCave(AGENT_A, { run_id: runId });
    assert.equal(descended.depth, 2);
    clock.tick(500);
    state = await service.caveMove(AGENT_A, { run_id: runId, target: 'chest' });
    for (let attempt = 0; !state.travel.arrived && attempt < 10; attempt += 1) {
      clock.tick(300);
      state = await service.caveMove(AGENT_A, { run_id: runId, target: 'chest' });
    }
    assert.ok(state.travel.arrived, `at chest: ${JSON.stringify(state.travel)}`);
    const loot = await service.collectLoot(AGENT_A, { run_id: runId });
    assert.equal(loot.looted, 'chest');
    assert.equal(loot.opened, true);
    assert.equal(loot.found_weapon?.id || loot.weapon.id, 'iron');
    // The chest upgrades the active run; equipment ownership stays on WorldFarm.
    assert.equal(loot.weapon.id, 'iron');
    assert.equal(service.inspectInventory(AGENT_A).equipped_weapon.id, 'wooden_sword');

    // Climb back to depth 1, then extract at the entrance to bank carried loot.
    const beforeExtract = loot.gameplay.carried;
    assert.ok(beforeExtract.credits > 0 && beforeExtract.xp > 0);
    state = await service.caveMove(AGENT_A, { run_id: runId, target: 'exit' });
    for (let attempt = 0; state.travel.distance_to_target > 80 && attempt < 10; attempt += 1) {
      clock.tick(300);
      state = await service.caveMove(AGENT_A, { run_id: runId, target: 'exit' });
    }
    const climbed = await service.leaveCave(AGENT_A, { request_id: 'leave-climb-0001' });
    assert.equal(climbed.ascended, true);
    assert.equal(climbed.left, false);
    assert.equal(climbed.depth, 1);
    let atExit = await service.caveMove(AGENT_A, { run_id: runId, target: 'exit' });
    for (let attempt = 0; atExit.travel.distance_to_target > 80 && attempt < 12; attempt += 1) {
      clock.tick(300);
      atExit = await service.caveMove(AGENT_A, { run_id: runId, target: 'exit' });
    }
    assert.ok(atExit.travel.distance_to_target <= 80, JSON.stringify(atExit.travel));
    const extracted = await service.leaveCave(AGENT_A, { request_id: 'leave-extract-001' });
    assert.equal(extracted.left, true);
    assert.equal(extracted.extracted, true);
    assert.equal(extracted.recovered, false);
    assert.equal(extracted.cave_status, 'exited');
    assert.ok(extracted.settlement.credits >= beforeExtract.credits);
    assert.ok(extracted.settlement.xp >= beforeExtract.xp);
    assert.equal(extracted.settlement.depth, 2);
    const replayLeave = await service.leaveCave(AGENT_A, { request_id: 'leave-extract-001' });
    assert.equal(replayLeave.duplicate, true, 'extraction request replays without double credit');
    const farmView = farm.view(service.farmIdentity(AGENT_A.id));
    assert.equal(farmView.credits, extracted.settlement.credits, 'carried credits were banked once into WorldFarm');
    assert.equal(farmView.xp, extracted.settlement.xp);
    assert.equal(farmView.cave.deepest_depth, 2);
    assert.equal(farmView.cave.entrances[CAVE], 2);
    assert.equal(farmView.payout_eligible_credits, 0, 'cave loot is never payout-eligible');

    // Equipment switches on the shared WorldFarm account, not an agent-only inventory.
    await service.equipItem(AGENT_A, { item_id: 'wooden_sword', request_id: 'equip-wood-0001' });
    assert.equal(service.inspectInventory(AGENT_A).equipped_weapon.id, 'wooden_sword');
    await assert.rejects(() => service.equipItem(AGENT_A, { item_id: 'iron_sword' }), error => error.code === 'EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED');
    const account = farm.account(service.farmIdentity(AGENT_A.id));
    account.credits += 50;
    await farm.equipmentCommand(service.farmIdentity(AGENT_A.id), { action: 'buy', item_id: 'iron_sword', request_id: 'buy-iron-00001' });
    await service.equipItem(AGENT_A, { item_id: 'iron_sword', request_id: 'equip-iron-0001' });
    assert.equal(service.inspectInventory(AGENT_A).equipped_weapon.id, 'iron_sword');
    const wallet = service.inspectWallet(AGENT_A);
    assert.equal(wallet.mode, 'internal_credits');
    assert.ok(wallet.credits > 0);
    assert.equal(wallet.game_credits.credits, wallet.credits);
    assert.equal(wallet.test_credits.credits, 0);
    assert.equal(wallet.capabilities.withdraw, false);
  } finally { await cleanup(); }
});

test('cave defeat loses carried loot and a capped toll, then recovery starts a fresh run', async () => {
  const { service, farm, clock, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, CAVE);
    const settled = service.farmIdentity(AGENT_A.id);
    farm.account(settled).credits = 20;
    const entered = await service.enterCave(AGENT_A);
    const runId = entered.run_id;
    const run = service.cave.runs.get(AGENT_A.id);
    // Carry some unbanked loot, then enter a deliberate perilous state through the authoritative run.
    run.carried.credits = 6;
    run.carried.xp = 10;
    await approachNearestMonster(service, AGENT_A, clock, runId);
    run.player.hp = 3;
    const attacker = run.visited.get(1).monsters.find(monster => monster.alive);
    run.player.x = attacker.x + 20; run.player.y = attacker.y;
    attacker.lastAttack = 0;
    clock.tick(5000);
    const struck = await service.attack(AGENT_A, { run_id: runId, request_id: 'death-strike-0001' });
    assert.equal(struck.player_defeated, true);
    assert.equal(struck.status, 'dead');
    const farmView = farm.view(settled);
    assert.equal(farmView.credits, 18, 'only the bounded 10% death toll is taken; banked credits are not zeroed');
    assert.equal(farmView.cave.deaths, 1);
    assert.equal(farmView.equipment.owned.wooden_sword, 1, 'gear is preserved');
    const memory = service.inspectMemory(AGENT_A);
    assert.equal(memory.deaths.count, 1);
    assert.match(memory.memories.find(entry => entry.kind === 'danger')?.text || '', /rescue toll/);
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
    assert.equal(fresh.depth, 1);
  } finally { await cleanup(); }
});

test('objectives and persistent memory are bounded, automatic and restored after reconnect', async () => {
  const { service, store, presence, economy, farm, cave, controls, directory, cleanup } = await fixture();
  try {
    await presence.spawn(AGENT_A, { activity: 'Planning' });
    const added = await service.setObjective(AGENT_A, { kind: 'gather', target: 'herb', text: 'Gather one herb', request_id: 'objective-0001' });
    assert.equal(added.active.length, 1);
    await service.setObjective(AGENT_A, { kind: 'cave_depth', goal: 2, text: 'Reach depth 2' });
    await service.setObjective(AGENT_A, { kind: 'custom', text: 'Map the cave' });
    await assert.rejects(() => service.setObjective(AGENT_A, { kind: 'custom', text: 'One too many' }), error => error.code === 'EXTERNAL_GAMEPLAY_OBJECTIVE_LIMIT');
    const remembered = await service.remember(AGENT_A, { text: 'Rootbound cave is south of the plaza', kind: 'plan', importance: 4 });
    assert.equal(remembered.remembered.text, 'Rootbound cave is south of the plaza');
    for (let index = 0; index < MAX_MEMORIES + 15; index += 1) {
      await service.remember(AGENT_A, { text: `Note number ${index}`, importance: 1 });
    }
    assert.ok(service.inspectMemory(AGENT_A, { limit: 30 }).memories.length <= 30);
    await service.flush();
    const restartedStore = new WorldStore({ directory, rowId: 'external-agent-gameplay', fileName: 'gameplay.json' });
    await restartedStore.open();
    const restartedPresence = new ExternalAgentPresenceService({
      controls, resourceTargets: createResourceTargetResolver(economy), approachTargets: createCaveApproachResolver(),
    });
    const restarted = new ExternalAgentGameplayService({ presence: restartedPresence, economy, cave, farm, store: restartedStore, controls });
    await restarted.restore();
    const memory = restarted.inspectMemory(AGENT_A);
    assert.ok(memory.memories.some(entry => entry.text === 'Rootbound cave is south of the plaza'), 'memory survives reconnect/restart');
    assert.ok(memory.memories.length <= MAX_MEMORIES);
    const objectives = restarted.inspectObjectives(AGENT_A);
    assert.equal(objectives.active.length, MAX_OBJECTIVES);
    await restarted.close(); await restartedStore.close();
  } finally { await cleanup(); }
});

test('simulated trades require mutual consent, validate gathered holdings and never expose real value', async () => {
  const { service, presence, economy, walk, clock, cleanup } = await fixture();
  try {
    await walk(AGENT_A, 'resource-herb-north-1');
    await service.gatherResource(AGENT_A, { node_id: 'herb-north-1', request_id: 'trade-gather-0001' });
    await walk(AGENT_B, 'resource-ore-west-1');
    await service.gatherResource(AGENT_B, { node_id: 'ore-west-1', request_id: 'trade-gather-0002' });
    await presence.spawn(AGENT_C, { activity: 'Watching' });
    // Invalid sides.
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { credits: 0, items: [] }, request: { items: [] } }), error => error.code === 'INVALID_TRADE');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_A.id, offer: { items: [{ item: 'herb', qty: 1 }] }, request: { items: [{ item: 'ore_copper', qty: 1 }] } }), error => error.code === 'INVALID_TRADE');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'herb', qty: 1 }] }, request: { items: [{ item: 'potion', qty: 1 }] } }), error => error.code === 'INVALID_TRADE', 'potions are shared WorldFarm consumables, not trade items');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'herb', qty: 5 }] }, request: { items: [{ item: 'ore_copper', qty: 1 }] } }), error => error.code === 'INSUFFICIENT_TRADE_RESOURCES');
    await assert.rejects(() => service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { credits: 26 }, request: { items: [{ item: 'ore_copper', qty: 1 }] } }), error => error.code === 'INVALID_TRADE');
    // Valid trade: one herb for one copper ore.
    const proposed = await service.proposeTrade(AGENT_A, {
      to_agent_id: AGENT_B.id,
      offer: { items: [{ item: 'herb', qty: 1 }] },
      request: { items: [{ item: 'ore_copper', qty: 1 }] },
      note: 'Herb for ore',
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
    assert.equal(service.inspectInventory(AGENT_A).materials.ore_copper, 1);
    assert.equal(service.inspectInventory(AGENT_B).materials.herb, 1);
    assert.equal(service.inspectInventory(AGENT_B).materials.ore_copper ?? 0, 0);
    // Duplicate response does not swap twice.
    const dup = await service.respondTrade(AGENT_B, { trade_id: tradeId, action: 'accept', request_id: 'trade-accept-0001' });
    assert.equal(dup.duplicate, true);
    const dupAgain = await service.respondTrade(AGENT_B, { trade_id: tradeId, action: 'accept', request_id: 'trade-accept-0002' });
    assert.equal(dupAgain.duplicate, true);
    assert.equal(service.inspectInventory(AGENT_B).materials.herb, 1);
    // Declined and cancelled paths.
    clock.tick(1_000);
    const second = await service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'ore_copper', qty: 1 }] }, request: { items: [{ item: 'herb', qty: 1 }] } });
    const declined = await service.respondTrade(AGENT_B, { trade_id: second.trade.trade_id, action: 'decline' });
    assert.equal(declined.trade.status, 'declined');
    clock.tick(1_000);
    const third = await service.proposeTrade(AGENT_A, { to_agent_id: AGENT_B.id, offer: { items: [{ item: 'ore_copper', qty: 1 }] }, request: { items: [{ item: 'herb', qty: 1 }] } });
    const cancelled = await service.respondTrade(AGENT_A, { trade_id: third.trade.trade_id, action: 'cancel' });
    assert.equal(cancelled.trade.status, 'cancelled');
    // Credits transfer via the simulated economy ledger only.
    const transfer = await economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 1, reference_id: 'test-transfer-0001' });
    assert.equal(transfer.duplicate, false);
    const transferDup = await economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 1, reference_id: 'test-transfer-0001' });
    assert.equal(transferDup.duplicate, true);
    await assert.rejects(() => economy.transferCredits(service.ownerKey(AGENT_A.id), service.ownerKey(AGENT_B.id), { amount: 25, reference_id: 'test-transfer-0002' }), error => error.code === 'INSUFFICIENT_CREDITS');
    await assert.rejects(() => economy.transferCredits(service.ownerKey(AGENT_A.id), 'human-account', { amount: 1, reference_id: 'test-transfer-0003' }), error => error.code === 'INVALID_TRANSFER' && error.status === 403);
    const wallet = service.inspectWallet(AGENT_A);
    assert.equal(wallet.mode, 'internal_credits');
    assert.equal(wallet.capabilities.withdraw, false);
    assert.equal(wallet.capabilities.real_transactions, false);
    assert.equal(wallet.extensions.enabled, false);
    assert.ok(wallet.extensions.extensions.every(extension => extension.enabled === false));
  } finally { await cleanup(); }
});

test('read-only market, wallet and transaction inspection validate inputs and stay bounded', async () => {
  const market = {
    snapshot: () => ({
      simulated: true, generatedAt: '2026-12-21T12:00:00.000Z',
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

test('invalid actions are rejected with structured errors and recorded failures', async () => {
  const { service, walk, cleanup } = await fixture();
  try {
    await walk(AGENT_A, CAVE);
    const entered = await service.enterCave(AGENT_A);
    const runId = entered.run_id;
    await assert.rejects(() => service.attack(AGENT_A, { run_id: runId, request_id: 'bad' }), error => error.code === 'INVALID_REQUEST_ID' && error.status === 400);
    await assert.rejects(() => service.attack(AGENT_A, { run_id: 'cave-00000000-0000-0000-0000-000000000000', request_id: 'wrong-run-0001' }), error => error.code === 'CAVE_RUN_NOT_FOUND' && error.status === 404);
    await assert.rejects(() => service.caveMove(AGENT_A, { run_id: runId, target: 'teleport' }), error => error.code === 'EXTERNAL_GAMEPLAY_INVALID_INPUT');
    await assert.rejects(() => service.equipItem(AGENT_A, { item_id: 'iron_sword' }), error => error.code === 'EXTERNAL_GAMEPLAY_IN_CAVE');
    await assert.rejects(() => service.usePotion(AGENT_A, { run_id: runId }), error => error.code === 'INVALID_REQUEST_ID');
    await assert.rejects(() => service.enterCave(AGENT_B), error => error.code === 'EXTERNAL_GAMEPLAY_PRESENCE_REQUIRED');
    const failures = service.inspectMemory(AGENT_A).failures;
    assert.ok(failures.some(entry => entry.kind === 'EXTERNAL_GAMEPLAY_INVALID_INPUT'), JSON.stringify(failures));
  } finally { await cleanup(); }
});
