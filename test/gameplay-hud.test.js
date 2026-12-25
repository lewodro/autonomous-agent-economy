import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solscanTransactionUrl } from '../web/dist/world/solscan.js';
import { BLOCKCHAIN_EXHIBITS } from '../web/dist/world/blockchain-house.js';
import { CAVE_CONTRACT } from '../src/gameplay-contracts.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('first-person world markup exposes the stable gameplay v2 HUD contract', () => {
  const html = read('world/index.html');
  for (const id of [
    'vital-hud', 'vital-hp-fill', 'vital-hp-text', 'vital-stamina-fill', 'vital-stamina-text',
    'cave-hud', 'cave-depth', 'cave-progress', 'cave-map', 'cave-carried', 'cave-exit-hint', 'cave-potion-btn',
    'cave-result', 'cave-result-title', 'cave-result-text', 'cave-respawn', 'cave-leave',
    'world-hud', 'item-hud', 'hotbar', 'farm-notices', 'field-overlay', 'world-hint', 'interaction-dialog',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing HUD element #${id}`);
  }
  assert.equal((html.match(/id="vital-hud"/g) || []).length, 1, 'HUD ids are unique');
  assert.equal(/id="cave-hud"[^>]*hidden/.test(html), true, 'the cave strip starts hidden outside caves');
  assert.equal(/id="cave-result"[^>]*hidden/.test(html), true, 'the death card starts hidden');
  assert.match(html, /role="dialog"[^>]*aria-modal="true"/);
});

test('the menu leads with play and world venues and groups infrastructure under system', () => {
  const html = read('world/index.html');
  for (const group of ['play', 'world', 'agents', 'system']) {
    assert.match(html, new RegExp(`data-menu-group="${group}"`), `missing menu group ${group}`);
  }
  const group = name => {
    const start = html.indexOf(`data-menu-group="${name}"`);
    assert.ok(start >= 0);
    const rest = html.slice(start);
    const end = rest.indexOf('</section>');
    return rest.slice(0, end);
  };
  const play = group('play');
  const world = group('world');
  const agents = group('agents');
  const system = group('system');
  for (const action of ['directions', 'diary', 'season', 'events', 'account', 'help']) {
    assert.match(play, new RegExp(`data-world-menu="${action}"`), `play action ${action} missing`);
  }
  assert.equal(/\/status|\/post\/|github\.com/.test(play), false, 'technical links are not in the play group');
  assert.match(world, /href="\/market-research"/);
  assert.match(world, /href="\/blockchain-house"/);
  assert.match(world, /href="\/treasury"/);
  assert.equal(/href="\/arena"|href="\/compound"/.test(world), false, 'Arena and Compound remain physical venues discovered in the world');
  assert.match(world, /reached through their doors in the world/);
  assert.match(agents, /data-world-menu="directory"/);
  assert.match(agents, /href="\/external-agents"/);
  assert.match(agents, /href="\/stats"/);
  assert.match(system, /href="\/status"/);
  assert.match(system, /href="\/post\/"/);
  assert.match(system, /github\.com\/lewodro\/autonomous-agent-economy/);
  assert.match(system, /id="city-audio"/);
  assert.match(system, /id="switch-view"/);
  assert.match(system, /quality=low/);
  // No legacy developer dashboard links remain outside the system section.
  const menuPanel = html.slice(html.indexOf('world-menu__panel'), html.indexOf('</details></nav>'));
  assert.equal((menuPanel.match(/href="\/status"/g) || []).length, 1);
});

