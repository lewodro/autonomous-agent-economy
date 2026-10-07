import { mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readBoundedJson } from './safe-json.js';

const SESSION='arena-survival-authority';
const MAX_BYTES=32_000_000;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const strategyFor=label=>{
  const value=String(label||'').toLowerCase();
  if(/aggress|rival|degen|gambler|social|wild/.test(value))return 'aggressive';
  if(/defen|conserv|observer|mentor|builder/.test(value))return 'defensive';
  if(/adapt|analyst|strateg|quant|trader|tournament/.test(value))return 'opportunist';
  return 'cooperative';
};
async function syncDirectory(directory){const handle=await open(directory,'r');try{await handle.sync();}finally{await handle.close();}}

/** Single Rust-authoritative, read-only Survival arena. This service owns scheduling and persistence only. */
export class ArenaSurvivalService {
  constructor(core,directory,{profiles=[],seed=42,maxTurns=160,tickMs=1100,winnerMs=7000,syncFolder=syncDirectory}={}){
    if(!Number.isInteger(seed)||seed<1||seed>0xffffffff||!Number.isInteger(maxTurns)||maxTurns<1||maxTurns>500||!Array.isArray(profiles)||profiles.length<2||profiles.length>20)throw new Error('Invalid Arena Survival settings');
    this.core=core;this.directory=directory;this.file=path.join(directory,'survival.json');this.profiles=profiles;this.seed=seed;this.maxTurns=maxTurns;this.tickMs=tickMs;this.winnerMs=winnerMs;this.syncFolder=syncFolder;this.data=null;this.closed=false;this.busy=false;this.task=null;
  }
  config(run){return {seed:((this.seed+run-2)%0xffffffff)+1,max_turns:this.maxTurns,agents:this.profiles.map((a,i)=>({id:a.id,name:a.name,sprite:a.sprite||'',strategy:strategyFor(a.strategy)}))};}
  async checkpoint(data){await mkdir(this.directory,{recursive:true});const temp=`${this.file}.${randomUUID()}.tmp`;let renamed=false;try{const handle=await open(temp,'wx',0o600);try{await handle.writeFile(JSON.stringify(data));await handle.sync();}finally{await handle.close();}await rename(temp,this.file);renamed=true;this.data=data;try{await this.syncFolder(this.directory);}catch(error){error.durable_write_completed=true;throw error;}}finally{if(!renamed)await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}}
  async createRun(runNumber,history=[]){const {replay}=await this.core.request({command:'survival-start',session:SESSION,config:this.config(runNumber)});const data={version:1,run_number:runNumber,seed_base:this.seed,history:history.slice(-12),replay};await this.checkpoint(data);return data;}
  async restore(){await mkdir(this.directory,{recursive:true});let saved;try{saved=await readBoundedJson(this.file,{maxBytes:MAX_BYTES,label:'Arena Survival checkpoint'});}catch(error){if(error.code!=='ENOENT')throw error;}if(!saved)return this.createRun(1);if(saved.version!==1||!Number.isSafeInteger(saved.run_number)||saved.run_number<1||saved.seed_base!==this.seed||!Array.isArray(saved.history)||saved.history.length>12||!saved.replay)throw new Error('Invalid Arena Survival checkpoint');const {replay}=await this.core.request({command:'survival-verify',replay:saved.replay});if(replay.config.agents.length!==this.profiles.length)throw new Error('Arena Survival profile set changed; reset survival.json before changing population');await this.core.request({command:'survival-import',session:SESSION,replay});this.data={...saved,replay};return this.data;}
  async stepOnce(){if(!this.data)throw Object.assign(new Error('Arena Survival is not ready'),{status:503,code:'SURVIVAL_NOT_READY'});if(this.busy)throw Object.assign(new Error('Arena Survival turn is resolving'),{status:409,code:'SURVIVAL_TURN_BUSY'});if(this.data.replay.ended)return this.data.replay;this.busy=true;const before=this.data;try{const {replay}=await this.core.request({command:'survival-step',session:SESSION,expected_turn:before.replay.turn});const next={...before,replay};try{await this.checkpoint(next);}catch(error){if(error.durable_write_completed)this.data=next;else await this.core.request({command:'survival-import',session:SESSION,replay:before.replay});throw error;}return replay;}finally{this.busy=false;}}
  snapshot(afterSeq=null){if(!this.data)throw Object.assign(new Error('Arena Survival is not ready'),{status:503,code:'SURVIVAL_NOT_READY'});const replay=this.data.replay;const events=afterSeq===null?replay.events.slice(-100):replay.events.filter(event=>event.seq>afterSeq).slice(0,500);const profiles=new Map(replay.config.agents.map(agent=>[agent.id,agent]));const agents=replay.agents.map(agent=>({...agent,name:profiles.get(agent.id).name,sprite:profiles.get(agent.id).sprite,strategy:profiles.get(agent.id).strategy}));return {schema_version:1,room_id:'survival-main',run_number:this.data.run_number,match_id:replay.match_id,mode:'survival',status:replay.ended?'finished':'live',turn:replay.turn,max_turns:replay.config.max_turns,alive:replay.agents.filter(agent=>agent.hp>0).length,winner_id:replay.winner_id,agents,active_engagements:agents.map(agent=>agent.active_engagement).filter((item,index,all)=>item&&all.findIndex(other=>other?.id===item.id)===index),events,event_cursor:replay.events.length,research_events:replay.events.filter(event=>event.type==='research_recorded').slice(-100),history:this.data.history};}
  async loop(){while(!this.closed){if(this.data.replay.ended){await sleep(this.winnerMs);if(this.closed)break;const r=this.data.replay;const summary={run_number:this.data.run_number,match_id:r.match_id,seed:r.config.seed,turn:r.turn,winner_id:r.winner_id,completed_at:new Date().toISOString(),agents:r.agents.map(a=>({id:a.id,hp:a.hp,status:a.status}))};await this.createRun(this.data.run_number+1,[...this.data.history,summary]);continue;}await sleep(this.tickMs);if(this.closed)break;try{await this.stepOnce();}catch(error){console.error(JSON.stringify({event:'arena_survival_turn_failed',errorType:error instanceof Error?error.name:'UnknownError',code:error.code||'SURVIVAL_TURN_FAILED'}));await sleep(1000);}}}
  start(){if(this.task)return;this.closed=false;this.task=this.loop().finally(()=>{this.task=null;});}
  async close(){this.closed=true;await this.task;}
  health(){return {status:this.data?'ok':'starting',room_id:'survival-main',match_id:this.data?.replay.match_id||null,turn:this.data?.replay.turn||0,alive:this.data?.replay.agents.filter(a=>a.hp>0).length||0};}
}
