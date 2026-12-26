#!/usr/bin/env node
/**
 * Real-browser journey for the first-open launch surface.
 *
 * Runs entry, account restore and character-menu journeys in Chrome against
 * an isolated service. A local Clerk SDK fixture supplies only the modal and
 * a short-lived test token; the service performs real verification/adoption.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const folder = await mkdtemp(path.join(os.tmpdir(), 'landing-browser-'));
const media = process.env.LANDING_MEDIA_DIR || path.join(folder, 'media');
await mkdir(media, { recursive: true });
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
  const issuer = 'https://clerk-entry.example.test';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'entry-test' };
  const preload = `const fetchLive=globalThis.fetch;
    globalThis.fetch=(url,init)=>url===${JSON.stringify(`${issuer}/.well-known/jwks.json`)}
      ?Promise.resolve(Response.json({keys:[${JSON.stringify(jwk)}]})):fetchLive(url,init);`;
  const server = launch(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`, 'server.js'], {
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', MATCHES_DIR: path.join(folder, 'matches'),
    HOST_SESSION_SECRET: 'landing-browser-check-secret-32-bytes',
    CLERK_PUBLISHABLE_KEY: 'pk_test_' + Buffer.from(new URL(issuer).hostname + '$').toString('base64'),
  });
  let port;
  for (let i = 0; i < 150 && !port; i += 1) { port = server.output().match(/localhost:(\d+)/)?.[1]; await sleep(100); }
  assert.ok(port, `the local server starts: ${server.output().slice(-500)}`);
  const base = 'http://127.0.0.1:' + port;

  const bin = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  const profile = path.join(folder, 'chrome');
  launch(bin, ['--headless=new', '--no-sandbox', '--disable-extensions', '--no-first-run', '--disable-webgl',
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
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Network.enable'); await c.send('Page.bringToFront');
  const wait = async (expression, timeoutMs = 20000) => {
    for (let i = 0; i < Math.ceil(timeoutMs / 120); i += 1) {
      try { if (await c.eval(expression)) return; } catch { /* navigating */ }
      await sleep(120);
    }
    const state = await c.eval(`({url:location.href,title:document.title,ready:document.readyState,note:document.getElementById('enter-note')?.textContent,body:document.body?.className,dialog:document.getElementById('character-dialog')?.open,errors:${JSON.stringify(errors)}})`).catch(() => null);
    throw new Error(`Browser condition timed out: ${expression}; state=${JSON.stringify(state)}`);
  };
  const capture = async file => {
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(media, file), Buffer.from(shot.data, 'base64'));
  };

  const click = id => c.eval(`document.getElementById(${JSON.stringify(id)}).click()`);
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
  };
  const playerIds = async () => (await (await fetch(base + '/api/worlds/main/presence')).json()).players.map(p => p.player_id);
  const worldReady = "location.pathname==='/world' && document.getElementById('connection')?.textContent.includes('ONLINE')";
  // Record before-entry requests; the first visit simulates unconfigured sign-in.
  const { identifier: configPatch } = await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const original=window.fetch.bind(window);
    window.entryRequests=[];
    window.fetch=(url,init)=>{
      window.entryRequests.push(String(url));
      if(url==='/api/world/auth')return Promise.resolve(Response.json({configured:false,publishable_key:null}));
      return original(url,init);
    };
  ` });
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: base + '/' });
  await wait("location.pathname==='/'&&document.getElementById('enter-card')&&document.title.includes('Aftergrowth')", 20000);
  await wait("document.getElementById('enter-card')&&!document.getElementById('enter-note').textContent.includes('Checking')", 10000);
  assert.match(await c.eval('document.title'), /Aftergrowth/);
  assert.match(await c.eval("document.getElementById('enter-guest').textContent"), /Play as Guest/);
  assert.match(await c.eval("document.getElementById('enter-google').textContent"), /Login \/ Sign Up/);
  assert.equal(await c.eval("document.getElementById('enter-google')?.disabled"), true, 'Google is disabled when Clerk is not configured');
  assert.match(await c.eval("document.getElementById('enter-note').textContent"), /guest play works|not configured/i);
  assert.ok(await c.eval("document.querySelector('a[href^=\"https://x.com/intent/post\"]')?.href.includes('lastseat.ing')"), 'landing carries the X share action');
  assert.equal(await c.eval("document.querySelector('a[href=\"/post/\"]')?.textContent.length>0"), true, 'landing links the devlog');
  assert.equal(await c.eval("document.querySelector('meta[property=\"og:title\"]')?.content"), 'Last Seat · Aftergrowth');
  await wait("!document.getElementById('entry-loader')", 8000);
  assert.deepEqual(await playerIds(), [], 'the launch does not create presence');
  await capture('landing-desktop.png');
  await click('entry-settings-open');
  await c.eval(`document.querySelector('#entry-settings [data-quality=low]').click();
    const music=document.querySelector('[data-audio=music]');music.value='31';music.dispatchEvent(new Event('input'));
    document.getElementById('entry-mute').click();`);
  await capture('landing-settings.png');
  await key('Escape', 27);
  await wait("!document.getElementById('entry-settings').open");

  // A direct city deep link opens the dossier, even with a remembered launch choice.
  await c.eval("localStorage.setItem('lastseat-entry-v1','guest')");
  await c.send('Page.navigate', { url: base + '/world?view=city&diagnostics=1' });
  await wait("document.querySelector('#character-dialog')?.open && document.querySelector('#character-level').textContent.includes('Level')");
  assert.equal(await c.eval('window.__lastSeatGraphics.view'), 'entry');
  assert.equal(await c.eval("performance.getEntriesByType('resource').some(r=>r.name.includes('/aftergrowth/index.js'))"), false);
  assert.equal(await c.eval("entryRequests.some(url=>['/presence','/chat','/social','/heartbeat','/economy'].some(path=>url.includes(path)))"), false);
  assert.equal(await c.eval("sessionStorage.getItem('agent-world-entered')"), null);
  assert.deepEqual(await playerIds(), []);
  await capture('world-entry-dossier.png');
  await key('Escape', 27);
  assert.equal(await c.eval("document.getElementById('character-dialog').open"), true, 'Escape cannot confirm entry');
  await c.eval("document.querySelector('#enter-world').click();document.querySelector('#enter-world').click()");
  await wait(worldReady);
  assert.equal(await c.eval('window.__lastSeatGraphics.view'), 'map', 'WebGL unavailable uses Canvas');
  assert.equal(await c.eval("entryRequests.filter(url=>url.endsWith('/presence/join')).length"), 1, 'one join for rapid activation');
  const [visitor] = await playerIds();
  assert.ok(visitor);
  await c.send('Page.navigate', { url: base + '/' });
  await wait("document.body.dataset.quality==='low' && !document.getElementById('entry-loader')");
  assert.deepEqual(await c.eval(`({quality:localStorage.getItem('lastseat-graphics-v1'),...JSON.parse(localStorage.getItem('aftergrowth-audio-v1'))})`),
    { quality: 'low', music: 31, effects: 62, footsteps: 65, ambience: 68, muted: true });
  await click('enter-guest');
  await wait(worldReady);
  assert.equal(await c.eval("localStorage.getItem('lastseat-entry-v1')"), 'guest', 'guest channel is remembered');
  assert.equal(await c.eval("document.getElementById('character-dialog').open"), false, 'guest entry skips the blocking character dialog');
  assert.deepEqual(await playerIds(), [visitor], 'launching again preserves the visitor and has no ghost actor');
  await click('avatar-change');
  await c.eval("document.querySelector('#character-tab-overview').focus()");
  await key('ArrowRight', 39);
  await wait("document.activeElement.id==='character-tab-inventory' && !document.getElementById('character-panel-inventory').hidden");
  await wait("document.querySelector('#character-content-inventory [data-item]')");
  await click('character-tab-equipment');
  await wait("document.querySelector('#character-content-equipment [data-character-action^=equip-]')");
  await c.eval("document.querySelector('#character-content-equipment [data-character-action^=equip-]').click()");
  await wait("document.getElementById('character-notice').textContent.includes('equipped')");
  assert.equal(await c.eval("document.getElementById('interaction-dialog').open"), false, 'an equipment change keeps the character menu open');
  await c.eval("document.querySelector('#character-content-equipment [data-character-action^=assign-]:not(:disabled)').click()");
  await wait("document.querySelector('#character-content-equipment [data-character-action^=clear-]')");
  await capture('character-equipment.png');
  await c.eval("document.querySelector('#character-content-equipment [data-character-action^=clear-]').click()");
  await wait("!document.querySelector('#character-content-equipment [data-character-action^=clear-]')");
  for (const tab of ['progression', 'achievements', 'appearance']) {
    await click(`character-tab-${tab}`);
    assert.equal(await c.eval(`document.getElementById('character-panel-${tab}').hidden`), false);
  }
  await wait("document.querySelectorAll('#character-body-swatches button').length===6");
  await c.eval("document.querySelector('#character-body-swatches button:last-child').click()");
  await wait("JSON.parse(localStorage.getItem('agent-world-settings-v1')).appearance.body==='body_tan'");
  await capture('character-appearance.png');
  await click('character-close');
  await c.send('Page.navigate', { url: base + '/world?return=arena' });
  await wait(worldReady);
  assert.equal(await c.eval("document.getElementById('character-dialog').open"), false, 'a previously confirmed tab resumes from a venue');
  assert.deepEqual(await playerIds(), [visitor]);

  // Test cancellation, rejected token and first registration without contacting production Clerk.
  await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: configPatch });
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claim = `${part({ alg: 'RS256', kid: jwk.kid })}.${part({ iss: issuer, sub: 'entry-browser', name: 'Field Tester', exp: Math.floor(Date.now()/1000)+180 })}`;
  const token = claim + '.' + sign('RSA-SHA256', Buffer.from(claim), privateKey).toString('base64url');
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    let listener=null;
    window.__internal_ClerkUICtor=class {};
    window.Clerk={user:null,load:async()=>{},signOut:async()=>{},session:{getToken:async()=>window.testToken},
      addListener(fn){listener=fn;return ()=>{listener=null}},
      openSignIn(){const node=document.createElement('div');node.className='cl-modalBackdrop';document.body.append(node)},
      closeSignIn(){document.querySelector('.cl-modalBackdrop')?.remove()}};
    window.completeRegistration=valid=>{
      window.testToken=valid?${JSON.stringify(token)}:'not-a-token';Clerk.user={};Clerk.closeSignIn();listener?.({user:Clerk.user});
    };
  ` });
  await c.eval("sessionStorage.removeItem('agent-world-entered')");
  await c.send('Page.navigate', { url: base + '/world?view=map' });
  await wait("document.getElementById('character-dialog')?.open && !document.getElementById('intro-google').disabled");
  await click('intro-google');
  await wait("document.querySelector('.cl-modalBackdrop') && !document.getElementById('character-dialog').open");
  await sleep(150); // the existing Clerk gateway observes the modal before it closes
  await c.eval('Clerk.closeSignIn()');
  await wait("document.getElementById('character-dialog').open && document.getElementById('intro-auth-note').textContent.includes('did not complete')");
  await c.send('Page.navigate', { url: base + '/' });
  await wait("location.pathname==='/' && document.getElementById('enter-google')?.disabled===false");
  await click('enter-google');
  await wait("document.querySelector('.cl-modalBackdrop')");
  await c.eval('completeRegistration(false)');
  await wait("!document.getElementById('enter-google').disabled && document.getElementById('enter-note').dataset.tone==='warn'");
  assert.equal(await c.eval('location.pathname'), '/', 'sign-in rejection does not start gameplay');
  await c.send('Page.reload');
  await wait("document.getElementById('enter-google')?.disabled===false");
  await click('enter-google');
  await wait("document.querySelector('.cl-modalBackdrop')");
  await c.eval('completeRegistration(true)');
  await wait(worldReady);
  const saved = await c.eval(`(async()=>{
    const appearance=JSON.parse(localStorage.getItem('agent-world-settings-v1')).appearance;
    await fetch('/api/world/farm/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({avatar:'visitor_starter',appearance,position:{x:772,y:600}})});
    return (await (await fetch('/api/world/farm')).json()).account;
  })()`);
  assert.equal(saved.signed_in, true);
  await c.send('Page.navigate', { url: base + '/' });
  await wait("document.getElementById('enter-google-label')?.textContent==='Continue as Field Tester' && document.getElementById('entry-avatar')?.hidden===false");
  assert.match(await c.eval("document.getElementById('entry-progress').textContent"), new RegExp(`Level ${saved.level} · ${saved.xp} XP`));
  await wait("!document.getElementById('entry-loader')");
  await capture('landing-returning.png');
  await click('enter-google');
  await wait(worldReady);
  assert.equal(await c.eval("document.getElementById('hud-account').dataset.signedIn"), 'true');

  // Touch the Appearance tab in the compact dossier using the native scroller.
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await click('avatar-change');
  const tab = await c.eval(`(()=>{const el=document.getElementById('character-tab-appearance');el.parentElement.scrollLeft=el.parentElement.scrollWidth;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tab] });
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait("!document.getElementById('character-panel-appearance').hidden");
  assert.ok(await c.eval("(()=>{const d=document.getElementById('character-dialog'),t=d.querySelector('[role=tablist]');return d.scrollWidth<=d.clientWidth+1&&t.scrollWidth>t.clientWidth})()"));
  await capture('character-mobile.png');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // 3. The devlog is reachable and current.
  await c.send('Page.navigate', { url: base + '/devlog/' });
  await wait("location.pathname==='/devlog/'&&document.querySelectorAll('.entry').length>90", 15000);
  await wait("!document.getElementById('entry-loader')", 8000);
  const devlogEntries = await c.eval("document.querySelectorAll('.entry').length");
  assert.equal(await c.eval("document.title"), 'Build log · Last Seat');
  assert.equal(await c.eval("document.body.textContent.includes('No 3D renderer is in the repository yet')"), false, 'stale pre-3D copy is gone');
  assert.equal(await c.eval("document.body.textContent.includes('3D caves, shared agents')"), true, 'devlog describes the shipped 3D era');
  assert.equal(await c.eval("document.querySelectorAll('.entry-badge--status').length>0"), true, 'milestones show their status badges');
  assert.equal(await c.eval("document.querySelector('.log-hero img')?.naturalWidth>0"), true, 'the devlog hero image loads');
  await capture('landing-devlog.png');

  // 4. Mobile landing does not overflow and keeps the entry card usable.
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await c.send('Page.navigate', { url: base + '/' });
  await wait("location.pathname==='/'&&document.getElementById('enter-card')", 15000);
  await wait("document.getElementById('enter-google-label')?.textContent.startsWith('Continue as')");
  await wait("!document.getElementById('entry-loader')", 8000);
  assert.equal(await c.eval("document.documentElement.scrollWidth<=innerWidth+1"), true, 'mobile landing has no horizontal overflow');
  assert.ok(await c.eval("(()=>{const b=document.getElementById('enter-guest').getBoundingClientRect();return b.width>0&&b.height>=44&&b.left>=0&&b.right<=innerWidth})()"), 'guest button stays usable on mobile');
  await capture('landing-mobile.png');
  await click('enter-guest');
  await wait(worldReady);
  assert.equal(await c.eval("document.getElementById('hud-account').dataset.signedIn"), 'false', 'guest choice signs out of the world account');

  assert.deepEqual(errors, [], 'no console errors or uncaught exceptions');
  console.log(JSON.stringify({ ok: true, guestEntry: true, clerkFixture: 'cancel, failure, registration, return', characterTabs: true, canvasFallback: true, devlogEntries, media }));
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
