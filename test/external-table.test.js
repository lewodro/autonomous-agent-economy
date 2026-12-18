import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalTableService, TABLE_VERSION } from '../service/external-table.js';
import { commitment, resolve } from '../src/rps.js';

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-table-'));
  const registryStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  const tableStore = new WorldStore({ directory, rowId: 'external-table', fileName: 'external-table.json' });
  await registryStore.open(); await tableStore.open();
  let clock = Date.parse('2026-12-16T12:00:00.000Z');
  const now = () => clock;
  const registry = new ExternalAgentRegistry({ store: registryStore, now, maxActivePerOwner: 2 });
  await registry.restore();
  const service = new ExternalTableService({ registry, store: tableStore, now, onError: () => {} });
  await service.restore();
  return { directory, registryStore, tableStore, registry, service, now, advance: ms => { clock += ms; } };
}

async function ownerWithAgent(registry, name) {
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: name, runtime: { runtime: 'opencode', model: 'local-model' } });
  return { owner, resolved, created };
}

test('RPS commits before the agent moves, hides the move, and settles deterministically', async () => {
  const { directory, registryStore, tableStore, registry, service } = await fixture();
  try {
    const { created } = await ownerWithAgent(registry, 'RPS Player');
    const entered = await service.enter(created.agent, { game: 'rps' });
    assert.match(entered.table_id, /^tbl-[a-f0-9-]{36}$/);
    const pending = service.observe(created.agent, entered.table_id);
    assert.match(pending.opponent_commitment, /^[a-f0-9]{64}$/);
    assert.equal(typeof pending.opponent_move, 'string', 'the move itself is not returned before submission');
    assert.equal(pending.opponent_move, 'hidden until you submit; the commitment was fixed before your move');
    assert.deepEqual(pending.legal_actions.map(action => action.action), ['rock', 'paper', 'scissors']);
    assert.equal('proof' in pending, false);
    assert.equal('opponent_salt' in pending, false);

    const acted = await service.act(created.agent, entered.table_id, { expected_turn: 0, action: 'rock', idempotency_key: 'rps-move-1' });
    assert.equal(acted.status, 'finished');
    assert.equal(acted.your_move, 'rock');
    assert.ok(['rock', 'paper', 'scissors'].includes(acted.opponent_move));
    const expectedMarker = resolve('rock', acted.opponent_move);
    assert.equal(acted.result, expectedMarker === 'a' ? 'win' : expectedMarker === 'b' ? 'loss' : 'draw');
    assert.equal(await commitment(entered.table_id, 'agent-1', acted.proof.move, acted.proof.salt), acted.proof.commitment, 'the opponent commitment verifies after reveal');
    const retried = await service.act(created.agent, entered.table_id, { expected_turn: 0, action: 'rock', idempotency_key: 'rps-move-1' });
    assert.equal(retried.replayed, true, 'a retry after settlement returns the recorded answer, not a conflict');
    assert.equal(retried.result, acted.result);
    assert.deepEqual(registry.publicAgent(created.agent.id).stats, { competitions: 1, wins: acted.result === 'win' ? 1 : 0, losses: acted.result === 'loss' ? 1 : 0, draws: acted.result === 'draw' ? 1 : 0 });
    assert.equal(registry.activeLease(created.agent.id), null, 'settlement releases the activity lease');
  } finally { await registryStore.close(); await tableStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('tic-tac-toe is sequential, rejects illegal and out-of-turn actions, and replays idempotently', async () => {
  const { directory, registryStore, tableStore, registry, service } = await fixture();
  try {
    const { created } = await ownerWithAgent(registry, 'TTT Player');
    const entered = await service.enter(created.agent, { game: 'tictactoe' });
    const opening = service.observe(created.agent, entered.table_id);
    assert.equal(opening.board.ascii, '. . .\n. . .\n. . .');
    assert.equal(opening.expected_turn, 0);
    assert.equal(opening.legal_actions.length, 9);
    await assert.rejects(() => service.act(created.agent, entered.table_id, { expected_turn: 0, action: 'place', cell: 9, idempotency_key: 'ttt-move-1' }), /cell must be an integer 0-8/);
    await assert.rejects(() => service.act(created.agent, entered.table_id, { expected_turn: 5, action: 'place', cell: 4, idempotency_key: 'ttt-move-1' }), error => error.code === 'EXTERNAL_TABLE_TURN_MISMATCH');
    const acted = await service.act(created.agent, entered.table_id, { expected_turn: 0, action: 'place', cell: 4, idempotency_key: 'ttt-move-1' });
    assert.equal(acted.board.cells[4], 'a');
    assert.equal(acted.board.cells.filter(cell => cell === 'b').length, 1, 'the canonical strategy replied');
    assert.equal(acted.expected_turn, 2);
    const replay = await service.act(created.agent, entered.table_id, { expected_turn: 0, action: 'place', cell: 4, idempotency_key: 'ttt-move-1' });
    assert.equal(replay.replayed, true);
    assert.equal(service.observe(created.agent, entered.table_id).expected_turn, 2, 'a replay never advances the match');
    await assert.rejects(() => service.act(created.agent, entered.table_id, { expected_turn: 2, action: 'place', cell: 4, idempotency_key: 'ttt-move-2' }), error => error.code === 'EXTERNAL_TABLE_ILLEGAL_ACTION');
  } finally { await registryStore.close(); await tableStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a table record is private to its agent and survives a restart', async () => {
  const { directory, registryStore, tableStore, registry, service, now } = await fixture();
  try {
    const first = await ownerWithAgent(registry, 'First');
    const second = await ownerWithAgent(registry, 'Second');
    const entered = await service.enter(first.created.agent, { game: 'rps' });
    assert.throws(() => service.observe(second.created.agent, entered.table_id), error => error.code === 'EXTERNAL_TABLE_NOT_FOUND' && error.status === 404);
    await assert.rejects(() => service.act(second.created.agent, entered.table_id, { expected_turn: 0, action: 'rock', idempotency_key: 'stolen-1' }), error => error.code === 'EXTERNAL_TABLE_NOT_FOUND');

    await tableStore.save(service.state);
    const reopenedStore = new WorldStore({ directory, rowId: 'external-table', fileName: 'external-table.json' });
    await reopenedStore.open();
    const reopened = new ExternalTableService({ registry, store: reopenedStore, now, onError: () => {} });
    await reopened.restore();
    const view = reopened.observe(first.created.agent, entered.table_id);
    assert.equal(view.table_id, entered.table_id);
    assert.equal(view.status, 'active');
    assert.match(view.opponent_commitment, /^[a-f0-9]{64}$/);
    await reopenedStore.close();
  } finally { await registryStore.close(); await tableStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('table entry is bounded, validated and hands off one durable lease', async () => {
  const { directory, registryStore, tableStore, registry, service } = await fixture();
  try {
    const { created } = await ownerWithAgent(registry, 'Bounded');
    const left = [];
    const presence = { actor: () => ({ agent_id: created.agent.id }), leave: async () => { left.push('leave'); return { left: true }; }, spawn: async () => ({}) };
    const withPresence = new ExternalTableService({ registry, store: tableStore, presence, onError: () => {} });
    await withPresence.restore();
    const entered = await withPresence.enter(created.agent, { game: 'rps' });
    assert.deepEqual(left, ['leave'], 'world presence is handed off before the competition lease');
    assert.equal(entered.world_handoff.left, true);
    assert.equal(registry.activeLease(created.agent.id).kind, 'competition');
    await assert.rejects(() => withPresence.enter(created.agent, { game: 'tictactoe' }), error => error.code === 'EXTERNAL_TABLE_ALREADY_ACTIVE');
    await assert.rejects(() => withPresence.enter(created.agent, { game: 'chess' }), error => error.code === 'EXTERNAL_TABLE_GAME_UNSUPPORTED');
    const capabilities = withPresence.capabilities();
    assert.deepEqual(capabilities.games.map(game => game.id), ['rps', 'tictactoe']);
    assert.equal(capabilities.boundaries.wallet, false);
    assert.equal(capabilities.boundaries.hosted_inference, false);
    assert.equal(capabilities.boundaries.replaces_rust_engine, false);
    assert.equal(withPresence.health().active, 1);
  } finally { await registryStore.close(); await tableStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a corrupted table document fails closed', async () => {
  const { directory, registryStore, tableStore, registry } = await fixture();
  try {
    await tableStore.save({ version: TABLE_VERSION, updated_at: null, records: { 'tbl-00000000-0000-0000-0000-000000000000': { id: 'tbl-00000000-0000-0000-0000-000000000000' } } });
    const broken = new ExternalTableService({ registry, store: tableStore });
    await assert.rejects(() => broken.restore(), /Invalid external-table record/);
  } finally { await registryStore.close(); await tableStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the MCP surface registers the four table tools', async () => {
  const { registerExternalAgentTools } = await import('../mcp/external-agent-tools.js');
  const tools = [], handlers = new Map();
  const server = { registerTool: (name, _definition, handler) => { tools.push(name); handlers.set(name, handler); }, registerResource: () => {}, registerPrompt: () => {} };
  const stub = () => ({});
  registerExternalAgentTools(server, {
    identity: stub, capabilities: stub, competitions: stub, enterCompetition: stub,
    observeCompetition: stub, submitAction: stub, leagueStatus: stub, leagueQueue: stub,
    leagueObserve: stub, leagueAct: stub, leagueConcede: stub,
    worldObserve: stub, worldJoin: stub, worldHeartbeat: stub, worldSay: stub, worldLeave: stub,
    games: stub, gameInstructions: stub, worldLocations: stub, connectionGuide: stub,
    worldSpawn: stub, worldMove: stub, worldStop: stub, worldDespawn: stub,
    worldInteractions: stub, worldInteract: stub,
    tableGames: async () => ({ games: ['rps', 'tictactoe'] }),
    tableEnter: async input => ({ entered: input }), tableObserve: stub,
    tableAct: async input => ({ acted: input }),
  });
  assert.deepEqual(tools.filter(name => name.startsWith('external_agent_table_')).sort(), ['external_agent_table_act', 'external_agent_table_enter', 'external_agent_table_games', 'external_agent_table_observe']);
  assert.deepEqual(JSON.parse((await handlers.get('external_agent_table_games')({})).content[0].text), { games: ['rps', 'tictactoe'] });
});
