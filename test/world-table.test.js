import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {TableSession,visitorHash} from '../service/world-table.js';
import {verifyTicTacToeProof} from '../src/tictactoe.js';
import {mountTable} from '../web/dist/world/table.js';
const x=visitorHash('x'),o=visitorHash('o'),stranger=visitorHash('stranger');
test('free human table enforces seating, turns, revisions, terminal result and restart proof',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'world-table-')),t=new TableSession(dir);await t.restore();
 assert.equal((await t.act(x,'join',{mode:'human'})).status,'waiting');
 const ready=await t.act(o,'join',{mode:'human'});assert.equal(ready.status,'ready');assert.equal(JSON.stringify(ready).includes('credential'),false);
 await assert.rejects(()=>t.act(stranger,'move',{cell:0}),/Sit/);await t.act(x,'start');
 await assert.rejects(()=>t.act(o,'move',{cell:0,revision:t.state.revision}),/turn/);
 await assert.rejects(()=>t.act(x,'move',{cell:0,revision:-1}),/changed/);
 for(const [person,cell] of [[x,0],[o,3],[x,1],[o,4],[x,2]])await t.act(person,'move',{cell,revision:t.state.revision});
 assert.equal(t.snapshot(x).status,'finished');assert.ok(verifyTicTacToeProof(t.snapshot(x).match));
 await assert.rejects(()=>t.act(o,'move',{cell:5,revision:t.state.revision}),/No active/);
 const restored=new TableSession(dir);await restored.restore();assert.deepEqual(restored.snapshot(x),t.snapshot(x));
 const file=path.join(dir,'table.json'),data=JSON.parse(await readFile(file));data.match.result='b';await writeFile(file,JSON.stringify(data));
 await assert.rejects(()=>new TableSession(dir).restore(),/Invalid table result/);
});
test('NPC practice uses existing strategy and rules; concurrent joins cannot create a third seat',async()=>{
 const t=new TableSession(await mkdtemp(path.join(os.tmpdir(),'world-npc-')));await t.restore();await t.act(x,'join',{mode:'npc'});await t.act(x,'start');
 await assert.rejects(()=>t.act(o,'join',{mode:'human'}),/occupied/);
 while(t.state.status==='playing'){const cell=t.state.match.board.findIndex(v=>v===null);await t.act(x,'move',{cell,revision:t.state.revision});}
 assert.ok(verifyTicTacToeProof(t.snapshot(x).match));await t.act(x,'leave');
 const joins=await Promise.allSettled([t.act(x,'join',{mode:'human'}),t.act(o,'join',{mode:'human'}),t.act(stranger,'join',{mode:'human'})]);
 assert.equal(joins.filter(r=>r.status==='fulfilled').length,2);assert.equal(t.state.players.length,2);
});
test('an expired waiting seat releases the table and cannot act in the next session',async()=>{
 const t=new TableSession(await mkdtemp(path.join(os.tmpdir(),'world-expiry-')));await t.restore();
 await t.act(x,'join',{mode:'human'});const originalNow=Date.now,expiredAt=t.state.updatedAt+120_000;
 try{
  Date.now=()=>expiredAt;
  assert.equal(t.snapshot(x).status,'empty');assert.equal(t.snapshot(x).expired,true);
  const next=await t.act(o,'join',{mode:'human'});assert.equal(next.status,'waiting');assert.equal(next.yourSeat,'human-x');
  await assert.rejects(()=>t.act(x,'move',{cell:0,revision:t.state.revision}),/Sit at the table/);
 }finally{Date.now=originalNow;}
});
test('table polling clears a transient connection warning after recovery without a state change',async()=>{
 class Element {
  children=[];textContent='';
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  setAttribute(){}
 }
 const oldDocument=globalThis.document,oldFetch=globalThis.fetch,parent=new Element(),state={status:'empty',revision:0,mode:'free',yourSeat:null,players:[],match:null};
 let calls=0,active=true;globalThis.document={createElement:()=>new Element()};
 globalThis.fetch=async()=>{
  calls++;
  if(calls===2)throw new Error('temporary network failure');
  return {ok:true,json:async()=>state};
 };
 try{
  mountTable(parent,()=>active,2);const alert=parent.children[4];
  for(let attempt=0;attempt<100&&(!alert.textContent||calls<3);attempt++)await new Promise(resolve=>setTimeout(resolve,2));
  assert.equal(calls>=3,true,'polling should retry after a failed request');
  assert.equal(alert.textContent,'','a successful unchanged snapshot should clear the reconnect warning');
 }finally{
  active=false;await new Promise(resolve=>setTimeout(resolve,5));
  globalThis.document=oldDocument;globalThis.fetch=oldFetch;
 }
});

