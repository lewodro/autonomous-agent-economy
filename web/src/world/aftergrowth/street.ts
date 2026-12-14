import * as T from 'three';
import { undergrowth } from './undergrowth.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MAP, PATHS, WALLS, ROCKS, BUSHES, TREES, treeTrunkRect,
  PLAZA_LAMPS, PLAZA_PLANTERS, PLAZA_TROPHIES, PLAZA_URNS } from '../map.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { wrecks, plazaTrees, type Instance } from './navigation.js';

import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPavement } from './pavement.js';
import { parks, benches, picnic, shrubs, parkTrees, buses, shelters, haulers, bikes, coupes,
  waste, chargers, surfaceHeight } from './district.js';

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
  for(const [x,z,w,d] of parks){
    ctx.fillStyle='#00c408';ctx.fillRect(x*M,z*M,w*M,d*M);
  }
  for(const [x,z,len,yaw] of [...wrecks,...coupes,...buses,...haulers]){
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
  createPavement(scene,random);
  const loader=new GLTFLoader();
  const batches:{mesh:T.InstancedMesh,positions:Instance[],matrices:T.Matrix4[],range:number}[]=[];
  function scatter(name:string,positions:Instance[],range:number,height=false){
    loader.load(base+name+'.glb',({scene:root})=>{
      root.updateMatrixWorld(true);
      const bbox=new T.Box3().setFromObject(root,true);
      const center=bbox.getCenter(new T.Vector3()),size=bbox.getSize(new T.Vector3());
      const unit=1/(height?size.y:Math.max(size.x,size.z));
      const vehicle=['coupe','bus','moto','haul','wreck'].includes(name);
      const groups=new Map<T.MeshStandardMaterial,T.BufferGeometry[]>();
      root.traverse(child=>{
        if(!(child instanceof T.Mesh))return;
        const shape=child.geometry.clone().applyMatrix4(child.matrixWorld);
        // Pivot on the bottom of the trunk so spreading crowns do not
        // move the physical tree away from its collision circle.
        if(height&&['oak','birch','cedar','thorn'].includes(name)&&!child.material.alphaTest){
          const vertices=shape.attributes.position!;
          const feet=new T.Box3(),v=new T.Vector3();
          for(let i=0;i<vertices.count;i++){
            v.fromBufferAttribute(vertices,i);
            if(v.y<bbox.min.y+size.y*.055)feet.expandByPoint(v);
          }
          if(!feet.isEmpty()){
            const base=feet.getCenter(v);
            center.x=base.x;center.z=base.z;
          }
        }
        const group=groups.get(child.material)??[];
        group.push(shape);groups.set(child.material,group);
      });
      for(const [source,group] of groups){
        // Secondary UV sets vary across pieces of the same imported model.
        if(group.length>1)for(const part of group){
          for(const key of Object.keys(part.attributes)){
            if(!group.every(g=>g.hasAttribute(key)))part.deleteAttribute(key);
          }
        }
        const shape=group.length>1?mergeGeometries(group):group[0]!;
        if(!shape)continue;
        if(group.length>1)for(const part of group)part.dispose();
        shape.translate(-center.x,-bbox.min.y,-center.z).scale(unit,unit,unit);
        // Thin low branches near eye level, keeping the trunk planted.
        if(name==='birch'||name==='oak'){
          const verts=shape.attributes.position!;
          for(let i=0;i<verts.count;i++){
            const h=verts.getY(i);
            const crown=T.MathUtils.smoothstep(h,0,.28);
            const t=.54+.29*crown;
            verts.setXYZ(i,verts.getX(i)*t,h+.29*Math.min(1,h/.13)*(1-h),verts.getZ(i)*t);
          }
          shape.computeVertexNormals();
        }
        if(vehicle&&size.x>size.z)shape.rotateY(Math.PI/2);
        const mat=source.clone();
        const mesh=new T.InstancedMesh(shape,mat,positions.length);
        if(mat.map)mat.map.anisotropy=4;
        if(['cafe-fern','grass','fronds'].includes(name)){
          mat.alphaTest=.42;mat.transparent=false;mat.depthWrite=true;
          mat.color.set(name==='cafe-fern'?0x77974a:0x94a866);
          mat.emissive.set(0x070e03);
        }
        if(name==='stone'||name==='thorn')mat.color.set(0x859585);
        if(name==='fountain'){
          mat.color.set(0x998f76);
          mat.roughness=.67;
        }
        if(name==='charge')mat.emissiveIntensity=.87;
        if(vehicle){
          mat.emissiveIntensity=.39;
          mat.roughness=.92;
          // Oxidation mottles the original lacquer along the rocker panels.
          mat.onBeforeCompile=shader=>{
            shader.vertexShader='varying vec3 bodyPos;\n'+shader.vertexShader
              .replace('#include <begin_vertex>','#include <begin_vertex>\n bodyPos=position;');
            shader.fragmentShader='varying vec3 bodyPos;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
              #include <map_fragment>
              vec2 g=bodyPos.xz+bodyPos.y*vec2(.73,.47);
              float chips=fract(sin(dot(floor(g*370.),vec2(12.13,84.47)))*43427.7);
              float mottling=sin(g.x*68.)*cos(g.y*42.)+.36*sin(g.x*155.+g.y*185.);
              float rust=smoothstep(.54,1.5,mottling+chips*.77-bodyPos.y*2.2);
              diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.155,.043,.014)*(.5+chips*.64),rust*.68);
            `);
          };
        }
        const matrices=positions.map(([x,z,k,yaw,y],i)=>{
          const ground=surfaceHeight(x,z);
          const sway=vehicle?(i%3-1)*.035:0;
          const buried=vehicle?.012*k:name==='thorn'?.103*k:name==='stone'?.12*k:0;
          const m=new T.Matrix4().makeRotationFromEuler(new T.Euler(0,yaw,sway,'YXZ'))
            .scale(new T.Vector3(k,k,k)).setPosition(x,ground+(y??0)-buried,z);
          if(vehicle)mesh.setColorAt(i,new T.Color([0xc6c8ad,0xaf8171,0x6e9f9d,0xa99260][i%4]!));
          return m;
        });
        mesh.frustumCulled=false;
        mesh.count=0;
        mesh.receiveShadow=true;
        mesh.castShadow=!['cafe-fern','stone','grass','fronds'].includes(name);
        scene.add(mesh);batches.push({mesh,positions,matrices,range});
      }
    });
  }
  scatter('bench',benches,49);
  scatter('picnic',picnic,39);
  scatter('coupe',coupes,61);
  scatter('bus',buses,61);
  scatter('haul',haulers,52);
  scatter('moto',bikes,25);
  scatter('shelter',shelters,52);
  scatter('litter',waste,30);
  scatter('charge',chargers,43);
  scatter('wreck',wrecks,64);
  scatter('fountain',[[48.25,36.25,4.08,0,-.22]],90);
  const fountain=basin(scene);
  const old:Instance[]=[];
  const oak:Instance[]=[],birch:Instance[]=[],reeds:Instance[]=[];
  for(const [i,pos] of [...plazaTrees,...parkTrees].entries())(i%2?birch:oak).push(pos);
  const pine:Instance[]=[],fern:Instance[]=[],rock:Instance[]=[];
  for(const tree of TREES){
    const r=treeTrunkRect(tree);
    const pos:Instance=[(r.x+r.width*.5)/M,(r.y+r.height*.5)/M,(6+random()*6)*(tree.scale??1),random()*6.28,-.19];
    const alternate=random();
    (alternate<.12?old:alternate<.26?birch:alternate<.45?oak:pine).push(pos);
  }
  for(const {x,y} of ROCKS)rock.push([x/M,y/M,1+random()*1.3,random()*6.28,-.18]);
  for(const {x,y,size} of BUSHES)(random()>.55?fern:reeds).push([x/M,y/M,size/M*1.9,random()*6.28]);
  for(const p of PLAZA_PLANTERS)fern.push([(p.x+12)/M,(p.y+7)/M,1.9,random()*6.28,.61]);
  for(const [x,z] of [...wrecks,...coupes,...haulers,...buses,...old,...pine,...oak,...birch]){
    for(let j=0;j<6;j++){
      const a=random()*6.28,r=.7+random()*1.5;
      (j%3===0?fern:reeds).push([x+r*Math.cos(a),z+r*Math.sin(a),.65+random()*1.6,a,-.04]);
      if(j<3)rock.push([x+Math.cos(a),z+Math.sin(a),.26+random()*.85,a,-.12]);
    }
  }
  scatter('oak',oak,52,true);
  scatter('birch',birch,57,true);
  scatter('grass',reeds,19);
  scatter('fronds',shrubs,25);
  scatter('cedar',pine,94,true);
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
    fountain(x,z,t);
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

// Water pools are inset into the two raised circular lips of the scanned basin.
function basin(scene:T.Scene){
  const root=new T.Group();
  root.position.set(48.25,0,36.25);scene.add(root);
  const trim=new T.MeshStandardMaterial({color:0x937750,metalness:.68,roughness:.46});
  const water=new T.MeshStandardMaterial({color:0x316458,metalness:.33,roughness:.15,transparent:true,opacity:.91});
  const pool=new T.Mesh(new T.CircleGeometry(1.96,64),water);
  pool.rotation.x=-Math.PI/2;pool.position.y=.564;pool.receiveShadow=true;root.add(pool);
  const bands:T.BufferGeometry[]=[];
  for(const [r,y] of [[2.032,.526],[2.018,.07],[1.046,1.112]] as const)
    bands.push(new T.TorusGeometry(r,.026,6,72).rotateX(Math.PI/2).translate(0,y,0));
  root.add(new T.Mesh(mergeGeometries(bands),trim));
  const n=380,points=new T.BufferAttribute(new Float32Array(n*3),3);
  const drops=new T.Points(new T.BufferGeometry().setAttribute('position',points),
    new T.PointsMaterial({color:0xc3fff5,transparent:true,opacity:.51,size:.022,depthWrite:false}));
  drops.frustumCulled=false;
  root.add(drops);
  return (x:number,z:number,t:number)=>{
    root.visible=Math.hypot(x-48.25,z-36.25)<42;
    if(!root.visible)return;
    for(let i=0;i<n;i++){
      const a=i%9*Math.PI*2/9+.014*Math.sin(45*i);
      const f=(t*1.25+i*.618034)%1;
      const r=.32+1.35*f;
      points.setXYZ(i,Math.cos(a)*r,2.15+.49*f-2.086*f*f,Math.sin(a)*r);
    }
    points.needsUpdate=true;
    pool.position.y=.568+.004*Math.sin(t*2.3);
  };
}
