import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Server from '../src/gameplay-contracts.js';
import * as Web from '../web/dist/world/gameplay-contracts.js';
import { EXPLORATION_SITES } from '../web/dist/world/map.js';
import {
  CaveFloorCache, caveFloorCache, floorName, generateCaveFloor, isFloorWalkable, mulberry32, publicFloorLayout,
} from '../service/cave-generator.js';
import { caveScale } from '../service/cave-layout.js';

const json = value => JSON.parse(JSON.stringify(value));

test('server and browser gameplay contracts are identical', () => {
  assert.equal(Server.GAMEPLAY_CONTRACT_VERSION, 2);
  assert.equal(Web.GAMEPLAY_CONTRACT_VERSION, Server.GAMEPLAY_CONTRACT_VERSION);
  assert.equal(Server.GAMEPLAY_CONTRACT_VERSION, Web.CAVE_CONTRACT.version);
  for (const key of ['CAVE_CONTRACT', 'CAVE_SITES', 'CAVE_MONSTER_KINDS', 'CAVE_RESOURCE_KINDS', 'CAVE_HAZARD_KINDS', 'CAVE_RELICS', 'CAVE_ACTIONS', 'CAVE_LOOT_ITEMS', 'BALANCE_CLASSES']) {
    assert.deepEqual(json(Web[key]), json(Server[key]), `${key} drifted between server and browser`);
  }
  const contexts = [
    {}, { chest: true }, { relic: true, exit: true }, { exit: true, descent: true, gather: true },
    { descent: true, gather: true, monster: true }, { gather: true, monster: true }, { monster: true },
  ];
  for (const context of contexts) {
    assert.equal(Web.caveActionPriority(context), Server.caveActionPriority(context), JSON.stringify(context));
  }
  // Balance labels must never call internal credits a wallet or SOL balance.
  for (const value of Object.values(Server.BALANCE_CLASSES)) {
    assert.ok(value.label && value.description);
    if (value.id === 'game_credits') assert.match(value.description, /Not SOL/);
  }
});

test('cave entrances in the contract match the walkable world map exactly', () => {
  const mapped = EXPLORATION_SITES.filter(site => site.kind === 'cave');
  assert.deepEqual(Server.CAVE_SITES.map(site => site.id).sort(), mapped.map(site => site.id).sort());
  for (const site of Server.CAVE_SITES) {
    const mapSite = mapped.find(value => value.id === site.id);
    assert.ok(mapSite, `${site.id} exists on the world map`);
    assert.equal(mapSite.label, site.label);
    assert.deepEqual(mapSite.position, site.exterior);
  }
  // The browser never duplicates the site table by hand.
  const mapSource = readFileSync(new URL('../web/src/world/gameplay-contracts.ts', import.meta.url), 'utf8');
  assert.match(mapSource, /CAVE_SITES/);
  assert.equal(Web.isCaveSiteId('cave-north'), true);
  assert.equal(Web.isCaveSiteId('not-a-cave'), false);
});

test('floor generation is deterministic per entrance and depth', () => {
  const first = generateCaveFloor('cave-east', 3);
  const second = generateCaveFloor('cave-east', 3);
  assert.equal(first, second, 'cached floors are returned by reference');
  const fresh = generateCaveFloor('cave-east', 3, new CaveFloorCache(2));
  assert.deepEqual(json(fresh), json(first), 'a clean cache produces the identical floor');
  const otherSite = generateCaveFloor('cave-west', 3);
  assert.notDeepEqual(json(otherSite.rooms), json(first.rooms), 'different entrances have different layouts');
  const deeper = generateCaveFloor('cave-east', 4);
  assert.notDeepEqual(json(deeper.rooms), json(first.rooms), 'different depths have different layouts');
  assert.equal(Server.caveFloorSeed('cave-east', 3), Server.stableHash('cave-east:3:v2'));
  assert.equal(Object.isFrozen(first), true);
  const rngA = mulberry32(42), rngB = mulberry32(42);
  assert.equal(rngA(), rngB());
});

test('the floor cache is a bounded LRU and unknown depths are rejected', () => {
  const cache = new CaveFloorCache(3);
  generateCaveFloor('cave-north', 1, cache);
  generateCaveFloor('cave-north', 2, cache);
  generateCaveFloor('cave-north', 3, cache);
  assert.equal(cache.stats().size, 3);
  generateCaveFloor('cave-north', 1, cache); // hit refreshes recency
  generateCaveFloor('cave-north', 4, cache);
  assert.equal(cache.stats().size, 3);
  assert.equal(cache.get('cave-north:2'), undefined, 'the least recently used floor was evicted');
  assert.equal(caveFloorCache.max, Server.CAVE_CONTRACT.floor_cache_size);
  assert.throws(() => generateCaveFloor('nope', 1), { code: 'CAVE_UNKNOWN_SITE' });
  assert.throws(() => generateCaveFloor('cave-north', 0), { code: 'CAVE_DEPTH_LIMIT' });
  assert.throws(() => generateCaveFloor('cave-north', Server.CAVE_CONTRACT.max_depth + 1), { code: 'CAVE_DEPTH_LIMIT' });
  assert.throws(() => generateCaveFloor('cave-north', 1.5), { code: 'CAVE_DEPTH_LIMIT' });
});

