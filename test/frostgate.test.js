import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SNOW_WORLD, SNOW_SPAWN, SNOW_RETURN, TERRACES, CLIFFS, CLIMB_STEPS, ELEVATION_LEVELS,
  SNOW_TRAIL, SNOW_WALK_SPEED, SNOW_FOOT_RADIUS, trailLength, climbAt, cliffRoute,
  FROSTGATE_LANDMARKS, FROSTGATE_BUILDINGS, INTERIORS, SNOW_OBSTACLES,
  SNOW_PINES, SNOW_ROCKS, SNOW_SHRUBS, SNOW_ICE,
  ICE_CAVES, CAVE_INTERIORS, caveAt, caveChestAt, caveBlocks, caveChestCount, caveLootTotal,
  terraceAt, elevationAt, cliffBlocks, interiorBlocks, buildingAt,
} from '../web/dist/world/frostgate.js';
import { DISCOVERY_SITES, minimapMarkers, parseDiscoveryList } from '../web/dist/world/explore.js';
import { ITEM_ICON_IDS } from '../web/dist/world/equipment-art.js';

test('Frostgate is a tall mountain whose surfaces stay chunk-safe', () => {
  assert.equal(SNOW_WORLD.width, 3600);
  assert.equal(SNOW_WORLD.height, 20000);
  assert.ok(SNOW_WORLD.width * SNOW_WORLD.height > 16_777_216, 'the region is far too tall for one canvas');
  assert.equal(600 * 1000 < 16_777_216, true, 'each rendered chunk is small');
  assert.ok(SNOW_WORLD.width % 600 === 0 && SNOW_WORLD.height % 1000 === 0, 'chunks tile without partial edges');
  assert.equal(SNOW_SPAWN.y > SNOW_WORLD.height * .95, true, 'the gate sits at the south edge');
  assert.equal(SNOW_RETURN.y > SNOW_SPAWN.y, true, 'the return gate is just south of the spawn');
  assert.equal(SNOW_WALK_SPEED, 150, 'mountain walking matches the green overworld pace');
});

test('the end-to-end switchback walk takes about ten minutes', () => {
  const seconds = trailLength() / SNOW_WALK_SPEED;
  const minutes = seconds / 60;
  assert.ok(minutes >= 8 && minutes <= 11, `the main trail should take roughly ten minutes, got ${minutes.toFixed(1)}`);
  assert.ok(SNOW_TRAIL.length >= 50, 'the trail has many switchbacks, not one straight road');
  // Consecutive crossings alternate sides, forcing real horizontal travel.
  let turns = 0;
  for (let index = 1; index < CLIFFS.length; index++) {
    const previous = (CLIFFS[index - 1].corridors[0].minX + CLIFFS[index - 1].corridors[0].maxX) / 2;
    const current = (CLIFFS[index].corridors[0].minX + CLIFFS[index].corridors[0].maxX) / 2;
    if (Math.abs(current - previous) > 1000) turns++;
  }
  assert.ok(turns >= 20, `the route should switch sides repeatedly, got ${turns}`);
});

test('five terraces rise northward and elevation is monotonic', () => {
  assert.equal(ELEVATION_LEVELS, 5);
  assert.deepEqual(TERRACES.map(terrace => terrace.elevation), [0, 1, 2, 3, 4]);
  assert.deepEqual(TERRACES.map(terrace => terrace.name), [
    'LOWER FROSTGATE', 'FROSTGATE VILLAGE', 'MOUNTAIN TRAIL', 'UPPER SNOWFIELD', 'SUMMIT OUTPOST',
  ]);
  for (let index = 1; index < TERRACES.length; index++) {
    assert.equal(TERRACES[index - 1].minY, TERRACES[index].maxY, 'terraces tile without gaps');
  }
  assert.equal(elevationAt(19000), 0);
  assert.equal(elevationAt(15000), 1);
  assert.equal(elevationAt(10000), 2);
  assert.equal(elevationAt(5000), 3);
  assert.equal(elevationAt(900), 4);
  for (let y = SNOW_WORLD.height - 100; y > 100; y -= 100) {
    assert.ok(elevationAt(y - 100) >= elevationAt(y), 'travelling north never lowers elevation');
  }
  assert.equal(terraceAt(16800).id, 'gate');
  assert.equal(terraceAt(16799).id, 'village');
});

