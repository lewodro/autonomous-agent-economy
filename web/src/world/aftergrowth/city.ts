import * as THREE from 'three';
import { BUILDINGS, COLOSSEUM_WALLS, MAP } from '../map.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

const concrete = 0xc6ccc1, bone = 0xe4dfc9, dark = 0x343f40, rail = 0x4e5957;
const rust = 0xb46537, amber = 0xffb555, ice = 0x92eff1;
const tau = Math.PI * 2;
type Point = [number, number, number];
type UV = [number, number, number, number];

// All lettering lives in one atlas. Keep the building names tied to the
// simulation, including the original multi-word names at the market.
function lettering(names: string[], random: () => number) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d')!;
  names.forEach((name, i) => {
    const y = 32 + i * 64;
    ctx.fillStyle = '#0f191a';
    ctx.fillRect(0, y - 32, 1024, 64);
    ctx.fillStyle = i % 3 ? '#ffc16a' : '#aff4ee';
    for (let j = 0; j < 3; j++) {
      ctx.beginPath();
      const x = 24 + j * 19;
      ctx.moveTo(x, y + 19); ctx.lineTo(x + 13, y - 19);
      ctx.lineTo(x + 26, y - 19); ctx.lineTo(x + 13, y + 19);
      ctx.fill();
    }
    ctx.font = 'bold 37px monospace';
    ctx.fillText(String(i + 1).padStart(2, '0'), 98, y + 13);
    ctx.fillStyle = '#e6e9d8';
    ctx.font = '900 50px Arial, sans-serif';
    ctx.fillText(name.split('').join(' '), 189, y + 18, 810);
  });

  // Weathered vertical civic banners, stamped with an eclipsed sun.
  for (let i = 0; i < 2; i++) {
    ctx.save();
    ctx.translate(i * 256, 1536);
    ctx.beginPath();
    ctx.rect(0, 0, 256, 512);
    ctx.clip();
    ctx.fillStyle = i ? '#235455' : '#bc5028';
    ctx.fillRect(0, 0, 256, 512);
    ctx.fillStyle = '#ffdfa4';
    ctx.beginPath(); ctx.arc(128, 200, 94, 0, tau); ctx.fill();
    ctx.fillStyle = '#181e1c';
    ctx.beginPath(); ctx.arc(128, 231, 81, 0, tau); ctx.fill();
    for (let j = 0; j < 19; j++) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f7eac6';
      ctx.beginPath();
      const h = 242 + j * 7;
      ctx.moveTo(0, h);
      ctx.bezierCurveTo(114, h - j * 5, 166, h + 40, 256, h - j);
      ctx.stroke();
    }
    ctx.fillStyle = '#f5d29a';
    ctx.font = 'bold 19px monospace';
    ctx.fillText('L A S T   S E A T', 32, 55);
    ctx.font = '900 64px Arial';
    ctx.fillText(i ? '07' : '01', 25, 457);
    for (let j = 0; j < 9; j++) ctx.fillRect(166 + j * 7, 413, random() * 6, 44);
    for (let j = 0; j < 37; j++) ctx.fillRect(256 * random(), 512 - random() * 87, 2, 97);
    ctx.restore();
  }
  ['stay', 'NO SIGNAL', 'still here', 'grow'].forEach((word, i) => {
    ctx.save();
    ctx.translate(528, 1536 + i * 128 + 100);
    ctx.transform(1, -.055, -.24, 1, 0, 0);
    ctx.font = '900 italic 86px Arial';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#10191a';
    ctx.lineWidth = 16;
    ctx.strokeText(word, 0, 0, 446);
    ctx.fillStyle = ['#e7ce9b','#e89946','#88d7c2','#f6ede5'][i]!;
    ctx.fillText(word, 0, 0, 446);
    ctx.fillRect(2, 8, 360, 3);
    for (let n = 0; n < 60; n++) ctx.fillRect(random() * 356, 8, random() * 4, random() ** 4 * 15);
    ctx.restore();
  });
  for (let i = 0; i < 17000; i++) {
    ctx.fillStyle = 'rgba(17,21,16,.32)';
    ctx.fillRect(random() * 1024, random() * 2048, 1 + random() * 4, random() ** 4 * 28);
  }
  const result = new THREE.CanvasTexture(canvas);
  result.colorSpace = THREE.SRGBColorSpace;
  result.anisotropy = 4;
  return result;
}

