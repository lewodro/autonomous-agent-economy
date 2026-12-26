import * as T from 'three';
import { soundscape } from './audio.js';
import { recordAt } from './records.js';
import { instruments } from './instruments.js';
import { atmosphere } from './atmosphere.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { WorldFrame, WorldRenderer } from '../renderer.js';
import { isInside } from './district.js';
import type { Facing, Position, WorldInput } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { createCafe } from './cafe.js';
import { createCity } from './city.js';
import { createPeople } from './people.js';
import { createStreet } from './street.js';
import { createLandmarks } from './landmarks.js';
import { createHarvest } from './harvest.js';

import { worldToScene } from '../scene-projection.js';
import { CAFE, BODY_RADIUS, CITY_WALLS, Locomotion, followPatrol, safeCityPosition, relativeInput } from './navigation.js';
import { HeldItem } from './items.js';
import { itemPreviewCanvas } from '../item-preview.js';
import { createWilderness, wildernessAreaAt } from './wilderness.js';
import { Cave3D, type CaveQualityName } from '../cave-3d.js';
import { createCaveAudio, type CaveAudio } from '../cave-audio.js';
import type { CaveFloorLayout, CaveRunView } from '../gameplay-contracts.js';
import type { GraphicsQuality } from '../graphics-prefs.js';
export { CAFE };
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const element=(id:string)=>document.getElementById(id)!;
// Preserve mesh/texture budgets. Tier differences are sampling and lighting,
// not new geometry, bigger texture assets or a second scene render.
const CITY_QUALITY={
  low:     {pixels:650000, ratio:1,   shadowSize:0,    shadowHz:0,  fog:.0125, sky:1.24, fill:1.22, env:0,   exposure:1.04},
  balanced:{pixels:1200000,ratio:1,  shadowSize:1024, shadowHz:12, fog:.0118, sky:1.28, fill:1.24, env:.40, exposure:1.06},
  high:    {pixels:2100000,ratio:1.5,shadowSize:2048, shadowHz:30, fog:.011,  sky:1.28, fill:1.19, env:.46, exposure:1.06},
} as const;

export class CityView implements WorldRenderer {
  readonly safe=safeCityPosition;
  readonly followPatrol=followPatrol;
  readonly recordAt=recordAt;
  readonly walls=CITY_WALLS;
  readonly radius=BODY_RADIUS;
  private motion=new Locomotion();
  private scene=new T.Scene();
  private preset:typeof CITY_QUALITY[GraphicsQuality];
  private frameSamples:number[]=[];
  private lastFrame=0;
  private lowMaterials=new Map<T.MeshStandardMaterial,T.MeshLambertMaterial>();
  private lastActors: {id:string;type:string;name:string;position:Position;archetype?:string}[]=[];
  private camera=new T.PerspectiveCamera(66,1,.018,440);
  private renderer:T.WebGLRenderer;
  private cafe:ReturnType<typeof createCafe>;
  private people:ReturnType<typeof createPeople>;
  private street:ReturnType<typeof createStreet>;
  private harvest:ReturnType<typeof createHarvest>;
  private wilderness:ReturnType<typeof createWilderness>;
  private film:ReturnType<typeof atmosphere>;
  private direction=new T.Vector3(12,21,-62);
  private sun=new T.DirectionalLight(0xffda99,5.2);
  private lifetime=new AbortController();
  readonly audio=soundscape(this.lifetime.signal);
  private drawInstruments=instruments(this.lifetime.signal);
  private keys=new Set<string>();
  private yaw=0;
  private pitch=0;
  private start=0;
  private stage:'assets'|'compiling'|'street'|'seat'|'ready'|'playing'='assets';
  private lastWarmFrame=0;
  private warmFrames=0;
  private lastShadow=-Infinity;
  private loaded=false;
  get loading(){return this.stage!=='playing';}
  private boot=element('city-boot');
  private bar=element('city-progress');
  private status=element('city-stage');
  private readonly timeLimit=performance.now()+10000;
  private bob=0;
  private held=new HeldItem();
  private heldFrame=0;
  private cave:Cave3D|null=null;
  private caveAudio:CaveAudio|null=null;
  private caveMode=false;
  private caveState:{view:CaveRunView;player:{x:number;y:number}}|null=null;
  private width=0;
  private height=0;
  private skip=element('skip-sip');
  private compass=element('bearing');
  private district=element('district');
  intro:boolean;

