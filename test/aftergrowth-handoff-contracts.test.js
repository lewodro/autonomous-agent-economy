import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Aftergrowth handoff release contracts.
 *
 * The renderer is not merged during release preparation. Set
 * AFTERGROWTH_AUDIT_ROOT to a checkout of the handoff branch to run the
 * asset/build checks against it; otherwise they activate automatically once
 * the renderer lands in this repository.
 */
const auditRoot = process.env.AFTERGROWTH_AUDIT_ROOT ? pathToFileURL(resolve(process.env.AFTERGROWTH_AUDIT_ROOT) + '/') : new URL('../', import.meta.url);
const root = auditRoot;
const read = file => readFileSync(new URL(file, root), 'utf8');
const has = file => existsSync(new URL(file, root));
const rendererPresent = has('web/src/world/aftergrowth/index.ts');
const skipRenderer = rendererPresent ? false : 'the Aftergrowth renderer is not present in this checkout';

function routePoints(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} exists`);
  const assignment = source.indexOf('=', start);
  const open = source.indexOf('[', assignment), close = source.indexOf(']', open);
  assert.ok(open !== -1 && close > open, `${marker} has an array`);
  return [...source.slice(open, close).matchAll(/\{x:\s*(-?\d+),\s*y:\s*(-?\d+)\}/g)].map(match => [Number(match[1]), Number(match[2])]);
}

function assetFiles(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap(entry => entry.isDirectory() ? assetFiles(resolve(directory, entry.name)) : [resolve(directory, entry.name)]);
}

test('the server navigation route and browser waypoints stay identical', () => {
  const presence = read('service/world-agent-presence.js');
  const map = read('web/src/world/map.ts');
  assert.deepEqual(routePoints(presence, 'export const WORLD_AGENT_ROUTE'), routePoints(map, 'export const NPC_WAYPOINTS'));
});

test('the 3D handoff serves every asset type through its narrow static allowlist', { skip: skipRenderer }, () => {
  const directory = new URL('assets/aftergrowth/', root);
  assert.ok(existsSync(directory), 'Aftergrowth assets exist');
  const files = assetFiles(directory.pathname);
  assert.ok(files.length > 0);
  const extensions = new Set(files.map(file => extname(file)));
  const server = read('server.js');
  for (const extension of extensions) {
    if (extension === '.txt') continue; // credits text is shipped for attribution, not fetched by the game
    assert.match(server, new RegExp(`'\\.${extension.slice(1)}'\\s*:`), `MIME type for ${extension}`);
  }
  assert.ok(server.includes('assets\\/aftergrowth\\/'), 'the static allowlist names assets/aftergrowth');
  assert.ok(server.includes('web\\/dist\\/world\\/aftergrowth\\/index\\.js'), 'the bundled city entry is served');
  assert.ok(server.includes('world\\/aftergrowth\\.css'), 'the city stylesheet is served');
});

test('the 3D handoff stays client-side and declares its build dependencies', { skip: skipRenderer }, () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['build:web'], /esbuild/);
  assert.match(pkg.scripts.build, /build:web/);
  assert.ok(pkg.dependencies.three, 'three is declared');
  assert.ok(pkg.devDependencies.esbuild, 'esbuild is declared');
  assert.ok(pkg.devDependencies['@types/three'], 'three types are declared');
  assert.match(read('Dockerfile'), /COPY assets \.\/assets/, 'the runtime image ships the assets');
  for (const file of ['server.js', 'service/world-agent-presence.js']) {
    assert.equal(/from ['"]three['"]/.test(read(file)), false, `${file} must not depend on the client renderer`);
  }
});

test('third-party asset attribution and font licences ship with the renderer', { skip: skipRenderer }, () => {
  const directory = new URL('assets/aftergrowth/', root);
  const files = assetFiles(directory.pathname).map(file => file.slice(directory.pathname.length));
  for (const required of ['credits.txt', 'cafe-credits.txt', 'city-credits.txt', 'people-credits.txt', 'anton-license.txt', 'plex-license.txt']) {
    assert.ok(files.includes(required), `${required} is present`);
  }
  assert.match(read('assets/aftergrowth/credits.txt'), /Creative Commons Attribution/);
  assert.match(read('assets/aftergrowth/credits.txt'), /Poly Haven/);
  assert.match(read('assets/aftergrowth/anton-license.txt'), /SIL OPEN FONT LICENSE/);
  assert.match(read('assets/aftergrowth/plex-license.txt'), /SIL OPEN FONT LICENSE/);
});

test('the preferred 3D README keeps its visual identity and the technical sections', { skip: skipRenderer }, () => {
  const readme = read('README.md');
  assert.match(readme, /docs\/aftergrowth\.jpg/, 'the 3D hero artwork is kept');
  assert.match(readme, /docs\/daybreak\.jpg/, 'the café artwork is kept');
  assert.match(readme, /## First-person world/);
  assert.match(readme, /## Run it locally/);
  assert.match(readme, /## Bring Your Own Agent/);
  assert.match(readme, /MCP/);
  assert.match(readme, /external-agents/, 'the external-agent documentation link survives');
  assert.match(readme, /npm ci/);
  assert.match(readme, /npm run build/);
  assert.match(readme, /npm start/);
});

test('the renderer asset footprint stays within a reviewed budget', { skip: skipRenderer }, () => {
  const directory = new URL('assets/aftergrowth/', root);
  const files = assetFiles(directory.pathname);
  const bytes = files.reduce((total, file) => total + statSync(file).size, 0);
  // Measured at 486df2e: 82 files, 55.94 MiB. Fail closed if a future handoff
  // silently doubles the deployed artifact.
  assert.ok(bytes < 112 * 1024 * 1024, `assets/aftergrowth is ${(bytes / 1048576).toFixed(2)} MiB`);
});
