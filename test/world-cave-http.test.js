import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Walkable grid path over the public floor projection using the server's own inset rule. */
function walkable(layout, point, radius = 12) {
  const inside = rect => point.x >= rect.x + radius && point.x <= rect.x + rect.width - radius
    && point.y >= rect.y + radius && point.y <= rect.y + rect.height - radius;
  return layout.rooms.some(inside) || layout.corridors.some(inside);
}

function pathTo(layout, from, accepted) {
  const step = 12;
  const key = (x, y) => `${x},${y}`;
  const cells = new Map();
  const nearestCell = point => {
    let best = null, bestDistance = Infinity;
    for (let x = step; x <= layout.bounds.width - step; x += step) {
      for (let y = step; y <= layout.bounds.height - step; y += step) {
        if (!walkable(layout, { x, y })) continue;
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance < bestDistance) { bestDistance = distance; best = { x, y }; }
      }
    }
    return best;
  };
  const start = nearestCell(from);
  assert.ok(start && bestDistance(start, from) < 40, 'visitor starts near walkable grid');
  if (accepted(start)) return [];
  const queue = [start];
  cells.set(key(start.x, start.y), null);
  let goal = null;
  for (let head = 0; head < queue.length && !goal; head += 1) {
    const current = queue[head];
    for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const next = { x: current.x + dx, y: current.y + dy };
      const id = key(next.x, next.y);
      if (cells.has(id) || !walkable(layout, next)) continue;
      cells.set(id, current);
      if (accepted(next)) { goal = next; break; }
      queue.push(next);
    }
  }
  assert.ok(goal, 'target is reachable on walkable ground');
  const route = [];
  for (let cursor = goal; cursor; cursor = cells.get(key(cursor.x, cursor.y))) route.push(cursor);
  route.reverse();
  return route;
}

function bestDistance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