  constructor(private canvas:HTMLCanvasElement,fresh:boolean,private waitForStart:boolean,readonly quality:GraphicsQuality,context:WebGL2RenderingContext){
    const preset=this.preset=CITY_QUALITY[quality];
    this.intro=fresh&&!reduced;
    // The opening click unlocks Web Audio in browsers that block autoplay.
    this.waitForStart ||= this.intro;
    this.renderer=new T.WebGLRenderer({canvas,context});
    // The view model lives under the camera, so the camera joins the scene.
    this.scene.add(this.camera);this.camera.add(this.held.group);this.held.group.visible=false;
    const gpu=this.renderer,scene=this.scene,sun=this.sun;
    gpu.info.autoReset=false;
    gpu.toneMapping=T.ACESFilmicToneMapping;
    gpu.toneMappingExposure=preset.exposure;
    this.film=this.quality==='high'?atmosphere(gpu,this.camera):null;
    gpu.shadowMap.enabled=preset.shadowSize>0;
    gpu.shadowMap.autoUpdate=false;
    gpu.shadowMap.type=T.PCFSoftShadowMap;
    scene.background=new T.Color(0xffe3c2);
    scene.fog=new T.FogExp2(0x90adba,preset.fog);
    scene.add(new T.HemisphereLight(0xd3ebff,0x716849,preset.fill),sun,sun.target);
    sun.castShadow=gpu.shadowMap.enabled;
    if(preset.shadowSize)sun.shadow.mapSize.setScalar(preset.shadowSize);
    Object.assign(sun.shadow.camera,{left:-22,right:22,top:22,bottom:-22,near:.3,far:105});
    sun.shadow.normalBias=.026;
    sun.shadow.bias=-.00014;
    sun.shadow.camera.updateProjectionMatrix();
    new HDRLoader().load('/assets/aftergrowth/qwantani_dusk_2_puresky-sky.hdr',sky=>{
      if(this.lifetime.signal.aborted){sky.dispose();return;}
      sky.mapping=T.EquirectangularReflectionMapping;
      scene.background=sky;
      if(preset.env)scene.environment=sky;
      scene.environmentIntensity=preset.env;
      scene.backgroundIntensity=preset.sky;
      scene.backgroundRotation.y=scene.environmentRotation.y=-.6;
    });
    const interior=new T.Scene();
    this.cafe=createCafe(interior);
    const shell=new T.Group();
    shell.add(...interior.children);
    shell.position.set(CAFE.x/M,0,CAFE.y/M);
    scene.add(shell);
    createCity(scene);
    this.street=createStreet(scene);
    createLandmarks(scene);
    this.people=createPeople(scene);
    this.harvest=createHarvest(scene);
    this.wilderness=createWilderness(scene);
    let progress=0;
    T.DefaultLoadingManager.onProgress=(_,done,total)=>{
      if(this.stage!=='assets')return;
      progress=Math.max(progress,.68*done/total);
      this.bar.style.transform='scaleX('+progress+')';
    };
    T.DefaultLoadingManager.onLoad=()=>{this.loaded=true;};
    const play=element('city-play');
    play.addEventListener('click',()=>{
      this.waitForStart=false;
      play.hidden=true;
      canvas.focus();
    },{signal:this.lifetime.signal});
    this.bind();
    this.setIntro(this.intro);
    element('field-overlay').hidden=false;
  }

  private async prepare(){
    if(this.quality==='low')this.simplifyLighting();
    if(this.quality==='high'){
      // Sharpen authored tiled surfaces at grazing angles using existing mipmaps.
      const max=Math.min(8,this.renderer.capabilities.getMaxAnisotropy());
      this.scene.traverse(node=>{
        if(!(node instanceof T.Mesh))return;
        for(const material of [node.material].flat()){
          const map=(material as T.MeshStandardMaterial).map;
          if(map?.generateMipmaps&&map.anisotropy>1&&map.anisotropy<max){map.anisotropy=max;map.needsUpdate=true;}
        }
      });
    }
    this.stage='compiling';
    this.status.textContent='Preparing light and shadows';
    this.bar.style.transform='scaleX(.76)';
    try{
      if(this.film)await this.film.compile(this.scene);
      else await this.renderer.compileAsync(this.scene,this.camera);
    }catch(error){
      console.warn('Shader warm-up unavailable',error);
    }
    this.stage='street';
  }

