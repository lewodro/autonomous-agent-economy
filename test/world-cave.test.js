import test from 'node:test';
import assert from 'node:assert/strict';
import { CaveService } from '../service/world-cave.js';
import { CAVE_CONTRACT, CAVE_SITES, caveFloorSeed } from '../src/gameplay-contracts.js';
import { CaveFloorCache, generateCaveFloor, isFloorWalkable } from '../service/cave-generator.js';

const exterior = { x: -700, y: -880 };
const credential = { farmIdentity: { key: 'guest:visitor-a', provider: 'guest' }, economyOwner: 'visitor-a' };
const rangedLoadout = {
  weapon: { id: 'test_blade', name: 'Test Blade', damage: 24, range: 100 },
  armor: null, potion: { available: 0, heal: 45 },
};

function serviceAt(overrides = {}) {
  let now = 10_000;
  const calls = { defeats: [], extracts: [], rewards: [], potions: [] };
  const service = new CaveService({
    now: () => now,
    cache: new CaveFloorCache(16),
    onDefeat: async event => { calls.defeats.push(event); return { lost_credits: 0, credits: 0 }; },
    onExtract: async event => {
      calls.extracts.push(event);
      return { credits: event.carried.credits, xp: event.carried.xp, request_id: event.requestId };
    },
    onReward: async event => { calls.rewards.push(event); },
    onPotion: async event => { calls.potions.push(event); return { heal: 45 }; },
    ...overrides,
  });
  return { service, calls, tick: ms => { now += ms; }, now: () => now };
}

async function start(service, visitor = 'visitor-a', extra = {}) {
  return service.start(visitor, { exterior, site_id: 'cave-north', credential, ...extra });
}

function current(service, visitor = 'visitor-a') {
  return service.current(service.runs.get(visitor));
}

/** Place the visitor a short distance from a point on walkable ground. */
function standNear(run, floor, target, preferred = 26) {
  for (const distance of [preferred, 36, 48, 70, 90]) {
    for (let step = 0; step < 24; step += 1) {
      const angle = step / 24 * Math.PI * 2;
      const point = { x: Math.round(target.x + Math.cos(angle) * distance), y: Math.round(target.y + Math.sin(angle) * distance) };
      if (isFloorWalkable(floor, point)) {
        run.player.x = point.x; run.player.y = point.y;
        return point;
      }
    }
  }
  throw new Error(`No walkable standing spot near ${JSON.stringify(target)}`);
}

async function killMonster(service, visitor, runId, monster, tag = 'k') {
  const run = service.runs.get(visitor);
  const floor = current(service, visitor).floor;
  let hit = 0;
  while (monster.alive) {
    standNear(run, floor, monster, 70);
    await service.attack(visitor, { run_id: runId, request_id: `hit-${tag}-${monster.id}-${++hit}` });
    if (hit > 60) throw new Error(`${monster.id} did not die`);
  }
}

async function clearFloor(service, visitor, runId, tag = 'c') {
  const state = current(service, visitor);
  for (const monster of [...state.monsters]) await killMonster(service, visitor, runId, monster, tag);
  assert.equal(state.kills, state.floor.required);
}

