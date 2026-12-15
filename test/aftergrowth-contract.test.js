import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {worldToScene,sceneToWorld,interpolateSnapshot} from '../web/dist/world/scene-projection.js';
import {externalBody} from '../web/dist/world/aftergrowth/external-body.js';
import {AGENT_APPEARANCES} from '../web/dist/world/agent-appearance.js';

test('3D coordinates round trip authoritative world positions without changing their axes',()=>{
  for(const p of [{x:772,y:500},{x:-2200,y:-2600},{x:4100,y:2900}]){
    const q=worldToScene(p,1.68);
    assert.equal(q.y,1.68);assert.deepEqual(sceneToWorld(q),p);
  }
});

test('snapshot interpolation converges inside visual obstacles and snaps after a long gap',()=>{
  const p={x:700,y:202},target={x:705,y:202};
  for(let i=0;i<100;i++)interpolateSnapshot(p,target,.3);
  assert.ok(Math.abs(p.x-target.x)<1e-8);
  interpolateSnapshot(p,{x:970,y:765},.1);
  assert.deepEqual(p,{x:970,y:765});
});

test('all eight authoritative archetypes produce distinct animated bodies and release resources',()=>{
  const shapes=new Set();
  for(const look of AGENT_APPEARANCES){
    const scene=new T.Group(),body=externalBody(scene,look.id);
    assert.equal(scene.children[0].name,'archetype:'+look.id);
    let triangles=0,disposed=0;const g=new Set(),materials=new Set();
    scene.traverse(o=>{if(o instanceof T.Mesh){triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;g.add(o.geometry);materials.add(o.material);}});
    shapes.add(look.frame+look.eyes+look.shoulders+look.emblem+look.antenna);
    assert.ok(triangles<3000,'bounded archetype geometry');
    for(const x of [...g,...materials])x.addEventListener('dispose',()=>disposed++);
    body.advance(.1,1,2);body.dispose();
    assert.equal(scene.children.length,0);assert.equal(disposed,g.size+materials.size);
  }
  assert.equal(shapes.size,8);
});
