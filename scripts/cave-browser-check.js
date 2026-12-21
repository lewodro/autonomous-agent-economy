#!/usr/bin/env node
/**
 * Focused browser check for the 3D cave presentation.
 *
 * Starts an isolated local server, opens a real cave run over HTTP, then loads
 * /cave in headless Chrome and verifies that:
 *  - the 3D layer is active and the original 480-wide canvas remains as the
 *    fallback/layout surface,
 *  - chunks stream, draw calls and triangles stay bounded,
 *  - clicking a monster walks to it and the authoritative server reports damage,
 *  - no console errors or uncaught exceptions occur.
 *
 * Screenshots and metrics are written to CAVE_MEDIA_DIR (default: a temp dir).
 * Usage: node scripts/cave-browser-check.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const folder = await mkdtemp(path.join(os.tmpdir(), 'cave-browser-'));
const media = process.env.CAVE_MEDIA_DIR || path.join(folder, 'media');
await mkdir(media, { recursive: true });
const [width, height] = (process.env.CAVE_VIEWPORT || '1280x900').split('x').map(Number);
const mobile = width <= 600;
const tracked = [];
function launch(cmd, args, env = {}) {
  const child = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  tracked.push(child);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => output = (output + chunk).slice(-15000));
  child.output = () => output;
  return child;
}
const errors = [];
class CDP {
  constructor(url) { this.url = url; this.next = 0; this.pending = new Map(); }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; });
    this.ws.onmessage = event => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const pending = this.pending.get(message.id); this.pending.delete(message.id);
        if (pending) { clearTimeout(pending.timer); message.error ? pending.reject(message.error) : pending.resolve(message.result); }
      }
      if (message.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(message.params.exceptionDetails).slice(0, 1200));
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        errors.push('console: ' + message.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').slice(0, 800));
      }
    };
    return this;
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('CDP timeout ' + method)); }, 45000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const value = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (value.exceptionDetails) throw Error(JSON.stringify(value.exceptionDetails).slice(0, 1200));
    return value.result.value;
  }
  close() { this.ws.close(); }
}

let browser;
try {
  const server = launch(process.execPath, ['server.js'], { NODE_ENV: 'test', PORT: '0', MATCHES_DIR: path.join(folder, 'matches') });
  let port;
  for (let i = 0; i < 100 && !port; i += 1) { port = server.output().match(/localhost:(\d+)/)?.[1]; await sleep(100); }
  assert.ok(port, 'the local server starts');
  const base = 'http://127.0.0.1:' + port;
  let cookie = '';
  const request = async (route, payload) => {
    const headers = { ...(cookie ? { Cookie: cookie } : {}) };
    const response = await fetch(base + route, payload === undefined ? { headers } : {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await response.json().catch(() => ({}));
    assert.ok(response.ok, `${route} responded ${response.status}: ${JSON.stringify(data)}`);
    return data;
  };
  await request('/api/world/cave/config');
  let started = await request('/api/world/cave/start', { site_id: 'cave-north', exterior: { x: -700, y: -880 } });
  assert.ok(started.run?.monsters?.length, 'a real cave run exists');

  // Walk the authoritative run to within weapon range of a monster before the
  // browser loads, so the click-to-strike journey is a direct in-room approach.
  const walkable = (layout, point, radius = 12) => {
    const inside = rect => point.x >= rect.x + radius && point.x <= rect.x + rect.width - radius && point.y >= rect.y + radius && point.y <= rect.y + rect.height - radius;
    return layout.rooms.some(inside) || layout.corridors.some(inside);
  };
  const pathTo = (layout, from, accepted) => {
    const step = 12;
    const key = (x, y) => `${x},${y}`;
    const cells = new Map();
    let start = null, best = Infinity;
    for (let x = step; x <= layout.bounds.width - step; x += step) for (let y = step; y <= layout.bounds.height - step; y += step) {
      if (!walkable(layout, { x, y })) continue;
      const d = Math.hypot(x - from.x, y - from.y);
      if (d < best) { best = d; start = { x, y }; }
    }
    if (accepted(start)) return [];
    const queue = [start]; cells.set(key(start.x, start.y), null);
    let goal = null;
    for (let head = 0; head < queue.length && !goal; head += 1) {
      const cur = queue[head];
      for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const next = { x: cur.x + dx, y: cur.y + dy };
        const id = key(next.x, next.y);
        if (cells.has(id) || !walkable(layout, next)) continue;
        cells.set(id, cur);
        if (accepted(next)) { goal = next; break; }
        queue.push(next);
      }
    }
    if (!goal) return null;
    const route = [];
    for (let cursor = goal; cursor; cursor = cells.get(key(cursor.x, cursor.y))) route.push(cursor);
    return route.reverse();
  };
  const targetMonster = started.run.monsters.filter(monster => monster.alive)[0];
  const route = pathTo(started.run.level_layout, started.run.player, cell => Math.hypot(cell.x - targetMonster.x, cell.y - targetMonster.y) <= 50);
  assert.ok(route, 'a monster is reachable for the browser journey');
  let walked = started.run;
  for (const cell of route) {
    walked = await request('/api/world/cave/move', { run_id: walked.run_id, x: cell.x, y: cell.y, facing: 'right' });
  }

  const bin = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  const profile = path.join(folder, 'chrome');
  launch(bin, ['--headless=new', '--no-sandbox', '--disable-extensions', '--no-first-run',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank']);
  let debugPort;
  for (let i = 0; i < 150 && !debugPort; i += 1) {
    try { debugPort = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { /* not written yet */ }
    await sleep(100);
  }
  assert.ok(debugPort, 'headless Chrome exposes a debugging port');
  const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  browser = await new CDP(version.webSocketDebuggerUrl).open();
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  let page;
  for (let i = 0; i < 100 && !page; i += 1) {
    const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    page = pages.find(value => value.id === targetId);
    if (!page) await sleep(100);
  }
  const c = await new CDP(page.webSocketDebuggerUrl).open();
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Network.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (mobile) await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const [name, value] = cookie.split('=');
  await c.send('Network.setCookie', { name, value, domain: '127.0.0.1', path: '/' });
  await c.send('Page.navigate', { url: base + '/cave' });
  let ready = false;
  for (let i = 0; i < 60 && !ready; i += 1) {
    await sleep(500);
    try { ready = await c.eval("document.body.dataset.caveReady==='1' && document.querySelector('.cave-stage').dataset.mode==='3d'"); } catch { /* still booting */ }
  }
  assert.ok(ready, 'the 3D cave becomes ready');
  await sleep(1200);
  const capture = async file => {
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(media, file), Buffer.from(shot.data, 'base64'));
  };
  await capture('cave-3d-entry.png');
  const entry = await c.eval('window.__caveGraphics');
  assert.equal(entry.mode, '3d');
  assert.ok(entry.chunks >= 1, 'streamed chunks exist');
  assert.ok(entry.drawCalls > 0 && entry.drawCalls <= 200, `bounded draw calls (${entry.drawCalls})`);
  assert.ok(entry.triangles > 0 && entry.triangles <= 300_000, `bounded triangles (${entry.triangles})`);
  assert.ok(entry.fps > 5, `the render loop advances (${entry.fps} fps)`);
  const layout = await c.eval("(()=>{const webgl=document.getElementById('cave-webgl').getBoundingClientRect(),fallback=document.getElementById('cave-canvas');return {webgl:[webgl.width,webgl.height],fallbackWidth:fallback.width}})()");
  assert.ok(layout.webgl[0] > 0 && layout.webgl[1] > 0, 'the 3D canvas has a real size');
  assert.equal(layout.fallbackWidth, 480, 'the original cave canvas stays as the fallback');

  // Click the nearest living monster: the existing pointer logic walks there
  // and strikes; only the server decides whether damage happened.
  const run = (await request('/api/world/cave')).run;
  const monster = run.monsters.filter(m => m.alive)
    .sort((a, b) => Math.hypot(a.x - run.player.x, a.y - run.player.y) - Math.hypot(b.x - run.player.x, b.y - run.player.y))[0];
  const box = await c.eval("(()=>{const r=document.getElementById('cave-canvas').getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}})()");
  const projected = await c.eval(`window.__caveProject(${monster.x}, ${monster.y})`);
  assert.ok(projected, 'the 3D projection maps the monster to screen coordinates');
  await c.eval(`document.getElementById('cave-canvas').dispatchEvent(new PointerEvent('pointerdown',{clientX:${box.left + projected.x},clientY:${box.top + projected.y},button:0,bubbles:true}))`);
  let damaged = false;
  for (let i = 0; i < 24 && !damaged; i += 1) {
    await sleep(500);
    const now = await request('/api/world/cave');
    const hit = now.run.monsters.find(m => m.id === monster.id);
    damaged = Boolean(hit && hit.hp < monster.hp);
  }
  assert.ok(damaged, 'a monster loses authoritative HP after the click-to-attack journey');
  await capture('cave-3d-combat.png');
  const combat = await c.eval('window.__caveGraphics');
  console.log(JSON.stringify({ ok: true, viewport: `${width}x${height}`, entry, combat, media }));
  assert.deepEqual(errors, [], 'no console errors or uncaught exceptions');
} catch (error) {
  console.error(error);
  if (errors.length) console.error(errors.join('\n---\n'));
  process.exitCode = 1;
} finally {
  browser?.close();
  for (const child of tracked.reverse()) {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), sleep(2500)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }
}