test('a run starts per visitor with the shared layout contract and exits cleanly', async () => {
  const { service, calls } = serviceAt();
  const { run, resumed, respawned } = await start(service);
  assert.equal(resumed, false); assert.equal(respawned, false);
  assert.equal(run.contract_version, 2);
  assert.equal(run.run_id, service.runs.get('visitor-a').id);
  assert.match(run.run_id, /^cave-[a-f0-9-]{36}$/);
  assert.equal(run.site_id, 'cave-north');
  assert.equal(run.depth, 1); assert.equal(run.level, 1);
  assert.equal(run.seed, caveFloorSeed('cave-north', 1));
  assert.equal(run.status, 'playing');
  assert.equal(run.player.hp, CAVE_CONTRACT.player.max_hp);
  assert.equal(run.player.stamina, CAVE_CONTRACT.player.max_stamina);
  assert.equal(run.monsters.length, 4);
  assert.equal(run.required, 4);
  assert.equal(run.cleared, false);
  assert.equal(run.can_descend, false);
  assert.deepEqual(run.carried, { credits: 0, xp: 0, items: { ore: 0, crystal: 0, herb: 0, relic: 0 }, relics: [] });
  assert.ok(run.level_layout.corridors.length >= 4, 'the floor publishes rooms and corridors');
  assert.equal(JSON.stringify(run).includes('credential'), false, 'credentials are never exposed');
  const exit = await service.exit('visitor-a', { run_id: run.run_id });
  assert.deepEqual(exit.exterior, exterior);
  assert.equal(exit.view.status, 'exited');
  assert.equal(calls.extracts.length, 1, 'a depth-1 exit is an extraction');
  assert.equal(exit.settlement.kind, 'extraction');
  await assert.rejects(() => service.move('visitor-a', { run_id: run.run_id, x: 140, y: 340 }), { code: 'CAVE_RUN_ENDED' });
  await assert.rejects(() => service.exit('visitor-a', { run_id: run.run_id }), { code: 'CAVE_RUN_ENDED' });
});

test('visitors are isolated, movement is range/wall checked and forged client fields are ignored', async () => {
  const { service, tick } = serviceAt();
  const { run } = await start(service);
  await start(service, 'visitor-b');
  await assert.rejects(() => service.move('visitor-b', { run_id: run.run_id, x: 140, y: 340 }), { code: 'CAVE_RUN_NOT_FOUND' });
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  const monster = state.visited.get(1).monsters[0];
  await service.attack('visitor-a', { run_id: run.run_id, request_id: 'isolation-hit-001' }).catch(() => {});
  assert.equal(service.runs.get('visitor-b').visited.get(1).monsters[0].hp, service.runs.get('visitor-b').visited.get(1).monsters[0].maxHp, 'another visitor keeps an isolated roster');
  // Wall: stand inside the entry room near its left wall, then try to step outside.
  const room = floor.rooms[0];
  state.player.x = room.x + 40; state.player.y = floor.entry.y;
  tick(1000);
  await assert.rejects(() => service.move('visitor-a', { run_id: run.run_id, x: room.x + 2, y: floor.entry.y }), { code: 'CAVE_WALL' });
  state.player.x = room.x + 60; state.player.y = floor.entry.y;
  await assert.rejects(() => service.move('visitor-a', { run_id: run.run_id, x: 940, y: 700 }), { code: 'CAVE_MOVE_TOO_FAR' });
  state.player.x = floor.entry.x; state.player.y = floor.entry.y;
  tick(1000);
  const target = { x: floor.entry.x + 20, y: floor.entry.y };
  const forged = await service.move('visitor-a', {
    run_id: run.run_id, ...target, facing: 'right',
    hp: 999, kills: 4, stamina: 999, carried: { credits: 500 }, weapon: { id: 'caveforged', damage: 99 },
    monsters: [{ id: monster.id, hp: 0, alive: false }],
  });
  assert.equal(forged.player.x, target.x);
  assert.equal(forged.player.facing, 'right');
  assert.ok(forged.player.hp <= CAVE_CONTRACT.player.max_hp, 'the visitor cannot forge health');
  assert.ok(forged.player.stamina <= CAVE_CONTRACT.player.max_stamina, 'the visitor cannot forge stamina');
  assert.equal(forged.carried.credits, 0, 'the visitor cannot forge carried loot');
  assert.equal(forged.monsters.every(value => value.alive), true, 'the visitor cannot kill monsters from the client');
  assert.equal(forged.kills, 0);
  assert.notEqual(forged.weapon.damage, 99);
});