test('either seated player can rematch after a verified result; seats persist and a fresh verified match starts',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'world-rematch-')),t=new TableSession(dir);await t.restore();
 await t.act(x,'join',{mode:'human'});await t.act(o,'join',{mode:'human'});await t.act(x,'start');
 for(const [person,cell] of [[x,0],[o,3],[x,1],[o,4],[x,2]])await t.act(person,'move',{cell,revision:t.state.revision});
 const finished=t.snapshot(x);assert.equal(finished.status,'finished');assert.equal(finished.match.result,'a');assert.ok(verifyTicTacToeProof(finished.match));
 const priorId=finished.match.id,priorPlayers=finished.match.players;
 const rematched=await t.act(o,'rematch');
 assert.equal(rematched.status,'playing');assert.equal(rematched.match.status,'playing');assert.notEqual(rematched.match.id,priorId);
 assert.deepEqual(rematched.match.players,priorPlayers);assert.deepEqual(rematched.match.board,Array(9).fill(null));assert.deepEqual(rematched.match.moves,[]);assert.equal(rematched.match.result,null);
 assert.deepEqual(rematched.players.map(p=>p.id),priorPlayers);
 await assert.rejects(()=>t.act(o,'move',{cell:0,revision:rematched.revision}),/turn/);
 const moved=await t.act(x,'move',{cell:4,revision:rematched.revision});assert.equal(moved.match.moves.length,1);assert.equal(moved.match.board[4],'a');
 const restored=new TableSession(dir);await restored.restore();assert.equal(restored.snapshot(x).match.id,rematched.match.id);assert.equal(restored.snapshot(x).match.moves.length,1);
});

test('NPC practice can rematch repeatedly with the same recognizable opponent',async()=>{
 const t=new TableSession(await mkdtemp(path.join(os.tmpdir(),'world-npc-rematch-')));await t.restore();await t.act(x,'join',{mode:'npc'});await t.act(x,'start');
 async function playPractice(){while(t.state.status==='playing'){const cell=t.state.match.board.findIndex(v=>v===null);await t.act(x,'move',{cell,revision:t.state.revision});}}
 await playPractice();assert.equal(t.snapshot(x).match.players[1],'npc-founder');
 await t.act(x,'rematch');await playPractice();assert.equal(t.snapshot(x).match.players[1],'npc-founder');
 await t.act(x,'rematch');assert.equal(t.snapshot(x).status,'playing');
});

test('rematch rejects unseated callers, unfinished matches, empty tables and invalid lifecycle calls',async()=>{
 const t=new TableSession(await mkdtemp(path.join(os.tmpdir(),'world-rematch-reject-')));await t.restore();
 await assert.rejects(()=>t.act(x,'rematch'),/Sit at the table|No finished/); // unseated on empty table
 await t.act(x,'join',{mode:'human'});await t.act(o,'join',{mode:'human'});
 await assert.rejects(()=>t.act(x,'rematch'),/No finished/); // ready, not finished
 await t.act(x,'start');await assert.rejects(()=>t.act(x,'rematch'),/No finished/); // playing
 await assert.rejects(()=>t.act(stranger,'rematch'),/Sit at the table/); // unseated spectator
});
