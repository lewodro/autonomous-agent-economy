import type { Position } from './model.js';
import { WORLD_UNITS_PER_METER } from './scale.js';

/** The sole horizontal conversion: east/south world pixels -> Three x/z metres. */
export function worldToScene(position:Position,height=0){
  return {x:position.x/WORLD_UNITS_PER_METER,y:height,z:position.y/WORLD_UNITS_PER_METER};
}
export function sceneToWorld(position:{x:number;z:number}):Position{
  return {x:position.x*WORLD_UNITS_PER_METER,y:position.z*WORLD_UNITS_PER_METER};
}

/** Snapshot interpolation cannot reject an authoritative endpoint because of art. */
export function interpolateSnapshot(position:Position,target:Position,alpha:number){
  const blend=Math.max(0,Math.min(1,alpha));
  if(Math.hypot(target.x-position.x,target.y-position.y)>24){Object.assign(position,target);return;}
  position.x+=(target.x-position.x)*blend;
  position.y+=(target.y-position.y)*blend;
}
