import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalLeagueService } from '../service/external-league.js';

const agentConfig = (id, name, strategy) => ({
  id, name, sprite: 'assets/agents/01-founder.png', strategy, personality: strategy,
  prompt: '', model: `mock/${strategy}`, provider: 'mock', starting_credits: 12,
  wallet_enabled: false, inference: null,
});

function createArena({ turns = 10 } = {}) {
  let turn = 0, ended = false, ids = [];
  const credits = new Map();
  const agents = () => ids.map(id => ({ id, credits: credits.get(id), alive: credits.get(id) > 0, last_action: null, stats: {} }));
  const core = {
    async request({ command }) {
      if (command === 'defaults') return { seed: 42, max_turns: 40, agents: [agentConfig('agent-1', 'Founder', 'cooperative'), agentConfig('agent-2', 'Trader', 'aggressive')] };
      if (command === 'observe') return { match_id: 'match-1', observation: { turn: turn + 1, income: 3, upkeep: 1, alliances: [], recent_decisions: [], agents: agents() }, config: { max_turns: 40 }, ended };
      if (command === 'decide') return { decisions: ids.filter(id => credits.get(id) > 0).map(id => ({ agent_id: id, action: 'work', target: null, reason: 'Work.' })) };
      if (command === 'get') return { replay: { match_id: 'match-1', winner: ended ? ids[0] : null, final_state: { turn, ended, agents: agents() } } };
      throw new Error(`Unexpected core command ${command}`);
    },
  };
  const runtime = {
    async step(_core, _session, { expected_turn, decisions }) {
      assert.equal(expected_turn, turn);
      assert.deepEqual(decisions.map(decision => decision.agent_id).sort(), ids.filter(id => credits.get(id) > 0).sort());
      turn++;
      if (turn >= turns) ended = true;
      return { replay: { match_id: 'match-1', winner: ended ? ids[0] : null, final_state: { turn, ended, agents: agents() } }, events: [] };
    },
  };
  const createSession = async (command, data) => {
    assert.equal(command, 'start');
    ids = data.config.agents.map(agent => agent.id);
    for (const id of ids) credits.set(id, 12);
    return { session: 'session-1', replay: { match_id: 'match-1', final_state: { turn: 0, ended: false, agents: [] } } };
  };
  return { core, runtime, createSession };
}

async function fixture({ turns = 10, turnDeadlineMs = 1000 } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-league-'));
  const registryStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  const leagueStore = new WorldStore({ directory, rowId: 'external-league', fileName: 'league.json' });
  await registryStore.open(); await leagueStore.open();
  const registry = new ExternalAgentRegistry({ store: registryStore });
  await registry.restore();
  const makeAgent = async name => {
    const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
    const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
    const created = await registry.createAgent(resolved, { display_name: name });
    return { owner: resolved, agent: created.agent };
  };
  const first = await makeAgent('League Alpha'), second = await makeAgent('League Beta');
  const clock = { value: Date.now() };
  const arena = createArena({ turns });
  const league = new ExternalLeagueService({
    registry, store: leagueStore, core: arena.core, runtime: arena.runtime, createSession: arena.createSession,
    now: () => clock.value, turnDeadlineMs,
  });
  await league.restore();
  const cleanup = async () => { await registryStore.close(); await leagueStore.close(); await rm(directory, { recursive: true, force: true }); };
  return { registry, leagueStore, registryStore, league, first, second, arena, clock, cleanup };
}

test('two independent external agents are matched and a turn resolves only when both submit', async () => {
  const { league, first, second, cleanup } = await fixture();
  try {
    const queued = await league.queue(first.agent);
    assert.equal(queued.queued, true);
    const paired = await league.queue(second.agent);
    assert.equal(paired.queued, false);
    assert.ok(paired.match);
    const id = paired.match.league_id;
    assert.equal(paired.match.participants.length, 2);

    const firstView = await league.observe(first.agent, id);
    assert.equal(firstView.expected_turn, 0);
    assert.deepEqual(Object.keys(firstView.pending).sort(), ['opponent_submitted', 'you_submitted']);

    const submitted = await league.act(first.agent, id, { expected_turn: 0, action: 'challenge', target: second.agent.id, idempotency_key: 'alpha-turn-0' });
    assert.equal(submitted.waiting_for_opponent, true);
    assert.equal(submitted.resolved, false);

    const opponentView = await league.observe(second.agent, id);
    assert.equal(opponentView.pending.opponent_submitted, true);
    assert.equal(opponentView.pending.you_submitted, false);
    assert.equal(JSON.stringify(opponentView.pending).includes('challenge'), false, 'pending decisions stay private');
    assert.equal('action' in opponentView.pending, false);

    const resolved = await league.act(second.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'beta-turn-0' });
    assert.equal(resolved.resolved, true);
    assert.equal(resolved.turn, 1);
  } finally { await cleanup(); }
});

