import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { CAVE_ACTIONS, CAVE_CONTRACT } from '../src/gameplay-contracts.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('there is one shared 3D cave renderer for the world and the pixel page', () => {
  const cave3d = read('web/src/world/cave-3d.ts');
  const city = read('web/src/world/aftergrowth/index.ts');
  const page = read('web/src/world/cave.ts');
  const app = read('web/src/world/app.ts');
  // The superseded per-world CaveView renderer was removed.
  assert.equal(existsSync(new URL('../web/src/world/aftergrowth/cave.ts', import.meta.url)), false, 'the duplicate first-person cave renderer is gone');
  // Both clients import the same renderer and audio modules.
  assert.match(cave3d, /export class Cave3D/);
  assert.match(city, /import \{ Cave3D, type CaveQualityName \} from '\.\.\/cave-3d\.js'/);
  assert.match(page, /import \{ Cave3D, type CaveQualityName \} from '\.\/cave-3d\.js'/);
  assert.doesNotMatch(page, /from '\.\/cave-3d\.js'[\s\S]*from '\.\/cave-3d\.js'/);
  // First-person borrows CityView's WebGL renderer instead of creating a second context.
  assert.match(city, /new Cave3D\(this\.canvas,\{/);
  assert.match(city, /renderer:this\.renderer,mode:'first-person'/);
  assert.match(cave3d, /if \(options\.renderer\) \{\s*this\.renderer = options\.renderer;/);
  assert.match(cave3d, /rendererOwned = !options\.renderer/);
  assert.match(cave3d, /if \(this\.rendererOwned\) this\.renderer\.dispose\(\)/);
  // CityView manages the cave lifecycle, audio and presentation-only feedback.
  for (const method of ['enterCave', 'leaveCave', 'updateCave', 'caveAttack', 'cavePotion', 'caveDefend']) {
    assert.match(city, new RegExp(`${method}\\(`), `CityView.${method} exists`);
  }
  assert.match(city, /this\.cave\?\.dispose\(\);this\.cave=null;/);
  assert.match(city, /this\.caveAudio\?\.dispose\(\);this\.caveAudio=null;/);
  assert.match(city, /createCaveAudio/);
  assert.match(city, /this\.cave\.render\(\{time,view,local:player,moving,yaw:this\.yaw,pitch:this\.pitch\}\)/);
  assert.match(city, /this\.held\.group\.visible=false;/);
  // The world's app controller drives the shared session and HUD.
  assert.match(app, /async function enterCave3D/);
  assert.match(app, /city\.enterCave\(run\.level_layout\)/);
  assert.match(app, /city\.caveAttack\(\)/);
  assert.match(app, /city\.cavePotion\(\)/);
  assert.match(app, /city\.caveDefend\(\)/);
  assert.match(app, /async function caveDefend3D/);
  assert.match(app, /cave\.defend\(\)/);
  // Both defend and guard use the shared contract constants.
  assert.ok(CAVE_ACTIONS.includes('defend'));
  assert.equal(CAVE_CONTRACT.player.guard_ms, 1400);
  assert.equal(CAVE_CONTRACT.player.guard_mitigation, 0.5);
});

test('the world page exposes the shared cave overlay and guard controls', () => {
  const html = read('world/index.html');
  for (const id of ['vital-hud', 'cave-hud', 'cave-map', 'cave-potion-btn', 'cave-defend-btn', 'cave-result', 'cave-respawn', 'cave-leave', 'cave-floats']) {
    assert.match(html, new RegExp(`id="${id}"`), `world page missing #${id}`);
  }
  assert.match(html, /<div id="cave-floats" class="cave-floats" aria-hidden="true"><\/div>/);
  const page = read('web/src/world/cave.ts');
  assert.match(page, /\/api\/world\/cave\/defend/);
  assert.match(page, /KeyF/);
  // Both clients stay driven by the shared contracts and the shared session helpers.
  assert.match(page, /from '\.\/gameplay-contracts\.js'/);
  assert.match(page, /from '\.\/cave-session\.js'/);
  assert.match(page, /nearestCaveInteraction\(view, local\)/);
  assert.match(page, /moveInCave\(/);
  assert.match(page, /\/api\/world\/cave\/respawn/);
  assert.match(page, /drawCaveHazard/);
  assert.match(page, /corridors: current\.corridors/);
  // No stale duplicate cave modules remain in the source tree.
  const files = readdirSync(new URL('../web/src/world/aftergrowth/', import.meta.url));
  assert.equal(files.includes('cave.ts'), false);
});

test('CityView still renders the city normally when no cave is active', () => {
  const city = read('web/src/world/aftergrowth/index.ts');
  assert.match(city, /if\(this\.caveMode&&this\.caveState&&this\.cave\)\{/);
  assert.match(city, /renderer\.render\(this\.scene,camera\)/);
  assert.match(city, /get inCave\(\)\{return this\.caveMode;\}/);
  // Cave UI is scoped to the in-cave body class.
  const css = read('world/aftergrowth.css');
  assert.match(css, /\.first-person\.in-cave \.world-hud/);
  assert.match(css, /#cave-defend-btn/);
  assert.match(css, /\.cave-hud__actions/);
});
