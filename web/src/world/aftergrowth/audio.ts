import type { WorldActor, Position } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { isInside, parks, crosses, surfaceHeight } from './district.js';
import { CAFE, footHeight } from './navigation.js';
import { FOUNTAIN, PATHS } from '../map.js';
import { WILDERNESS_AREAS, groveMixAt } from './woodland.js';

export const steps=['step-land','step-tile','step-soil','step-road','step-paving','step-wood'] as const;
type Step=typeof steps[number];
const clips=['gymnopedie','wind','water','sip','porcelain','chair','cloth','switch',...steps] as const;
type Clip=typeof clips[number];
const storageKey='aftergrowth-audio-v1';
const fountain={x:FOUNTAIN.x+FOUNTAIN.width/2,y:FOUNTAIN.y+FOUNTAIN.height/2};
const beats:[number,Clip,number][]=[[.75,'cloth',.19],[2.38,'sip',.24],[5.27,'porcelain',.32],[6.38,'chair',.23]];
export const stepLength=.64;

function room(p:Position){
  if(Math.abs(p.x-CAFE.x)<M*5.5&&p.y>CAFE.y-M*5&&p.y<CAFE.y+M*3)return 'cafe';
  return isInside(p.x/M,p.y/M)?.name;
}

export function floorSound(p:Position):Step{
  const x=p.x/M,z=p.y/M;
  if(room(p))return 'step-tile';
  const grade=surfaceHeight(x,z);
  if(footHeight(p)-grade>.7)return 'step-wood';
  if(grade>0)return 'step-paving';
  if(parks.some(r=>crosses(x,z,r)))return 'step-soil';
  return PATHS.some(r=>p.x>=r.x&&p.x<=r.x+r.width&&p.y>=r.y&&p.y<=r.y+r.height)?'step-road':'step-soil';
}

export function spatial(listener:Position,source:Position,yaw:number){
  const dx=source.x-listener.x,dy=source.y-listener.y;
  const distance=Math.hypot(dx,dy);
  return {pan:(dx*Math.cos(yaw)-dy*Math.sin(yaw))/Math.max(1,distance),metres:distance/M};
}

// Each bank contains three interleaved left/right pairs. A foot never repeats
// its previous take. Travel sets the phase, so walking into a wall is silent.
export class Gait {
  private previous?:Position;
  private lastMotion=-Infinity;
  private lastContact=-Infinity;
  private lastTime=0;
  private side=0;
  private takes=[-1,-1];
  phase=.55;
  sample(random=Math.random()){
    const foot=this.side;
    const last=this.takes[foot]!;
    const take=last<0?Math.floor(random*3):(last+1+Math.floor(random*2))%3;
    this.takes[foot]=take;
    this.side=1-foot;
    return take*2+foot;
  }
  advance(q:Position,t:number,grounded:boolean){
    const before=this.previous;
    const dt=t-this.lastTime;
    this.lastTime=t;
    this.previous={...q};
    const d=before?Math.hypot(q.x-before.x,q.y-before.y)/M:0;
    if(!grounded||dt<=0||dt>.25||d>Math.max(.48,dt*8.5)){
      this.phase=.55;
      this.lastMotion=-Infinity;
      if(!grounded)this.lastContact=t;
      return;
    }
    if(d<.0001)return;
    if(t-this.lastMotion>.23)this.phase=.55;
    this.lastMotion=t;
    const pace=Math.min(1,Math.max(0,(d/dt-3.4)/2.5));
    const stride=1.78+.32*pace;
    this.phase+=d/stride;
    if(this.phase<1)return;
    this.phase%=1;
    if(t-this.lastContact<.275)return;
    this.lastContact=t;
    return {pace,take:this.sample()};
  }
}

