import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeInput, nearestInteraction } from '../web/dist/world/model.js';
import { moveActor, moveToward, followCamera, presenceObstacles } from '../web/dist/world/movement.js';
import { MAP, WORLD_BOUNDS, BUILDINGS, BUSHES, CAMPFIRES, CORE_BOUNDS, DUSKFALL_REQUIRED_LEVEL, EXPLORATION_PROBES, EXPLORATION_SITES, FLOWER_BEDS, FOUNTAIN, GROUND_DETAILS, GROUND_PROPS, MARKET_PROPS, NPC_WAYPOINTS, OUTER_LOOP, OUTER_VEGETATION, PATHS, PLAZA_BENCHES, PLAZA_BUNTING, PLAZA_COMPASS, PLAZA_FLOOR, PLAZA_LAMPS, PLAZA_PLANTERS, PLAZA_TOUR, PLAZA_URNS, QUEST_GIVER, ROCKS, TERRAIN_AREAS, VEGETATION_GROUPS, WORLD_SITE_CLEARANCE, WORLD_SITES, canPlaceBush, canPlaceFlower, canPlaceRock, canPlaceTree, isNaturalGround, safePosition, collides, LANDMARKS, TREES, ZONES } from '../web/dist/world/map.js';
import { FARM_ANCHORS } from '../service/world-farm.js';
import { RESOURCE_NODES } from '../service/world-economy.js';
import { AVATARS, parseSettings, SPRITES } from '../web/dist/world/sprites.js';
import { DEFAULT_APPEARANCE } from '../web/dist/world/appearance.js';
import { NpcController, npcSpawnPosition, selectPlazaAgents, MAX_PLAZA_AGENTS } from '../web/dist/world/npc.js';
import { HttpArenaGateway } from '../web/dist/world/gateway.js';
import { isActorNearVisitor } from '../web/dist/world/renderer.js';
import { DUSKFALL_OBSTACLES, DUSKFALL_POND, DUSKFALL_PROPS, DUSKFALL_SCENES, DUSKFALL_VERGE, inDuskfallVerge } from '../web/dist/world/duskfall.js';
const actor = position => ({ id:'visitor',type:'human',name:'Visitor',position,facing:'down',movementState:'idle',spriteId:'founder',activity:'Exploring',recentWinner:false });
test('world input normalizes diagonal speed and rejects nonfinite movement', () => {
  assert.equal(Math.hypot(...Object.values(normalizeInput(1,1)).slice(0,2)),1);
  assert.deepEqual(normalizeInput(NaN,Infinity),{x:0,y:0,interact:false});
});
test('movement slides at walls, cannot tunnel, and clamps suspended frame time', () => {
  const a=actor({x:FOUNTAIN.x-20,y:FOUNTAIN.y+18});moveActor(a,{x:1,y:1,interact:false},100);
  assert.ok(!collides(a.position));assert.ok(a.position.x<=FOUNTAIN.x-12);assert.ok(a.position.y>FOUNTAIN.y+18);
  const b=actor({...MAP.spawn});moveActor(b,{x:1,y:0,interact:false},10);
  assert.equal(b.position.x,MAP.spawn.x+15);
});
test('click-to-move walks to a target and stops there', () => {
  const visitor = actor({ ...MAP.spawn }), target = { x: MAP.spawn.x + 120, y: MAP.spawn.y };
  let reached = false;
  for (let step = 0; step < 100 && !reached; step++) reached = moveToward(visitor, target, .05);
  assert.equal(reached, true);
  assert.ok(Math.hypot(visitor.position.x - target.x, visitor.position.y - target.y) <= 6);
  assert.equal(visitor.movementState, 'idle');
});
test('visitor can pass ambient NPCs while keeping them in interaction range',()=>{
 const visitor=actor({x:100,y:100}),npc={...actor({x:140,y:100}),id:'npc-ember',type:'npc'};
 moveActor(visitor,{x:1,y:0,interact:false},.1,150);
 assert.ok(visitor.position.x>114,'ambient NPC presence cannot block visitor movement');
 assert.ok(Math.hypot(visitor.position.x-npc.position.x,visitor.position.y-npc.position.y)<=72,'NPC remains reachable for profile interaction');
 assert.equal(presenceObstacles([visitor,npc],npc).length,1,'NPC controllers use the same presence collision geometry');
});
test('invalid saved positions reset; interactions require spatial proximity', () => {
  for(const value of [null,{x:NaN,y:20},{x:200,y:200},{x:MAP.minX-1,y:100}])assert.deepEqual(safePosition(value),MAP.spawn);
  assert.deepEqual(safePosition({x:-1,y:100}),{x:-1,y:100});
  assert.equal(nearestInteraction(MAP.spawn,LANDMARKS),undefined);
  assert.equal(nearestInteraction({x:780,y:-540},LANDMARKS)?.id,'arena-door');
});
test('crowded interactions select the nearest actor deterministically',()=>{
  const targets=[
    {id:'far-agent',position:{x:149,y:100},radius:72,type:'agent',label:'Far'},
    {id:'near-agent',position:{x:118,y:100},radius:72,type:'agent',label:'Near'},
    {id:'same-b',position:{x:100,y:118},radius:72,type:'agent',label:'Same B'},
    {id:'same-a',position:{x:100,y:118},radius:72,type:'agent',label:'Same A'},
  ];
  assert.equal(nearestInteraction({x:100,y:100},targets)?.id,'near-agent');
  assert.equal(nearestInteraction({x:100,y:136},targets.slice(2))?.id,'same-a');
});
test('tree trunks are shared map obstacles rather than walk-through decoration',()=>{
 for(const tree of TREES)assert.equal(collides({x:tree.x+6,y:tree.y+38}),true,`tree at ${tree.x},${tree.y} should block its trunk`);
 const visitor=actor({x:90,y:158});moveActor(visitor,{x:-1,y:0,interact:false},.1);
 assert.ok(visitor.position.x>=84,'movement must stop before crossing the first trunk');assert.ok(!collides(visitor.position));
});
test('farm plots and resource nodes always sit beside a tree, never underneath one',()=>{
  const sites=[
    ...FARM_ANCHORS.map(anchor=>({id:`farm:${anchor.id}`,x:anchor.x,y:anchor.y})),
    ...RESOURCE_NODES.flatMap(node=>node.spawn_pool.map((position,index)=>({id:`${node.id}:${index}`,x:position.x,y:position.y}))),
  ];
  assert.deepEqual(new Set(WORLD_SITES.map(point=>`${point.x},${point.y}`)),new Set(sites.map(point=>`${point.x},${point.y}`)),'browser clearings mirror every server site');
  for(const site of sites){
    assert.ok(TREES.every(tree=>Math.hypot(tree.x-site.x,tree.y-site.y)>WORLD_SITE_CLEARANCE),`${site.id} keeps a canopy clearing`);
    assert.ok(TREES.some(tree=>Math.hypot(tree.x-site.x,tree.y-site.y)<=190),`${site.id} has a tree beside it`);
  }
  assert.ok(TREES.length>=80,'the outer world keeps a fuller tree line');
});
test('garden planting and campfire collision leave flower beds walkable',()=>{
  assert.ok(BUSHES.some(bush=>bush.solid));assert.ok(FLOWER_BEDS.length>=3);assert.ok(CAMPFIRES.length>=3);
  for(const bush of BUSHES.filter(item=>item.solid))assert.equal(collides({x:bush.x,y:bush.y}),true);
  for(const fire of CAMPFIRES)assert.equal(collides(fire),true);
  for(const bed of FLOWER_BEDS)assert.equal(collides({x:bed.x+bed.width/2,y:bed.y+bed.height/2}),false,'flowers should never seal a garden path');
});
test('terrain-aware decoration keeps trees and planting off every road surface',()=>{
  for(const tree of TREES)assert.equal(canPlaceTree(tree),true);
  for(const bush of BUSHES)assert.equal(canPlaceBush(bush),true);
  for(const bed of FLOWER_BEDS)assert.equal(canPlaceFlower({x:bed.x+bed.width/2,y:bed.y+bed.height/2}),true);
  for(const rock of ROCKS)assert.equal(canPlaceRock(rock),true);
  assert.equal(VEGETATION_GROUPS.length,17);assert.deepEqual(new Set(VEGETATION_GROUPS.map(group=>group.district)),new Set(['north','south','west','east']));
  assert.ok(new Set(TERRAIN_AREAS.map(area=>area.color)).size>=6,'biome patches keep the widened ring from one solid green');
  assert.ok(TREES.filter(tree=>tree.y<-200).length>=8,'the northern belt keeps its woodland');
  for(const tree of TREES)assert.equal(isNaturalGround({x:tree.x+6*(tree.scale||1),y:tree.y+38*(tree.scale||1)},28),true,'tree trunk needs green terrain clear of road and buildings');
});
test('east road connects the plaza, Agency door, and botanical trail at walkable centers',()=>{
  const paved=point=>PATHS.some(path=>point.x>=path.x&&point.x<path.x+path.width&&point.y>=path.y&&point.y<path.y+path.height);
  const route=[{x:1100,y:460},{x:1300,y:460},{x:1568,y:460},{x:1568,y:365},{x:1568,y:320},
    {x:1568,y:365},{x:1702,y:460},{x:1702,y:640},{x:1870,y:668},{x:1870,y:830}];
  for(const point of route){assert.ok(paved(point),`paved route at ${JSON.stringify(point)}`);assert.equal(collides(point),false,`open route at ${JSON.stringify(point)}`);}
  assert.ok(PATHS.some(path=>path.x===1152&&path.y===420&&path.width===592&&path.height===84));
  assert.ok(PATHS.some(path=>path.x===1526&&path.y===288&&path.width===84&&path.height===132));
  for(const [name,point] of Object.entries(EXPLORATION_PROBES))assert.equal(collides(point),false,`${name} browser probe must be walkable`);
});
test('plaza floor, fountain and furniture share one authored, walkable layout',()=>{
  assert.deepEqual(PLAZA_FLOOR,{x:392,y:300,width:760,height:560});
  assert.deepEqual(FOUNTAIN,{x:716,y:548,width:112,height:64});
  // The fountain is the world-spawn anchor: it sits at the exact centre of
  // the plaza floor, and Marlow keeps his established post north of it.
  const fountainCenter={x:FOUNTAIN.x+FOUNTAIN.width/2,y:FOUNTAIN.y+FOUNTAIN.height/2};
  assert.ok(Math.abs(fountainCenter.x-(PLAZA_FLOOR.x+PLAZA_FLOOR.width/2))<=2,'the fountain is horizontally centred in the plaza');
  assert.ok(Math.abs(fountainCenter.y-(PLAZA_FLOOR.y+PLAZA_FLOOR.height/2))<=2,'the fountain is vertically centred in the plaza');
  assert.deepEqual(QUEST_GIVER.position,{x:766,y:410},'Marlow keeps his established location');
  assert.deepEqual(PATHS[0],PLAZA_FLOOR,'the plaza path keeps the authored floor geometry');
  assert.equal(collides({x:FOUNTAIN.x+FOUNTAIN.width/2,y:FOUNTAIN.y+FOUNTAIN.height/2}),true,'the fountain basin blocks movement');
  const furniture=[
    ...PLAZA_LAMPS.map(({x,y})=>({id:`lamp ${x},${y}`,x,y,width:12,height:6,left:x-6,top:y-2})),
    ...PLAZA_BENCHES.map(({x,y,facing})=>({id:`bench ${x},${y}`,x,y,width:facing==='down'?22:28,height:12,left:x-(facing==='down'?11:14),top:y-4})),
    ...PLAZA_PLANTERS.map(({x,y,width,height})=>({id:`planter ${x},${y}`,x,y,width:width-4,height:height-6,left:x+2,top:y+6})),
    ...PLAZA_URNS.map(({x,y})=>({id:`urn ${x},${y}`,x,y,width:16,height:7,left:x-8,top:y+1})),
  ];
  for(const item of furniture){
    assert.equal(collides({x:item.left+item.width/2,y:item.top+item.height/2}),true,`${item.id} blocks only its physical base`);
  }
  for(let a=0;a<furniture.length;a++)for(let b=a+1;b<furniture.length;b++){
    const left=furniture[a],right=furniture[b];
    const overlaps=left.left<right.left+right.width&&left.left+left.width>right.left
      &&left.top<right.top+right.height&&left.top+left.height>right.top;
    assert.equal(overlaps,false,`${left.id} must not overlap ${right.id}`);
  }
  assert.ok(PLAZA_LAMPS.length>=4&&PLAZA_BENCHES.length>=3&&PLAZA_PLANTERS.length>=6,'the village keeps lamps, benches and planters');
  assert.ok(PLAZA_PLANTERS.filter(item=>item.y<PLAZA_FLOOR.y+PLAZA_FLOOR.height).length<=2,'large beds leave the central square open');
  assert.ok(PLAZA_URNS.filter(item=>item.y>1000).length>=3,'terracotta pots sit at Bazaar shopfronts');
  assert.equal(collides({x:820,y:334}),false,'a lamp lantern does not block movement above its small base');
  assert.equal(collides({x:550,y:1294}),false,'flowers above a terracotta pot do not block movement');
  assert.equal(collides(MAP.spawn),false,'the unchanged visitor spawn stays open');
  assert.ok(Math.hypot(MAP.spawn.x-(FOUNTAIN.x+56),MAP.spawn.y-(FOUNTAIN.y+32))>50,'arrival is beside, not on top of, the fountain');
  assert.ok(Math.hypot(QUEST_GIVER.position.x-(FOUNTAIN.x+56),QUEST_GIVER.position.y-(FOUNTAIN.y+32))<260,'Marlow remains near the relocated fountain');
  const fountain=LANDMARKS.find(landmark=>landmark.id==='plaza-fountain');
  assert.ok(fountain,'the fountain is an interactable landmark');
  assert.equal(fountain.prompt,'Inspect the fountain');
  assert.ok(Math.hypot(fountain.position.x-(FOUNTAIN.x+FOUNTAIN.width/2),fountain.position.y-(FOUNTAIN.y+FOUNTAIN.height/2))<80,'the prompt sits beside the fountain');
});
test('the pass gate arch is painted at its world site, never at the canvas origin',()=>{
  // Regression: the dark arch fills once used raw path coordinates, so a stray
  // black arch appeared in open grass at world (0,0) and Frostgate Pass lost
  // its own opening. The arch path must be translated by the site position.
  const root = fileURLToPath(new URL('../', import.meta.url));
  const renderer = readFileSync(root + 'web/dist/world/renderer.js', 'utf8');
  assert.ok(renderer.includes('moveTo(x - 18, y + 26)'), 'the outer arch starts at the site offset');
  assert.ok(renderer.includes('quadraticCurveTo(x, y - 54, x + 18, y - 24)'), 'the outer arch crown follows the site');
  assert.ok(renderer.includes('moveTo(x - 14, y + 26)'), 'the inner arch starts at the site offset');
  assert.ok(!renderer.includes('moveTo(-18, 26)'), 'no arch segment is left anchored to the canvas origin');
  for(const site of EXPLORATION_SITES.filter(site=>site.kind==='pass'&&!site.requiredLevel)){
    assert.ok(Number.isFinite(site.position.x)&&Number.isFinite(site.position.y),`${site.id} has a real world position`);
  }
});
test('plaza garlands and the inlaid compass stay on the authored floor',()=>{
  assert.deepEqual([...new Set(PLAZA_BUNTING.map(line=>line.tone))].sort(),[0,1,2]);
  for(const {from,to} of PLAZA_BUNTING){
    for(const point of [from,to]){
      assert.ok(point.x>=PLAZA_FLOOR.x&&point.x<=PLAZA_FLOOR.x+PLAZA_FLOOR.width);
      assert.ok(point.y>=PLAZA_FLOOR.y&&point.y<=PLAZA_FLOOR.y+PLAZA_FLOOR.height);
      assert.ok([[16,16],[-16,16],[16,-16],[-16,-16]].some(([dx,dy])=>!collides({x:point.x+dx,y:point.y+dy})),'garlands hang from reachable lamp posts');
    }
    assert.ok(Math.hypot(to.x-from.x,to.y-from.y)<500,'garlands stay short enough to read');
  }
  assert.ok(PLAZA_COMPASS.x>=PLAZA_FLOOR.x&&PLAZA_COMPASS.x<=PLAZA_FLOOR.x+PLAZA_FLOOR.width);
  assert.ok(PLAZA_COMPASS.y>=PLAZA_FLOOR.y&&PLAZA_COMPASS.y<=PLAZA_FLOOR.y+PLAZA_FLOOR.height);
  assert.equal(collides(PLAZA_COMPASS),false,'the compass is floor inlay, not an obstacle');
});
test('the first-steps tour is ordered, reachable and never points through stone',()=>{
  assert.deepEqual(PLAZA_TOUR.map(step=>step.id),['fountain','arena','bazaar']);
  assert.equal(new Set(PLAZA_TOUR.map(step=>step.notice)).size,PLAZA_TOUR.length);
  for(const step of PLAZA_TOUR){
    assert.ok(step.label.length>4&&step.radius>=40);
    const samples=[[0,0],[step.radius-2,0],[-step.radius+2,0],[0,step.radius-2],[0,-step.radius+2]];
    assert.ok(samples.some(([dx,dy])=>!collides({x:step.target.x+dx,y:step.target.y+dy})),`${step.id} has walkable ground inside its radius`);
  }
  assert.ok(PLAZA_TOUR.every(step=>Math.hypot(step.target.x-MAP.spawn.x,step.target.y-MAP.spawn.y)>step.radius),'the spawn does not auto-complete a step');
});
test('town art data is deterministic, varied, and keeps decorative texture non-authoritative',()=>{
  assert.equal(GROUND_DETAILS.length,260);assert.deepEqual(GROUND_DETAILS.slice(0,2),[
    {x:544,y:725,kind:'stone',tone:0},{x:-425,y:454,kind:'crack',tone:1},
  ]);
  assert.ok(PATHS.length>=20,'the west and south districts need connected streets');
  assert.equal(BUILDINGS.filter(building=>building.kind==='house').length,11);
  assert.equal(BUILDINGS.filter(building=>building.kind==='stall').length,5);
  assert.ok(new Set(BUILDINGS.filter(building=>building.kind==='stall').map(building=>building.roof)).size>=4);
  assert.ok(MARKET_PROPS.some(prop=>prop.kind==='well'));assert.ok(ZONES.market.height>=500);
  assert.ok(MARKET_PROPS.some(prop=>prop.kind==='sign'),'the original illustrated tutorial sign is preserved');
  assert.equal(MARKET_PROPS.some(prop=>prop.kind==='statue'),false,'the sign was not replaced by decoration');
  for(const detail of GROUND_DETAILS)assert.equal(Number.isFinite(detail.x)&&Number.isFinite(detail.y),true);
});
test('Agency and market landmarks are real reachable map locations',()=>{
  assert.deepEqual(LANDMARKS.filter(item=>['agent-agency','south-market'].includes(item.id)).map(item=>item.id),['agent-agency','south-market']);
  for(const building of BUILDINGS)assert.equal(collides({x:building.x+building.width/2,y:building.y+building.height/2}),true,`${building.name} should block movement`);
  for(const well of MARKET_PROPS.filter(prop=>prop.kind==='well'))assert.equal(collides(well),true);
  const sign=MARKET_PROPS.find(prop=>prop.kind==='sign');
  assert.ok(sign&&LANDMARKS.some(landmark=>landmark.id==='tutorial-sign'&&landmark.prompt==='Read the guide'),'the sign stays an interactive explainer');
  assert.equal(collides(sign),false,'the sign never blocked the south market path');
});
test('procedural outer ring adds deterministic woodland, camps, caves and ruins',()=>{
  assert.ok(OUTER_VEGETATION.trees.length>=60,'the outer woodland keeps a dense tree line');
  assert.ok(OUTER_VEGETATION.bushes.length>=120,'bushes fill the outer fringe');
  assert.ok(OUTER_VEGETATION.flowers.length>=30,'generated flower beds break up the forest floor');
  assert.ok(OUTER_VEGETATION.rocks.length>=60,'generated rocks add small landmarks');
  const caves=EXPLORATION_SITES.filter(site=>site.kind==='cave');
  assert.ok(caves.length>=4,'caves ring the expanded world');
  assert.equal(new Set(EXPLORATION_SITES.map(site=>site.id)).size,EXPLORATION_SITES.length);
  for(const site of EXPLORATION_SITES){
    assert.equal(collides(site.position),false,`${site.label} must stay walkable`);
    assert.ok(LANDMARKS.some(landmark=>landmark.id===site.id),`${site.label} must be discoverable`);
  }
  const outerCamps=CAMPFIRES.filter(fire=>fire.x<CORE_BOUNDS.minX||fire.x>CORE_BOUNDS.maxX||fire.y<CORE_BOUNDS.minY||fire.y>CORE_BOUNDS.maxY);
  assert.ok(outerCamps.length>=6,'outer camps provide rest points beyond the old edge');
});
test('all plaza interactions remain reachable from the visitor spawn',()=>{
 const step=8,start={x:Math.round(MAP.spawn.x/step),y:Math.round(MAP.spawn.y/step)};
 const seen=new Set([`${start.x},${start.y}`]),queue=[start];
 for(let index=0;index<queue.length;index++){
  const point=queue[index];
  for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const next={x:point.x+dx,y:point.y+dy},key=`${next.x},${next.y}`;
   if(!seen.has(key)&&!collides({x:next.x*step,y:next.y*step})){seen.add(key);queue.push(next);}
  }
 }
 for(const target of LANDMARKS){
  const reachable=[...seen].some(key=>{const [x,y]=key.split(',').map(Number);return Math.hypot(x*step-target.position.x,y*step-target.position.y)<=target.radius;});
  assert.equal(reachable,true,`${target.label} should be reachable from the visitor spawn`);
 }
});
test('camera remains inside the map',()=>{
  assert.deepEqual(followCamera({x:0,y:0},{x:-9999,y:-9999},600,400,100),{x:MAP.minX,y:MAP.minY});
  assert.deepEqual(followCamera({x:0,y:0},{x:9999,y:9999},600,400,100),{x:MAP.minX+MAP.width-600,y:MAP.minY+MAP.height-400});
});
test('the old edge is now walkable in all four directions while the new edge blocks',()=>{
  assert.equal(MAP.width*MAP.height,6300*5500);
  assert.ok(MAP.width*MAP.height>2*4800*3456,'the expanded world roughly doubles the old walkable area');
  for(const point of [{x:-200,y:600},{x:2020,y:600},{x:600,y:-200},{x:600,y:1400}])assert.equal(collides(point),false,`extension ${JSON.stringify(point)} should be walkable`);
  for(const point of [{x:WORLD_BOUNDS.minX-1,y:600},{x:WORLD_BOUNDS.maxX+1,y:600},{x:600,y:WORLD_BOUNDS.minY-1},{x:600,y:WORLD_BOUNDS.maxY+1}])assert.equal(collides(point),true,'the new edge should block movement');
});
test('avatar settings allow registered presets only and survive a JSON roundtrip',()=>{
  const settings=parseSettings({avatar:'mentor',position:MAP.spawn,muted:false});
  assert.equal(settings.appearance,null,'settings saved before the creator keep their preset sheet');
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(settings))),settings);
  assert.deepEqual(parseSettings(null).appearance,DEFAULT_APPEARANCE,'fresh visitors receive the starter kit appearance');
  assert.equal(parseSettings({appearance:{version:1,body:'body_tan',hair:'hair_bob_red',outfit:'outfit_tee_cream',accessory:null}}).appearance.body,'body_tan');
  assert.equal(parseSettings({appearance:{version:1,body:'../../secrets',hair:'hair_bob_red',outfit:'outfit_tee_cream',accessory:null}}).appearance,null,'unsafe saved layer IDs fall back to the preset sheet');
  assert.equal(parseSettings({avatar:'../../secrets'}).avatar,'visitor_starter');
  assert.equal(new Set(SPRITES.map(s=>s.id)).size,25);
  assert.deepEqual(SPRITES.filter(s=>s.id.startsWith('visitor_')).map(s=>s.id),['visitor_starter','visitor_ember','visitor_atlas','visitor_nova','visitor_echo']);
  assert.deepEqual(AVATARS,['visitor_starter','visitor_ember','visitor_atlas','visitor_nova','visitor_echo']);
  assert.ok(AVATARS.every(id=>SPRITES.find(sprite=>sprite.id===id)?.selectable===true));
  assert.ok(!AVATARS.some(id=>['founder','trader','explorer','mentor'].includes(id)));
  const animated=SPRITES.find(s=>s.id==='visitor_ember');assert.deepEqual(animated.animations.walk_up,[9,10,11]);
});
test('NPC controller moves presence without changing strategy or economic fields',()=>{
  const npc={...actor({x:430,y:470}),type:'npc',balance:123,strategy:'test'};
  const control=new NpcController(0);for(let i=0;i<600;i++)control.update(npc,1/60);
  assert.equal(npc.balance,123);assert.equal(npc.strategy,'test');assert.ok(!collides(npc.position));
  assert.notDeepEqual(npc.position,{x:430,y:470});
});
test('NPC attention pauses movement, talks once, cools down and resumes wandering',()=>{
  const npc={...actor(npcSpawnPosition(0)),type:'npc'},control=new NpcController(0);
  assert.equal(control.offerThought(1),true);control.update(npc,.1);assert.equal(npc.activityState,'attention');assert.equal(npc.movementState,'idle');
  control.beginTalking();control.update(npc,.1);assert.equal(npc.activityState,'talking');
  for(let step=0;step<100;step++)control.update(npc,.1);
  assert.ok(['idle','wander'].includes(npc.activityState));
  for(let step=0;step<300&&npc.position.x===npcSpawnPosition(0).x&&npc.position.y===npcSpawnPosition(0).y;step++)control.update(npc,.1);
  assert.notDeepEqual(npc.position,npcSpawnPosition(0),'the NPC should resume a randomized route after its bounded cooldown');
});

