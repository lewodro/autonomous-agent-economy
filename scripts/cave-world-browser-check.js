#!/usr/bin/env node
/**
 * Real-browser journey for the first-person 3D cave inside /world.
 *
 * Starts an isolated local server, opens /world?view=city in headless Chrome,
 * walks to a real cave mouth, enters the shared v2 cave in first-person mode,
 * moves, guards, fights, extracts, and (unless CAVE_WORLD_SKIP_DEATH=1) dies
 * and respawns through the real HUD. Run with CAVE_WORLD_VIEWPORT=390x844 for
 * the mobile layout check.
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
const folder = await mkdtemp(path.join(os.tmpdir(), 'cave-world-browser-'));
const media = process.env.CAVE_MEDIA_DIR || path.join(folder, 'media');
await mkdir(media, { recursive: true });
const [width, height] = (process.env.CAVE_WORLD_VIEWPORT || '1280x800').split('x').map(Number);
const mobile = width <= 600;
const skipDeath = process.env.CAVE_WORLD_SKIP_DEATH === '1';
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
  const server = launch(process.execPath, ['server.js'], {
    NODE_ENV: 'test', PORT: '0', MATCHES_DIR: path.join(folder, 'matches'),
    HOST_SESSION_SECRET: 'cave-world-browser-check-secret-32-bytes',
  });
  let port;
  for (let i = 0; i < 150 && !port; i += 1) { port = server.output().match(/localhost:(\d+)/)?.[1]; await sleep(100); }
  assert.ok(port, `the local server starts: ${server.output().slice(-500)}`);
  const base = 'http://127.0.0.1:' + port;

  const bin = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  const profile = path.join(folder, 'chrome');
  launch(bin, ['--headless=new', '--no-sandbox', '--disable-extensions', '--no-first-run',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`, 'about:blank']);
  let debugPort;
  for (let i = 0; i < 300 && !debugPort; i += 1) {
    try { debugPort = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { /* wait */ }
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
  const wait = async (expression, timeoutMs = 30000) => {
    for (let i = 0; i < Math.ceil(timeoutMs / 120); i += 1) {
      try { if (await c.eval(expression)) return; } catch { /* navigating */ }
      await sleep(120);
    }
    const state = await c.eval(`({url:location.href,body:document.body.className,hint:document.getElementById('world-hint')?.textContent,caveHint:document.getElementById('cave-exit-hint')?.textContent,graphics:window.__lastSeatGraphics??null,cave:window.__caveGraphics??null,notice:document.getElementById('cave-result-text')?.textContent})`).catch(() => null);
    throw new Error(`Browser condition timed out: ${expression}; state=${JSON.stringify(state)}; errors=${JSON.stringify(errors)}`);
  };
  const capture = async file => {
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(media, file), Buffer.from(shot.data, 'base64'));
  };
  const tapCaveKey = async (key, code = null, holdMs = 70) => {
    await c.eval(`document.getElementById('world-canvas').dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify({ key, code: code || undefined, bubbles: true })}))`);
    await sleep(holdMs);
    await c.eval(`window.dispatchEvent(new KeyboardEvent('keyup',${JSON.stringify({ key, code: code || undefined, bubbles: true })}))`);
  };

  // Load /world once so the origin exists, then save a position at the
  // northern cave mouth and reload. A reload keeps the first-person city view
  // without the café intro while restoring the saved position.
  await c.send('Page.navigate', { url: base + '/world?view=city&diagnostics=1' });
  await wait("location.pathname==='/world'", 20000);
  // Seed the saved position on the new document before app modules read it;
  // the old page's pagehide persist would otherwise overwrite a pre-set value.
  await c.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (location.pathname === '/world') localStorage.setItem('agent-world-settings-v1', JSON.stringify({version:1,avatar:'visitor_starter',appearance:null,position:{x:-700,y:-880},muted:true}));`,
  });
  await c.send('Page.reload', { ignoreCache: true });
  await wait("document.getElementById('character-dialog')?.open");
  await c.eval("document.getElementById('enter-world').click()");
  await wait("location.pathname==='/world'&&document.body.classList.contains('first-person')&&window.__lastSeatGraphics&&window.__lastSeatGraphics.ready===true", 45000);
  await wait("!document.getElementById('interact').disabled&&document.getElementById('world-hint').textContent.toUpperCase().includes('CAVE')", 10000);
  await wait("document.getElementById('city-boot').hidden===true", 4000);
  assert.equal(await c.eval("document.getElementById('city-boot').hidden"), true, 'the city boot overlay is gone');
  assert.equal(await c.eval("window.__lastSeatGraphics.inCave"), false);
  assert.equal(await c.eval("getComputedStyle(document.getElementById('vital-hud')).display"), 'grid', 'vitals are visible in first person');

  // Enter the cave through the real dialog and verify the first-person scene.
  await c.eval("document.getElementById('interact').click()");
  await wait("document.getElementById('interaction-dialog').open&&document.getElementById('interaction-content').textContent.includes('carried loot')");
  await c.eval("[...document.querySelectorAll('#interaction-content button')].find(button=>button.textContent==='ENTER CAVE').click()");
  await wait("window.__lastSeatGraphics&&window.__lastSeatGraphics.inCave===true&&document.body.classList.contains('in-cave')&&!document.getElementById('cave-hud').hidden", 15000);
  await wait("window.__caveGraphics&&window.__caveGraphics.mode==='3d'&&window.__caveGraphics.viewMode==='first-person'&&window.__caveGraphics.chunks>=1&&window.__caveGraphics.drawCalls>0&&window.__caveGraphics.triangles>0", 15000);
  await wait("document.getElementById('cave-depth').textContent.includes('DEPTH 1/50')&&document.getElementById('cave-carried').textContent.includes('0 CR')", 8000);
  const entry = await c.eval('window.__caveGraphics');
  assert.equal(entry.viewMode, 'first-person');
  assert.ok(entry.chunks >= 1 && entry.chunks <= 16, `bounded streamed chunks (${entry.chunks})`);
  assert.ok(entry.drawCalls > 0 && entry.drawCalls <= 300, `bounded draw calls (${entry.drawCalls})`);
  assert.ok(entry.triangles > 0 && entry.triangles <= 400_000, `bounded triangles (${entry.triangles})`);
  assert.equal(await c.eval("getComputedStyle(document.getElementById('world-hud')).display"), 'none', 'the overworld account strip is hidden in the cave');
  assert.equal(await c.eval("getComputedStyle(document.getElementById('cave-hud')).display!=='none'"), true);
  assert.equal(await c.eval("document.getElementById('cave-map').width>100"), true);
  assert.ok(await c.eval(`(()=>{const h=document.getElementById('cave-hud').getBoundingClientRect(),v=document.getElementById('vital-hud').getBoundingClientRect();return h.left>=0&&h.right<=innerWidth+1&&h.top>=0&&h.bottom<=innerHeight+1&&v.left>=0&&v.right<=innerWidth+1&&v.bottom<=innerHeight+1})()`), 'cave HUD and vitals fit the viewport');
  await capture(mobile ? 'world-cave-first-person-mobile.png' : 'world-cave-first-person-desktop.png');

  // Presentation-side locomotion: W moves the local cave player, and the
  // server's authoritative position changes with it.
  const beforeMove = await c.eval("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.player)");
  await tapCaveKey('w', 'KeyW', 520);
  await wait(`fetch('/api/world/cave').then(r=>r.json()).then(s=>Math.hypot(s.run.player.x-(${beforeMove.x}),s.run.player.y-(${beforeMove.y}))>12)`, 8000);

  // Guard with F (shared v2 defend action), then walk authoritatively to a
  // monster using the same browser cookie and strike through the E key.
  await tapCaveKey('f', 'KeyF', 70);
  await wait("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.guarding===true)", 5000);

  const moveCave = async targetKind => c.eval(`(async()=>{
    const state=await fetch('/api/world/cave').then(r=>r.json());const run=state.run;if(!run)return {error:'no run'};
    const layout=run.level_layout,step=12;
    const walkable=p=>layout.rooms.some(q=>p.x>=q.x+12&&p.x<=q.x+q.width-12&&p.y>=q.y+12&&p.y<=q.y+q.height-12)||layout.corridors.some(q=>p.x>=q.x+12&&p.x<=q.x+q.width-12&&p.y>=q.y+12&&p.y<=q.y+q.height-12);
    const target=(${JSON.stringify(targetKind)}==='monster'||${JSON.stringify(targetKind)}==='adjacent')?(()=>{const m=run.monsters.filter(v=>v.alive).sort((a,b)=>Math.hypot(a.x-run.player.x,a.y-run.player.y)-Math.hypot(b.x-run.player.x,b.y-run.player.y))[0];return m?{x:m.x,y:m.y}:null})():layout.exit;
    if(!target)return {error:'no target'};
    const range=${JSON.stringify(targetKind)}==='monster'?run.weapon.range-8:${JSON.stringify(targetKind)}==='adjacent'?22:70;
    const accepted=p=>Math.hypot(p.x-target.x,p.y-target.y)<=(${JSON.stringify(targetKind)}==='adjacent'?22:range);
    const key=(x,y)=>x+','+y;let start=null,best=Infinity;
    for(let x=step;x<=layout.bounds.width-step;x+=step)for(let y=step;y<=layout.bounds.height-step;y+=step){if(!walkable({x,y}))continue;const d=Math.hypot(x-run.player.x,y-run.player.y);if(d<best){best=d;start={x,y};}}
    if(!start)return {error:'no start'};if(accepted(start))return {moved:0,arrived:true,player:run.player};
    const came=new Map([[key(start.x,start.y),null]]),queue=[start];let goal=null;
    for(let head=0;head<queue.length&&!goal;head++){const cur=queue[head];for(const [dx,dy] of [[step,0],[-step,0],[0,step],[0,-step]]){const nx=cur.x+dx,ny=cur.y+dy,id=key(nx,ny);if(came.has(id)||!walkable({x:nx,y:ny}))continue;came.set(id,cur);if(accepted({x:nx,y:ny})){goal={x:nx,y:ny};break;}queue.push({x:nx,y:ny});}}
    if(!goal)return {error:'no path'};
    const route=[];for(let cur=goal;cur;cur=came.get(key(cur.x,cur.y)))route.push(cur);route.reverse();
    let latest=run;
    for(const cell of route){latest=await fetch('/api/world/cave/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({run_id:latest.run_id,x:cell.x,y:cell.y,facing:'right'})}).then(r=>r.json());if(latest.status!=='playing')break;}
    return {moved:route.length,arrived:latest.status==='playing',player:latest.player,status:latest.status};
  })()`);

  const nearMonster = await moveCave('monster');
  assert.ok(nearMonster.arrived, `walked near a monster: ${JSON.stringify(nearMonster)}`);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt % 3 === 0) { await tapCaveKey('f', 'KeyF', 50); await sleep(100); }
    await tapCaveKey('e', 'KeyE', 50);
    await sleep(330);
    const result = await c.eval("fetch('/api/world/cave').then(r=>r.json()).then(s=>({kills:s.run.kills,status:s.run.status}))");
    if (result.kills >= 1 || result.status === 'dead') break;
  }
  assert.ok(await c.eval("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.status==='playing'&&s.run.kills>=1)"), 'the first-person E strike killed a monster');
  await wait("document.getElementById('cave-progress').textContent==='MONSTERS 1/4'", 5000);
  const carriedAfterKill = await c.eval("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.carried.credits)");
  assert.ok(carriedAfterKill > 0, 'monster loot is carried before extraction');

  // Extract at the depth-1 exit and verify durable WorldFarm banking.
  const atExit = await moveCave('exit');
  assert.ok(atExit.arrived, `walked to the exit: ${JSON.stringify(atExit)}`);
  await wait("window.__lastSeatGraphics.inCave===true&&fetch('/api/world/cave').then(r=>r.json()).then(s=>Math.hypot(s.run.player.x-s.run.level_layout.exit.x,s.run.player.y-s.run.level_layout.exit.y)<=96)", 6000);
  await wait("document.getElementById('world-hint').textContent.toUpperCase().includes('EXTRACT')", 6000);
  const farmBefore = await c.eval("fetch('/api/world/farm').then(r=>r.json()).then(s=>s.account)");
  await tapCaveKey('e', 'KeyE', 60);
  await wait("window.__lastSeatGraphics&&window.__lastSeatGraphics.inCave===false&&!document.body.classList.contains('in-cave')&&document.getElementById('cave-hud').hidden===true", 10000);
  const farmAfter = await c.eval("fetch('/api/world/farm').then(r=>r.json()).then(s=>s.account)");
  assert.equal(farmAfter.cave.runs_extracted, (farmBefore.cave.runs_extracted || 0) + 1, 'extraction banks once through WorldFarm');
  assert.ok(farmAfter.credits >= farmBefore.credits + carriedAfterKill, 'carried credits were banked on extraction');
  await wait("window.__lastSeatGraphics.inCave===false&&document.body.classList.contains('first-person')", 6000);
  assert.equal(await c.eval("document.getElementById('world-hint').textContent.includes('CAVE')||document.getElementById('interact').disabled"), true, 'the world HUD returns at the same cave mouth position');
  await capture(mobile ? 'world-cave-extracted-mobile.png' : 'world-cave-extracted-desktop.png');

  if (!skipDeath) {
    // Re-enter, stand beside a monster without attacking and verify the real
    // death card + respawn button recover the same run at depth 1.
    await c.eval("document.getElementById('interact').click()");
    await wait("document.getElementById('interaction-dialog').open");
    await c.eval("[...document.querySelectorAll('#interaction-content button')].find(button=>button.textContent==='ENTER CAVE').click()");
    await wait("window.__lastSeatGraphics.inCave===true&&window.__caveGraphics?.viewMode==='first-person'", 15000);
    const adjacent = await moveCave('adjacent');
    assert.ok(adjacent.arrived, `stood beside a monster: ${JSON.stringify(adjacent)}`);
    let dead = false;
    for (let poll = 0; poll < 60 && !dead; poll += 1) {
      await sleep(500);
      dead = await c.eval("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.status==='dead')");
    }
    assert.ok(dead, 'standing beside a monster eventually defeats the first-person visitor');
    await wait("!document.getElementById('cave-result').hidden&&document.getElementById('cave-result-title').textContent==='FALLEN IN THE DARK'", 8000);
    assert.ok(await c.eval("document.getElementById('cave-result-text').textContent.includes('Carried')"), 'death card explains carried loot loss and the rescue toll');
    await capture(mobile ? 'world-cave-death-mobile.png' : 'world-cave-death-desktop.png');
    await c.eval("document.getElementById('cave-respawn').click()");
    await wait("fetch('/api/world/cave').then(r=>r.json()).then(s=>s.run.status==='playing'&&s.run.depth===1&&s.run.player.hp===s.run.player.max_hp&&s.run.carried.credits===0)", 8000);
    await wait("document.getElementById('cave-result').hidden===true&&window.__lastSeatGraphics.inCave===true", 8000);
    const atExitAgain = await moveCave('exit');
    assert.ok(atExitAgain.arrived, 'respawning returns to the entrance so extraction is possible');
    await wait("document.getElementById('world-hint').textContent.toUpperCase().includes('EXTRACT')", 6000);
    await tapCaveKey('e', 'KeyE', 60);
    await wait("window.__lastSeatGraphics.inCave===false&&document.body.classList.contains('in-cave')===false", 10000);
  }

  assert.deepEqual(errors, [], 'no console errors or uncaught exceptions');
  console.log(JSON.stringify({ ok: true, viewport: `${width}x${height}`, mode: mobile ? 'mobile' : 'desktop', entry, extracted: true, deathRespawn: !skipDeath, media }));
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
