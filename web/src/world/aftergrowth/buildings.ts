import { BUILDINGS, type Building } from '../map.js';
import type { Position, Rect } from '../model.js';

// The same floor plans drive geometry and collision. All coordinates here
// are map units. The compact compound is approached from its north side.
type FixtureKind = 'terminal'|'couch'|'greenhouse'|'library'|'lockers'|'workbench'|
  'bleachers'|'supply'|'cot'|'clock'|'produce'|'server'|'exhibit'|'cell'|'safe'|'archive';
export interface Fixture extends Rect {
  kind: FixtureKind;
  /** Direction the front of the furniture faces, in quarter turns from south. */
  turn: number;
}
interface FloorPlan {
  building: Building;
  entry: Position;
  door: number;
  facing: 1|-1;
  shell: Rect[];
  furniture: Fixture[];
}

const thickness = 6;
function plan(building: Building): FloorPlan {
  const {x, y, width:w, height:d, name} = building;
  const facing = name === 'DETENTION COMPOUND' ? -1 : 1;
  const front = facing === 1 ? y+d : y;
  const back = facing === 1 ? y : y+d;
  const entry = {x:x+w/2, y:front};
  const door = name==='ARENA' ? 92 : building.kind==='major' ? 64 : building.kind==='stall' ? 68 : 46;
  const side = (w-door)/2;
  const shell:Rect[] = [
    {x,y:Math.min(back,back+facing*thickness),width:w,height:thickness},
    {x,y:y+thickness,width:thickness,height:d-2*thickness},
    {x:x+w-thickness,y:y+thickness,width:thickness,height:d-2*thickness},
    {x,y:Math.min(front,front-facing*thickness),width:side,height:thickness},
    {x:x+w-side,y:Math.min(front,front-facing*thickness),width:side,height:thickness},
  ];
  const furniture:Fixture[] = [];
  // Local horizontal distance from centre, depth from the rear wall. Even
  // in a small market bay the aisle leads from the street to the back display.
  function place(kind:FixtureKind, dx:number, depth:number, width:number, height:number, turn=0) {
    furniture.push({kind,x:entry.x+dx-width/2,y:back+facing*depth-height/2,
      width,height,turn:(turn+(facing<0&&turn%2===0?2:0))%4});
  }
  function rear(kind:FixtureKind, width:number, depth=18) {
    place(kind,0,8+depth/2,width,depth);
  }
  function flank(kind:FixtureKind, sign:number, offset:number, length:number, depth=18) {
    place(kind,sign*(w/2-8-depth/2),offset,depth,length,sign===1?3:1);
  }
  function home(center:FixtureKind,left:FixtureKind,right:FixtureKind,flip=false) {
    rear(center,46,17);
    flank(left,flip?1:-1,d*.49,Math.min(d*.53,47));
    flank(right,flip?-1:1,d*.58,Math.min(d*.5,39),21);
  }
  switch(name){
    case 'AGENT HOUSE':
      rear('clock',60);
      for(const s of [-1,1]){
        flank('library',s,42,66,15);
        flank('couch',s,121,68);
        place('terminal',s*55,71,43,22);
        place('greenhouse',s*64,139,36,20);
      }
      break;
    case 'RESEARCH HOUSE':
      rear('exhibit',53,35);
      for(const s of [-1,1]){
        flank('server',s,37,54);
        flank('greenhouse',s,111,61,23);
        place('terminal',s*56,101,47,23);
        place('archive',s*57,29,33,35);
      }
      break;
    case 'ARENA':
      rear('exhibit',49,34);
      for(const s of [-1,1]){
        flank('bleachers',s,139,181,55);
        place('lockers',s*97,22,105,22);
        place('terminal',s*96,250,55,21,2);
      }
      break;
    case 'AGENCY':
      rear('archive',54,23);
      for(const s of [-1,1]){
        flank('lockers',s,39,56);
        flank('couch',s,112,55);
        place('terminal',s*43,73,42,23);
      }
      break;
    case 'DETENTION COMPOUND':
      rear('terminal',61,20);
      for(const s of [-1,1]){
        flank('cell',s,51,79,47);
        flank('lockers',s,120,45,19);
        place('supply',s*54,114,27,26);
      }
      break;
    case 'BLOCKCHAIN HOUSE':
      rear('safe',64,27);
      for(const s of [-1,1]){
        flank('server',s,40,54);
        flank('library',s,99,50);
        place('archive',s*49,68,30,34);
        place('terminal',s*61,128,44,20);
        // Match the original planted corners in the shared wall list.
        place('greenhouse',s*107,d-21,16,25);
      }
      break;
    case 'WEST COTTAGE': home('library','cot','couch');break;
    case 'TRAIL HOUSE': home('clock','supply','couch',true);break;
    case 'NORTH LODGE': home('archive','cot','lockers',true);break;
    case 'LOOKOUT': home('terminal','server','archive');break;
    case 'GARDEN HOME': home('greenhouse','greenhouse','library');break;
    case 'EAST WORKSHOP': home('workbench','lockers','supply',true);break;
    case 'MARKET HOME': home('produce','couch','archive');break;
    case 'STORE HOUSE': home('supply','lockers','library',true);break;
    case 'NORTH COTTAGE': home('library','terminal','cot',true);break;
    case 'FOREST CABIN': home('clock','couch','greenhouse');break;
    case 'SOUTH COTTAGE': home('couch','cot','library');break;
    case 'FOOD': home('produce','supply','greenhouse');break;
    case 'EXCHANGE': home('terminal','archive','safe');break;
    case 'TREASURY': home('safe','safe','terminal',true);break;
    case 'TOOLS': home('workbench','supply','lockers');break;
    case 'GOODS': home('supply','library','produce');break;
    default: home('clock','workbench','library');
  }
  return {building,entry,door,facing,shell,furniture};
}

export const FLOOR_PLANS=BUILDINGS.map(plan);
export const BUILDING_WALLS: Rect[]=FLOOR_PLANS.flatMap(room=>[...room.shell,...room.furniture]);
export const BUILDING_ENTRIES: Position[]=FLOOR_PLANS.map(room=>room.entry);