test('canonical NPC identities choose independent seeded routes and pauses',()=>{
 const first={...actor(npcSpawnPosition(0)),id:'npc-founder',type:'npc'};
 const second={...actor(npcSpawnPosition(1)),id:'npc-analyst',type:'npc'};
 const founder=new NpcController(0,false,{id:'founder',strategy:'aggressive'});
 const analyst=new NpcController(1,false,{id:'analyst',strategy:'analyst'});
 const samples=[];
 for(let step=0;step<1200;step++){
  founder.update(first,1/30,[first,second]);analyst.update(second,1/30,[first,second]);
  if(step%120===0)samples.push(`${Math.round(first.position.x)},${Math.round(first.position.y)}:${Math.round(second.position.x)},${Math.round(second.position.y)}`);
 }
 assert.ok(new Set(samples).size>3,'agents should continue choosing new destinations');
 assert.notDeepEqual(first.position,second.position,'different identities should not converge on one patrol line');
 assert.ok(Math.hypot(first.position.x-second.position.x,first.position.y-second.position.y)>32,'independent routes should remain visibly separated');
});
test('canonical NPC route reaches all new districts without crossing collision',()=>{
  assert.ok(NPC_WAYPOINTS.every(point=>!collides(point)),'every route destination must be walkable');
  const npc={...actor(npcSpawnPosition(0)),type:'npc'},control=new NpcController(0,false,{id:'agent-0'});
  const visited={west:false,east:false,north:false,south:false,garden:false};
  // The collision-safe route adds intermediate corner points around buildings,
  // so give the random-walking NPC enough simulated time to cover every district.
  for(let frame=0;frame<20000;frame++){
    control.update(npc,.1);assert.equal(collides(npc.position),false);
    visited.west ||=npc.position.x<-300;visited.east ||=npc.position.x>2200;
    visited.north ||=npc.position.y<-200;visited.south ||=npc.position.y>1300;
    visited.garden ||=npc.position.x>1700&&npc.position.x<2100&&npc.position.y>700&&npc.position.y<900;
  }
  assert.deepEqual(visited,{west:true,east:true,north:true,south:true,garden:true});
});
test('plaza keeps six visitors, excludes fighters and reserves space for finishers',()=>{
 const profiles=Array.from({length:20},(_,index)=>({id:`agent-${index}`,arenaStatus:index<2?'finished':index<6?'fighting':'queued'}));
 const selected=selectPlazaAgents(profiles,['agent-10','agent-11']);
 assert.equal(selected.length,MAX_PLAZA_AGENTS);
 assert.deepEqual(selected.slice(0,2).map(profile=>profile.id),['agent-0','agent-1']);
 assert.ok(selected.every(profile=>profile.arenaStatus!=='fighting'));
 assert.ok(selected.some(profile=>profile.id==='agent-10'),'existing plaza visitors should keep their place');
});
test('all twenty current agent profiles have safe, separated world spawn positions',()=>{
 const positions=Array.from({length:20},(_,index)=>npcSpawnPosition(index));
 assert.ok(positions.every(position=>!collides(position)));
 for(let i=0;i<positions.length;i++){
  assert.ok(Math.hypot(positions[i].x-MAP.spawn.x,positions[i].y-MAP.spawn.y)>=80);
  for(let j=i+1;j<positions.length;j++)assert.ok(Math.hypot(positions[i].x-positions[j].x,positions[i].y-positions[j].y)>=60);
 }
});
test('finished agent exits the Arena, studies the result, then returns to the plaza',()=>{
 const start=npcSpawnPosition(0),npc={...actor(start),type:'npc',activity:'Leaving the Arena'},control=new NpcController(0,true);
 assert.equal(collides(start),false);let studied=false;
 for(let frame=0;frame<400;frame++){
  const before={...npc.position};control.update(npc,.1);
  assert.equal(collides(npc.position),false);
  if(npc.activity==='Studying the last match')studied=true;
  if(Math.hypot(npc.position.x-before.x, npc.position.y-before.y)>0)assert.notEqual(npc.activity,'Fighting');
 }
 assert.equal(studied,true,'the returned agent should have a short study state');
 assert.ok(npc.activityState==='idle'||npc.activityState==='wander','the agent should resume plaza behavior');
});
test('renderer name visibility tolerates NPC-only presence snapshots',()=>{
 const visitor=actor({x:10,y:20}),nearby={...actor({x:100,y:20}),type:'npc'},distant={...actor({x:500,y:20}),type:'npc'};
 assert.equal(isActorNearVisitor(nearby,visitor),true);
 assert.equal(isActorNearVisitor(distant,visitor),false);
 assert.equal(isActorNearVisitor(nearby,undefined),false);
 assert.equal(isActorNearVisitor(visitor,undefined),true);
});
test('arena gateway derives relative room routes and rejects invalid game/slot combinations',()=>{
 const gateway=new HttpArenaGateway();
 assert.equal(gateway.watchMatch({game:'rps',id:'rps-1',url:'https://untrusted.example'}),'/arena/rps/rps-1');
 assert.equal(gateway.watchMatch({game:'tictactoe',id:'ttt-2'}),'/arena/tictactoe/ttt-2');
 for(const room of [{game:'rps',id:'ttt-1'},{game:'tictactoe',id:'../secret'},{game:'chess',id:'rps-1'}])assert.throws(()=>gateway.watchMatch(room),/Unsupported/);
});

