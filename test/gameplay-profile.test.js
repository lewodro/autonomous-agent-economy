import test from 'node:test';
import assert from 'node:assert/strict';
import {GameplayProfile} from '../service/gameplay-profile.js';

class MemoryStore {
  state=null;
  async load(){return this.state===null?null:structuredClone(this.state);}
  async save(state){this.state=structuredClone(state);}
}
const record=(wins,losses,extra={})=>({matches:wins+losses,wins,losses,currentStreak:wins?1:0,bestStreak:wins?1:0,lastPlayedAt:1000,...extra});
async function service(){
  const store=new MemoryStore(),gameplay=new GameplayProfile(store,{now:()=>'2026-12-09T00:00:00.000Z',logger:{error(){}}});
  await gameplay.restore();
  return {store,gameplay};
}

test('account gameplay profile persists watchlists, rivalries and preferences without economic state',async()=>{
  const {store,gameplay}=await service();
  await gameplay.apply('clerk:user-1','watchlist',{agents:['agent-1','agent-2','agent-1','missing space']});
  await gameplay.apply('clerk:user-1','rivalry',{agent_id:'agent-2',record:record(2,1)});
  await gameplay.apply('clerk:user-1','preference',{key:'arenaMode',value:'survival'});
  const profile=gameplay.profile('clerk:user-1');
  assert.deepEqual(profile.watchlist,['agent-1','agent-2']);
  assert.equal(profile.rivalries['agent-2'].matches,3);
  assert.equal(profile.preferences.arenaMode,'survival');
  assert.deepEqual(Object.keys(profile).sort(),['preferences','rivalries','updated_at','watchlist'],'no credits, inventory or payout fields');
  const restored=new GameplayProfile(store,{logger:{error(){}}});await restored.restore();
  assert.deepEqual(restored.profile('clerk:user-1'),profile);
});

test('guest migration unions watchlists and keeps the stronger record instead of double counting',async()=>{
  const {gameplay}=await service();
  await gameplay.apply('clerk:user-1','watchlist',{agents:['agent-1','agent-2']});
  await gameplay.apply('clerk:user-1','rivalry',{agent_id:'agent-3',record:record(4,2)});
  await gameplay.apply('clerk:user-1','preference',{key:'followingOnly',value:true});
  const guest={watchlist:['agent-2','agent-9'],rivalries:{'agent-3':record(2,1),'agent-4':record(1,0)},preferences:{followingOnly:false,arenaMode:'rps'}};
  await gameplay.apply('clerk:user-1','migrate',{profile:guest});
  const once=gameplay.profile('clerk:user-1');
  assert.deepEqual(once.watchlist,['agent-1','agent-2','agent-9']);
  assert.equal(once.rivalries['agent-3'].matches,6,'the account record with more matches wins; records are never summed');
  assert.equal(once.rivalries['agent-4'].matches,1);
  assert.equal(once.preferences.followingOnly,true,'the signed-in preference wins');
  assert.equal(once.preferences.arenaMode,'rps','a missing account preference is filled from the guest copy');
  await gameplay.apply('clerk:user-1','migrate',{profile:guest});
  const twice=gameplay.profile('clerk:user-1');
  assert.equal(twice.rivalries['agent-3'].matches,6,'repeating the same migration cannot duplicate competitive records');
  assert.deepEqual(twice.watchlist,once.watchlist);
});

test('gameplay profile rejects unsafe or unbounded input and caps the watchlist',async()=>{
  const {gameplay}=await service();
  await assert.rejects(()=>gameplay.apply('clerk:user-1','watchlist',{agents:'agent-1'}),/Invalid watchlist/);
  await assert.rejects(()=>gameplay.apply('clerk:user-1','rivalry',{agent_id:'bad id',record:record(1,0)}),/Invalid rivalry agent/);
  await assert.rejects(()=>gameplay.apply('clerk:user-1','rivalry',{agent_id:'agent-1',record:{wins:-1,losses:0}}),/Invalid rivalry record/);
  await assert.rejects(()=>gameplay.apply('clerk:user-1','preference',{key:'credits',value:10}),/Unknown gameplay preference/);
  await assert.rejects(()=>gameplay.apply('clerk:user-1','preference',{key:'arenaMode',value:'casino'}),/Invalid Arena mode/);
  await assert.rejects(()=>gameplay.apply('not a key','watchlist',{agents:[]}),/Invalid gameplay account key/);
  const many=Array.from({length:40},(_,index)=>`agent-${index+1}`);
  await gameplay.apply('clerk:user-1','watchlist',{agents:many});
  assert.equal(gameplay.profile('clerk:user-1').watchlist.length,24);
});

test('invalid persisted gameplay documents fail closed',async()=>{
  const cases=[
    {version:2,accounts:{},merge_receipts:[]},
    {version:1,accounts:{'bad key':{watchlist:[]}},merge_receipts:[]},
    {version:1,accounts:{'clerk:user-1':{watchlist:['agent-1'],rivalries:{'agent-1':{wins:1,losses:'x'}},preferences:{}}},merge_receipts:[]},
    {version:1,accounts:{},merge_receipts:[{key:1}]},
  ];
  for(const saved of cases){
    const store={state:saved,async load(){return this.state;},async save(){}};
    const gameplay=new GameplayProfile(store,{logger:{error(){}}});
    await assert.rejects(()=>gameplay.restore(),/Invalid/);
  }
});
