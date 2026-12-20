import type { Interactable, Position } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { FLOOR_PLANS } from './buildings.js';
import { WOODLAND_RECORDS } from './woodland.js';

// Each piece of the evacuation story is attached to a physical fixture.
// Reading one never starts a venue session or changes account progression.
const notes:Record<string,[string,string]>={
  'AGENT HOUSE':['Attendance sheet','All six agents reported for the night shift again. The clock has been unplugged since April.'],
  'RESEARCH HOUSE':['Specimen 07','The moss survived twelve days in the dark. We left one sample in the fountain. Today it has crossed the road.'],
  'ARENA':['Ticket stub','Row F, seat 19. Someone has written on the back in pencil. “Save me a place if the last bus comes.”'],
  'AGENCY':['Dispatch tape','Route seven stopped answering at first light. The driver called once from the café to ask how many seats we still needed.'],
  'DETENTION COMPOUND':['Release register','Every door was opened at 04:17. The last entry is a thumbprint in green paint.'],
  'WEST COTTAGE':['Library receipt','The Birds of the North Line. Returned thirty years late with a pressed fern between the pages.'],
  'TRAIL HOUSE':['Clock repair tag','The hands run backwards when the tram line is live. Leave them that way. It gives us a minute of warning.'],
  'NORTH LODGE':['Trail register','Two crossed the pass in snow. Three sets of tracks came back. One set ended at the garden.'],
  'LOOKOUT':['Signal log','A light above Research House is blinking in groups of seven. The same pattern repeats on the street below.'],
  'GARDEN HOME':['Plant label','This oak came from a crack in the old tram platform. Its roots split the pot before the end of summer.'],
  'EAST WORKSHOP':['Work order','Remove the batteries from the express buses. The café needs one for heat. The clinic takes the rest.'],
  'MARKET HOME':['Recipe card','Use the small apples from behind the shelter. Save the cores for the children on planting day.'],
  'STORE HOUSE':['Packing slip','Six lanterns, four coats, one bag of soil. Deliver to the last house before the road turns white.'],
  'NORTH COTTAGE':['Margin note','If the wind picks up, take the service road. Follow the amber lamps until you smell coffee.'],
  'FOREST CABIN':['Stopped clock','There is a nest behind the dial. Two tiny blue eggs lie in a bed of copper wire.'],
  'SOUTH COTTAGE':['Folded letter','I put your blue coat across the seat beside me. Nobody asked me to move it.'],
  'FOOD':['Bakery ledger','The last loaf went to the night driver. Payment received in the form of a promise to come back.'],
  'EXCHANGE':['Handwritten rates','Yesterday a working flashlight bought a week of bread. Today everyone wants seed.'],
  'TREASURY':['Vault manifest','The last box holds twenty-two sets of keys, one for every front door in the district.'],
  'TOOLS':['Mechanic’s note','The fountain pump still turns. Pull the ivy out of the intake every morning and the plaza will have water.'],
  'GOODS':['Lost property','One brass watch found under the window table at Daybreak. The second hand still moves.'],
  'BLOCKCHAIN HOUSE':['Archive fragment','The final entry records a transfer of one seat on the northbound bus. The passenger field is blank.']
};

// Stations can point at the live boards they represent. Reading a note still
// grants no progress; the links only open the existing public pages.
const boardLinks:Record<string,Array<{label:string;href:string}>>={
  'RESEARCH HOUSE':[{label:'OPEN THE ARENA BOARD',href:'/arena'},{label:'WATCH SURVIVAL',href:'/arena/survival/survival-main'}],
  'ARENA':[{label:'ENTER THE ARENA',href:'/arena'},{label:'BROWSE TABLE GAMES',href:'/arena'}],
};

export function recordAt(p:Position){
  const room=FLOOR_PLANS.find(({building:b})=>p.x>b.x&&p.x<b.x+b.width&&p.y>b.y&&p.y<b.y+b.height);
  if(room){
    const fixture=room.furniture[0],note=notes[room.building.name];
    if(fixture&&note){
      const position={x:fixture.x+fixture.width/2,y:fixture.y+fixture.height/2};
      if(Math.hypot(p.x-position.x,p.y-position.y)<=45){
        const target:Interactable={id:'record:'+room.building.name,position,radius:45,type:'zone',label:note[0],prompt:'Read '+note[0]};
        return {target,room:room.building.name,title:note[0],body:note[1],links:boardLinks[room.building.name]||[]};
      }
    }
  }
  // Woodland fixtures carry the keepers' story between the three groves.
  // Pick the nearest readable fixture so overlapping camp furniture never
  // steals the prompt from the plaque the visitor is standing beside.
  let woodland:typeof WOODLAND_RECORDS[number]|undefined, nearest=36;
  for(const record of WOODLAND_RECORDS){
    const distance=Math.hypot(p.x-record.x*M,p.y-record.z*M);
    if(distance<=nearest){nearest=distance;woodland=record;}
  }
  if(!woodland)return;
  const position={x:woodland.x*M,y:woodland.z*M};
  const target:Interactable={id:'record:'+woodland.id,position,radius:36,type:'zone',label:woodland.title,prompt:'Read '+woodland.title};
  return {target,room:'WOODLAND RECORD · '+woodland.area.replaceAll('-',' ').toUpperCase(),title:woodland.title,body:woodland.body,links:woodland.links||[]};
}
