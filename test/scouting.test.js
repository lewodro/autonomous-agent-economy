import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyScoutState,loadScoutState,parseScoutState,saveScoutState,scoutButtonState,scoutRecord,settleScouts,toggleScoutPick,SCOUT_LIMIT} from '../web/dist/world/scouting.js';

const pick=(id,name=id.toUpperCase())=>({agentId:id,name});

test('scouting accepts at most three picks and can remove one before settlement',()=>{
  let state=emptyScoutState();
  for(const id of ['agent-1','agent-2','agent-3','agent-4'])state=toggleScoutPick(state,'survival-7-1',pick(id));
  assert.equal(scoutRecord(state,'survival-7-1').picks.length,SCOUT_LIMIT);
  assert.deepEqual(scoutRecord(state,'survival-7-1').picks.map(value=>value.agentId),['agent-1','agent-2','agent-3']);
  state=toggleScoutPick(state,'survival-7-1',pick('agent-2'));
  assert.deepEqual(scoutRecord(state,'survival-7-1').picks.map(value=>value.agentId),['agent-1','agent-3']);
});

test('settlement uses the authoritative placements exactly once',()=>{
  let state=emptyScoutState();
  for(const id of ['agent-1','agent-2','agent-3'])state=toggleScoutPick(state,'survival-7-1',pick(id));
  const placements=new Map([['agent-1',1],['agent-2',3],['agent-3',12]]);
  state=settleScouts(state,'survival-7-1',placements);
  const record=scoutRecord(state,'survival-7-1');
  assert.equal(record.finished,true);
  assert.deepEqual(record.results.map(value=>[value.agentId,value.placement,value.hit,value.top3]),[['agent-1',1,true,true],['agent-2',3,false,true],['agent-3',12,false,false]]);
  assert.equal(record.score,20+18+9);
  assert.deepEqual(state.stats,{matches:1,picks:3,winners:1,top3:2,best:47});
  const settled=settleScouts(state,'survival-7-1',new Map([['agent-1',5]]));
  assert.deepEqual(settled.stats,state.stats,'the same match cannot count twice');
  assert.equal(toggleScoutPick(state,'survival-7-1',pick('agent-4')),state,'a settled match rejects new picks');
});

test('the scout control never invites a pick for an eliminated agent or a settled match',()=>{
  const live=scoutRecord(emptyScoutState(),'survival-7-1');
  assert.deepEqual(scoutButtonState('alive',live,false),{label:'SCOUT',disabled:false});
  assert.deepEqual(scoutButtonState('eliminated',live,false),{label:'ELIMINATED',disabled:true});
  const full={...live,picks:[{agentId:'a',name:'A'},{agentId:'b',name:'B'},{agentId:'c',name:'C'}]};
  assert.deepEqual(scoutButtonState('alive',full,false),{label:'PICKS FULL',disabled:true});
  assert.deepEqual(scoutButtonState('alive',full,true),{label:'REMOVE PICK',disabled:false});
  assert.deepEqual(scoutButtonState('alive',{...live,finished:true},false),{label:'SCOUTING CLOSED',disabled:true});
});

test('a missing placement is recorded honestly as unknown rather than guessed',()=>{
  let state=toggleScoutPick(emptyScoutState(),'survival-7-2',pick('agent-9'));
  state=settleScouts(state,'survival-7-2',new Map());
  assert.deepEqual(scoutRecord(state,'survival-7-2').results,[{agentId:'agent-9',placement:null,hit:false,top3:false}]);
  assert.equal(state.stats.winners,0);
});

test('scout state round-trips through storage and rejects junk',()=>{
  const values=new Map();
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  let state=toggleScoutPick(emptyScoutState(),'survival-7-1',pick('agent-1'));
  state=settleScouts(state,'survival-7-1',new Map([['agent-1',1]]));
  saveScoutState(state,storage);
  assert.deepEqual(loadScoutState(storage),state);
  assert.deepEqual(parseScoutState({version:2,matches:{}}),emptyScoutState());
  assert.deepEqual(parseScoutState({version:1,matches:{'bad id':{matchId:'bad id',picks:[],finished:false,results:[],score:0}}}),emptyScoutState());
  assert.equal(parseScoutState({version:1,matches:{'survival-1-1':{matchId:'survival-1-1',picks:[pick('agent-1'),pick('agent-1')],finished:false,results:[],score:-4}}}).matches['survival-1-1'].score,0);
});
