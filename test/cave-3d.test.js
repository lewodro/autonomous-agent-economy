import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caveGrid, caveQuality, caveStreamWindow } from '../web/dist/world/cave-3d.js';
import { CAVE_CONTRACT } from '../src/gameplay-contracts.js';

const source = name => readFileSync(new URL(`../web/src/world/${name}`, import.meta.url), 'utf8');

test('the cave grid derives walkable cells from rooms and corridors', () => {
  const rooms = [{ x: 80, y: 80, width: 380, height: 300 }, { x: 600, y: 120, width: 260, height: 260 }];
  const corridor = { x: 360, y: 200, width: 300, height: 72 };
  const grid = caveGrid({ x: 0, y: 0, width: 960, height: 720 }, [...rooms, corridor], 20);
  assert.equal(grid.cell, 20);
  assert.equal(grid.cols, 48);
  assert.equal(grid.rows, 36);
  const at = (x, y) => grid.walk[Math.floor(y / 20) * grid.cols + Math.floor(x / 20)];
  assert.equal(at(200, 200), 1, 'a chamber floor is walkable');
  assert.equal(at(500, 240), 1, 'a corridor cell is walkable');
  assert.equal(at(40, 40), 0, 'outside every room is solid');
  assert.equal(at(900, 650), 0, 'the bounds corner is solid');
  // Without the corridor the middle section is solid: corridors are not secret rooms.
  const roomsOnly = caveGrid({ x: 0, y: 0, width: 960, height: 720 }, rooms, 20);
  assert.equal(roomsOnly.walk[Math.floor(240 / 20) * roomsOnly.cols + Math.floor(500 / 20)], 0);
  let walkable = 0;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      if (grid.walk[row * grid.cols + col] !== 1) continue;
      walkable += 1;
      const x = (col + 0.5) * 20, y = (row + 0.5) * 20;
      assert.ok([...rooms, corridor].some(area => x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height));
    }
  }
  assert.ok(walkable > 200, 'the union is substantial');
});

test('chunk streaming stays bounded and evicts chunks beyond one ring', () => {
  const grid = caveGrid({ x: 0, y: 0, width: 960, height: 720 }, [{ x: 0, y: 0, width: 960, height: 720 }], 20);
  assert.equal(grid.cols, 48);
  assert.equal(grid.rows, 36);
  // 48x36 cells at 12x9 cells per chunk = 4x4 chunks.
  const low = caveStreamWindow(grid, 12, 9, 240, 180, 1);
  assert.equal(low.keep.length <= 9, true, 'low quality keeps at most a 3x3 chunk window');
  assert.ok(low.keep.length >= 1);
  assert.ok(low.keep.every(chunk => chunk.col >= 0 && chunk.col < 4 && chunk.row >= 0 && chunk.row < 4));
  const high = caveStreamWindow(grid, 12, 9, 480, 360, 2);
  assert.equal(high.keep.length, 16, 'radius 2 covers every floor chunk on a 960x720 floor');
  const corner = caveStreamWindow(grid, 12, 9, 10, 10, 1);
  assert.ok(corner.keep.every(chunk => chunk.col <= 1 && chunk.row <= 1), 'streaming follows the viewer');
  assert.equal(corner.evict.includes('3,3'), true, 'far chunks are evicted');
  assert.equal(corner.evict.includes('0,0'), false, 'near chunks are never evicted');
});

test('quality presets are bounded and never exceed the device or size', () => {
  const phone = caveQuality(390, 844, true);
  assert.equal(phone.name, 'low');
  assert.equal(phone.pixelRatio, 1);
  assert.ok(phone.maxLights >= 1 && phone.maxLights <= 6);
  const desktop = caveQuality(1920, 1080, false);
  assert.equal(desktop.name, 'high');
  assert.ok(desktop.pixelRatio <= 1.75 && desktop.maxLights <= 6);
  const small = caveQuality(480, 360, false);
  assert.equal(small.name, 'balanced');
  assert.equal(caveQuality(1920, 1080, true, 'high').name, 'low', 'a coarse pointer cannot be raised to high');
  assert.equal(caveQuality(1920, 1080, false, 'low').name, 'low', 'a caller preference can lower quality');
  for (const quality of [phone, desktop, small]) {
    assert.ok(quality.dust > 0 && quality.sparks > 0 && quality.chunkRadius >= 1);
    assert.ok(quality.fogDensity > 0 && quality.fogDensity < 0.01);
  }
});

test('the shared 3D cave paints authoritative v2 state only and keeps the 2D fallback', () => {
  const cave3d = source('cave-3d.ts');
  const cave = source('cave.ts');
  const html = readFileSync(new URL('../world/cave.html', import.meta.url), 'utf8');
  // Presentation only: the renderer never calls a gameplay endpoint.
  assert.equal(/\/api\/world\/cave/.test(cave3d), false, 'the 3D layer sends no gameplay intents');
  assert.equal(/fetch\(/.test(cave3d), false, 'the 3D layer fetches nothing');
  // Every reaction is driven by a v2 server field that already exists.
  for (const field of ['monster.hp', 'monster.alive', 'chest.opened', 'view.weapon', 'view.resources', 'view.relic', 'view.level_layout', 'layout.corridors', 'layout.hazards']) {
    assert.ok(cave3d.includes(field), `${field} drives the presentation`);
  }
  // Streaming and disposal are real, not decorative.
  assert.match(cave3d, /caveStreamWindow\(/);
  assert.match(cave3d, /disposeChunk/);
  assert.match(cave3d, /chunkRadius/);
  assert.match(cave3d, /mergeGeometries/);
  assert.match(cave3d, /__caveGraphics/);
  assert.match(cave3d, /viewMode/);
  assert.match(cave3d, /first-person/);
  assert.match(cave3d, /rendererOwned/);
  // The original 480-wide canvas stays as the layout and fallback surface.
  assert.match(html, /id="cave-canvas" width="480" height="360"/);
  assert.match(html, /id="cave-webgl"/);
  assert.match(html, /id="cave-floats"/);
  assert.match(html, /id="cave-stamina-fill"/);
  assert.match(html, /id="cave-respawn"/);
  assert.match(cave, /scene3d\?\.screenToWorld/);
  assert.match(cave, /if \(scene3d && view\) \{ scene3d\.render/);
  assert.match(cave, /drawCaveMonster/);
  assert.match(cave, /stage\.dataset\.mode = '2d'/);
  assert.match(cave, /createCaveAudio/);
  assert.match(cave, /KeyF/);
  assert.ok(CAVE_CONTRACT.player.guard_ms > 0);
});

test('the cave soundscape is synthesised in the browser with no new samples', () => {
  const audio = source('cave-audio.ts');
  assert.match(audio, /createOscillator/);
  assert.match(audio, /createBuffer\(/);
  assert.equal(/\.mp3|\.ogg|\.wav|fetch\(/.test(audio), false, 'no audio files or network requests');
  assert.equal(/\/api\//.test(audio), false, 'sound never talks to the server');
  assert.match(audio, /localStorage/, 'the mute choice is remembered');
});
