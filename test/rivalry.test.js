import test from 'node:test';
import assert from 'node:assert/strict';
import { RPS_MOVES, advanceRivalryMatch, emptyRivalryMatch, rivalryRoundOutcome } from '../web/dist/world/rivalry.js';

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

test('Rivalry match is replayable first-to-two and preserves round draws', () => {
  let match = emptyRivalryMatch();
  match = advanceRivalryMatch(match, 'rock', 'rock');   // draw
  assert.equal(match.done, false);
  match = advanceRivalryMatch(match, 'rock', 'scissors'); // player 1
  assert.equal(match.done, false);
  match = advanceRivalryMatch(match, 'paper', 'paper');   // draw
  match = advanceRivalryMatch(match, 'scissors', 'paper'); // player 2
  assert.equal(match.done, true);
  assert.equal(match.outcome, 'win');
  assert.equal(match.playerWins, 2);
  assert.equal(match.npcWins, 0);
  assert.equal(match.roundDraws, 2);
  assert.equal(match.rounds.length, 4);
  assert.deepEqual(match.rounds.at(-1), { player: 'scissors', npc: 'paper', outcome: 'win' });
});

test('Rivalry match can be lost and stops accepting extra rounds when done', () => {
  let match = emptyRivalryMatch();
  match = advanceRivalryMatch(match, 'rock', 'paper');   // npc 1
  match = advanceRivalryMatch(match, 'scissors', 'rock'); // npc 2
  assert.equal(match.done, true);
  assert.equal(match.outcome, 'loss');
  assert.equal(match.npcWins, 2);
  const finished = match;
  assert.equal(advanceRivalryMatch(match, 'rock', 'rock'), finished);
});
