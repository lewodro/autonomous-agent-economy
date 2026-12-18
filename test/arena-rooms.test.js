import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArenaRoomPool } from '../service/arena-rooms.js';
import { verifyProof } from '../src/rps.js';
import { verifyTicTacToeProof } from '../src/tictactoe.js';
import { validateState } from '../src/storage.js';
import { createState } from '../src/economy.js';
import { randomUUID } from 'node:crypto';
test('bounded rooms execute existing RPS/TTT rules and restore verified ledgers',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'arena-pool-'));
  const pool=new ArenaRoomPool(dir,{stageMs:0});await pool.restore();
  assert.equal(pool.listRooms().length,4);
  assert.deepEqual(pool.health(),{status:'ok',roomCount:4,failedRooms:[],failures:[]});
  for(const id of ['rps-1','ttt-1'])await pool.step(id);
  const snapshot=pool.getRoom('rps-1'),rps=snapshot.current,ttt=pool.getRoom('ttt-1').current;
  assert.equal('events' in snapshot.state,false);
  assert.ok(pool.log(snapshot.room.runId).state.events.length>0,'verified event ledger remains available through the log route');
  assert.ok(await verifyProof(rps));assert.ok(verifyTicTacToeProof(ttt));
  const profiles=pool.profiles();assert.equal(profiles.reduce((sum,a)=>sum+a.matches,0),4);
  assert.ok(profiles.some(profile=>profile.arenaStatus==='finished'),'completed participants remain associated with their room briefly');
  const statistics=pool.statistics();assert.equal(statistics.totals.matches,2);
  assert.equal(statistics.games.rps.matches,1);assert.equal(statistics.games.rps.decisions,2);
  assert.equal(statistics.games.tictactoe.matches,1);assert.equal(statistics.games.tictactoe.decisions,ttt.moves.length);
  assert.equal(statistics.agents.reduce((sum,agent)=>sum+agent.matches,0),4);
  const history=pool.history();assert.equal(history.length,2);
  for(const profile of profiles){
    if(!profile.latestMatch){assert.equal(profile.recentWinner,false);continue;}
    const latest=history.find(match=>match.runId===profile.latestMatch.runId&&match.id===profile.latestMatch.matchId);
    assert.ok(latest,`latest profile match should be retained for ${profile.id}`);
    assert.equal(profile.recentWinner,latest.result!=='draw'&&latest.players[latest.result==='a'?0:1].id===profile.id);
  }
  for(const entry of history)await validateState(pool.log(entry.runId).state);
  const restored=new ArenaRoomPool(dir,{stageMs:0});await restored.restore();
  assert.deepEqual(restored.history(),history);assert.deepEqual(restored.profiles(),profiles);
  assert.throws(()=>pool.getRoom('missing'),/not found/);
  pool.close();restored.close();
});
test('recently finished agents remain visible in the plaza when their room starts another fight',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-finish-flow-')),{stageMs:0});await pool.restore();
  await pool.step('rps-1');const room=pool.rooms.get('rps-1'),finished=room.current.players.slice();
  const nextPair=Array.from({length:20},(_,index)=>`agent-${index+1}`).filter(id=>!finished.includes(id)).slice(0,2);
  room.current={players:nextPair};room.status='live';room.phase='action';
  const active=new Set(room.current.players),profiles=pool.profiles();
  for(const id of finished.filter(agentId=>!active.has(agentId))){
    const profile=profiles.find(agent=>agent.id===id);assert.equal(profile.arenaStatus,'finished');assert.equal(profile.roomId,'rps-1');
  }
  for(const id of active)assert.equal(profiles.find(agent=>agent.id===id).arenaStatus,'fighting');
  pool.close();
});
test('a corrupt persisted result cannot become profile research or a payout',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'arena-corrupt-'));
  const pool=new ArenaRoomPool(dir,{stageMs:0});await pool.restore();await pool.step('ttt-1');
  const file=path.join(dir,'ttt-1.json'),saved=JSON.parse(await readFile(file));saved.state.agents[0].wins+=100;
  await writeFile(file,JSON.stringify(saved));
  await assert.rejects(()=>new ArenaRoomPool(dir).restore(),/verified ledger/);pool.close();
});
test('in-flight rooms reject concurrent steps and only expose completed research',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-flight-')),{stageMs:2});await pool.restore();
  const step=pool.step('rps-1');await assert.rejects(()=>pool.step('rps-1'),/already running/);
  assert.equal(pool.history().length,0);await step;assert.equal(pool.history().length,1);pool.close();
});
test('settling rooms stay live until the final result checkpoint completes',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-settle-')),{stageMs:1});await pool.restore();
  let reachedSettle,releaseSettle;
  const atSettle=new Promise(resolve=>{reachedSettle=resolve;});
  pool.delay=()=>new Promise(resolve=>{if(pool.rooms.get('rps-1').phase==='settle'){releaseSettle=resolve;reachedSettle();}else resolve();});
  const step=pool.step('rps-1');await atSettle;
  assert.equal(pool.rooms.get('rps-1').status,'live');
  assert.equal(pool.listRooms().find(room=>room.id==='rps-1').status,'live');
  assert.equal(pool.history().length,0,'uncheckpointed completion is excluded from retained research');
  releaseSettle();await step;
  assert.equal(pool.rooms.get('rps-1').status,'finished');
  assert.equal(pool.history().length,1);
  pool.close();
});
test('room scheduler retries one transient checkpoint failure without duplicating the match',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-retry-')),{stageMs:0,restMs:60_000,retryMs:1});await pool.restore();
  const checkpoint=pool.checkpoint.bind(pool);let injected=false;
  pool.checkpoint=async room=>{if(!injected){injected=true;throw new Error('temporary checkpoint failure');}return checkpoint(room);};
  const running=pool.run('rps-1');
  try{
    for(let attempt=0;attempt<200&&!injected;attempt++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(injected,true,'the first checkpoint should fail');
    for(let attempt=0;attempt<200&&pool.history().length===0;attempt++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(pool.rooms.get('rps-1').state.matches.length,1,'the retried room should settle exactly one match');
    assert.equal(pool.history().length,1);
  }finally{pool.close();await running;}
});
test('room scheduler stops after its bounded retry budget',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-retry-limit-')),{retryMs:1});await pool.restore();
  let attempts=0;pool.step=async()=>{attempts++;throw new Error('persistent room failure');};
  const running=pool.run('rps-1');await running;
  assert.equal(attempts,4,'one initial attempt plus three retries');
  pool.rooms.get('rps-1').status='failed';
  pool.rooms.get('rps-1').lastError={code:'EIO',type:'Error',at:new Date().toISOString()};
  const health=pool.health();
  assert.equal(health.status,'degraded');
  assert.equal(health.roomCount,4);
  assert.deepEqual(health.failedRooms,['rps-1']);
  assert.equal(health.failures.length,1);
  assert.equal(health.failures[0].id,'rps-1');
  assert.equal(health.failures[0].type,'Error');
  assert.equal(health.failures[0].code,'EIO');
  assert.ok(Number.isFinite(Date.parse(health.failures[0].at)));
  pool.close();
});
test('room resumes after a longer storage outage without recording a duplicate match',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'arena-storage-recovery-'));
  let writes=0,failedSettlements=0,saved=null;
  const collection={get:async()=>saved,put:async(_id,state)=>{
    writes++;
    if(state.state.matches.some(match=>match.status==='settled')&&failedSettlements++<5)
      throw Object.assign(new Error('temporary database outage'),{code:'ECONNREFUSED'});
    saved=structuredClone(state);
  }};
  const pool=new ArenaRoomPool(directory,{stageMs:0,restMs:1000,retryMs:1,storageRecoveryMs:100,collection});
  await pool.restore();
  const initialRunId=pool.rooms.get('rps-1').saved.runId;
  const running=pool.run('rps-1');
  try{
    for(let attempt=0;attempt<100&&pool.history().length===0;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(failedSettlements,6,'the room retries the settlement beyond the short budget');
    assert.ok(writes>5);
    assert.equal(pool.health().status,'ok');
    assert.equal(pool.history().length,1);
    assert.equal(saved.runId,initialRunId,'storage recovery keeps the original run');
    assert.equal(saved.previous.length,0,'storage recovery does not rotate away the match');
    assert.equal(saved.state.matches.filter(match=>match.status==='settled').length,1);
  }finally{await pool.close();await running;await rm(directory,{recursive:true,force:true});}
});
test('a room stuck after settlement failure rotates its run once and keeps the old run in history', async () => {
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-rotate-')),{stageMs:0,restMs:0,retryMs:1});
  await pool.restore();
  const room=pool.rooms.get('rps-1');
  const oldRunId=room.saved.runId, oldState=room.saved.state;
  room.status='failed';room.phase='settle';
  await pool.step('rps-1');
  assert.notEqual(room.saved.runId,oldRunId,'the failed run is replaced by a fresh one');
  assert.equal(room.saved.previous[0].runId,oldRunId,'the failed run stays in bounded history');
  assert.equal(room.saved.previous[0].state,oldState);
  assert.equal(room.status,'finished','the room settles a match again');
  assert.equal(room.rotatedAfterFailure,true);
  await pool.close();
});

