import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalCompetitionService } from '../service/external-competitions.js';

const agentConfig = (id, name, strategy, credits = 12) => ({
  id, name, sprite: 'assets/agents/01-founder.png', strategy, personality: strategy,
  prompt: '', model: `mock/${strategy}`, provider: 'mock', starting_credits: credits,
  wallet_enabled: false, inference: null,
});

function createArena({ turns = 2 } = {}) {
  let turn = 0, ended = false, seatId = null, opponentId = null;
  const credits = new Map();
  const agents = () => [...credits.entries()].map(([id, value]) => ({ id, credits: value, alive: value > 0, last_action: null, stats: {} }));
  const winner = () => ended ? seatId : null;
  const core = {
    async request({ command }) {
      if (command === 'defaults') return { seed: 42, max_turns: 40, agents: [agentConfig('agent-1', 'Founder', 'conservative'), agentConfig('agent-2', 'Trader', 'aggressive')] };
      if (command === 'observe') return { match_id: 'match-1', observation: { turn: turn + 1, income: 3, upkeep: 1, alliances: [], recent_decisions: [], agents: agents() }, config: { max_turns: 40 }, ended };
      if (command === 'decide') return { decisions: [...credits.keys()].filter(id => credits.get(id) > 0).map(id => ({ agent_id: id, action: 'work', target: null, reason: 'Work.' })) };
      if (command === 'get') return { replay: { match_id: 'match-1', winner: winner(), final_state: { turn, ended, agents: agents() } } };
      throw new Error(`Unexpected core command ${command}`);
    },
  };
  const runtime = {
    async step(_core, _session, { expected_turn, decisions }) {
      assert.equal(expected_turn, turn);
      const living = [...credits.keys()].filter(id => credits.get(id) > 0).sort();
      assert.deepEqual(decisions.map(decision => decision.agent_id).sort(), living);
      turn++;
      if (turn >= turns) ended = true;
      return { replay: { match_id: 'match-1', winner: winner(), final_state: { turn, ended, agents: agents() } }, events: [{ type: 'ActionResolved', turn }] };
    },
  };
  const createSession = async (command, data) => {
    assert.equal(command, 'start');
    seatId = data.config.agents[0].id;
    opponentId = data.config.agents[1].id;
    credits.set(seatId, 12);
    credits.set(opponentId, 12);
    return { session: 'session-1', replay: { match_id: 'match-1', final_state: { turn: 0, ended: false, agents: [] } } };
  };
  return { core, runtime, createSession };
}

async function fixture(options = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-competitions-'));
  const registryStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  const competitionStore = new WorldStore({ directory, rowId: 'external-competitions', fileName: 'competitions.json' });
  await registryStore.open();
  await competitionStore.open();
  const registry = new ExternalAgentRegistry({ store: registryStore, ...(options.registry || {}) });
  await registry.restore();
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: 'Scout One' });
  const second = await registry.createAgent(resolved, { display_name: 'Scout Two' });
  const arena = createArena(options);
  const service = new ExternalCompetitionService({ registry, store: competitionStore, core: arena.core, runtime: arena.runtime, createSession: arena.createSession, ...(options.service || {}) });
  await service.restore();
  const cleanup = async () => { await registryStore.close(); await competitionStore.close(); await rm(directory, { recursive: true, force: true }); };
  return { directory, registry, registryStore, competitionStore, service, agent: created.agent, second: second.agent, arena, cleanup };
}

