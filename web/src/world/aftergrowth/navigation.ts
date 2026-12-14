import type { Position, WorldInput } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

export const CAFE={x:970,y:765};
export type Instance=[x:number,z:number,size:number,yaw:number,y?:number];
export const wrecks:Instance[]=[
  [54.2,38,4.4,-.45],[64.5,33.1,4.5,.9],[43,26,4.3,.22],
  [30,32,4.5,-.54],[34,8,4.2,1.3],[84,30.9,4.4,1.6],
  [-5,27,4.3,1.1],[45,64,4.5,-.26],[106,20,4.2,1.2],[27,70,4.3,1.87]
];
export const plazaTrees:Instance[]=[[66.9,39.5,9,.6],[56,32,8.4,2],[32,32,9,3],[44.8,24,10,1.9]];
export function obstructedStreet(p:Position){
  if(plazaTrees.some(([x,z])=>Math.hypot(p.x/M-x,p.y/M-z)<.68))return true;
  return wrecks.some(([x,z,len,yaw])=>{
    const dx=p.x/M-x,dz=p.y/M-z,s=Math.sin(yaw),c=Math.cos(yaw);
    return Math.abs(c*dx-s*dz)<1.1 && Math.abs(s*dx+c*dz)<len*.5+.15;
  });
}

// Keep the middle aisle passable from the seat to the exterior.
function insideCafeWall(x:number,z:number) {
    const ax=Math.abs(x);
    if(ax>5.78 || z>3.25 || z< -5.4)return false;
    if(ax>5.01 || z>2.51 || (z< -4.56&&ax>.75))return true;
    if(z< -3.63&&Math.abs(ax-1.55)<.48)return true;
    if(x>1.298 && z> -3.95 && z<2.4)return true;
    if(x< -2.85 && z> -4.6 && z<2.55)return true;
    return Math.hypot(x-.53,z+.56)<.52;
  }

export function cityBlocked(p:Position){
  return insideCafeWall((p.x-CAFE.x)/M,(p.y-CAFE.y)/M)||obstructedStreet(p);
}

export function relativeInput(input:WorldInput,yaw:number):WorldInput {
  const {x,y,interact}=input,s=Math.sin(yaw),c=Math.cos(yaw);
  return {x:x*c+y*s,y:y*c-x*s,interact};
}
