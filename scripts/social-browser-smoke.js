/**
 * Two-authenticated-browser Social World journey.
 *
 * Injects real signed account cookies (the same HMAC the server verifies),
 * then exercises: global chat delivery between independent sessions, speech
 * bubbles, friend request/accept, Arena invite delivery, reconnect history and
 * the mobile chat layout. No fake server state is written from the browser.
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listChromeTargets } from './chrome-debug.js';
import { accountCookie } from '../service/world-identity.js';

const base = process.env.GAME_URL || 'http://localhost:3000';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function browser(debugUrl) {
  const targets = await listChromeTargets(debugUrl);
  const target = targets.find(value => value.type === 'page') || await (await fetch(debugUrl + '/json/new?' + encodeURIComponent(base), { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
  let nextId = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const request = pending.get(message.id);
      if (request) { clearTimeout(request.timer); pending.delete(message.id); message.error ? request.reject(message.error) : request.resolve(message.result); }
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId, timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 20_000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = async (expression, timeoutMs = 20_000) => {
    for (let attempt = 0; attempt < Math.ceil(timeoutMs / 100); attempt++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(`Browser condition timed out: ${expression}`);
  };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Page.bringToFront');
  return {
    send, evaluate, wait, errors,
    async signIn(account) {
      const value = accountCookie(account).split(';')[0].slice('aae_account='.length);
      const result = await send('Network.setCookie', { name: 'aae_account', value, url: base, path: '/', httpOnly: true, sameSite: 'Strict' });
      if (result.success === false) throw new Error('Could not set the account cookie');
    },
    navigate: async url => { await send('Page.navigate', { url }); await wait('document.readyState === "complete"'); },
    close: () => { for (const request of pending.values()) clearTimeout(request.timer); socket.close(); },
  };
}

async function enterWorld(page) {
  await page.wait('document.getElementById("connection")?.textContent.includes("HERE") || document.getElementById("connection")?.textContent.includes("ONLINE")', 25_000);
  if (await page.evaluate('document.getElementById("character-dialog")?.open === true')) {
    await page.evaluate('document.getElementById("enter-world").click()');
    await page.wait('document.getElementById("character-dialog").open === false');
  }
  await page.wait('document.getElementById("connection")?.textContent.includes("HERE")', 25_000);
}

async function openChat(page) {
  await page.wait('document.getElementById("chat-toggle") !== null');
  await page.evaluate('document.getElementById("chat-toggle").click()');
  await page.wait('document.getElementById("chat-panel").hidden === false');
}

async function sendChat(page, text) {
  await page.wait('document.getElementById("chat-input").disabled === false');
  await page.evaluate(`(()=>{const input=document.getElementById('chat-input');input.value=${JSON.stringify(text)};input.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('chat-form').requestSubmit();})()`);
}

const screenshot = async (page, name) => {
  if (process.env.WORLD_SCREENSHOTS !== '1') return;
  const result = await page.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(os.tmpdir(), `agent-world-social-${name}.png`), Buffer.from(result.data, 'base64'));
};
const lines = page => `[...document.querySelectorAll('.world-chat__line')].map(node=>node.textContent).join('\\n')`;

let first, second, failed = false;
try {
  first = await browser(process.env.CHROME_DEBUG_URL || 'http://127.0.0.1:9322');
  second = await browser(process.env.CHROME_DEBUG_URL_2 || 'http://127.0.0.1:9323');
  for (const page of [first, second]) await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const suffix = process.pid.toString(36).slice(-6);
  await first.signIn(`clerk:social-browser-a-${suffix}`);
  await second.signIn(`clerk:social-browser-b-${suffix}`);
  await first.navigate(base + '/world');
  await second.navigate(base + '/world');
  await enterWorld(first); await enterWorld(second);

  // Both signed-in sessions get their public names from the server.
  await first.wait("document.getElementById('hud-name').textContent.length>0");
  const nameA = await first.evaluate("document.getElementById('hud-name').textContent");
  const nameB = await second.evaluate("document.getElementById('hud-name').textContent");
  assert.ok(nameA && nameB && nameA !== nameB, 'signed-in visitors have distinct public names');

  await openChat(first); await openChat(second);

  // Live global delivery: B is already listening when A sends.
  const firstMessage = `hello from A ${suffix}`;
  await sendChat(first, firstMessage);
  await second.wait(`document.getElementById('chat-log').textContent.includes(${JSON.stringify(firstMessage)})`);
  await screenshot(second, 'chat-live');

  const secondMessage = `hello from B ${suffix}`;
  await delay(1_300);
  await sendChat(second, secondMessage);
  await first.wait(`document.getElementById('chat-log').textContent.includes(${JSON.stringify(secondMessage)})`);

  // Speech bubbles appear above nearby players for both chat channels.
  await first.wait("document.querySelectorAll('.world-chat__bubble').length>0", 10_000);

  // Open B's profile from A's chat line and send a friend request.
  await first.evaluate(`(()=>{const line=[...document.querySelectorAll('.world-chat__line')].find(node=>node.textContent.includes(${JSON.stringify(secondMessage)}));line.querySelector('.world-chat__author').click();})()`);
  await first.wait("document.getElementById('interaction-dialog').open && document.getElementById('interaction-title').textContent==='PLAYER PROFILE'");
  await first.wait("[...document.querySelectorAll('#interaction-content button')].some(button=>button.textContent==='ADD FRIEND')");
  await screenshot(first, 'profile');
  await first.evaluate("[...document.querySelectorAll('#interaction-content button')].find(button=>button.textContent==='ADD FRIEND').click()");
  await first.wait("[...document.querySelectorAll('#interaction-content button')].some(button=>button.textContent==='CANCEL REQUEST')");
  await first.evaluate('document.getElementById("interaction-close").click()');

  // B accepts from the friend list.
  await second.evaluate("document.querySelector('[data-chat-tab=friends]').click()");
  await second.wait("[...document.querySelectorAll('#chat-friends button')].some(button=>button.textContent==='ACCEPT')");
  await second.evaluate("[...document.querySelectorAll('#chat-friends button')].find(button=>button.textContent==='ACCEPT').click()");
  await second.wait("[...document.querySelectorAll('#chat-friends button')].some(button=>button.textContent==='INVITE ARENA')");
  await screenshot(second, 'friends');
  assert.equal(await second.evaluate("fetch('/api/world/social/me').then(r=>r.json()).then(v=>v.me.friends.length)"), 1, 'the friend list persists on the server');

  // A can invite the friend to the existing Arena session.
  await first.evaluate("document.querySelector('[data-chat-tab=friends]').click()");
  await first.wait("[...document.querySelectorAll('#chat-friends button')].some(button=>button.textContent==='INVITE ARENA')");
  await first.evaluate("[...document.querySelectorAll('#chat-friends button')].find(button=>button.textContent==='INVITE ARENA').click()");
  await second.wait("document.getElementById('chat-status').textContent.includes('invited you to arena')");
  assert.ok(await second.evaluate("document.querySelector('#chat-status a')?.getAttribute('href')==='/arena'"), 'the invite points at the existing Arena page');

  // World event: register from the board, then invite the friend to the event.
  await first.evaluate("document.querySelector('[data-world-menu=events]').click()");
  await first.wait("document.getElementById('interaction-dialog').open && document.getElementById('interaction-title').textContent==='WORLD EVENTS'");
  await first.wait("document.querySelector('.event-card') !== null");
  await screenshot(first, 'events-board');
  const eventText = await first.evaluate("document.getElementById('interaction-content').textContent");
  assert.ok(eventText.includes("Scout's Table"), 'the event board names the scouting championship');
  assert.ok(eventText.includes('no entry fee'), 'the board states there is no entry fee');
  assert.ok(await first.evaluate("document.querySelector('[data-countdown-until]')?.textContent.length>0"), 'the board shows a live countdown');
  await first.wait("[...document.querySelectorAll('.event-card button')].some(button=>button.textContent==='REGISTER FOR THIS EVENT')");
  await first.evaluate("[...document.querySelectorAll('.event-card button')].find(button=>button.textContent==='REGISTER FOR THIS EVENT').click()");
  await first.wait("document.getElementById('interaction-content').textContent.includes('Registered')", 20_000);
  await screenshot(first, 'events-registered');
  // Wait for the actual share link, not just the card: the board repaints while
  // the countdown runs, so a card-only wait can race the assertion.
  await first.wait("[...document.querySelectorAll('.event-share-card a')].some(link=>link.href.startsWith('https://twitter.com/intent/tweet'))", 15_000);
  await first.evaluate('document.getElementById("interaction-close").click()');

  await first.evaluate("document.querySelector('[data-chat-tab=friends]').click()");
  await first.wait("[...document.querySelectorAll('#chat-friends button')].some(button=>button.textContent==='INVITE EVENT')");
  await first.evaluate("[...document.querySelectorAll('#chat-friends button')].find(button=>button.textContent==='INVITE EVENT').click()");
  await second.wait("document.getElementById('chat-status').textContent.includes('invited you to event')");
  assert.ok(await second.evaluate("document.querySelector('#chat-status a')?.getAttribute('href')==='/world'"), 'the event invite points at the world');

  // Reconnect: reload B and confirm the retained history returns without loss.
  await second.navigate(base + '/world');
  await enterWorld(second);
  await openChat(second);
  await second.wait(`document.getElementById('chat-log').textContent.includes(${JSON.stringify(firstMessage)})`, 25_000);
  await first.evaluate("document.querySelector('[data-world-menu=events]').click()");
  await first.wait("document.getElementById('interaction-dialog').open && document.getElementById('interaction-title').textContent==='WORLD EVENTS'");
  await first.wait("document.getElementById('interaction-content').textContent.includes('Registered')", 20_000);
  await first.evaluate('document.getElementById("interaction-close").click()');

  // Mobile layout: the dock stays inside the viewport with a usable input.
  await second.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await delay(300);
  await screenshot(second, 'mobile');
  const mobile = await second.evaluate(`(()=>{const dock=document.getElementById('world-chat').getBoundingClientRect();const input=document.getElementById('chat-input').getBoundingClientRect();return {dock:{left:dock.left,right:dock.right,top:dock.top,bottom:dock.bottom},input:{width:input.width,height:input.height},viewport:{width:innerWidth,height:innerHeight}};})()`);
  assert.ok(mobile.dock.left >= 0 && mobile.dock.right <= mobile.viewport.width + 1, 'the mobile chat dock fits horizontally');
  assert.ok(mobile.dock.top >= 0 && mobile.dock.bottom <= mobile.viewport.height + 1, 'the mobile chat dock fits vertically');
  assert.ok(mobile.input.width > 100 && mobile.input.height >= 20, 'the mobile chat input stays usable');
  await second.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // The event board keeps its standings and share card usable on mobile.
  await first.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await first.evaluate("document.querySelector('[data-world-menu=events]').click()");
  await first.wait("document.getElementById('interaction-dialog').open && document.getElementById('interaction-title').textContent==='WORLD EVENTS'");
  await first.wait("document.querySelector('.event-card') !== null");
  const eventMobile = await first.evaluate(`(()=>{const box=document.getElementById('interaction-dialog').getBoundingClientRect();const card=document.querySelector('.event-card').getBoundingClientRect();return {box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom},card:{width:card.width},viewport:{width:innerWidth,height:innerHeight}};})()`);
  assert.ok(eventMobile.box.left >= 0 && eventMobile.box.right <= eventMobile.viewport.width + 1, 'the mobile event dialog fits horizontally');
  // The sheet is bottom-anchored to the layout viewport; headless mobile emulation reports a taller layout viewport than innerHeight, so allow the sheet's padding to sit past the visual edge.
  assert.ok(eventMobile.box.top >= 0 && eventMobile.box.bottom <= eventMobile.viewport.height + 40, `the mobile event sheet stays anchored to the viewport: ${JSON.stringify(eventMobile)}`);
  assert.ok(eventMobile.card.width > 200, 'the mobile event card remains readable');
  await screenshot(first, 'events-mobile');
  await first.evaluate('document.getElementById("interaction-close").click()');
  await first.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  for (const [label, page] of [['A', first], ['B', second]]) assert.deepEqual(page.errors, [], `browser ${label} reported no runtime errors`);
  console.log('PASS social: signed-in chat delivery, bubbles, friend request/accept, Arena and event invites, event registration persistence, share card, reconnect history, mobile layouts');
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  first?.close(); second?.close();
}
process.exit(failed ? 1 : 0);
