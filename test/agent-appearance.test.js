import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_ACCENTS, AGENT_APPEARANCES, AGENT_APPEARANCE_IDS,
  agentAppearanceById, defaultAgentAppearance, isValidAgentAppearance, publicAgentAppearance,
} from '../src/agent-appearance.js';
import {
  AGENT_APPEARANCES as BROWSER_APPEARANCES,
  AGENT_APPEARANCE_IDS as BROWSER_IDS,
} from '../web/dist/world/agent-appearance.js';

test('the browser catalog mirrors the server catalog exactly', () => {
  assert.deepEqual(BROWSER_IDS, [...AGENT_APPEARANCE_IDS]);
  for (const appearance of AGENT_APPEARANCES) {
    assert.deepEqual(BROWSER_APPEARANCES.find(candidate => candidate.id === appearance.id), appearance, appearance.id);
  }
});

test('six to eight distinct archetypes share the world palette and carry no stats', () => {
  assert.ok(AGENT_APPEARANCES.length >= 6 && AGENT_APPEARANCES.length <= 8);
  assert.equal(new Set(AGENT_APPEARANCE_IDS).size, AGENT_APPEARANCES.length);
  assert.ok(new Set(AGENT_APPEARANCES.map(appearance => appearance.frame)).size >= 3);
  assert.ok(new Set(AGENT_APPEARANCES.map(appearance => appearance.eyes)).size >= 3);
  for (const appearance of AGENT_APPEARANCES) {
    assert.ok(AGENT_ACCENTS[appearance.accent], appearance.id);
    assert.ok(appearance.blurb.length > 0);
    assert.equal('stats' in appearance, false);
    assert.equal('image' in appearance, false);
    assert.equal('url' in appearance, false);
  }
});

test('public metadata is bounded and defaults are deterministic', () => {
  const publicView = publicAgentAppearance('oracle');
  assert.deepEqual(Object.keys(publicView).sort(), ['accent', 'accent_color', 'blurb', 'id', 'name', 'sprite']);
  assert.equal(publicView.id, 'oracle');
  assert.equal(publicView.accent_color, AGENT_ACCENTS.cyan);
  assert.equal(defaultAgentAppearance('ext-aaaaaaaaaaaa'), defaultAgentAppearance('ext-aaaaaaaaaaaa'));
  assert.equal(isValidAgentAppearance('../../evil.png'), false);
  assert.equal(isValidAgentAppearance(null), false);
  assert.equal(agentAppearanceById('nope'), null);
  assert.ok(AGENT_APPEARANCE_IDS.includes(publicAgentAppearance('nope').id), 'an unknown id falls back to an approved archetype');
});
