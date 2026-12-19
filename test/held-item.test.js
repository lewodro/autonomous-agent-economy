import test from 'node:test';
import assert from 'node:assert/strict';
import { equipmentLoadout } from '../src/world-equipment.js';
import { heldItemFor } from '../web/dist/world/held-item.js';

const catalog = [
  { id: 'wooden_sword', slot: 'weapon' },
  { id: 'iron_sword', slot: 'weapon' },
  { id: 'light_armor', slot: 'armor' },
  { id: 'health_potion', slot: 'consumable' },
  { id: 'wheat', slot: 'resource' },
];

test('a legacy account without an equipped key keeps the starter sword, an explicit unequip does not', () => {
  assert.equal(equipmentLoadout({ wooden_sword: 1 }, {}).weapon?.id, 'wooden_sword');
  assert.equal(equipmentLoadout({ wooden_sword: 1 }, { weapon: null }).weapon, null);
  assert.equal(equipmentLoadout({ iron_sword: 1 }, { weapon: 'iron_sword' }).weapon?.id, 'iron_sword');
  assert.equal(equipmentLoadout({}, { weapon: 'iron_sword' }).weapon, null, 'an unowned weapon is never equipped');
});

test('the held view model follows the equipped weapon, not a stale hotbar slot', () => {
  const hotbar = ['wooden_sword', 'health_potion', 'wheat'];
  assert.equal(heldItemFor({ hotbar, equipment: { equipped: { weapon: null } } }, catalog, 0), null, 'unequipped sword disappears');
  assert.equal(heldItemFor({ hotbar, equipment: { equipped: { weapon: 'wooden_sword' } } }, catalog, 0), 'wooden_sword');
  assert.equal(heldItemFor({ hotbar, equipment: { equipped: { weapon: null } } }, catalog, 1), 'health_potion');
  assert.equal(heldItemFor({ hotbar, equipment: { equipped: { weapon: null } } }, catalog, 2), 'wheat');
  assert.equal(heldItemFor({ hotbar: ['light_armor'], equipment: { equipped: {} } }, catalog, 0), null, 'armor is never held');
  assert.equal(heldItemFor({ hotbar: [null, null, null] }, catalog, 0), null);
  assert.equal(heldItemFor(null, catalog, 0), null);
  assert.equal(heldItemFor({ hotbar }, catalog, 99), 'wheat', 'the selection is clamped to the three real slots');
});