test('first-person CSS shows vitals and hides exploration infrastructure while in a cave', () => {
  const css = read('world/aftergrowth.css');
  assert.match(css, /\.first-person \.vital-hud\{/);
  assert.match(css, /\.first-person \.vital--hp \.vital__bar i\{/);
  assert.match(css, /\.first-person \.vital--stamina \.vital__bar i\{/);
  assert.match(css, /\.first-person \.cave-hud\{/);
  assert.match(css, /\.cave-result\{/);
  assert.match(css, /\.first-person\.in-cave \.world-hud/);
  assert.match(css, /\.first-person\.in-cave \.world-minimap/);
  assert.match(css, /\.first-person\.in-cave \.world-chat/);
  assert.match(css, /\.first-person \.world-menu__panel section>span/);
  assert.match(css, /section\[data-menu-group="system"\]/);
  assert.match(css, /--amber:#ffcf80/);
  // Mobile layout keeps the vitals readable.
  assert.match(css, /@media\(max-width:800px\),\(pointer:coarse\)\{[\s\S]*\.first-person \.vital-hud\{/);
});

test('2D cave page and client share the contract and support stamina, resources and respawn', () => {
  const html = read('world/cave.html');
  for (const id of ['cave-stamina-fill', 'cave-stamina-text', 'cave-carried', 'cave-respawn', 'cave-health-fill', 'cave-action', 'cave-potion']) {
    assert.match(html, new RegExp(`id="${id}"`), `2D cave page missing #${id}`);
  }
  const source = read('web/src/world/cave.ts');
  assert.match(source, /from '\.\/gameplay-contracts\.js'/);
  assert.match(source, /from '\.\/cave-session\.js'/);
  assert.match(source, /nearestCaveInteraction/);
  assert.match(source, /moveInCave/);
  assert.match(source, /\/api\/world\/cave\/respawn/);
  assert.match(source, /site_id: site/);
  assert.match(source, /nearestCaveInteraction\(view, local\)/);
  assert.match(source, /drawCaveHazard|drawCaveResource|drawCaveRelic/);
  assert.match(source, /corridors: current\.corridors/);
  assert.equal(/ALL INTERNAL GAME CREDITS LOST|lose your current internal game credits/.test(source), false, 'the 2D client no longer claims defeat zeroes every credit');
  const art = read('web/src/world/cave-art.ts');
  assert.match(art, /corridors\?:/);
  assert.match(art, /export function drawCaveResource/);
  assert.match(art, /export function drawCaveHazard/);
  assert.match(art, /export function drawCaveRelic/);
  assert.match(art, /FLOOR_CACHE_LIMIT/);
  // Corridors are painted and cached by floor id, not only by level.
  assert.match(art, /layout\.corridors/);
  assert.match(art, /layout\.floor_id/);
});

test('the 3D session keeps technical and economic details out of exploration and labels balances', () => {
  const app = read('web/src/world/app.ts');
  assert.match(app, /if\(city\)\{await enterCave3D\(siteId,entrance\);return;\}/, 'first-person cave entry stays in the 3D engine');
  assert.match(app, /function enterCave3D/);
  assert.match(app, /function cavePerformInteraction/);
  assert.match(app, /function updateCave3DFrame/);
  assert.match(app, /function showCaveDead/);
  assert.match(app, /function updateVitals/);
  assert.match(app, /KeyR/);
  // Entering the cave dialog explains the balanced consequence.
  assert.match(app, /carried loot and pay a small rescue toll of up to 10 internal credits/);
  assert.equal(/lose your current internal game credits/.test(app), false);
  // Balance classes come from the shared contract, and payouts show explorer links.
  assert.match(app, /BALANCE_CLASSES\.game_credits\.label/);
  assert.match(app, /BALANCE_CLASSES\.onchain\.label/);
  assert.match(app, /BALANCE_CLASSES\.paper\.label/);
  assert.match(app, /VIEW TRANSACTION ON SOLSCAN/);
  assert.match(app, /solscanTransactionUrl/);
  assert.match(app, /Cave expeditions: deepest depth/);
  assert.match(app, /Open Agent Markets \(paper\)/);
  // The cave death toll in UI copy matches the contract cap.
  assert.equal(CAVE_CONTRACT.run.death_toll_cap, 10);
});

test('balance distinctions are repeated in the Blockchain House and explorer helpers', () => {
  const directory = BLOCKCHAIN_EXHIBITS.find(exhibit => exhibit.id === 'treasury-directory');
  assert.ok(directory);
  const copy = directory.body.join(' ');
  assert.match(copy, /internal game credits/);
  assert.match(copy, /payout-eligible credits/);
  assert.match(copy, /public on-chain wallet assets/);
  assert.match(copy, /paper Agent Markets portfolios/);
  assert.match(copy, /cave loot is carried until extraction/i);
  const signature = '5'.repeat(88);
  assert.equal(solscanTransactionUrl(signature, 'mainnet-beta'), `https://solscan.io/tx/${signature}`);
  assert.equal(solscanTransactionUrl(signature, 'devnet'), `https://solscan.io/tx/${signature}?cluster=devnet`);
  assert.equal(solscanTransactionUrl('not-a-signature', 'mainnet-beta'), null);
  assert.equal(solscanTransactionUrl(signature, 'unknown'), null);
});

test('first-person HUD uses the cyberpunk survival layout and removes play-view clutter', () => {
  const css = read('world/aftergrowth.css');
  assert.match(css, /HUD v3 — Cyberpunk/);
  assert.match(css, /\.first-person \.field-keys\{display:none!important\}/);
  assert.match(css, /\.first-person #item-hud-resources\{display:none!important\}/);
  assert.match(css, /\.first-person \.vital-hud\{top:auto;left:18px;bottom:18px;/);
  assert.match(css, /\.first-person \.world-minimap\{left:auto;right:18px;top:62px;/);
  assert.match(css, /\.first-person \.item-hud\{left:50%;right:auto;bottom:18px;/);
  assert.match(css, /\.first-person \.world-chat\{left:auto!important;right:18px!important;/);
  assert.match(css, /\.first-person \.world-hint\{[^}]*bottom:92px/);
  assert.match(css, /\.first-person \.world-chat\{[^}]*top:136px!important/);
});
