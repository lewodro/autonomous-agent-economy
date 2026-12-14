import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CAMPFIRES, EXPLORATION_SITES, MARKET_PROPS, WALLS } from '../map.js';
import { SCENIC_OBSTACLES, SCENIC_SITES } from '../scenery.js';
import { DUSKFALL_OBSTACLES } from '../duskfall.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import type { Rect } from '../model.js';
import { Surfaces, cityTexture } from './city.js';

const stone = 0xb8b8a3, basalt = 0x676f67, plate = 0x394348, copper = 0xcd7242;
const amber = 0xffb057, blue = 0x81fcf8, purple = 0xbc95ff;
const tau = Math.PI*2;
const lens = {moss:0xb9ec7a, frost:blue, violet:purple, amber};
const center = (r: Rect) => ({
  x:(r.x+r.width/2)/M,z:(r.y+r.height/2)/M,w:r.width/M,d:r.height/M,
});

function signage(names:string[]) {
  const c = document.createElement('canvas');
  c.width=1024;
  c.height=64*names.length;
  const ctx=c.getContext('2d')!;
  names.forEach((name,i)=>{
    ctx.fillStyle='#102228';
    ctx.fillRect(0,64*i,1024,64);
    ctx.fillStyle=i%3===0?'#ffb869':'#b9fbf2';
    ctx.fillRect(9,64*i+10,6,44);
    ctx.fillRect(20,64*i+10,6,44);
    ctx.fillRect(31,64*i+10,6,44);
    ctx.textAlign='center';
    ctx.font='bold 45px Arial';
    ctx.fillText(name.toUpperCase().split('').join(' '),512,64*i+48,913);
    ctx.fillRect(984,64*i+19,4,26);
    ctx.fillRect(974,64*i+30,24,4);
  });
  const tex=new THREE.CanvasTexture(c);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.anisotropy=4;
  return tex;
}