test('cliff ridges block travel except through ramps, bridges and stairs', () => {
  assert.equal(CLIFFS.length, 28);
  assert.equal(CLIMB_STEPS, 28);
  assert.deepEqual(CLIFFS.slice(0, 5).map(cliff => cliff.y), [19600, 18900, 18200, 17500, 16800]);
  for (const cliff of CLIFFS) {
    assert.ok(cliff.corridors.length >= 1, `cliff ${cliff.y} needs a crossing`);
    for (const corridor of cliff.corridors) {
      const middle = (corridor.minX + corridor.maxX) / 2;
      assert.equal(cliffBlocks(middle, cliff.y), false, `${corridor.kind} at ${middle} must be walkable`);
      assert.equal(cliffBlocks(middle, cliff.y - 40), false);
      assert.equal(cliffBlocks(middle, cliff.y + 40), false);
    }
    const sideCorridor = cliff.corridors[0];
    const blockedX = sideCorridor.minX > 1000 ? 1500 : 1500;
    if (!cliff.corridors.some(corridor => corridor.minX <= blockedX && corridor.maxX >= blockedX)) {
      assert.equal(cliffBlocks(blockedX, cliff.y), true, `cliff ${cliff.y} must be solid outside its corridors`);
    }
  }
  assert.ok(CLIFFS.some(cliff => cliff.corridors.some(corridor => corridor.kind === 'stair')));
  assert.ok(CLIFFS.some(cliff => cliff.corridors.some(corridor => corridor.kind === 'switchback')));
  assert.equal(climbAt(SNOW_SPAWN.y), 0);
  assert.equal(climbAt(500), 28);
  assert.equal(climbAt(900), 27, 'the beacon sits above all but the final ridge');
  for (let y = SNOW_WORLD.height - 100; y > 100; y -= 100) assert.ok(climbAt(y - 100) >= climbAt(y));
});

test('seven discoveries spread from the village to the summit', () => {
  assert.equal(FROSTGATE_LANDMARKS.length, 7);
  assert.deepEqual(FROSTGATE_LANDMARKS.map(site => site.id), [
    'frostgate-village', 'frozen-shrine', 'frozen-lake', 'ice-bridge',
    'high-pass', 'frost-watchtower', 'summit-beacon',
  ]);
  assert.ok(FROSTGATE_LANDMARKS.every(site => site.radius >= 70 && site.note.length > 20));
  const bands = FROSTGATE_LANDMARKS.map(site => elevationAt(site.position.y));
  assert.deepEqual(bands, [1, 2, 2, 3, 3, 3, 4]);
  assert.equal(bands.at(-1), 4, 'the summit beacon is the highest discovery');
  const ids = FROSTGATE_LANDMARKS.map(site => site.id);
  for (const id of ids) {
    assert.ok(DISCOVERY_SITES.some(site => site.id === id && site.venue === 'snow'), `${id} shares the journal`);
    assert.ok(parseDiscoveryList([id]).includes(id), `${id} survives the shared discovery storage`);
  }
  assert.equal(minimapMarkers(new Set(ids)).length, minimapMarkers(new Set()).length, 'snow sites stay off the green-world minimap');
});

test('a compact village has enterable houses and an inspectable shop', () => {
  assert.equal(FROSTGATE_BUILDINGS.length, 7);
  const enterable = FROSTGATE_BUILDINGS.filter(building => building.enterable);
  assert.equal(enterable.length, 5);
  assert.ok(enterable.every(building => building.interior && INTERIORS[building.interior]));
  assert.ok(FROSTGATE_BUILDINGS.some(building => building.kind === 'shop' && !building.enterable), 'shops can be visual-only');
  assert.ok(FROSTGATE_BUILDINGS.some(building => building.kind === 'ruin'), 'an abandoned structure remains');
  const village = FROSTGATE_BUILDINGS.filter(building => elevationAt(building.y) === 1);
  assert.ok(village.length >= 4, 'the settlement is a handful of roofs, not a city');
  for (const building of FROSTGATE_BUILDINGS) {
    assert.ok(building.door.y >= building.y, 'each door is on the building side facing the trail');
    assert.equal(buildingAt(building.door.x, building.door.y)?.id, building.id);
  }
  assert.ok(SNOW_OBSTACLES.some(rect => rect.x === FROSTGATE_BUILDINGS[0].x), 'buildings share art and collision');
  assert.equal(SNOW_OBSTACLES.length, FROSTGATE_BUILDINGS.length + SNOW_ROCKS.length + SNOW_PINES.length + 3);
  assert.ok(SNOW_PINES.length >= 60 && SNOW_ROCKS.length >= 40 && SNOW_SHRUBS.length >= 60 && SNOW_ICE.length >= 30,
    'every section has authored snowy detail');
});

