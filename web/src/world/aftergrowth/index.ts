import * as T from 'three';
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

import { CAFE, BODY_RADIUS, CITY_WALLS, Locomotion, safeCityPosition, relativeInput } from './navigation.js';
export { CAFE };
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const element=(id:string)=>document.getElementById(id)!;

export class CityView implements WorldRenderer {
  readonly safe=safeCityPosition;
  readonly recordAt=recordAt;
  readonly walls=CITY_WALLS;
  readonly radius=BODY_RADIUS;
  private motion=new Locomotion();
  private scene=new T.Scene();
  private camera=new T.PerspectiveCamera(66,1,.018,440);
  private renderer:T.WebGLRenderer;
  private cafe:ReturnType<typeof createCafe>;
  private people:ReturnType<typeof createPeople>;
  private street:ReturnType<typeof createStreet>;
  private harvest:ReturnType<typeof createHarvest>;
  private film:ReturnType<typeof atmosphere>;
  private direction=new T.Vector3(12,21,-62);
  private sun=new T.DirectionalLight(0xffda99,5.2);
  private lifetime=new AbortController();
  private drawInstruments=instruments(this.lifetime.signal);
  private keys=new Set<string>();
  private yaw=0;
  private pitch=0;
  private start=0;
  private prepared=false;
  private readonly timeLimit=performance.now()+10000;
  private bob=0;
  private width=0;
  private height=0;
  private skip=element('skip-sip');
  private compass=element('bearing');
  private district=element('district');
  intro:boolean;

  constructor(private canvas:HTMLCanvasElement,fresh:boolean){
    this.intro=fresh&&!reduced;
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
    const gpu=this.renderer,scene=this.scene,sun=this.sun;
    gpu.toneMapping=T.ACESFilmicToneMapping;
    gpu.toneMappingExposure=1.06;
    this.film=atmosphere(gpu,this.camera);
    gpu.shadowMap.enabled=true;
    gpu.shadowMap.type=T.PCFSoftShadowMap;
    scene.background=new T.Color(0xffe3c2);
    scene.fog=new T.FogExp2(0xa5bcc0,.014);
    scene.add(new T.HemisphereLight(0xd3ebff,0x716849,1.12),sun,sun.target);
    sun.castShadow=true;
    sun.shadow.mapSize.setScalar(innerWidth<800?1024:2048);
    Object.assign(sun.shadow.camera,{left:-22,right:22,top:22,bottom:-22,near:.3,far:115});
    sun.shadow.normalBias=.026;
    sun.shadow.bias=-.00014;
    sun.shadow.camera.updateProjectionMatrix();
    new HDRLoader().load('/assets/aftergrowth/qwantani_dusk_2_puresky-sky.hdr',sky=>{
      if(this.lifetime.signal.aborted){sky.dispose();return;}
      sky.mapping=T.EquirectangularReflectionMapping;
      scene.environment=scene.background=sky;
      scene.environmentIntensity=.36;
      scene.backgroundIntensity=1.35;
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
    T.DefaultLoadingManager.onLoad=()=>{this.prepared=true;};
    this.bind();
    this.setIntro(this.intro);
    element('field-overlay').hidden=false;
  }

  private setIntro(active:boolean){
    this.intro=active;
    document.body.classList.toggle('sipping',active);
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
      if(this.intro)return;
      this.yaw-=dx*(locked?.0023:.005);
      this.pitch=T.MathUtils.clamp(this.pitch-dy*(locked?.0023:.004),-1.38,1.38);
    },opts);
    canvas.addEventListener('dblclick',()=>{
      if(!this.intro)canvas.requestPointerLock?.()?.catch(()=>{});
    },opts);
    canvas.addEventListener('keydown',e=>{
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
  get heading():Facing{
    return (['up','left','down','right'] as const)[((Math.round(this.yaw*2/Math.PI)%4)+4)%4]!;
  }
  controls(input:WorldInput,dt:number,position:Position):WorldInput{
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
    if(this.width&&document.querySelector('dialog[open]'))return;
    const {camera,renderer,sun}=this;
    if(width!==this.width||height!==this.height){
      this.width=width;this.height=height;
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.5,Math.sqrt(2100000/(width*height))));
      renderer.setSize(width,height,false);
      camera.aspect=width/height;
      camera.fov=width<height?81:66;
      camera.updateProjectionMatrix();
    }
    const player=frame.actors[0]!,p=player.position,t=frame.time/1000;
    const x=p.x/M,z=p.y/M;
    if(!this.start||(!this.prepared&&frame.time<this.timeLimit))this.start=t;
    if(this.intro&&(t-this.start>=8||Math.hypot(p.x-CAFE.x,p.y-CAFE.y)>2))this.setIntro(false);
    const pose=this.cafe.pose(this.intro?t-this.start:8);
    this.bob+=((!reduced&&player.movementState==='walking'?1:0)-this.bob)*.14;
    camera.position.set(x,pose.height+this.motion.height+.026*this.bob*Math.sin(t*(this.speed>60?15:10)),z);
    camera.rotation.set(this.intro?pose.pitch:this.pitch,this.intro?pose.yaw:this.yaw,0,'YXZ');
    camera.updateMatrixWorld();
    // Re-centre the local shadow camera in steps to keep still surfaces stable.
    const sx=Math.round(x/4)*4,sz=Math.round(z/4)*4;
    sun.target.position.set(sx,0,sz);
    sun.position.copy(sun.target.position).add(this.direction);
    this.people(frame.actors.slice(1),t,camera);
    this.street(x,z,t);
    this.harvest(frame);
    this.drawInstruments(frame,this.yaw);
    const label=frame.guide;
    const delta=label?Math.atan2(label.target.x-p.x,p.y-label.target.y)+this.yaw:0;
    const arrow=['↑','↗','→','↘','↓','↙','←','↖'][((Math.round(delta*4/Math.PI)%8)+8)%8];
    const heading=['N','NE','E','SE','S','SW','W','NW'][((Math.round(-this.yaw*4/Math.PI)%8)+8)%8];
    const needle=label?arrow+'   '+label.label+'   '+Math.round(Math.hypot(label.target.x-p.x,label.target.y-p.y)/M)+' m':heading!;
    if(this.compass.textContent!==needle)this.compass.textContent=needle;
    const where=isInside(x,z)?.name??(Math.abs(x-CAFE.x/M)<5.6&&Math.abs(z-CAFE.y/M+1)<4.2?'DAYBREAK CAFÉ':'LAST SEAT   /   '+heading);
    if(this.district.textContent!==where)this.district.textContent=where;
    if(this.film)this.film.draw(this.scene,this.direction);
    else renderer.render(this.scene,camera);
  }

  destroy(){
    this.lifetime.abort();
    T.DefaultLoadingManager.onLoad=()=>{};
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
    this.scene.environment?.dispose();
    this.film?.dispose();
    this.sun.shadow.dispose();
    this.renderer.dispose();
  }
}
