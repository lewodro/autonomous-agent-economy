import * as T from 'three';
import { undergrowth } from './undergrowth.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MAP, PATHS, WALLS, ROCKS, BUSHES, TREES, treeTrunkRect, PLAZA_BENCHES,
  PLAZA_LAMPS, PLAZA_PLANTERS, PLAZA_TROPHIES, PLAZA_URNS } from '../map.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { wrecks, plazaTrees, type Instance } from './navigation.js';

const base='/assets/aftergrowth/';

function ground(scene:T.Scene,random:()=>number){
  const loader=new T.TextureLoader();
  function pbr(name:string){
    const texture=loader.load(base+name+'.jpg');
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    texture.anisotropy=4;
    if(name.endsWith('color'))texture.colorSpace=T.SRGBColorSpace;
    return texture;
  }
  // The red channel follows walkable roads. Green contains contact occlusion
  // and blue is worn traffic paint. One continuous surface avoids z-fighting.
  const mask=document.createElement('canvas');
  mask.width=mask.height=2048;
  const ctx=mask.getContext('2d')!;
  const size=MAP.width;
  ctx.scale(mask.width/size,mask.height/size);
  ctx.translate(-MAP.minX,-MAP.minY);
  ctx.fillStyle='#00ff00';
  ctx.fillRect(MAP.minX,MAP.minY,size,size);
  ctx.fillStyle='#ffff00';
  for(const p of PATHS)ctx.fillRect(p.x,p.y,p.width,p.height);
  ctx.strokeStyle='#ffffff';
  ctx.lineWidth=3.4;
  for(const [x,z,w,h] of [[402,499,720,0],[402,416,720,0],[898,300,0,394],[1041,300,0,390],[534,-400,0,695],[615,-400,0,695]] as const){
    ctx.beginPath();ctx.moveTo(x,z);ctx.lineTo(x+w,z+h);ctx.stroke();
  }
  ctx.fillStyle='#ffffff';
  for(let i=0;i<9;i++)ctx.fillRect(886,523+i*13,82,6);
  for(let i=0;i<21;i++)ctx.fillRect(572,285-i*33,4,14);
  for(const wall of WALLS){
    ctx.shadowColor='rgba(0,0,0,.82)';ctx.shadowBlur=8;
    ctx.fillStyle='rgba(0,0,0,.7)';
    ctx.fillRect(wall.x,wall.y,wall.width,wall.height);
  }
  ctx.shadowBlur=0;
  for(const [x,z,len,yaw] of wrecks){
    ctx.save();ctx.translate(x*M,z*M);ctx.rotate(-yaw);
    ctx.shadowBlur=5;ctx.fillStyle='#161c10';ctx.fillRect(-14,-len*M/2,28,len*M);ctx.restore();
  }
  for(let i=0;i<1200;i++){
    ctx.fillStyle='rgba(30,41,11,.28)';
    ctx.beginPath();ctx.arc(390+random()*747,306+random()*542,random()*3,0,2*Math.PI);ctx.fill();
  }
  const atlas=new T.CanvasTexture(mask);
  atlas.flipY=false;
  const mat=new T.MeshStandardMaterial({map:pbr('worn_asphalt-color'),normalMap:pbr('worn_asphalt-normal'),
    roughnessMap:pbr('worn_asphalt-arm'),roughness:.72,normalScale:new T.Vector2(.65,.65)});
  const textures={roads:atlas,soil:pbr('forest_floor-color'),soilN:pbr('forest_floor-normal'),soilArm:pbr('forest_floor-arm')};
  mat.userData.textures=textures;
  mat.onBeforeCompile=shader=>{
    for(const [key,value] of Object.entries(textures))shader.uniforms[key]={value};
    shader.fragmentShader='uniform sampler2D roads,soil,soilN,soilArm;\n'+shader.fragmentShader
      .replace('#include <map_fragment>',`
        vec2 tile=vMapUv;
        vec3 district=texture2D(roads,vec2(tile.x,${(size/M/4).toFixed(6)}-tile.y)/${(size/M/4).toFixed(6)}).rgb;
        vec3 substrate=texture2D(soil,tile*.81).rgb;
        float noise=texture2D(soil,tile*.087).g;
        float tarmac=smoothstep(.21,.79,district.r-noise*.45);
        vec3 asphalt=texture2D(map,tile).rgb;
        vec3 color=mix(substrate*vec3(.47,.65,.38),asphalt*.81,tarmac);
        color=mix(color,vec3(.85,.62,.29),smoothstep(.08,.45,district.b)*smoothstep(.012,.13,asphalt.r));
        diffuseColor.rgb*=color*(.35+.65*district.g)*(.73+noise*.9);
      `)
      .replace('#include <roughnessmap_fragment>',`
        float roughnessFactor=mix(texture2D(soilArm,tile*.81).g,
          clamp(texture2D(roughnessMap,tile).g*.93-noise*.74,.18,.94),tarmac);
      `)
      .replace('#include <normal_fragment_maps>',`
        vec3 bump=mix(texture2D(soilN,tile*.81).xyz,texture2D(normalMap,tile).xyz,tarmac)*2.-1.;
        bump.xy*=normalScale;
        normal=normalize(tbn*bump);
      `);
  };
  const surface=new T.Mesh(new T.PlaneGeometry(size/M,size/M),mat);
  surface.geometry.attributes.uv!.array.forEach((n,i,array)=>array[i]=n*size/M/4);
  surface.rotation.x=-Math.PI/2;
  surface.position.set((MAP.minX+size/2)/M,-.015,(MAP.minY+size/2)/M);
  surface.receiveShadow=true;
  scene.add(surface);
}

