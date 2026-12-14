import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {WORLD_AGENT_ROUTE} from '../service/world-agent-presence.js';
import {Gait,steps,floorSound,spatial} from '../web/dist/world/aftergrowth/audio.js';
import {CAFE,cityBlocked,followPatrol,relativeInput,wrecks,BODY_RADIUS,CITY_WALLS,Locomotion,safeCityPosition} from '../web/dist/world/aftergrowth/navigation.js';
import {moveActor} from '../web/dist/world/movement.js';
import {recordAt} from '../web/dist/world/aftergrowth/records.js';
import {FLOOR_PLANS} from '../web/dist/world/aftergrowth/buildings.js';
import {benches,lamps,scenicSeats} from '../web/dist/world/aftergrowth/district.js';
import {collides,LANDMARKS,FOUNTAIN} from '../web/dist/world/map.js';
import {WORLD_UNITS_PER_METER as M} from '../web/dist/world/scale.js';

test('first person movement preserves speed, facing and the interaction button',()=>{
  const input={x:0,y:-1,interact:true};
  const west=relativeInput(input,Math.PI/2);
  assert.equal(west.x,-1);
  assert.ok(Math.abs(west.y)<1e-6);
  assert.ok(west.interact);
  const diagonal=relativeInput({x:.3,y:.4,interact:false},1.3);
  assert.ok(Math.abs(Math.hypot(diagonal.x,diagonal.y)-.5)<1e-6);
});

test('walk through the café door, stop at the counter, and collide with wrecks',()=>{
  assert.ok(!collides(CAFE)&&!cityBlocked(CAFE));
  const player={position:{...CAFE}};
  for(let i=0;i<20;i++)moveActor(player,{x:0,y:-1},.1,54,CITY_WALLS,cityBlocked,BODY_RADIUS);
  assert.ok(player.position.y<CAFE.y-6*M);
  player.position={...CAFE};
  for(let i=0;i<18;i++)moveActor(player,{x:1,y:0},.1,100,CITY_WALLS,cityBlocked,BODY_RADIUS);
  assert.ok(player.position.x>CAFE.x&&player.position.x<=CAFE.x+1.3*M);
  for(const [x,z] of wrecks)assert.ok(cityBlocked({x:x*M,y:z*M}));
});

test('first person scenery leaves a route to plaza interactions and venue doors',()=>{
  const targets=LANDMARKS.filter(l=>['arena-door','plaza-fountain','quest-giver','plaza-table','archive','blockchain-house','south-market','treasury-house','compound-entrance','agent-agency','tutorial-sign'].includes(l.id));
  assert.equal(targets.length,11);
  for(const room of FLOOR_PLANS){
    targets.push({id:room.building.name,position:{x:room.entry.x,y:room.entry.y-30*room.facing},radius:12});
  }
  const step=8,queue=[CAFE],seen=new Set();
  for(let i=0;i<queue.length&&targets.length;i++){
    const p=queue[i];
    for(let j=targets.length-1;j>=0;j--){
      const {position,radius}=targets[j];
      if(Math.hypot(position.x-p.x,position.y-p.y)<=radius)targets.splice(j,1);
    }
    for(const [dx,dy] of [[step,0],[-step,0],[0,step],[0,-step]]){
      const q={x:p.x+dx,y:p.y+dy},key=q.x*10000+q.y;
      if(seen.has(key)||q.x< -850||q.x>2720||q.y< -960||q.y>1830)continue;
      seen.add(key);
      if(!cityBlocked(q)&&!collides(q,CITY_WALLS,BODY_RADIUS))queue.push(q);
    }
  }
  assert.deepEqual(targets.map(t=>t.id),[]);
});