test('remote wilderness districts span the doubled map without one oversized canvas', () => {
  const remote = [
    'shattered-ridge', 'rift-monolith', 'old-quarry', 'echo-cave', 'lantern-grove',
    'frostgate-pass', 'starfall-circle', 'ember-shrine', 'hollow-arch', 'duskfall-gate',
  ];
  for (const id of remote) {
    const site = EXPLORATION_SITES.find(value => value.id === id);
    assert.ok(site, `${id} exists`);
    assert.ok(Math.hypot(site.position.x - MAP.spawn.x, site.position.y - MAP.spawn.y) > 1400, `${id} is remote`);
    assert.equal(collides(site.position), false, `${id} entrance is walkable`);
    assert.ok(PATHS.some(path => site.position.x >= path.x - site.radius && site.position.x <= path.x + path.width + site.radius
      && site.position.y >= path.y - site.radius && site.position.y <= path.y + path.height + site.radius), `${id} has a connecting trail`);
  }
  assert.equal(MAP.width * MAP.height, 6300 * 5500, 'the expanded world area is intentional');
  assert.ok(MAP.width * MAP.height > 2 * 4800 * 3456, 'the expansion roughly doubles the old area');
});

test('the southern darklands gate is a sealed level-12 threshold with a clear approach', () => {
  const gate = EXPLORATION_SITES.find(site => site.id === 'duskfall-gate');
  assert.ok(gate, 'Duskfall Gate exists');
  assert.equal(gate.kind, 'pass');
  assert.equal(gate.requiredLevel, DUSKFALL_REQUIRED_LEVEL);
  assert.equal(DUSKFALL_REQUIRED_LEVEL, 12, 'the darklands sit in the 10-15 level band');
  assert.ok(gate.position.y > OUTER_LOOP.bottom, 'the gate sits south of the outer loop');
  assert.equal(collides(gate.position), false, 'the gate threshold stays walkable');
  assert.equal(LANDMARKS.find(landmark => landmark.id === gate.id)?.prompt, 'Inspect the sealed gate');
  assert.ok(PATHS.some(path => gate.position.x >= path.x - gate.radius && gate.position.x <= path.x + path.width + gate.radius
    && gate.position.y >= path.y - gate.radius && gate.position.y <= path.y + path.height + gate.radius), 'the gate keeps a connecting trail');
  assert.equal(EXPLORATION_PROBES.duskfall.x, gate.position.x);
  assert.equal(EXPLORATION_PROBES.duskfall.y, gate.position.y);
  // The shared placement rules keep the threshold itself free of scenery.
  for (const tree of TREES) assert.ok(Math.hypot(tree.x - gate.position.x, tree.y - gate.position.y) > gate.radius + 30);
  for (const rock of ROCKS) assert.ok(Math.hypot(rock.x - gate.position.x, rock.y - gate.position.y) > gate.radius + 30);
});

