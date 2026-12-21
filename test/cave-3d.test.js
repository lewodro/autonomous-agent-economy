import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caveGrid, caveQuality } from '../web/dist/world/cave-3d.js';

const source = name => readFileSync(new URL(`../web/src/world/${name}`, import.meta.url), 'utf8');

test('the cave grid derives walkable cells from the shared room union', () => {
  const rooms = [{ x: 80, y: 80, width: 380, height: 300 }, { x: 420, y: 200, width: 240, height: 80 }];
  const grid = caveGrid({ x: 0, y: 0, width: 960, height: 720 }, rooms, 20);
  assert.equal(grid.cell, 20);
  assert.equal(grid.cols, 48);
  assert.equal(grid.rows, 36);
  const at = (x, y) => grid.walk[Math.floor(y / 20) * grid.cols + Math.floor(x / 20)];
  assert.equal(at(200, 200), 1, 'a chamber floor is walkable');
  assert.equal(at(500, 240), 1, 'an overlapping corridor is walkable');
  assert.equal(at(40, 40), 0, 'outside every room is solid');
  assert.equal(at(900, 650), 0, 'the bounds corner is solid');
  // Every walkable cell is inside some room, so walls can never cut the floor.
  let walkable = 0;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      if (grid.walk[row * grid.cols + col] !== 1) continue;
      walkable += 1;
      const x = (col + 0.5) * 20, y = (row + 0.5) * 20;
      assert.ok(rooms.some(room => x >= room.x && x <= room.x + room.width && y >= room.y && y <= room.y + room.height));
    }
  }
  assert.ok(walkable > 200, 'the union is substantial');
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

test('the 3D cave paints authoritative state only and keeps the 2D fallback', () => {
  const cave3d = source('cave-3d.ts');
  const cave = source('cave.ts');
  const html = readFileSync(new URL('../world/cave.html', import.meta.url), 'utf8');
  // Presentation only: the renderer never calls a gameplay endpoint.
  assert.equal(/\/api\/world\/cave/.test(cave3d), false, 'the 3D layer sends no gameplay intents');
  assert.equal(/fetch\(/.test(cave3d), false, 'the 3D layer fetches nothing');
  // Every reaction is driven by a server field that already exists.
  for (const field of ['monster.hp', 'monster.alive', 'chest.opened', 'view.weapon']) assert.ok(cave3d.includes(field), `${field} drives the presentation`);
  // Streaming and disposal are real, not decorative.
  assert.match(cave3d, /private stream\(/);
  assert.match(cave3d, /disposeChunk/);
  assert.match(cave3d, /chunkRadius/);
  assert.match(cave3d, /mergeGeometries/);
  assert.match(cave3d, /__caveGraphics/);
  // The original 480-wide canvas stays as the layout and fallback surface.
  assert.match(html, /id="cave-canvas" width="480" height="360"/);
  assert.match(html, /id="cave-webgl"/);
  assert.match(html, /id="cave-floats"/);
  assert.match(cave, /scene3d\?\.screenToWorld/);
  assert.match(cave, /if \(scene3d\) \{ scene3d\.render/);
  assert.match(cave, /drawCaveMonster/);
  assert.match(cave, /stage\.dataset\.mode = '2d'/);
  assert.match(cave, /createCaveAudio/);
});

test('the cave soundscape is synthesised in the browser with no new samples', () => {
  const audio = source('cave-audio.ts');
  assert.match(audio, /createOscillator/);
  assert.match(audio, /createBuffer\(/);
  assert.equal(/\.mp3|\.ogg|\.wav|fetch\(/.test(audio), false, 'no audio files or network requests');
  assert.equal(/\/api\//.test(audio), false, 'sound never talks to the server');
  assert.match(audio, /localStorage/, 'the mute choice is remembered');
});
