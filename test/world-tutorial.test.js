import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDMARKS, MARKET_PROPS, PLAZA_BIRDS, PLAZA_FLOOR, PLAZA_PETALS, collides } from '../web/dist/world/map.js';
import { TUTORIAL_CANVAS, TUTORIAL_SLIDES, TUTORIAL_TRANSITION_MS, tutorialStepLabel } from '../web/dist/world/tutorial.js';

const onPlaza = ({ x, y }) =>
  x > PLAZA_FLOOR.x && x < PLAZA_FLOOR.x + PLAZA_FLOOR.width &&
  y > PLAZA_FLOOR.y && y < PLAZA_FLOOR.y + PLAZA_FLOOR.height;

test('the guide is a complete, ordered slideshow', () => {
  assert.equal(TUTORIAL_CANVAS.width, 640);
  assert.equal(TUTORIAL_CANVAS.height, 280);
  assert.ok(TUTORIAL_TRANSITION_MS >= 200 && TUTORIAL_TRANSITION_MS <= 600);
  assert.equal(TUTORIAL_SLIDES.length, 9);
  assert.deepEqual(TUTORIAL_SLIDES.map(slide => slide.step), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(new Set(TUTORIAL_SLIDES.map(slide => slide.id)).size, TUTORIAL_SLIDES.length);
  for (const slide of TUTORIAL_SLIDES) {
    assert.ok(slide.title.length >= 4, `${slide.id} has a title`);
    assert.ok(slide.summary.length <= 110, `${slide.id} summary fits the canvas footer`);
    assert.ok(slide.body.length > 60, `${slide.id} explains itself below the canvas`);
    assert.ok(slide.points.length >= 2, `${slide.id} has supporting points`);
    assert.match(slide.accent, /^#[0-9a-f]{6}$/, `${slide.id} has a canvas accent`);
  }
});

test('the guide keeps the game, agents and credit boundary in view', () => {
  const text = TUTORIAL_SLIDES.map(slide => `${slide.title} ${slide.summary} ${slide.body} ${slide.points.join(' ')}`).join(' ');
  for (const concept of ['LAST SEAT', 'autonomous', 'Arena', 'Bazaar', 'cave', 'diary', 'Marlow', 'SOL', 'wallet']) {
    assert.ok(text.toLowerCase().includes(concept.toLowerCase()), `the guide mentions ${concept}`);
  }
  assert.equal(tutorialStepLabel(-5), 'STEP 1 OF 9');
  assert.equal(tutorialStepLabel(0), 'STEP 1 OF 9');
  assert.equal(tutorialStepLabel(8), 'STEP 9 OF 9');
  assert.equal(tutorialStepLabel(99), 'STEP 9 OF 9');
});

test('plaza polish never leaves the stone or blocks a route', () => {
  assert.equal(PLAZA_PETALS.length, 14);
  assert.equal(PLAZA_BIRDS.length, 3);
  for (const petal of PLAZA_PETALS) assert.ok(onPlaza(petal), `petal at ${petal.x},${petal.y} stays on the plaza`);
  for (const bird of PLAZA_BIRDS) {
    assert.ok(onPlaza(bird), `bird at ${bird.x},${bird.y} stays on the plaza`);
    assert.ok(bird.facing === 'left' || bird.facing === 'right');
    assert.equal(collides(bird), false, 'decorative birds never block a route');
  }
  const sign = MARKET_PROPS.find(prop => prop.kind === 'sign');
  assert.ok(sign, 'the tutorial sign is still a market prop');
  assert.ok(LANDMARKS.some(landmark => landmark.id === 'tutorial-sign' && landmark.type === 'zone'));
});
