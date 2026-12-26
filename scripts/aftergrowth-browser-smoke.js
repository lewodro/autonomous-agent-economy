#!/usr/bin/env node
// Real guest browser sessions + authenticated scripted MCP client, isolated local service.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {muxAvi,jpegSize} from './mjpeg-avi.js';
import {createInterface} from 'node:readline';
import {CAFE,CITY_WALLS,BODY_RADIUS,cityBlocked} from '../web/dist/world/aftergrowth/navigation.js';
import {collides} from '../web/dist/world/map.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const folder=await mkdtemp(path.join(os.tmpdir(),'aftergrowth-browser-'));
const media=process.env.AFTERGROWTH_MEDIA_DIR||path.join(folder,'media');
await mkdir(media,{recursive:true});
const tracked=[];const errors=[];const results={scriptedClients:true,media,checks:[]};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function launch(cmd,args,env={}){
 const child=spawn(cmd,args,{cwd:root,env:{...process.env,...env},stdio:['pipe','pipe','pipe']});tracked.push(child);
 let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>output=(output+b).slice(-15000));child.output=()=>output;return child;
}
async function until(fn,label,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){const v=await fn();if(v)return v;await sleep(100);}throw Error('Timed out: '+label);}
class CDP{
 constructor(url){this.url=url;this.next=0;this.pending=new Map();this.frames=[];}
 async open(){this.ws=new WebSocket(this.url);await new Promise((r,j)=>{this.ws.onopen=r;this.ws.onerror=j;});this.ws.onmessage=async e=>{
  const m=JSON.parse(String(e.data));if(m.id){const p=this.pending.get(m.id);this.pending.delete(m.id);if(p){clearTimeout(p.timer);m.error?p.reject(m.error):p.resolve(m.result);}}
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);
  if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error'){const message=m.params.args.map(a=>a.value??a.description??'').join(' ');if(/THREE\.WebGLProgram|Shader Error|VALIDATE_STATUS/.test(message))errors.push({shaderError:message});}
  if(m.method==='Page.screencastFrame'){if(this.frames.length<400)this.frames.push(Buffer.from(m.params.data,'base64'));void this.send('Page.screencastFrameAck',{sessionId:m.params.sessionId});}
 };return this;}
 send(method,params={}){return new Promise((resolve,reject)=>{const id=++this.next;const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout '+method));},45000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
 async eval(expression){const v=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw Error(JSON.stringify(v.exceptionDetails));return v.result.value;}
 async movie(name){await this.send('Page.stopScreencast');if(this.frames.length){const size=jpegSize(this.frames[0]);await writeFile(path.join(media,name+'.avi'),muxAvi(this.frames,{...size,fps:8}));this.frames=[];}}
 async snapshot(){return this.eval('window.__lastSeatGraphics');}
 async shot(name){const r=await this.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(media,name+'.png'),Buffer.from(r.data,'base64'));}
 close(){this.ws.close();}
}
let sharedBrowser=null,debugPort=null;
async function browser(name,width=Number(process.env.AFTERGROWTH_TEST_WIDTH||1280),height=Number(process.env.AFTERGROWTH_TEST_HEIGHT||720),mobile=false){
 if(!sharedBrowser){
  const profile=path.join(folder,'chrome');const bin=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/usr/bin/google-chrome');
  launch(bin,['--headless=new',...(process.platform==='linux'?['--enable-unsafe-swiftshader']:[]),'--no-sandbox','--disable-extensions','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank']);
  debugPort=await until(async()=>{try{return (await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}catch{return null;}},'Chrome');
  const version=await(await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  sharedBrowser=await new CDP(version.webSocketDebuggerUrl).open();
 }
 const {browserContextId}=await sharedBrowser.send('Target.createBrowserContext');
 const {targetId}=await sharedBrowser.send('Target.createTarget',{url:'about:blank',browserContextId});
 const page=await until(async()=>{const pages=await(await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();return pages.find(p=>p.id===targetId);},'isolated context '+name);
 const c=await new CDP(page.webSocketDebuggerUrl).open();
 let disposed=false;c.dispose=async()=>{if(disposed)return;disposed=true;c.close();await sharedBrowser.send('Target.disposeBrowserContext',{browserContextId});};
 await c.send('Runtime.enable');await c.send('Page.enable');await c.send('Page.bringToFront');
 await c.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
 if(mobile){await c.send('Emulation.setTouchEmulationEnabled',{enabled:true});await c.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'pointer',value:'coarse'}]});}
 return c;
}
async function ready(c,base,quality='low'){
 // Explicit city: software-rendered CI legitimately reports a major
 // performance caveat, which the default path falls back on. The default
 // selection rules are unit-tested separately in world-view-selection.test.js.
 await c.send('Page.navigate',{url:base+'/world?view=city&diagnostics=1&quality='+quality});
 await until(()=>c.eval("document.getElementById('character-dialog')?.open"),'entry choice');
 await c.eval("document.getElementById('enter-world').click()");
 await until(async()=>{const play=await c.eval("document.getElementById('city-play')&&!document.getElementById('city-play').hidden");if(play)await c.eval("document.getElementById('city-play').click()");const snap=await c.snapshot();return snap?.ready;},'city renderer');
 await c.eval("document.getElementById('skip-sip').click();document.getElementById('world-canvas').focus()");
 await until(()=>c.eval("document.getElementById('connection')?.textContent.includes('ONLINE')"),'real presence');
}
async function key(c,key,code,type='keyDown'){return c.send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:key.length===1?key.toUpperCase().charCodeAt(0):16});}
// A bounded grid search uses the actual contributor collision functions. Only
// keyboard events move the guest; no teleport or client state mutation is used.
function route(start,goal,radius=10){
 const step=8,queue=[{...start,parent:-1}],seen=new Set();let found=-1;
 for(let i=0;i<queue.length;i++){
  const p=queue[i];if(Math.hypot(p.x-goal.x,p.y-goal.y)<=radius){found=i;break;}
  for(const [dx,dy]of [[0,-step],[-step,0],[step,0],[0,step]]){
   const q={x:p.x+dx,y:p.y+dy,parent:i},k=q.x+','+q.y;
   if(seen.has(k)||q.x<250||q.x>1250||q.y< -750||q.y>1000)continue;seen.add(k);
   if(!cityBlocked(q)&&!collides(q,CITY_WALLS,BODY_RADIUS))queue.push(q);
  }
 }
 assert.ok(found>=0,'a real collision-safe keyboard route exists');const nodes=[];
 for(let at=found;queue[at].parent!==-1;at=queue[at].parent)nodes.push(queue[at]);nodes.reverse();
 const compressed=[];let direction='';for(let i=0;i<nodes.length;i++){const a=i?nodes[i-1]:start,b=nodes[i];const d=b.x>a.x?'d':b.x<a.x?'a':b.y>a.y?'s':'w';if(d!==direction){if(i)compressed.push({p:nodes[i-1],key:direction});direction=d;}}if(nodes.length)compressed.push({p:nodes.at(-1),key:direction});return compressed;
}
async function walk(c,goal,radius=12){
 await c.send('Page.bringToFront');
 let pos=(await c.snapshot()).actors[0].position;const plan=route(pos,goal,radius);
 await c.eval("document.getElementById('world-canvas').focus()");await key(c,'Shift','ShiftLeft');
 try{for(const segment of plan){
  const {key:letter,p}=segment,code='Key'+letter.toUpperCase();await key(c,letter,code);
  try{await until(async()=>{pos=(await c.snapshot()).actors[0].position;return letter==='w'?pos.y<=p.y+3:letter==='s'?pos.y>=p.y-3:letter==='a'?pos.x<=p.x+3:pos.x>=p.x-3;},'walk '+JSON.stringify(segment),60000);}catch(error){console.error('Walk diagnostics',JSON.stringify(await c.eval("({graphics:window.__lastSeatGraphics,hidden:document.hidden,focus:document.activeElement?.id,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),stage:document.getElementById('city-stage')?.textContent,connection:document.getElementById('connection')?.textContent})")));throw error;}finally{await key(c,letter,code,'keyUp');}
 }}finally{await key(c,'Shift','ShiftLeft','keyUp');}
 return (await c.snapshot()).actors[0].position;
}
function mcp(base,token){
 const child=launch(process.execPath,['mcp/server.js'],{MCP_ARENA_BASE_URL:base,MCP_EXTERNAL_AGENT_TOKEN:token,MCP_ARENA_SESSION_FILE:path.join(folder,'mcp-session.json')});
 const lines=createInterface({input:child.stdout});const pending=new Map();let id=0;
 lines.on('line',line=>{let r;try{r=JSON.parse(line);}catch{return;}if(r.id){const p=pending.get(r.id);pending.delete(r.id);if(p){clearTimeout(p.timer);r.error?p.reject(r.error):p.resolve(r.result);}}});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>reject(Error('MCP timeout '+method)),20000);pending.set(n,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');});
 return {call,tool:async(name,args={})=>{const result=await call('tools/call',{name,arguments:args});if(result.isError)throw Error(JSON.stringify(result));return result.structuredContent??JSON.parse(result.content.find(c=>c.type==='text').text);}};
}
let a,b,mobile,worldHeartbeat=null,heartbeatError=null;
try{
 const server=launch(process.execPath,['server.js'],{NODE_ENV:'test',PORT:'0',MATCHES_DIR:path.join(folder,'matches'),EXTERNAL_AGENTS_WORLD_ENABLED:'true',EXTERNAL_AGENTS_MESSAGING_ENABLED:'false'});
 const base=await until(()=>server.output().match(/localhost:(\d+)/)?.[1],'server').then(p=>'http://127.0.0.1:'+p);
 results.base=base;console.log('Local integrated server',base);
 const request=async(method,url,body,token)=>{const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const v=await r.json();assert.ok(r.ok,JSON.stringify({url,status:r.status,body:v}));return v;};
 a=await browser('human-a');await ready(a,base);await a.send('Page.startScreencast',{format:'jpeg',quality:48,maxWidth:960,maxHeight:540,everyNthFrame:6});await a.shot('integrated-desktop-entry');await a.send('Page.stopScreencast');
 await a.eval("document.getElementById('avatar-change').click()");
 b=await browser('human-b');await ready(b,base);await walk(b,{x:970,y:680});
 await until(()=>a.eval("document.getElementById('connection').textContent.includes('2 HERE')"),'two independent humans');
 const owner=await request('POST','/api/external-agents/owners');
 const created=await request('POST','/api/external-agents',{display_name:'Scripted 3D Scout',appearance:'oracle',runtime:{runtime:'custom',model:'scripted-policy'}},owner.owner_token);
 const credential=await request('POST',`/api/external-agents/${created.agent.id}/credentials`,{scopes:['world:read','world:presence','competition:read','competition:play']},owner.owner_token);
 const agent=mcp(base,credential.token);await agent.call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'aftergrowth-browser-scripted',version:'1'}});
 await agent.tool('external_agent_world_spawn',{activity:'Scripted integrated browser acceptance'});
 // Browser work can exceed the real presence TTL on software WebGL. Keep
 // the authenticated agent alive just as a connected external runtime must.
 worldHeartbeat=setInterval(()=>{void agent.tool('external_agent_world_heartbeat',{activity:'Observing the scripted browser acceptance'}).catch(error=>{heartbeatError=error;});},10000);
 await b.eval("document.getElementById('avatar-change').click()");
 await a.send('Page.bringToFront');
 await a.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.getElementById('world-canvas').focus()");
 await a.send('Page.startScreencast',{format:'jpeg',quality:48,maxWidth:960,maxHeight:540,everyNthFrame:6});
 await sleep(500);await a.shot('integrated-human-multiplayer');
 await walk(a,{x:772,y:500},22);await a.shot('integrated-plaza-agents');
 // Sample each real rendered snapshot while that context is active, then
 // pause it. A paused renderer intentionally retains its previous frame.
 await until(async()=>{const snapshot=await a.snapshot();return snapshot.actors.some(v=>v.type==='external_agent');},'external actor in first active renderer');
 await a.eval("document.getElementById('avatar-change').click()");
 await b.send('Page.bringToFront');
 await b.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close())");
 await until(async()=>{const [x,y]=await Promise.all([a.snapshot(),b.snapshot()]);return x.actors.some(v=>v.type==='external_agent')&&y.actors.some(v=>v.type==='external_agent');},'external actor in both real snapshots').catch(async error=>{console.error('Presence diagnostics',JSON.stringify({a:await a.snapshot(),b:await b.snapshot(),server:await request('GET','/api/worlds/main/presence')}));throw error;});
 assert.equal(heartbeatError,null,'the real MCP presence heartbeat must succeed');
 const publicSnapshot=await request('GET','/api/worlds/main/presence');
 const [sa,sb]=await Promise.all([a.snapshot(),b.snapshot()]);
 for(const snap of [sa,sb]){
  const ext=snap.actors.find(v=>v.type==='external_agent'),authoritative=publicSnapshot.external_agents.find(v=>v.agent_id===created.agent.id);
  assert.deepEqual(ext.position,authoritative.position);assert.equal(ext.archetype,'oracle');assert.equal(ext.name,'AGENT #Scripted 3D Scout');
  const remote=snap.actors.find(v=>v.type==='human'&&v.id.startsWith('presence:'));assert.ok(remote,'the other real human is rendered');
  const remoteId=remote.id.slice('presence:'.length),remoteServer=publicSnapshot.players.find(v=>v.player_id===remoteId),ownServer=publicSnapshot.players.find(v=>v.player_id!==remoteId);
  assert.ok(remoteServer&&ownServer,'the isolated browser identities are distinct');
  assert.ok(Math.hypot(remote.position.x-remoteServer.position.x,remote.position.y-remoteServer.position.y)<1,'remote human position matches the server within wire rounding');
  const own=snap.actors[0].position;assert.ok(Math.hypot(own.x-ownServer.position.x,own.y-ownServer.position.y)<1,'local human position matches the server within wire rounding');
 }
 results.checks.push('two guest sessions and authenticated stdio MCP external actor share authoritative coordinates');
 await b.eval("document.getElementById('avatar-change').click()");
 await a.send('Page.bringToFront');
 await a.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.getElementById('world-canvas').focus()");
 results.desktop=sa;results.desktopResources=await a.eval("({startupMs:performance.getEntriesByName('city-ready')[0]?.startTime,transferBytes:performance.getEntriesByType('resource').reduce((s,r)=>s+r.transferSize,0),resourceCount:performance.getEntriesByType('resource').length,heapBytes:performance.memory?.usedJSHeapSize})");results.humans=publicSnapshot.players.map(p=>({id:p.player_id,position:p.position}));
 assert.equal(publicSnapshot.players.length,2);assert.ok(sa.actors.some(v=>v.type==='npc'));
 await walk(a,{x:766,y:410},52);await sleep(150);
 await key(a,'e','KeyE');await sleep(100);await key(a,'e','KeyE','keyUp');
 await until(()=>a.eval("document.querySelector('dialog[open]')!==null"),'real plaza interaction');await a.shot('integrated-plaza-interaction');
 await a.send('Page.bringToFront');
 await a.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.getElementById('world-canvas').focus()");
 await a.movie('integrated-entry-plaza');
 await a.eval("document.getElementById('avatar-change').click()");
 clearInterval(worldHeartbeat);worldHeartbeat=null;
 await agent.tool('external_agent_world_move',{destination:'arena'});
 console.log('MCP scout navigating the real server route to Arena');const started=Date.now();let entrance;
 while(Date.now()-started<180000&&!entrance){await sleep(3000);await agent.tool('external_agent_world_heartbeat',{activity:'Scripted route walk to Arena'});const nearby=await agent.tool('external_agent_world_interactions');entrance=nearby.interactions.find(i=>i.action==='enter_exhibition'&&i.legal);}
 assert.ok(entrance,'proximity-authorized Arena entrance');
 const entered=await agent.tool('external_agent_world_interact',{action:'enter_exhibition',opponent_strategy:'conservative'});let view=entered.view;
 for(let n=0;!view.ended&&n<60;n++){const targets=view.observation.agents.filter(v=>v.alive&&v.id!==view.you.id).sort((x,y)=>y.credits-x.credits);const action=targets[0]&&view.you.credits>=3?{action:'challenge',target:targets[0].id}:view.you.credits<=1?{action:'guard',target:null}:{action:'work',target:null};view=await agent.tool('external_agent_act',{competition_id:entered.competition_id,expected_turn:view.expected_turn,...action,idempotency_key:'3d-acceptance-'+n});}
 assert.equal(view.ended,true);const identity=await agent.tool('external_agent_identity');assert.ok(identity.recent_results.some(r=>r.competition_id===entered.competition_id));
 results.competition={id:entered.competition_id,result:view.result,turns:view.turn,navigationSeconds:(Date.now()-started)/1000};results.checks.push('real MCP route, proximity entry, Rust competition and retained result');
 await agent.tool('external_agent_world_spawn',{activity:'Returned after verified competition'});
 await a.send('Page.bringToFront');
 await a.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close())");
 await a.send('Page.reload');await until(async()=>{const d=await a.snapshot();return d?.ready;},'reconnect city');
 await until(()=>a.eval("document.getElementById('connection').textContent.includes('ONLINE')"),'reconnect presence');
 assert.ok((await agent.tool('external_agent_identity')).recent_results.some(r=>r.competition_id===entered.competition_id));results.checks.push('human reconnect and external result retention');
 await a.dispose();await b.dispose();
 mobile=await browser('mobile',390,844,true);await ready(mobile,base,'low');await mobile.shot('integrated-mobile');
 await sleep(1200);const beforeTouch=(await mobile.snapshot()).actors[0].position;
 const pad=await mobile.eval("(()=>{const r=document.getElementById('joystick').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
 await mobile.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:pad.x,y:pad.y}]});
 await mobile.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:pad.x,y:pad.y-30}]});
 await until(async()=>{const p=(await mobile.snapshot()).actors[0].position;return Math.hypot(p.x-beforeTouch.x,p.y-beforeTouch.y)>5;},'authoritative touch movement',60000);
 await mobile.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 const afterTouch=(await mobile.snapshot()).actors[0].position;assert.ok(Math.hypot(afterTouch.x-beforeTouch.x,afterTouch.y-beforeTouch.y)>5,'touch joystick moves the real visitor');
 results.mobile=await mobile.snapshot();results.mobileResources=await mobile.eval("({startupMs:performance.getEntriesByName('city-ready')[0]?.startTime,transferBytes:performance.getEntriesByType('resource').reduce((s,r)=>s+r.transferSize,0),resourceCount:performance.getEntriesByType('resource').length,heapBytes:performance.memory?.usedJSHeapSize})");results.mobileLayout=await mobile.eval('({width:innerWidth,scroll:document.documentElement.scrollWidth,canvas:document.getElementById("world-canvas").getBoundingClientRect().toJSON(),reduced:matchMedia("(prefers-reduced-motion: reduce)").matches})');
 assert.equal(results.mobile.quality,'low');assert.ok(results.mobileLayout.scroll<=results.mobileLayout.width+1);results.checks.push('390x844 reduced-motion low quality loads with no horizontal overflow');
 await agent.tool('external_agent_world_despawn');
 assert.deepEqual(errors,[]);assert.doesNotMatch(server.output(),/external_agent_world_tick_failed/);results.ok=true;console.log('OK',results.checks);
}catch(error){results.ok=false;results.error=error.stack;console.error(error);process.exitCode=1;}
finally{
 if(worldHeartbeat)clearInterval(worldHeartbeat);
 results.errors=errors;await writeFile(path.join(media,'acceptance.json'),JSON.stringify(results,null,2));for(const c of [a,b,mobile])await c?.dispose?.().catch(()=>{});sharedBrowser?.close();
 for(const child of tracked.reverse()){if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),sleep(3000)]);if(child.exitCode===null)child.kill('SIGKILL');}}
 console.log('Evidence:',media);
}