test('entrances generate deterministic, different floors and publish no encounter secrets', async () => {
  const { service, tick } = serviceAt({ resetMs: 60_000 });
  const north = (await start(service, 'north', { site_id: 'cave-north' })).run;
  const east = (await start(service, 'east', { site_id: 'cave-east' })).run;
  assert.equal(north.site_id, 'cave-north');
  assert.equal(east.site_id, 'cave-east');
  assert.notEqual(north.seed, east.seed);
  assert.notDeepEqual(north.level_layout.rooms, east.level_layout.rooms);
  assert.equal(north.level_layout.seed, caveFloorSeed('cave-north', 1));
  await start(service, 'unknown', { site_id: 'no-such-cave' }).then(() => assert.fail('expected rejection'), error => assert.equal(error.code, 'CAVE_UNKNOWN_SITE'));
  const text = JSON.stringify(north);
  for (const secret of ['credential', 'farmIdentity', 'economyOwner', 'aggro', 'cooldownMs']) {
    assert.equal(text.includes(secret), false, `run payload leaked ${secret}`);
  }
  assert.equal(JSON.stringify(north.level_layout).includes('"monsters"'), false, 'the public floor layout carries no monster roster');
  // After the reset window the same entrance regenerates the identical floor.
  await service.exit('north', { run_id: north.run_id });
  tick(CAVE_CONTRACT.run.reset_ms + 1);
  const again = (await start(service, 'north', { site_id: 'cave-north' })).run;
  assert.notEqual(again.run_id, north.run_id);
  assert.equal(again.seed, north.seed);
  assert.deepEqual(again.level_layout.rooms, north.level_layout.rooms);
  assert.deepEqual(again.monsters.map(monster => monster.id), north.monsters.map(monster => monster.id));
});

test('attacks are server-owned, idempotent, stamina-aware and loot goes to the carried sack', async () => {
  const { service, calls, tick } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  await assert.rejects(() => service.attack('visitor-a', { run_id: run.run_id, request_id: 'bad' }), { code: 'INVALID_REQUEST_ID' });
  await assert.rejects(() => service.attack('visitor-a', { run_id: run.run_id, request_id: 'no-target-1234' }), { code: 'CAVE_NO_TARGET' });
  const monster = state.visited.get(1).monsters[0];
  const initialHp = new Map(state.visited.get(1).monsters.map(value => [value.id, value.hp]));
  standNear(state, floor, monster, 70);
  const first = await service.attack('visitor-a', { run_id: run.run_id, request_id: 'strike-00000001' });
  assert.equal(first.hit, true);
  const hitId = first.target_id;
  const hitView = first.monsters.find(value => value.id === hitId);
  assert.equal(hitView.hit, true);
  assert.equal(hitView.hp, Math.max(0, initialHp.get(hitId) - run.weapon.damage));
  assert.equal(first.player.stamina, CAVE_CONTRACT.player.max_stamina - CAVE_CONTRACT.player.attack_stamina);
  const duplicate = await service.attack('visitor-a', { run_id: run.run_id, request_id: 'strike-00000001' });
  assert.equal(duplicate.duplicate, true);
  assert.equal(calls.rewards.length, 0, 'a duplicate attack never repeats damage or rewards');
  // Exhausted strikes still land, but for reduced damage and without costing stamina.
  state.player.stamina = 0;
  const hpBeforeExhausted = new Map(state.visited.get(1).monsters.map(value => [value.id, value.hp]));
  const exMonster = state.visited.get(1).monsters.find(value => value.alive);
  standNear(state, floor, exMonster, 70);
  const exhaustedHit = await service.attack('visitor-a', { run_id: run.run_id, request_id: 'strike-exhaust-01' });
  assert.equal(exhaustedHit.exhausted, true);
  assert.equal(exhaustedHit.player.stamina, 0);
  const exhaustedTargetId = exhaustedHit.target_id;
  assert.equal(
    exhaustedHit.monsters.find(value => value.id === exhaustedTargetId).hp,
    Math.max(0, hpBeforeExhausted.get(exhaustedTargetId) - Math.max(1, Math.round(run.weapon.damage * 0.6))),
  );
  state.player.stamina = 100;
  state.player.hp = state.player.max_hp;
  let hits = 0;
  while (state.visited.get(1).kills === 0) {
    const alive = state.visited.get(1).monsters.find(value => value.alive);
    standNear(state, floor, alive, 24);
    await service.attack('visitor-a', { run_id: run.run_id, request_id: `strike-finish-${String(++hits).padStart(2, '0')}` });
    state.player.hp = state.player.max_hp;
  }
  const carried = service.view(state).carried;
  assert.equal(calls.rewards.filter(event => event.monster_id === hitId).length + calls.rewards.filter(event => event.monster_id !== hitId).length, 1, 'the defeated monster reports one reward');
  assert.equal(carried.credits, calls.rewards[0].credits);
  assert.equal(carried.xp, calls.rewards[0].xp);
  assert.equal(service.view(state).kills, 1);
  assert.equal(calls.extracts.length, 0, 'loot is only banked at extraction');
  tick(1000);
  assert.equal((await service.snapshot('visitor-a')).run.player.stamina > 0, true, 'stamina recovers after a pause');
});