test('Duskfall has authored scenes, real solid architecture, and an open central approach', () => {
  assert.equal(DUSKFALL_SCENES.length, 6);
  for(const scene of DUSKFALL_SCENES)assert.equal(collides(scene.center),false,`${scene.title} has a walkable viewing point`);
  assert.ok(new Set(DUSKFALL_PROPS.map(prop => prop.kind)).size >= 16, 'the regional sprite vocabulary is reusable');
  assert.ok(DUSKFALL_PROPS.every(inDuskfallVerge), 'authored props stay in the verge');
  assert.ok(TREES.every(tree => !inDuskfallVerge(tree)), 'random woodland gives authored scenes space');
  assert.ok(ROCKS.every(rock => !inDuskfallVerge(rock)));
  assert.ok(BUSHES.every(bush => !inDuskfallVerge(bush)));
  assert.ok(FLOWER_BEDS.every(bed => !inDuskfallVerge({x:bed.x+bed.width/2,y:bed.y+bed.height/2})));
  assert.ok(GROUND_PROPS.every(prop => !inDuskfallVerge(prop)), 'generated scenery leaves Duskfall compositions intact');
  assert.ok(DUSKFALL_VERGE.y > OUTER_LOOP.bottom);
  assert.ok(DUSKFALL_OBSTACLES.every(rect => collides({x:rect.x+rect.width/2,y:rect.y+rect.height/2})));
  assert.ok(collides({x:DUSKFALL_POND.x+50,y:DUSKFALL_POND.y+50}), 'water blocks foot movement');
  assert.ok(collides({x:300,y:2699}), 'the iron gate really blocks passage');
  for(let y=2050;y<=2660;y+=20)assert.equal(collides({x:300,y}),false,`central road remains walkable at y=${y}`);
  for(const point of [{x:-130,y:2310},{x:470,y:2330},{x:300,y:2660},{x:550,y:2600}]){
    assert.equal(collides(point),false,`scene entrance ${JSON.stringify(point)} stays open`);
  }
  const grid={left:-350,top:2100,step:20,width:53,height:38};
  const key=(x,y)=>`${x},${y}`;
  const reachable=new Set([key(33,0)]),queue=[[33,0]];
  for(let index=0;index<queue.length;index++){
    const [cx,cy]=queue[index];
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const nx=cx+dx,ny=cy+dy,token=key(nx,ny);
      if(nx<0||ny<0||nx>=grid.width||ny>=grid.height||reachable.has(token))continue;
      if(collides({x:grid.left+nx*grid.step,y:grid.top+ny*grid.step}))continue;
      reachable.add(token);queue.push([nx,ny]);
    }
  }
  for(const scene of DUSKFALL_SCENES){
    const sx=Math.round((scene.center.x-grid.left)/grid.step),sy=Math.round((scene.center.y-grid.top)/grid.step);
    assert.ok(reachable.has(key(sx,sy)),`${scene.title} can be reached on foot from the main approach`);
  }
  assert.equal(reachable.has(key(33,33)),false,'the barred courtyard remains inaccessible');
  const actorAt=actor({x:300,y:2640});
  moveActor(actorAt,{x:0,y:1,interact:false},1);
  assert.ok(actorAt.position.y<2680,'keyboard and joystick movement stop at the barred gate');
  const clicker=actor({x:300,y:2600});
  for(let n=0;n<80;n++)moveToward(clicker,{x:300,y:2720},.05);
  assert.ok(clicker.position.y<2680,'click-to-move cannot tunnel through the gate');
});

