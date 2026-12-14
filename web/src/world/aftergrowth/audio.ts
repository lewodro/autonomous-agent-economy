import type { WorldActor, Position } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { isInside, parks, crosses } from './district.js';
import { CAFE } from './navigation.js';
import { FOUNTAIN } from '../map.js';

const clips=['gymnopedie','wind','water','sip','porcelain','chair','cloth','switch',
  'step-land','step-tile','step-soil','step-road'] as const;
type Clip=typeof clips[number];
const storageKey='aftergrowth-audio-v1';
const fountain={x:FOUNTAIN.x+FOUNTAIN.width/2,y:FOUNTAIN.y+FOUNTAIN.height/2};
const beats:[number,Clip,number][]=[[.75,'cloth',.18],[2.38,'sip',.17],[5.27,'porcelain',.30],[6.38,'chair',.17]];

export function floorSound(p:Position){
  const x=p.x/M,z=p.y/M;
  if(isInside(x,z)||(Math.abs(p.x-CAFE.x)<M*5.5&&z>CAFE.y/M-5&&z<CAFE.y/M+3))return 'step-tile';
  if(parks.some(r=>crosses(x,z,r)))return 'step-soil';
  return 'step-road';
}
export function spatial(listener:Position,source:Position,yaw:number){
  const dx=source.x-listener.x,dy=source.y-listener.y;
  const distance=Math.hypot(dx,dy);
  return {pan:(dx*Math.cos(yaw)-dy*Math.sin(yaw))/Math.max(1,distance),metres:distance/M};
}