function plaza(scene:T.Scene){
  const iron=new T.MeshStandardMaterial({color:0x33403c,metalness:.56,roughness:.6});
  const ceramic=new T.MeshStandardMaterial({color:0x918775,roughness:.8});
  const amber=new T.MeshBasicMaterial({color:0xffce72});
  amber.color.multiplyScalar(3);
  const cube=new T.BoxGeometry();
  const inventory=new Map<T.Material,T.Matrix4[]>();
  function part(m:T.Material,x:number,y:number,z:number,w:number,h:number,d:number){
    const list=inventory.get(m)??[];
    list.push(new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z));
    inventory.set(m,list);
  }
  for(const {x,y} of PLAZA_LAMPS){
    part(iron,x/M,2.5,y/M,.13,5,.13);
    part(iron,x/M,.53,y/M,.29,1.06,.29);
    part(iron,x/M+.44,4.9,y/M,1.2,.21,.34);
    part(amber,x/M+.52,4.79,y/M,.93,.028,.24);
    part(amber,x/M,1.07,y/M,.29,.04,.29);
  }
  for(const {x,y} of PLAZA_BENCHES){
    for(const s of [-1,1])part(iron,x/M+s*.68,.22,y/M,.1,.44,.64);
    for(let i=0;i<5;i++)part(ceramic,x/M,.46,y/M+.14*(i-2),1.85,.08,.12);
  }
  for(const {x,y} of PLAZA_TROPHIES){
    part(iron,x/M,.75,y/M+.32,1,1.5,.55);
    part(amber,x/M,1.49,y/M+.32,1,.045,.57);
    for(let i=-3;i<=3;i++){
      const h=1.1-.23*Math.abs(i);
      part(i===0?amber:iron,x/M+i*.128,1.5+h/2,y/M+.32,.092,h,.19);
    }
  }
  for(const {x,y} of PLAZA_URNS)part(iron,x/M,.44,y/M,.71,.88,.71);
  for(const p of PLAZA_PLANTERS)part(ceramic,(p.x+p.width/2)/M,.35,(p.y+p.height/2)/M,p.width/M,.7,p.height/M);
  for(const [material,list] of inventory){
    const mesh=new T.InstancedMesh(cube,material,list.length);
    list.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));
    mesh.receiveShadow=mesh.castShadow=true;scene.add(mesh);
  }
}

