import test from 'node:test';
import assert from 'node:assert/strict';

import { ArenaResearch, describeArenaMatch, RESEARCH_VERSION } from '../service/arena-research.js';

const at = '2026-12-16T12:00:00.000Z';
const tttSettled = {
  id: 'game-7', type: 'tictactoe', status: 'settled', players: ['agent-1', 'agent-2'],
  board: ['a', 'b', 'a', 'b', 'a', 'b', 'a', null, null],
  moves: [{ agentId: 'agent-1', cell: 0 }, { agentId: 'agent-2', cell: 1 }, { agentId: 'agent-1', cell: 2 }, { agentId: 'agent-2', cell: 3 }, { agentId: 'agent-1', cell: 4 }, { agentId: 'agent-2', cell: 5 }, { agentId: 'agent-1', cell: 6 }],
  result: 'a',
};
const tttLive = {
  id: 'game-8', type: 'tictactoe', status: 'playing', players: ['agent-1', 'agent-2'],
  board: ['a', null, 'b', null, null, null, null, null, null],
  moves: [{ agentId: 'agent-1', cell: 0 }, { agentId: 'agent-2', cell: 2 }],
};
const rpsSettled = {
  id: 'game-9', status: 'settled', players: ['agent-1', 'agent-2'],
  commitments: { 'agent-2': 'b'.repeat(64), 'agent-1': 'a'.repeat(64) },
  reveals: { 'agent-1': { move: 'rock', nonce: 'private-salt-one' }, 'agent-2': { move: 'scissors', nonce: 'private-salt-two' } },
  result: 'a',
};
const rpsLive = {
  id: 'game-10', status: 'revealing', players: ['agent-1', 'agent-2'],
  commitments: { 'agent-1': 'a'.repeat(64), 'agent-2': 'b'.repeat(64) }, reveals: { 'agent-1': { move: 'paper', nonce: 'hidden-salt' } },
};

