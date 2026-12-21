import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCaveFloor, publicFloorLayout } from '../service/cave-generator.js';
import { CAVE_CONTRACT } from '../src/gameplay-contracts.js';
import {
  CaveSession, directionLabel, moveInCave, nearestCaveInteraction, walkableInLayout,
} from '../web/dist/world/cave-session.js';

function makeView(depth = 1, overrides = {}) {
  const floor = generateCaveFloor('cave-north', depth);
  const layout = publicFloorLayout(floor);
  return {
    contract_version: 2, run_id: 'cave-11111111-1111-4111-8111-111111111111',
    site_id: floor.site_id, site_name: 'Northern cave', seed: floor.seed,
    depth: floor.depth, level: floor.depth, level_name: floor.name, level_layout: layout,
    status: 'playing',
    player: { x: layout.entry.x, y: layout.entry.y, facing: 'down', hp: 100, max_hp: 100, stamina: 100, max_stamina: 100, hit: false },
    monsters: [], resources: [], hazards: layout.hazards, relic: null, chests: [],
    kills: 0, required: floor.required, cleared: false, can_descend: false, max_depth: CAVE_CONTRACT.max_depth,
    weapon: { id: 'wooden_sword', name: 'Wooden Sword', damage: 12, range: 62 }, armor: null,
    potion: { available: 0, heal: 45 },
    carried: { credits: 12, xp: 20, items: { ore: 1, crystal: 0, herb: 0, relic: 0 }, relics: [] },
    stats: { kills: 0, gathered: 0, depth_reached: depth, relics: 0, deaths: 0 },
    reset_at: new Date(0).toISOString(),
    ...overrides,
  };
}

test('client movement uses the shared room+corridor collision and slides along walls', () => {
  const view = makeView(1);
  const layout = view.level_layout;
  assert.equal(walkableInLayout(layout, layout.entry), true);
  assert.equal(walkableInLayout(layout, { x: 4, y: 4 }), false, 'rock outside every room is blocked');
  assert.equal(walkableInLayout(layout, { x: 4, y: 4 }, 0), false);
  // Some corridor centres are walkable even though they are not inside a room rect.
  const inside = (point, rect) => point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
  const corridor = layout.corridors.find(rect => {
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    return !layout.rooms.some(room => inside(point, room));
  });
  assert.ok(corridor, 'the floor has a corridor section outside every room');
  const centre = { x: corridor.x + corridor.width / 2, y: corridor.y + corridor.height / 2 };
  assert.equal(walkableInLayout(layout, centre), true);
  assert.equal(walkableInLayout({ rooms: layout.rooms, corridors: [] }, centre), false, 'the corridor is not secretly a room');

  const start = { ...layout.entry };
  const moved = moveInCave(layout, start, { x: 1, y: 0 }, 0.05, CAVE_CONTRACT.player.speed);
  assert.equal(moved.moved, true);
  assert.ok(moved.x > start.x);
  assert.equal(moved.y, start.y);
  assert.equal(moveInCave(layout, start, { x: 0, y: 0 }, 0.05, 150).moved, false);
  assert.equal(moveInCave(layout, start, { x: 1, y: 0 }, 0, 150).moved, false);
  // dt is clamped to 50 ms so a paused tab cannot teleport.
  const bigStep = moveInCave(layout, start, { x: 1, y: 0 }, 5, CAVE_CONTRACT.player.speed);
  assert.ok(Math.abs(bigStep.x - start.x) <= CAVE_CONTRACT.player.speed * 0.05 + 0.001);
  // Sprinting covers more ground in the same time.
  const walk = moveInCave(layout, start, { x: -1, y: 0 }, 0.05, CAVE_CONTRACT.player.speed);
  const sprint = moveInCave(layout, start, { x: -1, y: 0 }, 0.05, CAVE_CONTRACT.player.sprint_speed);
  assert.ok(Math.abs(sprint.x - start.x) > Math.abs(walk.x - start.x));
  // Diagonal input cannot move faster than straight input.
  const diagonal = moveInCave(layout, start, { x: 1, y: 1 }, 0.05, CAVE_CONTRACT.player.speed);
  assert.ok(Math.hypot(diagonal.x - start.x, diagonal.y - start.y) <= Math.hypot(moved.x - start.x, moved.y - start.y) + 0.001);
  assert.equal(moveInCave(null, start, { x: 1, y: 1 }, 0.05, 150).moved, false);
});

