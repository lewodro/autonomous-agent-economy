import test from 'node:test';
import assert from 'node:assert/strict';
import { RPS_MOVES, RIVALRY_STORAGE_KEY, advanceRivalryMatch, chooseRivalryMove, emptyRivalryMatch, emptyRivalryState, loadRivalryState, recordRivalryMatch, rivalryRecordFor, rivalryRoundOutcome, rivalryStyle, saveRivalryState } from '../web/dist/world/rivalry.js';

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

test('Rivalry NPC reuses existing speech-style identity mapping', () => {
  assert.equal(rivalryStyle('founder builder'), 'founder');
  assert.equal(rivalryStyle('trader market'), 'trader');
  assert.equal(rivalryStyle('gambler random'), 'gambler');
  assert.equal(rivalryStyle('analyst research'), 'analyst');
  assert.equal(rivalryStyle('defend guard'), 'defender');
  assert.equal(rivalryStyle('strategic planner'), 'strategist');
  assert.equal(rivalryStyle('autonomous curious'), 'wildcard');
});

test('Rivalry NPC personalities have recognizable deterministic preferences', () => {
  assert.equal(chooseRivalryMove('defender', [], 0, () => 0.4), 'rock');
  assert.equal(chooseRivalryMove('founder', [], 0, () => 0.4), 'paper');
  assert.equal(chooseRivalryMove('trader', [], 0, () => 0.4), 'scissors');
  assert.deepEqual([0, 1, 2].map(round => chooseRivalryMove('strategist', [], round)), ['rock', 'paper', 'scissors']);
});

test('Rivalry analyst answers the player last move; wildcard uses injected randomness', () => {
  assert.equal(chooseRivalryMove('analyst', ['rock'], 1, () => 0.4), 'paper');
  assert.equal(chooseRivalryMove('analyst', ['paper'], 1, () => 0.4), 'scissors');
  assert.equal(chooseRivalryMove('analyst', ['scissors'], 1, () => 0.4), 'rock');
  assert.equal(chooseRivalryMove('analyst', [], 0, () => 0.99), 'scissors');
  assert.equal(chooseRivalryMove('wildcard', [], 0, () => 0.99), 'scissors');
  assert.equal(chooseRivalryMove('gambler', [], 0, () => 0.34), 'paper');
});

test('Rivalry records accumulate per agent without inventing match draws', () => {
  let state = emptyRivalryState();
  state = recordRivalryMatch(state, 'founder', 'win', 10);
  state = recordRivalryMatch(state, 'founder', 'win', 20);
  state = recordRivalryMatch(state, 'founder', 'loss', 30);
  state = recordRivalryMatch(state, 'founder', 'win', 40);
  state = recordRivalryMatch(state, 'trader', 'win', 50);
  assert.deepEqual(state.agents.founder, { matches: 4, wins: 3, losses: 1, currentStreak: 1, bestStreak: 2, lastPlayedAt: 40 });
  assert.equal(state.agents.trader.matches, 1);
  assert.equal(state.agents.trader.wins, 1);
  assert.equal(state.agents.trader.losses, 0);
  assert.equal(rivalryRecordFor(state, 'analyst').matches, 0);
});

test('Rivalry persistence round-trips validated records and rejects junk', () => {
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)) };
  let state = recordRivalryMatch(emptyRivalryState(), 'agent-1', 'win', 123);
  state = saveRivalryState(state, storage);
  assert.deepEqual(loadRivalryState(storage), state);
  assert.ok(saved.has(RIVALRY_STORAGE_KEY));
  saved.set(RIVALRY_STORAGE_KEY, '{not json');
  assert.deepEqual(loadRivalryState(storage), emptyRivalryState());
  saved.set(RIVALRY_STORAGE_KEY, JSON.stringify({ version: 1, agents: { 'founder': { wins: 2, losses: 1, currentStreak: 99, bestStreak: 99, lastPlayedAt: -4 }, '__proto__': { wins: 999 }, 'bad id!': { wins: 999 } } }));
  const cleaned = loadRivalryState(storage);
  assert.deepEqual(cleaned.agents.founder, { matches: 3, wins: 2, losses: 1, currentStreak: 2, bestStreak: 2, lastPlayedAt: null });
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned.agents, '__proto__'), false);
  assert.equal(cleaned.agents['bad id!'], undefined);
});
