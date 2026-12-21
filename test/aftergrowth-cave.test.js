import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateCaveFloor, publicFloorLayout } from '../service/cave-generator.js';
import { buildCaveGrid, CaveView } from '../web/dist/world/aftergrowth/cave.js';
import { CAVE_CONTRACT } from '../src/gameplay-contracts.js';

function fakeView(floor, overrides = {}) {
  const layout = publicFloorLayout(floor);
  return {
    contract_version: 2, run_id: 'cave-11111111-1111-4111-8111-111111111111',
    site_id: floor.site_id, site_name: 'Northern cave', seed: floor.seed,
    depth: floor.depth, level: floor.depth, level_name: floor.name, level_layout: layout,
    status: 'playing',
    player: { x: layout.entry.x, y: layout.entry.y, facing: 'down', hp: 100, max_hp: 100, stamina: 100, max_stamina: 100, hit: false },
    monsters: floor.monsters.map(monster => ({
      id: monster.id, kind: monster.kind, boss: monster.boss, x: monster.x, y: monster.y,
      hp: Math.round(monster.hp / 2), max_hp: monster.hp, alive: true, state: 'idle', hit: false, hit_until: 0,
    })),
    resources: layout.resources.map(resource => ({ ...resource, gathered: false })),
    hazards: layout.hazards,
    relic: layout.relic ? { ...layout.relic, collected: false } : null,
    chests: layout.chests.map(chest => ({ ...chest, opened: false })),
    kills: 0, required: floor.required, cleared: false, can_descend: false, max_depth: CAVE_CONTRACT.max_depth,
    weapon: { id: 'wooden_sword', name: 'Wooden Sword', damage: 12, range: 62 }, armor: null,
    potion: { available: 0, heal: 45 },
    carried: { credits: 0, xp: 0, items: { ore: 0, crystal: 0, herb: 0, relic: 0 }, relics: [] },
    stats: { kills: 0, gathered: 0, depth_reached: floor.depth, relics: 0, deaths: 0 },
    reset_at: new Date(0).toISOString(),
    ...overrides,
  };
}