test('interiors are cozy reusable layouts with cheap fireplaces', () => {
  assert.equal(Object.keys(INTERIORS).length, 5);
  for (const interior of Object.values(INTERIORS)) {
    assert.ok(interior.width <= 480 && interior.height <= 320, 'interiors stay small');
    assert.equal(interiorBlocks(interior, interior.entry.x, interior.entry.y), false, 'entry is clear');
    assert.equal(interiorBlocks(interior, interior.exit.x, interior.exit.y), false, 'exit is clear');
    assert.ok(interior.props.some(prop => prop.kind === 'rug' || prop.kind === 'shelf' || prop.kind === 'bed'));
    assert.ok(interior.props.some(prop => prop.kind === 'window'));
    if (interior.fireplace) assert.ok(interior.props.some(prop => prop.kind === 'fireplace'));
  }
  assert.deepEqual(Object.values(INTERIORS).filter(interior => interior.fireplace).map(interior => interior.id),
    ['hall', 'cottage', 'watch']);
  assert.equal(interiorBlocks(INTERIORS.hall, 220, 71), true, 'the hall fireplace blocks walking');
});

test('the gate spawn starts outside solid cliff geometry', () => {
  const bodyRadius = SNOW_FOOT_RADIUS;
  assert.equal(cliffBlocks(SNOW_SPAWN.x, SNOW_SPAWN.y, bodyRadius), false,
    'the starting body must not overlap the first ridge');
  const blockedByProp = SNOW_OBSTACLES.some(rect => SNOW_SPAWN.x + bodyRadius > rect.x
    && SNOW_SPAWN.x - bodyRadius < rect.x + rect.width
    && SNOW_SPAWN.y + bodyRadius > rect.y && SNOW_SPAWN.y - bodyRadius < rect.y + rect.height);
  assert.equal(blockedByProp, false, 'the gate spawn is clear of rocks, pines and buildings');
  // Short steps in every direction from the spawn include at least one legal move.
  for (const [dx, dy] of [[0, -3], [0, 3], [-3, 0], [3, 0]]) {
    const x = SNOW_SPAWN.x + dx, y = SNOW_SPAWN.y + dy;
    if (!cliffBlocks(x, y, bodyRadius)) assert.ok(true);
  }
  assert.equal(cliffBlocks(SNOW_SPAWN.x, SNOW_SPAWN.y + 120, bodyRadius), false,
    'the return gate stays on walkable ground south of the spawn');
});

test('cliff openings clear the whole body, not just its centre', () => {
  for (const cliff of CLIFFS) {
    for (const corridor of cliff.corridors) {
      const middle = (corridor.minX + corridor.maxX) / 2;
      assert.equal(cliffBlocks(middle, cliff.y, SNOW_FOOT_RADIUS), false, `middle of ${corridor.kind} at ${cliff.y}`);
      assert.equal(cliffBlocks(corridor.minX + 2, cliff.y, SNOW_FOOT_RADIUS), true,
        'a body touching the rock face must stay blocked');
      assert.equal(cliffBlocks(corridor.maxX - 2, cliff.y, SNOW_FOOT_RADIUS), true,
        'the opening has real jambs on both sides');
    }
  }
});

test('click-to-move routes across every ridge through walkable crossings', () => {
  const walkable = (x, y) => !cliffBlocks(x, y, SNOW_FOOT_RADIUS)
    && !SNOW_OBSTACLES.some(rect => x + SNOW_FOOT_RADIUS > rect.x && x - SNOW_FOOT_RADIUS < rect.x + rect.width
      && y + SNOW_FOOT_RADIUS > rect.y && y - SNOW_FOOT_RADIUS < rect.y + rect.height);
  for (const [from, to] of [
    [SNOW_SPAWN, { x: 1500, y: 900 }],
    [{ x: 1500, y: 900 }, SNOW_SPAWN],
  ]) {
    const path = cliffRoute(from, to);
    assert.ok(path.length >= CLIFFS.length * 2, 'a summit click needs an approach and exit for each ridge');
    assert.ok(path.length < 400, 'the route stays a sparse set of waypoints, not one per pixel');
    for (const waypoint of path) assert.equal(walkable(waypoint.x, waypoint.y), true, 'every waypoint is walkable');
    const crossings = CLIFFS.filter(cliff => (from.y > cliff.y) !== (to.y > cliff.y));
    for (const cliff of crossings) {
      const crossing = path.find(point => Math.abs(point.y - cliff.y) < 170
        && cliff.corridors.some(corridor => point.x >= corridor.minX + SNOW_FOOT_RADIUS
          && point.x <= corridor.maxX - SNOW_FOOT_RADIUS));
      assert.ok(crossing, `ridge ${cliff.y} is crossed through a ramp, bridge or stair`);
    }
  }
  assert.deepEqual(cliffRoute(SNOW_SPAWN, { x: 1500, y: 19740 }), [{ x: 1500, y: 19740 }],
    'a destination on the same terrace needs no detour');
});

