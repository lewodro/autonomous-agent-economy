import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKCHAIN_BRIEFING_SLIDES } from '../web/dist/world/blockchain-briefing.js';
import { TUTORIAL_SLIDES, tutorialStepLabel } from '../web/dist/world/tutorial.js';

test('the Blockchain House briefing is a complete six-step guide', () => {
  assert.equal(BLOCKCHAIN_BRIEFING_SLIDES.length, 6);
  assert.deepEqual(BLOCKCHAIN_BRIEFING_SLIDES.map(slide => slide.step), [1, 2, 3, 4, 5, 6]);
  assert.equal(new Set(BLOCKCHAIN_BRIEFING_SLIDES.map(slide => slide.id)).size, BLOCKCHAIN_BRIEFING_SLIDES.length);
  for (const slide of BLOCKCHAIN_BRIEFING_SLIDES) {
    assert.ok(slide.id.startsWith('briefing-'), `${slide.id} is namespaced`);
    assert.equal(slide.total, 6);
    assert.equal(slide.series, 'AGENT MARKETS · BRIEFING');
    assert.ok(slide.title.length >= 4, `${slide.id} has a title`);
    assert.ok(slide.summary.length <= 110, `${slide.id} summary fits the canvas footer`);
    assert.ok(slide.body.length > 60, `${slide.id} explains itself below the canvas`);
    assert.ok(slide.points.length >= 3 && slide.points.length <= 5, `${slide.id} has a short point list`);
    assert.match(slide.accent, /^#[0-9a-f]{6}$/i, `${slide.id} has a canvas accent`);
  }
  assert.equal(tutorialStepLabel(0, 6), 'STEP 1 OF 6');
  assert.equal(tutorialStepLabel(5, 6), 'STEP 6 OF 6');
  assert.equal(tutorialStepLabel(0), 'STEP 1 OF 9', 'the plaza guide default is unchanged');
  assert.equal(TUTORIAL_SLIDES.length, 9, 'the plaza guide is untouched');
});

test('the briefing covers the feed, roles, simulation and commitment', () => {
  const text = BLOCKCHAIN_BRIEFING_SLIDES
    .map(slide => [slide.title, slide.summary, slide.body, ...slide.points].join(' '))
    .join(' ')
    .toLowerCase();
  for (const term of [
    'jupiter', 'prediction', 'trader', 'analyst', 'quant',
    'simulated', 'paper', 'solana', 'sha-256', 'memo', 'wallet',
  ]) {
    assert.ok(text.includes(term), `briefing mentions ${term}`);
  }
  const simulated = BLOCKCHAIN_BRIEFING_SLIDES.find(slide => slide.id === 'briefing-simulated');
  assert.ok(simulated?.body.toLowerCase().includes('no wallet'),
    'simulated portfolios are explicitly separated from real wallets');
  const commitment = BLOCKCHAIN_BRIEFING_SLIDES.find(slide => slide.id === 'briefing-commitment');
  assert.ok(commitment?.body.toLowerCase().includes('not that the forecast is correct'),
    'the commitment proves integrity, not accuracy or profit');
});
