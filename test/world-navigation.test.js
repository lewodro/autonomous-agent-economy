import test from 'node:test';
import assert from 'node:assert/strict';
import { navigationInput, navigationPath } from '../web/dist/world/navigation.js';
import { moveActor } from '../web/dist/world/movement.js';
import { collides, WALLS } from '../web/dist/world/map.js';

const actor = position => ({ id:'visitor',type:'human',name:'Visitor',position:{...position},facing:'down',movementState:'idle',spriteId:'visitor_ember',activity:'Exploring',recentWinner:false });

test('tap navigation takes a collision-safe route around solid world geometry',()=>{
  const start={x:450,y:372},requested={x:660,y:372};
  const path=navigationPath(start,requested,WALLS);
  assert.ok(path.length>1,'the fountain should require at least one intermediate waypoint');
  assert.ok(path.every(point=>!collides(point,WALLS)),'every waypoint must be walkable');
  const visitor=actor(start);
  for(let frame=0;frame<1_000&&path.length;frame++){
    moveActor(visitor,navigationInput(visitor.position,path,1/60),1/60,150,WALLS);
    assert.equal(collides(visitor.position,WALLS),false);
  }
  assert.equal(path.length,0,'the route should complete');
  assert.ok(Math.hypot(visitor.position.x-requested.x,visitor.position.y-requested.y)<=3);
});

test('tap navigation snaps blocked clicks to the nearest valid destination',()=>{
  const path=navigationPath({x:450,y:372},{x:550,y:372},WALLS);
  assert.ok(path.length>0);
  assert.equal(collides(path.at(-1),WALLS),false);
});

test('navigation input slows at the final waypoint instead of oscillating',()=>{
  const path=[{x:104,y:100}],position={x:100,y:100};
  const input=navigationInput(position,path,.1,150);
  assert.ok(input.x>0&&input.x<1);
  const visitor=actor(position);moveActor(visitor,input,.1,150,WALLS);
  assert.ok(Math.abs(visitor.position.x-104)<.001);
  assert.deepEqual(navigationInput(visitor.position,path,.1,150),{x:0,y:0,interact:false});
});