  private setIntro(active:boolean){
    this.intro=active;
    // Let the browser lay out the HUD underneath the loading screen before
    // hiding it for the shot. Its first paint needn't block the handoff.
    document.body.classList.toggle('sipping',active&&!this.loading);
    this.skip.hidden=!active;
  }
  private bind(){
    const canvas=this.canvas,opts={signal:this.lifetime.signal};
    let drag:number|null=null,px=0,py=0;
    element('city-jump').addEventListener('pointerdown',e=>{
      e.preventDefault();
      if(!this.intro)this.motion.jump();
    },opts);
    this.skip.addEventListener('click',()=>{this.setIntro(false);canvas.focus();},opts);
    canvas.addEventListener('pointerdown',e=>{
      if(drag!==null)return;
      drag=e.pointerId;px=e.clientX;py=e.clientY;
      canvas.setPointerCapture(drag);
    },opts);
    canvas.addEventListener('lostpointercapture',()=>{drag=null;},opts);
    canvas.addEventListener('pointermove',e=>{
      const locked=document.pointerLockElement===canvas;
      if(!locked&&drag!==e.pointerId)return;
      const dx=locked?e.movementX:e.clientX-px,dy=locked?e.movementY:e.clientY-py;
      px=e.clientX;py=e.clientY;
      if(this.loading||this.intro)return;
      this.yaw-=dx*(locked?.0023:.005);
      this.pitch=T.MathUtils.clamp(this.pitch-dy*(locked?.0023:.004),-1.38,1.38);
    },opts);
    canvas.addEventListener('dblclick',()=>{
      if(!this.intro)canvas.requestPointerLock?.()?.catch(()=>{});
    },opts);
    canvas.addEventListener('keydown',e=>{
      if(this.loading)return;
      this.keys.add(e.code);
      if(e.code==='KeyH'&&!e.repeat&&!this.intro)document.body.classList.toggle('clear-view');
      if(e.code==='Escape'||e.code==='KeyT')document.body.classList.remove('clear-view');
      if(e.code==='Space'&&!e.repeat){e.preventDefault();if(this.intro)this.setIntro(false);else this.motion.jump();}
    },opts);
    window.addEventListener('keyup',e=>this.keys.delete(e.code),opts);
    canvas.addEventListener('blur',()=>this.keys.clear(),opts);
    const observer=new MutationObserver(()=>{
      if(document.pointerLockElement===canvas&&document.querySelector('dialog[open]'))document.exitPointerLock();
    });
    document.querySelectorAll('dialog').forEach(d=>observer.observe(d,{attributes:true,attributeFilter:['open']}));
    opts.signal.addEventListener('abort',()=>observer.disconnect());
  }
  get speed(){return this.keys.has('ShiftLeft')||this.keys.has('ShiftRight')?100:54;}
  get sprinting(){return this.keys.has('ShiftLeft')||this.keys.has('ShiftRight');}
  /** Raw yaw for cave movement/HUD without exposing input internals. */
  get headingYaw(){return this.yaw;}
  /** True while the renderer is showing a cave floor instead of the city. */
  get inCave(){return this.caveMode;}
  /** Enter cave rendering mode for a server-provided floor layout. */
  enterCave(layout:CaveFloorLayout):void{
    if(!this.cave){
      this.cave=new Cave3D(this.canvas,{
        renderer:this.renderer,mode:'first-person',quality:this.quality as CaveQualityName,
        reduced,overlay:document.getElementById('cave-floats'),
      });
      this.caveAudio=createCaveAudio();
      this.cave.resize(this.width||this.canvas.clientWidth,this.height||this.canvas.clientHeight);
    }
    this.caveMode=true;
    this.caveState=null;
    this.cave.setLevel(layout);
    document.body.classList.add('in-cave');
  }
  /** Leave cave mode; the city scene and state were preserved untouched. */
  leaveCave():void{
    this.caveMode=false;
    this.caveState=null;
    this.lastFrame=0;
    this.cave?.dispose();this.cave=null;
    this.caveAudio?.dispose();this.caveAudio=null;
    document.body.classList.remove('in-cave');
  }
  /** Update the cave view state; layout changes rebuild the bounded scene. */
  updateCave(view:CaveRunView,player:{x:number;y:number}):void{
    this.caveState={view,player:{...player}};
    this.cave?.sync(view);
  }
  caveDiagnostics(){return this.cave?.diagnostics()??null;}
  /** Presentation-only cave combat feedback; the server owns the result. */
  caveAttack(){this.cave?.attack();this.caveAudio?.attack();}
  cavePotion(){this.cave?.potion();}
  caveDefend(){this.cave?.defend();}
  get heading():Facing{
    return (['up','left','down','right'] as const)[((Math.round(this.yaw*2/Math.PI)%4)+4)%4]!;
  }
  controls(input:WorldInput,dt:number,position:Position):WorldInput{
    if(this.caveMode){
      const turn=Number(this.keys.has('ArrowLeft'))-Number(this.keys.has('ArrowRight'));
      this.yaw+=turn*dt*1.85;
      return relativeInput(turn?{...input,x:0}:input,this.yaw);
    }
    this.motion.tick(position,dt);
    if(this.intro){
      if(input.x||input.y||input.interact)this.setIntro(false);
      return {x:0,y:0,interact:false};
    }
    const turn=Number(this.keys.has('ArrowLeft'))-Number(this.keys.has('ArrowRight'));
    this.yaw+=turn*dt*1.85;
    return relativeInput(turn?{...input,x:0}:input,this.yaw);
  }
  // A nearby visitor can be inspected when in front of the camera. Keep
  // gathering, venue entrances and quests reachable while other players pass.
  facing(p:Position,from:Position){
    const dx=p.x-from.x,dz=p.y-from.y;
    const distance=Math.hypot(dx,dz);
    return distance>5&&distance<64&&(-dx*Math.sin(this.yaw)-dz*Math.cos(this.yaw))>.94*distance;
  }
  readonly blocked=this.motion.blocked;
  viewport(){return {width:this.canvas.clientWidth,height:this.canvas.clientHeight};}
  project(p:Position,box:DOMRect){
    const v=new T.Vector3(p.x/M,2.3,p.y/M);
    if(v.distanceTo(this.camera.position)<1)return {x:box.width/2,y:box.height*.67};
    v.project(this.camera);
    if(v.z>1||v.z< -1)return null;
    return {x:(v.x+1)*box.width*.5,y:(1-v.y)*box.height*.5};
  }