export function createStreet(scene:T.Scene){
  let seed=2468;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  ground(scene,random);
  plaza(scene);
  const loader=new GLTFLoader();
  const batches:{mesh:T.InstancedMesh,positions:Instance[],matrices:T.Matrix4[],range:number}[]=[];
  function scatter(name:string,positions:Instance[],range:number,height=false){
    loader.load(base+name+'.glb',({scene:root})=>{
      root.updateMatrixWorld(true);
      const bbox=new T.Box3().setFromObject(root);
      const center=bbox.getCenter(new T.Vector3()),size=bbox.getSize(new T.Vector3());
      const unit=1/(height?size.y:Math.max(size.x,size.z));
      root.traverse(child=>{
        if(!(child instanceof T.Mesh))return;
        const shape=child.geometry.clone().applyMatrix4(child.matrixWorld)
          .translate(-center.x,-bbox.min.y,-center.z).scale(unit,unit,unit);
        if(name==='wreck'&&size.x>size.z)shape.rotateY(Math.PI/2);
        const mesh=new T.InstancedMesh(shape,child.material.clone(),positions.length);
        if(name==='cafe-fern'){
          mesh.material.alphaTest=.5;
          mesh.material.transparent=false;
          mesh.material.color.set(0x77a050);
          mesh.material.emissive.set(0x070e03);
        }
        if(name==='angel')mesh.material.color.set(0x859795);
        if(name==='stone'||name==='thorn')mesh.material.color.set(0x8a9784);
        const matrices=positions.map(([x,z,k,yaw,y])=>new T.Matrix4().makeRotationY(yaw)
          .scale(new T.Vector3(k,k,k)).setPosition(x,(y??0)-(name==='thorn'?k*.095:name==='stone'?k*.15:0),z));
        mesh.frustumCulled=false;
        mesh.count=0;
        mesh.receiveShadow=true;
        mesh.castShadow=name!=='cafe-fern'&&name!=='stone';
        scene.add(mesh);batches.push({mesh,positions,matrices,range});
      });
    });
  }
  scatter('wreck',wrecks,64);
  scatter('fountain',[[48.25,36.25,4.08,0,-.22]],90);
  scatter('angel',[[48.25,36.25,2.75,.26,2.29]],90,true);
  const old:Instance[]=[...plazaTrees];
  const pine:Instance[]=[],fern:Instance[]=[],rock:Instance[]=[];
  for(const tree of TREES){
    const r=treeTrunkRect(tree);
    const pos:Instance=[(r.x+r.width*.5)/M,(r.y+r.height*.5)/M,(6+random()*6)*(tree.scale??1),random()*6.28,-.19];
    (random()<.26?old:pine).push(pos);
  }
  for(const {x,y} of ROCKS)rock.push([x/M,y/M,1+random()*1.3,random()*6.28,-.18]);
  for(const {x,y,size} of BUSHES)fern.push([x/M,y/M,size/M*1.6,random()*6.28]);
  for(const p of PLAZA_PLANTERS)fern.push([(p.x+12)/M,(p.y+7)/M,1.9,random()*6.28,.61]);
  for(const [x,z] of [...wrecks,...old,...pine]){
    for(let j=0;j<6;j++){
      const a=random()*6.28,r=.7+random()*1.5;
      fern.push([x+r*Math.cos(a),z+r*Math.sin(a),.55+random()*1.45,a,-.04]);
      if(j<3)rock.push([x+Math.cos(a),z+Math.sin(a),.26+random()*.85,a,-.12]);
    }
  }
  scatter('cedar',pine,112,true);
  scatter('thorn',old,73,true);
  scatter('stone',rock,26);
  scatter('cafe-fern',fern,14);
  undergrowth(scene,random);
  const motes=new Float32Array(1800);
  for(let i=0;i<motes.length;i++)motes[i]=(random()-.5)*25;
  const dust=new T.Points(new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(motes,3)),
    new T.PointsMaterial({color:0xffde9a,size:.018,transparent:true,opacity:.67,depthWrite:false,blending:T.AdditiveBlending}));
  scene.add(dust);
  let lastX=Infinity,lastZ=Infinity,count=-1;
  return (x:number,z:number,t:number)=>{
    dust.position.set(x+Math.sin(t*.25),Math.sin(t*.16),z);
    dust.rotation.y=t*.012;
    if(count===batches.length&&Math.hypot(x-lastX,z-lastZ)<1.2)return;
    count=batches.length;lastX=x;lastZ=z;
    for(const {mesh,matrices,positions,range} of batches){
      mesh.count=0;
      positions.forEach(([u,v],i)=>{
        if((x-u)**2+(z-v)**2<range**2)mesh.setMatrixAt(mesh.count++,matrices[i]!);
      });
      mesh.instanceMatrix.needsUpdate=true;
    }
  };
}
