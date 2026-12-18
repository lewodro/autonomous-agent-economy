import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { EQUIPMENT_IDS } from '../src/world-equipment.js';
import {
  HeldItem, ITEM_MODEL_IDS, createItemModel, disposeItemModel,
} from '../web/dist/world/aftergrowth/items.js';

const RESOURCE_IDS = ['wheat', 'carrot', 'pumpkin'];

test('every existing equipment id and farm resource has a 3D model', () => {
  for (const id of [...EQUIPMENT_IDS, ...RESOURCE_IDS]) {
    assert.ok(ITEM_MODEL_IDS.includes(id), `${id} is modelled`);
    const model = createItemModel(id);
    assert.ok(model, `${id} builds`);
    assert.equal(model.userData.itemId, id);
    assert.equal(model.name, `item:${id}`);
    let meshes = 0, vertices = 0;
    model.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      meshes += 1;
      vertices += node.geometry.attributes.position.count;
      assert.equal(node.castShadow, false, 'view models never cast world shadows');
      assert.equal(node.receiveShadow, false);
    });
    assert.ok(meshes >= 2, `${id} has real geometry, not one flat card`);
    assert.ok(vertices > 0 && vertices < 5_000, `${id} stays a low-poly view model (${vertices} vertices)`);
    const box = new T.Box3().setFromObject(model);
    assert.equal(box.isEmpty(), false, `${id} has finite bounds`);
    for (const value of [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z]) assert.ok(Number.isFinite(value));
    // A held pose is optional but, when present, must be plain numbers.
    const pose = model.userData.held;
    if (pose) {
      for (const key of ['position', 'rotation']) if (pose[key]) assert.ok(pose[key].every(Number.isFinite), `${id} ${key} is numeric`);
      if (pose.scale !== undefined) assert.ok(Number.isFinite(pose.scale));
    }
    disposeItemModel(model);
  }
});

test('unknown ids build nothing and disposal detaches the model', () => {
  assert.equal(createItemModel('not_an_item'), null);
  assert.equal(createItemModel(null), null);
  const parent = new T.Group();
  const model = createItemModel('wooden_sword');
  parent.add(model);
  assert.equal(parent.children.length, 1);
  disposeItemModel(model);
  assert.equal(parent.children.length, 0);
  disposeItemModel(null);
});

test('the held-item rig equips, swaps, animates and disposes', () => {
  const held = new HeldItem();
  assert.equal(held.equipped, null);
  assert.equal(held.group.children.length, 0);
  held.equip('wooden_sword');
  assert.equal(held.equipped, 'wooden_sword');
  assert.equal(held.group.children.length, 1);
  const firstModel = held.group.children[0];
  held.equip('wooden_sword');
  assert.equal(held.group.children[0], firstModel, 're-equipping the same id keeps the model');
  held.equip('health_potion');
  assert.equal(held.equipped, 'health_potion');
  assert.equal(held.group.children.length, 1);
  assert.notEqual(held.group.children[0], firstModel);
  const idle = held.group.position.clone();
  held.update(.05, { moving: false });
  const breathing = held.group.position.clone();
  assert.notDeepEqual(breathing, idle, 'idle breathing moves the rig');
  held.update(.05, { moving: true });
  held.swing();
  assert.equal(held.swinging, true);
  held.update(.1, { moving: false });
  held.update(.1, { moving: false });
  held.update(.1, { moving: false });
  held.update(.1, { moving: false });
  assert.equal(held.swinging, false, 'the swing finishes on its own');
  held.equip(null);
  assert.equal(held.equipped, null);
  assert.equal(held.group.children.length, 0);
  held.dispose();
  assert.equal(held.group.parent, null);
});
