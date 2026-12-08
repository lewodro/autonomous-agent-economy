import test from 'node:test';
import assert from 'node:assert/strict';
import { RPS_MOVES, rivalryRoundOutcome } from '../web/dist/world/rivalry.js';

test('Rivalry RPS offers rock, paper and scissors', () => {
  assert.deepEqual([...RPS_MOVES], ['rock', 'paper', 'scissors']);
});

test('Rivalry RPS resolves draws, wins and losses from the player perspective', () => {
  for (const move of RPS_MOVES) assert.equal(rivalryRoundOutcome(move, move), 'draw');
  assert.equal(rivalryRoundOutcome('rock', 'scissors'), 'win');
  assert.equal(rivalryRoundOutcome('paper', 'rock'), 'win');
  assert.equal(rivalryRoundOutcome('scissors', 'paper'), 'win');
  assert.equal(rivalryRoundOutcome('rock', 'paper'), 'loss');
  assert.equal(rivalryRoundOutcome('paper', 'scissors'), 'loss');
  assert.equal(rivalryRoundOutcome('scissors', 'rock'), 'loss');
});