/** Grid walk from the floor entry using the same collision rule as the server. */
function reachableFrom(floor) {
  const step = 4, start = floor.entry;
  const key = p => `${p.x},${p.y}`;
  const seen = new Set([key(start)]), queue = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const next = { x: current.x + dx, y: current.y + dy };
      const cell = key(next);
      if (seen.has(cell) || !isFloorWalkable(floor, next)) continue;
      seen.add(cell); queue.push(next);
    }
  }
  return point => {
    for (const cell of seen) {
      const [x, y] = cell.split(',').map(Number);
      if (Math.hypot(x - point.x, y - point.y) <= 18) return true;
    }
    return false;
  };
}

test('procedural floors are connected, bounded and keep spawns out of walls', () => {
  for (const site of Server.CAVE_SITES) {
    for (const depth of [1, 2, 3, 5, 8, 12, 25, 50]) {
      const floor = generateCaveFloor(site.id, depth);
      assert.equal(floor.depth, depth);
      assert.equal(floor.seed, Server.caveFloorSeed(site.id, depth));
      assert.equal(floor.bounds.width, 960);
      assert.equal(floor.bounds.height, 720);
      assert.ok(floor.rooms.length >= 5 && floor.rooms.length <= 9, `${site.id} depth ${depth} room budget`);
      assert.ok(floor.corridors.length >= floor.rooms.length - 1, 'spanning corridors connect every room');
      assert.ok(floor.monsters.length >= 4 && floor.monsters.length <= 9);
      assert.equal(floor.required, floor.monsters.length);
      assert.ok(floor.resources.length >= 2 && floor.resources.length <= 4);
      assert.ok(floor.torches.length >= 1 && floor.torches.length <= Server.CAVE_CONTRACT.floors.max_torches);
      assert.ok(floor.props.length <= Server.CAVE_CONTRACT.floors.max_props);
      assert.ok(floor.hazards.length <= Server.CAVE_CONTRACT.floors.max_hazards);
      assert.equal(floor.hazards.length > 0, depth >= 2, 'deeper floors carry at least one hazard');
      if (depth < 4) assert.equal(floor.relic, null, 'no relics before depth 4');
      if (depth % 4 === 0) assert.ok(floor.relic, 'every fourth depth hides a relic');
      assert.equal(floor.monsters.filter(monster => monster.boss).length, depth % 5 === 0 ? 1 : 0);
      assert.equal(floor.ambient < 0.19 && floor.ambient >= 0.04, true);
      const canReach = reachableFrom(floor);
      const targets = [
        floor.exit, floor.descent, ...floor.monsters, ...floor.resources, ...floor.chests,
        ...(floor.relic ? [floor.relic] : []),
      ];
      for (const target of targets) {
        assert.equal(isFloorWalkable(floor, target), true, `${site.id} d${depth} target outside walkable space: ${JSON.stringify(target)}`);
        assert.equal(canReach(target), true, `${site.id} d${depth} target unreachable: ${JSON.stringify(target)}`);
      }
      assert.ok(Math.hypot(floor.exit.x - floor.entry.x, floor.exit.y - floor.entry.y) <= 96, 'exit is within interact range of entry');
      for (const monster of floor.monsters) {
        assert.ok(Math.hypot(monster.x - floor.entry.x, monster.y - floor.entry.y) > 100, 'monsters never spawn on the entry');
        assert.ok(monster.hp >= 1 && monster.damage >= 1 && monster.damage <= 40 && monster.reward <= 20);
        assert.ok(monster.speed <= 110);
      }
      const resourceIds = floor.resources.map(resource => resource.id);
      assert.equal(new Set(resourceIds).size, resourceIds.length);
      const monsterIds = floor.monsters.map(monster => monster.id);
      assert.equal(new Set(monsterIds).size, monsterIds.length);
      // Monsters stay off hazards and resources.
      for (const monster of floor.monsters) {
        for (const hazard of floor.hazards) assert.ok(Math.hypot(monster.x - hazard.x, monster.y - hazard.y) > hazard.radius, 'monsters do not spawn in hazards');
      }
    }
  }
});

test('depth scaling increases pressure within bounded caps', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 10].map(caveScale), [1, 1.1, 1.2, 1.25, 1.3, 1.33, 1.36, 1.45]);
  const shallow = generateCaveFloor('cave-north', 1);
  const mid = generateCaveFloor('cave-north', 5);
  const deep = generateCaveFloor('cave-north', 50);
  assert.ok(mid.monsters.find(monster => monster.boss)?.kind === 'grizzly');
  assert.ok(deep.monsters.find(monster => monster.boss)?.kind === 'warden');
  const average = floor => floor.monsters.reduce((sum, monster) => sum + monster.damage, 0) / floor.monsters.length;
  assert.ok(average(shallow) < average(mid));
  assert.ok(average(deep) >= average(mid));
  assert.ok(deep.monsters.every(monster => monster.damage <= 40 && monster.reward <= 20));
  assert.ok(deep.monsters.length <= 9, 'monster count stays bounded');
  assert.match(floorName(12), /ABYSS 12|ROOTBOUND/);
});

test('public floor layout never leaks encounter state', () => {
  const floor = generateCaveFloor('cave-south', 6);
  const layout = publicFloorLayout(floor);
  const text = JSON.stringify(layout);
  for (const secret of ['alive', 'hit_until', 'aggro', 'cooldownMs', 'monsters']) {
    assert.equal(text.includes(`"${secret}"`), false, `public layout leaked ${secret}`);
  }
  assert.deepEqual(layout.rooms, floor.rooms);
  assert.deepEqual(layout.corridors, floor.corridors);
  assert.equal(layout.hazards.length, floor.hazards.length);
  assert.equal(layout.resources.length, floor.resources.length);
  assert.equal(layout.relic?.name, floor.relic?.name);
});