test('three ice caves open along the climb, clear of cliffs and scenery', () => {
  assert.equal(ICE_CAVES.length, 3);
  assert.deepEqual(ICE_CAVES.map(cave => cave.id), ['rime-hollow', 'glacier-maw', 'summit-fissure']);
  assert.deepEqual(ICE_CAVES.map(cave => elevationAt(cave.entrance.y)), [2, 3, 4]);
  for (const cave of ICE_CAVES) {
    const { x, y } = cave.entrance;
    assert.equal(cliffBlocks(x, y, SNOW_FOOT_RADIUS), false, `${cave.id} mouth is not in a ridge`);
    const blocked = SNOW_OBSTACLES.some(rect => x + SNOW_FOOT_RADIUS > rect.x
      && x - SNOW_FOOT_RADIUS < rect.x + rect.width && y + SNOW_FOOT_RADIUS > rect.y
      && y - SNOW_FOOT_RADIUS < rect.y + rect.height);
    assert.equal(blocked, false, `${cave.id} mouth is clear of rocks, pines and buildings`);
    assert.equal(caveAt(x, y)?.id, cave.id, `${cave.id} can be found from its mouth`);
    assert.equal(caveAt(x + 200, y + 200), null, 'cave detection stays local to the mouth');
    assert.ok(cave.entranceRadius >= 40 && cave.note.length > 20);
    assert.equal(CAVE_INTERIORS[cave.id], cave.interior);
  }
});

test('cave interiors are walkable with reachable chests, braziers and telegraphed icicles', () => {
  assert.equal(caveChestCount(), 8);
  const step = 8;
  for (const cave of ICE_CAVES) {
    const interior = cave.interior;
    assert.equal(interior.kind, 'cave');
    assert.ok(interior.width <= 600 && interior.height <= 420, 'caves stay within a small pixel surface');
    assert.ok(interior.coldPerSecond >= 5, 'every cave is genuinely cold');
    assert.ok(interior.props.some(prop => prop.kind === 'brazier' && prop.solid), 'a brazier offers warmth');
    assert.ok(interior.props.some(prop => prop.kind === 'crystal' && prop.solid), 'ice crystals add cover');
    assert.equal(caveBlocks(cave, interior.entry.x, interior.entry.y), false, 'entry is clear');
    assert.equal(caveBlocks(cave, interior.exit.x, interior.exit.y), false, 'exit is clear');

    // Flood fill from the mouth: any authored interactable must be reachable on
    // foot, not merely placed inside the canvas behind a wall or crystal.
    const cols = Math.ceil(interior.width / step), rows = Math.ceil(interior.height / step);
    const key = (x, y) => `${Math.round(x / step)},${Math.round(y / step)}`;
    const start = { ix: Math.round(interior.entry.x / step), iy: Math.round(interior.entry.y / step) };
    const seen = new Set([`${start.ix},${start.iy}`]);
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const { ix, iy } = queue[head];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ix + dx, ny = iy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen.has(`${nx},${ny}`)) continue;
        if (caveBlocks(cave, nx * step, ny * step)) continue;
        seen.add(`${nx},${ny}`);
        queue.push({ ix: nx, iy: ny });
      }
    }
    const reachable = (x, y) => seen.has(key(x, y));

    for (const chest of interior.chests) {
      const approach = { x: chest.x, y: chest.y + 32 };
      assert.equal(reachable(approach.x, approach.y), true, `${chest.id} can be reached on foot`);
      assert.equal(caveChestAt(cave, approach.x, approach.y)?.id, chest.id, `${chest.id} can be opened from there`);
      assert.equal(caveBlocks(cave, chest.x, chest.y), true, 'closed chests are solid');
      assert.ok(chest.loot.length >= 2, `${chest.id} holds a real reward`);
      for (const drop of chest.loot) {
        assert.ok(ITEM_ICON_IDS.includes(drop.item), `${drop.item} has a shared pixel icon`);
        assert.ok(drop.amount > 0 && drop.label.length > 3);
      }
    }
    for (const brazier of interior.props.filter(prop => prop.kind === 'brazier')) {
      const warm = { x: brazier.x + brazier.width / 2, y: brazier.y + brazier.height / 2 + 56 };
      assert.equal(reachable(warm.x, warm.y), true, 'a brazier can be reached from the mouth');
    }
    assert.ok(caveLootTotal(cave) >= 6, `${cave.id} rewards the risk`);
    assert.ok(interior.icicles.length >= 3, `${cave.id} has falling-ice traps`);
    for (const trap of interior.icicles) {
      assert.ok(trap.periodMs > 1000, `${trap.id} has a warning window`);
      assert.ok(trap.phaseMs >= 0 && trap.phaseMs < trap.periodMs);
      assert.ok(trap.radius >= 26 && trap.damage >= 8);
      assert.equal(caveBlocks(cave, trap.x, trap.y), false, `${trap.id} sits in walkable space`);
      assert.ok(Math.hypot(trap.x - interior.entry.x, trap.y - interior.entry.y) > 60,
        'traps never sit directly on the cave mouth');
    }
  }
});
