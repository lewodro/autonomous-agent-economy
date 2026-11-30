import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOOT_STORAGE_KEY, emptyLoot, parseLootState, loadLoot, saveLoot, applyChestLoot,
  markCaveVisited, lootTotal, lootEntries, openedChests, visitedCaves, FROSTGATE_LOOT_ORDER,
} from '../web/dist/world/frostgate-loot.js';
import { ICE_CAVES } from '../web/dist/world/frostgate.js';

function memoryStorage(initial) {
  const data = new Map(initial ? [[LOOT_STORAGE_KEY, initial]] : []);
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    raw: () => data.get(LOOT_STORAGE_KEY),
  };
}

const firstCave = ICE_CAVES[0];
const firstChest = firstCave.interior.chests[0];
const expectedLoot = firstChest.loot.reduce((total, drop) => total + drop.amount, 0);

test('loot starts empty and only accepts authored ids', () => {
  assert.deepEqual(emptyLoot(), { chests: [], caves: [], items: {} });
  const parsed = parseLootState({
    chests: [firstChest.id, firstChest.id, 'not-a-chest', 12],
    caves: [firstCave.id, firstCave.id, 'not-a-cave'],
    items: { crystal: 3, not_an_item: 50, herb: -4, copper_ore: 1.9, iron_ore: 'lots' },
  });
  assert.deepEqual(parsed.chests, [firstChest.id]);
  assert.deepEqual(parsed.caves, [firstCave.id]);
  assert.deepEqual(parsed.items, { crystal: 3, copper_ore: 1 });
  assert.deepEqual(parseLootState({ chests: 'nope', items: [] }), emptyLoot());
  assert.deepEqual(parseLootState(null), emptyLoot());
  assert.deepEqual(parseLootState({ items: { crystal: 5000 } }).items.crystal, 999);
});

test('loot survives a reload through the browser-local satchel', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadLoot(storage), emptyLoot());
  const opened = applyChestLoot(emptyLoot(), firstChest);
  const visited = markCaveVisited(opened.state, firstCave.id);
  saveLoot(visited, storage);
  const reloaded = loadLoot(storage);
  assert.equal(reloaded.chests.includes(firstChest.id), true);
  assert.equal(visitedCaves(reloaded), 1);
  assert.equal(lootTotal(reloaded), expectedLoot);
  assert.equal(lootEntries(reloaded).length, firstChest.loot.length);
  assert.deepEqual(loadLoot(memoryStorage('{broken json')), emptyLoot());
});

test('a chest can only be opened once, even after a reload', () => {
  const first = applyChestLoot(emptyLoot(), firstChest);
  assert.equal(first.opened, true);
  assert.equal(lootTotal(first.state), expectedLoot);
  assert.equal(openedChests(first.state), 1);
  const second = applyChestLoot(first.state, firstChest);
  assert.equal(second.opened, false);
  assert.deepEqual(second.drops, []);
  assert.equal(second.state, first.state);
  assert.equal(lootTotal(second.state), expectedLoot);
});

test('cave visits are remembered without opening a chest', () => {
  const state = markCaveVisited(emptyLoot(), firstCave.id);
  assert.equal(visitedCaves(state), 1);
  assert.equal(markCaveVisited(state, firstCave.id), state);
  assert.equal(visitedCaves(markCaveVisited(state, 'unknown-cave')), 1);
  assert.equal(visitedCaves(markCaveVisited(state, ICE_CAVES[1].id)), 2);
});

test('the satchel lists loot in authored order with human labels', () => {
  const state = emptyLoot();
  for (const cave of ICE_CAVES) for (const chest of cave.interior.chests) {
    Object.assign(state, applyChestLoot(state, chest).state);
  }
  assert.equal(openedChests(state), 8);
  assert.ok(lootTotal(state) >= 40);
  const entries = lootEntries(state);
  assert.deepEqual(entries.map(entry => entry.item), FROSTGATE_LOOT_ORDER);
  assert.ok(entries.every(entry => entry.amount > 0 && entry.label.length > 3));
});