// Batch the static city by material. Texture coordinates are measured in
// metres, so panels, rain streaks and windows keep the same physical scale
// across the market, apartment blocks, monorail and outer skyline.
export class Surfaces {
  private positions: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];

  constructor(private material: THREE.Material, private repeat = 4, private shadow = true) {}

  quad(points: Point[], color: number, [u, v, w, h]: UV, bottom = 1) {
    const idx = this.positions.length / 3;
    this.indices.push(idx, idx+1, idx+2, idx, idx+2, idx+3);
    const c = new THREE.Color(color);
    points.forEach(([x,y,z], i) => {
      this.positions.push(x,y,z);
      const k = i < 2 ? bottom : 1;
      this.colors.push(c.r*k, c.g*k, c.b*k);
    });
    this.uvs.push(u,v, u+w,v, u+w,v+h, u,v+h);
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0, bank = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw), a = Math.sin(bank), b = Math.cos(bank);
    const p = (i: number, j: number, k: number): Point => {
      const u = (b*i*w - a*j*h)/2;
      return [x + c*u + s*k*d/2, y + (a*i*w+b*j*h)/2, z - s*u + c*k*d/2];
    };
    const A = p(-1,-1,1), B = p(1,-1,1), C = p(1,1,1), D = p(-1,1,1);
    const E = p(-1,-1,-1), F = p(1,-1,-1), G = p(1,1,-1), H = p(-1,1,-1);
    const r = this.repeat;
    const front: UV = [x%1,0,w/r,h/r], side: UV = [z%1,0,d/r,h/r];
    const shade = y-h/2 < .5 ? .46 : .87;
    this.quad([A,B,C,D],color,front,shade);
    this.quad([F,E,H,G],color,front,shade);
    this.quad([B,F,G,C],color,side,shade);
    this.quad([E,A,D,H],color,side,shade);
    this.quad([D,C,G,H],color,[0,0,w/r,d/r]);
    this.quad([E,F,B,A],color,[0,0,w/r,d/r],.55);
  }

  mount(scene: THREE.Scene) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions,3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors,3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs,2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry,this.material);
    mesh.castShadow = this.shadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
  }
}

const textures = new WeakMap<THREE.Scene,Map<string,THREE.Texture>>();
export function cityTexture(scene:THREE.Scene,name:string) {
  let cache = textures.get(scene);
  if(!cache) textures.set(scene,cache = new Map());
  const existing = cache.get(name);
  if(existing) return existing;
  const tex = new THREE.TextureLoader().load('/assets/aftergrowth/city-' + name + '.webp');
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  cache.set(name,tex);
  return tex;
}