  render(frame:WorldFrame){
    const {width,height}=this.viewport();
    if(!width||!height||document.hidden)return;
    if(this.width&&document.querySelector('dialog[open]')){this.lastFrame=0;return;}
    const {camera,renderer,sun}=this;
    if(width!==this.width||height!==this.height){
      this.width=width;this.height=height;
      renderer.setPixelRatio(Math.min(devicePixelRatio,this.preset.ratio,Math.sqrt(this.preset.pixels/(width*height))));
      renderer.setSize(width,height,false);
      camera.aspect=width/height;
      camera.fov=width<height?81:66;
      camera.updateProjectionMatrix();
      this.cave?.resize(width,height);
    }
    // Cave mode renders the shared streamed 3D cave through the same WebGL
    // renderer. The city scene, sun and simulation state stay untouched.
    if(this.caveMode&&this.caveState&&this.cave){
      const {view,player}=this.caveState,time=frame.time;
      this.heldFrame=time;this.lastFrame=time;
      const moving=frame.actors[0]?.movementState==='walking';
      this.held.group.visible=false;
      const nearest=view.monsters.filter(monster=>monster.alive)
        .reduce((best,monster)=>Math.min(best,Math.hypot(monster.x-player.x,monster.y-player.y)),Infinity);
      this.caveAudio?.update({
        x:player.x,y:player.y,hp:view.player.hp,moving,
        monsterDistance:Number.isFinite(nearest)?nearest:9999,level:view.depth,
      },time);
      if(this.district.textContent!==`DEPTH ${view.depth} · ${view.level_name}`)this.district.textContent=`DEPTH ${view.depth} · ${view.level_name}`;
      if(this.compass.textContent!=='CAVE')this.compass.textContent='CAVE';
      renderer.info.reset();
      this.cave.render({time,view,local:player,moving,yaw:this.yaw,pitch:this.pitch});
      return;
    }
    this.lastActors=frame.actors.map(a=>({id:a.id,type:a.type,name:a.name,position:{...a.position},archetype:a.agentAppearance}));
    if(!this.loading&&this.lastFrame){this.frameSamples.push(frame.time-this.lastFrame);if(this.frameSamples.length>300)this.frameSamples.shift();}
    const heldDelta=this.heldFrame?Math.min(.1,Math.max(0,(frame.time-this.heldFrame)/1000)):0;
    this.heldFrame=frame.time;
    this.lastFrame=frame.time;
    const player=frame.actors[0]!,p=player.position,t=frame.time/1000;
    const {x,z}=worldToScene(p);
    if(this.stage==='compiling')return;
    if(this.stage==='assets'&&!this.loaded&&frame.time<this.timeLimit)return;
    if(this.stage==='ready'&&this.waitForStart){
      const play=element('city-play');
      if(play.hidden){
        this.status.textContent='Daybreak Café';
        play.hidden=false;
        play.focus();
      }
      return;
    }
    if(this.stage==='ready'&&(frame.time-this.lastWarmFrame<65||++this.warmFrames>=3)){
      this.start=t;
      this.stage='playing';
      this.setIntro(this.intro);
      this.boot.classList.add('fade');
      setTimeout(()=>{this.boot.hidden=true;},350);
      performance.mark('city-ready');
    }
    if(this.loading){
      this.start=t;
      this.lastWarmFrame=frame.time;
    }
    if(this.intro&&(t-this.start>=8||Math.hypot(p.x-CAFE.x,p.y-CAFE.y)>2))this.setIntro(false);
    const pose=this.cafe.pose(this.intro?t-this.start:8);
    if(!this.loading)this.audio.update(frame.actors,this.yaw,t,this.intro?t-this.start:undefined,this.motion.inAir);
    this.bob+=((!reduced&&!this.motion.inAir&&player.movementState==='walking'?1:0)-this.bob)*.14;
    camera.position.set(x,pose.height+this.motion.height-.019*this.bob*Math.cos(this.audio.phase*Math.PI*2),z);
    camera.rotation.set(this.intro?pose.pitch:this.pitch,this.intro?pose.yaw:this.yaw,0,'YXZ');
    // Cover both views before starting the clock. Upload street meshes now
    // so looking up from the cup does not compile new shaders mid-shot.
    if(this.stage==='street'&&this.intro){
      camera.position.y=1.68;
      camera.rotation.set(0,0,0,'YXZ');
    }
    camera.updateMatrixWorld();
    this.held.group.visible=!this.intro&&!this.loading&&Boolean(this.held.equipped);
    this.held.update(heldDelta,{moving:player.movementState==='walking'});
    // Re-centre the local shadow camera in steps to keep still surfaces stable.
    const sx=Math.round(x/4)*4,sz=Math.round(z/4)*4;
    if(this.preset.shadowHz&&(this.loading||t-this.lastShadow>=1/this.preset.shadowHz||sun.target.position.x!==sx||sun.target.position.z!==sz)){
      renderer.shadowMap.needsUpdate=true;
      this.lastShadow=t;
    }
    sun.target.position.set(sx,0,sz);
    sun.position.copy(sun.target.position).add(this.direction);
    this.people(frame.actors.slice(1),t,camera);
    this.street(x,z,t,camera);
    this.wilderness.update(x,z,camera);
    this.harvest(frame);
    if(this.stage==='assets'){
      void this.prepare();
      return;
    }
    if(this.loading||!this.intro)this.drawInstruments(frame,this.yaw);
    const label=frame.guide;
    const delta=label?Math.atan2(label.target.x-p.x,p.y-label.target.y)+this.yaw:0;
    const arrow=['↑','↗','→','↘','↓','↙','←','↖'][((Math.round(delta*4/Math.PI)%8)+8)%8];
    const heading=['N','NE','E','SE','S','SW','W','NW'][((Math.round(-this.yaw*4/Math.PI)%8)+8)%8];
    const needle=label?arrow+'   '+label.label+'   '+Math.round(Math.hypot(label.target.x-p.x,label.target.y-p.y)/M)+' m':heading!;
    if(this.compass.textContent!==needle)this.compass.textContent=needle;
    const where=isInside(x,z)?.name??wildernessAreaAt(x,z)??(Math.abs(x-CAFE.x/M)<5.6&&Math.abs(z-CAFE.y/M+1)<4.2?'DAYBREAK CAFÉ':'LAST SEAT   /   '+heading);
    if(this.district.textContent!==where)this.district.textContent=where;
    if(this.quality==='low')this.simplifyLighting();
    renderer.info.reset();
    if(this.film)this.film.draw(this.scene,this.direction,this.intro?1-T.MathUtils.smoothstep(t-this.start,4.6,6.9):0);
    else renderer.render(this.scene,camera);
    if(this.stage==='street'){
      this.status.textContent='Entering the district';
      this.bar.style.transform='scaleX(.94)';
      this.stage='seat';
    }else if(this.stage==='seat'){
      this.bar.style.transform='scaleX(1)';
      this.stage='ready';
    }
  }

