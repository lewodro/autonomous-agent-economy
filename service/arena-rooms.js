import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';
import { configureRun } from '../src/config.js';
import { createState } from '../src/economy.js';
import { Orchestrator, eligibility } from '../src/orchestrator.js';
import { validateState } from '../src/storage.js';
import { withStorageFailure } from './http-error.js';
import { migrateAgentMind } from './agent-mind.js';

const SLOTS = [['rps-1','rps'],['rps-2','rps'],['ttt-1','tictactoe'],['ttt-2','tictactoe']];
const MAX_STEP_RETRIES = 3;
const RECENT_FINISH_MS = 15_000;
const fresh = () => configureRun({ seed: randomInt(1, 4294967296), rounds:64 });
const completionTime = ({run,match}) => run.state.events.find(event=>event.type==='GAME_FINISHED'&&event.data.matchId===match.id)?.time||'';
/** Bounded, free-to-watch simulations. Never calls the Rust/funded/wallet runtimes. */
export class ArenaRoomPool {
  constructor(directory, { stageMs=1000, restMs=2500, retryMs=500, storageRecoveryMs=30_000, agentOverride=null, onMatch=null, collection=null }={}) {
    this.directory=directory;this.stageMs=stageMs;this.restMs=restMs;this.retryMs=retryMs;this.storageRecoveryMs=Math.max(100,Number(storageRecoveryMs)||30_000);this.agentOverride=agentOverride;this.onMatch=onMatch;this.collection=collection;this.rooms=new Map();this.recentFinishes=new Map();this.closed=false;this.waiters=new Set();this.tasks=new Set();
  }
  async restore() {
    await mkdir(this.directory,{recursive:true});
    for(const [id,game] of SLOTS) {
      let saved, archived=new Set();
      try { saved=this.collection?await this.collection.get(id):JSON.parse(await readFile(path.join(this.directory,id+'.json'),'utf8')); }
      catch(error){if(error.code!=='ENOENT')throw error;}
      if(saved) {
        if(saved.version!==1||saved.id!==id||saved.game!==game||(saved.previous!==undefined&&!Array.isArray(saved.previous))||(saved.previous_run_ids!==undefined&&!Array.isArray(saved.previous_run_ids)))throw new Error(`Invalid arena checkpoint: ${id}`);
        // The hot checkpoint keeps only the current run and references to the
        // archived previous runs; older checkpoints may still inline them.
        if(this.collection&&Array.isArray(saved.previous_run_ids)){
          const previous=[];
          for(const runId of saved.previous_run_ids.slice(0,3)) {
            if(!/^[a-f0-9-]{36}$/.test(runId))throw new Error(`Invalid arena run: ${id}`);
            const archive=await this.collection.get(`run-${runId}`);
            if(!archive||archive.runId!==runId||!archive.state)throw new Error(`Arena archive is missing: ${id}`);
            previous.push({runId,state:archive.state});archived.add(runId);
          }
          saved={...saved,previous};
        } else saved={...saved,previous:Array.isArray(saved.previous)?saved.previous:[]};
        if(saved.previous.length>3)throw new Error(`Invalid arena checkpoint: ${id}`);
        for(const run of [saved,...saved.previous]) {
          if(!/^[a-f0-9-]{36}$/.test(run.runId)||!run.state||run.state.matches.length>64)throw new Error(`Invalid arena run: ${id}`);
          run.state=await validateState(run.state,{agentOverride:this.agentOverride});
          if(run.state.matches.some(m=>(m.type||'rps')!==game))throw new Error(`Arena game mismatch: ${id}`);
        }
      } else saved={version:1,id,game,runId:randomUUID(),state:fresh(),previous:[]};
      this.applyAgentOverride(saved.state);for(const run of saved.previous)this.applyAgentOverride(run.state);
      const state=structuredClone(saved.state),latest=state.matches.filter(match=>match.status==='settled').at(-1);
      const lastCompletedAt=latest?Date.parse(completionTime({run:{state},match:latest})):0;
      this.rooms.set(id,{saved,archived,state,phase:'waiting',status:'waiting',current:latest||null,finishedAt:Number.isFinite(lastCompletedAt)?lastCompletedAt:0});
      if(latest&&Number.isFinite(lastCompletedAt)&&Date.now()-lastCompletedAt<RECENT_FINISH_MS){
        for(const agentId of latest.players)this.recentFinishes.set(agentId,{roomId:id,at:lastCompletedAt});
      }
    }
  }
  listRooms() {
    const now=Date.now();
    return [...this.rooms.entries()].map(([id,r])=>({id,game:r.saved.game,
      status:r.finishedAt&&now-r.finishedAt<RECENT_FINISH_MS&&['finished','resetting','waiting'].includes(r.status)?'finished':r.status,
      phase:r.phase,mode:'simulation',runId:r.saved.runId,
      matchId:r.current?.id||null,participants:(r.current?.players||[]).map(pid=>{
        const a=r.state.agents.find(a=>a.id===pid);return {id:pid,name:a.name,sprite:a.sprite};
      }),url:`/arena/${r.saved.game}/${id}`}));
  }
  health() {
    const failed=[...this.rooms.values()].filter(room=>room.status==='failed').sort((a,b)=>a.saved.id.localeCompare(b.saved.id));
    return {status:failed.length?'degraded':'ok',roomCount:this.rooms.size,failedRooms:failed.map(room=>room.saved.id),
      failures:failed.map(room=>({id:room.saved.id,code:room.lastError?.code||null,type:room.lastError?.type||null,at:room.lastError?.at||null}))};
  }
  getRoom(id) {
    const room=this.rooms.get(id);if(!room)throw Object.assign(new Error('Room not found'),{status:404});
    const state=structuredClone(room.state);
    delete state.events; // Full verified ledgers are available through the explicit log route.
    return {room:this.listRooms().find(r=>r.id===id),state,phase:room.phase,current:structuredClone(room.current)};
  }
  runs() {return [...this.rooms.values()].flatMap(r=>[r.saved,...r.saved.previous].map(run=>({...run,roomId:r.saved.id,game:r.saved.game})));}
  setAgentOverride(agentOverride) { this.agentOverride=agentOverride||null;for(const room of this.rooms.values()){this.applyAgentOverride(room.state);this.applyAgentOverride(room.saved.state);for(const run of room.saved.previous)this.applyAgentOverride(run.state);} }
  applyAgentOverride(state) { if(!this.agentOverride||!Array.isArray(state?.agents))return;const agent=state.agents.find(value=>value.id==='agent-1');if(!agent)return;agent.name=this.agentOverride.name;agent.strategy=this.agentOverride.strategy;agent.sprite=this.agentOverride.sprite||agent.sprite;agent.mind=this.agentOverride.mind; }
  profiles() {
    // Start with retained epochs oldest-first so timestamp ties remain chronological.
    const chronologicalRuns=this.runs().reverse();
    const bases=createState().agents;if(this.agentOverride){const base=bases.find(value=>value.id==='agent-1');if(base){base.name=this.agentOverride.name;base.strategy=this.agentOverride.strategy;base.sprite=this.agentOverride.sprite||base.sprite;base.mind=this.agentOverride.mind;}}
    return bases.map(base=>{
      const entries=chronologicalRuns.flatMap(run=>run.state.matches.filter(m=>m.status==='settled'&&m.players.includes(base.id)).map(match=>({run,match})))
        .sort((a,b)=>completionTime(a).localeCompare(completionTime(b)));
      const wins=entries.filter(({match})=>match.result!=='draw'&&match.players[match.result==='a'?0:1]===base.id).length;
      const draws=entries.filter(({match})=>match.result==='draw').length;
      const latest=entries.at(-1);
      const active=this.listRooms().find(r=>['live','starting'].includes(r.status)&&r.participants.some(a=>a.id===base.id));
      const recent=this.recentFinishes.get(base.id);
      const recentRoom=recent&&Date.now()-recent.at<RECENT_FINISH_MS&&!active?recent.roomId:null;
      if(recent&&!recentRoom)this.recentFinishes.delete(base.id);
      const linked=active||this.listRooms().find(r=>r.status==='finished'&&r.participants.some(a=>a.id===base.id))||
        (recentRoom?{id:recentRoom,status:'finished'}:undefined);
      return {id:base.id,name:base.name,sprite:base.sprite,strategy:base.strategy,wins,draws,losses:entries.length-wins-draws,matches:entries.length,scope:'retained arena runs',
        recentWinner:!!latest&&latest.match.result!=='draw'&&latest.match.players[latest.match.result==='a'?0:1]===base.id,
        roomId:linked?.id||null,arenaStatus:active?'fighting':linked?.status==='finished'?'finished':'queued',
        memory:entries.slice(-6).map(({run,match})=>({...run.state.agents.find(a=>a.id===base.id).memory.find(m=>m.matchId===match.id),runId:run.runId,game:run.game})),
        latestMatch:latest?{runId:latest.run.runId,matchId:latest.match.id,game:latest.run.game}:null,mind:base.mind||migrateAgentMind(base)};
    });
  }
  statistics() {
    const runs=this.runs(),matches=runs.flatMap(run=>run.state.matches.filter(match=>match.status==='settled').map(match=>({run,match})));
    const summarize=game=>{
      const entries=matches.filter(({run})=>run.game===game);
      return {matches:entries.length,draws:entries.filter(({match})=>match.result==='draw').length,
        decisions:entries.reduce((sum,{match})=>sum+(game==='tictactoe'?match.moves.length:Object.keys(match.reveals||{}).length),0)};
    };
    const agents=this.profiles().filter(agent=>agent.matches>0).map(agent=>({...agent,win_rate:Math.round(agent.wins/agent.matches*1000)/10}))
      .sort((a,b)=>b.wins-a.wins||b.matches-a.matches||a.name.localeCompare(b.name));
    const completedAt=matches.map(({run,match})=>completionTime({run,match})).filter(Boolean).sort().at(-1)||null;
    return {scope:'verified retained arena runs',updated_at:completedAt,totals:{matches:matches.length,
      decisions:summarize('rps').decisions+summarize('tictactoe').decisions,
      draws:matches.filter(({match})=>match.result==='draw').length},games:{rps:summarize('rps'),tictactoe:summarize('tictactoe')},agents};
  }
  history() {
    return this.runs().reverse().flatMap(run=>run.state.matches.map(match=>({runId:run.runId,roomId:run.roomId,game:run.game,id:match.id,result:match.result,
      players:match.players.map(id=>({id,name:run.state.agents.find(a=>a.id===id).name})),
      moves:match.type==='tictactoe'?match.moves.map((move,i)=>({turn:i+1,agent:move.agentId,action:'place',cell:[Math.floor(move.cell/3),move.cell%3]}))
        :match.players.map(id=>({round:1,agent:id,action:match.reveals[id].move})),
      completedAt:run.state.events.find(e=>e.type==='GAME_FINISHED'&&e.data.matchId===match.id)?.time,
      logUrl:`/api/arena/logs/${run.runId}`}))).sort((a,b)=>(a.completedAt||'').localeCompare(b.completedAt||'')).reverse().slice(0,60);
  }
  log(runId) {
    const run=this.runs().find(r=>r.runId===runId);
    if(!run)throw Object.assign(new Error('This retained run is no longer available'),{status:404});
    return structuredClone({version:1,mode:'simulation',runId,roomId:run.roomId,game:run.game,state:run.state});
  }
  async checkpoint(room) {
    const saved={...room.saved,state:structuredClone(room.state)};
    if(this.collection){
      const keep=new Set(saved.previous.map(run=>run.runId));
      // Archive a rotated run once, before the hot record references it.
      for(const run of saved.previous){
        if(room.archived.has(run.runId))continue;
        await withStorageFailure('arena archive',()=>this.collection.put(`run-${run.runId}`,{version:1,runId:run.runId,state:run.state}));
        room.archived.add(run.runId);
      }
      // The hot checkpoint stays small: the current run plus archive ids.
      const persisted={...saved,previous:[],previous_run_ids:[...keep]};
      await withStorageFailure('arena checkpoint',()=>this.collection.put(saved.id,persisted));
      room.saved=saved;
      // Orphan archives are deleted only after the new hot record is durable.
      for(const runId of [...room.archived]){
        if(keep.has(runId))continue;
        room.archived.delete(runId);
        await this.collection.delete(`run-${runId}`).catch(()=>{});
      }
      return;
    }
    const target=path.join(this.directory,saved.id+'.json'),temp=target+'.'+randomUUID()+'.tmp';
    await withStorageFailure('arena checkpoint',async()=>{await writeFile(temp,JSON.stringify(saved),{mode:0o600});await rename(temp,target);});room.saved=saved;
  }
  async step(id) {
    const room=this.rooms.get(id);if(!room)throw new Error('Unknown room');
    if(room.running)throw new Error('Room is already running');
    // A settled run that keeps failing at settlement would otherwise take the
    // room down until a manual deploy. Rotate it once per process into the
    // bounded `previous` history and start a clean run.
    if(room.status==='failed'&&room.phase==='settle'&&room.lastError?.type!=='StorageError'&&!room.rotatedAfterFailure){
      room.rotatedAfterFailure=true;
      const previousRunId=room.saved.runId;
      room.saved={...room.saved,runId:randomUUID(),state:fresh(),previous:[{runId:previousRunId,state:room.saved.state},...room.saved.previous].slice(0,3)};
      room.state=structuredClone(room.saved.state);
      console.error(JSON.stringify({event:'arena_room_run_rotated',roomId:id,previousRunId}));
    }
    if(room.state.matches.length>=64||room.state.agents.filter(a=>eligibility(room.state,a).eligible).length<2){
      room.saved={...room.saved,runId:randomUUID(),state:fresh(),previous:[{runId:room.saved.runId,state:room.saved.state},...room.saved.previous].slice(0,3)};
      room.state=structuredClone(room.saved.state);
    }
    room.finishedAt=0;room.current=null;room.status='starting';room.running=true;
    const orchestrator=new Orchestrator(room.state,{onStage:async(phase,match)=>{
      // The terminal result is not public until the final checkpoint succeeds.
      room.phase=phase;room.current=match;room.status='live';
      if(this.stageMs)await this.delay(this.stageMs);
    },onSave:()=>this.checkpoint(room)});
    try {await orchestrator.step(null,room.saved.game);room.status='finished';room.lastError=null;room.finishedAt=Date.now();
      for(const agentId of room.current?.players||[])this.recentFinishes.set(agentId,{roomId:id,at:room.finishedAt});
      try{await this.onMatch?.({roomId:id,game:room.saved.game,runId:room.saved.runId,match:room.current});}
      catch(error){console.error(JSON.stringify({event:'arena_match_record_failed',roomId:id,errorType:error instanceof Error?error.name:'UnknownError'}));}}
    catch(error){room.state=structuredClone(room.saved.state);room.current=room.state.matches.at(-1)||null;room.status='failed';
      // Public health reports the error class only: no message, path or SQL.
      room.lastError={code:typeof error?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:null,type:error instanceof Error?error.name:'UnknownError',at:new Date().toISOString()};
      throw error;}
    finally {room.running=false;}
  }
  delay(ms) {if(this.closed)return Promise.resolve();return new Promise(resolve=>{const done=()=>{clearTimeout(timer);this.waiters.delete(done);resolve();};const timer=setTimeout(done,ms);this.waiters.add(done);});}
  start() {
    if(this.started)return;this.started=true;
    for(const id of this.rooms.keys()){
      const task=this.run(id);this.tasks.add(task);void task.then(()=>this.tasks.delete(task),()=>this.tasks.delete(task));
    }
  }
  async run(id) {
    let failures=0;
    while(!this.closed){
      try{await this.step(id);failures=0;}
      catch(error){
        failures++;
        // A database interruption must not permanently strand every room.
        // Keep non-storage failures bounded, but probe storage again at a slow
        // interval while preserving the last committed checkpoint.
        const storageFailure=error?.name==='StorageError';
        const retrying=failures<=MAX_STEP_RETRIES || storageFailure;
        const code=typeof error?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:undefined;
        console.error(JSON.stringify({event:'arena_room_failed',roomId:id,attempt:failures,retrying,errorType:error instanceof Error?error.name:'UnknownError',...(code?{code}:{})}));
        if(!retrying)break;
        await this.delay(failures<=MAX_STEP_RETRIES
          ?Math.min(5000,this.retryMs*2**(failures-1)):this.storageRecoveryMs);
        continue;
      }
      if(!this.closed)await this.delay(this.restMs);
      if(!this.closed){this.rooms.get(id).status='resetting';this.rooms.get(id).phase='waiting';}
    }
  }
  async close(){this.closed=true;for(const done of this.waiters)done();await Promise.allSettled([...this.tasks]);}
}
