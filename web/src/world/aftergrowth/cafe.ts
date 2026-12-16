import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Paint = (c: CanvasRenderingContext2D) => void;
type Material = T.Material;
type Point = [number, number, number];
const pi = Math.PI;
const ease = (a:number,b:number,t:number) => T.MathUtils.smoothstep(t,a,b);

function canvas(paint: Paint, width=512, height=width) {
  const el = document.createElement('canvas');
  el.width = width; el.height = height;
  const c = el.getContext('2d')!;
  c.scale(width/512, height/512);
  paint(c);
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function grain(r:()=>number) {
  return canvas(c => {
    // Blend several lengths of stone grain. Use the same relief for the bump.
    for (let s=8; s<=512; s*=2) {
      const layer = document.createElement('canvas');
      layer.width = layer.height = s;
      const cx=layer.getContext('2d')!;
      const data=cx.createImageData(s,s);
      for(let i=0;i<data.data.length;i+=4){
        const n=80+r()*175;
        data.data[i]=data.data[i+1]=data.data[i+2]=n;
        data.data[i+3]=255;
      }
      cx.putImageData(data,0,0);
      c.globalAlpha=s===8?1:s===512?.43:.23;
      c.drawImage(layer,0,0,512,512);
    }
    c.strokeStyle='#221608';
    for(let i=0;i<280;i++){
      c.globalAlpha=r()*.55;
      const x=r()*512,y=r()*512;
      c.lineWidth=r()*.85;
      c.beginPath(); c.moveTo(x,y); c.lineTo(x+Math.pow(r(),5)*80+1,y+r()*6-3); c.stroke();
    }
  });
}

// Fired stoneware. The reference point for the painted sunrise faces the
// camera when the handle is turned toward the right hand, away from the join.
function daybreakGlaze(random:()=>number) {
  return canvas(c=>{
    c.scale(1,4);
    const glaze=c.createLinearGradient(0,0,0,128);
    for(const [y,color] of [[0,'#faf1dc'],[.155,'#e9ddc1'],[.159,'#254747'],
      [.26,'#1a4946'],[.62,'#103132'],[.91,'#082022'],[1,'#0b1819']] as const){
      glaze.addColorStop(y,color);
    }
    c.fillStyle=glaze;
    c.fillRect(0,0,512,128);
    // Vertical fluting and slip ridges beneath the satin underglaze.
    for(let j=0;j<112;j++) {
      c.fillStyle='#d4c6a014'; c.fillRect(j*512/112,71,1.3,51);
      c.fillStyle='#040d1d32'; c.fillRect(j*512/112+1.3,71,1.4,51);
    }
    c.fillStyle='#c58a4e';
    for(const y of [20,23,68,71,112])c.fillRect(0,y,512,y===20?1.7:.73);
    c.save(); c.translate(276,44);
    c.fillStyle='#ffc879'; c.strokeStyle='#ffba6e';
    c.beginPath(); c.arc(0,1,11,pi,2*pi); c.fill();
    for(let j=0;j<4;j++)c.fillRect(-14+1.8*j,4+2.8*j,28-3.6*j,1.5);
    c.lineWidth=.76;
    for(let j=0;j<17;j++){
      const a=pi*j/16, reach=j%2?16:19;
      c.beginPath(); c.moveTo(Math.cos(a)*13,1-Math.sin(a)*13);
      c.lineTo(Math.cos(a)*reach,1-Math.sin(a)*reach); c.stroke();
    }
    c.restore();
    for(let j=0;j<3700;j++){
      c.fillStyle=j%3?'#4a251882':'#d3c7aa44';
      const d=.12+.85*random()**5;
      c.fillRect(random()*512,19+random()*109,d,d);
    }
  },1024,256);
}

function latte(r:()=>number) {
  return canvas(c=>{
    const crema=c.createRadialGradient(248,270,52,256,256,258);
    ['#b7652c','#c47c3a','#9a4618','#eaad61','#7a300b','#3e1706']
      .forEach((col,i)=>crema.addColorStop([0,.58,.82,.94,.97,1][i]!,col));
    c.fillStyle=crema; c.fillRect(0,0,512,512);
    c.translate(256,256);
    for(let i=0;i<3800;i++){
      const a=r()*pi*2, rad=256*(1-r()**3);
      c.fillStyle=i%3?'#fff2c844':'#4e170c77';
      c.beginPath(); c.arc(Math.cos(a)*rad,Math.sin(a)*rad,.4+r()**5*3,0,2*pi); c.fill();
    }
    c.rotate(-.53); c.translate(0,10);
    c.fillStyle='#ffeed3'; c.strokeStyle='#ffeed3';
    c.save();
    for(let k=0;k<19;k++){
      c.rotate(.047);
      c.globalAlpha=.6*r();
      c.lineWidth=r()*3;
      c.beginPath(); c.arc(0,-11,161+k*3,.72+r(),3.97+r()); c.stroke();
    }
    c.restore();
    for(const dir of [-1,1]){
      c.save(); c.scale(dir,1);
      for(let i=0;i<9;i++){
        const h=124-i*25, w=154-i*10;
        c.globalAlpha=.74+i*.03;
        c.beginPath();
        c.moveTo(0,h);
        c.bezierCurveTo(.58*w,h+8,w*1.13,h-65,w,h-105+i*8);
        c.bezierCurveTo(.9*w,h-65,w*.42,h-30,0,h-16);
        c.fill();
      }
      c.beginPath(); c.moveTo(0,-148); c.bezierCurveTo(23,-199,129,-145,0,-64); c.fill(); c.restore();
    }
    c.lineWidth=11;
    c.beginPath(); c.moveTo(0,-149); c.quadraticCurveTo(-9,-78,0,169); c.stroke();
    // Microfoam settles against the glaze. Fine broken rings of bubbles
    // catch the rim light and soften the edges of the poured pattern.
    c.resetTransform();
    c.translate(256,256);
    for(let j=0;j<1700;j++){
      const a=r()*2*pi, rad=249-r()**1.7*58;
      const x=Math.cos(a)*rad, y=Math.sin(a)*rad, size=.36+3.7*r()**6;
      c.fillStyle='#64310859';
      c.beginPath(); c.arc(x,y,size,0,pi*2); c.fill();
      if(size>1.2){
        c.lineWidth=.72; c.strokeStyle='#ffedc4ae';
        c.beginPath(); c.arc(x,y,size*.87,pi,1.67*pi); c.stroke();
      }
    }
    // Displace the rosetta along the pour, using the same displacement
    // across a run of adjacent pixels to avoid a noisy photographic edge.
    const pixels=c.getImageData(0,0,512,512), src=pixels.data.slice();
    for(let y=0;y<512;y++) {
      const flow=3.8*Math.sin(y*.052)+1.1*Math.sin(y*.219);
      for(let x=0;x<512;x++){
        const u=Math.max(0,Math.min(511,Math.round(x+flow+.87*Math.sin(x*.06+y*.079))));
        const v=Math.max(0,Math.min(511,Math.round(y+2*Math.sin(x*.043+y*.03))));
        const dst=4*(y*512+x), source=4*(v*512+u);
        const fleck=(r()-.55)*17;
        for(let k=0;k<3;k++)pixels.data[dst+k]=src[source+k]!+fleck;
      }
    }
    c.putImageData(pixels,0,0);

  });
}

// Batch only the stationary scenery. Cup, wrist and steam stay independently animated.
function batch(group:T.Group) {
  const sets=new Map<Material,T.BufferGeometry[]>();
  group.updateMatrixWorld(true);
  group.traverse(obj=>{
    if(!(obj instanceof T.Mesh))return;
    const m=obj.material as Material;
    const g=obj.geometry.index?obj.geometry.toNonIndexed():obj.geometry.clone();
    g.applyMatrix4(obj.matrixWorld);
    if(!sets.has(m))sets.set(m,[]);
    sets.get(m)!.push(g);
    obj.geometry.dispose();
  });
  group.clear();
  for(const [mat,geos] of sets) {
    const combined=mergeGeometries(geos);
    const mesh=new T.Mesh(combined,mat);
    mesh.castShadow=!mat.transparent;
    mesh.receiveShadow=true;
    group.add(mesh);
  }
}

export function createCafe(scene:T.Scene) {
  let seed=40951;
  const r=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const shop=new T.Group();
  shop.name='Daybreak · concourse 07';
  const grainMap=grain(r);
  let fine=128913;
  const detailRandom=()=>((fine=Math.imul(fine,1664525)+1013904223>>>0)/4294967296);
  function stone(file:string) {
    const image=new T.TextureLoader().load('/assets/aftergrowth/cafe-'+file+'.webp');
    image.colorSpace=T.SRGBColorSpace;
    image.anisotropy=4;
    return image;
  }
  const solid=(color:number,roughness=.8,metalness=0,map?:T.Texture)=>
    new T.MeshStandardMaterial({color,roughness,metalness,...(map ? {map} : {})});
  function worn(color:number,roughness=.7,metalness=.1) {
    const m=solid(color,roughness,metalness,grainMap);
    m.bumpMap=grainMap; m.bumpScale=.032;
    return m;
  }
  const lit=(color:number,intensity=1)=>new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(intensity)});
  const concrete=worn(0xc5b79c), verdigris=worn(0x44706b), ink=worn(0x263437,.57,.55);
  const copper=worn(0xd28749,.4,.54), dark=solid(0x161818), gold=solid(0xd59350,.32,.64);
  const steel=solid(0x737572,.27,.85), enamel=solid(0xc9b28d,.29,.2), vinyl=worn(0x843d28,.38);
  const amber=lit(0xffb05a,2.8), strip=lit(0xffd89a,3), mint=lit(0x9bfbd9,2);
  const unit=new T.BoxGeometry(1,1,1);
  function mesh(g:T.BufferGeometry,m:Material,x:number,y:number,z:number,p:T.Object3D=shop){
    const o=new T.Mesh(g,m); o.position.set(x,y,z); p.add(o);
    o.castShadow=!m.transparent; o.receiveShadow=true;
    return o;
  }
  function box(m:Material,x:number,y:number,z:number,w:number,h:number,d:number,p:T.Object3D=shop){
    const o=mesh(unit,m,x,y,z,p); o.scale.set(w,h,d); return o;
  }
  function disc(m:Material,x:number,y:number,z:number,a:number,h:number,b=a,p:T.Object3D=shop,sides=32){
    return mesh(new T.CylinderGeometry(a,b,h,sides),m,x,y,z,p);
  }
  function ring(m:Material,x:number,y:number,z:number,a:number,t:number,p:T.Object3D=shop){
    // Small static trim shares a lower tessellation budget. The hero
    // porcelain, watch and visible table rims keep full radial resolution.
    const trim=p===shop&&a<.3;
    const o=mesh(new T.TorusGeometry(a,t,trim?5:8,trim?28:54),m,x,y,z,p);
    o.rotation.x=pi/2;
    return o;
  }
  function pipe(m:Material,pts:Point[],rad:number,p:T.Object3D=shop){
    const curve=new T.CatmullRomCurve3(pts.map(q=>new T.Vector3(...q)));
    const fineVine=p===shop&&rad<=.015;
    return mesh(new T.TubeGeometry(curve,pts.length*(fineVine?2:4),rad,fineVine?5:8,false),m,0,0,0,p);
  }
  function poster(map:T.Texture,x:number,y:number,z:number,w:number,h:number,ry=0,glow=0) {
    const mat=solid(0xffffff,.73,0,map);
    mat.emissive.set(0xffffff); mat.emissiveMap=map; mat.emissiveIntensity=glow;
    const o=mesh(new T.PlaneGeometry(w,h),mat,x,y,z); o.rotation.y=ry; return o;
  }
  const fade=canvas(c=>{
    const g=c.createRadialGradient(256,256,0,256,256,256);
    g.addColorStop(0,'#fff'); g.addColorStop(.34,'#ffffff99'); g.addColorStop(1,'#ffffff00');
    c.fillStyle=g; c.fillRect(0,0,512,512);
  },128);
  const shade=new T.MeshBasicMaterial({color:0x080302,map:fade,transparent:true,depthWrite:false,opacity:.76});
  function contact(x:number,y:number,z:number,w:number,h=w){
    const o=mesh(new T.PlaneGeometry(w,h),shade,x,y,z); o.rotation.x=-pi/2;
  }
  function lamp(x:number,y:number,z:number,strength:number,distance:number) {
    const point = new T.PointLight(0xffac66,strength,distance,1.8);
    point.position.set(x,y,z); scene.add(point);
  }

  // Window counter. The first shot is framed in metres, down to the lip of the porcelain.
  const marble=solid(0xd2cdc0,.32,.09,stone('verde'));
  marble.bumpMap=grainMap;
  marble.bumpScale=.004;
  function table(x:number,z:number){
    contact(x,.035,z,1.48,1.27);
    disc(ink,x,.068,z,.213,.056,.29);
    disc(copper,x,.389,z,.045,.688,.069);
    disc(ink,x,.695,z,.197,.054,.108);
    disc(gold,x,.729,z,.443,.039,.428);
    disc(marble,x,.752,z,.437,.025,.437,shop,80);
    ring(gold,x,.764,z,.428,.004);
    ring(gold,x,.765,z,.409,.001);
  }
  table(.53,-.56);
  const ticket=canvas(c=>{
    c.fillStyle='#dbbd8a'; c.fillRect(0,0,512,512);
    c.fillStyle='#352319'; c.font='bold 73px Arial'; c.fillText('DAYBREAK',40,84);
    c.fillRect(42,101,415,5); c.font='32px monospace';
    c.fillText('07   •   CONCOURSE',41,154);
    c.fillText('FLAT WHITE    1.00',42,222); c.fillText('OAT MILK      0.20',42,268);
    c.font='bold 50px monospace'; c.fillText('TOTAL    1.20',42,350);
    for(let j=42;j<456;j+=4+Math.floor(r()*12)) c.fillRect(j,397,2+r()*6,67);
  },256);
  // Curl the thermal paper where it lifts clear of the wet stone.
  const paper=new T.PlaneGeometry(.091,.139,10,15);
  const paperVertex=paper.getAttribute('position');
  for(let i=0;i<paperVertex.count;i++){
    const x=paperVertex.getX(i), y=paperVertex.getY(i);
    paperVertex.setZ(i,Math.max(0,x-y-.056)**2*3+.0004*Math.sin(190*y));
  }
  paper.computeVertexNormals();
  const slip=mesh(paper,solid(0xf5ead7,.92,0,ticket),.537,.766,-.444);
  slip.rotation.set(-pi/2,0,-.35);
  contact(.54,.765,-.444,.15,.21);
  const spoonProfile=[[0,.0007],[.009,.002],[.015,.004],[.018,.007],[.018,.0082],
    [.016,.0065],[.011,.004],[0,.0014]].map(([x,y])=>new T.Vector2(x,y));
  const spoon=mesh(new T.LatheGeometry(spoonProfile,36),steel,.213,.7645,-.585);
  spoon.scale.z=1.53; spoon.rotation.y=.28;
  const stem=box(steel,.239,.769,-.499,.0085,.00165,.129);
  stem.rotation.set(.047,.28,0);
  const end=mesh(new T.SphereGeometry(1,14,8),steel,.259,.766,-.438);
  end.scale.set(.008,.0014,.021);
  end.rotation.y=.28;
  contact(.213,.7649,-.585,.062,.08);
  contact(.24,.7649,-.5,.043,.185);
  // A shallow, dished saucer gives the porcelain a visible point of contact.
  const saucer=[[0,.00015],[.041,.00015],[.057,.002],[.069,.007],[.070,.009],
    [.069,.010],[.065,.009],[.054,.005],[.039,.0016],[0,.0014]];
  mesh(new T.LatheGeometry(saucer.map(([x,y])=>new T.Vector2(x,y)),64),enamel,.328,.7645,-.532);
  ring(gold,.328,.7746,-.532,.068,.00065);
  ring(gold,.328,.7681,-.532,.046,.00048);
  contact(.328,.7649,-.532,.19);
  contact(.58,.765,-.83,.19);
  disc(ink,.58,.837,-.83,.043,.145,.047);
  ring(copper,.58,.91,-.83,.043,.004);
  ring(copper,.58,.772,-.83,.047,.0026);
  for(let j=0;j<34;j++) {
    const a=j*2*pi/34;
    const rib=box(copper,.58+.045*Math.cos(a),.839,-.83+.045*Math.sin(a),.003,.126,.002);
    rib.rotation.y=-a;
  }
  for(let i=0;i<9;i++) {
    const s=box(enamel,.58+r()*.03-.015,.925,-.83+r()*.03,.014,.09,.003);
    s.rotation.z=r()-.5; s.rotation.y=r()*pi;
  }
  for(let i=0;i<38;i++){
    const q=r()*pi*2,a=.075+r()*.045;
    box(dark,.34+Math.cos(q)*a,.765,-.53+Math.sin(q)*a,.002,.0016,r()*.004).rotation.y=q;
  }

  const cup=new T.Group();
  const ceramic=solid(0xf5e9ce,.22,.02);
  const porcelain=solid(0xffffff,.17,.06,daybreakGlaze(detailRandom));
  porcelain.bumpMap=grainMap; porcelain.bumpScale=.0014;
  const profile=[[0,0],[.031,0],[.033,.004],[.033,.008],[.036,.011],[.043,.021],[.047,.03],[.051,.044],
    [.053,.059],[.054,.073],[.053,.078],[.051,.079],[.05,.078],[.049,.067],[.048,.05],[.039,.023],[.025,.012],[0,.012]];
  const form=new T.LatheGeometry(profile.map(([u,v])=>new T.Vector2(u,v)),80,pi);
  // Map by physical height so the painted lines stay level around the bowl.
  const uv=form.getAttribute('uv');
  for(let i=0;i<uv.count;i++) {
    const k=i%profile.length;
    const v=profile[k]![1]!/.079;
    uv.setY(i,k<=11?v:.878+.12*v);
  }
  mesh(form,porcelain,0,0,0,cup);
  ring(gold,0,.078,0,.0519,.00083,cup);
  ring(gold,0,.067,0,.05359,.00044,cup);
  ring(gold,0,.009,0,.0341,.00067,cup);
  cup.scale.y=1.16;
  pipe(ceramic,[[.05,.068,0],[.08,.069,0],[.094,.059,0],[.093,.035,0],[.072,.021,0],[.043,.021,0]],.0052,cup);
  const coffee=solid(0xc9c4ac,.29,0,latte(detailRandom)); coffee.emissiveMap=coffee.map; coffee.emissive.set(0x1d0b05);
  // The surface stays level as the cup rotates. Follow the tapered inner
  // wall and lower the fill level once the coffee has touched the lip.
  const surface=new T.CircleGeometry(1,72).rotateX(-pi/2);
  const rim=surface.getAttribute('position') as T.BufferAttribute;
  const outline=rim.clone();
  const drink=mesh(surface,coffee,0,0,0,cup);
  drink.castShadow=false;
  let lastPour=-1;
  function pour(tilt:number,t:number) {
    if(t===lastPour)return;
    lastPour=t;
    const slope=Math.tan(cup.rotation.x)/cup.scale.y;
    const slosh=t>5.32 ? Math.sin((t-5.32)*21)*Math.exp(-(t-5.32)*5)*.017 : 0;
    const dx=-slope*Math.sin(cup.rotation.y)+slosh, dz=slope*Math.cos(cup.rotation.y);
    const maxSlope=Math.tan(.364*(t>2.81?1:tilt))/cup.scale.y;
    const center=Math.min(.069,.0776-maxSlope*.0505);
    for(let i=0;i<rim.count;i++){
      const a=outline.getX(i), b=outline.getZ(i);
      const slopeAtEdge=dx*a+dz*b;
      const y=center+.049*slopeAtEdge;
      const radius=y<.05 ? .0484+(y-.05)/3 : y<.067 ? .0484+(y-.05)/17 : .0494+(y-.067)/11;
      rim.setXYZ(i,a*radius,center+radius*slopeAtEdge,b*radius);
    }
    rim.needsUpdate=true;
    surface.computeVertexNormals();
  }

  // A battered watch links the forearm to the same warm metal and green
  // enamel as the coffee bar. Mount it on the sleeve joint, clear of the wrist.
  let secondHand:T.Group|undefined;
  function fieldWatch() {
    const watch=new T.Group();
    const rubber=worn(0x211f1b,.93), brass=solid(0xc18542,.34,.73);
    const bezel=solid(0x3b4340,.35,.65);
    const band=disc(rubber,-.004,0,.041,.048,.024,.048,watch,52);
    band.rotation.x=pi/2;
    band.scale.x=.85;
    for(const s of [-1,1]) {
      const edge=ring(bezel,-.004,0,.041+s*.011,.048,.00085,watch);
      edge.rotation.x=0;
      edge.scale.x=.85;
    }
    const dial=new T.Group();
    dial.rotation.z=.57;
    dial.position.set(-.004,.002,.041);
    watch.add(dial);
    const face=canvas(c=>{
      c.fillStyle='#102424'; c.fillRect(0,0,512,512);
      c.save();
      c.translate(256,256);
      for(let i=0;i<60;i++){
        c.fillStyle=i%5 ? '#789786':'#f4e7bb';
        c.fillRect(i%5?-3:-10,-234,i%5?6:20,i%5?19:44);
        c.rotate(pi/30);
      }
      c.font='bold 52px Arial'; c.textAlign='center'; c.fillText('07',0,138);
      c.rotate(.92); c.fillStyle='#e2d3ae';
      c.fillRect(-11,-166,22,200);
      c.rotate(-1.85); c.fillRect(-14,-106,28,125);
      c.restore();
      c.fillStyle='#e56726';
      c.beginPath(); c.arc(256,256,19,0,2*pi); c.fill();
    },256);
    const glass=solid(0xffffff,.24,.15,face);
    glass.emissive.set(0x928662); glass.emissiveMap=face;
    disc(bezel,0,.053,0,.024,.012,.023,dial,54);
    ring(brass,0,.058,0,.023,.0013,dial);
    ring(bezel,0,.058,0,.0205,.001,dial);
    mesh(new T.CircleGeometry(.0205,56),glass,0,.0593,0,dial).rotation.x=-pi/2;
    for(const side of [-1,1]) {
      disc(brass,0,.054,side*.024,.0028,.004,.0028,dial,12).rotation.x=pi/2;
      for(const offset of [-1,1])box(bezel,.021*side,.048,offset*.013,.012,.009,.004,dial);
    }
    dial.scale.set(.89,.89,.89);
    batch(watch);
    secondHand=new T.Group();
    secondHand.position.set(0,.0596,0);
    box(lit(0xff7432,1.18),-.0055,0,0,.018,.00024,.00058,secondHand);
    dial.clear().add(secondHand);
    watch.add(dial);
    return watch;
  }
  // Adapted from JUST's Hand With Gloves. The index and middle fingers
  // wrap through the ceramic loop. The thumb rests over its top edge.
  const grip=new T.Group();
  grip.name='Right arm';
  let mixer:T.AnimationMixer|undefined, sleeve:T.Object3D|undefined, elbow:T.Object3D|undefined;
  new GLTFLoader().load('/assets/aftergrowth/cafe-sleeve.glb',({scene:arm,animations})=>{
    sleeve=arm.getObjectByName('Sleeve');
    elbow=arm.getObjectByName('Elbow');
    arm.traverse(part=>{
      if(!(part instanceof T.SkinnedMesh))return;
      part.frustumCulled=false;
      const fabric=part.material as T.MeshStandardMaterial;
      if(fabric.normalMap)fabric.normalMap.anisotropy=4;
      if(fabric.name==='textile')fabric.color.setRGB(1.26,1.61,1.52);
      else fabric.color.setRGB(1.56,1.58,1.49);
      part.castShadow=part.receiveShadow=true;
    });
    sleeve?.add(fieldWatch());
    grip.add(arm);
    mixer=new T.AnimationMixer(arm);
    const open=mixer.clipAction(animations[0]!);
    open.setLoop(T.LoopOnce,1);
    open.clampWhenFinished=true;
    open.play();
  });
  const forearm=new T.Vector3(),forward=new T.Vector3(0,0,1);
  const inverseWrist=new T.Quaternion();
  const elbowAngles=new T.Euler();
  // Several transparent strands in a single texture. Each sprite follows
  // an independent rising arc in the small updraft above the rim.
  const vapour=canvas(c=>{
    c.lineCap='round';
    const g=c.createLinearGradient(0,512,0,0);
    g.addColorStop(0,'#fff0'); g.addColorStop(.36,'#fffaeb42');
    g.addColorStop(.62,'#fff6e934'); g.addColorStop(1,'#fff0');
    c.strokeStyle=g;
    for(let j=0;j<35;j++){
      const x=255+(detailRandom()-.5)*122;
      c.lineWidth=9+detailRandom()*34;
      c.beginPath(); c.moveTo(x,510);
      c.bezierCurveTo(x+243,322,x-240,280,x+(detailRandom()-.4)*301,0);
      c.stroke();
    }
  },128,256);
  const steam=Array.from({length:6},()=>{
    const s=new T.Sprite(new T.SpriteMaterial({map:vapour,transparent:true,opacity:.15,depthWrite:false}));
    cup.add(s); return s;
  });

  function closeDetail(object:T.Object3D,distance:number){
    const detail=new T.LOD();
    detail.addLevel(object,0);
    detail.addLevel(new T.Group(),distance,.12);
    return detail;
  }
  scene.add(closeDetail(cup,16),grip);

  const limestone=stone('basin');
  const tileMaps=[0xa69982,0x928978,0x848477,0x9c917f,0x355453].map(col=>{
    const slab=solid(col,.44,.08,limestone);
    slab.bumpMap=grainMap; slab.bumpScale=.013;
    return slab;
  });
  box(ink,0,0,-1,11,.046,8);
  for(let i=-5;i<=5;i++)for(let j=-5;j<=2;j++){
    const accent=Math.abs(i)===4||j===2;
    const tile=box(tileMaps[accent?4:Math.floor(r()*4)]!,i,.027,j+.5,.996,.013,.996);
    tile.rotation.y=Math.floor(r()*4)*pi/2;
    if(Math.abs(i)===1 || !i){
      for(const a of [-1,1]){
        box(copper,i+a*.46,.034,j+.5,.01,.001,1);
        box(copper,i,.034,j+.5+a*.46,1,.001,.01);
      }
    }
  }
  for(let j=-4;j<3;j++){
    box(verdigris,0,.035,j,.078,.002,.078).rotation.y=pi/4;
    box(gold,0,.036,j,.047,.002,.047).rotation.y=pi/4;
  }

  // A glazed frontage with shard profiles, broken transoms and open double sliders.
  const glass=new T.MeshStandardMaterial({color:0x85a99d,transparent:true,depthWrite:false,
    opacity:.27,roughness:.08,metalness:.42,side:T.DoubleSide});
  function shard(x:number,y:number,z:number,width:number,height:number){
    const profile=new T.Shape();
    profile.moveTo(0,0); profile.lineTo(width,0);
    for(let i=6;i>=0;i--)profile.lineTo(i*width/6,height*(.08+r()**3));
    profile.closePath();
    return mesh(new T.ShapeGeometry(profile),glass,x,y,z);
  }
  for(const a of [-1,1]){
    box(ink,a*3.29,.218,-5,4.42,.436,.22);
    box(copper,a*3.29,.448,-5,4.42,.054,.32);
    box(ink,a*3.29,3.23,-5,4.42,.54,.32);
    box(copper,a*3.29,2.94,-5,4.42,.04,.19);
    box(ink,a*3.29,2.45,-5,4.42,.06,.13);
    box(verdigris,a*1.08,1.5,-5,.24,3,.37);
    box(steel,a*.963,1.5,-4.832,.02,3,.035);
    box(mint,a*1.08,1.66,-4.81,.02,.62,.018);
    box(ink,a*1.08,1.15,-4.77,.112,.19,.081);
    box(amber,a*1.08,1.15,-4.725,.084,.01,.008);
    for(let i=0;i<4;i++){
      const x=a*(1.2+i*1.05),left=a>0?x:x-1.05;
      box(ink,x,1.69,-5,.054,2.56,.12);
      box(copper,x,1.69,-4.935,.014,2.56,.008);
      if(i===2&&a===1)box(glass,left+.525,1.45,-5,1.046,1.98,.018);
      else{
        shard(left,.476,-5,1.05,r()*.6+.155);
        shard(left,2.41,-5,1.05,-r()*.8-.166);
      }
      if(i%2)shard(left,2.92,-5,1.05,-.34);
      else box(glass,left+.525,2.69,-5,1.05,.42,.01);
    }
    box(ink,a*5.42,1.75,-1,.2,3.5,8);
    for(let j=-5;j<3;j++){
      box(concrete,a*5.33,2.23,j+.5,.047,2.2,.993);
      box(verdigris,a*5.3,.55,j+.5,.088,1.09,.99);
      box(copper,a*5.264,1.12,j+.5,.09,.044,.998);
    }
    for(const d of [-4.81,-1.2,2.81]) {
      box(ink,a*5.232,1.76,d,.35,3.52,.34);
      box(copper,a*5.053,1.74,d,.012,2.82,.12);
    }
  }
  box(ink,0,3.05,-5,2.32,.9,.41);
  box(strip,0,2.61,-4.82,1.84,.027,.083);
  box(copper,0,.037,-5,1.95,.03,.47);
  for(let j=0;j<8;j++) box(ink,0,.053,-5.19+j*.055,1.86,.008,.032);

  const sign=canvas(c=>{
    c.fillStyle='#101b1d'; c.fillRect(0,0,512,512);
    c.save(); c.scale(1,3.45); c.translate(4,4);
    c.beginPath(); c.arc(55,78,42,pi,2*pi); c.fillStyle='#ff8937'; c.fill();
    for(let j=0;j<4;j++) c.fillRect(13+4*j,83+8*j,84-8*j,5);
    c.shadowColor='#ff8722'; c.shadowBlur=5;
    c.fillStyle='#ffcf86'; c.font='bold 67px Arial';
    c.fillText('DAYBREAK',117,91,372); c.restore();
    c.font='bold 65px monospace'; c.fillStyle='#a6beb8'; c.fillText('C O N C O U R S E   0 7',123,444,357);
  },1024,320);
  poster(sign,0,3.025,-4.788,2.13,.69,0,.87);
  poster(sign,0,3.025,-5.216,2.13,.69,pi,1.4);
  box(ink,0,1.75,3,11,3.5,.24);
  for(let i=-5;i<=5;i++){
    box(concrete,i,1.77,2.872,.99,3.39,.048);
    for(let k=0;k<3;k++)box(verdigris,i-.334+k*.334,.622,2.84,.315,1.19,.078);
  }
  box(copper,0,1.223,2.78,10.7,.05,.07);
  box(ink,0,2.32,2.71,3.06,1.11,.16);
  poster(sign,0,2.32,2.616,2.97,1,pi,.92);

  // Faded travel posters commemorate the passages outside the plaza.
  const prints = [
    ['FROSTGATE','#b6d5d0','#ec8842','#3a6b69','#286065','#163940'],
    ['DUSKFALL','#e89c77','#ffe5ab','#985450','#612f3c','#332233'],
    ['THE GARDEN','#e3c588','#fff9d3','#899350','#4d6036','#14352f']
  ] as const;
  prints.forEach(([title,sky,sun,far,mid,near],i)=>{
    const print = canvas(c=>{
      c.fillStyle=sky; c.fillRect(0,0,512,512);
      c.fillStyle=sun; c.beginPath(); c.arc(270,177,108,0,pi*2); c.fill();
      [far,mid,near].forEach((color,j)=>{
        c.beginPath(); c.moveTo(0,512);
        for(let k=0;k<38;k++){
          const x=k*14;
          c.lineTo(x,195+Math.sin(x*.017+i+j*2.8)*50+Math.sin(k*.5)*10+r()*14+j*69);
        }
        c.lineTo(512,512); c.closePath(); c.fillStyle=color; c.fill();
      });
      c.fillStyle='#ffe7bd'; c.textAlign='center'; c.font='bold 57px Arial';
      c.fillText(title,256,444,460);
      c.font='19px monospace'; c.fillText('L A S T   S E A T     /    0'+(i+1),256,484);
      c.globalAlpha=.36;
      for(let j=0;j<1400;j++)c.fillRect(r()*512,r()*512,r()*12,1+r());
    });
    const z=[-3.18,-.11,1.66][i]!;
    box(copper,-5.207,2.09,z,.098,1.31,1.17);
    box(enamel,-5.152,2.09,z,.021,1.26,1.12);
    poster(print,-5.137,2.09,z,1.039,1.18,pi/2,.17);
  });
  const paint=canvas(c=>{
    c.fillStyle='#152320'; c.fillRect(0,0,512,512);
    c.strokeStyle='#bf953d'; c.lineWidth=11;
    for(let j=0;j<8;j++){
      c.beginPath(); c.arc(124,220,86*j,0,pi*2); c.stroke();
    }
    c.fillStyle='#d9b04e'; c.beginPath(); c.arc(124,220,63,0,pi*2); c.fill();
    c.fillStyle='#1d2320';
    for(let j=0;j<2200;j++)c.fillRect(r()*512,r()*512,r()*9+r()*8,1+r()*4);
  });
  for(const a of [-1,1]) {
    poster(paint,a*3.402,2.212,2.837,2.86,1.86,pi,.12);
    box(copper,a*3.402,3.15,2.82,2.86,.023,.047);
    box(copper,a*3.402,1.279,2.82,2.86,.023,.047);
  }
  // Industrial roof, buckled louvers and a collapsed skylight.
  for(let j=-5;j<=2;j++){
    box(ink,0,3.48,j,11.28,.23,.123);
    for(let i=-5;i<=5;i++){
      if(i>=-3 && i<=0 && j>=-4&&j<=-3){
        shard(i-.48,3.5,j+.5,.94,-.34).rotation.x=.74;
      } else box(verdigris,i,3.56,j+.5,.992,.12,.998);
      if(i<-1||i>1)box(ink,i,3.425,j+.5,.047,.13,1);
    }
  }
  for(let i=-5;i<=5;i++){
    box(ink,i-.5,3.39,-1,.095,.16,8);
    if(i%2)box(copper,i-.5,3.301,-1,.051,.021,8);
  }
  for(const a of [-1,1]){
    for(const z of [-4.8,-1.2,2.73]){
      pipe(ink,[[5.12*a,1,z],[5.08*a,2.55,z],[4.76*a,3,z],[3.61*a,3.25,z],[.03*a,3.25,z]],.127);
      pipe(copper,[[5.12*a,1,z+.13],[5.08*a,2.5,z+.13],[4.76*a,2.93,z+.13],[3.61*a,3.2,z+.13],[.03*a,3.2,z+.13]],.036);
    }
    for(let j=0;j<3;j++){
      const x=a*(3.48+.251*j);
      disc(j?ink:copper,x,3.11,-1,.09,8).rotation.x=pi/2;
      for(let k=-4;k<3;k+=2)disc(steel,x,3.11,k,.1,.1).rotation.x=pi/2;
    }
    for(let j=0;j<5;j++){
      const x=a*(1.26+r()*1.6),z=-4.7+j*.38;
      pipe(dark,[[x,3.42,z],[x+a*.97,2.88-r()*.49,z-.43],[x+a*1.76,3.34,z+.6]],.015);
    }
  }

  // Ribbed terracotta banquettes and a row of suspended brass shades.
  for(const z of [-3.27,-.94,1.44]) {
    box(ink,-4.48,.241,z,1.47,.42,2.22);
    box(vinyl,-4.42,.481,z,1.34,.136,2.18);
    box(vinyl,-4.95,.797,z,.23,.88,2.17).rotation.z=.13;
    for(let k=0;k<10;k++){
      box(vinyl,-4.811,.829,z-.99+k*.218,.129,.77,.212).rotation.z=.12;
      box(copper,-4.761,1.21,z-.99+k*.218,.05,.022,.212);
    }
    table(-3.52,z);
    for(const a of [-1,1]){
      const x=a>0?2.27:-3.42;
      const y=2.32+r()*.118;
      disc(ink,x,(3.44+y)/2,z,.017,3.44-y);
      disc(copper,x,y+.115,z,.053,.194);
      disc(ink,x,y,z,.089,.189,.236);
      disc(amber,x,y-.095,z,.222,.027);
      ring(gold,x,y-.09,z,.229,.014);
      ring(strip,x,y-.053,z,.202,.008);
    }
  }
  // Counter, hand-lettered menu and twin-group espresso machine.
  box(verdigris,2.8,.534,-.75,1.26,1,5.94);
  box(ink,2.8,.13,-.75,1.292,.201,5.94);
  box(gold,2.8,.975,-.75,1.352,.037,6.01);
  box(marble,2.8,1.047,-.75,1.438,.12,6.11);
  box(amber,2.135,.937,-.75,.05,.019,5.958);
  for(let i=0;i<56;i++)box(ink,2.154,.591,-3.636+i*.105,.052,.705,.042);
  const paddedSeat=new T.LatheGeometry([[0,0],[.178,0],[.192,.005],[.201,.019],
    [.201,.063],[.199,.076],[.187,.085],[.174,.092],[.123,.095],[0,.091]]
    .map(([x,y])=>new T.Vector2(x,y)),36);
  for(let i=0;i<4;i++){
    const z=-2.9+i*1.29;
    contact(1.66,.035,z,.77);
    disc(ink,1.66,.063,z,.166,.049,.202);
    disc(steel,1.66,.387,z,.039,.651);
    ring(copper,1.66,.221,z,.139,.014);
    disc(ink,1.66,.681,z,.19,.042,.125);
    mesh(paddedSeat,vinyl,1.66,.699,z);
    ring(copper,1.66,.698,z,.183,.006);
    ring(vinyl,1.66,.77,z,.199,.004);
    for(let k=0;k<3;k++){
      const a=k*pi*2/3;
      const spoke=box(steel,1.66+.083*Math.cos(a),.221,z+.083*Math.sin(a),.11,.012,.013);
      spoke.rotation.y=-a;
    }
  }
  // Slotted side vents, rolled brass rails, enamel pressure gauges and
  // ceramic demitasses turned over on the warming tray.
  contact(2.719,1.108,-2.58,1.12,1.57);
  box(ink,2.85,1.356,-2.58,.61,.497,1.05);
  for(let k=0;k<18;k++){
    box(dark,2.63+k*.024,1.337,-2.049,.012,.266,.016);
    box(steel,2.638+k*.024,1.337,-2.046,.004,.269,.019);
  }
  for(const a of [-1,1]){
    const z=-2.58+a*.533;
    box(copper,2.85,1.537,z,.6,.024,.012);
    disc(steel,2.525,1.365,z,.032,.408);
    pipe(copper,[[2.56,1.58,z],[2.56,1.688,z],[2.634,1.702,z],
      [2.963,1.702,z],[3.04,1.688,z],[3.04,1.58,z]],.009);
    for(const y of [1.184,1.537])for(const x of [2.58,3.11]){
      disc(gold,x,y,z,.012,.016,.012,shop,8).rotation.x=pi/2;
    }
  }
  for(let i=0;i<6;i++)box(dark,2.378,1.254+i*.026,-2.58,.025,.011,.233);
  for(const z of [-2.69,-2.47])disc(amber,2.376,1.495,z,.014,.021,.014,shop,12).rotation.z=pi/2;
  box(steel,2.506,1.362,-2.58,.11,.437,1.01);
  box(vinyl,2.431,1.359,-2.58,.087,.392,.963);
  box(copper,2.399,1.46,-2.58,.037,.013,.971);
  for(const a of [-1,1]) {
    const z=-2.58+a*.267;
    box(steel,3.219,1.507,z,.311,.147,.428);
    disc(ink,3.291,1.396,z,.089,.09);
    disc(dark,3.408,1.403,z,.022,.29).rotation.z=pi/2;
    disc(steel,2.373,1.329,z,.083,.041).rotation.z=pi/2;
    disc(enamel,2.345,1.329,z,.069,.017).rotation.z=pi/2;
    for(let j=-6;j<=6;j++){
      const angle=j*.32;
      box(j===6?vinyl:ink,2.333,1.329+.057*Math.cos(angle),z+.057*Math.sin(angle),.004,.014,.0036).rotation.x=angle;
    }
    box(ink,2.331,1.329+.019,z-a*.014,.008,.072,.006).rotation.x=-a*.63;
    disc(gold,2.325,1.329,z,.01,.011,.01,shop,12).rotation.z=pi/2;
  }
  for(let j=0;j<9;j++){
    disc(enamel,2.73+(j%2)*.169,1.663,-3.01+j*.1,.044,.112,.056);
    ring(ink,2.73+(j%2)*.169,1.72,-3.01+j*.1,.043,.004);
    ring(copper,2.73+(j%2)*.169,1.617,-3.01+j*.1,.055,.0028);
    mesh(new T.TorusGeometry(.022,.004,6,16),enamel,2.673+(j%2)*.169,1.658,-3.01+j*.1);
  }
  box(ink,4.88,.53,-.71,.76,1,6.65);
  box(marble,4.87,1.058,-.71,.8,.083,6.74);
  for(const y of [1.55,2.11,2.67]){
    box(copper,5.06,y,.35,.45,.04,4.22);
    for(let j=0;j<18;j++){
      const x=4.99,z=-1.54+j*.219,h=r()*.125+.14;
      disc(j%3?ink:verdigris,x,y+h/2+.024,z,.076,h,.076,shop,12);
      disc(copper,x,y+h+.036,z,.071,.027,.071,shop,12);
      disc(j%4?enamel:vinyl,x,y+h*.44,z,.077,h*.32,.077,shop,12);
    }
  }
  const menu=canvas(c=>{
    c.fillStyle='#162421'; c.fillRect(0,0,512,512);
    c.fillStyle='#ffc274'; c.font='bold 54px Arial'; c.fillText('DAYBREAK',32,85);
    c.fillRect(32,108,447,3);
    c.font='32px monospace';
    ['ESPRESSO         02','FLAT WHITE       04','FILTER           03','COLD BREW        04','NITRO            05'].forEach((s,i)=>{
      c.fillStyle='#f6eacc'; c.fillText(s,38,178+55*i,436);
    });
    c.fillStyle='#f48a49'; c.font='24px Arial'; c.fillText('07   /   OPEN ALL HOURS',38,472);
  });
  box(ink,5.08,2.13,-2.947,.211,1.75,1.85);
  poster(menu,4.962,2.13,-2.947,1.732,1.64,-pi/2,1.13);
  lamp(.197,1.948,-.217,2.34,3.98);
  lamp(2.12,2.01,-2.52,4.5,4.7);
  lamp(-3.38,2.07,-2.96,5.3,5.31);

  // Growth breaches the skylight and wraps around the old frames.
  const leaves=[0x46512b,0x899642,0x64843c,0x324222].map(col=>{
    const m=solid(col); m.side=T.DoubleSide; return m;
  });
  const vine=solid(0x443a22);
  // Reuse a folded blade with a curved tip for both the ivy and fallen leaves.
  const leaflet=new T.PlaneGeometry(2,2,2,3);
  const blade=leaflet.getAttribute('position');
  for(let i=0;i<blade.count;i++) {
    const y=blade.getY(i), x=blade.getX(i);
    blade.setXYZ(i,x*(.035+.88*(1-y*y)**.65),y,.59*y*y-.43*Math.abs(x));
  }
  leaflet.computeVertexNormals();
  for(let i=0;i<62;i++){
    const a=i%2===0?1:-1;
    const x=a*(1.31+r()*3.87),z=i%4===0?-4.05+r()*6:-4.75+r()*.28;
    const h=.28+r()**2*1.74;
    const nodes:Point[]=[];
    const count=Math.floor(h*11)+2;
    for(let j=0;j<=count;j++){
      const u=j/count;
      const px=x+Math.sin(u*5+i)*.073,py=3.4-u*h,pz=z+Math.cos(u*6+i)*.089;
      if(j%3===0||j===count)nodes.push([px,py,pz]);
      const dir=(j%2)*2-1;
      const leaf=mesh(leaflet,leaves[Math.floor(r()*4)]!,px+dir*.05,py-.043,pz);
      const s=(.79+r()*.48)*(1-u*.5);
      leaf.scale.set(.053*s,.099*s,.014*s);
      leaf.rotation.set(-.63+r()*.83,r()*pi*.75,dir*(.46+r()*.77));
    }
    pipe(vine,nodes,.006);
  }
  for(let i=0;i<228;i++){
    const x=(r()-.5)*10,z=-5+7.85*r()**3;
    if(i%3){
      const leaf=mesh(leaflet,leaves[i%4]!,x,.041,z);
      contact(x,.0341,z,.086,.097);
      leaf.scale.set(.024+r()*.02,.04+r()*.048,.009);
      leaf.rotation.set(pi/2,0,r()*pi);
    }else{
      const d=mesh(new T.IcosahedronGeometry(1),i%2?concrete:ink,x,.041,z);
      d.scale.set(.014+r()*.053,.006+detailRandom()*.02,.01+r()*.032);
      d.rotation.y=pi*r();
      contact(x,.0341,z,.126,.092);
    }
  }
  // Moss beds creep up the window tracks and into the tile joints.
  const moss=new T.DodecahedronGeometry(1);
  for(let i=0;i<182;i++){
    const a=i%2?1:-1;
    const x=a*(1.27+r()*4.1);
    const sill=r()<.41;
    const y=sill?.48:.05;
    const z=sill?-4.91+r()*.123:-4.76+r()*.81;
    const mat=leaves[Math.floor(r()*4)]!;
    const clump=mesh(moss,mat,x,y,z);
    clump.scale.set(.066+r()*.19,.015+r()*.076,.04+r()*.138);
    clump.rotation.set(0,r()*2,.13*r());
  }
  const fernSites:Point[]=[];
  for(const a of [-1,1]){
    for(let j=0;j<9;j++){
      const x=a*(1.53+.405*j);
      if(j%2===0)fernSites.push([x,.03,-4.76+r()*.47]);
      if(j%3===2)fernSites.push([x,.03,-5.26-r()*.38]);
      if(j===3)fernSites.push([x,2.871,-4.92]);
      if(j%3===1)fernSites.push([x,3.462,-5.08]);
      contact(x,.035,-4.49,1.5);
    }
    fernSites.push([a*5.09,3.354,-4.06]);
    const x=a*1.55;
    disc(verdigris,x,.31,-4.06,.26,.58,.187);
    ring(gold,x,.589,-4.06,.26,.014);
    disc(dark,x,.601,-4.06,.255,.02);
    fernSites.push([x,.59,-4.06]);
    contact(x,.035,-4.06,1.16);
  }
  for(const z of [-2.12,.25,2.24])fernSites.push([-4.08,.547,z]);
  fernSites.push([2.37,1.104,-3.47],[4.9,2.69,-1.52],[4.8,2.69,.59]);
  // The garden path looks directly at the service elevation. Carry the
  // counter's oxidised cladding around the sides and up to the roof plant.
  for(let i=-5;i<=5;i++){
    box(i%4===1?verdigris:concrete,i,1.81,3.146,.978,3.16,.046);
    box(ink,i,.47,3.18,.987,.89,.055);
    if(i%2)box(copper,i-.49,1.79,3.21,.05,3.36,.072);
    fernSites.push([i,.06,3.32+r()*.47]);
  }
  box(ink,0,3.45,3.16,11.28,.27,.56);
  box(copper,0,3.34,3.445,11.23,.035,.024);
  box(ink,-.44,2.71,3.24,3.93,1.12,.28);
  poster(sign,-.44,2.71,3.385,3.82,1.07,0,.82);
  for(const a of [-1,1]){
    for(let j=0;j<8;j++){
      const z=j-4.5;
      box(j%3?verdigris:concrete,5.54*a,1.66,z,.048,3.18,.982);
      box(ink,5.62*a,1.58,z-.48,.16,3.24,.071);
      for(let k=0;k<4;k++)box(ink,5.585*a,2.4+.108*k,z,.075,.061,.81);
      if(j%2)fernSites.push([5.76*a,.028,z]);
    }
    box(ink,5.55*a,3.44,-1,.5,.29,8.42);
    box(copper,5.8*a,3.46,-1,.05,.071,8.43);
    for(let k=0;k<2;k++){
      const x=a*(3.21+1.02*k);
      box(ink,x,1.96,3.26,.98,1.2,.21);
      for(let j=0;j<12;j++)box(steel,x,1.47+j*.089,3.39,.89,.044,.06).rotation.x=.32;
      box(copper,x,1.31,3.34,.91,.061,.14);
      box(ink,x,3.97,1.96,.98,1.02,1.46);
      for(let j=0;j<6;j++)box(steel,x,3.68+.103*j,2.69,.79,.054,.035);
      pipe(k?copper:steel,[[x,3.87,2.29],[x,3.82,3.33],[x+.17,3.4,3.48],[x+.17,2.64,3.46]],.065);
    }
    for(let j=0;j<3;j++)pipe(j===1?copper:steel,[[4.95*a,.05,3.34],[4.95*a,1.21,3.4+j*.08],[4.96*a,2.86,3.42+j*.08],[4.23*a,3.02+j*.11,3.42],[2.62*a,3.02+j*.11,3.42]],.042);
    box(amber,2.66*a,2.94,3.415,.76,.04,.08);
  }
  for(const [asset,x,y,z,w,h,angle] of [
    ['paint',-.53,1.19,3.293,3.64,1.65,0],
    ['tags',5.738,1.43,-.27,3.86,2.29,pi/2],
    ['scribbles',-5.738,1.52,-1.82,3.15,2.24,-pi/2],
  ] as const){
    const tex=new T.TextureLoader().load('/assets/aftergrowth/'+asset+'.webp');
    tex.colorSpace=T.SRGBColorSpace;
    const inkLayer=poster(tex,x,y,z,w,h,angle);
    inkLayer.material.alphaTest=.27;
  }
  const garden=new T.Group();
  batch(shop);
  scene.add(shop);
  shop.add(closeDetail(garden,42));
  new T.TextureLoader().load('/assets/aftergrowth/city-ivy.webp',map=>{
    map.colorSpace=T.SRGBColorSpace;
    const ivy=solid(0x91ae8d,.82,0,map);
    ivy.side=T.DoubleSide;
    ivy.alphaTest=.53;
    const clusters=new T.Group();
    for(const [x,y,z,w,h,yaw] of [
      [-3.35,2.61,-4.69,3.01,1.73,0],
      [-4.99,2.24,-3.96,1.24,2.51,1.14],
      [3.85,2.83,-4.61,2.9,1.26,-.25],
      [1.55,2.91,-4.91,.939,1.21,0],
      [4.65,2.23,.84,2.73,.86,-pi/2],
      [-2.7,3.02,-5.18,3.42,.84,0],
      [4.66,2.44,-5.18,1.45,2,0],
      [-4.2,2.9,3.61,2.87,1.77,0],[3.21,2.5,3.65,3.97,2.41,0],
      [-5.79,2.59,.81,3.94,2.03,-pi/2],[5.79,2.67,-2.21,4.52,2.16,pi/2]
    ] as const) mesh(new T.PlaneGeometry(w,h),ivy,x,y,z,clusters).rotation.y=yaw;
    batch(clusters);
    garden.add(clusters);
  });
  new GLTFLoader().load('/assets/aftergrowth/cafe-fern.glb',({scene:plant})=>{
    plant.traverse(source=>{
      if(!(source instanceof T.Mesh))return;
      const mat=source.material as T.MeshStandardMaterial;
      mat.vertexColors=false;
      mat.color.setHex(0xa7c6ae);
      mat.transparent=false; mat.alphaTest=.45; mat.depthWrite=true;
      const ferns=new T.InstancedMesh(source.geometry,mat,fernSites.length);
      const tmp=new T.Object3D();
      fernSites.forEach(([x,y,z],i)=>{
        tmp.position.set(x,y,z);
        tmp.rotation.y=r()*pi*2;
        tmp.scale.setScalar((.88+r()*.69)*(y>.99?.69:1));
        tmp.updateMatrix();
        ferns.setMatrixAt(i,tmp.matrix);
      });
      ferns.receiveShadow=ferns.castShadow=true;
      garden.add(ferns);
    });
  });

  function pose(seconds:number) {
    // Keep the cup grounded during asset streaming, including a failed load.
    const t=seconds;
    const drinkTime=mixer?t:8;
    const lift=ease(.67,2.44,drinkTime)-ease(2.91,4.49,drinkTime);
    const tilt=ease(1.99,2.81,drinkTime)-ease(2.92,3.70,drinkTime);
    const lower=ease(3.76,5.32,drinkTime);
    const release=ease(5.60,6.32,t);
    const stand=ease(6.36,7.96,t);
    const breathe=.004*Math.sin(t*2.84)*(1-lower);
    cup.position.set(
      -.032+.034*lift+.36*lower-.009*Math.sin(pi*lower)+.006*Math.sin(pi*lift),
      .961+.101*lift+.035*tilt-.195*lower+breathe+.019*Math.sin(pi*lower),
      -.245+.144*lift-.287*lower
    );
    cup.rotation.x=.364*tilt;
    cup.rotation.y=-.24+.14*lift+.078*Math.sin(t*1.9)*(1-lower)*(1-lift);
    pour(tilt,t);
    grip.position.copy(cup.position);
    grip.rotation.copy(cup.rotation);
    const relax=ease(5.27,5.63,t);
    grip.position.x+=.147*ease(5.38,5.94,t);
    grip.position.y+=.024*ease(5.48,5.85,t)-.27*ease(5.92,6.34,t);
    grip.position.z+=.65*release;
    grip.visible=drinkTime<6.25;
    if(grip.visible&&sleeve&&mixer){
      mixer.setTime(Math.min(.999,relax));
      if(secondHand)secondHand.rotation.y=-t*pi/30;
      // Wrist and cup travel together. The elbow stays lower during the sip,
      // then rises to clear the edge of the table when the hand sets it down.
      forearm.set(.41+.09*lift-.48*lower,-.46-.21*lift+.6*lower,.78+.21*lower);
      inverseWrist.copy(grip.quaternion).invert();
      forearm.applyQuaternion(inverseWrist).normalize();
      sleeve.quaternion.setFromUnitVectors(forward,forearm);
      // Bend the upper arm back toward the shoulder as the wrist reaches
      // the tabletop. Its own skin weights preserve the folds at the elbow.
      elbow?.quaternion.setFromEuler(elbowAngles.set(-.19*lower,-.45*lower,.08*lower));
    }
    steam.forEach((s,j)=>{
      const u=(t*.53+j/steam.length)%1;
      s.position.set(Math.sin(u*7+j)*.019+.012*u,.085+u*.134,Math.cos(j)*.017);
      s.material.rotation=Math.sin(t*1.8+j)*.26;
      s.scale.set(.068+u*.045,.093+u*.081,1);
      s.material.opacity=.096*Math.sin(u*pi)*(1-tilt)*(1-ease(6.14,7.98,t));
      s.visible=s.material.opacity>.005;
    });
    return {
      // Follow the cup to the table so the release stays visible on narrow displays.
      yaw:-.48*(ease(3.78,5.28,t)-ease(5.66,7.58,t)),
      height:1.22+.46*stand-.039*ease(6,6.43,t)*(1-stand),
      pitch:-.904+.516*lift+.644*ease(4.31,5.98,t)+.26*ease(5.37,7.26,t)-.042*Math.sin(stand*pi)
    };
  }

  pose(0);
  return { pose };
}