  /** Keep every authored mesh/texture, but avoid expensive PBR IBL on Low. */
  private simplifyLighting(){
    this.scene.traverse(node=>{
      if(!(node instanceof T.Mesh))return;
      const convert=(source:T.Material):T.Material=>{
        if(!(source instanceof T.MeshStandardMaterial))return source;
        let low=this.lowMaterials.get(source);
        if(!low){
          low=new T.MeshLambertMaterial({
            color:source.color,map:source.map,emissive:source.emissive,
            emissiveMap:source.emissiveMap,emissiveIntensity:source.emissiveIntensity,
            alphaMap:source.alphaMap,alphaTest:source.alphaTest,opacity:source.opacity,
            transparent:source.transparent,side:source.side,vertexColors:source.vertexColors,
            depthWrite:source.depthWrite,depthTest:source.depthTest,flatShading:source.flatShading,
            fog:source.fog,toneMapped:source.toneMapped,
          });
          low.name=source.name;
          // Weathering and authored vertex effects use the shared shader chunks.
          low.onBeforeCompile=source.onBeforeCompile;
          this.lowMaterials.set(source,low);
          const simplified=low;
          source.addEventListener('dispose',()=>{simplified.dispose();this.lowMaterials.delete(source);});
        }
        return low;
      };
      node.material=Array.isArray(node.material)?node.material.map(convert):convert(node.material);
    });
  }

