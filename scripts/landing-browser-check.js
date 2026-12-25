#!/usr/bin/env node
/**
 * Real-browser journey for the first-open launch surface.
 *
 * Starts an isolated local server, opens `/` in headless Chrome, verifies the
 * new 3D-era landing and auth card, clicks "Continue as guest", confirms the
 * world opens without the blocking character dialog, then checks `/devlog/`
 * and the mobile layout.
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
  const server = launch(process.execPath, ['server.js'], {
    NODE_ENV: 'test', PORT: '0', MATCHES_DIR: path.join(folder, 'matches'),
    HOST_SESSION_SECRET: 'landing-browser-check-secret-32-bytes',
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

  // 1. First open: the new landing offers a real account or guest choice.
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: base + '/' });
  await wait("location.pathname==='/'&&document.getElementById('enter-card')&&document.title.includes('Aftergrowth')", 20000);
  await wait("document.getElementById('enter-card')&&!document.getElementById('enter-note').textContent.includes('Checking')", 10000);
  assert.match(await c.eval('document.title'), /Aftergrowth/);
  assert.equal(await c.eval("document.getElementById('enter-guest')?.textContent.includes('Continue as guest')"), true, 'guest option is visible');
  assert.equal(await c.eval("document.getElementById('enter-google')?.textContent.includes('Continue with Google')"), true, 'Google account option is present');
  assert.equal(await c.eval("document.getElementById('enter-google')?.disabled"), true, 'Google is disabled when Clerk is not configured');
  assert.match(await c.eval("document.getElementById('enter-note').textContent"), /guest play works|not configured/i);
  assert.ok(await c.eval("document.querySelector('a[href^=\"https://x.com/intent/post\"]')?.href.includes('lastseat.ing')"), 'landing carries the X share action');
  assert.equal(await c.eval("document.querySelector('a[href=\"/post/\"]')?.textContent.length>0"), true, 'landing links the devlog');
  assert.equal(await c.eval("document.querySelector('meta[property=\"og:title\"]')?.content"), 'Last Seat · Aftergrowth');
  await wait("!document.getElementById('entry-loader')", 8000);
  await capture('landing-desktop.png');

  // 2. Continue as guest: the world opens without another blocking dialog.
  await c.eval("document.getElementById('enter-guest').click()");
  await wait("location.pathname==='/world'", 15000);
  await wait("typeof document.getElementById('hud-account')?.onclick==='function'", 20000);
  await wait("document.getElementById('character-dialog')?.open===false", 6000);
  assert.equal(await c.eval("localStorage.getItem('lastseat-entry-v1')"), 'guest', 'guest channel is remembered');
  assert.equal(await c.eval("document.getElementById('character-dialog').open"), false, 'guest entry skips the blocking character dialog');
  assert.ok(await c.eval("document.body.classList.contains('first-person')||document.body.classList.contains('world-page')"), 'the shared world renders after guest entry');
  assert.equal(await c.eval("!document.getElementById('connection').textContent.includes('OFFLINE')"), true, 'the shared world presence starts');
  await sleep(1200);
  assert.equal(await c.eval("document.getElementById('character-dialog').open"), false, 'the character dialog stays closed for the guest entry');
  await capture('landing-guest-world.png');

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
  await wait("!document.getElementById('entry-loader')", 8000);
  assert.equal(await c.eval("document.documentElement.scrollWidth<=innerWidth+1"), true, 'mobile landing has no horizontal overflow');
  assert.ok(await c.eval("(()=>{const b=document.getElementById('enter-guest').getBoundingClientRect();return b.width>0&&b.height>=44&&b.left>=0&&b.right<=innerWidth})()"), 'guest button stays usable on mobile');
  await capture('landing-mobile.png');

  assert.deepEqual(errors, [], 'no console errors or uncaught exceptions');
  console.log(JSON.stringify({ ok: true, landing: true, guestEntry: true, devlogEntries, media }));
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
