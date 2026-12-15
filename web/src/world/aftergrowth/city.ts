import * as THREE from 'three';
import { FLOOR_PLANS } from './buildings.js';
import { createInteriors } from './city-interiors.js';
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

  get metres(){ return this.repeat; }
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

// A low-cost reflection probe for the curtain wall. Project the view ray
// onto a distant cylindrical skyline. Individual surviving panes have a
// slight cant, salt streaks and a much sharper finish than the broken bays.
function curtainWall(scene:THREE.Scene,glazed:THREE.Texture,weathering:THREE.Texture) {
  const reflection=cityTexture(scene,'reflection');
  reflection.wrapT=THREE.ClampToEdgeWrapping;
  const material=new THREE.MeshStandardMaterial({
    map:glazed,vertexColors:true,roughness:.37,metalness:.28,
  });
  material.onBeforeCompile=shader=>{
    shader.uniforms.cityProbe={value:reflection};
    shader.uniforms.runoff={value:weathering};
    shader.fragmentShader='uniform sampler2D cityProbe, runoff;\n'+shader.fragmentShader
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec2 bay=vMapUv*vec2(8.,4.);
        float shift=fract(dot(floor(bay),vec2(.749,.417)))-.5;
        float score=sampledDiffuseColor.g;
        float surviving=smoothstep(.021,.102,score);
        float etch=texture2D(runoff,vMapUv*vec2(3.2,.86)).g;
        float clean=smoothstep(.055,.45,etch);
        float rim=1.-max(dot(normal,normalize(vViewPosition)),0.);
        vec3 direction=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        vec3 surface=cameraPosition-inverseTransformDirection(normalize(vViewPosition),viewMatrix)*length(vViewPosition);
        vec2 probe=vec2(atan(direction.x,direction.z)*.15915494+.5,.188+direction.y*1.08);
        probe+=vec2(dot(surface.xz,vec2(.0037,.0028)),surface.y*.0044);
        probe+=vec2(shift*.004,shift*.032)+(etch-.3)*.006;
        vec3 city=texture2D(cityProbe,probe).rgb;
        float shine=surviving*(.22+.78*clean);
        diffuseColor.rgb*=.66+shift*.31;
        totalEmissiveRadiance+=city*vec3(.46,.69,.77)*shine*(.56+.83*rim*rim);
        // A few surviving office lights are visible under the reflections.
        vec2 pane=fract(bay);
        float powered=step(.424,shift)*smoothstep(.052,.16,score);
        float strip=1.-smoothstep(.01,.033,abs(pane.y-.812));
        totalEmissiveRadiance+=powered*vec3(.77,.36,.125)*(.29+strip*.74);
        #ifdef STANDARD
        roughnessFactor=mix(.73,.19,shine);
        metalnessFactor=.16+.29*shine;
        #endif
      `);
  };
  return material;
}

// Tint the lower edge of concrete with damp and lichen. Offset the second
// grain layer to break up repeats without adding another texture to load.
function weatheredConcrete(map:THREE.Texture) {
  const material=new THREE.MeshStandardMaterial({
    map,bumpMap:map,bumpScale:.036,vertexColors:true,roughness:.79,
  });
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 castPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      castPosition=position;
    `);
    shader.fragmentShader='varying vec3 castPosition;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      vec2 lane=vec2(dot(castPosition.xz,vec2(.283,.313)),castPosition.y*.104);
      float grain=texture2D(map,lane+.31).g;
      float seepage=texture2D(map,lane*vec2(.31,1.8)).r;
      float wet=1.-smoothstep(.08,1.58,castPosition.y+grain*.83-.36);
      float moss=smoothstep(.42,.79,wet*.64+seepage*.56-grain*.31);
      float rust=smoothstep(.62,.84,1.-grain*.83-seepage*.53);
      vec3 surface=diffuseColor.rgb*(.79+grain*.36);
      surface=mix(surface,surface*vec3(.75,.41,.22),rust*.64);
      diffuseColor.rgb=mix(surface,vec3(.052,.076,.021)*(.61+grain),moss*.91)*(1.-wet*.44);
      #ifdef STANDARD
      roughnessFactor=clamp(.62+.48*grain-.38*wet,.28,.97);
      #endif
    `);
  };
  return material;
}

export function createCity(scene: THREE.Scene): void {
  let state = 7028;
  const random = () => (state = (Math.imul(state,1664525) + 1013904223) >>> 0) / 4294967296;
  const map = (name:string) => cityTexture(scene,name);
  const wall = map('wall');
  const labels = lettering([...BUILDINGS.map(b => b.name), 'COLOSSEUM', 'NORTH LINE'], random);
  const solid = new Surfaces(weatheredConcrete(wall),6);
  const glazed = map('glass');
  const panes = new Surfaces(curtainWall(scene,glazed,wall),12);
  const steel = new Surfaces(new THREE.MeshStandardMaterial({
    map:wall, vertexColors:true, metalness:.46, roughness:.57,
  }));
  const neon = new Surfaces(new THREE.MeshBasicMaterial({vertexColors:true}), 4, false);
  const displays = new Surfaces(new THREE.MeshBasicMaterial({map:labels, vertexColors:true}), 4, false);
  const paint = new Surfaces(new THREE.MeshLambertMaterial({
    map:labels,alphaTest:.4,vertexColors:true,side:THREE.DoubleSide,
  }),4,false);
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

  // Secondary structure around prominent station entrances. Kept within
  // the width of the piers so the walkable aperture is always full height.
  function portico(x:number,z:number,y:number,w:number,door:number,finish:number,
                   trim:number,accent:number,facing:number,research:boolean) {
    const canopy=y+.12;
    const front=z+facing*.87;
    // A stepped canopy, dark soffit and luminous reveal.
    steel.box(x,canopy,z+facing*.49,door+1.82,.27,1.61,dark);
    steel.box(x,canopy+.106,z+facing*.62,door+2.19,.089,1.48,finish);
    steel.box(x,canopy-.032,z+facing*1.32,door+1.73,.124,.13,trim);
    neon.box(x,canopy-.061,z+facing*1.395,door+1.44,.029,.034,accent);
    for(let j=0;j<8;j++){
      const dx=x+(j-3.5)*(door+1.47)/8;
      steel.box(dx,canopy-.15,z+facing*.67,.037,.059,1.04,rail);
    }
    // The Research station retains its blue enamel and the eastern lobby
    // uses copper. Glazed wayfinding bands sit between the entrance fins.
    for(const side of [-1,1]) {
      const column=x+side*(door/2+.35);
      steel.box(column,y*.49,z+facing*.052,.39,y*.98,.19,trim);
      steel.box(column+side*.18,y*.48,z+facing*.166,.039,y*.96,.093,rail);
      for(const k of [.18,.76,2.39]) {
        steel.box(column,k,z+facing*.153,.37,.038,.021,dark);
      }
      steel.box(column,1.43,z+facing*.164,.24,.43,.038,dark);
      neon.box(column,1.56,z+facing*.188,.13,.044,.016,accent);
      for(let k=0;k<3;k++)steel.box(column,1.36+.046*k,z+facing*.195,.138,.016,.021,rail);
      // Broad concrete fins hold the canopy above each sprayed wall.
      steel.box(column+side*.52,canopy+.058,front,.113,.18,1.2,trim);
      steel.box(column+side*.52,canopy+.27,z+facing*.68,1.28,.052,.061,
        rail,-facing*Math.PI/2,-.23);
      const u=x+side*(w*.5-.73);
      steel.box(u,1.63,z+facing*.116,.11,3.26,.16,rail);
      for(let i=0;i<4;i++)steel.box(u,.33+.86*i,z+facing*.131,.168,.07,.207,trim);
      // Recessed intake louvers beside the lightbox.
      const louver=x+side*(w*.25+2.23);
      const length=w*.5-5.84;
      if(length>.42){
        steel.box(louver,y+.86,z+facing*.065,length,.84,.11,dark);
        for(let j=0;j<8;j++)steel.box(louver,y+.514+j*.098,z+facing*.16,length-.071,.03,.14,rail);
      }
      const span=(w-door)/2;
      const wing=x+side*(door/2+span/2);
      // Flashing, a mineral drip edge, and cracked skirt at the pavement.
      steel.box(wing,.39,z+facing*.074,span,.084,.12,trim);
      steel.box(wing,y-.07,z+facing*.119,span,.11,.28,rail);
      for(let k=0;k<3;k++){
        steel.box(wing+side*span*(k-1)*.264,.244,z+facing*.074,.037,.284,.062,dark);
      }
      if(research||side>0) {
        const zone=wing+side*(research ? .94 : 1.18);
        garden(zone,y+.211,z+facing*.51,1.48,facing===1?0:Math.PI,side===1?1.25:2.25);
        if(side<0)garden(zone,5.63,z+facing*1.27,2.16,facing===1?0:Math.PI,1.17);
      }
    }
    steel.box(x,4.74,z+facing*.25,10.6,.15,.61,rail);
    for(const n of [-1,1])neon.box(x+n*3.39,4.649,z+facing*.412,2.19,.043,.12,amber);
  }

  // Loose cloth folds over the upper rail. Uneven strips at the foot expose
  // the glass through tears. This is part of the existing printed batch.
  function pennant(cx:number,top:number,cz:number,facing:number,column:number) {
    const count=24,rows=7;
    const offset=column*.25;
    function edge(i:number,j:number):Point {
      const u=i/count,v=j/rows;
      const torn=(j===0 ? .08+.44*Math.pow(Math.sin(i*2.62),8)+(i===6||i===20 ? .64 : 0) : 0);
      const draft=(1-v)*(.31*Math.cos(u*11+v*3.3)+.094*Math.sin(u*29+v*5.6));
      const lift=(1-v)*.31*Math.sin(u*3+v*3.61);
      return [cx+facing*((u-.5)*3.82+.28*(1-v)),top-9+9*v+torn+lift,
        cz+facing*(.08+.36*(1-v)+draft)];
    }
    for(let i=0;i<count;i++) {
      for(let j=0;j<rows;j++){
        if(j===0&&(i===6||i===20||i===21))continue;
        const tint=.86+.11*Math.sin(i*1.36)+.027*Math.cos(i+j*6.18);
        paint.quad([edge(i,j),edge(i+1,j),edge(i+1,j+1),edge(i,j+1)],
          new THREE.Color(tint,tint,tint*.92).getHex(),[offset+i*.249/count,j*.248/rows,.249/count,.248/rows]);
      }
      if(i%4===0)steel.box(cx+facing*(i/count-.5)*3.73,top,cz+facing*.055,.08,.38,.11,rail);
      if(i%5===0||i===7||i===22){
        const [x,y,z]=edge(i,0);
        const len=.21+.29*Math.sin(i*10)**2;
        paint.quad([[x+.08,y-len,z+.11*facing],[x+.086,y-len,z+.11*facing],
          [x+.05,y+.09,z],[x,y+.09,z]],0x917453,[offset,.02,.004,.034]);
      }
    }
    for(const s of [-1,1])steel.box(cx+s*2.03,top+.168,cz,.146,.36,.18,rust);
  }

  const graffiti = ['tags','scribbles','paint','mural'].map(name=>{
    const image = new THREE.TextureLoader().load('/assets/aftergrowth/'+name+'.webp');
    image.colorSpace=THREE.SRGBColorSpace;
    image.anisotropy=4;
    return new Surfaces(new THREE.MeshLambertMaterial({
      map:image,alphaTest:.28,vertexColors:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    }),4,false);
  });
  const windows = new Surfaces(new THREE.MeshStandardMaterial({
    color:0x86b9bb,transparent:true,opacity:.29,depthWrite:false,
    roughness:.11,metalness:.53,side:THREE.DoubleSide,
  }),4,false);
  const paving = new Surfaces(new THREE.MeshStandardMaterial({
    map:wall,bumpMap:wall,bumpScale:.013,roughness:.57,vertexColors:true,
  }),4.1);
  const designs = [
    // Finish, glass, structural rail and wayfinding light.
    [0xc3966a,0xf7cb92,0x704332,0xffbf83],
    [0xedebda,0x8becef,0x36717d,0x8affeb],
    [0x933d29,0xf79768,0xe68e47,0xff9345],
    [0x988fa4,0xbbc9ff,0x52496c,0xbcbbff],
    [0x99a49b,0x9eb0ad,0xc8994a,0xffba66],
    [0x597e70,0xc4eb93,0xb9ba89,0xc8ffac],
    [0x8f6438,0xf5bc8f,0xa97544,0xffcc87],
    [0xaaa99b,0xb7d9f3,0x576374,0x91ccff],
    [0x47616c,0xffd8b8,0xd67238,0xeec29a],
    [0x87a78b,0xa6cac2,0x556961,0xa5ffdf],
    [0xb68d5c,0xefeba2,0x68473c,0xffcd78],
    [0xbe765a,0xebccb4,0x855345,0xff9476],
    [0xa68865,0x9a8980,0x40696c,0xc1e5cf],
    [0xaeae99,0xd4a1c7,0x73607f,0xf9beff],
    [0x507064,0x8da689,0x877d5e,0xcadbad],
    [0xc9a87c,0xc68c7c,0x885142,0xffb998],
    [0xde984b,0xdb9176,0xa44329,0xffb76b],
    [0x678e79,0x9ebfae,0x496157,0xb8ffc9],
    [0x51636b,0xcfc9a2,0xc2974f,0xffde9a],
    [0x81898a,0xbda387,0xbf6130,0xffad67],
    [0x9b7368,0xfcdbcb,0x634039,0xffcf84],
    [0x608597,0x9eb6fc,0xc18b54,0x94f6ff],
  ] as const;
  const heights=[19,24,11,19,8,4,8,9,21,7,10,13,9,8,4,7,0,0,0,0,0,17];
  const rooms=createInteriors(scene,Surfaces,wall,ivy);
  FLOOR_PLANS.forEach((room,index) => {
    const {building,entry,door:doorUnits,facing,shell}=room;
    const w=building.width/M, d=building.height/M;
    const x=entry.x/M, front=entry.y/M, z=front-facing*d/2, back=front-facing*d;
    const stall=building.kind==='stall', major=building.kind==='major';
    const arena=building.name==='ARENA', yaw=facing===1?0:Math.PI;
    const base=stall?4.2:major?5.6:4.62, door=doorUnits/M;
    const [finish,tint,trim,accent]=designs[index]??designs[0];
    const opening=stall?2.8:3.21;
    const thickness=shell[0]!.height/M;

    // Every solid side is cut from the same floor plan as player collision.
    // A waist-high sill and a clerestory keep sightlines into the abandoned rooms.
    for(const [i,segment] of shell.entries()){
      const cx=(segment.x+segment.width/2)/M,cz=(segment.y+segment.height/2)/M;
      const sw=segment.width/M,sd=segment.height/M;
      if(i===1||i===2){
        const sill=.89, head=base-1.18;
        const windowLength=sd*.61;
        solid.box(cx,sill/2,cz,sw,sill,sd,finish);
        solid.box(cx,(head+base)/2,cz,sw,base-head,sd,finish);
        const columns=major?6:4;
        for(const s of [-1,1]){
          const post=(sd-windowLength)/2;
          solid.box(cx,(head+sill)/2,cz+s*(sd-post)/2,sw,head-sill,post,finish);
          const graphic=(index+i+(s===1?1:0))%2;
          const h=Math.min(2.47,post*.92);
          panel(graffiti[graphic]!,cx+(i===1?-1:1)*(sw/2+.017),h/2+.33,cz+s*(sd-post)/2,
            h,h,[0,0,1,1],i===1?-Math.PI/2:Math.PI/2);
        }
        for(const y of [sill,head]) steel.box(cx,y,cz,sw+.12,.13,windowLength,trim);
        for(let k=0;k<=columns;k++){
          const step=windowLength/columns, start=cz-windowLength/2+k*step;
          steel.box(cx,(sill+head)/2,start,.18,head-sill,.078,dark);
          if(k===columns || (index+i+k)%4===0)continue;
          const top=head-.03,bottom=sill+.04;
          // A few missing panes and a jagged edge left on the broken ones.
          const cut=(index+k)%3===0?1:0;
          for(let j=0;j<5;j++){
            const lower=(n:number)=>bottom+cut*(.46+.37*Math.sin(35.7*n))*(head-sill)*.69;
            const a=start+step*j/5,b=a+step/5;
            windows.quad([[cx,lower(j),a],[cx,lower(j+1),b],[cx,top,b],[cx,top,a]],0xffffff,[0,0,1,1]);
          }
        }
      }else{
        solid.box(cx,base/2,cz,sw,base,sd,finish);
        steel.box(cx,.16,cz,sw,.32,sd+.06,trim);
      }
    }
    paving.box(x,.013,z,w,.052,d,0x898e86);
    solid.box(x,base-.18,z,w,.36,d,rail);
    solid.box(x,(base+opening)/2,front-facing*thickness/2,door,base-opening,thickness,finish);
    for(const s of [-1,1]){
      const dx=x+(door/2+.115)*s;
      steel.box(dx,opening*.5,front-facing*.17,.22,opening,.49,dark);
      neon.box(dx,opening*.53,front+facing*.09,.052,opening*.87,.041,accent);
      const col=x+(w/2-.39)*s;
      steel.box(col,base/2,front,.56,base,.24,trim);
      steel.box(col+s*.12,base/2,front+facing*.15,.115,base,.1,rail);
      for(let k=0;k<4;k++) steel.box(col+s*.12,k+.3,front+facing*.15,.17,.09,.13,rust);
      if(stall)continue;
      const wing=(w-door)/2, px=x+s*(door+wing)/2;
      const art=s===-1?2+(building.custom?0:index%2):(building.custom?1:(index+1)%2);
      const width=Math.min(wing-(major?1.67:.87),s===1?2.37:4.18);
      const height=Math.min(2.72,width/[1,1,1.48,1.32][art]!);
      const sheet=graffiti[art]!;
      const angle=.106*Math.sin(index*13.57+s);
      const decal=(u:number,v:number):Point=>[px+facing*(u*Math.cos(angle)-v*Math.sin(angle)),1.57+u*Math.sin(angle)+v*Math.cos(angle),front+facing*.018];
      sheet.quad([decal(-width/2,-height/2),decal(width/2,-height/2),decal(width/2,height/2),decal(-width/2,height/2)],
        0xffffff,[0,0,1,1]);
      if(s===-1&&major)panel(graffiti[index%2]!,px-1.4,1.18,front+facing*.026,1.8,1.8,[0,0,1,1],yaw);
    }
    if(!stall){
      const h=Math.min(4.17,base-.66);
      panel(graffiti[index%2]!,x-w*.26,h*.5+.21,back-facing*.02,h,h,[0,0,1,1],yaw+Math.PI);
      for(let k=0;k<4;k++) steel.box(x+w*.37+k*.16,base/2,back-facing*.09,.12,base,.16,trim);
    }
    steel.box(x,opening+.12,front,w*.98,.23,stall?1.82:1.35,trim);
    neon.box(x,opening-.018,front+facing*.43,door,.044,.14,accent);
    marquee(x,opening+(major ? .84 : .58),front+facing*.19,Math.min(10,w*.78),index,yaw);
    if(major){
      // Isolate these plantings from the skyline's seed sequence.
      const seed=state;
      portico(x,front,opening,w,door,finish,trim,accent,facing,index===1);
      state=seed;
    }
    rooms.furnish(room,index,base,trim,accent);
    if(stall){
      solid.box(x,base,z,w+.3,.36,d+.4,finish);
      for(let i=0;i<14;i++){
        steel.box(x+w*(i/14-.463),base-.21,front+.53,w/14-.016,.27,1.91,i%2===0?bone:trim,0,.025);
      }
      steel.box(x+2,base+.55,z,1.9,.9,1.5,rail);
      steel.box(x-2,base+1.17,z,.07,3.6,.07,rust);
      garden(x-w*.36,base-.16,front+1.19,1.8,0,1.18);
      return;
    }
    const floors=heights[index]??8;
    const top=base+floors*3;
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
    // A curved outer skin. Separate strips allow a cantilevered slab to
    // change radius or lean without stretching the window module.
    function drum(cx:number,cz:number,y:number,h:number,r:number,upper:number,
                  material:Surfaces,color:number,segments=22){
      const arc=tau/segments;
      const point=(a:number,radius:number,level:number):Point=>
        [cx+Math.sin(a)*radius,level,cz+Math.cos(a)*radius];
      for(let k=0;k<segments;k++){
        const a=arc*k,b=arc*(k+1),u=r*arc/material.metres;
        const p=point(a,r,y),q=point(b,r,y),s=point(a,upper,y+h),t=point(b,upper,y+h);
        material.quad([p,q,t,s],color,[k*u,0,u,h/material.metres],.78);
        if(material!==steel&&material!==solid) continue;
        const edge=Math.min(r,upper)*.21;
        material.quad([s,t,point(b,edge,y+h),point(a,edge,y+h)],color,[0,0,u,.25]);
        material.quad([q,p,point(a,edge,y),point(b,edge,y)],dark,[0,0,u,.25]);
      }
    }
    function fin(px:number,pz:number,start:number,h:number,span:number,breadth:number,lean:number,color:number) {
      steel.box(px,start+h/2,pz,breadth,h,span,color,0,lean);
      neon.box(px,start+h/2,pz+span/2+.012,.052,h-.22,.024,accent,0,lean);
    }
    const research=building.name==='RESEARCH HOUSE', ledger=building.custom==='blockchain-house';
    if(research||arena||index===8){
      // Research's round laboratory pods grow out of a white service spine.
      // The stadium uses the same construction around its entire perimeter.
      const cx=arena?x:x-w*.23,cz=arena?z:face-1.68;
      const radius=arena?Math.hypot(w,d)*.49:width*.331;
      const tiers=arena?5:research?7:4;
      const rise=arena?6:9;
      for(let j=0;j<tiers;j++){
        const y=base+.34+j*rise;
        const r=radius+(arena?j*.47:Math.sin(j*1.28)*.91);
        drum(cx,cz,y,rise-.37,r-.36,r,panes,tint);
        drum(cx,cz,y-.55,.64,r-.14,r+.55,solid,finish);
        drum(cx,cz,y+.087,.17,r+.57,r+.49,steel,trim);
        drum(cx,cz,y-.37,.068,r+.12,r+.21,neon,accent);
        const count=arena?24:11;
        for(let i=0;i<count;i++){
          const a=tau*i/count;
          const dx=Math.sin(a),dz=Math.cos(a);
          const bracing=arena?(i%2===0 ? .23 : -.23):.02;
          steel.box(cx+dx*(r-.14),y+rise*.49,cz+dz*(r-.14),.19,rise-.13,.34,arena?trim:bone,a,bracing);
          if(i%3===0 && j%2===1)garden(cx+dx*(r+.47),y+.07,cz+dz*(r+.47),2.45,a,3.8);
          if(j===0&&i%2===0) garden(cx+dx*(r+.45),y+.19,cz+dz*(r+.45),1.42,a,1.18);
        }
      }
      const deck=base+tiers*rise;
      drum(cx,cz,deck-.34,.82,radius+.3,radius+.72,solid,concrete);
      drum(cx,cz,deck+.48,2,radius-.6,radius-.73,steel,rail);
      if(research){
        // A broken observatory crown, visible through the avenue to the west.
        const opticX=x-1.72;
        drum(opticX,z,top+.41,8.7,6.73,3.23,panes,tint);
        drum(opticX,z,top+8.9,1.44,3.39,3.41,steel,trim);
        for(let n=0;n<31;n++){
          const a=n*tau/34;
          const dx=Math.sin(a),dz=Math.cos(a);
          const y=top+11.9+2.5*dx;
          steel.box(opticX+7.5*dx,y,z+7.5*dz,1.45,.61,.86,finish,a,.32*dz);
          neon.box(opticX+7.5*dx,y-.31,z+7.5*dz,1.45,.07,.88,accent,a,.32*dz);
          if(n%5===0){
            const rise=y-(top+9.7);
            steel.box(opticX+4.9*dx,y-rise*.5,z+4.9*dz,Math.hypot(5.4,rise),.42,.55,
              trim,a-Math.PI/2,Math.atan2(rise,5.4));
          }
        }
        for(let i=0;i<4;i++){
          const u=x+w*.21+i*.73,dh=top+8-1.75*i;
          fin(u,face-3,top-1,dh-top+1,5,.44,.04,finish);
        }
      }
    } else if(ledger||index===3||index===13){
      // Diagonal copper buttresses and alternating banks of shaded glass.
      const bays=ledger?4:3;
      const step=(top-base)/bays;
      for(let j=0;j<bays;j++){
        const py=base+j*step,side=j%2===0?1:-1;
        const cx=x+side*w*.19;
        panes.box(cx,py+step/2,z,w*.91,step-.2,depth+1.47,tint);
        steel.box(cx,py+.26,z,w*.93,.43,depth+1.99,trim);
        neon.box(cx,py+.52,face+.99,w*.88,.052,.076,accent);
        const dx=side*(w*.5-1.24);
        fin(x+dx,face+1.21,py+.34,step-.28,1.47,.74,side*.21,trim);
        for(let i=1;i<=4;i++){
          steel.box(cx,py+i*step*.178,face+.95,w*.89,.18,.53,trim);
        }
        const end=cx+side*w*.455;
        for(let k=0;k<6;k++){
          const pz=z+(k-2.5)*d*.177;
          steel.box(end,py+.5*step,pz,.67,step,.21,trim,side*Math.PI/5);
        }
        garden(end+side*.26,py+.53,z,d*.71,side*Math.PI/2,4.8);
      }
      for(let i=0;i<3;i++){
        const h=(3-i)*(ledger?5.84:3.24);
        panes.box(x,top+h/2,z,w*(.44+i*.14),h,d*(.47+i*.16),tint);
        steel.box(x,top+h,z,w*(.46+i*.14),.31,d*(.49+i*.16),trim);
      }
      if(ledger){
        for(const side of [-1,1]){
          const h=side===1?14:21;
          fin(x+side*w*.31,z,top,h,d*.67,1.17,side*.21,trim);
        }
        // Former condenser plant overlooking the east road. The battered
        // outer fins still catch light along the front of the mezzanine.
        const px=x-w*.5-.94, pz=z+d*.28;
        steel.box(px,8.76,pz,1.86,4.71,3.9,rail);
        steel.box(px-.91,8.76,pz,.18,4.46,3.65,dark);
        for(let k=0;k<18;k++){
          steel.box(px-1.12,6.74+k*.234,pz,.39,.071,3.56,k%4===0?trim:concrete);
        }
        for(const side of [-1,1]){
          steel.box(px-1.25,8.76,pz+side*1.23,.16,4.4,.089,trim);
          steel.box(px,8.76,pz+side*1.86,1.91,4.66,.18,trim);
        }
        steel.box(px,6.37,pz,2.51,.22,4.5,trim);
        neon.box(px-.73,6.34,pz+2.27,.74,.086,.083,amber);
        for(let n=0;n<3;n++){
          const end=6.16+n*.13;
          steel.box(px-.44+n*.34,end,pz+1.28,.16,.47,.23,rail);
        }
        const gardenSeed=state;
        garden(px-1.19,6.47,pz,2.63,-Math.PI/2,2.93);
        state=gardenSeed;
        // Three exposed old utility runs terminate at a bank of vents.
        for(let k=0;k<3;k++){
          steel.box(x-width*.5-1.24,base+3.64,z+3.16+k*.38,.32,7.36,.21,trim);
        }
      }
    } else if(index===0||index===4||index===11||index===12){
      // A recessed grating on the prison, twin set-back atria elsewhere.
      const prison=index===4;
      for(const sign of [-1,1]){
        const cx=x+sign*w*.29;
        const h=top-base+(sign<0?1:8);
        panes.box(cx,base+h*.5,z,w*.43,h,depth+2.47,tint);
        for(let k=0;k<(prison?11:4);k++){
          const px=cx+w*.39*(k/(prison?10:3)-.5);
          steel.box(px,base+h*.5,face+facing*1.32,prison ? .093 : .32,h,.37,trim);
        }
        for(let k=0;k<h-1;k+=prison?2:7){
          const y=base+k;
          solid.box(cx,y+.31,z,w*.49,.58,depth+3,finish);
          if(k>0&&k%2===0)garden(cx,y+.59,face+facing*1.5,w*.45,yaw,3.3);
        }
        solid.box(cx,base+h,z,w*.46,1.12,depth+2.79,trim);
      }
    } else {
      // Residential towers retain lower, broken-open balcony ribbons.
      const depthOffset=1.16+random();
      for(let i=0;i<floors;i+=2){
        const y=base+.24+i*3;
        const off=(i%4===0?1:-1)*w*.143;
        solid.box(x+off,y,face+.33,w*.62,.23,depthOffset,finish);
        for(let k=0;k<6;k++){
          const px=x+off+(k-2.5)*w*.115;
          steel.box(px,y+.58,face+.33+depthOffset/2,.06,1.12,.074,trim);
        }
        steel.box(x+off,y+1.16,face+.33+depthOffset/2,w*.61,.054,.11,trim);
        if(i%4===0)garden(x+off,y+.22,face+.42+depthOffset/2,w*.43,0,2.73);
      }
      if(index%2===1){
        for(const sign of [-1,1])steel.box(x+sign*w*.27,top+2.24,z,w*.65,.16,d+.62,trim,0,-sign*.35);
      }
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
    if(major&&!ledger&&!arena&&index!==3){
      const dx=x-wing*width*.30, dz=face+facing*1.13;
      steel.box(dx,base+10.27,dz-facing*.6,4,.18,1.61,rail);
      pennant(dx,base+10.17,dz,facing,index%2===0?1:0);
      for (let k=0;k<3;k++) {
        const inset=1.5+k*1.15;
        steel.box(x,top+inset,back,width*(.9-k*.21),.36,2.2,rail,0,k*.025);
      }
    }
  });

  rooms.finish();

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
  const distant = new Surfaces(highRiseMaterial(wall), 12, false);
  const curtain = new Surfaces(highRiseMaterial(glazed), 13, false);
  // High-altitude haze is thinner than street fog. Keep far silhouettes
  // legible from the central plaza while leaving foreground fog untouched.
  function highRiseMaterial(map: THREE.Texture){
    const material=new THREE.MeshLambertMaterial({map,vertexColors:true});
    material.onBeforeCompile=shader=>{
      const haze=THREE.ShaderChunk.fog_fragment.replaceAll('fogDensity','(fogDensity * 0.52)');
      shader.fragmentShader=shader.fragmentShader.replace('#include <fog_fragment>',haze);
    };
    return material;
  }
  for(let i=0;i<136;i++){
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
    if(i%4===1){
      curtain.box(x-w*.18,h*1.07,z,w*.53,h*.29,w*.52,0xa18b78);
      distant.box(x-w*.18,h*1.22,z,w*.59,2.43,w*.58,rail);
    }
    if(i%7===0){
      const tip=h+32;
      for(let n=0;n<4;n++)distant.box(x-w*.31+n*w*.21,tip-22,z,.88,47-n*5.2,w*.44,rail,0,.18);
      distant.box(x-w*.17,h*1.1,z,w*1.28,2.66,w*.71,tint);
    }
  }
  // Four large orbital elevators beyond the playable rectangle.
  for(const [cx,cz] of [[-193,102],[305,-36],[82,-226],[-73,242]] as const){
    const crown=136+random()*58;
    for(let j=0;j<3;j++){
      const dx=(j-1)*16.2,h=crown-29+Math.sin(j*4.5)*14;
      curtain.box(cx+dx,h/2,cz,16.34,h,31,0x779291);
      distant.box(cx+dx,h+4,cz,6.8,11,12,0x738888);
      for(let k=0;k<3;k++) distant.box(cx+dx-7+k*4.12,h*.56,cz,.87,h*1.13,32,0x455966);
    }
    for(let k=0;k<27;k++){
      const a=k*tau/27;
      distant.box(cx+33*Math.sin(a),crown-78,cz+33*Math.cos(a),7.83,8,14,0xa18b7b,a);
      if(k%3===0)distant.box(cx+22*Math.sin(a),crown-84,cz+22*Math.cos(a),3.21,5,25,dark,a);
    }
    distant.box(cx,crown-32,cz,17.2,137,14.2,0x5b7373);
    distant.box(cx,crown+13,cz,3.7,139,3.7,0xb1b7aa);
  }
  for(const batch of [solid,panes,steel,neon,displays,paint,ivy,distant,curtain,paving,windows,...graffiti]) batch.mount(scene);
}