  /** Rendered HUD preview for an item id, or null when no model exists. */
  itemPreview(itemId:string,scale=2){return itemPreviewCanvas(itemId,scale);}
  /** Equip a view model for an existing item id; null clears it. */
  setHeldItem(itemId:string|null){this.held.equip(itemId);this.held.group.visible=!this.intro&&!this.loading&&Boolean(itemId);}
  /** Play the short use arc; no gameplay state is touched. */
  swingItem(){this.held.swing();}

  diagnostics(){
    const info=this.renderer.info;const times=[...this.frameSamples].sort((a,b)=>a-b);
    return {quality:this.quality,ready:!this.loading,inCave:this.caveMode,cave:this.caveDiagnostics(),actors:this.lastActors,entities:this.people.snapshot(),yaw:this.yaw,drawCalls:info.render.calls,triangles:info.render.triangles,geometries:info.memory.geometries,textures:info.memory.textures,programs:info.programs?.length,frames:times.length,meanMs:times.length?times.reduce((a,b)=>a+b,0)/times.length:null,p95Ms:times[Math.floor(times.length*.95)]??null};
  }

  destroy(){
    this.lifetime.abort();
    this.cave?.dispose();this.cave=null;
    this.caveAudio?.dispose();this.caveAudio=null;
    this.held.dispose();
    this.wilderness.dispose();
    this.people.dispose();
    T.DefaultLoadingManager.onLoad=()=>{};
    T.DefaultLoadingManager.onProgress=()=>{};
    const textures=new Set<T.Texture>();
    this.scene.traverse(node=>{
      if(node instanceof T.Mesh||node instanceof T.Points||node instanceof T.Sprite){
        node.geometry.dispose();
        for(const material of [node.material].flat()){
          for(const value of Object.values(material))if(value instanceof T.Texture)textures.add(value);
          for(const value of Object.values(material.userData.textures??{}))if(value instanceof T.Texture)textures.add(value);
          material.dispose();
        }
      }
    });
    textures.forEach(texture=>texture.dispose());
    if(this.scene.background instanceof T.Texture)this.scene.background.dispose();
    this.film?.dispose();
    this.sun.shadow.dispose();
    for(const source of [...this.lowMaterials.keys()])source.dispose();
    this.lowMaterials.clear();
    this.renderer.dispose();
  }
}