test('cave HTTP journey: explore, gather, fight, die, respawn, return, bank and reconnect without a wallet', { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-cave-http-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', MATCHES_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${errors}`)), 10_000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server stopped (${code}): ${errors}`)); });
      child.stdout.on('data', chunk => {
        const match = chunk.toString().match(/http:\/\/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
      });
    });
    let cookie = '';
    const request = async (route, payload) => {
      const headers = { ...(cookie ? { Cookie: cookie } : {}) };
      const response = await fetch(base + route, payload === undefined ? { headers } : {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return { status: response.status, data };
    };
    let runId = '';
    let sequence = 0;
    const action = async (name, body = {}, expect = 200) => {
      const result = await request(`/api/world/cave/${name}`, { run_id: runId, ...body });
      assert.equal(result.status, expect, `${name} expected ${expect}: ${JSON.stringify(result.data).slice(0, 300)}`);
      if (!runId && result.data?.run?.run_id) runId = result.data.run.run_id;
      return result.data;
    };
    const walkTo = async (view, accepted) => {
      const layout = view.level_layout;
      const route = pathTo(layout, view.player, accepted);
      let current = view;
      for (const cell of route) {
        const facing = Math.abs(cell.x - current.player.x) > Math.abs(cell.y - current.player.y)
          ? (cell.x > current.player.x ? 'right' : 'left') : (cell.y > current.player.y ? 'down' : 'up');
        current = await action('move', { x: cell.x, y: cell.y, facing });
        runId = current.run_id;
      }
      return current;
    };

    // Config is public and advertises the shared contract.
    const config = await request('/api/world/cave/config');
    assert.equal(config.status, 200);
    assert.equal(config.data.contract_version, 2);
    assert.equal(config.data.sites.length, 5);
    assert.ok(config.data.actions.includes('gather'));
    assert.ok(config.data.actions.includes('respawn'));
    assert.deepEqual(config.data.levels.map(level => level.level), [1, 2, 3], 'legacy 2D preview levels remain for the pixel client');
    assert.equal((await request('/api/world/cave/config', {})).status, 405);

    assert.deepEqual((await request('/api/world/cave')).data, { run: null });
    const started = await request('/api/world/cave/start', { site_id: 'cave-east', exterior: { x: 2960, y: 300 } });
    assert.equal(started.status, 200);
    runId = started.data.run.run_id;
    assert.match(runId, /^cave-[a-f0-9-]{36}$/);
    assert.equal(started.data.run.site_id, 'cave-east');
    assert.equal(started.data.run.depth, 1);
    assert.equal(started.data.run.player.hp, 100);
    assert.equal(started.data.run.player.stamina, 100);
    assert.equal(started.data.run.contract_version, 2);
    assert.equal(started.data.run.monsters.length, 4);
    assert.equal(started.data.run.carried.credits, 0);
    assert.equal(started.data.account.wallet.status, 'unlinked', 'the whole journey works without a wallet');
    assert.equal('credential' in started.data.run, false);
    assert.equal(JSON.stringify(started.data.run).includes('"alive"'), true, 'run views include monster alive state but never credentials');

    // Validation remains server-side.
    const wall = await action('move', { x: 940, y: 700 }, 409);
    assert.equal(wall.code, 'CAVE_MOVE_TOO_FAR');
    const malformed = await action('attack', { request_id: 'bad' }, 400);
    assert.equal(malformed.code, 'INVALID_REQUEST_ID');
    const noTarget = await action('attack', { request_id: 'strike-http-0001' }, 409);
    assert.equal(noTarget.code, 'CAVE_NO_TARGET');
    const sealed = await action('descend', {}, 409);
    assert.equal(sealed.code, 'CAVE_FLOOR_SEALED');
    const missingChest = await action('chest', { chest_id: 'chest-2-1' }, 404);
    assert.equal(missingChest.code, 'CAVE_CHEST_NOT_FOUND');
    const wrongRun = await request('/api/world/cave/exit', { run_id: 'cave-22222222-2222-4222-8222-222222222222' });
    assert.equal(wrongRun.status, 404);
    assert.equal(wrongRun.data.code, 'CAVE_RUN_NOT_FOUND');
    assert.equal((await request('/api/world/cave/nope', { run_id: runId })).status, 404);

    // 1) Explore and gather a resource.
    let view = (await request('/api/world/cave')).data.run;
    const firstResource = view.resources.find(resource => !resource.gathered);
    assert.ok(firstResource);
    view = await walkTo(view, cell => bestDistance(cell, firstResource) <= 60);
    const gathered = await action('gather', { resource_id: firstResource.id, request_id: `gather-http-${++sequence}` });
    assert.equal(gathered.gathered, true);
    assert.ok(gathered.carried.credits >= firstResource.credits);
    assert.ok(gathered.carried.items[firstResource.item] >= 1);
    runId = gathered.run_id;

    // 2) Fight a monster, take damage, and bank nothing until extraction.
    const target = view.monsters.find(monster => monster.alive);
    assert.ok(target);
    view = await walkTo(view, cell => bestDistance(cell, target) <= 54);
    let fought = null;
    for (let hit = 1; hit <= 8; hit += 1) {
      const result = await action('attack', { request_id: `fight-http-${String(hit).padStart(3, '0')}` });
      fought = result;
      if (result.defeated) break;
      const stillAlive = result.monsters.find(monster => monster.id === target.id)?.alive;
      if (!stillAlive) break;
    }
    assert.ok(fought.defeated, 'the starter blade defeats a depth-1 monster');
    assert.ok(fought.carried.credits > gathered.carried.credits, 'monster loot is carried, not yet banked');
    assert.equal(fought.stats.kills >= 1, true);
    const farmBeforeExit = (await request('/api/world/farm')).data;
    assert.equal(farmBeforeExit.account.credits, 0, 'nothing is banked before extraction');

    // 3) Die to another monster and respawn. Taking lethal damage takes a few
    // real-time attack cooldowns, so this is the slowest step of the journey.
    const killer = view.monsters.find(monster => monster.alive && monster.id !== target.id);
    assert.ok(killer);
    view = await walkTo(fought, cell => bestDistance(cell, killer) <= 30);
    let dead = null;
    for (let poll = 0; poll < 30 && !dead; poll += 1) {
      await sleep(1300);
      const snapshot = await request('/api/world/cave');
      if (snapshot.data.run.status === 'dead') dead = snapshot.data.run;
    }
    assert.ok(dead, 'standing beside a monster eventually defeats the visitor');
    assert.equal(dead.settlement.kind, 'death');
    assert.equal(dead.carried.credits, 0, 'carried loot is lost on death');
    assert.ok(dead.respawn.available);
    const farmAfterDeath = (await request('/api/world/farm')).data;
    assert.equal(farmAfterDeath.account.cave.deaths, 1);
    assert.equal(farmAfterDeath.account.cave.runs_extracted, 0);
    const respawned = await action('respawn', {});
    assert.equal(respawned.status, 'playing');
    assert.equal(respawned.depth, 1);
    assert.equal(respawned.player.hp, 100);
    assert.equal(respawned.carried.credits, 0);
    assert.ok(respawned.monsters.every(monster => monster.alive));
    runId = respawned.run_id;

    // 4) Collect a resource after respawn, return to the entrance, extract and bank.
    const resource = respawned.resources.find(value => !value.gathered);
    assert.ok(resource);
    view = await walkTo(respawned, cell => bestDistance(cell, resource) <= 60);
    const secondGather = await action('gather', { resource_id: resource.id, request_id: `gather-http-${++sequence}` });
    const carried = secondGather.carried;
    assert.ok(carried.credits > 0);
    const floorLayout = secondGather.level_layout;
    view = await walkTo(secondGather, cell => bestDistance(cell, floorLayout.exit) <= 80);
    const left = await action('exit', {});
    assert.equal(left.view.status, 'exited');
    assert.deepEqual(left.exterior, { x: 2960, y: 300 });
    assert.equal(left.settlement.kind, 'extraction');
    assert.equal(left.settlement.credits, carried.credits);
    assert.equal(left.settlement.xp, carried.xp);
    assert.equal(left.account.credits >= carried.credits, true);

    // 5) The banked haul and cave progress survive a reconnect (same cookie).
    const farm = (await request('/api/world/farm')).data;
    assert.equal(farm.account.wallet.status, 'unlinked');
    assert.equal(farm.account.credits, left.settlement.credits);
    assert.ok(farm.account.xp >= left.settlement.xp);
    assert.equal(farm.account.cave.runs_extracted, 1);
    assert.equal(farm.account.cave.deaths, 1);
    assert.equal(farm.account.cave.deepest_depth, 1);
    assert.equal(farm.account.cave.entrances['cave-east'], 1);
    assert.equal(farm.account.stats.cave_runs, 1);
    assert.equal(farm.account.stats.cave_deaths, 1);
    assert.equal(farm.account.payout_eligible_credits, 0, 'cave credits are never payout-eligible');
    assert.ok(farm.account.ledger.some(event => event.type === 'cave_extracted'));
    assert.ok(farm.account.ledger.some(event => event.type === 'cave_defeat'));
    const reconnect = (await request('/api/world/cave')).data.run;
    assert.equal(reconnect.run_id, runId);
    assert.equal(reconnect.status, 'exited');
    assert.equal(reconnect.banked.credits, carried.credits);
    // Resuming the exited run keeps the saved cave progress and returns to the same site.
    const resumed = await request('/api/world/cave/start', { exterior: { x: 2960, y: 300 } });
    assert.equal(resumed.data.resumed, true);
    assert.equal(resumed.data.run.site_id, 'cave-east');
    await action('exit', {});
  } finally {
    if (child.exitCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM');
      await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3_000))]);
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
});
