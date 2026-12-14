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
    const o=mesh(new T.TorusGeometry(a,t,8,54),m,x,y,z,p); o.rotation.x=pi/2; return o;
  }
  function pipe(m:Material,pts:Point[],rad:number,p:T.Object3D=shop){
    const curve=new T.CatmullRomCurve3(pts.map(q=>new T.Vector3(...q)));
    return mesh(new T.TubeGeometry(curve,pts.length*4,rad,8,false),m,0,0,0,p);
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
  function table(x:number,z:number){
    contact(x,.035,z,1.48,1.27);
    disc(ink,x,.068,z,.213,.056,.29);
    disc(copper,x,.389,z,.045,.688,.069);
    disc(ink,x,.695,z,.197,.054,.108);
    disc(gold,x,.729,z,.443,.039,.428);
    disc(verdigris,x,.752,z,.437,.025);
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
  const slip=poster(ticket,.537,.766,-.444,.091,.139);
  slip.rotation.set(-pi/2,0,-.35);
  contact(.54,.765,-.444,.15,.21);
  const spoon=mesh(new T.SphereGeometry(1,16,12),steel,.217,.774,-.587);
  spoon.scale.set(.018,.006,.03); spoon.rotation.y=.28;
  box(steel,.24,.771,-.51,.01,.003,.129).rotation.y=.28;
  contact(.23,.765,-.52,.07,.214);
  disc(ink,.58,.837,-.83,.043,.145,.047);
  ring(copper,.58,.91,-.83,.043,.004);
  for(let i=0;i<9;i++) {
    const s=box(enamel,.58+r()*.03-.015,.925,-.83+r()*.03,.014,.09,.003);
    s.rotation.z=r()-.5; s.rotation.y=r()*pi;
  }
  for(let i=0;i<38;i++){
    const q=r()*pi*2,a=.075+r()*.045;
    box(dark,.34+Math.cos(q)*a,.765,-.53+Math.sin(q)*a,.002,.0016,r()*.004).rotation.y=q;
  }
  contact(.328,.766,-.532,.187);
  const cup=new T.Group();
  const ceramic=solid(0xf8ddb1,.19,.05), glaze=solid(0x13403f,.24,.18);
  const form=new T.LatheGeometry([[0,0],[.031,0],[.033,.004],[.033,.008],[.043,.021],[.051,.044],
    [.054,.073],[.053,.078],[.051,.079],[.05,.078],[.049,.067],[.048,.05],[.039,.023],[.025,.012],[0,.012]]
    .map(([u,v])=>new T.Vector2(u,v)),64);
  mesh(form,ceramic,0,0,0,cup);
  ring(gold,0,.078,0,.0519,.0009,cup);
  disc(glaze,0,.031,0,.049,.011,.046,cup,64);
  ring(gold,0,.037,0,.0491,.0007,cup);
  ring(ceramic,0,.005,0,.033,.002,cup);
  pipe(ceramic,[[.05,.067,0],[.074,.066,0],[.078,.05,0],[.064,.027,0],[.041,.024,0]],.006,cup);
  const coffee=solid(0xc5b7a3,.37,0,latte(r)); coffee.emissiveMap=coffee.map; coffee.emissive.set(0x1d0b05);
  const drink=disc(coffee,0,.069,0,.0502,.002,.049,cup,72);
  const meniscus=ring(solid(0xbc7438,.4),0,.07,0,.0491,.001,cup);
  const grip=new T.Group();
  const leather=worn(0x423a2d,.53), jacket=worn(0x556059,.85), seam=worn(0x1f2322);
  function pad(m:Material,x:number,y:number,z:number,w:number,h:number,d:number,parent:T.Group=grip){
    const o=mesh(new T.SphereGeometry(1,16,10),m,x,y,z,parent);
    o.scale.set(w,h,d); return o;
  }
  pad(leather,.102,.038,.026,.036,.049,.055).rotation.y=.42;
  pad(seam,.13,.024,.057,.037,.042,.043);
  // Separate the knuckles and thumb so they open around the porcelain handle.
  const fingers=new T.Group(),thumb=new T.Group();
  for(let j=0;j<4;j++){
    const y=.057-j*.019;
    const tip=.057+j*.006;
    pipe(leather,[[.103,y,.015],[.093,y,-.021],[tip+.008,y,-.028],[tip,y,.003]],.0092,fingers);
    pad(seam,tip,y,.002,.009,.009,.012,fingers);
    pad(seam,.096,y,-.015,.011,.0098,.011,fingers);
    pad(leather,.087,y,-.024,.014,.009,.012,fingers);
  }
  pipe(leather,[[.108,.046,.053],[.085,.067,.05],[.068,.078,.032],[.063,.078,.006]],.0135,thumb);
  pad(seam,.064,.078,.006,.0138,.013,.018,thumb);
  pad(leather,.067,.087,.021,.012,.006,.016,thumb);
  const sleeve=new T.Group(); grip.add(sleeve);
  sleeve.position.set(.134,.019,.073);
  sleeve.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),new T.Vector3(.65,-.42,.72).normalize());
  disc(jacket,0,.29,0,.098,.5,.057,sleeve);
  disc(seam,0,.031,0,.059,.073,.046,sleeve);
  disc(leather,0,.029,0,.057,.048,.051,sleeve);
  for(let i=0;i<3;i++) ring(seam,0,.074+i*.013,0,.057+.001*i,.003,sleeve);
  ring(copper,0,.099,0,.061,.001,sleeve);
  ring(leather,0,.172,0,.069,.004,sleeve);
  box(ink,-.034,.03,-.035,.058,.047,.014,sleeve).rotation.y=.72;
  box(mint,-.04,.03,-.042,.037,.003,.001,sleeve).rotation.y=.72;
  for(let i=0;i<7;i++){
    const d=(i-3)*.005;
    box(i>4?dark:amber,-.041+d*.75,.019,-.043-d*.66,.002,.012,.001,sleeve).rotation.y=.72;
  }
  for(let i=0;i<6;i++) {
    pad(gold,.071+i*.0035,.092-i*.001,.026+i*.003,.0014,.00068,.001,thumb);
  }
  pipe(seam,[[.106,.053,.068],[.099,.068,.061],[.079,.079,.049],[.066,.087,.036]],.0019,thumb);
  const steam=Array.from({length:9},()=>{
    const s=new T.Sprite(new T.SpriteMaterial({map:fade,transparent:true,opacity:.15,depthWrite:false}));
    cup.add(s); return s;
  });

  batch(grip);
  batch(fingers);
  batch(thumb);
  grip.add(fingers,thumb);
  function closeDetail(object:T.Object3D,distance:number){
    const detail=new T.LOD();
    detail.addLevel(object,0);
    detail.addLevel(new T.Group(),distance,.12);
    return detail;
  }
  scene.add(closeDetail(cup,16),grip);

  const tileMaps=[0x938468,0x7c7664,0x6d705f,0x877c68,0x355453].map(col=>worn(col,.39));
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
  box(concrete,2.8,1.047,-.75,1.438,.12,6.11);
  box(amber,2.135,.937,-.75,.05,.019,5.958);
  for(let i=0;i<56;i++)box(ink,2.154,.591,-3.636+i*.105,.052,.705,.042);
  for(let i=0;i<4;i++){
    const z=-2.9+i*1.29;
    contact(1.66,.035,z,.77);
    disc(ink,1.66,.063,z,.166,.049,.202);
    disc(steel,1.66,.387,z,.039,.651);
    ring(copper,1.66,.221,z,.139,.014);
    disc(ink,1.66,.681,z,.19,.042,.125);
    disc(vinyl,1.66,.746,z,.2,.107,.2);
  }
  box(ink,2.85,1.356,-2.58,.61,.497,1.05);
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
    box(ink,2.334,1.332,z,.008,.106,.007).rotation.x=-a*.63;
  }
  for(let j=0;j<9;j++){
    disc(enamel,2.73+(j%2)*.169,1.663,-3.01+j*.1,.044,.112,.056);
    ring(ink,2.73+(j%2)*.169,1.72,-3.01+j*.1,.043,.004);
  }
  box(ink,4.88,.53,-.71,.76,1,6.65);
  box(concrete,4.87,1.058,-.71,.8,.083,6.74);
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
  const leaflet=new T.OctahedronGeometry(1);
  // OctahedronGeometry has flat faces, retained after scaling to a folded leaf.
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
      const leaf=mesh(leaflet,leaves[i%4]!,x,.049,z);
      leaf.scale.set(.024+r()*.02,.04+r()*.048,.009);
      leaf.rotation.set(pi/2,0,r()*pi);
    }else{
      const d=box(i%2?concrete:ink,x,.048,z,.03+r()*.13,.023,.031+r()*.066); d.rotation.y=pi*r();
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
      [4.66,2.44,-5.18,1.45,2,0]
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
    const t=seconds;
    const lift=ease(.67,2.44,t)-ease(2.91,4.49,t);
    const tilt=ease(1.82,2.81,t)-ease(2.92,3.75,t);
    const lower=ease(3.76,5.32,t);
    const release=ease(5.32,6.19,t);
    const stand=ease(6.36,7.96,t);
    const breathe=.004*Math.sin(t*2.84)*(1-lower);
    cup.position.set(
      .022-.02*lift+.306*lower,
      .961+.101*lift+.035*tilt-.195*lower+breathe,
      -.222+.125*lift-.31*lower
    );
    cup.rotation.x=.48*tilt;
    cup.rotation.y=-.13-.11*lower;
    drink.position.y=.069-.005*ease(2.48,3.67,t);
    drink.rotation.x=-.14*tilt;
    meniscus.position.y=drink.position.y+.001;
    meniscus.rotation.x=drink.rotation.x+pi/2;
    grip.position.copy(cup.position);
    grip.rotation.copy(cup.rotation);
    const relax=ease(5.27,5.55,t);
    fingers.rotation.y=-.65*relax;
    fingers.position.set(.028*relax,0,-.081*relax);
    thumb.rotation.x=.26*relax;
    thumb.position.y=.014*relax;
    grip.position.x+=.14*ease(5.36,5.75,t);
    grip.position.y-=.27*ease(5.79,6.23,t);
    grip.position.z+=.72*release;
    grip.visible=release<.98;
    steam.forEach((s,j)=>{
      const u=(t*.53+j/steam.length)%1;
      s.position.set(Math.sin(u*7+j)*.011,.071+u*.144,Math.cos(j)*.017);
      s.scale.set(.037+u*.042,.067+u*.062,1);
      s.material.opacity=.125*Math.sin(u*pi)*(1-tilt)*(1-ease(6.14,7.98,t));
      s.visible=s.material.opacity>.005;
    });
    return {
      height:1.22+.46*stand-.039*ease(6,6.43,t)*(1-stand),
      pitch:-.8+.412*lift+.54*ease(4.31,5.98,t)+.26*ease(5.37,7.26,t)-.042*Math.sin(stand*pi)
    };
  }

  pose(0);
  return { pose };
}
