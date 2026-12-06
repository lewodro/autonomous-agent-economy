import test from 'node:test';
import assert from 'node:assert/strict';
import {
  safeReturnPosition, buildReturnLocation, saveReturnLocation, loadReturnLocation, clearReturnLocation,
  RETURN_STORAGE_KEY, RETURN_REGION, returnFacing,
} from '../web/dist/world/return-location.js';
import { MAP, WALLS, collides } from '../web/dist/world/map.js';

const ENTRANCE={x:100,y:100};

test('safeReturnPosition returns a collision-free spot outside the trigger, not inside it',()=>{
  const p=safeReturnPosition({entrance:ENTRANCE,avoidRadius:72});
  assert.equal(collides(p),false,'result must not be inside a wall');
  assert.ok(Math.hypot(p.x-ENTRANCE.x,p.y-ENTRANCE.y)>=72,'result must be outside the entrance trigger');
  assert.ok(Math.hypot(p.x-MAP.spawn.x,p.y-MAP.spawn.y)<2000,'should stay near the entrance, not jump to plaza');
});

test('safeReturnPosition prefers a safe exact origin',()=>{
  const preferred={x:MAP.spawn.x,y:MAP.spawn.y};
  assert.deepEqual(safeReturnPosition({preferred,entrance:ENTRANCE,avoidRadius:72}),preferred);
});

test('safeReturnPosition rejects a preferred point that is inside a wall',()=>{
  const wall=WALLS.find(w=>w.width>=8&&w.height>=8);
  const inside={x:wall.x+wall.width/2,y:wall.y+wall.height/2};
  assert.equal(collides(inside),true);
  const p=safeReturnPosition({preferred:inside,entrance:ENTRANCE});
  assert.equal(collides(p),false);
  assert.notDeepEqual(p,inside);
});

test('safeReturnPosition never uses plaza/arbitrary default when a valid entrance exists',()=>{
  const p=safeReturnPosition({entrance:ENTRANCE,avoidRadius:72,fallback:{x:-99999,y:-99999}});
  assert.equal(collides(p),false);
  assert.ok(Math.hypot(p.x-ENTRANCE.x,p.y-ENTRANCE.y)<300,'fallback outside trigger near entrance wins');
});

test('buildReturnLocation records region, entrance id, return url, safe position and facing',()=>{
  const loc=buildReturnLocation({entranceId:'treasury-house',entrance:ENTRANCE,originRegion:'city',avoidRadius:72,outward:'down'});
  assert.equal(loc.region,RETURN_REGION);
  assert.equal(loc.originRegion,'city');
  assert.equal(loc.entranceId,'treasury-house');
  assert.equal(loc.returnUrl,'/world?return=treasury-house');
  assert.equal(collides(loc.position),false);
  assert.ok(Math.hypot(loc.position.x-ENTRANCE.x,loc.position.y-ENTRANCE.y)>=72);
  assert.equal(loc.facing,'down');
});

test('returnFacing maps opposite facing with a sensible default',()=>{
  assert.equal(returnFacing(undefined,'down'),'down');
  assert.equal(returnFacing('down'),'up');
  assert.equal(returnFacing(),'down');
});

test('return location round-trips through storage and clears',()=>{
  const store=new Map();
  const sessionStorageShim={getItem:(k)=>store.get(k)??null,setItem:(k,v)=>{store.set(k,String(v));},removeItem:(k)=>{store.delete(k);}};
  const had=globalThis.sessionStorage;
  // @ts-expect-error test shim
  globalThis.sessionStorage=sessionStorageShim;
  try{
    const loc=buildReturnLocation({entranceId:'frostgate-pass',entrance:{x:576,y:-2320},originRegion:'city',avoidRadius:94,outward:'down'});
    saveReturnLocation(loc);
    assert.ok(store.has(RETURN_STORAGE_KEY),'written under the shared key');
    assert.deepEqual(loadReturnLocation(RETURN_REGION),loc);
    assert.equal(loadReturnLocation('snow'),null,'region filter');
    clearReturnLocation();
    assert.equal(loadReturnLocation(),null);
  }finally{
    // @ts-expect-error restore
    globalThis.sessionStorage=had;
  }
});
