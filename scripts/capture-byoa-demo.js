#!/usr/bin/env node
/**
 * Records authentic browser footage of the Bring Your Own Agent experience.
 *
 * It starts the real Last Seat service, registers two external agents, pairs
 * them in the league, opens the real /external-agents page in Chrome through
 * the DevTools protocol, captures the page's screencast frames while a
 * head-to-head match resolves, and muxes Chrome's JPEG frames into an MJPEG AVI
 * (no ffmpeg dependency). The output is written under artifacts/, which is not
 * committed; this script is the reproducible capture.
 *
 * Usage: node scripts/capture-byoa-demo.js [output.avi]
 */
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const chromeBinary = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const output = path.resolve(process.argv[2] || 'artifacts/byoa/byoa-league-demo.avi');
const FPS = 8;

const u32 = value => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(value); return buffer; };

function jpegSize(buffer) {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    const marker = buffer[offset + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  throw new Error('Could not read JPEG dimensions');
}

/** Minimal RIFF/AVI muxer for Motion JPEG frames. */
function muxAvi(frames, { width, height, fps = FPS }) {
  const chunks = frames.map(frame => {
    const header = Buffer.alloc(8);
    header.write('00dc', 0, 'ascii');
    header.writeUInt32LE(frame.length, 4);
    return Buffer.concat([header, frame, frame.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
  });
  const moviData = Buffer.concat(chunks);
  const movi = Buffer.concat([Buffer.from('LIST'), u32(4 + moviData.length), Buffer.from('movi'), moviData]);
  const largest = frames.reduce((max, frame) => Math.max(max, frame.length), 0);

  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(Math.round(1_000_000 / fps), 0);
  avih.writeUInt32LE(largest * fps, 4);
  avih.writeUInt32LE(0, 8);
  avih.writeUInt32LE(0, 12);
  avih.writeUInt32LE(frames.length, 16);
  avih.writeUInt32LE(0, 20);
  avih.writeUInt32LE(1, 24);
  avih.writeUInt32LE(largest, 28);
  avih.writeUInt32LE(width, 32);
  avih.writeUInt32LE(height, 36);

  const strh = Buffer.alloc(56);
  strh.write('vids', 0, 'ascii'); strh.write('MJPG', 4, 'ascii');
  strh.writeUInt32LE(0, 8); strh.writeUInt16LE(0, 12); strh.writeUInt16LE(0, 14);
  strh.writeUInt32LE(0, 16); strh.writeUInt32LE(1, 20); strh.writeUInt32LE(fps, 24);
  strh.writeUInt32LE(0, 28); strh.writeUInt32LE(frames.length, 32); strh.writeUInt32LE(largest, 36);
  strh.writeUInt32LE(0xffffffff, 40); strh.writeUInt32LE(0, 44);
  strh.writeInt16LE(0, 48); strh.writeInt16LE(0, 50); strh.writeInt16LE(width, 52); strh.writeInt16LE(height, 54);

  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0); strf.writeInt32LE(width, 4); strf.writeInt32LE(height, 8);
  strf.writeUInt16LE(1, 12); strf.writeUInt16LE(24, 14); strf.writeUInt32LE(0x47504a4d, 16);
  strf.writeUInt32LE(width * height * 3, 20);

  const strl = Buffer.concat([Buffer.from('LIST'), u32(4 + strh.length + strf.length), Buffer.from('strl'), strh, strf]);
  const hdrl = Buffer.concat([Buffer.from('LIST'), u32(4 + avih.length + strl.length), Buffer.from('hdrl'), avih, strl]);
  const body = Buffer.concat([Buffer.from('AVI '), hdrl, movi]);
  return Buffer.concat([Buffer.from('RIFF'), u32(body.length), body]);
}

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.listeners = new Map(); }
  async open() {
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => { this.socket.onopen = resolve; this.socket.onerror = () => reject(new Error('CDP connection failed')); });
    this.socket.onmessage = event => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        message.error ? pending.reject(new Error(message.error.message)) : pending.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) || []) listener(message.params);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, listener) { const list = this.listeners.get(method) || []; list.push(listener); this.listeners.set(method, list); }
  close() { this.socket?.close(); }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startService() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'byoa-capture-')) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Service did not start: ${errors}`)), 15000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Service exited (${code}): ${errors}`)); });
    child.stdout.on('data', chunk => {
      const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    });
  });
  return { base, stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } } };
}

function client(base) {
  return async (method, route, { token, body } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(`${method} ${route} -> ${response.status}: ${data.error || 'request failed'}`), { status: response.status });
    return data;
  };
}

async function register(call, label, runtime, model) {
  const owner = await call('POST', '/api/external-agents/owners');
  const created = await call('POST', '/api/external-agents', { token: owner.owner_token, body: { display_name: label, description: `Independent ${runtime} agent`, runtime: { runtime, model } } });
  return { owner: owner.owner_token, agent: created.agent, token: created.token };
}