test('contextual interaction follows the shared priority: chest, relic, exit, descent, gather, attack', () => {
  const depth1 = makeView(1, { cleared: true, kills: 4 });
  const layout = depth1.level_layout;
  const atExit = { ...layout.exit };
  assert.equal(nearestCaveInteraction(depth1, atExit).action, 'exit');
  assert.equal(nearestCaveInteraction(depth1, atExit).label, 'Extract & bank');
  assert.match(nearestCaveInteraction(depth1, atExit).prompt, /Extract and bank 12 CR/);
  const depth2 = makeView(2);
  assert.equal(nearestCaveInteraction(depth2, depth2.level_layout.exit).label, 'Climb up');

  const chestView = { ...depth1, chests: [{ id: 'chest-1', x: atExit.x, y: atExit.y, opened: false }] };
  assert.equal(nearestCaveInteraction(chestView, atExit).action, 'chest');
  assert.equal(nearestCaveInteraction(chestView, atExit).id, 'chest-1');
  const openedView = { ...depth1, chests: [{ id: 'chest-1', x: atExit.x, y: atExit.y, opened: true }] };
  assert.equal(nearestCaveInteraction(openedView, atExit).action, 'exit', 'opened chests no longer take priority');

  const relicView = {
    ...chestView,
    relic: { id: 'relic-4', relic_id: 'echo_shell', name: 'Echo Shell', x: atExit.x, y: atExit.y, credits: 12, xp: 28, collected: false },
  };
  assert.equal(nearestCaveInteraction(relicView, atExit).action, 'chest', 'chest still outranks a relic in reach');
  const relicOnly = { ...relicView, chests: [] };
  const relicInteraction = nearestCaveInteraction(relicOnly, atExit);
  assert.equal(relicInteraction.action, 'relic');
  assert.match(relicInteraction.prompt, /Echo Shell/);
  const collectedRelic = { ...relicOnly, relic: { ...relicOnly.relic, collected: true } };
  assert.equal(nearestCaveInteraction(collectedRelic, atExit).action, 'exit');

  const atDescent = { ...depth1.level_layout.descent };
  const sealed = nearestCaveInteraction({ ...depth1, cleared: false, kills: 2, required: 4 }, atDescent);
  assert.equal(sealed.action, 'descent');
  assert.match(sealed.prompt, /Sealed · defeat 2 more/);
  const open = nearestCaveInteraction(depth1, atDescent);
  assert.equal(open.action, 'descent');
  assert.match(open.prompt, /Descend to depth 2/);

  // Move far from exit/descent to test gather vs attack.
  const away = makeView(1);
  const awayLayout = away.level_layout;
  const spotRoom = awayLayout.rooms.find(room => {
    const c = { x: room.x + room.width / 2, y: room.y + room.height / 2 };
    return Math.hypot(c.x - awayLayout.exit.x, c.y - awayLayout.exit.y) > 150
      && awayLayout.descent && Math.hypot(c.x - awayLayout.descent.x, c.y - awayLayout.descent.y) > 150;
  });
  assert.ok(spotRoom, 'a room away from exit and descent exists');
  const spot = { x: spotRoom.x + spotRoom.width / 2, y: spotRoom.y + spotRoom.height / 2 };
  const gatherView = {
    ...away,
    resources: [{ id: 'resource-1', kind: 'ore', variant: 'iron', label: 'Ore seam', x: spot.x, y: spot.y + 20, credits: 4, xp: 7, item: 'ore', gathered: false }],
  };
  assert.equal(nearestCaveInteraction(gatherView, spot).action, 'gather');
  assert.equal(nearestCaveInteraction(gatherView, spot).prompt, 'Gather ore seam');
  const gatheredView = { ...gatherView, resources: [{ ...gatherView.resources[0], gathered: true }] };
  assert.equal(nearestCaveInteraction(gatheredView, spot).action, 'none');
  const monsterView = {
    ...gatherView,
    monsters: [
      { id: 'crawler-1', kind: 'crawler', boss: false, x: spot.x + 30, y: spot.y, hp: 24, max_hp: 36, alive: true, state: 'idle', hit: false, hit_until: 0 },
    ],
  };
  assert.equal(nearestCaveInteraction(monsterView, spot).action, 'gather', 'gather outranks a monster in reach');
  const attackView = { ...monsterView, resources: [] };
  const attack = nearestCaveInteraction(attackView, spot);
  assert.equal(attack.action, 'attack');
  assert.equal(attack.id, 'crawler-1');
  const farMonster = { ...attackView, monsters: [{ ...attackView.monsters[0], x: spot.x + 200 }] };
  assert.equal(nearestCaveInteraction(farMonster, spot).action, 'none');
  const deadMonster = { ...attackView, monsters: [{ ...attackView.monsters[0], alive: false }] };
  assert.equal(nearestCaveInteraction(deadMonster, spot).action, 'none');
  const bossView = { ...attackView, monsters: [{ ...attackView.monsters[0], kind: 'grizzly', boss: true }] };
  assert.match(nearestCaveInteraction(bossView, spot).prompt, /boss grizzly/);
  // Cleared floor with nothing in reach points to the passage.
  const clearedPrompt = nearestCaveInteraction({ ...away, cleared: true, kills: 4 }, spot);
  assert.equal(clearedPrompt.action, 'none');
  assert.match(clearedPrompt.prompt, /Passage open · head/);
  assert.equal(nearestCaveInteraction(null, spot).action, 'none');
  assert.equal(directionLabel({ x: 0, y: 0 }, { x: 100, y: 10 }), 'east');
  assert.equal(directionLabel({ x: 0, y: 0 }, { x: 10, y: -100 }), 'north');
  assert.equal(directionLabel({ x: 0, y: 0 }, { x: 80, y: 80 }), 'south-east');
});

test('cave session request ids are unique and accepted by the server id format', () => {
  const session = new CaveSession();
  const pattern = /^[a-zA-Z0-9_-]{8,96}$/;
  const ids = new Set();
  for (let index = 0; index < 50; index += 1) {
    const id = session.requestId('strike');
    assert.match(id, pattern);
    assert.equal(ids.has(id), false);
    ids.add(id);
  }
  assert.equal(session.run, null);
  assert.equal(session.siteId, 'cave-north');
});