test('browser entry resolves shared world modules and bundles Three locally',()=>{
  const src=readFileSync(new URL('../web/dist/world/aftergrowth/index.js',import.meta.url),'utf8');
  assert.doesNotMatch(src,/from\s*["'](?:three|.*node_modules\/|.*src\/world\/)/);
  assert.match(src,/\.\.\/map\.js/);
  assert.match(src,/\/assets\/aftergrowth\//);
});

test('round basin leaves room to walk the rim from every direction',()=>{
  const x=FOUNTAIN.x+FOUNTAIN.width/2,y=FOUNTAIN.y+FOUNTAIN.height/2;
  for(let i=0;i<64;i++){
    const at=r=>({x:x+M*r*Math.sin(i*Math.PI/32),y:y+M*r*Math.cos(i*Math.PI/32)});
    assert.equal(cityBlocked(at(2)),true);
    assert.equal(cityBlocked(at(2.45))||collides(at(2.45),CITY_WALLS,BODY_RADIUS),false);
    assert.deepEqual(safeCityPosition(at(2.45)),at(2.45));
  }
});

test('jump lands on furniture, then falls to the sidewalk without a double jump',()=>{
  const motion=new Locomotion(),[x,z]=benches[0],seat={x:x*M,y:z*M};
  motion.jump();
  for(let i=0;i<20;i++)motion.tick(CAFE,1/60);
  const v=motion.height;
  motion.jump();
  motion.tick(CAFE,.05);
  assert.ok(motion.height-v<.08&&motion.height> .9);
  assert.ok(!motion.blocked(seat));
  for(let i=0;i<50;i++)motion.tick(seat,1/60);
  assert.ok(motion.height>=.75);
  for(let i=0;i<50;i++)motion.tick(CAFE,1/60);
  assert.equal(motion.height,0);
  assert.ok(motion.blocked(seat));
});

test('all 22 entrance paths are clear from the street to the interior',()=>{
  assert.equal(FLOOR_PLANS.length,22);
  for(const {building,entry,facing} of FLOOR_PLANS){
    for(let d=-M;d<=4.5*M;d++){
      const p={x:entry.x,y:entry.y+facing*d};
      assert.ok(!cityBlocked(p)&&!collides(p,CITY_WALLS,BODY_RADIUS),building.name+' '+d);
    }
  }
  for(const lamp of lamps)assert.ok(cityBlocked(lamp));
  for(const seat of scenicSeats){
    const p={x:seat.x+seat.width/2,y:seat.y+seat.height/2};
    assert.ok(cityBlocked(p)&&!cityBlocked(p,1)&&!collides(p,CITY_WALLS,BODY_RADIUS));
  }
});

test('indoor saves stay indoors and all fixtures block entry',()=>{
  for(const room of FLOOR_PLANS){
    const p={x:room.entry.x,y:room.entry.y-room.facing*24};
    assert.deepEqual(safeCityPosition(p),p,room.building.name);
    for(const box of room.furniture)assert.ok(collides({x:box.x+box.width/2,y:box.y+box.height/2},CITY_WALLS,BODY_RADIUS));
  }
});

test('each room has a readable record that can be reached from the central aisle',()=>{
  assert.equal(recordAt(CAFE),undefined);
  for(const {building,entry,facing,furniture} of FLOOR_PLANS){
    const f=furniture[0];
    const p={x:entry.x,y:f.y+f.height/2+facing*(f.height/2+12)};
    assert.ok(!collides(p,CITY_WALLS,BODY_RADIUS)&&!cityBlocked(p),building.name);
    assert.equal(recordAt(p)?.room,building.name);
  }
});

test('every server patrol segment clears 3D walls, the café and street props',()=>{
  for(const [i,a] of WORLD_AGENT_ROUTE.entries()){
    const b=WORLD_AGENT_ROUTE[(i+1)%WORLD_AGENT_ROUTE.length];
    const steps=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y));
    for(let j=0;j<=steps;j++){
      const p={x:a.x+(b.x-a.x)*j/steps,y:a.y+(b.y-a.y)*j/steps};
      assert.ok(!cityBlocked(p)&&!collides(p,CITY_WALLS,6),'blocked patrol '+i+' at '+JSON.stringify(p));
    }
  }
});

test('a delayed agent update cannot interpolate through the wall of Research House',()=>{
  const p={x:690,y:202},target={x:824,y:202};
  followPatrol(p,target,.12);
  assert.deepEqual(p,target);
  followPatrol(p,{x:705,y:202},.9);
  assert.deepEqual(p,target);
  followPatrol(p,{x:824,y:210},.5);
  assert.equal(p.y,206);
});

test('audio follows the floor and turns with the listener',()=>{
  assert.equal(floorSound(CAFE),'step-tile');
  assert.equal(floorSound({x:824,y:202}),'step-tile');
  assert.equal(floorSound({x:970,y:615}),'step-road');
  assert.equal(floorSound({x:80*M,y:48*M}),'step-soil');
  assert.equal(floorSound({x:80*M,y:50*M}),'step-wood'); // Park bench
  assert.equal(floorSound({x:968,y:655}),'step-paving');
  const east={x:CAFE.x+M*4,y:CAFE.y};
  assert.deepEqual(spatial(CAFE,east,0),{pan:1,metres:4});
  assert.equal(spatial(CAFE,east,Math.PI).pan,-1);
});

test('footsteps alternate shoes and never repeat the previous take for a shoe',()=>{
  const gait=new Gait(),last=[-1,-1];
  for(let i=0;i<40;i++){
    const take=gait.sample((i%5)/5);
    assert.ok(take>=0&&take<6);
    assert.equal(take%2,i%2);
    assert.notEqual(take,last[i%2]);
    last[i%2]=take;
  }
  const credits=readFileSync(new URL('../assets/aftergrowth/credits.txt',import.meta.url),'utf8');
  for(const bank of steps){
    assert.ok(readFileSync(new URL('../assets/aftergrowth/'+bank+'.mp3',import.meta.url)).length>50000);
    assert.ok(credits.includes(bank));
  }
});

test('walk and sprint cadence use distance, with no contacts in flight, at rest or after a teleport',()=>{
  for(const fps of [30,60,144]){
    for(const [speed,expected] of [[54,19],[100,30]]){
      const gait=new Gait();
      let contacts=0;
      for(let frame=0;frame<=fps*10;frame++){
        const t=frame/fps;
        if(gait.advance({x:speed*t,y:0},t,true))contacts++;
      }
      assert.equal(contacts,expected);
      for(let i=1;i<=fps;i++)assert.equal(gait.advance({x:speed*10,y:0},10+i/fps,true),undefined);
      assert.equal(gait.advance({x:2000,y:0},11.04,true),undefined);
      for(let i=1;i<=fps;i++)assert.equal(gait.advance({x:2000+100*i/fps,y:0},11.04+i/fps,false),undefined);
    }
  }
});
