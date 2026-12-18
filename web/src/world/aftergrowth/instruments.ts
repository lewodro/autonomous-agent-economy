import { BUILDINGS, FOUNTAIN, PATHS } from '../map.js';
import type { WorldFrame } from '../renderer.js';
import { parks, pavement } from './district.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import { WILDERNESS_AREAS } from './wilderness.js';

const amber='#ffd997',paper='#fff4cc';
const cardinal=['N','NE','E','SE','S','SW','W','NW'];
function canvas(id:string,w:number,h:number){
  const plot=document.getElementById(id) as HTMLCanvasElement;
  plot.width=w*2;plot.height=h*2;
  const c=plot.getContext('2d')!;
  c.scale(2,2);
  return c;
}

export function instruments(signal:AbortSignal){
  const dial=canvas('dial',360,39),scope=canvas('scope',190,126);
  const map=document.getElementById('world-minimap')!;
  const mode=document.getElementById('map-range')!;
  function changeMap(){
    const full=map.classList.toggle('atlas');
    mode.textContent=full?'LOCAL':'WORLD';
    mode.setAttribute('aria-pressed',String(full));
  }
  mode.addEventListener('click',changeMap,{signal});
  document.getElementById('world-canvas')!.addEventListener('keydown',e=>{
    if(e.code==='KeyM'&&!e.repeat){
      if(map.classList.contains('is-collapsed'))document.getElementById('minimap-toggle')!.click();
      else changeMap();
    }
  },{signal});
  let last=0;
  return (frame:WorldFrame,yaw:number)=>{
    if(frame.time-last<50)return;
    last=frame.time;
    const heading=-yaw*180/Math.PI;
    dial.clearRect(0,0,360,39);
    dial.font='bold 11px Plex,monospace';dial.textAlign='center';
    dial.shadowBlur=4;dial.shadowColor='#151005';
    for(let k=Math.floor(heading/5)-18;k<heading/5+19;k++){
      const x=180+(k*5-heading)*2;
      const major=k%9===0;
      dial.fillStyle=major?paper:amber;
      dial.fillRect(x,28,major?2:1,major?9:k%3===0?6:3);
      if(major)dial.fillText(cardinal[((k/9)%8+8)%8]!,x,20);
    }
    const p=frame.actors[0]!.position;
    if(frame.guide){
      const {target}=frame.guide;
      const theta=Math.atan2(target.x-p.x,p.y-target.y)+yaw;
      const x=180+Math.max(-166,Math.min(166,Math.atan2(Math.sin(theta),Math.cos(theta))*360/Math.PI));
      dial.save();dial.translate(x,30);dial.rotate(Math.PI/4);dial.fillStyle='#ffb04c';dial.fillRect(-4,-4,8,8);dial.restore();
    }
    if(map.classList.contains('is-collapsed')||map.classList.contains('atlas'))return;
    const c=scope;
    c.fillStyle='#15180f';c.fillRect(0,0,190,126);
    c.save();
    c.translate(95,63);c.scale(.19,.19);c.translate(-p.x,-p.y);
    c.fillStyle='#292a18';
    for(const a of PATHS)c.fillRect(a.x,a.y,a.width,a.height);
    c.fillStyle='#504327';
    for(const [x,z,w,d] of pavement)c.fillRect(x*M,z*M,w*M,d*M);
    c.fillStyle='#283a20';
    for(const [x,z,w,d] of parks)c.fillRect(x*M,z*M,w*M,d*M);
    // Woodland interiors read as soft olive pockets on the local map.
    c.fillStyle='rgba(128,138,72,.22)';
    for(const area of WILDERNESS_AREAS){c.beginPath();c.arc(area.x*M,area.z*M,area.radius*M*.82,0,2*Math.PI);c.fill();}
    c.lineWidth=4;c.strokeStyle='#c69857';c.fillStyle='#694c27';
    for(const b of BUILDINGS){
      c.fillRect(b.x,b.y,b.width,b.height);
      c.strokeRect(b.x,b.y,b.width,b.height);
    }
    c.strokeRect(882,685,176,128);
    c.beginPath();c.arc(FOUNTAIN.x+56,FOUNTAIN.y+32,33,0,2*Math.PI);c.stroke();
    for(const a of frame.actors.slice(1)){
      c.fillStyle=a.type==='human'?'#a6ebde':amber;
      c.beginPath();c.arc(a.position.x,a.position.y,10,0,2*Math.PI);c.fill();
    }
    c.restore();
    c.strokeStyle='#f7be6526';c.lineWidth=1;
    for(const r of [32,59]){c.beginPath();c.arc(95,63,r,0,2*Math.PI);c.stroke();}
    c.save();c.translate(95,63);c.rotate(-yaw);
    const beam=c.createRadialGradient(0,0,3,0,0,58);
    beam.addColorStop(0,'#ffcf6e66');beam.addColorStop(1,'#ffcf6e00');
    c.fillStyle=beam;c.beginPath();c.moveTo(0,0);c.lineTo(-54,-57);c.lineTo(54,-57);c.fill();
    c.beginPath();c.moveTo(0,-8);c.lineTo(5,6);c.lineTo(0,3);c.lineTo(-5,6);c.closePath();
    c.fillStyle=paper;c.fill();c.restore();
    c.fillStyle=amber;c.font='10px Plex, monospace';c.fillText('N',91,12);
    if(frame.guide){
      const {target}=frame.guide;
      const dx=(target.x-p.x)*.19,dy=(target.y-p.y)*.19;
      const s=Math.max(1,Math.abs(dx)/86,Math.abs(dy)/54);
      c.save();c.translate(95+dx/s,63+dy/s);c.rotate(Math.PI/4);
      c.strokeStyle=paper;c.lineWidth=1.2;c.strokeRect(-4,-4,8,8);c.fillRect(-2,-2,4,4);c.restore();
    }
  };
}
