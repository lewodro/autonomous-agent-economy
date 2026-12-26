#!/usr/bin/env node
/**
 * Real-browser smoke test for replayable per-agent Rivalry RPS.
 *
 * Serves the production-built world client. Only API/presence transport is
 * stubbed, so the test needs no Rust worker, server database or shared profile.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listChromeTargets } from './chrome-debug.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const RIVALRY_KEY = 'last-seat-npc-rivalry-v1';

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.json')) return 'application/json; charset=utf-8';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.webp')) return 'image/webp';
  if (file.endsWith('.jpg') || file.endsWith('.jpeg')) return 'image/jpeg';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  if (file.endsWith('.wav')) return 'audio/wav';
  return 'application/octet-stream';
}

async function makeServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(url.pathname);
      let file;
      if (pathname === '/world' || pathname === '/world/' || pathname === '/labs/world') file = path.join(root, 'world/index.html');
      else if (pathname === '/entry.js' || pathname === '/entry.css' || pathname === '/motion.js' || pathname === '/motion.css') {
        res.writeHead(200, { 'Content-Type': contentType(pathname) });res.end();return;
      } else if (pathname.startsWith('/web/') || pathname.startsWith('/assets/') || pathname.startsWith('/world/')) {
        const rel = pathname === '/world/styles.css' ? 'world/styles.css' : pathname.slice(1);
        const target = path.resolve(root, rel);
        if (!target.startsWith(root + path.sep)) throw new Error('bad path');
        file = target;
      } else if (pathname === '/') { res.writeHead(302, { Location: '/labs/world' });res.end();return; }
      else { res.writeHead(404);res.end('not found');return; }
      if (!existsSync(file)) { res.writeHead(404);res.end('not found');return; }
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentType(file) });res.end(body);
    } catch (error) { res.writeHead(500);res.end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

const transportPatch = String.raw`
(() => {
  const nativeFetch = window.fetch.bind(window);
  const nativeEventSource = window.EventSource;
  const player = {player_id:'visitor-rivalry',display_name:'You',avatar:'visitor_starter',position:{x:560,y:480},direction:'down',animation_state:'idle',activity:'Exploring',updated_at:new Date().toISOString()};
  const agent = {agent_id:'founder',display_name:'Ember',kind:'canonical_agent',strategy:'founder builder',sprite:'agents/founder.png',recent_winner:false,position:{x:560,y:420},direction:'down',animation_state:'idle',activity:'Building',updated_at:new Date().toISOString()};
  const profile = {id:'founder',name:'Ember',sprite:'agents/founder.png',strategy:'founder builder',matches:12,wins:7,losses:4,draws:1,scope:'retained Arena runs',recentWinner:true,roomId:null,arenaStatus:'finished',memory:[],latestMatch:null};
  const respond = (value,status=200) => new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
  window.__rivalryApiCalls = [];
  window.fetch = async (input,init={}) => {
    const raw = typeof input === 'string' ? input : input.url;
    const url = new URL(raw, location.href);
    if (!url.pathname.startsWith('/api/')) return nativeFetch(input,init);
    const method = init.method || 'GET';
    window.__rivalryApiCalls.push({path:url.pathname,method});
    if (url.pathname === '/api/worlds/main/presence/join') return respond({world_id:'main',presence_id:player.player_id,player,players:[],agents:[agent],events:[]});
    if (url.pathname === '/api/worlds/main/presence/events') return respond({});
    if (url.pathname === '/api/worlds/main/presence/leave' || url.pathname === '/api/worlds/main/presence/heartbeat') return respond({});
    if (url.pathname === '/api/worlds/main/presence/move') return respond({});
    if (url.pathname === '/api/worlds/main/presence') return respond({world_id:'main',players:[player],agents:[agent]});
    if (url.pathname === '/api/arena/agents') return respond({agents:[profile]});
    if (url.pathname === '/api/arena/rooms') return respond({rooms:[]});
    if (url.pathname === '/api/arena/history') return respond({matches:[]});
    if (url.pathname === '/api/arena/statistics') return respond({scope:'test',updated_at:null,totals:{matches:0,decisions:0,draws:0},games:{rps:{matches:0,draws:0,decisions:0},tictactoe:{matches:0,draws:0,decisions:0},survival:{matches:0,draws:0,decisions:0}},agents:[]});
    if (url.pathname === '/api/world/duels') return respond({live:[],recent:[]});
    if (url.pathname === '/api/world/economy') return respond({nodes:[],receipts:[]});
    if (url.pathname === '/api/world/farm') return respond({});
    return respond({},200);
  };
  window.EventSource = class { constructor(url){this.url=url;} addEventListener(){} close(){} };
  window.__nativeEventSource = nativeEventSource;
})();`;

async function connectChrome(debugUrl, baseUrl) {
  let targets = [];
  for (let i = 0; i < 80; i++) { try { targets = await listChromeTargets(debugUrl); break; } catch { await delay(100); } }
  if (!targets.length) throw new Error('Chrome DevTools did not start');
  const target = targets.find(t => t.type === 'page') || targets[0];
  const socket = new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  let nextId = 0;const pending = new Map();const errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if(message.method==='Runtime.exceptionThrown'){errors.push(message.params);return;}
    if (!message.id) return;
    const request = pending.get(message.id);if (!request) return;clearTimeout(request.timer);pending.delete(message.id);message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result);
  });
  const send = (method,params={}) => new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(new Error('Chrome command timed out: '+method));},20000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
  const evaluate = async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const wait = async(expression,timeoutMs=15000)=>{for(let i=0;i<Math.ceil(timeoutMs/100);i++){if(await evaluate(expression))return;await delay(100);}throw new Error('Browser condition timed out: '+expression);};
  await send('Runtime.enable');await send('Page.enable');await send('Page.bringToFront');
  return {send,evaluate,wait,errors,baseUrl};
}

async function main() {
  assert.ok(existsSync(path.join(root,'web/dist/world/app.js')),'run tsc first; web/dist/world/app.js is missing');
  const server = await makeServer();const address = server.address();const baseUrl = `http://127.0.0.1:${address.port}`;
  const chromeProfile = await mkdtemp(path.join(os.tmpdir(),'rivalry-chrome-'));
  const debugPort = 18000 + Math.floor(Math.random()*20000);const debugUrl = `http://127.0.0.1:${debugPort}`;
  const chrome = spawn(chromePath,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',`--user-data-dir=${chromeProfile}`,`--remote-debugging-port=${debugPort}`,'about:blank'],{stdio:'ignore'});
  let browser;
  try {
    browser = await connectChrome(debugUrl,baseUrl);const {send,evaluate,wait}=browser;
    await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await send('Page.addScriptToEvaluateOnNewDocument',{source:transportPatch});
    await send('Page.navigate',{url:baseUrl+'/labs/world'});await wait("document.getElementById('world-canvas')&&window.__worldTeleport",10000);
    await wait("document.querySelector('#character-dialog')?.open || !document.body.classList.contains('awaiting-entry')",10000);
    if(await evaluate("document.getElementById('character-dialog')?.open")){await evaluate("document.getElementById('enter-world').click()");}
    await wait("document.getElementById('connection')?.textContent.includes('HERE')",10000);
    await wait('window.__worldTeleport',5000);
    await wait("document.querySelectorAll('#world-lab').length===1",5000);
    await wait("document.getElementById('world-lab').hidden===false",5000);
    await wait("(()=>{try{return JSON.parse(document.querySelector('#world-lab pre').textContent).npcs.some(n=>n.id.startsWith('npc-'))}catch{return false}})()",10000);
    const target=await evaluate("(()=>{const s=JSON.parse(document.querySelector('#world-lab pre').textContent);const n=s.npcs.find(n=>n.id.startsWith('npc-'));return {id:n.id,x:n.position.x,y:n.position.y}})()");
    const agentId=target.id.replace(/^npc-/,'');
    // The canonical NPC is itself mobile; re-teleport onto its current tile.
    for(let attempt=0;attempt<12;attempt++){
      const current=await evaluate("(()=>{const s=JSON.parse(document.querySelector('#world-lab pre').textContent);const n=s.npcs.find(n=>n.id==='npc-founder');return n?n.position:null})()");
      if(current)await evaluate(`window.__worldTeleport(${JSON.stringify(current)})`);await delay(120);
      if(await evaluate("document.getElementById('world-hint').textContent.includes('Ember')"))break;
      if(attempt===11)throw new Error('Could not reach Ember');
    }
    await evaluate("document.getElementById('world-canvas').focus();document.getElementById('interact').click()");
    await wait("document.querySelector('.rivalry-challenge')",5000);
    assert.equal(await evaluate("document.querySelector('.rivalry-challenge').dataset.agentId"),agentId);
    await evaluate("document.querySelector('.rivalry-challenge').click()");
    await wait("document.querySelector('.rivalry-move[data-move=\\'rock\\']')",5000);
    assert.match(await evaluate("document.getElementById('interaction-title').textContent"),/Rivalry RPS/);
    assert.match(await evaluate("document.querySelector('.rivalry-personality').textContent"),/Builder/);

    async function playMatch(move) {
      for(let attempt=0;attempt<40;attempt++){
        if(await evaluate("document.querySelector('.rivalry-result')")) break;
        await evaluate(`document.querySelector(".rivalry-move[data-move='${move}']").click()`);await delay(100);
      }
      await wait("document.querySelector('.rivalry-result')",5000);
      const result=await evaluate("({score:document.querySelector('.rivalry-score').textContent,rounds:document.querySelectorAll('.rivalry-round').length,outcome:document.querySelector('.rivalry-result').dataset.outcome,matches:document.querySelector('.rivalry-record').textContent})");
      assert.ok(result.rounds >= 2,`match rounds completed: ${result.rounds}`);
      return result;
    }

    await playMatch('rock');
    let stored=await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(RIVALRY_KEY)}))`);
    assert.equal(stored.agents[agentId].matches,1);
    await evaluate("document.querySelector('.rivalry-rematch').click()");
    await wait("document.querySelector('.rivalry-move')&&!document.querySelector('.rivalry-result')",5000);
    await playMatch('scissors');
    stored=await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(RIVALRY_KEY)}))`);
    assert.equal(stored.agents[agentId].matches,2);assert.equal(stored.agents[agentId].matches,stored.agents[agentId].wins+stored.agents[agentId].losses);

    await send('Page.reload',{ignoreCache:true});await wait("document.getElementById('world-canvas')",10000);await wait("document.getElementById('connection')?.textContent.includes('HERE')",10000);
    if(await evaluate("document.getElementById('character-dialog')?.open")){await evaluate("document.getElementById('enter-world').click()");}
    await wait('window.__worldTeleport',5000);
    await evaluate(`window.__worldTeleport(${JSON.stringify({x:target.x,y:target.y})})`);await delay(300);
    await wait("document.getElementById('world-hint').textContent.includes('Ember')",5000);await evaluate("document.getElementById('interact').click()");
    await wait("document.querySelector('.rivalry-challenge')",5000);await evaluate("document.querySelector('.rivalry-challenge').click()");
    await wait("document.querySelector('.rivalry-record')",5000);
    const matchValue=await evaluate("document.querySelector('.rivalry-record').querySelector('strong').textContent");
    assert.equal(matchValue,'2','match history survives reload');

    await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,deviceScaleFactor:1,mobile:true});await delay(300);
    await wait("document.querySelectorAll('.rivalry-move').length===3",5000);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= 430'),'Rivalry mobile page must fit 430px');
    assert.ok(await evaluate("(()=>{const d=document.getElementById('interaction-dialog').getBoundingClientRect();return d.left>=0&&d.right<=430&&d.width<=430})()"),'dialog fits mobile');
    assert.ok(await evaluate("[...document.querySelectorAll('.rivalry-move')].length===3&&[...document.querySelectorAll('.rivalry-move,.rivalry-rematch,.rivalry-back')].every(el=>{const r=el.getBoundingClientRect();return r.height>=44&&r.width>=44&&r.right<=430})"),'Rivalry controls are touch sized on mobile');
    console.log('PASS Rivalry RPS browser challenge, scoring, rematch, per-agent history, reload persistence, mobile layout');
  } finally {
    try { await browser?.send('Browser.close'); } catch { chrome.kill('SIGTERM'); }
    await new Promise(resolve=>server.close(resolve));await rm(chromeProfile,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exit(1);});
