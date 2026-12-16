import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { FLOOR_PLANS } from './buildings.js';
import type { Surfaces } from './city.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

type Room = (typeof FLOOR_PLANS)[number];
type Asset = 'terminal'|'sofa'|'library'|'cot'|'locker'|'provisions'|'angel'|'cafe-fern'|
  'city-cabbage'|'city-grapes'|'city-loaf';
type Placement = { x:number; y:number; z:number; yaw:number; w:number; h:number; d:number };
const iron=0x394447, black=0x19252a, ceramic=0xccc7aa, brass=0xac7846, ochre=0xffac50;
const tau=Math.PI*2;

// Detail geometry is shared by type. Keep only furniture near the visitor
// in the render list, while preserving silhouettes through open doors.
export function createInteriors(scene:THREE.Scene,Batch:typeof Surfaces,wall:THREE.Texture,ivy:Surfaces) {
  const atlas=document.createElement('canvas');
  atlas.width=1024; atlas.height=1024;
  const ctx=atlas.getContext('2d')!;
  // Remnants of the evacuation campaign, drawn into a single worn print atlas.
  const posters=[
    ['SHELTER','KEEP THE NORTH LINE CLEAR','#bc5c38'],
    ['RECLAIM','GROW WHAT WE LEAVE BEHIND','#537757'],
    ['ZERO','AFTER CURFEW STAY BELOW','#33727b'],
    ['RELAY','LISTEN FOR THE LAST CALL','#957647'],
  ] as const;
  posters.forEach(([title,sub,color],i)=>{
    ctx.save();
    ctx.translate(i%2*512,Math.floor(i/2)*512);
    ctx.beginPath();ctx.rect(0,0,512,512);ctx.clip();
    ctx.fillStyle='#d3c9a7';ctx.fillRect(0,0,512,512);
    ctx.fillStyle=color;ctx.fillRect(18,18,476,476);
    ctx.fillStyle='#dfdabe';
    ctx.beginPath();ctx.arc(181+i*36,220,120,0,tau);ctx.fill();
    for(let j=0;j<22;j++){
      const h=184+71*Math.cos(.57*j+i*2.712)+35*Math.sin(2.45*j);
      ctx.fillStyle='#1c2828';
      ctx.fillRect(18+j*21.6,370-h*.63,22,h*.62);
      for(let k=0;k<6;k++){
        ctx.fillStyle=Math.cos(k*2+j*3.96)>.45?'#f5c278':color;
        ctx.fillRect(21+j*21.6,376-h*.63+k*7,7,3);
      }
    }
    ctx.fillStyle='#1c2828';ctx.fillRect(18,355,476,139);
    ctx.fillStyle='#ddd9b2';ctx.font='900 98px Arial';ctx.fillText(title,35,439,433);
    ctx.font='bold 20px monospace';ctx.fillText(sub,39,475);
    ctx.fillText('CIVIL    /    0'+(i+1),34,54);
    for(let n=0;n<7200;n++){
      ctx.fillStyle=n%4===0?'#5e593881':'#f4efdb45';
      ctx.fillRect(Math.sin(752.19*n)*254+256,Math.cos(15.56*n)*254+256,1+n%3,2+n%7);
    }
    ctx.restore();
  });
  const prints=new THREE.CanvasTexture(atlas);
  prints.colorSpace=THREE.SRGBColorSpace;
  prints.anisotropy=4;
  const paper=new Batch(new THREE.MeshStandardMaterial({map:prints,roughness:.95}),4,false);
  const ao=document.createElement('canvas');ao.width=ao.height=128;
  const shade=ao.getContext('2d')!;
  const fade=shade.createRadialGradient(64,64,0,64,64,63);
  fade.addColorStop(0,'rgba(18,11,6,.87)');
  fade.addColorStop(.51,'rgba(14,9,5,.56)');
  fade.addColorStop(1,'rgba(17,12,10,0)');
  shade.fillStyle=fade;shade.fillRect(0,0,128,128);
  const contact=new Batch(new THREE.MeshBasicMaterial({
    map:new THREE.CanvasTexture(ao),transparent:true,depthWrite:false,
  }),4,false);
  const cast = new Batch(new THREE.MeshStandardMaterial({
    map:wall,vertexColors:true,metalness:.13,roughness:.62,
  }),2.2);
  const lights = new Batch(new THREE.MeshBasicMaterial({
    color:new THREE.Color(2.65,2.55,2.48),vertexColors:true,
  }),2,false);
  const box=cast.box.bind(cast);
  const glow=lights.box.bind(lights);
  const objects=new Map<string,Placement[]>();
  function asset(name:Asset,x:number,y:number,z:number,w:number,h:number,d:number,yaw:number){
    const file=['terminal','sofa','library','cot','locker'].includes(name)?'city-'+name:name;
    if(!objects.has(file))objects.set(file,[]);
    objects.get(file)!.push({x,y,z,w,h,d,yaw});
  }
  function loadDetails(){
    const loader=new GLTFLoader();
    for(const [name,positions] of objects){
      loader.load('/assets/aftergrowth/'+name+'.glb',({scene:source})=>{
        // The locker ships pointing east. Author every placement toward +Z.
        source.rotation.y-=name==='city-locker'?Math.PI/2:0;
        const bounds=new THREE.Box3().setFromObject(source);
        const center=bounds.getCenter(new THREE.Vector3());
        const size=bounds.getSize(new THREE.Vector3());
        source.position.sub(new THREE.Vector3(center.x,bounds.min.y,center.z));
        source.traverse(node=>{
          if(!(node instanceof THREE.Mesh))return;
          node.castShadow=node.receiveShadow=true;
          if(name==='cafe-fern'){
            node.material.side=THREE.DoubleSide;
            node.material.alphaTest=.45;
            node.material.transparent=false;
            node.material.color.setHex(0x76a45a);
          }
          if(name==='angel')node.material.color.setHex(0x86aaab);
        });
        for(const {x,y,z,w,h,d,yaw} of positions){
          const detail=new THREE.LOD();
          detail.position.set(x,y,z);
          detail.rotation.y=yaw;
          const group=new THREE.Group();
          group.scale.set(w/size.x,h/size.y,d/size.z);
          group.add(source.clone());
          detail.addLevel(group,0);
          detail.addLevel(new THREE.Group(),h>1.3?34:21,.08);
          scene.add(detail);
        }
      },undefined,()=>console.warn('Unable to load interior prop',name));
    }
  }

  function furnish({building,entry,facing,furniture,door}:Room,index:number,base:number,trim:number,accent:number){
    const w=building.width/M,d=building.height/M,x=entry.x/M,z=entry.y/M-facing*d/2;
    const low=base-.38, full=building.kind==='major';
    const rear=z-facing*(d/2-.397);
    for(const side of [-1,1]){
      const px=x+side*w*(full ? .276 : .302);
      const variant=(index+(side===1?2:0)+(building.custom?1:0))%4;
      const width=full?1.82:1.03, height=width*1.36;
      const py=(full?3.26:2.02)+.16*Math.cos(index*17+side*9);
      function corner(u:number,v:number):[number,number,number]{
        return [px+u*width*facing,py+v*height+side*u*.07,rear];
      }
      if(full||side===(index%2?1:-1))paper.quad([corner(-.5,-.5),corner(.5,-.5),corner(.5,.5),corner(-.5,.5)],
        0xffffff,[.001+.5*(variant%2),.501-.5*Math.floor(variant/2),.498,.498]);
      // Branches through the upper window frames, drifting onto the lintel.
      const gutter=x+side*(w/2-.63);
      for(let j=0;j<(full?4:2);j++){
        const depth=z+d*(.23*Math.sin(j*23+index));
        const tip=low-.5-(.6+Math.sin(.27*index+j)**2)*1.28;
        ivy.quad([[gutter-side*.36,tip,depth-.92],[gutter-side*.17,tip,depth+1.1],
          [gutter,low-.43,depth+.95],[gutter,low-.43,depth-.75]],0xb7c38c,[0,0,1,1]);
      }
      if(full){
        const beam=x+side*w*.155;
        box(beam,low*.5,rear+facing*.07,.27,low,.14,trim);
        glow(beam,low*.53,rear+facing*.149,.042,low*.83,.034,accent);
        box(px,low-.39,rear+facing*.24,2.41,.19,.45,iron);
        glow(px,low-.493,rear+facing*.33,1.91,.034,.17,accent);
      }
    }
    // Broken glass, receipts and leaf litter accumulate along one side.
    for(let i=0;i<27;i++){
      const a=index*7+i*12.3;
      const px=x+(index%2===0?1:-1)*w*(.2+.088*Math.cos(a));
      const pz=z+d*.368*Math.sin(i*1.47+index);
      const size=i%7===0 ? .18 : .056;
      box(px,.057+i*.00065,pz,size,.009,size*(1.09+.46*Math.cos(i)),
        [0x999d91,0x686246,0x9c7845,0xd1c6a2,0x8c6841][i%5]!,a);
    }
    // Sunken conduits and maintenance tracks beneath the suspended light grid.
    for(const sign of [-1,1]){
      const u=x+sign*(w/2-.48);
      box(u,low-.11,z,.37,.23,d-.87,iron);
      box(u-.19*sign,low-.32,z,.094,.1,d-.92,brass);
      box(x+w*.157*sign,.047,z,.033,.012,d-.82,trim);
      box(u,.21,z,.17,.36,d-.81,iron);
      const v=z+sign*(d/2-.48);
      if(sign!==facing)box(x,.21,v,w-.86,.32,.12,iron);
      // Split the toe board at the same opening used for collision.
      if(sign===facing){
        const cut=door/M;
        const sideWidth=(w-.86-cut)/2;
        for(const s of [-1,1])box(x+s*(cut+sideWidth)/2,.22,v,sideWidth,.33,.15,trim);
      }
    }
    const spans=full?4:2;
    for(let i=0;i<spans;i++){
      const v=z+d*((i+.5)/spans-.5);
      box(x,low-.12,v,w-.83,.26,.23,trim);
      for(const sign of [-1,1]){
        const u=x+sign*w*.226,span=w*.237;
        for(const m of [-1,1])box(u+m*span*.34,low-.34,v,.028,.51,.034,iron);
        box(u,low-.63,v,span,.11,.43,iron);
        if((index+i+sign+9)%6!==0){
          glow(u,low-.695,v,span*.92,.023,.24,sign===1?accent:0xffdb94);
        }
      }
    }
    if(building.name==='ARENA'){
      for(let i=0;i<48;i++){
        const a=i*tau/48,dx=Math.sin(a),dz=Math.cos(a);
        const color=i<24?0xff8459:0x4aeaff;
        box(x+4.28*dx,.061,z+4.28*dz,.55,.032,.33,iron,a);
        glow(x+4.28*dx,.084,z+4.28*dz,.5,.015,.052,color,a);
        if(i%4===0)box(x+4.28*dx,low-.69,z+4.28*dz,.056,1.26,.064,black,a);
        box(x+4.28*dx,low-1.27,z+4.28*dz,.57,.49,.47,black,a);
        glow(x+4.28*dx,low-1.51,z+4.28*dz,.5,.047,.46,color,a);
      }
    }
    for(const f of furniture){
      const px=(f.x+f.width/2)/M,pz=(f.y+f.height/2)/M;
      const fw=(f.turn%2?f.height:f.width)/M,fd=(f.turn%2?f.width:f.height)/M;
      const yaw=f.turn*tau/4,c=Math.cos(yaw),s=Math.sin(yaw);
      function part(u:number,y:number,v:number,sx:number,sy:number,sz:number,color:number,lit=false,bank=0) {
        (lit?glow:box)(px+c*u+s*v,y,pz-s*u+c*v,sx,sy,sz,color,yaw,bank);
      }
      function model(name:Asset,u:number,y:number,v:number,width:number,height:number,depth:number,twist=0){
        asset(name,px+c*u+s*v,y,pz-s*u+c*v,width,height,depth,yaw+twist);
      }
      const wx=f.width/M*.89+.3,wz=f.height/M*.88+.29;
      contact.quad([[px-wx,.044,pz+wz],[px+wx,.044,pz+wz],[px+wx,.044,pz-wz],[px-wx,.044,pz-wz]],
        0xffffff,[0,0,1,1]);
      part(0,.045,0,fw+.027,.014,fd+.025,0x33382f);
      switch(f.kind){
        case 'couch':
          model('sofa',0,.052,0,Math.min(fw,3.2),1.24,fd);break;
        case 'cot':
          model('cot',0,.052,0,fw,.98,fd);
          part(-fw*.32,.672,0,.54,.15,.79,ceramic,false,-.09);
          break;
        case 'library':
          model('library',0,.052,-fd*.13,fw,Math.min(low-.45,fw*1.27),fd*.63);
          break;
        case 'lockers': {
          const count=Math.max(1,Math.round(fw/1.76));
          for(let k=0;k<count;k++){
            model('locker',fw*((k+.5)/count-.5),.052,0,fw/count-.026,2.27,fd);
          }
          break;
        }
        case 'terminal':
          part(0,.16,0,fw,.21,fd,iron);
          part(0,.18,0,fw+.022,.044,fd+.041,accent,true);
          model('terminal',0,.277,0,fw,1.37,fd);
          // Cable looms drop from the back of each console to the plinth.
          for(let k=0;k<4;k++){
            part(fw*(.21+.023*k),.64,-fd*.25,.029,.74,.029,k===0?brass:iron,false,-.13);
          }
          break;
        case 'supply':
          model('provisions',0,.042,0,fw,Math.min(1.64,fw*.62),fd);break;
        case 'clock':
          part(0,1.43,-.11,fw,2.75,fd*.72,trim);
          for(let i=0;i<32;i++){
            const a=i*tau/32;
            part(.82*Math.sin(a),1.71+.82*Math.cos(a),fd*.31,.043,i%4===0 ? .18 : .073,.052,ochre,true,-a);
          }
          for(const a of [1.02,3.63]){
            part(.34*Math.sin(a),1.71+.34*Math.cos(a),fd*.33,.052,.69,.067,ceramic,true,-a);
          }
          break;
        case 'server':
        case 'archive':{
          const n=Math.max(1,Math.round(fw/.86)),width=fw/n;
          const tall=f.kind==='server';
          const rows=tall?12:6, h=rows*.217+.16;
          for(let j=0;j<n;j++){
            const u=width*(j-(n-1)/2);
            part(u,h/2,0,width-.018,h,fd,iron);
            for(let i=0;i<rows;i++){
              const y=.22+i*.217;
              const pull=!tall&&(index+i*2+j)%7===0 ? .18 : 0;
              part(u,y,fd/2+pull/2,width-.115,.197,.04+pull,tall?black:trim);
              if(tall){
                part(u-width*.29,y,fd/2+.029,.067,.029,.025,(i+j)%4===0?ochre:accent,true);
                part(u+width*.13,y,fd/2+.028,width*.35,.028,.03,iron);
              }else{
                part(u,y,fd/2+pull+.037,width*.27,.06,.04,ceramic);
                part(u,y-.051,fd/2+pull+.055,width*.21,.024,.062,black);
              }
            }
          }
          if(!tall)model('cafe-fern',.06,h,0,1.32,.84,.86);
          break;
        }
        case 'greenhouse':
          part(0,.36,0,fw,.63,fd,trim);
          part(0,.665,0,fw+.052,.097,fd+.05,iron);
          for(const sign of [-1,1]){
            part(sign*fw*.46,1.36,0,.065,2.16,.079,iron);
            model('cafe-fern',sign*fw*.19,.69,0,fw*.69,1.3,fd*1.2,.4*sign);
          }
          part(0,2.46,0,fw,.12,.48,iron);
          part(0,2.391,0,fw*.93,.02,.29,accent,true);
          break;
        case 'workbench':
        case 'produce':
          for(const a of [-1,1])for(const b of [-1,1])
            part(a*fw*.439,.46,b*fd*.4,.094,.84,.1,iron);
          part(0,.88,0,fw,.14,fd,brass);
          part(0,.23,0,fw,.058,fd,trim);
          if(f.kind==='produce'){
            model('city-cabbage',-fw*.29,.96,0,.48,.41,.39);
            model('city-grapes',.03,.96,0,.41,.27,.43);
            model('city-loaf',fw*.29,.96,0,.52,.24,.34,.25);
          }else{
            part(0,1.52,-fd*.42,fw,1.37,.083,iron);
            for(let i=0;i<6;i++){
              const u=(i-2.5)*fw*.134;
              part(u,1.44,-fd*.33,.11,.54,.085,i%2?brass:ceramic);
              part(u,1.61,-fd*.32,.19,.18,.13,trim);
            }
            part(0,2.24,-fd*.32,fw,.13,.32,trim);
            part(0,2.16,-fd*.31,fw*.82,.025,.18,ochre,true);
          }
          break;
        case 'cell':
          for(const side of [-1,1]){
            if(side<0)part(0,1.52,fd*.5*side,fw,3.05,.106,iron);
            part(side*fw*.49,1.52,0,.082,3.05,fd,iron);
          }
          for(let i=0;i<18;i++)part((i/17-.5)*fw,1.46,fd*.5,.071,2.83,.14,black);
          for(const h of [.29,1.1,2.93])part(0,h,fd*.5,fw,.105,.19,iron);
          part(fw*.21,1.19,fd*.5+.08,.28,.4,.14,trim);
          part(fw*.21,1.24,fd*.5+.16,.19,.071,.029,ochre,true);
          model('cot',0,.052,-fd*.22,2.32,.94,1.18);
          break;
        case 'safe':{
          const r=Math.min(.8,fw*.32);
          part(0,1.33,0,fw,2.59,fd,0x636663);
          part(0,1.33,fd*.5,fw-.16,2.35,.123,black);
          for(let i=0;i<22;i++){
            const a=tau*i/22;
            part(r*Math.sin(a),1.35+r*Math.cos(a),fd*.5+.1,r*.305,.13,.12,brass,false,-a);
            if(i%2===0)part(.79*r*Math.sin(a),1.35+.79*r*Math.cos(a),fd*.5+.12,.05,.07,.06,accent,true);
          }
          for(let i=0;i<3;i++)part(0,1.35,fd*.5+.19,.079,r*.86,.1,ceramic,false,i*tau/6);
          break;
        }
        case 'exhibit':{
          part(0,.32,0,fw,.56,fd,iron);
          part(0,.63,0,fw+.015,.052,fd+.06,accent,true);
          model('angel',0,.66,0,1.86,2.68,1.9);
          // Competition stations: three framed boards tied to the live Arena
          // pages by the nearby record terminal. Read-only displays.
          if(building.name==='RESEARCH HOUSE'||building.name==='ARENA'){
            part(0,.045,fd*.32,fw+.34,.02,fd*.2,iron);
            for(let station=-1;station<=1;station++){
              const u=station*fw*.3,v=fd*.32;
              part(u,.58,v,fw*.22,.5,.08,black);
              part(u,.58,v+.05,fw*.18,.36,.02,accent,true);
              for(let row=0;row<4;row++)part(u,.74-row*.09,v+.07,fw*.15,.022,.01,row%2?0xffdb94:0x7fc0b7,true);
              part(u,.32,v,fw*.1,.22,.06,iron);
            }
          }
          break;
        }
        case 'bleachers':
          for(let j=0;j<4;j++){
            const h=.48+j*.36,v=fd*(.375-j*.25);
            part(0,h/2,v,fw,h,fd/4,iron);
            for(let i=0;i<13;i++){
              const u=(i-6)*fw/13;
              part(u,h+.067,v,.74,.13,.53,trim);
              part(u,h+.28,v-.25,.74,.39,.07,trim);
            }
          }
          break;
      }
    }
  }
  return {furnish,finish(){cast.mount(scene);lights.mount(scene);paper.mount(scene);contact.mount(scene);loadDetails();}};
}
