import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function start(directory, extraEnv = {}) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0',
      PUBLIC_ORIGIN: 'https://seat.example', MATCHES_DIR: directory,
      HOST_SESSION_SECRET: 'local-integration-secret-value-long-enough', ECONOMY_LAB: '0',
      MACHINE_PAYMENTS_DEMO: '0', ENTRY_FEE_ENABLED: 'false', ECONOMY_MODE: 'SIMULATED', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Production service startup timed out: ${output}`)), 10_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Production service stopped (${code}): ${output}`)); });
    child.stderr.on('data', chunk => output += chunk);
    child.stdout.on('data', chunk => {
      output += chunk;
      const line = output.split('\n').find(part => part.includes('"event":"server_started"'));
      if (line) { clearTimeout(timer); resolve(`http://127.0.0.1:${JSON.parse(line).port}`); }
    });
  });
  return { child, base };
}

async function stop(child) {
  if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
}

test('private experiments survive restart and stay isolated while the world stays shared', {
  skip: !existsSync(new URL('../rust/target/debug/table-core', import.meta.url)) && 'Build the Rust worker to run service integration tests',
  timeout: 30_000,
}, async () => {
  const directory = await mkdtemp(`${os.tmpdir()}/last-seat-public-`);
  let running;
  const request = async (base, path, payload, cookie) => {
    const response = await fetch(base + path, { method: payload === undefined ? 'GET' : 'POST',
      headers: { Host: 'seat.example', Origin: 'https://seat.example', ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
  };
  try {
    running = await start(directory);
    const health = await request(running.base, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.storage, 'ok');
    assert.equal(health.body.presence.status, 'ok');
    const alice = await request(running.base, '/api/worlds/main/presence/join', { position: { x: 100, y: 100 }, avatar: 'visitor_ember', activity: 'Watching rps-1' });
    const bob = await request(running.base, '/api/worlds/main/presence/join', { position: { x: 120, y: 100 } });
    assert.equal(alice.status, 201); assert.equal(bob.body.players.length, 2);
    assert.notEqual(alice.body.presence_id,bob.body.presence_id);assert.notEqual(alice.cookie,bob.cookie);
    assert.equal((await request(running.base, '/api/health')).body.presence.active_players, 2);
    const reconnect = await request(running.base, '/api/worlds/main/presence/join', { position: { x: 900, y: 100 } },alice.cookie.split(';')[0]);
    assert.equal(reconnect.body.presence_id,alice.body.presence_id);
    assert.deepEqual(reconnect.body.player.position, { x: 100, y: 100 }, 'a valid reconnect must preserve the server position');
    const roomBefore = await request(running.base, '/api/arena/rooms/rps-1');
    assert.equal((await request(running.base, '/api/arena/rooms')).body.rooms.find(room=>room.id==='rps-1').spectators,0,'activity labels cannot inflate room spectators');
    const viewer=await request(running.base, '/api/arena/rooms/rps-1/spectators/join',{spectator_id:'spectator_a'});
    assert.equal(viewer.status,201);assert.equal(viewer.body.spectators,1);
    const resumed=await request(running.base,'/api/arena/rooms/rps-1/spectators/join',{spectator_id:viewer.body.spectator_id,spectator_token:viewer.body.spectator_token});
    assert.equal(resumed.body.spectators,1,'reconnect reuses the room-scoped viewer');
    assert.equal((await request(running.base, '/api/arena/rooms')).body.rooms.find(room=>room.id==='rps-1').spectators,1);
    assert.equal((await request(running.base,'/api/arena/rooms/rps-1/spectators/leave',{spectator_id:viewer.body.spectator_id,spectator_token:viewer.body.spectator_token})).body.spectators,0);
    assert.equal((await request(running.base, '/api/arena/rooms/rps-1')).body.room.runId,roomBefore.body.room.runId,'spectator operations do not create another simulation');
    const table = await request(running.base, '/api/world/table'); assert.equal(table.body.status, 'empty');
    const aliceSeat = await request(running.base, '/api/world/table/join', { mode: 'human' });
    const bobSeat = await request(running.base, '/api/world/table/join', { mode: 'human' });
    assert.equal(aliceSeat.body.yourSeat, 'human-x'); assert.equal(bobSeat.body.yourSeat, 'human-o');
    assert.equal((await request(running.base, '/api/world/table/start', {}, aliceSeat.cookie)).body.status, 'playing');
    for (const route of ['/', '/home', '/landing', '/world', '/rps', '/post', '/post/', '/devlog', '/devlog/', '/post/styles.css', '/entry.css', '/entry.js', '/motion.css', '/motion.js']) {
      const page = await fetch(running.base + route, { headers: { Host: 'seat.example', Origin: 'https://seat.example' } });
      assert.equal(page.status, 200, `${route} is served in production`);
      const content = await page.text();
      if (route === '/' || route === '/home' || route === '/landing') {
        assert.match(content, /id="entry-loader"[^>]*data-mode="transition"/, 'the landing uses the shared entry animation');
        assert.match(content, /id="enter-card"/, 'the landing offers the first-open entry card');
        assert.match(content, /Continue as guest/, 'the landing offers guest play without sign-up');
        assert.match(content, /Continue with Google/, 'the landing offers the saved-account Google option');
        assert.match(content, /href="\/post\/">/, 'the landing links the devlog');
        assert.match(content, /property="og:title" content="Last Seat · Aftergrowth"/, 'the landing has the 3D-era social card');
        assert.doesNotMatch(content, /I made agents fight until they were out/, 'the old pixel arena copy is replaced');
      }
      if (route === '/world') {
        assert.match(content, /THE PLAZA/, 'the world route serves the playable world page');
        assert.match(content, /id="character-dialog"/, 'the world page keeps the in-game character/account dialog');
        assert.match(content, /Step into the live world/, 'the in-game intro stays available for direct links');
        assert.match(content, /Continue with Google/, 'the in-game intro offers a saved-instance Google sign-in');
        assert.doesNotMatch(content, /href="\/compound"/, 'Compound is discovered in the world, not through a global header button');
        assert.match(content, /COMPOUND ↙/, 'the world directions point to the Compound');
      }
      if (route === '/rps') assert.match(content, /id="entry-loader"[^>]*data-mode="transition"/);
      if (route === '/post' || route === '/post/' || route === '/devlog' || route === '/devlog/') {
        assert.match(content, /BUILT IN PUBLIC/);
        assert.match(content, /id="devlog"/);
        assert.doesNotMatch(content, /THREE DAYS/);
        assert.doesNotMatch(content, /No 3D renderer is in the repository yet/, 'the devlog reflects the shipped 3D world');
        assert.match(content, /AFTERGROWTH/, 'the devlog hero shows the current world');
      }
      if (route === '/entry.js') assert.match(content, /window\.entryGate/);
    }
    const capabilities = await request(running.base, '/api/capabilities');
    assert.deepEqual(capabilities.body.funded_modes, []);
    assert.deepEqual(capabilities.body.game_modes, ['last-seat', 'survival', 'rps', 'tictactoe', 'compound']);
    const config = (await request(running.base, '/api/config?agents=2')).body;
    assert.equal((await request(running.base, '/api/matches', {config})).status,404);
    const created = await request(running.base, '/api/experiments', { config });
    assert.equal(created.status, 201);
    assert.match(created.cookie, /HttpOnly; SameSite=Strict/);
    assert.match(created.cookie, /Secure/);
    const session = created.body.session;
    const ongoing = await request(running.base, '/api/games/ongoing');
    assert.equal(ongoing.body.games.some(game=>game.session===session),false);
    assert.equal((await request(running.base, `/api/matches/${session}`)).status,404);
    const route = `/api/experiments/${session}/step`;
    assert.equal((await request(running.base, route, {})).status, 404);
    const cookie = created.cookie.split(';')[0];
    const bobVisitor=await request(running.base,'/api/experiments');
    assert.equal(bobVisitor.body.experiments.length,0);
    const bobCreated=await request(running.base,'/api/experiments',{config},bobVisitor.cookie.split(';')[0]);
    assert.equal(bobCreated.status,201);
    assert.notEqual(bobCreated.body.session,session);
    assert.equal((await request(running.base,`/api/experiments/${session}`,undefined,bobVisitor.cookie.split(';')[0])).status,404);
    assert.equal((await request(running.base,`/api/experiments/${session}/export`,undefined,bobVisitor.cookie.split(';')[0])).status,404);
    assert.equal((await request(running.base,`/api/experiments/${session}/step`,{},bobVisitor.cookie.split(';')[0])).status,404);
    assert.equal((await request(running.base,`/api/experiments/${bobCreated.body.session}/step`,{},created.cookie.split(';')[0])).status,404);
    const deniedDelete=await fetch(running.base+`/api/experiments/${session}`,{method:'DELETE',headers:{Host:'seat.example',Origin:'https://seat.example',Cookie:bobVisitor.cookie.split(';')[0]}});
    assert.equal(deniedDelete.status,404);
    assert.equal((await request(running.base,`/api/experiments/${session}/export`,undefined,cookie)).status,200);
    const exported=(await request(running.base,`/api/experiments/${session}/export`,undefined,cookie)).body;
    assert.equal(exported.experiment_id,session);
    assert.equal(Array.isArray(exported.structured_events),true);
    assert.equal(Array.isArray(exported.research_summaries),true);
    assert.equal(JSON.stringify(exported).includes('prompt'),false);
    assert.equal((await request(running.base,`/api/experiments/${session}/matches/${exported.matches[0].match_id}.json`,undefined,cookie)).status,200);
    assert.equal((await request(running.base,`/api/experiments/${session}`,undefined,cookie)).status,200);
    assert.equal((await request(running.base, route, {}, cookie)).status, 200);
    await stop(running.child);
    running = await start(directory);
    assert.equal((await request(running.base, '/api/experiments',undefined,cookie)).body.experiments[0].experiment_id, session);
    assert.equal((await request(running.base, '/api/experiments',undefined,bobVisitor.cookie.split(';')[0])).body.experiments.length,1);
    assert.equal((await request(running.base, route, {}, cookie)).status, 200);
    assert.equal((await request(running.base, '/api/funded-matches')).status, 404);
    assert.equal((await request(running.base, '/premium-tool')).status, 404);
    const deleted=await fetch(running.base+`/api/experiments/${bobCreated.body.session}`,{method:'DELETE',headers:{Host:'seat.example',Origin:'https://seat.example',Cookie:bobVisitor.cookie.split(';')[0]}});
    assert.equal(deleted.status,200);
    assert.equal((await request(running.base,`/api/experiments/${bobCreated.body.session}`,undefined,bobVisitor.cookie.split(';')[0])).status,404);
  } finally {
    if (running) await stop(running.child);
    await rm(directory, { recursive: true, force: true });
  }
});

test('public Devnet mode is explicit and cannot be downgraded to a mock funded match', {
  skip: !existsSync(new URL('../rust/target/debug/table-core', import.meta.url)) && 'Build the Rust worker to run service integration tests',
  timeout: 30_000,
}, async () => {
  const directory = await mkdtemp(`${os.tmpdir()}/last-seat-devnet-public-`);
  let running;
  try {
    running = await start(directory, { ENTRY_FEE_ENABLED: 'true', ECONOMY_MODE: 'DEVNET',
      PUBLIC_DEVNET_ACK: 'I_UNDERSTAND_TEST_SOL_ONLY', SOLANA_DEVNET_RPC_URL: 'https://devnet.example/rpc' });
    const headers = { Host: 'seat.example', Origin: 'https://seat.example' };
    const capabilities = await fetch(`${running.base}/api/capabilities`, { headers }).then(response => response.json());
    assert.deepEqual(capabilities.funded_modes, ['devnet']);
    const health = await fetch(`${running.base}/api/health`, { headers }).then(response => response.json());
    assert.equal(health.payments, 'devnet_test_sol');
    const response = await fetch(`${running.base}/api/funded-matches`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'mock', config: {} }) });
    assert.equal(response.status, 400);
  } finally {
    if (running) await stop(running.child);
    await rm(directory, { recursive: true, force: true });
  }
});