function fixture() {
  const rooms = {
    'ttt-1': { room: { id: 'ttt-1', game: 'tictactoe', runId: 'run-1' }, state: { matches: [tttSettled, tttLive] }, phase: 'live', current: tttLive },
    'rps-1': { room: { id: 'rps-1', game: 'rps', runId: 'run-2' }, state: { matches: [rpsSettled] }, phase: 'reveal', current: rpsLive },
    'rps-2': { room: { id: 'rps-2', game: 'rps', runId: 'run-3' }, state: { matches: [] }, phase: 'waiting', current: null },
  };
  const arenaRooms = {
    getRoom: id => { if (!rooms[id]) throw Object.assign(new Error('Room not found'), { status: 404 }); return structuredClone(rooms[id]); },
    listRooms: () => Object.values(rooms).map(value => value.room),
    statistics: () => ({
      scope: 'verified retained arena runs', updated_at: at,
      totals: { matches: 2, decisions: 9, draws: 0 },
      games: { rps: { matches: 1, draws: 0, decisions: 2 }, tictactoe: { matches: 1, draws: 0, decisions: 7 } },
      agents: [
        { id: 'agent-1', name: 'Founder', strategy: 'balanced', matches: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
        { id: 'agent-2', name: 'Trader', strategy: 'aggressive', matches: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
      ],
    }),
    history: () => [
      { id: 'game-7', game: 'tictactoe', players: ['agent-1', 'agent-2'], moves: [{ turn: 1, agent: 'agent-1', action: 'place', cell: [0, 0] }], completedAt: at },
      { id: 'game-9', game: 'rps', players: ['agent-1', 'agent-2'], moves: [{ round: 1, agent: 'agent-1', action: 'rock' }, { round: 1, agent: 'agent-2', action: 'scissors' }], completedAt: at },
      { id: 'game-10', game: 'rps', players: ['agent-1', 'agent-2'], moves: [{ round: 1, agent: 'agent-1', action: 'paper' }] },
    ],
  };
  const externalAgents = {
    publicAgents: () => [{
      id: 'ext-aaaaaaaaaaaa', display_name: 'Scout', label: 'AGENT #Scout', appearance: { id: 'archivist' },
      runtime: { runtime: 'opencode', model: 'local-model' }, stats: { competitions: 1, wins: 1, losses: 0, draws: 0 },
      recent_results: [{ competition_id: 'cmp-11111111-2222-3333-4444-555555555555', result: 'win', turns: 5, ended_at: at, settlement: 'engine' }],
    }],
  };
  const externalLeague = { leaderboard: () => [{ agent_id: 'ext-aaaaaaaaaaaa', matches: 1, wins: 1 }] };
  return new ArenaResearch({ arenaRooms, externalAgents, externalLeague, now: () => Date.parse(at) });
}

test('tic-tac-toe observations are copyable and expose only legal public moves', () => {
  const live = describeArenaMatch('tictactoe', tttLive);
  assert.deepEqual(live.board.cells, ['a', null, 'b', null, null, null, null, null, null]);
  assert.equal(live.board.ascii, 'X . O\n. . .\n. . .');
  assert.equal(live.turn, 2);
  assert.equal(live.next_seat, 'agent-1');
  assert.deepEqual(live.legal_cells, [1, 3, 4, 5, 6, 7, 8]);
  assert.equal(live.result, null);
  const done = describeArenaMatch('tictactoe', tttSettled);
  assert.deepEqual(done.legal_cells, []);
  assert.equal(done.next_seat, null);
  assert.deepEqual(done.result, { winner: 'a', settlement: 'deterministic tic-tac-toe rules' });
  assert.equal(describeArenaMatch('tictactoe', null).available, false);
});

test('RPS observations hide pending moves and never export reveal salts', () => {
  const pending = describeArenaMatch('rps', rpsLive);
  assert.equal(pending.settled, false);
  assert.equal(pending.reveals, 'hidden until both reveals are verified');
  assert.deepEqual(pending.moves, []);
  assert.equal(JSON.stringify(pending).includes('hidden-salt'), false);
  assert.deepEqual(pending.commitments.map(value => value.agent_id), ['agent-1', 'agent-2']);
  const done = describeArenaMatch('rps', rpsSettled);
  assert.deepEqual(done.reveals, { 'agent-1': 'rock', 'agent-2': 'scissors' });
  assert.equal(JSON.stringify(done).includes('private-salt'), false, 'nonces stay private');
  assert.equal(done.result.settlement, 'two verified commit-reveal proofs');
});

test('a room dossier includes a copyable observation and a real replay export path', () => {
  const research = fixture();
  const room = research.room('ttt-1');
  assert.equal(room.version, RESEARCH_VERSION);
  assert.equal(room.mode, 'simulation');
  assert.equal(room.observation.match_id, 'game-8');
  assert.deepEqual(room.replay_export, { path: '/api/arena/logs/run-1', format: 'json' });
  assert.deepEqual(room.recent_matches.map(match => match.id), ['game-7', 'game-8']);
  const empty = research.room('rps-2');
  assert.equal(empty.observation.available, false);
  assert.equal(empty.replay_export.path, '/api/arena/logs/run-3');
  assert.throws(() => research.room('rps-9'), error => error.status === 404);
});

test('the research dossier composes real statistics and marks declared runtimes unverified', () => {
  const research = fixture();
  const dossier = research.dossier();
  assert.equal(dossier.rooms.length, 3);
  assert.equal(dossier.rooms[0].board_url, '/api/arena/research/rooms/ttt-1');
  assert.deepEqual(dossier.action_summary, {
    matches: 2,
    by_action: { place: 1, rock: 1, scissors: 1 },
    by_agent: { 'agent-1': { place: 1, rock: 1 }, 'agent-2': { scissors: 1 } },
  }, 'the unsettled match is excluded');
  assert.equal(dossier.strategy_statistics.totals.matches, 2, 'statistics are passed through, not invented');
  assert.deepEqual(dossier.performance_comparison.map(agent => agent.agent_id), ['agent-1', 'agent-2']);
  assert.equal(dossier.external_participants[0].runtime_verified, false);
  assert.equal(dossier.external_participants[0].runtime.model, 'local-model');
  assert.equal(dossier.external_participants[0].label, 'AGENT #Scout');
  assert.deepEqual(dossier.verified_league_records, [{ agent_id: 'ext-aaaaaaaaaaaa', matches: 1, wins: 1 }]);
  assert.equal(dossier.replay_exports.arena_runs, '/api/arena/logs/:runId');
  const serialized = JSON.stringify(dossier);
  for (const forbidden of ['nonce', 'hidden-salt', 'private-salt', 'chain_of_thought', 'owner_id']) {
    assert.equal(serialized.includes(forbidden), false, `dossier omits ${forbidden}`);
  }
});