test('outer loop pushes toward the map edges and every landmark keeps a connecting trail', () => {
  assert.ok(OUTER_LOOP.left < CORE_BOUNDS.minX - 200, 'the western loop opens a real wilderness band');
  assert.ok(OUTER_LOOP.right > CORE_BOUNDS.maxX + 200, 'the eastern loop opens a real wilderness band');
  assert.ok(OUTER_LOOP.top < CORE_BOUNDS.minY - 200, 'the northern loop opens a real wilderness band');
  assert.ok(OUTER_LOOP.bottom > CORE_BOUNDS.maxY + 200, 'the southern loop opens a real wilderness band');
  assert.ok(OUTER_LOOP.left > WORLD_BOUNDS.minX && OUTER_LOOP.right < WORLD_BOUNDS.maxX);
  assert.ok(OUTER_LOOP.top > WORLD_BOUNDS.minY && OUTER_LOOP.bottom < WORLD_BOUNDS.maxY);
  for (const site of EXPLORATION_SITES.filter(site => !site.hidden)) {
    assert.ok(PATHS.some(path => site.position.x >= path.x - site.radius && site.position.x <= path.x + path.width + site.radius
      && site.position.y >= path.y - site.radius && site.position.y <= path.y + path.height + site.radius), `${site.id} must connect to the trail network`);
  }
});