export function soundscape(signal:AbortSignal){
  const music=document.getElementById('city-music') as HTMLInputElement;
  const effects=document.getElementById('city-effects') as HTMLInputElement;
  const toggle=document.getElementById('city-mute') as HTMLButtonElement;
  const panel=document.getElementById('city-audio')!;
  panel.hidden=false;
  let muted=false;
  try{
    const prefs=JSON.parse(localStorage.getItem(storageKey)??'null');
    if(prefs){
      if(Number.isFinite(prefs.music))music.value=prefs.music;
      if(Number.isFinite(prefs.effects))effects.value=prefs.effects;
      muted=prefs.muted===true;
    }
  }catch{}
  let context:AudioContext|undefined,score:GainNode,fx:GainNode,wind:GainNode,water:GainNode,pan:StereoPannerNode;
  const buffers=new Map<Clip,AudioBuffer>();
  let playing=false,unlocked=false;
  function levels(){
    toggle.textContent=muted?'Unmute sound':'Mute sound';
    toggle.setAttribute('aria-pressed',String(muted));
    if(!context)return;
    score.gain.setTargetAtTime(muted?0:+music.value/100*.64,context.currentTime,.035);
    fx.gain.setTargetAtTime(muted?0:+effects.value/100,context.currentTime,.035);
  }
  function save(){
    levels();
    try{localStorage.setItem(storageKey,JSON.stringify({music:+music.value,effects:+effects.value,muted}));}catch{}
  }
  levels();
  function startLoop(key:Clip,output:AudioNode){
    const buffer=buffers.get(key);
    if(!context||!buffer)return;
    const loop=context.createBufferSource();
    loop.buffer=buffer;loop.loop=true;loop.connect(output);loop.start();
  }
  function unlock(){
    if(document.hidden||signal.aborted||!window.AudioContext)return;
    if(!context){
      try{context=new AudioContext();}
      catch{panel.hidden=true;return;}
      const ctx=context;
      const limiter=ctx.createDynamicsCompressor();
      limiter.threshold.value=-9;limiter.ratio.value=5;limiter.connect(ctx.destination);
      score=ctx.createGain();fx=ctx.createGain();wind=ctx.createGain();water=ctx.createGain();pan=ctx.createStereoPanner();
      score.connect(limiter);fx.connect(limiter);wind.connect(fx);water.connect(pan).connect(fx);
      score.gain.value=fx.gain.value=wind.gain.value=water.gain.value=0;
      levels();
      for(const clip of clips){
        void fetch('/assets/aftergrowth/'+clip+'.mp3',{signal}).then(r=>{
          if(!r.ok)throw Error(String(r.status));
          return r.arrayBuffer();
        }).then(data=>ctx.decodeAudioData(data)).then(buffer=>{
          if(signal.aborted)return;
          buffers.set(clip,buffer);
          if(clip==='gymnopedie')startLoop(clip,score);
          if(clip==='wind')startLoop(clip,wind);
          if(clip==='water')startLoop(clip,water);
        }).catch(e=>{if(!signal.aborted)console.warn('Audio unavailable',clip,e);});
      }
    }
    if(context.state!=='running')void context.resume().catch(()=>{});
    unlocked=true;
  }
  function play(clip:Clip,volume:number,balance=0,rate=1){
    const buffer=buffers.get(clip);
    if(!context||!buffer||muted||context.state!=='running'||!playing)return;
    const source=context.createBufferSource(),gain=context.createGain(),stereo=context.createStereoPanner();
    source.buffer=buffer;source.playbackRate.value=rate;
    gain.gain.value=volume;stereo.pan.value=Math.max(-1,Math.min(1,balance));
    source.connect(gain).connect(stereo).connect(fx);source.start();
  }
  const opts={signal};
  document.addEventListener('pointerdown',unlock,{capture:true,signal});
  document.addEventListener('keydown',unlock,{capture:true,signal});
  document.addEventListener('click',e=>{
    unlock();
    if(e.target instanceof Element&&e.target.closest('button,summary,a'))play('switch',.19);
  },opts);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)void context?.suspend().catch(()=>{});
    else if(unlocked)unlock();
  },opts);
  toggle.addEventListener('click',()=>{muted=!muted;save();},opts);
  for(const slider of [music,effects]){
    slider.addEventListener('input',()=>{muted=false;save();},opts);
    slider.addEventListener('change',()=>{if(slider===effects)play('switch',.32);},opts);
  }
  signal.addEventListener('abort',()=>{buffers.clear();void context?.close();},{once:true});
  let lastTime=-1,air=false,lastMix=-1;
  const feet=new Map<string,{x:number;y:number;distance:number;left:boolean}>();
  function update(actors:readonly WorldActor[],yaw:number,t:number,sip:number|undefined,airborne:boolean){
    playing=true;
    const p=actors[0]!.position;
    if(!context||muted||context.state!=='running'){
      lastTime=sip??8;
      air=airborne;
      feet.clear();
      return;
    }
    if(sip!==undefined){
      for(const [when,sound,volume] of beats)if(lastTime<when&&sip>=when&&sip-when<.25)play(sound,volume,.12);
    }
    lastTime=sip??8;
    if(airborne!==air){play(airborne?'cloth':'step-land',airborne?.27:.57);air=airborne;}
    if(t-lastMix<.032)return;
    lastMix=t;
    const inside=floorSound(p)==='step-tile';
    const basin=spatial(p,fountain,yaw);
    wind.gain.setTargetAtTime(inside?.055:.22,context.currentTime,.36);
    water.gain.setTargetAtTime((inside?.07:.44)/(1+(basin.metres/5)**2),context.currentTime,.12);
    pan.pan.setTargetAtTime(basin.pan*.88,context.currentTime,.06);
    for(const [id] of feet)if(!actors.some(a=>a.id===id))feet.delete(id);
    for(const actor of actors){
      const own=actor===actors[0],q=actor.position;
      const relative=spatial(p,q,yaw);
      if(!own&&relative.metres>11){feet.delete(actor.id);continue;}
      const foot=feet.get(actor.id)??{...q,distance:0,left:false};
      feet.set(actor.id,foot);
      const delta=Math.hypot(foot.x-q.x,foot.y-q.y)/M;
      foot.x=q.x;foot.y=q.y;
      if(delta>1.4||(own&&(air||sip!==undefined))){foot.distance=0;continue;}
      foot.distance+=delta;
      if(foot.distance<(own?1.22:1.05))continue;
      foot.distance=0;foot.left=!foot.left;
      const gain=own?.35:.24*Math.max(0,1-relative.metres/11)**2;
      if(gain>.012)play(floorSound(q),gain,own?(foot.left?-.12:.12):relative.pan,.92+Math.random()*.15);
    }
  }
  return {update,interact:()=>play('switch',.32)};
}