export function createCity(scene: THREE.Scene): void {
  let state = 7028;
  const random = () => (state = (Math.imul(state,1664525) + 1013904223) >>> 0) / 4294967296;
  const map = (name:string) => cityTexture(scene,name);
  const wall = map('wall');
  const labels = lettering([...BUILDINGS.map(b => b.name), 'COLOSSEUM', 'NORTH LINE'], random);
  const solid = new Surfaces(new THREE.MeshStandardMaterial({
    map:wall, bumpMap:wall, bumpScale:.021, vertexColors:true, roughness:.84,
  }), 6);
  const glazed = map('glass');
  const panes = new Surfaces(new THREE.MeshStandardMaterial({
    map:glazed, vertexColors:true, metalness:.38, roughness:.42,
  }), 12);
  const steel = new Surfaces(new THREE.MeshStandardMaterial({
    map:wall, vertexColors:true, metalness:.46, roughness:.57,
  }));
  const neon = new Surfaces(new THREE.MeshBasicMaterial({vertexColors:true}), 4, false);
  const displays = new Surfaces(new THREE.MeshBasicMaterial({map:labels, vertexColors:true}), 4, false);
  const paint = new Surfaces(new THREE.MeshLambertMaterial({map:labels, alphaTest:.4,vertexColors:true}), 4, false);
  const ivy = new Surfaces(new THREE.MeshLambertMaterial({
    map:map('ivy'), side:THREE.DoubleSide, alphaTest:.36, vertexColors:true,
  }), 4, false);

  function panel(batch: Surfaces, x:number, y:number, z:number, w:number, h:number,
    uv:UV, angle=0, tint=0xffffff, drape=0) {
    const u = Math.cos(angle)*w/2, v = -Math.sin(angle)*w/2;
    const a = drape*Math.sin(angle), b = drape*Math.cos(angle);
    batch.quad([[x-u+a,y-h/2,z-v+b],[x+u+a,y-h/2,z+v+b],
      [x+u,y+h/2,z+v],[x-u,y+h/2,z-v]],tint,uv);
  }

  function garden(x:number,y:number,z:number,span:number,angle=0,fall=3) {
    const c=Math.cos(angle), s=Math.sin(angle);
    for(let i=0;i<Math.ceil(span*.74);i++) {
      const u = (random()-.5)*span, h=fall*(random()*.92+.3), d=.1+random()*.24;
      const tint = random() < .4 ? 0xc5d178 : 0xffffff;
      panel(ivy,x+c*u+s*d,y-h/2+.15,z-s*u+c*d,1.5+random()*2.6,h,
        random()<.5 ? [0,0,1,1] : [1,0,-1,1],angle+(random()-.5)*.37,tint,random()*.4);
      // Smaller stems turn upward from the parapet.
      panel(ivy,x+c*u,y+.4,z-s*u,2.3,1.2,[0,1,1,-1],angle+.5,tint,-.23);
    }
  }

  function marquee(x:number,y:number,z:number,w:number,index:number,yaw=0) {
    const h=Math.min(.83,w/9);
    steel.box(x,y,z,w+.18,h+.2,.15,dark,yaw);
    panel(displays,x+.09*Math.sin(yaw),y,z+.09*Math.cos(yaw),w,h,[0,1-(index+1)/32+.001,1,1/32-.002],yaw);
  }

  function cables(x:number,z:number,endX:number,endZ:number,y:number,sag:number,n:number) {
    const length = Math.hypot(endX-x,endZ-z);
    const yaw = Math.atan2(z-endZ,endX-x);
    for(let j=0;j<n;j++) {
      const depth = sag*(.48+random()*.58), rise = random()*1.4;
      const height = (u:number) => y+rise*u-depth*4*u*(1-u);
      for(let i=0;i<20;i++) {
        const u=(i+.5)/20, a=height(i/20), b=height((i+1)/20);
        steel.box(x+(endX-x)*u,(a+b)/2,z+(endZ-z)*u+j*.15,
          Math.hypot(length/20,b-a)+.015,.047,.047,dark,yaw,Math.atan2(b-a,length/20));
      }
    }
  }

  BUILDINGS.forEach((building,index) => {
    const w=building.width/M, d=building.height/M;
    const x=building.x/M+w/2, z=building.y/M+d/2;
    const stall=building.kind==='stall', major=building.kind==='major';
    const arena=building.name==='ARENA', reverse=building.name==='DETENTION COMPOUND';
    const facing=reverse?-1:1, yaw=reverse?Math.PI:0;
    const front=z+facing*d/2, back=z-facing*d/2;
    const accent=index%3===0?ice:amber;
    const base=stall?3.6:5.4;
    const finish=[bone,concrete,0xadb7ae,0xb6aba0][index%4]!;
    // The lower arcade follows the original collision footprint. Entrances
    // face their actual interaction side, including the north compound gate.
    solid.box(x,base/2,z,w,base,d,finish);
    steel.box(x,.32,z,w+.09,.64,d+.09,rail);
    const door=arena?6.2:stall?w*.76:3.75;
    steel.box(x,1.66,front,door+.56,3.32,.29,dark);
    for(const side of [-1,1]){
      const dx=x+side*door*.25;
      steel.box(dx,1.52,front+facing*.16,door*.49,3.04,.06,rail);
      panes.box(dx,1.86,front+facing*.2,door*.48,1.81,.05,0xc6d8d3);
      neon.box(x+side*(door/2+.15),1.68,front+facing*.18,.045,2.94,.05,accent);
      steel.box(dx,.87,front+facing*.24,door*.46,.12,.11,dark);
      if(!stall){
        const col=x+(w/2-.4)*side;
        solid.box(col,base/2,front,.83,base,.54,bone);
        steel.box(col+side*.15,2.4,front+facing*.35,.13,4.8,.13,rail);
        for(let k=0;k<5;k++) steel.box(col+side*.15,k+.3,front+facing*.35,.18,.09,.18,rust);
        if(side>0){
          for(let k=0;k<12;k++) steel.box(x+(w+door)/4,1+k*.12,front+facing*.07,
            (w-door)/2-1.38,.093,.14,rail,0,-.012);
        } else {
          panel(paint,x-(w+door)/4,1.59,front+facing*.016,
            Math.min(4,(w-door)/2-1.15),1.21,[.5,(3-(building.custom?2:index%4))/16+.001,.5,.0605],yaw);
        }
      }
    }
    solid.box(x,3.29,front,w+.23,.23,stall?2.4:1.78,finish);
    neon.box(x,3.16,front+facing*.53,door,.044,.14,amber);
    marquee(x,stall?3.65:4.06,front+facing*.43,Math.min(10,w*.88),index,yaw);
    if(stall){
      steel.box(x+2,4,z,1.9,.9,1.5,rail);
      steel.box(x-2,4.9,z,.07,3.6,.07,rust);
      garden(x-w*.36,3.5,front+1.2,1.8,0,1.72);
      return;
    }
    const floors=major ? (arena?8:index===1?15:index===0?11:index===3?14:9) : 2+Math.floor(random()*8);
    const top=base+floors*3;
    const tint=index%3===1?0xe4f5ff:0xf5f1dc;
    const overhang=major?1.4:.55;
    const width=w+overhang, depth=d+overhang;
    const face=front+facing*overhang/2;
    panes.box(x,base+floors*1.5,z,width,floors*3,depth,tint);
    const crown=arena?rust:finish;
    const period=arena?2:index%2===0?4:3;
    for(let i=0;i<=floors;i++){
      const y=base+i*3;
      const band=i%period===0||i===floors;
      const over=band?1.35:.15;
      solid.box(x,y,z,width+over,band ? .65 : .14,depth+over,band?crown:rail);
      if(!band) continue;
      steel.box(x,y-.28,z,width+over+.09,.09,depth+over+.09,dark);
      if (major) {
        neon.box(x+.12*w,y-.19,face+facing*.69,width*.61,.064,.04,accent);
        steel.box(x-w*.37,y+.76,face+facing*.56,w*.25,.8,.7,rail);
      }
      garden(x+(random()-.5)*w*.63,y+.25,face+facing*.68,w*(.45+random()*.42),yaw,i?5.8:1.28);
      if(i%2===0) garden(x+width/2+.68,y+.25,z,d*.75,Math.PI/2,4.8);
      if(i%3===0) garden(x-width/2-.68,y+.27,z,d*.83,-Math.PI/2);
    }
    // Service spines, roof decks and broken equipment give each block an
    // asymmetric silhouette even from the far side of the valley.
    const wing=index%2===0?1:-1;
    const shaft=x+wing*(width*.5-.1);
    const height=top+2+random()*6;
    solid.box(shaft,(height+base)/2,z,1.92,height-base,depth+1.92,finish);
    const outer=shaft+wing*.96;
    // Rainwater collectors and a narrow maintenance ladder down the spine.
    for(let i=0;i<4;i++){
      const dz=z+d*(i<2?-.42:.26)+i%2*.49;
      steel.box(outer,(height+base)/2,dz,.41,height-base,.32,i===1?rust:rail);
      for(let j=base+1;j<height;j+=3.4) steel.box(outer,j,dz,.52,.14,.46,dark);
    }
    panes.box(outer,(top+base)/2,z,.16,top-base-1.2,d*.39,0xbecbc6);
    for(let i=base+1;i<top;i+=3){
      steel.box(outer,i,z,1,.26,d*.44,concrete);
      if(i%2>1) garden(outer+wing*.5,i+.09,z,d*.33,wing*Math.PI/2,2.9);
    }
    steel.box(shaft,(height+base)/2,face+facing,1.19,height-base,.22,rail);
    for(let j=0;j<3;j++){
      steel.box(shaft-.41+.4*j,(height+base)/2,face+1.2*facing,.16,height-base,.19,j===1?rust:concrete);
    }
    for(let side of [-1,1]){
      for(let i=1;i<(major?7:4);i++){
        const dx=x+width*(i/(major?7:4)-.5);
        steel.box(dx,(base+top)/2,z+side*depth/2,.13,top-base,.38,rail);
      }
      solid.box(x+side*width/2,(base+top)/2,z-d*.25,.82,top-base+1,1.24,concrete);
    }
    solid.box(x,top+1,z+.8,width*.52,2,depth*.55,rail);
    for(let i=0;i<5;i++){
      const h=2+random()*(major?11:5);
      const dx=x+(random()-.5)*w*.59;
      steel.box(dx,top+h/2,z,.16,h,.16,dark);
      steel.box(dx,top+h*.82,z,.52,.08,.12,rail);
      neon.box(dx,top+h,z,.13,.18,.13,amber);
    }
    if(major){
      const dx=x-wing*width*.30, dz=face+facing*1.13;
      steel.box(dx,base+10.27,dz-facing*.6,4,.18,1.61,rail);
      panel(paint,dx,base+5.64,dz,3.82,9,[index%2===0 ? .25 : 0,0,.249,.25],yaw,0xffffff,.17);
      for (let k=0;k<3;k++) {
        const inset=1.5+k*1.15;
        steel.box(x,top+inset,back,width*(.9-k*.21),.36,2.2,rail,0,k*.025);
      }
    }
  });

  // The elevated line has sheared off between Research and Blockchain
  // House. Nothing new touches the collision plane under its spans.
  function viaduct(x1:number,x2:number,z:number,y:number,bank:number) {
    const middle=(x1+x2)/2;
    const width=x2-x1;
    const at=(x:number) => y+(x-middle)*Math.tan(bank);
    for (const side of [-1,1]) {
      solid.box(middle,y,z+side*1.03,width,.88,.57,concrete,0,bank);
      steel.box(middle,y-.41,z+side*1.03,width,.16,.79,dark,0,bank);
      steel.box(middle,y+.52,z+side*.83,width,.18,.21,rust,0,bank);
      steel.box(middle,y+1.4,z+side*1.46,width,.075,.06,rail,0,bank);
      for (let x=x1+.22;x<x2;x+=1.68) {
        steel.box(x,at(x)+.95,z+side*1.42,.084,1.15,.095,dark,0,bank);
        if (side>0) neon.box(x,at(x),z+1.34,.74,.06,.045,amber,0,bank);
      }
    }
    solid.box(middle,y+.23,z,width,.31,3.11,concrete,0,bank);
    for(let x=x1+.37;x<x2;x+=1.28) steel.box(x,at(x)-.1,z,.23,.25,3.34,rail,0,bank);
    for(let x=x1+2;x<x2;x+=6.1) garden(x,at(x)+.42,z+1.55,3.65,0,4.42);
  }
  viaduct(20,47,11,14.2,0);
  viaduct(57,63,16,8.92,-.121);
  viaduct(69,78,16,9.22,.025);
  viaduct(85,95,12,14,0);
  for(let i=0;i<12;i++){
    const left=i%2===0;
    const angle=(left?-1:1)*random()*.96;
    steel.box(left?63.33:68.58,left?8.18:8.78,14.8+random()*2.4,1+random()*1.44,.054,.056,rust,0,angle);
  }
  cables(62.5,16.42,70,16.42,8.14,3.6,4);
  cables(58,17.5,75,18.9,13.4,2.7,3);
  cables(21,13,45,14,12.93,4.3,4);
  cables(20,11,46,12,23,5.2,2);
  cables(85,13,95,13,13,2.2,3);
  // Abandoned carriage on the western span.
  steel.box(36,15.2,11,12,.85,2.68,rust);
  panes.box(36,16.39,11,11.78,1.56,2.55,0xc8d6d2);
  solid.box(36,17.26,11,12,.3,2.71,bone);
  for(let i=0;i<7;i++) steel.box(30.4+i*1.84,16.25,11,.14,2.12,2.64,concrete);
  garden(38,17.44,12.4,4.42);
  marquee(33,15.2,12.4,5,BUILDINGS.length+1);

  // A recessed square court. Preserve the west entrance and keep the
  // central challenge area clear, with the score ring high overhead.
  for (const wall of COLOSSEUM_WALLS) {
    const w=wall.width/M,d=wall.height/M,x=wall.x/M+w/2,z=wall.y/M+d/2;
    solid.box(x,1.68,z,w,3.36,d,concrete);
    steel.box(x,3.5,z,w+.12,.32,d+.12,rail);
    neon.box(x,3.44,z,w+.14,.09,d+.14,amber);
    solid.box(x,4.92,z,w,2.49,d,dark);
    for(let i=0;i<Math.max(w,d)-.3;i+=1.52){
      const dx=w>d?x-w/2+i+.3:x;
      const dz=d>w?z-d/2+i+.3:z;
      steel.box(dx,5.06,dz,1.48,3.1,1.49,rail);
      solid.box(dx,5.27,dz,1.44,2.12,1.53,rust);
    }
    garden(x,6.5,z+d/2,w*.76);
  }
  const left = COLOSSEUM_WALLS[3]!, right = COLOSSEUM_WALLS[4]!;
  const gateX=(left.x+left.width/2)/M, gateZ=(left.y+left.height+right.y)/M/2;
  solid.box(gateX,5.16,gateZ,1.5,2.28,6.35,concrete);
  marquee(gateX-.84,4.98,gateZ,6.37,BUILDINGS.length,-Math.PI/2);
  const centerX=(COLOSSEUM_WALLS[0]!.x+COLOSSEUM_WALLS[0]!.width/2)/M;
  for(let j=0;j<28;j++){
    const angle=j*tau/28;
    const x=centerX+Math.sin(angle)*7.6,z=gateZ+Math.cos(angle)*7.6;
    steel.box(x,9.2,z,1.77,.71,.74,rail,angle);
    neon.box(x,9.08,z,1.62,.23,.78,j<14?amber:ice,angle);
    if(j%7===0) solid.box(centerX+Math.sin(angle)*8.65,7.44,
      gateZ+Math.cos(angle)*8.65,1.2,3.6,1.89,concrete,angle);
  }

  // Past the traversal boundary, the urban fabric continues into haze.
  // Keep the silhouette off the trails, even when standing at the edge.
  const distant = new Surfaces(new THREE.MeshLambertMaterial({map:wall,vertexColors:true}), 12, false);
  const curtain = new Surfaces(new THREE.MeshLambertMaterial({map:glazed,vertexColors:true}), 13, false);
  for(let i=0;i<112;i++){
    const side=i%4;
    const gap=22+random()*94;
    const x=(side===0?MAP.minX/M-gap:side===1?MAP.maxX/M+gap:(MAP.minX+MAP.width*random())/M);
    const z=(side===2?MAP.minY/M-gap:side===3?MAP.maxY/M+gap:(MAP.minY+MAP.height*random())/M);
    const w=10+random()*22,h=28+random()**2*184;
    const tint=random()<.54?0x3c5355:0x82918b;
    curtain.box(x,h/2-3,z,w,h+6,w*.84,0x9bacb1);
    for(let j=4;j<h;j+=14.5) distant.box(x,j,z,w*1.08,1.73,w*.91,tint);
    distant.box(x-w*.42,h*.47,z,w*.14,h*.98,w*.91,tint);
    distant.box(x+w*.22,h*.55,z,w*.28,h*1.12,w*.74,dark);
    if (i%3===0) distant.box(x,h*1.07,z,w*.043,h*.29,w*.044,rail);
  }
  for(const batch of [solid,panes,steel,neon,displays,paint,ivy,distant,curtain]) batch.mount(scene);
}
