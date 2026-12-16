import test from 'node:test';
import assert from 'node:assert/strict';
import { preferredWorldView } from '../web/dist/world/view-selection.js';

test('first person is the default when WebGL 2 passes the strict probe', () => {
  assert.equal(preferredWorldView({ strictWebgl: true }), 'city');
  assert.equal(preferredWorldView({ stored: 'city', strictWebgl: true }), 'city');
});

test('the legacy Canvas map is selected explicitly or on a performance caveat', () => {
  assert.equal(preferredWorldView({ requested: 'map', strictWebgl: true }), 'map');
  assert.equal(preferredWorldView({ stored: 'map', strictWebgl: true }), 'map');
  assert.equal(preferredWorldView({ strictWebgl: false }), 'map');
});

test('an explicit city request may relax the caveat but never invents WebGL', () => {
  assert.equal(preferredWorldView({ requested: 'city', strictWebgl: false, relaxedWebgl: true }), 'city');
  assert.equal(preferredWorldView({ requested: 'city', stored: 'map', strictWebgl: false, relaxedWebgl: true }), 'city');
  assert.equal(preferredWorldView({ requested: 'city', strictWebgl: false, relaxedWebgl: false }), 'map');
});

test('an explicit map request wins over a stored city preference', () => {
  assert.equal(preferredWorldView({ requested: 'map', stored: 'city', strictWebgl: true }), 'map');
});
