import * as T from 'three';
import { agentAppearanceById, AGENT_ACCENTS } from '../agent-appearance.js';

/** Original low-poly interpretations of the existing eight cosmetic contracts. */
export function externalBody(parent:T.Group,id:string|undefined){
  const look=agentAppearanceById(id)??agentAppearanceById('archivist')!;
  const root=new T.Group();root.name='archetype:'+look.id;parent.add(root);
  const geometry=new Set<T.BufferGeometry>(),materials=new Set<T.Material>();
  const stone=new T.MeshStandardMaterial({color:look.shoulders==='armor'?0x434c47:0x655f4b,roughness:.84});
  const dark=new T.MeshStandardMaterial({color:0x182426,roughness:.54});
  const accent=new T.MeshStandardMaterial({color:AGENT_ACCENTS[look.accent],emissive:AGENT_ACCENTS[look.accent],emissiveIntensity:.24,roughness:.5});
  const brass=new T.MeshStandardMaterial({color:0xb7a277,metalness:.4,roughness:.62});
  materials.add(stone);materials.add(dark);materials.add(accent);materials.add(brass);
  function mesh(g:T.BufferGeometry,m:T.Material,x:number,y:number,z:number,group=root){
    geometry.add(g);const part=new T.Mesh(g,m);part.position.set(x,y,z);part.castShadow=true;part.receiveShadow=true;group.add(part);return part;
  }
  const box=(x:number,y:number,z:number)=>new T.BoxGeometry(x,y,z);
  const coat=look.shoulders==='coat';
  mesh(new T.CylinderGeometry(.23,coat?.34:.25,coat?.66:.51,6),stone,0,1.04,0);
  mesh(box(.16,.13,.04),accent,0,1.16,.25);
  const head=new T.Group();head.position.y=1.56;root.add(head);
  if(look.frame==='dome')mesh(new T.SphereGeometry(.235,10,8),stone,0,0,0,head);
  else if(look.frame==='hood')mesh(new T.ConeGeometry(.30,.54,5),stone,0,.025,-.025,head);
  else mesh(box(look.frame==='crt'?.51:.47,.40,.39),stone,0,0,0,head);
  mesh(box(.37,.23,.075),dark,0,-.01,.207,head);
  if(look.visor==='grill')for(let i=-1;i<=1;i++)mesh(box(.31,.018,.018),accent,0,i*.055,.252,head);
  else if(look.eyes==='ring'){
    const ring=mesh(new T.TorusGeometry(.065,.014,5,12),accent,0,0,.255,head);ring.rotation.y=0;
  }else if(look.eyes==='cross'){
    mesh(box(.16,.024,.018),accent,0,0,.255,head);mesh(box(.024,.15,.018),accent,0,0,.255,head);
  }else if(look.eyes==='dots')for(const x of [-.09,.09])mesh(box(.045,.045,.018),accent,x,0,.255,head);
  else mesh(box(.27,.027,.018),accent,0,0,.255,head);
  if(look.antenna){mesh(new T.CylinderGeometry(.013,.013,.29,5),brass,.15,.30,0,head);mesh(new T.SphereGeometry(.035,6,5),accent,.15,.46,0,head);}
  // Each emblem uses a distinct silhouette on the chest.
  const emblem=look.emblem==='orbit'?new T.TorusGeometry(.065,.012,4,12):look.emblem==='laurel'?new T.TorusGeometry(.07,.018,4,8,Math.PI*1.6):look.emblem==='seat'?box(.11,.065,.025):new T.TorusKnotGeometry(.045,.009,18,4,2,3);
  mesh(emblem,brass,0,1.02,.26);
  const legs:T.Group[]=[],arms:T.Group[]=[];
  for(const sign of [-1,1]){
    const leg=new T.Group();leg.position.set(sign*.13,.78,0);root.add(leg);legs.push(leg);
    mesh(box(.15,.56,.17),dark,0,-.29,0,leg);mesh(box(.17,.12,.30),stone,0,-.69,.045,leg);
    const arm=new T.Group();arm.position.set(sign*.31,1.28,0);root.add(arm);arms.push(arm);
    mesh(box(look.shoulders==='armor'?.25:.18,.22,.26),stone,0,-.03,0,arm);
    mesh(box(.13,.45,.14),stone,0,-.30,0,arm);mesh(box(.12,.09,.15),accent,0,-.57,0,arm);
  }
  let phase=0;
  return {
    advance(dt:number,gait:number,speed:number){
      phase+=dt*Math.min(11,speed*5);
      for(let i=0;i<2;i++){const angle=Math.sin(phase+i*Math.PI)*gait*.52;legs[i]!.rotation.x=angle;arms[i]!.rotation.x=-angle*.8;}
      root.position.y=Math.abs(Math.sin(phase))*gait*.025;
    },
    dispose(){parent.remove(root);geometry.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}
  };
}