test('room failure logs expose safe error codes without raw messages',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-error-log-')),{retryMs:1});await pool.restore();
  pool.step=async()=>{throw Object.assign(new Error('private path /data/matches/secret'),{code:'EIO'});};
  const logs=[],write=console.error;console.error=value=>logs.push(value);
  try{await pool.run('rps-1');}finally{console.error=write;pool.close();}
  const events=logs.map(line=>JSON.parse(line));
  assert.equal(events.length,4);assert.ok(events.every(event=>event.errorType==='Error'&&event.code==='EIO'));
  assert.ok(logs.every(line=>!line.includes('/data/matches/secret')));
});
test('retained profile and archive chronology stays correct when completion times tie',async()=>{
  const pool=new ArenaRoomPool(await mkdtemp(path.join(os.tmpdir(),'arena-ties-')));await pool.restore();
  const run=(runId,id,result)=>{
    const state=createState(2),match={id,status:'settled',players:['agent-1','agent-2'],result,type:'tictactoe',moves:[]};
    state.matches.push(match);state.events.push({type:'GAME_FINISHED',time:'2026-10-06T00:00:00.000Z',data:{matchId:id}});
    for(const agent of state.agents)agent.memory.push({matchId:id,opponent:'agent-1',move:'center',observed:'same millisecond'});
    return {runId,roomId:'ttt-1',game:'tictactoe',state};
  };
  pool.runs=()=>[run('current','game-2','b'),run('retained','game-1','a')];pool.listRooms=()=>[];
  const founder=pool.profiles().find(profile=>profile.id==='agent-1');
  assert.equal(founder.latestMatch.runId,'current');assert.equal(founder.recentWinner,false);
  assert.deepEqual(founder.memory.map(entry=>entry.runId),['retained','current']);
  assert.deepEqual(pool.history().map(entry=>entry.id),['game-2','game-1']);
  pool.close();
});