test('a third credential cannot observe or act in another pair’s league match', async () => {
  const { registry, league, first, second, cleanup } = await fixture();
  try {
    await league.queue(first.agent); const paired = await league.queue(second.agent);
    const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
    const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
    const outsider = await registry.createAgent(resolved, { display_name: 'League Outsider' });
    await assert.rejects(() => league.observe(outsider.agent, paired.match.league_id), error => error.status === 404);
    await assert.rejects(() => league.act(outsider.agent, paired.match.league_id, { expected_turn: 0, action: 'work', idempotency_key: 'outsider-0' }), error => error.status === 404);
  } finally { await cleanup(); }
});

test('idempotency keys do not double-submit and stale turns are rejected', async () => {
  const { league, first, second, cleanup } = await fixture();
  try {
    await league.queue(first.agent); const paired = await league.queue(second.agent);
    const id = paired.match.league_id;
    await league.act(first.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'same-key-0' });
    const duplicate = await league.act(first.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'same-key-0' });
    assert.equal(duplicate.duplicate, true);
    await assert.rejects(() => league.act(first.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'different-0' }), error => error.code === 'EXTERNAL_LEAGUE_DECISION_PENDING');
    await league.act(second.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'beta-key-0' });
    await assert.rejects(() => league.act(first.agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'stale-key-0' }), error => error.code === 'STALE_EXTERNAL_LEAGUE_TURN');
  } finally { await cleanup(); }
});

test('deadline sweeps auto-play a missing seat and settle after repeated misses', async () => {
  const { league, first, second, clock, cleanup } = await fixture({ turns: 20, turnDeadlineMs: 1000 });
  try {
    await league.queue(first.agent); const paired = await league.queue(second.agent);
    const id = paired.match.league_id;
    for (let missed = 1; missed <= 3; missed++) {
      clock.value += 1001;
      await league.act(first.agent, id, { expected_turn: missed - 1, action: 'work', idempotency_key: `alpha-sweep-${missed}` });
      clock.value += 1001;
      await league.expireNow();
    }
    const overview = league.publicOverview();
    const finished = overview.recent.find(record => record.league_id === id);
    assert.ok(finished, 'the match is publicly listed after timeout settlement');
    assert.equal(finished.status, 'finished');
    assert.equal(finished.settlement, 'timeout');
    assert.equal(finished.winner, first.agent.id);
    assert.equal(finished.result[second.agent.id], 'loss');
  } finally { await cleanup(); }
});

test('concession settles both public histories once and survives restart', async () => {
  const { league, leagueStore, registry, first, second, cleanup } = await fixture();
  try {
    await league.queue(first.agent); const paired = await league.queue(second.agent);
    const id = paired.match.league_id;
    const settled = await league.concede(second.agent, id);
    assert.equal(settled.status, 'finished');
    assert.equal(settled.settlement, 'concede');
    assert.equal(settled.winner, first.agent.id);
    assert.equal(registry.publicAgent(first.agent.id).stats.wins, 1);
    assert.equal(registry.publicAgent(second.agent.id).stats.losses, 1);
    const restored = new ExternalLeagueService({ registry, store: leagueStore, core: { request: async () => { throw new Error('unused'); } }, runtime: {}, createSession: async () => { throw new Error('unused'); } });
    await restored.restore();
    assert.equal(registry.publicAgent(first.agent.id).stats.wins, 1, 'restore does not duplicate history');
    assert.equal(restored.publicOverview().recent[0].league_id, id);
  } finally { await cleanup(); }
});
