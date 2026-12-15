#!/usr/bin/env node
// Real guest browser sessions + authenticated scripted MCP client, isolated local service.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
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
  if(m.method==='Page.screencastFrame'){this.frames.push(Buffer.from(m.params.data,'base64'));void this.send('Page.screencastFrameAck',{sessionId:m.params.sessionId});}
 };return this;}
 send(method,params={}){return new Promise((resolve,reject)=>{const id=++this.next;const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout '+method));},45000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
 async eval(expression){const v=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw Error(JSON.stringify(v.exceptionDetails));return v.result.value;}
 async snapshot(){return this.eval('window.__lastSeatGraphics');}
 async shot(name){const r=await this.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(media,name+'.png'),Buffer.from(r.data,'base64'));}
 close(){this.ws.close();}
}
async function browser(name,width=1280,height=720,mobile=false){
 const profile=path.join(folder,name);const bin=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/usr/bin/google-chrome');
 const chrome=launch(bin,['--headless=new','--no-sandbox','--disable-extensions','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank']);
 const port=await until(async()=>{try{return (await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}catch{return null;}},'Chrome '+name);
 const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
 const c=await new CDP(pages.find(p=>p.type==='page').webSocketDebuggerUrl).open();
 await c.send('Runtime.enable');await c.send('Page.enable');await c.send('Page.bringToFront');
 await c.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
 if(mobile){await c.send('Emulation.setTouchEmulationEnabled',{enabled:true});await c.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'pointer',value:'coarse'}]});}
 return c;
}
async function ready(c,base,quality='balanced'){
 await c.send('Page.navigate',{url:base+'/world?view=city&diagnostics=1&quality='+quality});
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
 let pos=(await c.snapshot()).actors[0].position;const plan=route(pos,goal,radius);
 await c.eval("document.getElementById('world-canvas').focus()");await key(c,'Shift','ShiftLeft');
 try{for(const segment of plan){
  const {key:letter,p}=segment,code='Key'+letter.toUpperCase();await key(c,letter,code);
  try{await until(async()=>{pos=(await c.snapshot()).actors[0].position;return letter==='w'?pos.y<=p.y+3:letter==='s'?pos.y>=p.y-3:letter==='a'?pos.x<=p.x+3:pos.x>=p.x-3;},'walk '+JSON.stringify(segment),12000);}finally{await key(c,letter,code,'keyUp');}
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
let a,b,mobile;
try{
 const server=launch(process.execPath,['server.js'],{NODE_ENV:'test',PORT:'0',MATCHES_DIR:path.join(folder,'matches'),EXTERNAL_AGENTS_WORLD_ENABLED:'true',EXTERNAL_AGENTS_MESSAGING_ENABLED:'false'});
 const base=await until(()=>server.output().match(/localhost:(\d+)/)?.[1],'server').then(p=>'http://127.0.0.1:'+p);
 results.base=base;console.log('Local integrated server',base);
 const request=async(method,url,body,token)=>{const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const v=await r.json();assert.ok(r.ok,JSON.stringify({url,status:r.status,body:v}));return v;};
 a=await browser('human-a');await ready(a,base);await a.shot('integrated-desktop-entry');
 b=await browser('human-b');await ready(b,base);await walk(b,{x:970,y:680});
 await until(()=>a.eval("document.getElementById('connection').textContent.includes('2 HERE')"),'two independent humans');
 const owner=await request('POST','/api/external-agents/owners');
 const created=await request('POST','/api/external-agents',{display_name:'Scripted 3D Scout',appearance:'oracle',runtime:{runtime:'custom',model:'scripted-policy'}},owner.owner_token);
 const credential=await request('POST',`/api/external-agents/${created.agent.id}/credentials`,{scopes:['world:read','world:presence','competition:read','competition:play']},owner.owner_token);
 const agent=mcp(base,credential.token);await agent.call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'aftergrowth-browser-scripted',version:'1'}});
 await agent.tool('external_agent_world_spawn',{activity:'Scripted integrated browser acceptance'});
 await walk(a,{x:772,y:500},22);await a.shot('integrated-plaza-agents');
 await until(async()=>{const [x,y]=await Promise.all([a.snapshot(),b.snapshot()]);return x.actors.some(v=>v.type==='external_agent')&&y.actors.some(v=>v.type==='external_agent');},'external actor in both real snapshots');
 const publicSnapshot=await request('GET','/api/worlds/main/presence');
 const [sa,sb]=await Promise.all([a.snapshot(),b.snapshot()]);
 for(const snap of [sa,sb]){const ext=snap.actors.find(v=>v.type==='external_agent');const authoritative=publicSnapshot.external_agents.find(v=>v.agent_id===created.agent.id);assert.deepEqual(ext.position,authoritative.position);assert.equal(ext.archetype,'oracle');assert.equal(ext.name,'AGENT #Scripted 3D Scout');}
 results.checks.push('two guest sessions and authenticated stdio MCP external actor share authoritative coordinates');
 results.desktop=sa;results.humans=publicSnapshot.players.map(p=>({id:p.player_id,position:p.position}));
 assert.equal(publicSnapshot.players.length,2);assert.ok(sa.actors.some(v=>v.type==='npc'));
 await walk(a,{x:766,y:410},52);await sleep(150);
 await key(a,'e','KeyE');await sleep(100);await key(a,'e','KeyE','keyUp');
 await until(()=>a.eval("document.querySelector('dialog[open]')!==null"),'real plaza interaction');await a.shot('integrated-plaza-interaction');
 await a.eval("document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.getElementById('world-canvas').focus()");
 await agent.tool('external_agent_world_move',{destination:'arena'});
 console.log('MCP scout navigating the real server route to Arena');const started=Date.now();let entrance;
 while(Date.now()-started<180000&&!entrance){await sleep(3000);await agent.tool('external_agent_world_heartbeat',{activity:'Scripted route walk to Arena'});const nearby=await agent.tool('external_agent_world_interactions');entrance=nearby.interactions.find(i=>i.action==='enter_exhibition'&&i.legal);}
 assert.ok(entrance,'proximity-authorized Arena entrance');
 const entered=await agent.tool('external_agent_world_interact',{action:'enter_exhibition',opponent_strategy:'conservative'});let view=entered.view;
 for(let n=0;!view.ended&&n<60;n++){const targets=view.observation.agents.filter(v=>v.alive&&v.id!==view.you.id).sort((x,y)=>y.credits-x.credits);const action=targets[0]&&view.you.credits>=3?{action:'challenge',target:targets[0].id}:view.you.credits<=1?{action:'guard',target:null}:{action:'work',target:null};view=await agent.tool('external_agent_act',{competition_id:entered.competition_id,expected_turn:view.expected_turn,...action,idempotency_key:'3d-acceptance-'+n});}
 assert.equal(view.ended,true);const identity=await agent.tool('external_agent_identity');assert.ok(identity.recent_results.some(r=>r.competition_id===entered.competition_id));
 results.competition={id:entered.competition_id,result:view.result,turns:view.turn,navigationSeconds:(Date.now()-started)/1000};results.checks.push('real MCP route, proximity entry, Rust competition and retained result');
 await agent.tool('external_agent_world_spawn',{activity:'Returned after verified competition'});
 await a.send('Page.reload');await until(async()=>{const d=await a.snapshot();return d?.ready;},'reconnect city');
 await until(()=>a.eval("document.getElementById('connection').textContent.includes('ONLINE')"),'reconnect presence');
 assert.ok((await agent.tool('external_agent_identity')).recent_results.some(r=>r.competition_id===entered.competition_id));results.checks.push('human reconnect and external result retention');
 mobile=await browser('mobile',390,844,true);await ready(mobile,base,'low');await mobile.shot('integrated-mobile');
 results.mobile=await mobile.snapshot();results.mobileLayout=await mobile.eval('({width:innerWidth,scroll:document.documentElement.scrollWidth,canvas:document.getElementById("world-canvas").getBoundingClientRect().toJSON(),reduced:matchMedia("(prefers-reduced-motion: reduce)").matches})');
 assert.equal(results.mobile.quality,'low');assert.ok(results.mobileLayout.scroll<=results.mobileLayout.width+1);results.checks.push('390x844 reduced-motion low quality loads with no horizontal overflow');
 await agent.tool('external_agent_world_despawn');
 assert.deepEqual(errors,[]);assert.doesNotMatch(server.output(),/external_agent_world_tick_failed/);results.ok=true;console.log('OK',results.checks);
}catch(error){results.ok=false;results.error=error.stack;console.error(error);process.exitCode=1;}
finally{
 results.errors=errors;await writeFile(path.join(media,'acceptance.json'),JSON.stringify(results,null,2));for(const c of [a,b,mobile])c?.close();
 for(const child of tracked.reverse()){if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),sleep(3000)]);if(child.exitCode===null)child.kill('SIGKILL');}}
 console.log('Evidence:',media);
}
