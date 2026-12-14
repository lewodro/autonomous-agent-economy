import test from 'node:test';
import assert from 'node:assert/strict';
import {WorldPresenceClient} from '../web/dist/world/presence-client.js';

class EventStream {listeners=new Map();closed=false;addEventListener(type,listener){const list=this.listeners.get(type)||[];list.push(listener);this.listeners.set(type,list);}close(){this.closed=true;}emit(type,value){for(const listener of this.listeners.get(type)||[])listener({data:JSON.stringify(value)});}}
const player=(player_id,x)=>({player_id,display_name:'Watcher 1001',avatar:'visitor_ember',position:{x,y:100},direction:'right',animation_state:'walk',activity:'Exploring',updated_at:'now'});
const agent=(agent_id,x)=>({...player(`agent:${agent_id}`,x),agent_id,strategy:'analyst',kind:'canonical_agent'});
function setup({now=()=>1_000,onPlayers=()=>{},onQuickChat=()=>{},onChallenge=()=>{},fetcher,sleep}={}){const streams=[],requests=[];const request=fetcher||(async(url,init)=>{const body=JSON.parse(init.body);requests.push({url,body,credentials:init.credentials});if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_server-owned',100)],agents:[],player:player('visitor_server-owned',100),presence_id:'visitor_server-owned'})};return{ok:true,status:200,json:async()=>({ok:true})};});const client=new WorldPresenceClient({avatar:'visitor_ember',position:{x:100,y:100},fetcher:request,eventSource:()=>{const stream=new EventStream();streams.push(stream);return stream;},onPlayers,onQuickChat,onChallenge,now,sleep});return{client,streams,requests};}

test('client accepts a server-owned identity and never sends browser-chosen IDs or tokens',async()=>{
  const snapshots=[],{client,streams,requests}=setup({onPlayers:value=>snapshots.push(value)});await client.connect();assert.equal(client.player_id,'visitor_server-owned');assert.deepEqual(requests[0].body,{avatar:'visitor_ember',position:{x:100,y:100},direction:'down',activity:'Exploring'});assert.equal(requests[0].credentials,'same-origin');assert.equal(JSON.stringify(requests),JSON.stringify(requests).replace(/session_token/g,'session-token-not-present'));
  streams[0].emit('PlayerJoined',{world_id:'main',player:player('visitor_other',200)});streams[0].emit('AgentJoined',{world_id:'main',agent:agent('analyst',300)});assert.equal(client.snapshot().players.length,2);assert.equal(client.snapshot().agents.length,1);await client.leave();assert.equal(streams[0].closed,true);
});

test('WorldJoined replaces both human and canonical-agent snapshots on reconnect',async()=>{const{client,streams}=setup();await client.connect();streams[0].emit('WorldJoined',{world_id:'main',players:[player('visitor_server-owned',120),player('visitor_other',220)],agents:[agent('founder',400)]});assert.deepEqual(client.snapshot().players.map(value=>value.player_id),['visitor_server-owned','visitor_other']);assert.deepEqual(client.snapshot().agents.map(value=>value.agent_id),['founder']);await client.leave();});

test('avatar updates reconnect the same cookie-owned actor',async()=>{const requests=[],streams=[],fetcher=async(url,init)=>{const body=JSON.parse(init.body);requests.push(body);return{ok:true,status:200,json:async()=>url.endsWith('/join')?{world_id:'main',players:[{...player('visitor_stable',100),avatar:body.avatar}],agents:[],player:{...player('visitor_stable',100),avatar:body.avatar},presence_id:'visitor_stable'}:{ok:true}};};const client=new WorldPresenceClient({avatar:'visitor_ember',position:{x:100,y:100},fetcher,eventSource:()=>{const stream=new EventStream();streams.push(stream);return stream;}});await client.connect();await client.updateAvatar('visitor_atlas');assert.deepEqual(requests.map(value=>value.avatar),['visitor_ember','visitor_atlas']);assert.equal(client.player_id,'visitor_stable');assert.equal(streams[0].closed,true);await client.leave();});

test('avatar update waits for an in-flight join then sends the newly selected avatar',async()=>{const requests=[],resolvers=[],fetcher=(url,init)=>{const body=JSON.parse(init.body);requests.push(body);if(url.endsWith('/leave'))return Promise.resolve({ok:true,status:200,json:async()=>({left:true})});return new Promise(resolve=>resolvers.push(()=>resolve({ok:true,status:201,json:async()=>({world_id:'main',players:[{...player('visitor_stable',100),avatar:body.avatar}],agents:[],player:{...player('visitor_stable',100),avatar:body.avatar},presence_id:'visitor_stable'})})));};const{client}=setup({fetcher});const initial=client.connect(),updated=client.updateAvatar('visitor_atlas');assert.equal(requests.length,1);resolvers.shift()();await initial;await new Promise(resolve=>setImmediate(resolve));assert.equal(requests.length,2);resolvers.shift()();const snapshot=await updated;assert.deepEqual(requests.slice(0,2).map(value=>value.avatar),['visitor_ember','visitor_atlas']);assert.equal(snapshot.players[0].avatar,'visitor_atlas');await client.leave();});

test('appearance joins the payload and updates live without reconnecting',async()=>{
  const skin={version:1,body:'body_tan',hair:'hair_curly_red',outfit:'outfit_hoodie_forest',accessory:'accessory_headphones'};
  const requests=[],streams=[],fetcher=async(url,init)=>{const body=JSON.parse(init.body);requests.push({url,body});return{ok:true,status:url.endsWith('/join')?201:200,json:async()=>url.endsWith('/join')?{world_id:'main',players:[{...player('visitor_stable',100),appearance:body.appearance??null}],agents:[],player:{...player('visitor_stable',100),appearance:body.appearance??null},presence_id:'visitor_stable'}:url.endsWith('/appearance')?{player:{...player('visitor_stable',100),appearance:body.appearance}}:{ok:true}};};
  const client=new WorldPresenceClient({avatar:'visitor_starter',appearance:skin,position:{x:100,y:100},fetcher,eventSource:()=>{const stream=new EventStream();streams.push(stream);return stream;}});
  const joined=await client.connect();
  assert.deepEqual(requests[0].body.appearance,skin);
  assert.deepEqual(joined.players[0].appearance,skin);
  const next={...skin,hair:'hair_bob_black',accessory:null};
  const updated=await client.updateAppearance(next);
  assert.ok(requests.at(-1).url.endsWith('/presence/appearance'));
  assert.deepEqual(requests.at(-1).body,{appearance:next});
  assert.deepEqual(updated.players[0].appearance,next);
  assert.equal(streams.length,1,'appearance updates do not reconnect the presence stream');
  await client.leave();
});

test('concurrent connects share one join and one stream',async()=>{let finish;const requests=[];const fetcher=(url,init)=>{requests.push(url);if(url.endsWith('/leave'))return Promise.resolve({ok:true,status:200,json:async()=>({left:true})});return new Promise(resolve=>{finish=()=>resolve({ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_one',100)],agents:[],player:player('visitor_one',100),presence_id:'visitor_one'})});});};const{client,streams}=setup({fetcher});const first=client.connect(),second=client.connect();assert.equal(requests.length,1);finish();assert.deepEqual(await first,await second);assert.equal(streams.length,1);await client.leave();});

test('movement and heartbeat are throttled and contain only state intent',async()=>{let now=1_000;const{client,requests}=setup({now:()=>now});await client.connect();assert.equal(await client.move({x:101,y:100},'right','walk'),false);now+=66;assert.equal(await client.move({x:110,y:100},'right','walk'),true);assert.equal(await client.heartbeat('Exploring'),false);now+=1_000;assert.equal(await client.heartbeat('Exploring'),true);assert.deepEqual(requests.slice(1).map(({url,body})=>[url.split('/').at(-1),Object.keys(body).sort()]),[['move',['animation_state','direction','position']],['heartbeat',['activity']]]);await client.leave();});

test('reconnect joins at the latest walked position instead of the stale session start',async()=>{
  let now=1_000;const{client,requests}=setup({now:()=>now});await client.connect();now+=100;
  assert.equal(await client.move({x:240,y:320},'right','walk'),true);
  await client.connect();
  assert.deepEqual(requests.at(-1).body.position,{x:240,y:320});
  assert.equal(requests.at(-1).body.direction,'right');
  await client.leave();
});
test('restoring a saved profile re-anchors the actor instead of a rejected walk',async()=>{
  let now=1_000,actor=null;const calls=[];
  const fetcher=async(url,init)=>{
    const body=JSON.parse(init.body);calls.push({url,body});
    if(url.endsWith('/join')){
      actor=actor?{...actor,avatar:body.avatar,appearance:body.appearance??null}:{...player('visitor_stable',body.position.x),position:{...body.position},avatar:body.avatar,appearance:body.appearance??null};
      return{ok:true,status:201,json:async()=>({world_id:'main',players:[actor],agents:[],player:actor,presence_id:'visitor_stable'})};
    }
    if(url.endsWith('/move')){
      if(Math.hypot(body.position.x-actor.position.x,body.position.y-actor.position.y)>150)return{ok:false,status:400,json:async()=>({code:'INVALID_POSITION',error:'Movement exceeded the world speed limit'})};
      actor.position={...body.position};return{ok:true,status:200,json:async()=>({player:actor})};
    }
    if(url.endsWith('/leave')){actor=null;return{ok:true,status:200,json:async()=>({left:true})};}
    if(url.endsWith('/appearance')){actor.appearance=body.appearance;return{ok:true,status:200,json:async()=>({player:actor})};}
    return{ok:true,status:200,json:async()=>({ok:true})};
  };
  const{client}=setup({fetcher,now:()=>now});await client.connect();
  const saved={x:1_500,y:1_200};now+=100;
  await assert.rejects(()=>client.move(saved,'down','idle'),{code:'INVALID_POSITION'});
  const restored=await client.restore(saved,'visitor_atlas',null,'right');
  assert.deepEqual(restored.players[0].position,saved);
  assert.equal(restored.players[0].avatar,'visitor_atlas');
  assert.deepEqual(calls.map(value=>value.url.split('/').at(-1)),['join','move','leave','join']);
  assert.deepEqual(calls.at(-1).body.position,saved);
  await client.leave();
});
test('a failed re-anchor leave does not falsely report the saved position to other players',async()=>{
  const calls=[];
  const fetcher=async(url,init)=>{
    calls.push(url.split('/').at(-1));
    if(url.endsWith('/leave'))return{ok:false,status:503,json:async()=>({code:'STORAGE_UNAVAILABLE',error:'Leave failed'})};
    const body=JSON.parse(init.body);
    const actor={...player('visitor_stable',100),position:{x:100,y:100},avatar:body.avatar};
    return{ok:true,status:201,json:async()=>({world_id:'main',players:[actor],agents:[],player:actor,presence_id:'visitor_stable'})};
  };
  const{client}=setup({fetcher});await client.connect();
  await assert.rejects(()=>client.restore({x:1500,y:1200},'visitor_atlas',null),{code:'STORAGE_UNAVAILABLE'});
  assert.deepEqual(calls,['join','leave']);
  assert.equal(client.snapshot().players[0].position.x,100);
});
test('an expired presence actor can rejoin at its saved position',async()=>{
  const calls=[];
  const fetcher=async(url,init)=>{
    calls.push(url.split('/').at(-1));
    if(url.endsWith('/leave'))return{ok:false,status:404,json:async()=>({code:'PLAYER_NOT_FOUND',error:'expired'})};
    const body=JSON.parse(init.body);
    const actor={...player('visitor_stable',body.position.x),position:body.position};
    return{ok:true,status:201,json:async()=>({world_id:'main',players:[actor],agents:[],player:actor,presence_id:'visitor_stable'})};
  };
  const{client}=setup({fetcher});await client.connect();
  const restored=await client.restore({x:1500,y:1200},'visitor_atlas',null);
  assert.deepEqual(restored.players[0].position,{x:1500,y:1200});
  assert.deepEqual(calls,['join','leave','join']);
});
test('resync bypasses the move throttle for a range-check retry',async()=>{
  let now=1_000;const{client,requests}=setup({now:()=>now});await client.connect();now+=100;
  assert.equal(await client.move({x:110,y:100},'right','walk'),true);
  assert.equal(await client.move({x:120,y:100},'right','walk'),false);
  assert.equal(await client.resync({x:130,y:100},'right','walk'),true);
  assert.deepEqual(requests.at(-1).body.position,{x:130,y:100});
  await client.leave();
});
test('the newest position replaces older queued moves when a round trip settles',async()=>{
  let now=1_000,release;const positions=[],resolvers=[];
  const fetcher=async(url,init)=>{const body=JSON.parse(init.body);if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_stable',100)],agents:[],player:player('visitor_stable',100),presence_id:'visitor_stable'})};if(url.endsWith('/leave'))return{ok:true,status:200,json:async()=>({left:true})};positions.push(body.position);return new Promise(resolve=>{resolvers.push(()=>resolve({ok:true,status:200,json:async()=>({ok:true})}));});};
  const{client}=setup({fetcher,now:()=>now});await client.connect();
  now+=100;const first=client.move({x:110,y:100},'right','walk');
  now+=10;assert.equal(await client.move({x:120,y:100},'right','walk'),false);
  now+=76;assert.equal(await client.move({x:130,y:100},'right','walk'),false);
  assert.deepEqual(positions,[{x:110,y:100}]);
  resolvers.shift()();await first;
  await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(positions,[{x:110,y:100},{x:130,y:100}],'the latest walked position is flushed after the in-flight request');
  resolvers.shift()();
  await client.leave();
});
test('sync waits for in-flight movement then retries a speed rejection until accepted',async()=>{
  let now=1_000,attempts=0;const positions=[],resolvers=[];
  const fetcher=async(url,init)=>{const body=JSON.parse(init.body);if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_stable',100)],agents:[],player:player('visitor_stable',100),presence_id:'visitor_stable'})};if(url.endsWith('/leave'))return{ok:true,status:200,json:async()=>({left:true})};positions.push(body.position);attempts+=1;if(attempts===2)return{ok:false,status:400,json:async()=>({code:'INVALID_POSITION',error:'Movement exceeded the world speed limit'})};return new Promise(resolve=>{resolvers.push(()=>resolve({ok:true,status:200,json:async()=>({ok:true})}));});};
  const{client}=setup({fetcher,now:()=>now,sleep:async()=>{}});await client.connect();
  now+=100;const first=client.move({x:110,y:100},'right','walk');now+=10;
  const synced=client.sync({x:240,y:100},'right','walk');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(positions,[{x:110,y:100}],'sync must not race an in-flight move');
  resolvers.shift()();await first;
  for(let index=0;index<20&&attempts<3;index+=1)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,3,'the speed rejection is retried');
  assert.equal(positions.filter(value=>value.x===240).length,2);
  resolvers.shift()();
  assert.equal(await synced,true);
  assert.deepEqual(positions.at(-1),{x:240,y:100});
  await client.leave();
});
test('close preserves the anonymous server session for refresh while leave removes it',async()=>{const{client,streams,requests}=setup();await client.connect();client.close();assert.equal(streams[0].closed,true);assert.equal(requests.some(value=>value.url.endsWith('/leave')),false);const snapshot=await client.connect();assert.equal(snapshot.players[0].player_id,'visitor_server-owned');await client.leave();assert.equal(requests.some(value=>value.url.endsWith('/leave')),true);});

test('invalid join responses and structured API errors fail closed',async()=>{const bad=setup({fetcher:async()=>({ok:true,status:200,json:async()=>({world_id:'main',players:[],agents:[]})})}).client;await assert.rejects(()=>bad.connect(),/invalid join response/i);const denied=setup({fetcher:async()=>({ok:false,status:404,json:async()=>({code:'PLAYER_NOT_FOUND',error:'World presence expired'})})}).client;await assert.rejects(()=>denied.connect(),/World presence expired/);});

test('late events from replaced streams cannot contaminate the active snapshot',async()=>{const{client,streams}=setup();await client.connect();await client.connect();streams[0].emit('PlayerJoined',{world_id:'main',player:player('visitor_stale',200)});assert.equal(client.snapshot().players.some(value=>value.player_id==='visitor_stale'),false);streams[1].emit('PlayerJoined',{world_id:'main',player:player('visitor_current',220)});assert.equal(client.snapshot().players.some(value=>value.player_id==='visitor_current'),true);await client.leave();});

test('quick chat sends only a phrase ID and surfaces relayed phrases as ephemeral events',async()=>{
  const chats=[],requests=[];
  const fetcher=async(url,init)=>{const body=JSON.parse(init.body);requests.push({url,body});if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_server-owned',100)],agents:[],player:player('visitor_server-owned',100),presence_id:'visitor_server-owned'})};if(url.endsWith('/quick-chat'))return{ok:true,status:200,json:async()=>({quick_chat:{player_id:'visitor_server-owned',phrase_id:body.phrase_id,text:'follow me',direction:'down',sent_at:'now'}})};return{ok:true,status:200,json:async()=>({left:true})};};
  const{client,streams}=setup({fetcher,onQuickChat:value=>chats.push(value)});
  await client.connect();
  const sent=await client.sendQuickChat('follow');
  assert.ok(requests.at(-1).url.endsWith('/presence/quick-chat'));
  assert.deepEqual(requests.at(-1).body,{phrase_id:'follow'},'the browser never sends display text');
  assert.equal(sent.chat.text,'follow me');
  assert.equal(sent.challenge,null);
  streams[0].emit('PlayerQuickChat',{world_id:'main',quick_chat:{player_id:'visitor_other',phrase_id:'rps',text:'rps?',direction:'right',sent_at:'now'}});
  streams[0].emit('PlayerQuickChat',{world_id:'other',quick_chat:{player_id:'visitor_other',phrase_id:'nice',text:'nice one',direction:'left',sent_at:'now'}});
  streams[0].emit('PlayerQuickChat',{world_id:'main',quick_chat:{player_id:'visitor_other',phrase_id:'nice',text:'',direction:'left',sent_at:'now'}});
  assert.deepEqual(chats.map(value=>value.text),['rps?'],'only a well-formed relay reaches the world layer');
  assert.equal(client.snapshot().players.length,1,'quick chat never becomes player state');
  await client.leave();
});

test('quick chat fails closed when the server returns text the client cannot trust',async()=>{
  const fetcher=async(url,init)=>{const body=JSON.parse(init.body);if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[],agents:[],player:player('visitor_server-owned',100),presence_id:'visitor_server-owned'})};if(url.endsWith('/quick-chat'))return{ok:true,status:200,json:async()=>({quick_chat:{player_id:'visitor_server-owned',phrase_id:body.phrase_id,text:'',direction:'down',sent_at:'now'}})};return{ok:true,status:200,json:async()=>({left:true})};};
  const{client}=setup({fetcher});await client.connect();
  await assert.rejects(()=>client.sendQuickChat('follow'),/invalid quick chat response/i);
  await client.leave();
});

test('a challenge phrase returns the server invite and accepts without any browser-chosen identity',async()=>{
  const challenge={challenge_id:'chal-11111111-1111-4111-8111-111111111111',game:'tictactoe',from_player_id:'visitor_server-owned',from_name:'Watcher 1001',to_player_id:'visitor_other',expires_at:'1970-01-01T00:00:16.000Z'};
  const duelId='duel-22222222-2222-4222-8222-222222222222';
  const calls=[];
  const fetcher=async(url,init)=>{const body=JSON.parse(init.body);calls.push({url,body});if(url.endsWith('/join'))return{ok:true,status:201,json:async()=>({world_id:'main',players:[player('visitor_server-owned',100)],agents:[],player:player('visitor_server-owned',100),presence_id:'visitor_server-owned'})};if(url.endsWith('/quick-chat'))return{ok:true,status:200,json:async()=>({quick_chat:{player_id:'visitor_server-owned',phrase_id:'ttt',text:'tic-tac-toe?',direction:'up',sent_at:'now'},challenge})};if(url.endsWith('/accept'))return{ok:true,status:200,json:async()=>({challenge_id:challenge.challenge_id,duel_id:duelId,game:'tictactoe'})};if(url.endsWith('/decline'))return{ok:true,status:200,json:async()=>({declined:true})};if(url.endsWith('/cancel'))return{ok:true,status:200,json:async()=>({cancelled:true})};return{ok:true,status:200,json:async()=>({left:true})};};
  const{client}=setup({fetcher});await client.connect();
  const sent=await client.sendQuickChat('ttt');
  assert.equal(sent.chat.text,'tic-tac-toe?');
  assert.deepEqual(sent.challenge,challenge);
  assert.deepEqual(await client.acceptChallenge(challenge.challenge_id),{challenge_id:challenge.challenge_id,duel_id:duelId,game:'tictactoe'});
  await client.declineChallenge(challenge.challenge_id);
  await client.cancelChallenge(challenge.challenge_id);
  assert.deepEqual(calls.filter(value=>value.url.includes('/challenges/')).map(value=>[value.url.split('/').at(-1),value.body]),[['accept',{}],['decline',{}],['cancel',{}]]);
  assert.ok(calls.every(value=>!value.url.includes('visitor_other')),'the browser never names the other visitor');
  await client.leave();
});

test('challenge events are validated, world-scoped and surfaced through one callback',async()=>{
  const updates=[];const{client,streams}=setup({onChallenge:value=>updates.push(value)});await client.connect();
  const challenge={challenge_id:'chal-11111111-1111-4111-8111-111111111111',game:'rps',from_player_id:'visitor_other',from_name:'Watcher 1001',to_player_id:'visitor_server-owned',expires_at:'1970-01-01T00:00:16.000Z'};
  streams[0].emit('PlayerChallenged',{world_id:'main',challenge});
  streams[0].emit('ChallengeAccepted',{world_id:'main',challenge_id:challenge.challenge_id,duel_id:'duel-22222222-2222-4222-8222-222222222222',game:'rps',from_player_id:'visitor_other',to_player_id:'visitor_server-owned'});
  streams[0].emit('ChallengeDeclined',{world_id:'main',challenge_id:challenge.challenge_id,by_player_id:'visitor_server-owned'});
  streams[0].emit('ChallengeCancelled',{world_id:'main',challenge_id:challenge.challenge_id,by_player_id:'visitor_other'});
  streams[0].emit('ChallengeExpired',{world_id:'main',challenge_id:challenge.challenge_id});
  streams[0].emit('PlayerChallenged',{world_id:'other',challenge:{...challenge,game:'malformed'}});
  streams[0].emit('ChallengeAccepted',{world_id:'main',challenge_id:'x',duel_id:'not-a-duel',game:'rps'});
  assert.deepEqual(updates.map(value=>value.type),['challenged','accepted','declined','cancelled','expired']);
  assert.equal(updates[0].challenge.game,'rps');
  await client.leave();
});

test('default fetcher is not invoked as a client method',async()=>{const original=globalThis.fetch,contexts=[];globalThis.fetch=function(){contexts.push(this);return Promise.resolve({ok:true,status:201,json:async()=>({world_id:'main',players:[],agents:[],player:player('visitor_self',100),presence_id:'visitor_self'})});};const stream=new EventStream();const client=new WorldPresenceClient({avatar:'visitor_ember',position:{x:100,y:100},eventSource:()=>stream});try{await client.connect();}finally{globalThis.fetch=original;client.close();}assert.ok(contexts.length>0);assert.ok(contexts.every(context=>context!==client),'the native fetch must not receive the client as this');});

test('external agents are a distinct actor class, never canonical agents',async()=>{
  const{client,streams}=setup();await client.connect();
  const external={agent_id:'ext-aaaaaaaaaaaa',kind:'external_agent',display_name:'Presence Scout',appearance:'external-observer',sprite:'assets/agents/18-observer.png',position:{x:772,y:500},direction:'down',animation_state:'idle',activity:'Visiting the plaza',location:'plaza-spawn',driver:'agent',spawned_at:'a',updated_at:'b',expires_at:'c'};
  streams[0].emit('WorldJoined',{world_id:'main',players:[player('visitor_server-owned',120)],agents:[],external_agents:[external]});
  assert.deepEqual(client.snapshot().external_agents?.map(value=>value.agent_id),['ext-aaaaaaaaaaaa']);
  assert.equal(client.snapshot().agents.length,0,'external agents do not masquerade as canonical agents');
  streams[0].emit('ExternalAgentLeft',{world_id:'main',agent_id:'ext-aaaaaaaaaaaa'});
  assert.equal(client.snapshot().external_agents?.length,0);
  await client.leave();
});
