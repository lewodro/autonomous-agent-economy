import type { Position, WorldInput, Rect } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

import { BUILDINGS, FOUNTAIN, WALLS, TREES, treeTrunkRect, PLAZA_LAMPS, ROCKS, BUSHES, PLAZA_BENCHES, collides, MAP } from '../map.js';
import { BUILDING_WALLS } from './buildings.js';
import { WILDERNESS_OBSTACLES } from './wilderness.js';
import { lamps, scenicSeats, benches, picnic, parkTrees, buses, coupes, haulers, bikes, chargers, shelters, footprint, surfaceHeight } from './district.js';

export const CAFE={x:970,y:765};
export type Instance=[x:number,z:number,size:number,yaw:number,y?:number];
export const wrecks:Instance[]=[
  [54.2,38,4.4,-.45],[71,31.1,4.5,.9],[41.9,27.5,4.3,.22],
  [29.3,30.7,4.5,-.54],[34,8,4.2,1.3],[84,30.9,4.4,1.6],
  [-2,27.6,4.3,1.1],[45,63,4.5,-.26],[106,20,4.2,1.2],[27,70,4.3,1.87]
];
export const plazaTrees:Instance[]=[[68.1,41.6,8,.6],[54,34,7.8,2],[32,33,9,3],[42.7,22.1,9,1.9]];
// Walls are shared with the overhead map except for objects with more
// accurate first-person geometry. Keep the fountain round and bushes soft.
export const BODY_RADIUS=4.5;
const same=(p:Rect,q:Rect)=>p.x===q.x&&p.y===q.y&&p.width===q.width&&p.height===q.height;
const replacement:Rect[]=[FOUNTAIN,...scenicSeats,
  ...PLAZA_LAMPS.map(({x,y})=>({x:x-6,y:y-2,width:12,height:6})),
  ...TREES.map(treeTrunkRect),
  ...PLAZA_BENCHES.map(({x,y,facing})=>({x:x-(facing==='down'?11:14),y:y-4,width:facing==='down'?22:28,height:12})),
  ...BUSHES.filter(b=>b.solid).map(({x,y,size})=>({x:x-size/2,y:y-size/3,width:size,height:size/2})),
  ...ROCKS.map(({x,y})=>({x:x-12,y:y-8,width:24,height:16}))];
export const CITY_WALLS:Rect[]=[...BUILDING_WALLS,...WALLS.filter(w=>!BUILDINGS.some(b=>b===w)&&!replacement.some(r=>same(r,w))),...WILDERNESS_OBSTACLES];
const trunks=[...plazaTrees,...parkTrees];
for(const tree of TREES){
  const r=treeTrunkRect(tree);
  trunks.push([(r.x+r.width/2)/M,(r.y+r.height/2)/M,(tree.scale??1)*7,0]);
}
const fountainX=(FOUNTAIN.x+FOUNTAIN.width/2)/M,fountainZ=(FOUNTAIN.y+FOUNTAIN.height/2)/M;
export const BASIN_RADIUS=2.04;

export function obstructedStreet(p:Position){
  const x=p.x/M,z=p.y/M;
  if((x-fountainX)**2+(z-fountainZ)**2<(BASIN_RADIUS+BODY_RADIUS/M)**2)return true;
  if(lamps.some(l=>(l.x-p.x)**2+(l.y-p.y)**2<(BODY_RADIUS+.15*M)**2))return true;
  if(trunks.some(([u,v,h])=>(u-x)**2+(v-z)**2<(.22+h*.036)**2))return true;
  return wrecks.some(v=>footprint(x,z,v,1.87,v[2]*.94))||
    coupes.some(v=>footprint(x,z,v,1.94,v[2]))||haulers.some(v=>footprint(x,z,v,2.44,v[2]))||
    buses.some(v=>footprint(x,z,v,2.64,v[2]))||bikes.some(v=>footprint(x,z,v,.68,v[2]))||
    chargers.some(v=>footprint(x,z,v,v[2],1.04))||
    shelters.some(([u,v,k,a])=>footprint(x,z,[u,v-.88*Math.cos(a),k,a],k,.14));
}

export function footHeight(p:Position){
  const x=p.x/M,z=p.y/M,grade=surfaceHeight(x,z);
  if(benches.some(v=>footprint(x,z,v,v[2],.59)))return grade+.76;
  if(picnic.some(v=>footprint(x,z,v,2.12,1.88)))return grade+.79;
  if(ROCKS.some(r=>(r.x-p.x)**2+(r.y-p.y)**2<11**2))return grade+.51;
  return grade;
}

/** Ballistic jump and landing on low scenery, all distances in metres. */
export class Locomotion {
  height=0;
  private velocity=0;
  private airborne=false;
  get inAir(){return this.airborne;}
  jump(){
    if(this.airborne)return;
    this.airborne=true;
    this.velocity=5.1;
  }
  tick(p:Position,dt:number){
    const floor=footHeight(p);
    const g=12.4;
    if(!this.airborne&&floor<this.height-.16)this.airborne=true;
    if(this.airborne){
      this.height+=this.velocity*dt-.5*g*dt*dt;
      this.velocity-=g*dt;
      if(this.height>floor)return;
    }
    this.height=floor;
    this.airborne=false;
    this.velocity=0;
  }
  blocked=(p:Position)=>cityBlocked(p,this.height);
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

export function cityBlocked(p:Position,height=0){
  return insideCafeWall((p.x-CAFE.x)/M,(p.y-CAFE.y)/M)||obstructedStreet(p)||footHeight(p)>height+.16;
}

export function relativeInput(input:WorldInput,yaw:number):WorldInput {
  const {x,y,interact}=input,s=Math.sin(yaw),c=Math.cos(yaw);
  return {x:x*c+y*s,y:y*c-x*s,interact};
}

export function safeCityPosition(value:unknown):Position {
  if(!value||typeof value!=='object'||!('x' in value)||!('y' in value)||
    typeof value.x!=='number'||typeof value.y!=='number'||!Number.isFinite(value.x)||!Number.isFinite(value.y))return {...CAFE};
  const p={x:value.x,y:value.y};
  const valid=(q:Position)=>!collides(q,CITY_WALLS,BODY_RADIUS)&&!cityBlocked(q,footHeight(q));
  if(valid(p))return p;
  for(let r=4;r<=116;r+=4){
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12,point={x:p.x+r*Math.sin(a),y:p.y+r*Math.cos(a)};
      if(valid(point))return point;
    }
  }
  return {...MAP.spawn};
}

// The simulation reports a patrol point about every 100 ms. Interpolate only
// on a clear segment. After a long gap, re-anchor at the valid server point
// rather than drawing a walk across the walls between two streets.
export function followPatrol(p:Position,target:Position,alpha:number,canJump=false){
  const dx=target.x-p.x,dy=target.y-p.y,d=Math.hypot(dx,dy);
  if(d<.001||alpha<=0)return;
  const blocked=(q:Position)=>cityBlocked(q,canJump?1:0)||collides(q,CITY_WALLS,BODY_RADIUS);
  if(blocked(target))return;
  let snap=d>24;
  for(let step=2;!snap&&step<d;step+=2){
    if(blocked({x:p.x+dx*step/d,y:p.y+dy*step/d}))snap=true;
  }
  const next={x:p.x+dx*alpha,y:p.y+dy*alpha};
  Object.assign(p,snap||blocked(next)?target:next);
}