test('overworld grass keeps the authored plaza palette with cohesive outer tints', () => {
  const rgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const colors = new Set(TERRAIN_AREAS.map(area => area.color));
  assert.ok(colors.size >= 6, 'the authored and wilderness patches still use several close greens');
  for (const area of TERRAIN_AREAS) {
    const [red, green, blue] = rgb(area.color);
    assert.ok(green > red + 8 && green >= blue - 4, `${area.color} reads as grass, not grey tundra`);
    assert.ok(Math.max(red, green, blue) <= 110 && Math.min(red, green, blue) >= 35, `${area.color} stays in the authored grass range`);
  }
  // The original hand-authored central colours are the plaza reference and
  // must survive the renderer's broader world-space tint field.
  for (const reference of ['#34513f', '#355240', '#35513e', '#2d4c39', '#3d6047']) {
    assert.ok(colors.has(reference), `${reference} keeps the original plaza grass character`);
  }
});

test('outskirts grass tone varies gradually instead of in rectangular bands', async () => {
  const { grassTone } = await import('../web/dist/world/renderer.js');
  const toneAt = (x, y) => grassTone(x, y, Math.abs(Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0);
  const probes = [];
  for (let x = -1800; x <= 3600; x += 320) probes.push([x, -1400]);
  for (let y = -2200; y <= 2500; y += 320) probes.push([2600, y]);
  for (let x = -1500; x <= 1200; x += 320) probes.push([x, 2300]);
  let worst = 0;
  for (const [x, y] of probes) {
    worst = Math.max(worst, Math.abs(toneAt(x + 32, y) - toneAt(x, y)), Math.abs(toneAt(x, y + 32) - toneAt(x, y)));
  }
  assert.ok(worst <= 1.5, `neighbouring tiles keep close tones (worst step ${worst.toFixed(2)})`);
});

test('the band north of the Agent House never returns to a high-contrast checkerboard', async () => {
  const { grassTone } = await import('../web/dist/world/renderer.js');
  const toneAt = (x, y) => grassTone(x, y, Math.abs(Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0);
  let worst = 0, low = 9, high = -9;
  for (let y = -400; y <= 100; y += 32) {
    for (let x = 140; x <= 360; x += 32) {
      const value = toneAt(x, y);
      low = Math.min(low, value); high = Math.max(high, value);
      worst = Math.max(worst, Math.abs(toneAt(x + 32, y) - value), Math.abs(toneAt(x, y + 32) - value));
    }
  }
  assert.ok(worst <= 1.2, `neighbouring tiles stay close in tone (worst step ${worst.toFixed(2)})`);
  assert.ok(high - low <= 2, `the whole band keeps a narrow tone range (spread ${(high - low).toFixed(2)})`);
});