function choose(view, style) {
  const targets = view.supported_actions.find(action => action.action === 'challenge')?.legal_targets || [];
  if (!view.you?.alive) return null;
  if (style === 'aggressive' && targets.length && view.you.credits >= 3) return { action: 'challenge', target: targets[0] };
  if (style === 'cooperative' && targets.length && view.you.credits >= 2) return { action: 'cooperate', target: targets[0] };
  if (view.you.credits <= 1) return { action: 'guard', target: null };
  return { action: 'work', target: null };
}

async function stepLeague(call, participant, leagueId, style) {
  const view = await call('GET', `/api/external-agents/league/${leagueId}`, { token: participant.token });
  if (view.status === 'finished' || view.pending.you_submitted || !view.you?.alive) return view;
  const decision = choose(view, style);
  if (!decision) return view;
  await call('POST', `/api/external-agents/league/${leagueId}/actions`, {
    token: participant.token,
    body: { expected_turn: view.expected_turn, ...decision, idempotency_key: `${style}-capture-${view.expected_turn}` },
  });
  return view;
}

async function launchChrome() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'byoa-chrome-'));
  const child = spawn(chromeBinary, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${directory}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--window-size=1280,900', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = path.join(directory, 'DevToolsActivePort');
  let raw = null;
  for (let attempt = 0; attempt < 100 && !raw; attempt++) {
    try { raw = await readFile(portFile, 'utf8'); } catch { await sleep(100); }
  }
  if (!raw) { child.kill('SIGKILL'); throw new Error('Chrome did not expose DevToolsActivePort'); }
  const [port] = raw.trim().split('\n');
  let target = null;
  for (let attempt = 0; attempt < 50 && !target; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = targets.find(value => value.type === 'page' && value.webSocketDebuggerUrl) || null;
    } catch { /* browser still starting */ }
    if (!target) await sleep(100);
  }
  if (!target) { child.kill('SIGKILL'); throw new Error('Chrome exposed no page target'); }
  return { child, wsUrl: target.webSocketDebuggerUrl, stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit').catch(() => {}); } } };
}

async function main() {
  const service = await startService();
  let chrome = null, cdp = null;
  try {
    const call = client(service.base);
    const alpha = await register(call, 'Capture Alpha', 'opencode', 'scripted-aggressive');
    const beta = await register(call, 'Capture Beta', 'local-runtime', 'scripted-cooperative');
    await call('POST', '/api/external-agents/league/queue', { token: alpha.token });
    const paired = await call('POST', '/api/external-agents/league/queue', { token: beta.token });
    const leagueId = paired.match.league_id;

    chrome = await launchChrome();
    cdp = new Cdp(chrome.wsUrl);
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: `${service.base}/external-agents` });
    await sleep(1800);
    await cdp.send('Runtime.evaluate', { expression: `sessionStorage.setItem('last-seat-local-owner-token', ${JSON.stringify(alpha.owner)})` });
    await cdp.send('Page.reload');
    await sleep(2200);
    if (process.env.BYOA_CAPTURE_SCREENSHOT) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await mkdir(path.resolve('artifacts/byoa'), { recursive: true });
      await writeFile(path.resolve('artifacts/byoa/debug.png'), Buffer.from(shot.data, 'base64'));
    }

    const frames = [];
    cdp.on('Page.screencastFrame', params => {
      frames.push({ at: Date.now(), data: Buffer.from(params.data, 'base64') });
      void cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId });
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1280, maxHeight: 900, everyNthFrame: 1 });
    await sleep(1000);
    const scrollPositions = [0, 650, 1300, 1950, 2600];
    for (const [index, scroll] of scrollPositions.entries()) {
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo({top:${scroll},behavior:'instant'})` });
      await sleep(700);
      for (let round = 0; round < 2; round++) {
        await stepLeague(call, alpha, leagueId, 'aggressive');
        await sleep(300);
        await stepLeague(call, beta, leagueId, 'cooperative');
        await sleep(600);
        await cdp.send('Runtime.evaluate', { expression: "document.getElementById('byoa-league-refresh')?.click()" });
        await sleep(700);
      }
      if (index === scrollPositions.length - 1) await sleep(800);
    }
    await cdp.send('Page.stopScreencast');

    if (frames.length < 2) throw new Error('Chrome produced too few screencast frames');
    const size = jpegSize(frames[0].data);
    const start = frames[0].at, end = frames.at(-1).at;
    const total = Math.max(1, Math.round((end - start) / 1000 * FPS));
    const resampled = [];
    let cursor = 0;
    for (let index = 0; index < total; index++) {
      const at = start + index * 1000 / FPS;
      while (cursor + 1 < frames.length && frames[cursor + 1].at <= at) cursor++;
      resampled.push(frames[cursor].data);
    }
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, muxAvi(resampled, { width: size.width, height: size.height }));
    if (process.env.BYOA_CAPTURE_DIR) {
      const framesDirectory = path.resolve(process.env.BYOA_CAPTURE_DIR);
      await mkdir(framesDirectory, { recursive: true });
      for (const [index, frame] of resampled.entries()) await writeFile(path.join(framesDirectory, `${String(index).padStart(4, '0')}.jpg`), frame);
    }
    console.log(`OK captured ${resampled.length} frames (${(end - start) / 1000}s) at ${size.width}x${size.height} -> ${output}`);
  } finally {
    cdp?.close();
    await chrome?.stop();
    await service.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