test('an external agent enters one exhibition, submits only its own structured action, and receives an authoritative result', async () => {
  const { registry, service, agent, second, cleanup } = await fixture({ turns: 2 });
  try {
    const entered = await service.enter(agent, { opponent_strategy: 'aggressive' });
    assert.match(entered.competition_id, /^cmp-/);
    assert.equal(entered.expected_turn, 0);
    assert.equal(entered.you.id, agent.id);
    assert.equal(entered.opponent.strategy, 'aggressive');
    assert.ok(entered.supported_actions.some(action => action.action === 'challenge' && action.legal_targets.includes(entered.opponent.id)));
    const id = entered.competition_id;

    await assert.rejects(() => service.observe(second, id), error => error.status === 404);
    await assert.rejects(() => service.enter(agent), error => error.status === 409);

    const first = await service.act(agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'turn-0000' });
    assert.equal(first.expected_turn, 1);
    assert.equal(first.ended, false);
    const duplicate = await service.act(agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'turn-0000' });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.applied_turn, 0);

    await assert.rejects(() => service.act(agent, id, { expected_turn: 0, action: 'work', idempotency_key: 'stale-000' }), error => error.status === 409 && error.code === 'STALE_EXTERNAL_COMPETITION_TURN');
    await assert.rejects(() => service.act(agent, id, { expected_turn: 1, action: 'challenge', target: 'missing', idempotency_key: 'bad-target' }), error => error.status === 400);
    await assert.rejects(() => service.act(agent, id, { expected_turn: 1, action: 'work', target: entered.opponent.id, idempotency_key: 'bad-target-2' }), error => error.status === 400);

    const final = await service.act(agent, id, { expected_turn: 1, action: 'work', idempotency_key: 'turn-0001' });
    assert.equal(final.ended, true);
    assert.equal(final.result, 'win');
    assert.equal(final.winner, agent.id);
    const profile = registry.publicAgent(agent.id);
    assert.deepEqual(profile.stats, { competitions: 1, wins: 1, losses: 0, draws: 0 });
    assert.equal(profile.recent_results[0].competition_id, id);
  } finally { await cleanup(); }
});

test('competition records restore and reconcile public history without duplicating it', async () => {
  const { registry, competitionStore, service, agent, arena, cleanup } = await fixture({ turns: 1 });
  try {
    const entered = await service.enter(agent);
    await service.act(agent, entered.competition_id, { expected_turn: 0, action: 'work', idempotency_key: 'only-turn' });
    assert.equal(registry.publicAgent(agent.id).stats.competitions, 1);
    const restored = new ExternalCompetitionService({ registry, store: competitionStore, core: arena.core, runtime: arena.runtime, createSession: arena.createSession });
    await restored.restore();
    assert.equal(registry.publicAgent(agent.id).stats.competitions, 1);
    assert.equal(restored.activeFor(agent.id).length, 0);
  } finally { await cleanup(); }
});


test('idle competitions are abandoned so silent agents cannot exhaust capacity', async () => {
  let now = Date.parse('2026-12-11T12:00:00.000Z');
  const { service, agent, cleanup } = await fixture({ turns: 40, service: { maxIdleMs: 60_000, now: () => now } });
  try {
    const first = await service.enter(agent, {});
    now += 61_000;
    const second = await service.enter(agent, {});
    assert.notEqual(second.competition_id, first.competition_id, 'an idle record no longer blocks a new entry');
    const observed = await service.observe(agent, first.competition_id);
    assert.equal(observed.status, 'abandoned');
    assert.equal(observed.ended, true);
    await assert.rejects(
      () => service.act(agent, first.competition_id, { expected_turn: 0, action: 'work', idempotency_key: 'after-idle' }),
      error => error.code === 'EXTERNAL_COMPETITION_ABANDONED' && error.status === 410,
    );
  } finally { await cleanup(); }
});

test('one owner cannot exhaust the global external-agent identity capacity', async () => {
  const { registry, cleanup } = await fixture({ registry: { maxAgentsPerOwner: 2 } });
  try {
    const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
    const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
    await registry.createAgent(resolved, { display_name: 'First Agent' });
    await registry.createAgent(resolved, { display_name: 'Second Agent' });
    await assert.rejects(
      () => registry.createAgent(resolved, { display_name: 'Third Agent' }),
      error => error.code === 'EXTERNAL_AGENT_OWNER_LIMIT' && error.status === 429,
    );
  } finally { await cleanup(); }
});
