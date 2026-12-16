import { BUILDINGS, PLAZA_BENCHES, PLAZA_LAMPS } from '../map.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { SCENIC_OBSTACLES } from '../scenery.js';
import type { Instance } from './navigation.js';

export type Strip=[x:number,z:number,width:number,depth:number];
// The two main avenues meet at the plaza crossing. Their raised edges leave
// cutouts at crossings, and the south apron comes up to the café threshold.
export const pavement:Strip[]=[
  [25,39.92,33.8,2.84],[58.8,40.1,3.6,2.66],[62.4,39.92,9.2,2.84],
  [25,31.78,29.7,1.96],[66.8,31.78,37,1.96],
  [54.7,31.78,2.15,8.14],[64.65,31.78,2.15,8.14],
  [24.5,23.92,32.35,2.12],[64.65,23.92,25.55,2.12],
  [54.7,18.55,2.15,5.37],[64.65,1,2.15,22.92],
  [39.65,-9,1.95,32.92],[30.5,-26.5,1.9,50.42],
  [-39,24.1,63.5,1.94],[-39,31.78,64,1.96],
  [90.2,23.92,18.8,2.12],[105.4,31.78,3.6,8.4],
  [24.7,42.76,2.14,26],[47.3,53.4,1.95,15.36],
  [18,66.9,6.7,1.86],[26.84,66.9,20.46,1.86],[49.25,66.9,39,1.86],
  [17,69,1.7,27],[24,89.8,54.6,1.7],[50.5,72.9,2,11.7]
];
export const parks:Strip[]=[
  [77,46,11.8,9.2],[51,54.6,13.1,9.6],[2,51,16,11],
  [71,-8,16,12],[112,8,19,13],[95,75,19,12],[-37,46.5,12,10],
  [17,-10,12,14],[124,55,18,11]
];
// Set the Research House streetlight beside the entrance path. The overhead
// view still uses the original lamp position and sprite footprint.
export const lamps=PLAZA_LAMPS.map(p=>p.x===820&&p.y===354?{x:858,y:366}:p);
export const scenicSeats=[SCENIC_OBSTACLES[17]!,SCENIC_OBSTACLES[20]!];
export const benches:Instance[]=PLAZA_BENCHES.map(b=>[b.x/M,b.y/M,2.42,b.facing==='left'?-Math.PI/2:Math.PI/2]);
for(const r of scenicSeats){
  benches.push([(r.x+r.width/2)/M,(r.y+r.height/2)/M,r.width/M,0]);
}
export const picnic:Instance[]=[],parkTrees:Instance[]=[],shrubs:Instance[]=[];
for(const [x,z,w,d] of parks){
  benches.push([x+w*.25,z+d*.45,2.55,0],[x+w*.79,z+d*.55,2.55,Math.PI]);
  picnic.push([x+w*.7,z+d*.23,2.15,.15]);
  for(const [u,v,h] of [[.13,.2,9],[.44,.18,6],[.91,.22,10],[.18,.84,8],[.77,.82,7]] as const){
    const tx=x+w*u,tz=z+d*v;
    parkTrees.push([tx,tz,h,tx*.7]);
    for(let j=0;j<6;j++)shrubs.push([tx+Math.sin(j)*1.2,tz+Math.cos(j)*1.2,1.6+.43*Math.cos(tx+j),j]);
  }
}
export const shelters:Instance[]=[[43.5,41.7,3.45,Math.PI],[77.2,32.7,3.45,Math.PI],[-7,25,3.45,0],[35,67.8,3.45,0]];
export const waste:Instance[]=[[65.7,41.32,1.57,1.3],[38.2,40.7,1.6,0],[54,23,1.31,-.8],[74.8,33,1.42,1.6],
  [34.1,32.9,1.57,.18],[7.63,20,1.64,.1],[17,66,1.44,.17],[66,74,1.5,.32],[-8,24.5,1.51,1]];
export const chargers:Instance[]=[[69,36.3,5,-Math.PI/2],[16,24,4.75,0],[35,74,4.8,.1],[93.5,23,4.73,0]];
export const buses:Instance[]=[[36.45,38,9.5,1.55],[76.4,29.72,9.6,1.5],[36.8,-19.5,10,.06],[-12,27.6,9.4,-1.54]];
export const coupes:Instance[]=[[64.16,35.6,4.7,.36],[59.6,22.5,4.76,-.4],[36.4,30,4.84,1.65],
  [35,2,4.7,.11],[28,38.4,4.8,1.95],[92,28,4.68,1.9],[61,71,4.77,1.44],[-23,28.2,4.8,1.61]];
export const crosses=(x:number,z:number,[u,v,w,d]:Strip)=>x>u&&z>v&&x<u+w&&z<v+d;
export const isInside=(x:number,z:number)=>BUILDINGS.find(b=>x*M>b.x&&x*M<b.x+b.width&&z*M>b.y&&z*M<b.y+b.height);
export function surfaceHeight(x:number,z:number){
  if(pavement.some(r=>crosses(x,z,r)))return .115;
  for(const p of parks){
    if(!crosses(x,z,p))continue;
    const [u,v,w,d]=p;
    if(Math.abs(x-u-w*.5)<.84||Math.abs(z-v-d*.5)<.84)return .055;
  }
  return 0;
}
export function footprint(x:number,z:number,[cx,cz,,a]:Instance,width:number,length:number,margin=.205){
  const u=x-cx,v=z-cz,s=Math.sin(a),c=Math.cos(a);
  return Math.abs(u*c-v*s)<width*.5+margin&&Math.abs(u*s+v*c)<length*.5+margin;
}

export const haulers:Instance[]=[[68.7,25.5,6.55,1.17],[6,31,6.6,1.72],[-17,59,6.6,-.33],[45,85.4,6.6,1.8]];
export const bikes:Instance[]=[[55.96,41,2.25,.85],[55,21.55,2.36,.67],[42,71.8,2.28,1.25],[97,24,2.22,-.7]];
