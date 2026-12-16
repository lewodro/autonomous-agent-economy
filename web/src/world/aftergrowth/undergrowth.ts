import * as T from 'three';
import {surfaceHeight} from './district.js';
import {BUILDINGS,PATHS,PLAZA_FLOOR} from '../map.js';
import {WORLD_UNITS_PER_METER as M} from '../scale.js';

// Clumps of bent blades and fallen leaves at the broken seams of the plaza.
// A single small cluster mesh repeats in different sizes and directions.
export function undergrowth(scene:T.Scene,random:()=>number){
  const xyz:number[]=[],color:number[]=[];
  const palette=[0x6b802a,0x98a254,0xd29c49,0x597132,0x465520,0x8e9a3b];
  for(let i=0;i<70;i++){
    const a=random()*Math.PI*2,r=Math.sqrt(random())*.7;
    const x=r*Math.cos(a),z=r*Math.sin(a),h=(random()*.38+.14)*(1-r);
    const b=a+random()*1.8,dx=Math.cos(b),dz=Math.sin(b),w=.004+random()*.007;
    const stem=new T.Color(palette[i%palette.length]!),root=stem.clone().multiplyScalar(.15);
    const left=[x-w*dz,0,z+w*dx],right=[x+w*dz,0,z-w*dx];
    const mid=[x+.24*h*dx-w*.58*dz,h*.67,z+.24*h*dz+w*.58*dx];
    const tip=[x+.65*h*dx,h*(.7+random()*.4),z+.65*h*dz];
    xyz.push(...left,...right,...mid,...mid,...right,...tip);
    color.push(...root.toArray(),...root.toArray(),...stem.toArray(),...stem.toArray(),...root.toArray(),...stem.toArray());
  }
  const grass=new T.BufferGeometry();
  grass.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  grass.setAttribute('color',new T.Float32BufferAttribute(color,3));
  grass.computeVertexNormals();
  const coat=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true,emissive:0x080c02});
  const patches:T.Matrix4[]=[];
  const tuft=(x:number,z:number,k:number)=>{
    if(surfaceHeight(x,z)>0&&random()<.9)return;
    patches.push(new T.Matrix4().makeRotationY(random()*6.28)
      .scale(new T.Vector3(k,k*(.46+random()*.63),k)).setPosition(x,-.026,z));
  };
  for(const b of BUILDINGS){
    for(let i=0;i<44;i++){
      const s=random()<.5?1:-1;
      const x=b.x/M+b.width/(2*M),z=b.y/M+b.height/(2*M);
      if(i%2)tuft(x+s*(b.width/(2*M)+random()*1.35),z+(random()-.5)*b.height/M,random()*2+.6);
      else tuft(x+(random()-.5)*b.width/M,z+s*(b.height/(2*M)+random()*1.3),random()*2+.4);
    }
  }
  for(const {x,y,width,height} of PATHS){
    if(width===PLAZA_FLOOR.width&&height===PLAZA_FLOOR.height)continue;
    for(let i=0;i<6;i++){
      const s=i%2;
      tuft((x+width*(width>height?random():s))/M,(y+height*(width>height?s:random()))/M,.66+random()*1.45);
    }
  }
  const rubble=new T.InstancedMesh(new T.DodecahedronGeometry(1,0),new T.MeshStandardMaterial({roughness:.93}),1200);
  const pebble=new T.Object3D();
  for(let i=0;i<1200;i++){
    const line=i%4;
    const d=(random()-.5)*3.1,along=random()*28;
    const x=line<2?(line===0?54:65)+d:31+along;
    const z=line<2?17+along:(line===2?24:40)+d;
    const k=random()**3*.12+.018;
    if(i%5===0)tuft(x,z,.32+random()**2*1.94);
    pebble.position.set(x,k*.06,z);
    pebble.rotation.set(.09,random()*6.28,random()*.21);
    pebble.scale.set(k*1.2,k*.36,k*.82);pebble.updateMatrix();
    rubble.setMatrixAt(i,pebble.matrix);
    rubble.setColorAt(i,new T.Color(i%8===0?0xae6529:0x74756c).multiplyScalar(random()*.65+.25));
  }
  const tufts=new T.InstancedMesh(grass,coat,patches.length);
  tufts.frustumCulled=false;
  tufts.count=0;
  tufts.receiveShadow=rubble.receiveShadow=true;
  scene.add(tufts,rubble);
  // The original single world-sized batch sent every blade to the GPU.
  // Retain only close patches, with room at the edges for the next step.
  const bounds=new T.Sphere(new T.Vector3(),2.5);
  return (x:number,z:number,view:T.Frustum)=>{
    tufts.count=0;
    for(const mat of patches){
      const p=bounds.center.setFromMatrixPosition(mat);
      if((x-p.x)**2+(z-p.z)**2<34**2&&view.intersectsSphere(bounds)){
        tufts.setMatrixAt(tufts.count++,mat);
      }
    }
    tufts.instanceMatrix.needsUpdate=true;
  };
}