function insideRect(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

test('3D cave grid projection is bounded, deterministic and only walls off rock', () => {
  const floor = generateCaveFloor('cave-north', 4);
  const layout = publicFloorLayout(floor);
  const grid = buildCaveGrid(layout);
  assert.equal(grid.columns, 60);
  assert.equal(grid.rows, 45);
  assert.equal(grid.cellSize, 16);
  assert.ok(grid.cells.length < 60 * 45, 'rock is not rendered as walkable floor');
  assert.ok(grid.cells.length > 100);
  assert.ok(grid.walls.length > 0);
  assert.ok(grid.walls.length <= grid.cells.length * 4, 'wall count stays proportional to floor cells');
  assert.deepEqual(grid, buildCaveGrid(layout), 'the same floor produces the same mesh grid');
  const areas = [...layout.rooms, ...layout.corridors];
  for (const cell of grid.cells) {
    assert.ok(cell.x > 0 && cell.x < 60 && cell.z > 0 && cell.z < 45);
    assert.equal(areas.some(rect => insideRect({ x: cell.x * 16, y: cell.z * 16 }, rect)), true, 'floor cells sit inside rooms or corridors');
    assert.ok(cell.tone >= 0 && cell.tone <= 1);
  }
  // Every wall sits on a boundary between a walkable cell and rock, never
  // between two walkable cells.
  const walkable = new Set(grid.cells.map(cell => `${cell.x},${cell.z}`));
  for (const wall of grid.walls) {
    const sourceX = wall.x - wall.nx * 0.5, sourceZ = wall.z - wall.nz * 0.5;
    const neighbourX = wall.x + wall.nx * 0.5, neighbourZ = wall.z + wall.nz * 0.5;
    assert.equal(walkable.has(`${sourceX},${sourceZ}`), true, 'wall backs onto a walkable cell');
    assert.equal(walkable.has(`${neighbourX},${neighbourZ}`), false, 'wall never seals a walkable-to-walkable connection');
    assert.ok(Math.abs(wall.nx) + Math.abs(wall.nz) === 1);
  }
  const deeper = buildCaveGrid(publicFloorLayout(generateCaveFloor('cave-north', 6)));
  assert.notDeepEqual(deeper.cells, grid.cells, 'each depth builds its own geometry');
  const otherSite = buildCaveGrid(publicFloorLayout(generateCaveFloor('cave-east', 4)));
  assert.notDeepEqual(otherSite.cells, grid.cells, 'each entrance builds its own geometry');
});

test('the 3D cave scene builds monsters, pickups and markers and disposes cleanly', () => {
  const floor = generateCaveFloor('cave-south', 6);
  const view = fakeView(floor);
  const cave = new CaveView('low');
  cave.setFloor(view.level_layout);
  const first = cave.diagnostics();
  assert.equal(first.floorId, floor.floor_id);
  assert.equal(first.cells, buildCaveGrid(view.level_layout).cells.length);
  assert.equal(first.torches, floor.torches.length);
  assert.equal(first.monsters, 0, 'monsters appear only from the live run view');
  cave.update({ view, player: { x: floor.entry.x, y: floor.entry.y }, time: 1000, dt: 0.016 });
  assert.equal(cave.diagnostics().monsters, floor.monsters.length);
  assert.equal(floor.chests.length, 1, 'depth 6 carries a loot chest');
  assert.ok(floor.hazards.length >= 1);
  // Hit flash, pickup removal and chest opening all run without allocating new rosters.
  view.monsters[0].hit = true;
  view.resources[0].gathered = true;
  view.chests[0].opened = true;
  cave.update({ view, player: { x: view.resources[0].x, y: view.resources[0].y }, time: 1100, dt: 0.016 });
  assert.equal(cave.diagnostics().monsters, floor.monsters.length);
  // Removing a monster from the authoritative view removes its scene rig.
  view.monsters = view.monsters.slice(1);
  view.monsters[0].alive = false;
  cave.update({ view, player: { x: floor.entry.x, y: floor.entry.y }, time: 1200, dt: 0.016 });
  assert.equal(cave.diagnostics().monsters, floor.monsters.length - 1);
  // A cleared floor pulses the descent marker without rebuilding geometry.
  view.cleared = true;
  cave.update({ view, player: { x: floor.entry.x, y: floor.entry.y }, time: 1300, dt: 0.016 });
  assert.equal(cave.diagnostics().floorId, floor.floor_id);
  // Changing floors rebuilds the bounded static scene.
  const nextFloor = generateCaveFloor('cave-south', 7);
  const nextView = fakeView(nextFloor);
  cave.setFloor(nextView.level_layout);
  cave.update({ view: nextView, player: { x: nextFloor.entry.x, y: nextFloor.entry.y }, time: 1400, dt: 0.016 });
  const changed = cave.diagnostics();
  assert.equal(changed.floorId, nextFloor.floor_id);
  assert.equal(changed.monsters, nextFloor.monsters.length);
  assert.ok(changed.cells <= 60 * 45);
  cave.dispose();
  assert.equal(cave.scene.children.length, 0, 'dispose removes lights, static and dynamic roots');
});

test('the cave renderer stays procedural, bounded and integrated with CityView', () => {
  const source = readFileSync(new URL('../web/src/world/aftergrowth/cave.ts', import.meta.url), 'utf8');
  assert.match(source, /new T\.InstancedMesh/);
  assert.match(source, /InstancedMesh\(this\.geom\(new T\.BoxGeometry/);
  assert.equal(/GLTFLoader|\.glb|\.gltf|https?:\/\//.test(source), false, 'no remote assets or models');
  assert.match(source, /dispose\(\)/);
  assert.match(source, /playerLight/);
  assert.match(source, /torchLights/);
  const city = readFileSync(new URL('../web/src/world/aftergrowth/index.ts', import.meta.url), 'utf8');
  assert.match(city, /import \{ CaveView \} from '\.\/cave\.js'/);
  assert.match(city, /enterCave\(layout:CaveFloorLayout\)/);
  assert.match(city, /leaveCave\(\)/);
  assert.match(city, /updateCave\(view:CaveRunView/);
  assert.match(city, /renderer\.render\(this\.cave\.scene,camera\)/);
  assert.match(city, /this\.cave\.dispose\(\)/);
  assert.match(city, /inCave/);
  const app = readFileSync(new URL('../web/src/world/app.ts', import.meta.url), 'utf8');
  assert.match(app, /import \{ CaveSession, moveInCave, nearestCaveInteraction/);
  assert.match(app, /async function enterCave3D/);
  assert.match(app, /function leaveCave3D/);
  assert.match(app, /function updateCave3DFrame/);
  assert.match(app, /city\.enterCave\(run\.level_layout\)/);
  assert.match(app, /if\(cave&&city\)\{updateCave3DFrame/);
  // The produced bundle carries the cave scene in the same local Three bundle.
  const bundle = readFileSync(new URL('../web/dist/world/aftergrowth/index.js', import.meta.url), 'utf8');
  assert.match(bundle, /cave-floor/);
  assert.match(bundle, /cave-monster:/);
  assert.equal(/from\s*["'](?:three|.*node_modules\/)/.test(bundle), false, 'Three stays bundled locally');
});