test('gather collects a resource once into carried loot and validates reach', async () => {
  const { service } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  const resource = current(service).resources[0];
  await assert.rejects(() => service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-bad-01' }), { code: 'CAVE_INVALID_RESOURCE' });
  await assert.rejects(() => service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-unknown-1', resource_id: 'resource-99' }), { code: 'CAVE_RESOURCE_NOT_FOUND' });
  // Stand far away first.
  state.player.x = floor.entry.x; state.player.y = floor.entry.y;
  if (Math.hypot(resource.x - floor.entry.x, resource.y - floor.entry.y) > CAVE_CONTRACT.player.gather_radius) {
    await assert.rejects(() => service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-far-001', resource_id: resource.id }), { code: 'CAVE_NOT_AT_RESOURCE' });
  }
  standNear(state, floor, resource, 30);
  const result = await service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-ok-0001', resource_id: resource.id });
  assert.equal(result.gathered, true);
  assert.equal(result.loot.credits, resource.credits);
  assert.equal(result.loot.xp, resource.xp);
  assert.equal(result.carried.credits, resource.credits);
  assert.equal(result.carried.items[resource.item], 1);
  assert.equal(result.stats.gathered, 1);
  assert.equal(result.resources.find(value => value.id === resource.id).gathered, true);
  const duplicate = await service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-ok-0001', resource_id: resource.id });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.carried.credits, resource.credits);
  const second = await service.gather('visitor-a', { run_id: run.run_id, request_id: 'gather-ok-0002', resource_id: resource.id });
  assert.equal(second.duplicate, true);
  assert.equal(second.carried.credits, resource.credits, 'a gathered node never pays twice');
});

test('descending is gated by clearing the floor, keeps carried loot and ascending works', async () => {
  const { service } = serviceAt();
  const { run } = await start(service, 'visitor-a', { loadout: rangedLoadout });
  const state = service.runs.get('visitor-a');
  await assert.rejects(() => service.descend('visitor-a', { run_id: run.run_id }), { code: 'CAVE_FLOOR_SEALED' });
  await clearFloor(service, 'visitor-a', run.run_id, 'd1');
  const floorOne = state.visited.get(1).floor;
  await assert.rejects(() => service.descend('visitor-a', { run_id: run.run_id }), { code: 'CAVE_NOT_AT_DESCENT' });
  const carriedBefore = { ...service.view(state).carried };
  state.player.x = floorOne.descent.x; state.player.y = floorOne.descent.y;
  const second = await service.descend('visitor-a', { run_id: run.run_id });
  assert.equal(second.depth, 2);
  assert.equal(second.level, 2);
  assert.equal(second.kills, 0);
  assert.equal(second.cleared, false);
  assert.equal(second.monsters.length, 5);
  assert.equal(second.monsters.every(monster => monster.alive), true);
  assert.deepEqual({ x: second.player.x, y: second.player.y }, { x: second.level_layout.entry.x, y: second.level_layout.entry.y });
  assert.ok(second.carried.credits >= carriedBefore.credits, 'carried loot travels deeper');
  assert.equal(second.stats.depth_reached, 2);
  // Ascending from depth 2 returns through the stairwell and keeps floor-1 state.
  const floorTwo = state.visited.get(2).floor;
  state.player.x = floorTwo.exit.x; state.player.y = floorTwo.exit.y;
  const up = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(up.ascended, true);
  assert.equal(up.depth, 1);
  assert.equal(up.status, 'playing');
  assert.deepEqual({ x: up.player.x, y: up.player.y }, { x: floorOne.descent.x, y: floorOne.descent.y });
  assert.equal(state.visited.get(1).kills, floorOne.required, 'cleared floor stays cleared when revisited');
  // Leaving away from the exit is rejected.
  state.player.x = floorOne.entry.x; state.player.y = floorOne.entry.y;
  const movedAway = { x: floorOne.descent.x, y: floorOne.descent.y };
  state.player.x = movedAway.x; state.player.y = movedAway.y;
  if (Math.hypot(floorOne.exit.x - movedAway.x, floorOne.exit.y - movedAway.y) > CAVE_CONTRACT.player.interact_radius) {
    await assert.rejects(() => service.exit('visitor-a', { run_id: run.run_id }), { code: 'CAVE_NOT_AT_EXIT' });
  }
  state.player.x = floorOne.exit.x; state.player.y = floorOne.exit.y;
  const extracted = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(extracted.view.status, 'exited');
  assert.equal(extracted.settlement.depth, 2, 'depth reached is banked');
  assert.equal(extracted.settlement.kind, 'extraction');
});

test('floor weapon chests upgrade once and deeper loot chests add carried loot', async () => {
  const { service } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floorOne = state.visited.get(1).floor;
  state.visited.get(1).kills = floorOne.required;
  state.player.x = floorOne.descent.x; state.player.y = floorOne.descent.y;
  await service.descend('visitor-a', { run_id: run.run_id });
  const floorTwo = state.visited.get(2).floor;
  const chest = state.visited.get(2).chests.find(value => value.id === 'chest-2-1');
  assert.ok(chest && chest.weapon === 'iron');
  await assert.rejects(() => service.chest('visitor-a', { run_id: run.run_id, chest_id: chest.id }), { code: 'CAVE_NOT_AT_CHEST' });
  standNear(state, floorTwo, chest, 30);
  const opened = await service.chest('visitor-a', { run_id: run.run_id, chest_id: chest.id });
  assert.equal(opened.opened, true);
  assert.equal(opened.weapon.id, 'iron');
  assert.equal(opened.weapon.damage, 18);
  assert.equal(opened.found_weapon.id, 'iron');
  const again = await service.chest('visitor-a', { run_id: run.run_id, chest_id: chest.id });
  assert.equal(again.duplicate, true);
  // Depth 3 grants the caveforged blade.
  state.visited.get(2).kills = floorTwo.required;
  state.player.x = floorTwo.descent.x; state.player.y = floorTwo.descent.y;
  await service.descend('visitor-a', { run_id: run.run_id });
  const floorThree = state.visited.get(3).floor;
  const deepChest = state.visited.get(3).chests.find(value => value.id === 'chest-3-1');
  assert.equal(deepChest.weapon, 'caveforged');
  standNear(state, floorThree, deepChest, 30);
  const deepest = await service.chest('visitor-a', { run_id: run.run_id, chest_id: deepChest.id });
  assert.equal(deepest.weapon.id, 'caveforged');
  assert.ok(deepest.weapon.damage > opened.weapon.damage);
  // Depth 6 carries a loot chest instead of a weapon.
  const six = service.floorStateFor(state, 6);
  state.depth = 6;
  assert.equal(six.chests.length, 1);
  assert.equal(six.chests[0].weapon, null);
  standNear(state, six.floor, six.chests[0], 30);
  const before = service.view(state).carried;
  const looted = await service.chest('visitor-a', { run_id: run.run_id, chest_id: six.chests[0].id });
  assert.equal(looted.loot.credits, six.chests[0].credits);
  assert.equal(looted.loot.xp, six.chests[0].xp);
  assert.equal(looted.carried.credits, before.credits + six.chests[0].credits);
});

test('hazards damage a visitor once per cooldown on deeper floors', async () => {
  const { service, tick } = serviceAt();
  const { run } = await start(service, 'visitor-a', { loadout: rangedLoadout });
  const state = service.runs.get('visitor-a');
  const floorOne = state.visited.get(1).floor;
  state.visited.get(1).kills = floorOne.required;
  state.player.x = floorOne.descent.x; state.player.y = floorOne.descent.y;
  await service.descend('visitor-a', { run_id: run.run_id });
  const floorTwo = state.visited.get(2).floor;
  assert.ok(floorTwo.hazards.length >= 1, 'depth 2 has a hazard');
  const hazard = floorTwo.hazards[0];
  const before = state.player.hp;
  state.player.x = hazard.x; state.player.y = hazard.y;
  tick(1100);
  const hit = (await service.snapshot('visitor-a')).run;
  assert.ok(hit.player.hp < before, 'standing in a hazard hurts');
  const afterFirst = hit.player.hp;
  tick(200);
  const unchanged = (await service.snapshot('visitor-a')).run;
  assert.equal(unchanged.player.hp, afterFirst, 'hazards respect their cooldown');
  tick(900);
  const second = (await service.snapshot('visitor-a')).run;
  assert.ok(second.player.hp < afterFirst, 'standing in a hazard keeps hurting');
});

test('rare relics are collected once, carried, and included in extraction settlement', async () => {
  const { service, calls } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floorFour = service.floorStateFor(state, 4);
  state.depth = 4;
  assert.ok(floorFour.relic, 'depth 4 always hides a relic');
  await assert.rejects(() => service.relic('visitor-a', { run_id: run.run_id, request_id: 'relic-req-0001' }), { code: 'CAVE_NOT_AT_RELIC' });
  standNear(state, floorFour.floor, floorFour.relic, 30);
  const collected = await service.relic('visitor-a', { run_id: run.run_id, request_id: 'relic-req-0001' });
  assert.equal(collected.collected, true);
  assert.equal(collected.relic_found.id, floorFour.relic.relic_id);
  assert.ok(collected.carried.relics.includes(floorFour.relic.relic_id));
  assert.equal(collected.carried.items.relic, 1);
  assert.equal(collected.stats.relics, 1);
  const duplicate = await service.relic('visitor-a', { run_id: run.run_id, request_id: 'relic-req-0001' });
  assert.equal(duplicate.duplicate, true);
  // Walk back to depth 1 and extract through the real exit.
  state.depth = 1;
  const floorOne = state.visited.get(1).floor;
  state.player.x = floorOne.exit.x; state.player.y = floorOne.exit.y;
  const extracted = await service.exit('visitor-a', { run_id: run.run_id });
  assert.ok(calls.extracts[0].carried.relics.includes(floorFour.relic.relic_id));
  assert.equal(extracted.settlement.relics.includes(floorFour.relic.relic_id), true);
});

test('monsters chase, deal server-owned damage and return home when the visitor escapes', async () => {
  const { service, tick } = serviceAt();
  await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  const monster = state.visited.get(1).monsters[0];
  standNear(state, floor, monster, 24);
  tick(1300);
  const after = (await service.snapshot('visitor-a')).run;
  assert.ok(after.player.hp < CAVE_CONTRACT.player.max_hp, 'the server applies monster damage');
  assert.equal(after.monsters[0].state, 'attack');
  // Move far beyond aggro range; the next advance resets the monster home.
  state.player.x = floor.entry.x; state.player.y = floor.entry.y;
  standNear(state, floor, floor.descent, 10);
  state.player.x = floor.descent.x; state.player.y = floor.descent.y;
  tick(300);
  await service.snapshot('visitor-a');
  const far = state.visited.get(1).monsters.find(value => value.id === monster.id);
  if (Math.hypot(state.player.x - monster.home.x, state.player.y - monster.home.y) > monster.aggro * 2.2) {
    assert.deepEqual({ x: far.x, y: far.y }, monster.home);
    assert.equal(far.state, 'idle');
  }
});

test('death settles once, keeps the run dead, and respawn restarts at the entrance', async () => {
  const { service, calls, tick } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  const monster = state.visited.get(1).monsters[0];
  standNear(state, floor, monster, 24);
  // Carry some unbanked loot so death has something to lose.
  state.carried.credits = 7; state.carried.xp = 12;
  state.player.hp = 1;
  tick(1500);
  const dead = (await service.snapshot('visitor-a')).run;
  assert.equal(dead.status, 'dead');
  assert.equal(calls.defeats.length, 1);
  assert.equal(calls.defeats[0].carried.credits, 7, 'the settlement sees the unbanked loot');
  assert.equal(calls.defeats[0].requestId, `${run.run_id}:death:1`);
  assert.equal(dead.settlement.kind, 'death');
  assert.equal(dead.carried.credits, 0, 'carried loot is lost on death');
  assert.equal(dead.respawn.available, true);
  await service.snapshot('visitor-a');
  assert.equal(calls.defeats.length, 1, 'repeated snapshots never settle twice');
  await assert.rejects(() => service.move('visitor-a', { run_id: run.run_id, x: dead.player.x, y: dead.player.y }), { code: 'CAVE_RUN_ENDED' });
  const respawned = await service.respawn('visitor-a', { run_id: run.run_id });
  assert.equal(respawned.status, 'playing');
  assert.equal(respawned.depth, 1);
  assert.equal(respawned.player.hp, CAVE_CONTRACT.player.max_hp);
  assert.equal(respawned.player.stamina, CAVE_CONTRACT.player.max_stamina);
  assert.deepEqual(respawned.carried, { credits: 0, xp: 0, items: { ore: 0, crystal: 0, herb: 0, relic: 0 }, relics: [] });
  assert.equal(respawned.monsters.every(value => value.alive), true);
  assert.equal(respawned.respawned, true);
  assert.equal(respawned.stats.deaths, 1);
  // A dead visitor can also leave the cave without a second penalty.
  state.player.hp = 1;
  const again = state.visited.get(1).monsters[0];
  standNear(state, current(service).floor, again, 24);
  tick(1500);
  await service.snapshot('visitor-a');
  assert.equal(calls.defeats.length, 2);
  assert.equal(calls.defeats[1].requestId, `${run.run_id}:death:2`, 'a later death uses a fresh idempotency key');
  const left = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(left.view.status, 'exited');
  assert.deepEqual(left.exterior, exterior);
  assert.equal(calls.extracts.length, 0, 'leaving after death does not bank lost loot');
});

test('extraction banks carried loot once per run; respawned runs use a fresh settlement key', async () => {
  const { service, calls, tick } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  state.carried.credits = 23; state.carried.xp = 41; state.carried.items.ore = 2;
  const floor = current(service).floor;
  state.player.x = floor.exit.x; state.player.y = floor.exit.y;
  const first = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(first.view.status, 'exited');
  assert.equal(first.settlement.credits, 23);
  assert.equal(first.settlement.xp, 41);
  assert.equal(calls.extracts.length, 1);
  assert.equal(calls.extracts[0].requestId, `${run.run_id}:extract:1`);
  assert.equal(calls.extracts[0].carried.items.ore, 2);
  assert.deepEqual(service.view(state).carried, { credits: 0, xp: 0, items: { ore: 0, crystal: 0, herb: 0, relic: 0 }, relics: [] });
  // Resume the exited run, gather more, die, respawn and extract again. Each
  // settlement uses a distinct idempotency key for the same run.
  const resumed = await service.start('visitor-a', { exterior, site_id: 'cave-north', credential });
  assert.equal(resumed.resumed, true);
  state.carried.credits = 5;
  state.player.hp = 1;
  const monster = state.visited.get(1).monsters.find(value => value.alive);
  assert.ok(monster);
  standNear(state, current(service).floor, monster, 24);
  tick(1500);
  const dead = await service.snapshot('visitor-a');
  assert.equal(dead.run.status, 'dead');
  const respawned = await service.respawn('visitor-a', { run_id: run.run_id });
  assert.equal(respawned.status, 'playing');
  state.carried.credits = 9;
  const floorOne = state.visited.get(1).floor;
  state.player.x = floorOne.exit.x; state.player.y = floorOne.exit.y;
  const second = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(calls.extracts.length, 2);
  assert.equal(calls.extracts[1].requestId, `${run.run_id}:extract:2`);
  assert.equal(second.settlement.credits, 9);
  assert.equal(calls.defeats.length, 1);
});

test('stamina drains while sprinting, limits step distance, and regenerates after a pause', async () => {
  const { service, tick } = serviceAt();
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  const room = floor.rooms[0];
  state.player.x = Math.min(room.x + room.width - 40, floor.entry.x + 40); state.player.y = floor.entry.y;
  tick(1000);
  const from = { x: state.player.x, y: state.player.y };
  // Sprint step longer than the normal walk limit for the same elapsed window.
  const sprintTarget = { x: from.x - 80, y: from.y };
  if (isFloorWalkable(floor, sprintTarget)) {
    const sprinted = await service.move('visitor-a', { run_id: run.run_id, ...sprintTarget, sprint: true });
    assert.equal(sprinted.sprinting, true);
    assert.ok(sprinted.player.stamina < CAVE_CONTRACT.player.max_stamina, 'sprinting spends stamina');
    assert.ok(sprinted.player.stamina <= CAVE_CONTRACT.player.max_stamina - 9, 'one second of sprinting drains at the capped rate');
    assert.ok(sprinted.player.stamina >= CAVE_CONTRACT.player.max_stamina - CAVE_CONTRACT.player.sprint_drain_per_second * 0.5 - 1);
  }
  // Walking cannot cover a sprint-sized jump in a tiny elapsed window.
  state.player.x = room.x + 120; state.player.y = floor.entry.y;
  state.player.stamina = 100;
  tick(10);
  const tooFar = { x: room.x + 120 + 100, y: floor.entry.y };
  await assert.rejects(() => service.move('visitor-a', { run_id: run.run_id, ...tooFar, sprint: false }), { code: 'CAVE_MOVE_TOO_FAR' });
  // After the regen delay stamina climbs back up.
  state.player.stamina = 20; state.player.lastStaminaUseAt = 0;
  tick(1500);
  const recovered = (await service.snapshot('visitor-a')).run;
  assert.ok(recovered.player.stamina > 20);
});

test('runs resume before the reset window, expire afterwards, and the run map stays bounded', async () => {
  const { service, tick } = serviceAt({ resetMs: 60_000, maxRuns: 3 });
  const { run } = await start(service);
  const state = service.runs.get('visitor-a');
  const floor = current(service).floor;
  // Dropping out at the exit banks carried loot and clears the sack.
  state.carried.credits = 4;
  state.player.x = floor.exit.x; state.player.y = floor.exit.y;
  const left = await service.exit('visitor-a', { run_id: run.run_id });
  assert.equal(left.view.status, 'exited');
  assert.equal(left.view.banked.credits, 4);
  tick(30_000);
  const resumed = await start(service);
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.run.status, 'playing');
  assert.equal(resumed.run.carried.credits, 0, 'banked loot is not carried again');
  assert.equal(resumed.run.banked.credits, 4, 'the exited run keeps its banked summary');
  assert.equal(resumed.run.kills, 0);
  await service.exit('visitor-a', { run_id: resumed.run.run_id });
  tick(60_001);
  const fresh = await start(service);
  assert.equal(fresh.resumed, false);
  assert.deepEqual(fresh.run.carried, { credits: 0, xp: 0, items: { ore: 0, crystal: 0, herb: 0, relic: 0 }, relics: [] });
  for (const visitor of ['b1', 'b2', 'b3', 'b4']) await start(service, visitor);
  assert.ok(service.runs.size <= 3, 'the active run map never exceeds maxRuns');
});

test('monsters on every floor stay inside walkable space and the full floor state is bounded', () => {
  for (const site of CAVE_SITES) {
    for (const depth of [1, 2, 3, 4, 5, 6]) {
      const floor = generateCaveFloor(site.id, depth);
      for (const monster of floor.monsters) assert.equal(isFloorWalkable(floor, monster), true);
      assert.ok(floor.rooms.length <= CAVE_CONTRACT.floors.room_max);
      assert.ok(floor.monsters.length <= CAVE_CONTRACT.floors.max_monsters);
    }
  }
});