// Small flipbook shared by every fire pit. The animation only changes a UV
// offset, with no per-fire light, callback or timer to manage.
function embers() {
  const c=document.createElement('canvas');
  c.width=1024; c.height=128;
  const ctx=c.getContext('2d')!;
  for(let i=0;i<12;i++){
    const u=1024/12*(i+.5);
    const glow=ctx.createRadialGradient(u,95,4,u,95,37);
    glow.addColorStop(0,'#ffdd80');
    glow.addColorStop(.64,'rgba(240,89,12,.31)');
    glow.addColorStop(1,'rgba(228,75,17,0)');
    ctx.fillStyle=glow;
    ctx.fillRect(u-40,53,80,75);
    for(let j=0;j<18;j++){
      const phase=i*tau/12+j*1.67;
      const x=u+23*Math.cos(j*3.59);
      const h=(1-Math.abs(x-u)/30)*(69+23*Math.sin(phase));
      ctx.fillStyle=j<12?'rgba(255,116,28,.56)':'#ffe498';
      ctx.beginPath();
      ctx.moveTo(x-6,102);
      ctx.bezierCurveTo(x-8,92,x+3,82,x+Math.sin(phase)*9,96-h);
      ctx.quadraticCurveTo(x+14,95,x+6,102);ctx.fill();
    }
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  map.repeat.x=1/12;
  const mat=new THREE.MeshBasicMaterial({
    map,side:THREE.DoubleSide,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,
  });
  mat.onBeforeRender=()=>{ map.offset.x=(Math.floor(performance.now()*.013)%12)/12; };
  return new Surfaces(mat,4,false);
}

type Relic = 'stone'|'provisions'|'spires'|'angel'|'thorn';
type Placement = {x:number,y:number,z:number,size:number,yaw:number};
/** The large silhouette is built locally. Add the original Wield scans and
 * sculptures only within viewing range, sharing meshes and textures. */
function loadRelics(scene: THREE.Scene, placements: Map<Relic,Placement[]>) {
  const loader=new GLTFLoader();
  for (const [name,copies] of placements) {
    loader.load('/assets/aftergrowth/'+name+'.glb',({scene:source})=>{
      source.traverse(node=>{
        if(node instanceof THREE.Mesh){node.receiveShadow=true;node.castShadow=name==='angel';}
      });
      for(const {x,y,z,size,yaw} of copies){
        const detail = new THREE.LOD();
        detail.addLevel(source.clone(),0);
        detail.addLevel(new THREE.Group(),name==='thorn'?69:name==='angel'?62:36,.07);
        detail.position.set(x,y,z);
        detail.rotation.y=yaw;
        detail.scale.setScalar(size);
        scene.add(detail);
      }
    },undefined,()=>console.warn('Unable to load landmark detail',name));
  }
}

export function createLandmarks(scene: THREE.Scene): void {
  const map = cityTexture(scene,'wall');
  const masonry = new Surfaces(new THREE.MeshStandardMaterial({map,vertexColors:true,roughness:.76}),3);
  const box = masonry.box.bind(masonry);
  const luminous = new Surfaces(new THREE.MeshBasicMaterial({vertexColors:true}),4,false);
  const lit = luminous.box.bind(luminous);
  const water = new Surfaces(new THREE.MeshStandardMaterial({color:0x3f6865,metalness:.39,roughness:.19}),4,false);
  const fire=embers();
  const ivy = cityTexture(scene,'ivy');
  const plants=new Surfaces(new THREE.MeshLambertMaterial({
    map:ivy,vertexColors:true,side:THREE.DoubleSide,alphaTest:.4,
  }), 4,false);
  function leaves(x:number,y:number,z:number,w:number,h:number,yaw:number,color=0xffffff,hang=false) {
    // Fold each short length into a curved spray. The upper edge of a
    // hanging vine rolls back over its support, out of the silhouette.
    const at=(i:number,top:boolean):[number,number,number]=>{
      const a=i/7-.5;
      const r=w*a, inset=w*(.24-a*a)*(top ? .71 : .09);
      const lift=top?h*(1-.66*a*a+.046*Math.sin(i*7+z)):0;
      return [x+r*Math.cos(yaw)-inset*Math.sin(yaw),y+lift,z-r*Math.sin(yaw)-inset*Math.cos(yaw)];
    };
    for(let i=0;i<7;i++) plants.quad([at(i,false),at(i+1,false),at(i+1,true),at(i,true)],color,
      hang?[i/7,0,1/7,1]:[i/7,1,1/7,-1]);
  }

  const visibleSites=EXPLORATION_SITES.filter(site=>!site.hidden);
  const names=['Last Seat   /   Field Guide','Arena   /   Match Archive','Tic-Tac-Toe',
    ...visibleSites.map(site=>site.label),...SCENIC_SITES.filter(site=>!site.hidden).map(site=>site.label)];
  const screens=new Surfaces(new THREE.MeshBasicMaterial({map:signage(names)}),4,false);
  const relics=new Map<Relic,Placement[]>();
  function relic(name:Relic,x:number,y:number,z:number,size:number,yaw=0) {
    if(!relics.has(name)) relics.set(name,[]);
    relics.get(name)!.push({x,y,z,size,yaw});
  }
  function sign(label:string,x:number,y:number,z:number,w:number,yaw=0) {
    const n=names.indexOf(label);
    if(n<0) return;
    const t=1/names.length, h=Math.min(w*.125,.63);
    const dx=Math.cos(yaw)*w/2, dz=-Math.sin(yaw)*w/2;
    box(x-.062*Math.sin(yaw),y,z-.062*Math.cos(yaw),w+.14,h+.16,.11,plate,yaw);
    screens.quad([[x-dx,y-h/2,z-dz],[x+dx,y-h/2,z+dz],[x+dx,y+h/2,z+dz],[x-dx,y+h/2,z-dz]],
      0xffffff,[0,1-t*(n+1)+.001,1,t-.002]);
  }
  function spill(x:number,z:number,w:number,d:number) {
    water.box(x,.044,z,w,.052,d,0xffffff);
    for(const s of [-1,1]){
      box(x+w*.48*s,.081,z,.18,.19,d,basalt);
      box(x,.081,z+d*.48*s,w,.19,.18,basalt);
    }
  }
  function consolePost(x:number,z:number,y:number,color:number){
    box(x,y/2,z,.18,y,.22,plate);
    box(x,.24,z,.33,.48,.38,basalt);
    lit(x,y*.62,z,.20,.16,.24,color);
  }
  function crate(x:number,z:number,w:number,d:number,h:number) {
    box(x,h/2,z,w,h,d,copper);
    for(const s of [-1,1]){
      box(x+s*.34*w,h/2,z,.09,h+.035,d+.06,plate);
      box(x,s*(h/2-.085)+h/2,z,w+.03,.10,d+.03,basalt);
    }
  }
  function ring(x:number,y:number,z:number,r:number,h:number,color:number,glow=false) {
    for(let n=0;n<14;n++){
      const a=n*tau/14;
      (glow?lit:box)(x+r*Math.sin(a),y,z+r*Math.cos(a),r*.465,h,r*.23,color,a);
    }
  }
  function overgrowth(x:number,y:number,z:number,w:number,flower=false) {
    for(let i=0;i<7;i++){
      const dx=Math.sin(i*2.67)*w*.32,dz=Math.cos(i*3.67)*w*.16;
      leaves(x+dx,y,z+dz,w*.46,.24+.47*Math.cos(i*2)**2,i*1.75,flower?0xe79d8e:0xcff7a6);
    }
  }
  function tree(x:number,z:number,pink:boolean) {
    relic('thorn',x,-.88,z,.78,Math.cos(x)*3);
    // Drape the old tree's upper limbs, leaving the lower trunk exposed.
    for(let i=0;i<12;i++){
      const a=tau*i/12,h=4.84+Math.cos(a*4)*.54;
      const dx=1.28*Math.cos(a),dz=-1.28*Math.sin(a);
      leaves(x+dx*.84,h-.48,z+dz*.84,1.34,.89,a+1.37,
        pink?0xff92af:0xcaec8c);
      leaves(x+dx,h-(pink?1.29:2.57),z+dz,1.53,pink?1.52:2.74,a+1.37,
        pink?0xff809f:0xe9f99a,true);
    }
  }

  // The table and archive have solid authored footprints west of the plaza.
  const table=center(WALLS.find(w=>w.x===184&&w.y===530)!);
  const archive=center(WALLS.find(w=>w.x===480&&w.y===720)!);
  {
    const {x,z,w,d}=table;
    box(x,.39,z,w-.48,.78,d-.46,plate);
    box(x,.83,z,w,.16,d,basalt);
    box(x,.93,z,2.5,.07,2.5,plate);
    for(const s of [-1,1]) {
      lit(x+s*.39,.973,z,.028,.012,2.35,blue);
      lit(x,.973,z+s*.39,2.35,.012,.028,blue);
      box(x+s*2,1.22,z-1.29,.18,.78,.22,copper);
      box(x+s*2,1.67,z-1.29,.38,.15,.42,basalt);
      lit(x+s*2,1.75,z-1.29,.26,.07,.30,amber);
      lit(x,.985,z,.65,.023,.079,amber,s*Math.PI/4);
    }
    ring(x-.78,.982,z-.78,.245,.023,blue,true);
    sign(names[2]!,x,.55,z+1.35,3.9);
    sign(names[2]!,x,.55,z-1.35,3.9,Math.PI);
  }
  {
    const {x,z,w,d}=archive;
    box(x,.47,z,w,.94,d,basalt);
    box(x,1.82,z,w-.62,1.79,.84,plate);
    box(x,2.86,z,w+.26,.31,d+.25,stone);
    for(const s of [-1,1]) {
      const yaw=s===1?0:Math.PI;
      sign(names[1]!,x,2.17,z+.51*s,w-.85,yaw);
      lit(x,2.63,z+s*.67,w-.8,.05,.21,amber);
      for(let j=0;j<3;j++){
        const dx=x+(j-1)*2.6;
        box(dx,1.33,z+.48*s,2.18,.72,.11,basalt);
        box(dx,1.33,z+.56*s,2.09,.64,.09,plate);
        for(let k=0;k<12;k++){
          const h=.05+.41*Math.sin((k+j*2.26)*(.48+j*.28))**2;
          lit(dx-.91+k*.16,1.07+h/2,z+.61*s,.085,h,.018,k===j*3?amber:blue);
        }
      }
      box(x+s*4.64,1.35,z,.43,2.7,d,plate);
      lit(x+s*4.64,1.75,z,.45,.09,d+.04,amber);
    }
    overgrowth(x-2.65,3.01,z,3);
  }
  for(const p of MARKET_PROPS) {
    const x=p.x/M,z=p.y/M;
    if(p.kind==='sign'){
      consolePost(x,z,2.39,amber);
      sign(names[0]!,x,2.18,z+.09,3.4);
      sign(names[0]!,x,2.18,z-.09,3.4,Math.PI);
    } else if(p.kind==='well'){
      ring(x,.38,z,.94,.76,basalt);
      ring(x,.79,z,.94,.18,stone);
      ring(x,.63,z,1.0,.05,blue,true);
      water.box(x,.42,z,1.39,.06,1.39,0xffffff);
      for(const s of [-1,1]) consolePost(x+s*.99,z,2.78,blue);
      box(x,2.8,z,2.43,.18,.81,copper);
    } else if(p.kind==='barrels'){
      for(const s of [-1,1]) {
        ring(x+s*.39,.5,z,.32,.99,copper);
        for(let j=0;j<3;j++) ring(x+s*.39,.1+.41*j,z,.34,.077,plate);
        box(x+s*.39,.98,z,.49,.026,.49,plate);
      }
    } else {
      crate(x,z,.87,.92,.74);
      relic('provisions',x,.77,z,.36,.22);
    }
  }

  for (const camp of CAMPFIRES) {
    const x=camp.x/M,z=camp.y/M;
    ring(x,.15,z,.58,.29,basalt);
    ring(x,.21,z,.49,.09,amber,true);
    for(let i=0;i<4;i++){
      box(x,.23+i*.04,z,.94,.13,.14,0x46291f,i*1.33);
      const u=Math.cos(i*.81)*.73,v=Math.sin(i*.81)*.73;
      fire.quad([[x-u,.08,z-v],[x+u,.08,z+v],[x+u,1.83,z+v],[x-u,1.83,z-v]],0xffffff,[0,0,1,1]);
    }
  }

  // Trail portals straddle the centreline. The interaction point and the
  // crossing stay open. Only the sealed Duskfall gate has a collision wall.
  for (const site of visibleSites) {
    if(site.id==='duskfall-gate') continue;
    const {facing,position,kind}=site;
    const yaw={north:Math.PI,south:0,east:Math.PI/2,west:-Math.PI/2}[facing];
    const c=Math.cos(yaw),s=Math.sin(yaw);
    const x=position.x/M,z=position.y/M;
    const color=site.accent?lens[site.accent]:blue;
    const height=kind==='pass'?8:kind==='cave'?4.85:3.68;
    const half=kind==='pass'?4.16:kind==='cave'?2.84:2.43;
    const span=2*half;
    const width=kind==='pass'?2.46:.84;
    for(const side of [-1,1]){
      const dx=x+side*c*half,dz=z-side*s*half;
      const h=side<0&&kind==='ruin'?height*.49:height;
      box(dx,h/2,dz,width,h,1.53,basalt,yaw);
      box(dx,h*.16,dz,width+.37,h*.32,1.92,stone,yaw);
      box(dx,h,dz,width+.28,.26,1.82,plate,yaw);
      lit(dx,h*.67,dz,width+.05,.094,1.56,color,yaw);
      if(kind==='cave'||kind==='pass'){
        relic('spires',dx+c*side*(width*.5+.63),-.33,dz-s*side*(width*.5+.63),kind==='cave' ? .77:1.13,yaw+.43*side);
        leaves(dx+s*1.02,h*.68,dz+c*1.02,width*1.23,h*.37,yaw,0xffffff,true);
        lit(dx+s*.79,h*.64,dz+c*.79,.09,h*.51,.08,color,yaw);
        box(dx-.57*side*c,h-.63,dz+.57*side*s,2.44,.76,1.72,stone,yaw,-side*.79);
      } else if(kind==='shrine') {
        if(side===1) relic('angel',dx,h+.11,dz,.57,yaw);
        else relic('stone',dx,-.1,dz,.59,yaw);
      } else {
        relic('stone',dx,-.12,dz,.77,yaw+side*.38);
      }
    }
    if(kind==='ruin'){
      box(x+c*half*.58,height,z-s*half*.58,half*1.3,.64,1.46,stone,yaw,.14);
      sign(site.label,x+c*half+s*1.01,2.19,z-s*half+c*1.01,3.01,yaw);
    } else {
      box(x,height+.08,z,span+width*.92,.71,1.49,kind==='shrine'?plate:stone,yaw);
      lit(x,height-.29,z,span-.41,.062,.29,color,yaw);
      sign(site.label,x+s*.87,height+.08,z+c*.87,span*.83,yaw);
    }
    if(kind==='pass'){
      for(const side of [-1,1]){
        const dx=x+c*half*side,dz=z-s*half*side;
        box(dx,height+2.34,dz,1.49,5,1.71,plate,yaw);
        lit(dx,height+4.92,dz,1.52,.24,1.77,blue,yaw);
      }
    }
  }

  // Translate the small scenic collision sets directly. These footprints
  // follow the order and grouping in scenery.ts (pond through survey glade).
  const scenery=SCENIC_OBSTACLES.map(center);
  function pillar(index:number,h:number,color=stone){
    const {x,z,w,d}=scenery[index]!;
    box(x,h/2,z,w,h,d,color);
    box(x,h*.15,z,w+.13,h*.3,d+.13,basalt);
    box(x,h,z,w+.16,.19,d+.18,plate);
    lit(x,h-.13,z,w+.04,.067,d+.06,amber);
    overgrowth(x,h+.095,z,w);
  }
  for (const site of SCENIC_SITES) {
    const x=site.position.x/M,z=site.position.y/M;
    switch(site.kind){
      case 'pond': {
        const pond=scenery[0]!;
        spill(pond.x,pond.z,pond.w,pond.d);
        for(const i of [1,2]) tree(scenery[i]!.x,scenery[i]!.z,false);
        for(let j=0;j<5;j++) overgrowth(x-3+j*1.5,.085,pond.z+pond.d/2-.25,1.53);
        break;
      }
      case 'ruin': {
        pillar(3,4.7); pillar(4,4.7); pillar(5,.39);
        const left=scenery[3]!, right=scenery[4]!;
        box((left.x+right.x)/2,4.78,left.z,right.x-left.x+.69,.59,1.64,basalt);
        box(left.x+.72,4.18,left.z,2.24,.51,1.43,stone,0,.79);
        box(right.x-.72,4.18,left.z,2.24,.51,1.53,stone,0,-.79);
        overgrowth(x,5.08,left.z,4);
        for(const s of [-1,1]) {
          leaves(x+1.73*s,2.29,left.z+1.52,3.15,2.74,.12*s,0xffffff,true);
          leaves(x+1.57*s,2.81,left.z-1.54,2.63,2.35,-.18*s,0xffffff,true);
        }
        break;
      }
      case 'bridge': {
        water.box(x,.049,z,6.5,.07,14.4,0xffffff);
        for(let j=0;j<15;j++) box(x+.52*(j-7),.081,z,.51,.13,4.85,stone);
        for(const index of [6,7]){
          const side=scenery[index]!;
          for(let j=0;j<6;j++) box(side.x+(j-2.5)*1.35,.61,side.z,.35,1.19,.43,basalt);
          box(side.x,1.15,side.z,side.w,.2,side.d,stone);
          lit(side.x,.41,side.z,side.w,.034,.097,blue);
        }
        break;
      }
      case 'flowers': {
        for(const i of [8,9]) tree(scenery[i]!.x,scenery[i]!.z,true);
        const seat=scenery[10]!;
        box(seat.x,.26,seat.z,seat.w,.51,seat.d,stone);
        for(let j=0;j<8;j++) overgrowth(x+3*Math.cos(j*.78),0,z+2.71*Math.sin(j*.78),1.68,true);
        break;
      }
      case 'camp': {
        const tent=scenery[11]!, supplies=scenery[12]!, hearth=scenery[13]!;
        for(const side of [-1,1]){
          box(tent.x+side*.81,1.06,tent.z,2.7,.14,tent.d,0x7b7951,0,-side*.94);
          box(tent.x+side*1.53,.25,tent.z,.15,.53,tent.d,copper);
        }
        crate(supplies.x,supplies.z,supplies.w,supplies.d,.78);
        relic('provisions',supplies.x,.81,supplies.z,.41);
        ring(hearth.x,.13,hearth.z,.54,.24,basalt);
        break;
      }
      case 'monument': {
        const m=scenery[14]!;
        pillar(14,.92); pillar(15,2.96); pillar(16,1.8);
        box(m.x,3.46,m.z,1.62,5.14,1.62,plate);
        lit(m.x,3.91,m.z,1.69,.18,1.68,amber);
        relic('angel',m.x,6.01,m.z,.78);
        sign(site.label,m.x,1.48,m.z+.92,3.53);
        break;
      }
      case 'rest':
      case 'garden': {
        const bench=scenery[site.kind==='rest'?17:20]!;
        box(bench.x,.42,bench.z,bench.w,.18,bench.d,stone);
        for(const side of [-1,1]) box(bench.x+side*.92,.18,bench.z,.26,.36,bench.d,basalt);
        if(site.kind==='rest'){
          const cairn=scenery[18]!,post=scenery[19]!;
          relic('stone',cairn.x,-.12,cairn.z,.58);
          consolePost(post.x,post.z,2.65,amber);
          lit(post.x,2.53,post.z,.33,.5,.33,amber);
          box(post.x,2.82,post.z,.46,.13,.46,plate);
        } else {
          pillar(21,.54);
          const rock=scenery[22]!;
          relic('spires',rock.x,-.1,rock.z,.63);
          for(let j=0;j<6;j++) overgrowth(x+3.41*Math.cos(j),0,z+3.45*Math.sin(j),1.43,true);
        }
        break;
      }
      case 'glade': pillar(23,.81);break;
    }
  }

  // Duskfall's shoulders, bars and walls are real obstacles. Keep the
  // caller's approach and the existing level requirement intact.
  const verge=DUSKFALL_OBSTACLES.map(center);
  for(const [index,{x,z,w,d}] of verge.entries()){
    if(index===0){spill(x,z,w,d);continue;}
    if(index<=5){tree(x,z,false);continue;}
    if(index===6){relic('provisions',x,.02,z,.76); continue;}
    if(index===16){
      for(let j=-5;j<=5;j++) box(x+w*j/11,2.36,z,.135,4.72,.28,plate);
      box(x,2.58,z,w,.27,.34,copper);
      box(x,4.84,z,w+.07,.85,d,basalt);
      sign('Duskfall Gate',x,4.84,z-d*.5-.13,5.58,Math.PI);
      continue;
    }
    const height=index===14||index===15?6:index>16?3.93:index===10||index===12 ? .85 : 3.54;
    box(x,height/2,z,w,height,d,basalt);
    box(x,height,z,w+.13,.27,d+.13,plate);
    lit(x,height-.32,z,w+.06,.081,d+.06,purple);
    if(index===7||index===14||index===15) {
      relic('angel',x,height+.14,z,.73,Math.PI);
      leaves(x,height-2.85,z-d*.5-.21,w*.95,3.07,0,0xd2d5c3,true);
    }
  }
  for(const batch of [masonry,luminous,screens,water,fire,plants]) batch.mount(scene);
  loadRelics(scene,relics);
}