export function soundscape(signal:AbortSignal){
  const music=document.getElementById('city-music') as HTMLInputElement;
  const effects=document.getElementById('city-effects') as HTMLInputElement;
  const footsteps=document.getElementById('city-steps') as HTMLInputElement;
  const ambience=document.getElementById('city-ambience') as HTMLInputElement;
  const sliders={music,effects,footsteps,ambience};
  const toggle=document.getElementById('city-mute') as HTMLButtonElement;
  const panel=document.getElementById('city-audio')!;
  panel.hidden=false;
  let muted=false;
  try{
    const prefs=JSON.parse(localStorage.getItem(storageKey)??'null');
    if(prefs){
      for(const [key,slider] of Object.entries(sliders))if(Number.isFinite(prefs[key]))slider.value=prefs[key];
      muted=prefs.muted===true;
    }
  }catch{}
  let context:AudioContext|undefined,score:GainNode,fx:GainNode,boots:GainNode,field:GainNode;
  let wind:GainNode,water:GainNode,pan:StereoPannerNode,airFilter:BiquadFilterNode;
  // Woodland bed: dark canopy air, a dry leaf rustle, a narrow whisper band
  // around the broken stone and the cistern spring. All of it is synthesised
  // from the existing wind/water clips plus a short noise buffer, so no new
  // audio assets are downloaded.
  let grove:GainNode,leaves:GainNode,leavesFilter:BiquadFilterNode;
  let whisper:GainNode,whisperFilter:BiquadFilterNode,spring:GainNode,springPan:StereoPannerNode;
  const buffers=new Map<Clip,AudioBuffer>();
  let playing=false,unlocked=false;
  function levels(){
    toggle.textContent=muted?'Unmute sound':'Mute sound';
    toggle.setAttribute('aria-pressed',String(muted));
    if(!context)return;
    const t=context.currentTime;
    score.gain.setTargetAtTime(muted?0:+music.value/100*.64,t,.035);
    fx.gain.setTargetAtTime(muted?0:+effects.value/100*.88,t,.025);
    boots.gain.setTargetAtTime(+footsteps.value/100,t,.025);
    field.gain.setTargetAtTime(+ambience.value/100,t,.05);
  }
  function save(){
    levels();
    const values=Object.fromEntries(Object.entries(sliders).map(([key,slider])=>[key,+slider.value]));
    try{localStorage.setItem(storageKey,JSON.stringify({...values,muted}));}catch{}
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
      score=ctx.createGain();fx=ctx.createGain();boots=ctx.createGain();field=ctx.createGain();
      wind=ctx.createGain();water=ctx.createGain();pan=ctx.createStereoPanner();
      airFilter=ctx.createBiquadFilter();airFilter.type='lowpass';airFilter.Q.value=-3;
      grove=ctx.createGain();leaves=ctx.createGain();leavesFilter=ctx.createBiquadFilter();
      whisper=ctx.createGain();whisperFilter=ctx.createBiquadFilter();spring=ctx.createGain();springPan=ctx.createStereoPanner();
      leavesFilter.type='lowpass';leavesFilter.frequency.value=1200;
      whisperFilter.type='bandpass';whisperFilter.frequency.value=1150;whisperFilter.Q.value=1.6;
      leaves.connect(leavesFilter).connect(grove);
      whisper.connect(whisperFilter).connect(grove);
      spring.connect(springPan).connect(grove);
      grove.connect(field);
      // Keep crowds and jump impacts from pulling the piano down with them.
      const shoeLimit=ctx.createDynamicsCompressor();
      shoeLimit.threshold.value=-23;shoeLimit.knee.value=9;shoeLimit.ratio.value=3;
      shoeLimit.attack.value=.005;shoeLimit.release.value=.13;
      boots.connect(shoeLimit).connect(fx);
      field.connect(airFilter).connect(fx);
      score.connect(limiter);fx.connect(limiter);wind.connect(field);water.connect(pan).connect(field);
      score.gain.value=fx.gain.value=wind.gain.value=water.gain.value=0;
      leaves.gain.value=whisper.gain.value=spring.gain.value=0;
      // Two seconds of brown-ish noise is enough for a seamless leaf bed.
      const noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*2),ctx.sampleRate);
      const samples=noise.getChannelData(0);
      let last=0;
      for(let i=0;i<samples.length;i++){const white=Math.random()*2-1;last=(last+.02*white)/1.02;samples[i]=last*3.2;}
      const rustle=ctx.createBufferSource();rustle.buffer=noise;rustle.loop=true;rustle.connect(leaves);rustle.start();
      levels();
      for(const clip of clips){
        void fetch('/assets/aftergrowth/'+clip+'.mp3',{signal}).then(r=>{
          if(!r.ok)throw Error(String(r.status));
          return r.arrayBuffer();
        }).then(data=>ctx.decodeAudioData(data)).then(buffer=>{
          if(signal.aborted)return;
          buffers.set(clip,buffer);
          if(clip==='gymnopedie')startLoop(clip,score);
          if(clip==='wind'){startLoop(clip,wind);startLoop(clip,whisperFilter);}
          if(clip==='water'){startLoop(clip,water);startLoop(clip,spring);}
        }).catch(e=>{if(!signal.aborted)console.warn('Audio unavailable',clip,e);});
      }
    }
    if(context.state!=='running')void context.resume().catch(()=>{});
    unlocked=true;
  }
  function play(clip:Clip,volume:number,balance=0,rate=1,take?:number){
    const buffer=buffers.get(clip);
    if(!context||!buffer||muted||context.state!=='running'||!playing)return;
    const source=context.createBufferSource(),gain=context.createGain(),stereo=context.createStereoPanner();
    source.buffer=buffer;source.playbackRate.value=rate;
    gain.gain.value=volume;stereo.pan.value=Math.max(-1,Math.min(1,balance));
    source.connect(gain).connect(stereo).connect(take===undefined?fx:boots);
    if(take===undefined)source.start();
    else source.start(0,take*stepLength,stepLength-.015);
  }
  /** A soft two-partial copper bell; the grove supplies the rhythm. */
  function chime(frequency:number,volume:number){
    if(!context||muted||context.state!=='running')return;
    const now=context.currentTime;
    for(const [ratio,level,decay] of [[1,1,2.6],[2.01,.34,1.7],[2.76,.16,1.15]] as const){
      const osc=context.createOscillator(),gain=context.createGain();
      osc.type='sine';osc.frequency.value=frequency*ratio;
      gain.gain.setValueAtTime(0,now);
      gain.gain.linearRampToValueAtTime(volume*level,now+.012);
      gain.gain.exponentialRampToValueAtTime(.0001,now+decay);
      osc.connect(gain).connect(grove);osc.start(now);osc.stop(now+decay+.05);
    }
  }
  const opts={signal};
  document.addEventListener('pointerdown',unlock,{capture:true,signal});
  document.addEventListener('keydown',unlock,{capture:true,signal});
  let lastClick=-Infinity;
  function click(){
    if(performance.now()-lastClick<100)return;
    lastClick=performance.now();
    play('switch',.15,0,.97+.05*Math.random());
  }
  document.addEventListener('click',e=>{
    unlock();
    if(e.target instanceof Element&&e.target.closest('button,summary,a')&&!panel.contains(e.target))click();
  },opts);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)void context?.suspend().catch(()=>{});
    else if(unlocked)unlock();
  },opts);
  toggle.addEventListener('click',()=>{muted=!muted;save();},opts);
  for(const slider of Object.values(sliders)){
    slider.addEventListener('input',save,opts);
    slider.addEventListener('change',()=>{
      if(slider===effects)click();
      if(slider===footsteps&&+footsteps.value>0)play('step-road',.30,0,1,listener.sample());
    },opts);
  }
  signal.addEventListener('abort',()=>{buffers.clear();void context?.close();},{once:true});

  let lastTime=-1,air=false,lastMix=-1,departed=0,lastChime=-Infinity;
  const listener=new Gait();
  const feet=new Map<string,Gait>();
  function update(actors:readonly WorldActor[],yaw:number,t:number,sip:number|undefined,airborne:boolean){
    playing=true;
    const p=actors[0]!.position;
    const stride=listener.advance(p,t,!airborne&&sip===undefined);
    if(!context||muted||context.state!=='running'){
      lastTime=sip??8;air=airborne;feet.clear();return;
    }
    if(sip!==undefined){
      for(const [when,sound,volume] of beats)if(lastTime<when&&sip>=when&&sip-when<.25)play(sound,volume,.12);
    }
    lastTime=sip??8;
    if(airborne!==air){
      if(airborne){departed=t;play('cloth',.15,0,1.14);}
      else{
        const weight=Math.min(1,Math.max(.35,(t-departed)/.8));
        const take=listener.sample();
        play('step-land',.31*weight,0,.96,take);
        play(floorSound(p),.18*weight,.04,1.04,(take+1)%6);
      }
      air=airborne;
    }else if(stride){
      const {take,pace}=stride;
      play(floorSound(p),(.285+.078*pace)*(.95+.10*Math.random()),take%2?.074:-.074,.97+.058*Math.random()+pace*.045,take);
    }
    if(t-lastMix<.045)return;
    lastMix=t;
    const indoors=room(p),basin=spatial(p,fountain,yaw);
    const now=context.currentTime;
    airFilter.frequency.setTargetAtTime(indoors?1450:9800,now,.24);
    wind.gain.setTargetAtTime(indoors?.084:.236,now,.36);
    water.gain.setTargetAtTime((indoors?.056:.33)/(1+(basin.metres/5)**2),now,.19);
    pan.pan.setTargetAtTime(basin.pan*.85,now,.08);
    // Woodland identities cross-fade with position; each component stays soft.
    const woodland=groveMixAt(p.x/M,p.y/M);
    const underCanopy=woodland.wind+woodland.leaves>0;
    const breath=.85+.15*Math.sin(t*.19);
    leaves.gain.setTargetAtTime(underCanopy?(.022+woodland.leaves*.042)*breath:0,now,.45);
    whisper.gain.setTargetAtTime(woodland.whisper*.038,now,.5);
    spring.gain.setTargetAtTime(woodland.water*.05,now,.4);
    leavesFilter.frequency.setTargetAtTime(420+woodland.cutoff*.82,now,.4);
    whisperFilter.frequency.setTargetAtTime(980+Math.sin(t*.31)*240,now,.3);
    const waystation=WILDERNESS_AREAS.find(area=>area.id==='forest-clearing');
    if(waystation){
      const source=spatial(p,{x:waystation.x*M,y:waystation.z*M},yaw);
      springPan.pan.setTargetAtTime(Math.max(-.8,Math.min(.8,source.pan*.7)),now,.2);
    }
    if(woodland.chime>.3&&t-lastChime>6+Math.random()*7){lastChime=t;chime(620+Math.random()*240,woodland.chime*.05);}
    for(const [id] of feet)if(!actors.some(a=>a.id===id))feet.delete(id);
    for(let i=1;i<actors.length;i++){
      const actor=actors[i]!,q=actor.position;
      const relative=spatial(p,q,yaw);
      if(relative.metres>9){feet.delete(actor.id);continue;}
      const foot=feet.get(actor.id)??new Gait();
      feet.set(actor.id,foot);
      const step=foot.advance(q,t,true);
      if(!step||sip!==undefined)continue;
      const gain=.165*(1-relative.metres/9)**2*(room(q)===indoors?1:.18);
      if(gain>.008)play(floorSound(q),gain,relative.pan,.94+.1*Math.random(),step.take);
    }
  }
  return {update,interact:click,get phase(){return listener.phase;}};
}