test('arena archives previous runs separately so the hot checkpoint stays bounded',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'arena-archive-'));
  const records=new Map(),writes=[];
  const collection={
    async get(id){return records.has(id)?structuredClone(records.get(id)):null;},
    async put(id,value){writes.push(id);records.set(id,structuredClone(value));},
    async delete(id){records.delete(id);},
  };
  const pool=new ArenaRoomPool(directory,{stageMs:0,collection});
  await pool.restore();
  await pool.step('rps-1');
  const room=pool.rooms.get('rps-1');
  const previous={runId:randomUUID(),state:structuredClone(room.saved.state)};
  room.saved={...room.saved,previous:[previous]};
  await pool.checkpoint(room);
  const hot=records.get('rps-1'),archive=records.get(`run-${previous.runId}`);
  assert.ok(archive,'the previous run is archived once');
  assert.equal(archive.runId,previous.runId);
  assert.deepEqual(hot.previous,[],'the hot record carries no previous run payload');
  assert.deepEqual(hot.previous_run_ids,[previous.runId]);
  assert.ok(JSON.stringify(hot).length<JSON.stringify(room.saved).length);
  const writesAfterFirst=writes.length;
  await pool.checkpoint(room);
  assert.equal(writes.filter(id=>id===`run-${previous.runId}`).length,1,'an existing archive is not rewritten');
  assert.ok(writes.length>writesAfterFirst,'the hot record is still checkpointed');

  const restored=new ArenaRoomPool(directory,{stageMs:0,collection});
  await restored.restore();
  assert.equal(restored.rooms.get('rps-1').saved.previous.length,1);
  assert.equal(restored.rooms.get('rps-1').saved.previous[0].runId,previous.runId);

  // Dropping a run from the bounded history removes its archive only after
  // the new hot record is durable.
  restored.rooms.get('rps-1').saved={...restored.rooms.get('rps-1').saved,previous:[]};
  await restored.checkpoint(restored.rooms.get('rps-1'));
  assert.equal(records.has(`run-${previous.runId}`),false);
  await pool.close();await restored.close();
});
