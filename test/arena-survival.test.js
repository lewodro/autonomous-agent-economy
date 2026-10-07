import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Core} from '../service/core.js';
import {ArenaSurvivalService} from '../service/arena-survival.js';

const profiles=Array.from({length:4},(_,i)=>({id:`agent-${i+1}`,name:`Agent ${i+1}`,sprite:`/assets/agent-${i+1}.png`,strategy:['Active competitor','Reserve guardian','Opponent modeler','Measured mentor'][i]}));

test('authoritative Survival service exposes typed melee state/events and recovers the exact replay',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'arena-survival-'));
  const core=new Core();let service=new ArenaSurvivalService(core,directory,{profiles,seed:129,tickMs:60_000,winnerMs:0});
  t.after(async()=>{await service.close();core.stop();await rm(directory,{recursive:true,force:true});});
  await service.restore();let snapshot=service.snapshot();
  assert.equal(snapshot.mode,'survival');assert.equal(snapshot.agents.length,4);assert.equal(snapshot.agents[0].hp,100);assert.deepEqual(snapshot.agents[0].position,{x:500,y:80});
  for(let i=0;i<12&&!service.snapshot().events.some(event=>event.type==='damage_applied');i++)await service.stepOnce();snapshot=service.snapshot();
  assert.ok(snapshot.events.some(event=>event.type==='agent_moved'));
  assert.ok(snapshot.events.some(event=>event.type==='damage_applied'));
  assert.ok(snapshot.events.some(event=>event.type==='research_recorded'));
  assert.ok(snapshot.agents.every(agent=>agent.current_target));
  assert.ok(snapshot.events.every((event,index,events)=>index===0||events[index-1].seq<event.seq));
  const resumed=new ArenaSurvivalService(core,directory,{profiles,seed:129,tickMs:60_000,winnerMs:0});
  await resumed.restore();assert.deepEqual(resumed.snapshot(),snapshot);await resumed.close();
  await service.stepOnce();assert.equal(service.snapshot(0).events[0].seq,1);
});

test('Survival service rejects incompatible profile population on recovery',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'arena-survival-population-'));const core=new Core();
  const original=new ArenaSurvivalService(core,directory,{profiles,seed:55,tickMs:60_000});
  t.after(async()=>{await original.close();core.stop();await rm(directory,{recursive:true,force:true});});
  await original.restore();const changed=new ArenaSurvivalService(core,directory,{profiles:profiles.slice(0,3),seed:55});
  await assert.rejects(()=>changed.restore(),/profile set changed/);
});
