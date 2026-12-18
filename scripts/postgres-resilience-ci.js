/**
 * PostgreSQL outage and recovery suite.
 *
 * Runs every durable subsystem against a real PostgreSQL database through a
 * TCP fault proxy. Each test interrupts the connection at the network layer,
 * verifies fail-closed behaviour while PostgreSQL is unreachable, then
 * verifies that the retry/recovery path persists without duplicates or lost
 * writes. No external network or paid inference is used.
 *
 * Requires DATABASE_URL. The isolated database is created and dropped by the
 * test itself; it never touches application data in the configured database.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createFaultProxy } from './pg-fault-proxy.js';
import { WorldStore } from '../service/world-store.js';
import { DurableStateDatabase } from '../service/durable-state.js';
import { ArenaRoomPool } from '../service/arena-rooms.js';
import { ArenaCumulativeStats } from '../service/arena-stats.js';
import { ArenaSurvivalService } from '../service/arena-survival.js';
import { CompoundGame } from '../service/compound-game.js';
import { SocialWorld } from '../service/social-world.js';
import { GameplayProgress } from '../service/gameplay-progress.js';
import { WorldEvents, reportPoints } from '../service/world-events.js';
import { AgentRelationships } from '../service/agent-relationships.js';
import { GameplayProfile } from '../service/gameplay-profile.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalCompetitionService } from '../service/external-competitions.js';
import { ExternalLeagueService } from '../service/external-league.js';
import { MarketSpendLedger } from '../service/market-spend.js';
import { MarketForecastAdapter } from '../service/market-model.js';
import { PerpPaperLedger } from '../service/perp-paper-ledger.js';
import { createState } from '../src/economy.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; the PostgreSQL resilience suite never falls back to JSON');

const Pool = pg.Pool || pg.default?.Pool;

function isolatedUrl(name) {
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function isolatedDatabase() {
  const name = `aae_resilience_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`create database "${name}"`);
  return {
    name,
    url: isolatedUrl(name),
    async close() {
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]);
      await admin.query(`drop database if exists "${name}"`);
      await admin.end();
    },
  };
}

const target = new URL(databaseUrl);
const database = await isolatedDatabase();
const proxy = await createFaultProxy({ targetHost: target.hostname, targetPort: Number(target.port || 5432) });
const appUrl = proxy.urlFor(database.url);
const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-resilience-'));
const appPool = new Pool({
  connectionString: appUrl,
  max: 8,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 1_000,
  ssl: /sslmode=require|render\.com/.test(appUrl) ? { rejectUnauthorized: false } : undefined,
});
appPool.on('error', () => {});

after(async () => {
  await appPool.end().catch(() => {});
  await proxy.close();
  await database.close();
  await rm(directory, { recursive: true, force: true });
});

function makeStore(rowId) {
  return new WorldStore({
    directory: path.join(directory, 'world'),
    databaseUrl: appUrl,
    pool: appPool,
    rowId,
    fileName: `${rowId}.json`,
    logger: { error() {} },
  });
}

const durable = new DurableStateDatabase({
  directory: path.join(directory, 'durable'),
  databaseUrl: appUrl,
  pool: appPool,
  logger: { error() {} },
});
await durable.open();

async function waitFor(predicate, { timeoutMs = 5_000, intervalMs = 30, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function withOutage(operation) {
  await proxy.down();
  try { return await operation(); } finally { await proxy.up(); }
}

function jsonResponse(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return {
    ok: true,
    async json() { return structuredClone(value); },
    body: {
      getReader() {
        let done = false;
        return {
          async read() {
            if (done) return { done: true };
            done = true;
            return { done: false, value: bytes };
          },
          async cancel() {},
        };
      },
    },
  };
}

function createArena({ turns = 2 } = {}) {
  const agentConfig = (id, name, strategy, credits = 12) => ({
    id, name, sprite: 'assets/agents/01-founder.png', strategy, personality: strategy,
    prompt: '', model: `mock/${strategy}`, provider: 'mock', starting_credits: credits,
    wallet_enabled: false, inference: null,
  });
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

test('WorldStore and DurableStateCollection queues recover after a PostgreSQL outage', async () => {
  const store = makeStore('resilience-world');
  await store.open();
  await store.save({ v: 1 });
  await store.save({ v: 2 });
  const collection = durable.collection('resilience-records', {
    directory: path.join(directory, 'resilience-records'), maxRecords: 100, maxBytes: 1_000_000,
  });
  await collection.put('alpha', { n: 1 });
  await collection.put('beta', { n: 1 });

  await proxy.down();
  try {
    await assert.rejects(store.save({ v: 3 }));
    await assert.rejects(store.save({ v: 4 }), 'a failed queued write must not poison later writes');
    await assert.rejects(collection.put('alpha', { n: 2 }));
    await assert.rejects(collection.delete('beta'), 'delete must not hang on a failed queue');
  } finally {
    await proxy.up();
  }

  await store.save({ v: 5 });
  const reopened = makeStore('resilience-world');
  await reopened.open();
  assert.deepEqual(await reopened.load(), { v: 5 });
  assert.equal(reopened.revision, store.revision);

  await collection.put('alpha', { n: 3 });
  assert.deepEqual(await collection.get('alpha'), { n: 3 });
  await collection.delete('beta');
  assert.equal(await collection.get('beta'), null);
  await collection.put('gamma', { ok: true });
  assert.deepEqual(await collection.get('gamma'), { ok: true });
});

test('Arena rooms and cumulative statistics fail closed and resume without duplicate settlements', async () => {
  const arenaDirectory = path.join(directory, 'arena');
  const collection = durable.collection('arena-rooms', {
    directory: path.join(arenaDirectory, 'durable'), maxRecords: 500, maxBytes: 16_000_000,
  });
  const arena = new ArenaRoomPool(arenaDirectory, { stageMs: 0, collection, storageRecoveryMs: 100 });
  await arena.restore();
  assert.equal(arena.listRooms().length, 4);
  await arena.step('rps-1');
  const beforeSaved = await collection.get('rps-1');
  const settledBefore = beforeSaved.state.matches.filter(match => match.status === 'settled').length;
  assert.ok(settledBefore >= 1, 'a completed step is checkpointed');

  await proxy.down();
  try {
    await assert.rejects(arena.step('rps-1'), error => error.name === 'StorageError' && error.status === 503);
    assert.equal(arena.health().status, 'degraded');
    assert.ok(arena.health().failedRooms.includes('rps-1'));
  } finally {
    await proxy.up();
  }
  assert.deepEqual(await collection.get('rps-1'), beforeSaved, 'a failed checkpoint keeps the last committed state');
  assert.equal(arena.getRoom('rps-1').state.matches.filter(match => match.status === 'settled').length, settledBefore);

  await arena.step('rps-1');
  assert.equal(arena.health().status, 'ok');
  const recoveredSaved = await collection.get('rps-1');
  assert.equal(recoveredSaved.state.matches.filter(match => match.status === 'settled').length, settledBefore + 1);
  const reopened = new ArenaRoomPool(arenaDirectory, { stageMs: 0, collection, storageRecoveryMs: 100 });
  await reopened.restore();
  assert.equal(reopened.getRoom('rps-1').state.matches.filter(match => match.status === 'settled').length, settledBefore + 1);

  const statsStore = makeStore('arena-cumulative');
  await statsStore.open();
  const stats = new ArenaCumulativeStats(statsStore, { logger: { error() {} } });
  await stats.restore();
  const added = stats.recordRooms(arena.runs());
  assert.ok(added >= 1);
  await stats.persist();
  assert.equal(stats.health().status, 'ok');
  const rpsBefore = stats.snapshot().games.rps.matches;
  const survivalResult = {
    match_id: 'survival-resilience-outage-1',
    completed_at: new Date().toISOString(),
    winner_id: 'agent-1',
    agents: [
      { id: 'agent-1', name: 'Founder', won: true, metrics: { attacks_landed: 2, target_changes: 1, final_placement: 1 } },
      { id: 'agent-2', name: 'Trader', won: false, metrics: { attacks_landed: 1, target_changes: 0, final_placement: 2 } },
    ],
  };
  await proxy.down();
  try {
    assert.equal(stats.recordSurvival([survivalResult]), 1);
    await assert.rejects(stats.persist());
    assert.equal(stats.health().status, 'degraded');
    assert.equal(stats.health().reconciliation_pending, true);
  } finally {
    await proxy.up();
  }
  await stats.persist();
  assert.equal(stats.health().status, 'ok');
  assert.equal(stats.health().reconciliation_pending, false);

  const freshStats = new ArenaCumulativeStats(makeStore('arena-cumulative'), { logger: { error() {} } });
  await freshStats.restore();
  assert.equal(freshStats.snapshot().games.survival.matches, 1);
  assert.equal(freshStats.snapshot().games.rps.matches, rpsBefore);
  assert.equal(freshStats.recordSurvival([survivalResult]), 0, 'retrying the same Survival settlement never double counts');
  assert.equal(freshStats.recordRooms(arena.runs()), 0, 'already counted room matches are not counted twice');

  await arena.step('rps-2');
  assert.equal(freshStats.recordRooms(arena.runs()), 1);
  assert.equal(freshStats.recordRooms(arena.runs()), 0);
  await freshStats.persist();
  const finalStats = new ArenaCumulativeStats(makeStore('arena-cumulative'), { logger: { error() {} } });
  await finalStats.restore();
  assert.equal(finalStats.snapshot().games.rps.matches, rpsBefore + 1);
});

test('Survival persists match transitions across an outage without losing the match sequence', async () => {
  const profiles = () => createState().agents;
  const simulate = (config, number) => ({
    match_id: `survival-resilience-${number}`,
    status: 'active',
    round: 0,
    sequence: 0,
    last_updated_at: new Date(0).toISOString(),
    seed: config.seed,
    config: { agents: config.agents.map(agent => ({ id: agent.id, name: agent.name, sprite: agent.sprite, strategy: agent.strategy })) },
    agents: config.agents.map((agent, index) => ({ id: agent.id, status: 'alive', metrics: { final_placement: index + 1 } })),
    obstacles: [],
    engagements: [],
    leader_id: config.agents[0].id,
    events: [],
  });
  const fakeCore = {
    async request(payload) {
      if (payload.command === 'arena-survival-start') return { simulation: simulate(payload.config, payload.config.match_number) };
      if (payload.command === 'arena-survival-validate') return { simulation: payload.simulation };
      if (payload.command === 'arena-survival-import') return { imported: true };
      throw new Error(`Unexpected Survival command ${payload.command}`);
    },
  };
  const collection = durable.collection('survival', {
    directory: path.join(directory, 'survival-durable'), maxRecords: 50, maxBytes: 2_000_000,
  });
  const options = { profiles, collection, storageId: 'resilience', seedFactory: () => 731, syncFolder: async () => {} };
  const service = new ArenaSurvivalService(fakeCore, path.join(directory, 'survival'), options);
  await service.restore();
  assert.equal(service.health().status, 'ok');
  assert.equal(service.health().match_id, 'survival-resilience-1');

  await proxy.down();
  try {
    await assert.rejects(service.startMatch(2));
  } finally {
    await proxy.up();
  }
  await service.startMatch(3);
  const saved = await collection.get('resilience');
  assert.equal(saved.next_match, 4);
  assert.equal(saved.current.match_id, 'survival-resilience-3');

  const restored = new ArenaSurvivalService(fakeCore, path.join(directory, 'survival'), options);
  await restored.restore();
  assert.equal(restored.health().status, 'ok');
  assert.equal(restored.health().match_id, 'survival-resilience-3');
});

test('Compound completed history retries after an outage and restores without loss or duplicates', async () => {
  let now = 1_000_000;
  const compoundDirectory = path.join(directory, 'compound');
  const historyCollection = durable.collection('compound-history', {
    directory: path.join(compoundDirectory, 'durable'), maxRecords: 50, maxBytes: 4_000_000,
  });
  const options = {
    profiles: () => [{ id: 'founder', name: 'Founder', strategy: 'systems' }],
    roundSeconds: 300,
    minimumRoundSeconds: 0,
    lobbySeconds: 5,
    historyCollection,
    historyRetryMs: 100,
    now: () => now,
  };
  const game = new CompoundGame(compoundDirectory, options);
  await game.restore();
  await game.restoreHistory();
  game.join('owner-a', { name: 'Alice' });
  const active = game.startRound('owner-a');
  assert.equal(active.phase, 'active');

  try {
    await proxy.down();
    game.finish('timer');
    await waitFor(() => game.health().status === 'degraded', { label: 'Compound degraded history' });
    assert.equal(game.health().history_pending, true);
    await new Promise(resolve => setTimeout(resolve, 260));
    assert.equal(game.health().status, 'degraded', 'retry loop keeps reporting degraded while PostgreSQL is down');
    await proxy.up();
    await waitFor(() => game.health().status === 'ok' && game.health().history_pending === false, {
      timeoutMs: 8_000, label: 'Compound history retry',
    });
  } finally {
    if (!proxy.online) await proxy.up();
  }

  const durableHistory = await historyCollection.get('history');
  assert.equal(durableHistory.results.length, 1);
  assert.equal(durableHistory.results[0].session_id, 'compound-1');

  const fresh = new CompoundGame(compoundDirectory, options);
  await fresh.restore();
  await fresh.restoreHistory();
  assert.equal(fresh.health().status, 'ok');
  assert.equal(fresh.snapshot().results.length, 1);
  assert.equal(fresh.snapshot().results[0].session_id, 'compound-1');
  assert.ok(fresh.state.round >= 1);
  await game.close();
  await fresh.close();
});

test('Social messages rejected during an outage persist together after recovery', async () => {
  const store = makeStore('social-resilience');
  await store.open();
  let now = Date.parse('2026-12-10T10:00:00.000Z');
  const account = 'clerk:resilience-social';
  const options = { now: () => now, logger: { error() {} }, persistRetryMs: 100 };
  const social = new SocialWorld(store, options);
  await social.restore();
  await social.send({ accountKey: account, displayName: 'Ada', text: 'before outage', nonce: 'nonce_aaaaaaaa' });

  now += 1_500;
  await proxy.down();
  try {
    await assert.rejects(social.send({ accountKey: account, displayName: 'Ada', text: 'during outage', nonce: 'nonce_bbbbbbbb' }));
    assert.equal(social.health().status, 'degraded');
    assert.equal(social.health().persistence_pending, true);
    await assert.rejects(social.send({ accountKey: account, displayName: 'Ada', text: 'during outage', nonce: 'nonce_bbbbbbbb' }),
      'a replayed nonce must not report success while its write is unpersisted');
  } finally {
    if (!proxy.online) await proxy.up();
  }
  await waitFor(() => social.health().status === 'ok', { timeoutMs: 8_000, label: 'Social retry after outage' });
  const retried = new SocialWorld(makeStore('social-resilience'), options);
  await retried.restore();
  assert.ok(retried.history({ accountKey: account }).some(message => message.text === 'during outage'),
    'the failed message is persisted by retry without another user write');

  now += 1_500;
  await social.send({ accountKey: account, displayName: 'Ada', text: 'after recovery', nonce: 'nonce_cccccccc' });
  const fresh = new SocialWorld(makeStore('social-resilience'), options);
  await fresh.restore();
  const texts = fresh.history({ accountKey: account }).map(message => message.text);
  for (const text of ['before outage', 'during outage', 'after recovery']) {
    assert.ok(texts.includes(text), `missing persisted message: ${text}`);
  }
  assert.equal(texts.filter(text => text === 'during outage').length, 1);
  await social.close(); await retried.close(); await fresh.close();
});

test('Gameplay progress persists farm deltas that failed during an outage', async () => {
  const store = makeStore('progress-resilience');
  await store.open();
  let now = Date.parse('2026-12-10T12:00:00.000Z');
  const account = 'clerk:resilience-progress';
  const options = { now: () => now, logger: { error() {} }, persistRetryMs: 100 };
  const progress = new GameplayProgress(store, options);
  await progress.restore();
  const farmView = (harvested, sold, planted) => ({
    display_name: 'Progress Farmer', level: 1, stats: { harvested, sold, planted }, quests: {}, discovery: { sites: [] },
  });
  await progress.observeFarm(account, farmView(0, 0, 0));

  await proxy.down();
  try {
    await assert.rejects(progress.observeFarm(account, farmView(2, 1, 1)));
    assert.equal(progress.health().status, 'degraded');
    assert.equal(progress.health().persistence_pending, true);
  } finally {
    await proxy.up();
  }
  await waitFor(() => progress.health().status === 'ok', { timeoutMs: 8_000, label: 'Progress retry after outage' });
  const retried = new GameplayProgress(makeStore('progress-resilience'), options);
  await retried.restore();
  assert.equal(retried.publicPlayer(account).activity.totals.harvests, 2);
  assert.equal(retried.publicPlayer(account).activity.totals.sales, 1);

  await progress.observeFarm(account, farmView(4, 2, 2));
  const fresh = new GameplayProgress(makeStore('progress-resilience'), options);
  await fresh.restore();
  assert.equal(fresh.publicPlayer(account).activity.totals.harvests, 4);
  assert.equal(fresh.publicPlayer(account).activity.totals.sales, 2);
  await progress.close(); await retried.close(); await fresh.close();
});

test('World Events scout awards keep idempotency after a failed persist', async () => {
  const store = makeStore('events-resilience');
  await store.open();
  let now = Date.parse('2026-12-07T06:00:00.000Z');
  const account = 'clerk:resilience-events';
  const ref = 'player_cccccccccccccccc';
  const options = { now: () => now, logger: { error() {} }, persistRetryMs: 100 };
  const events = new WorldEvents(store, options);
  await events.restore();
  events.register(account, { ref, name: 'Ada' });
  await events.persist();
  const first = await events.recordScout({ accountKey: account, matchId: 'survival-9-1', score: 40, winners: 1, top3: 2 });
  assert.equal(first.duplicate, false);
  const secondInput = { accountKey: account, matchId: 'survival-9-2', score: 50, winners: 1, top3: 2 };
  const thirdInput = { accountKey: account, matchId: 'survival-9-3', score: 70, winners: 2, top3: 3 };

  await proxy.down();
  try {
    await assert.rejects(events.recordScout(secondInput));
    assert.equal(events.health().status, 'degraded');
    assert.equal(events.health().persistence_pending, true);
    await assert.rejects(events.recordScout(secondInput), 'duplicate scout retry must fail closed while unpersisted');
  } finally {
    await proxy.up();
  }
  await waitFor(() => events.health().status === 'ok', { timeoutMs: 8_000, label: 'World Events retry after outage' });
  const retried = new WorldEvents(makeStore('events-resilience'), options);
  await retried.restore();
  const recovered = retried.board(account).active.you;
  assert.equal(recovered.matches, 2);
  assert.equal(recovered.points, first.points + reportPoints(secondInput));

  const replay = await events.recordScout(secondInput);
  assert.equal(replay.duplicate, true);
  const third = await events.recordScout(thirdInput);
  assert.equal(third.duplicate, false);
  assert.equal((await events.recordScout(secondInput)).duplicate, true);

  const fresh = new WorldEvents(makeStore('events-resilience'), options);
  await fresh.restore();
  const standings = fresh.board(account).active.you;
  assert.equal(standings.matches, 3);
  assert.equal(standings.points, first.points + reportPoints(secondInput) + reportPoints(thirdInput));
  await events.close(); await retried.close(); await fresh.close();
});

test('Agent relationships rejected during an outage persist after recovery', async () => {
  const store = makeStore('relationships-resilience');
  await store.open();
  let now = Date.parse('2026-12-13T10:00:00.000Z');
  const agent = 'ext-aaaaaaaaaaaa';
  const options = { now: () => now, logger: { error() {} }, persistRetryMs: 100 };
  const relationships = new AgentRelationships(store, options);
  await relationships.restore();

  await proxy.down();
  try {
    await assert.rejects(relationships.recordEncounter({ agentId: agent, peer: { id: 'agent-1', name: 'Founder' }, result: 'win' }));
    assert.equal(relationships.health().status, 'degraded');
    assert.equal(relationships.health().persistence_pending, true);
  } finally {
    await proxy.up();
  }
  await waitFor(() => relationships.health().status === 'ok', { timeoutMs: 8_000, label: 'Relationships retry after outage' });
  const recovered = new AgentRelationships(makeStore('relationships-resilience'), options);
  await recovered.restore();
  assert.equal(recovered.view(agent).relationships.find(item => item.agent_id === 'agent-1')?.familiarity, 1,
    'the failed encounter is persisted by retry without another encounter');

  await relationships.recordEncounter({ agentId: agent, peer: { id: 'ext-bbbbbbbbbbbb', name: 'Bo' }, result: 'draw' });
  const fresh = new AgentRelationships(makeStore('relationships-resilience'), options);
  await fresh.restore();
  const view = fresh.view(agent).relationships;
  assert.equal(view.find(item => item.agent_id === 'agent-1')?.familiarity, 1);
  assert.equal(view.find(item => item.agent_id === 'ext-bbbbbbbbbbbb')?.familiarity, 1);
  await relationships.close(); await recovered.close(); await fresh.close();
});

test('Gameplay profiles persist failed updates after a PostgreSQL outage', async () => {
  const store = makeStore('gameplay-profile-resilience');
  await store.open();
  const account = 'clerk:resilience-profile';
  const options = { now: () => '2026-12-13T10:00:00.000Z', logger: { error() {} }, persistRetryMs: 100 };
  const profiles = new GameplayProfile(store, options);
  await profiles.restore();
  await profiles.apply(account, 'watchlist', { agents: ['agent-1'] });

  await proxy.down();
  try {
    await assert.rejects(profiles.apply(account, 'rivalry', { agent_id: 'agent-2', record: { matches: 2, wins: 1, losses: 1, draws: 0 } }));
    assert.equal(profiles.health().status, 'degraded');
    assert.equal(profiles.health().persistence_pending, true);
  } finally {
    await proxy.up();
  }
  await waitFor(() => profiles.health().status === 'ok', { timeoutMs: 8_000, label: 'Gameplay profile retry after outage' });
  const fresh = new GameplayProfile(makeStore('gameplay-profile-resilience'), options);
  await fresh.restore();
  const profile = fresh.profile(account);
  assert.deepEqual(profile.watchlist, ['agent-1']);
  assert.equal(profile.rivalries['agent-2'].matches, 2);
  await fresh.apply(account, 'preference', { key: 'arenaMode', value: 'rps' });
  assert.equal(fresh.profile(account).preferences.arenaMode, 'rps');
  await profiles.close(); await fresh.close();
});

test('External agent registry and competitions remain durable across a failed mutation', async () => {
  const registryStore = makeStore('external-registry');
  const competitionStore = makeStore('external-competitions');
  await registryStore.open();
  await competitionStore.open();
  const registry = new ExternalAgentRegistry({ store: registryStore, logger: { error() {} } });
  await registry.restore();
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: 'Scout One' });
  const agent = created.agent;
  const arena = createArena({ turns: 2 });
  const service = new ExternalCompetitionService({
    registry, store: competitionStore, core: arena.core, runtime: arena.runtime, createSession: arena.createSession, logger: { error() {} },
  });
  await service.restore();

  await proxy.down();
  try {
    await assert.rejects(registry.createAgent(resolved, { display_name: 'Outage Scout' }));
    await assert.rejects(service.enter(agent));
  } finally {
    await proxy.up();
  }
  assert.equal(registry.publicAgents().length, 1, 'a failed registry mutation does not leave a partial agent');

  const second = await registry.createAgent(resolved, { display_name: 'After Recovery' });
  assert.ok(second.agent.id);
  const entered = await service.enter(agent);
  assert.match(entered.competition_id, /^cmp-/);
  await assert.rejects(() => service.enter(agent), error => error.status === 409);

  const freshRegistry = new ExternalAgentRegistry({ store: makeStore('external-registry'), logger: { error() {} } });
  await freshRegistry.restore();
  assert.equal(freshRegistry.publicAgents().length, 2);
  const freshService = new ExternalCompetitionService({
    registry: freshRegistry, store: makeStore('external-competitions'), core: arena.core, runtime: arena.runtime, createSession: arena.createSession, logger: { error() {} },
  });
  await freshService.restore();
  assert.equal(freshService.activeFor(agent.id).length, 1);
});

test('External league pairing recovers from an outage without a poisoned queue', async () => {
  const registryStore = makeStore('league-registry');
  const leagueStore = makeStore('external-league');
  await registryStore.open();
  await leagueStore.open();
  const registry = new ExternalAgentRegistry({ store: registryStore, logger: { error() {} } });
  await registry.restore();
  const makeAgent = async name => {
    const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
    const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
    const created = await registry.createAgent(resolved, { display_name: name });
    return { owner: resolved, agent: created.agent };
  };
  const first = await makeAgent('League Alpha');
  const second = await makeAgent('League Beta');
  const clock = { value: Date.now() };
  const arena = createArena({ turns: 10 });
  const league = new ExternalLeagueService({
    registry, store: leagueStore, core: arena.core, runtime: arena.runtime, createSession: arena.createSession,
    now: () => clock.value, turnDeadlineMs: 1000, logger: { error() {} },
  });
  await league.restore();

  await proxy.down();
  try {
    await assert.rejects(league.queue(first.agent));
  } finally {
    await proxy.up();
  }
  const before = await leagueStore.load();
  assert.equal((before?.queue || []).length, 0, 'a failed queue mutation is not durable');
  assert.equal((before?.matches || []).length, 0);

  const queued = await league.queue(first.agent);
  assert.equal(queued.queued, true);
  const paired = await league.queue(second.agent);
  assert.equal(paired.queued, false);
  assert.ok(paired.match);

  const saved = await leagueStore.load();
  assert.equal(saved.queue.length, 0);
  assert.equal(Object.keys(saved.records).length, 1);
  assert.ok(saved.records[paired.match.league_id]);
  const restarted = new ExternalLeagueService({
    registry, store: makeStore('external-league'), core: arena.core, runtime: arena.runtime, createSession: arena.createSession,
    now: () => clock.value, turnDeadlineMs: 1000, logger: { error() {} },
  });
  await restarted.restore();
  assert.ok(restarted.state.records[paired.match.league_id]);
});

test('Market spend ledger blocks paid inference during an outage and settles after recovery', async () => {
  const store = makeStore('market-spend-resilience');
  await store.open();
  const now = Date.parse('2026-12-10T01:00:00.000Z');
  const ledger = new MarketSpendLedger({
    store, dailyUsd: 2, totalUsd: 20, inputCostPerMTok: 0.3, outputCostPerMTok: 1.2, clock: () => now,
  });
  await ledger.open();
  assert.equal(ledger.configured, true);
  assert.equal(ledger.ready, true);
  let requests = 0;
  const adapter = new MarketForecastAdapter({
    config: {
      configured: true, provider: 'test', model: 'deepseek-flash', endpoint: 'https://example.test/chat/completions',
      apiKey: 'test', maxTokens: 100, retries: 2, temperature: 0.2, timeoutMs: 5000,
      inputCostPerMTok: 0.3, outputCostPerMTok: 1.2,
    },
    spendLedger: ledger, requireSpend: true, now: () => now, logger: { warn() {} },
    fetchImpl: async () => {
      requests++;
      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({
          probability_yes: 0.55, confidence: 0.4,
          rationale: 'Recent observed evidence offers only a modest lean above the neutral base rate.',
          evidence: [], key_uncertainties: [],
        }) } }],
        usage: { prompt_tokens: 100, completion_tokens: 60 },
      });
    },
  });
  const profile = { id: 'agent-2', name: 'Trader', strategy: 'trader' };
  const observation = { market: { question: 'Resilience event?', rules: ['Resolves yes on recovery.'] } };

  await proxy.down();
  try {
    const blocked = await adapter.forecast(profile, observation);
    assert.equal(blocked.ok, false);
    assert.equal(requests, 0, 'paid inference must not run without a durable spending reservation');
    await assert.rejects(ledger.acquireRound());
    assert.equal(ledger.ready, true);
  } finally {
    await proxy.up();
  }
  const result = await adapter.forecast(profile, observation);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(requests, 1);
  assert.equal(ledger.view().dailyLimitUsd, 2);
  assert.equal(ledger.view().totalLimitUsd, 20);
  assert.equal(ledger.view().pendingReservations, 0);
  const spent = ledger.view().totalReservedOrSpentUsd;
  assert.ok(spent > 0);
  const lease = await ledger.acquireRound();
  await assert.rejects(ledger.acquireRound(), { code: 'MARKET_ROUND_IN_PROGRESS' });
  await ledger.releaseRound(lease);

  const reopened = new MarketSpendLedger({
    store: makeStore('market-spend-resilience'), dailyUsd: 2, totalUsd: 20,
    inputCostPerMTok: 0.3, outputCostPerMTok: 1.2, clock: () => now,
  });
  await reopened.open();
  assert.equal(reopened.view().totalReservedOrSpentUsd, spent);
  assert.equal(reopened.view().pendingReservations, 0);
});

test('Paper perpetuals keep positions and save again after a PostgreSQL outage', async () => {
  const store = makeStore('perp-paper-resilience');
  await store.open();
  let now = Date.UTC(2026, 11, 10, 4);
  const pool = {
    longAvailableLiquidity: 1_000_000, shortAvailableLiquidity: 1_000_000,
    longBorrowRatePercent: 0.001, shortBorrowRatePercent: 0.001, openFeePercent: 0.06,
  };
  const market = at => ({
    symbol: 'SOL', venueSymbol: 'SOL-PERP', priceUsd: 100, priceChange24hPct: 3,
    high24hUsd: 103, low24hUsd: 95, volume24hUsd: 10_000_000, pool,
    source: { kind: 'live', provider: 'jupiter-perps-api', fetchedAt: new Date(at).toISOString() },
  });
  const fetchMarkets = async () => ({ markets: [market(now)] });
  const ledger = new PerpPaperLedger({ store, fetchMarkets, clock: () => now, enabled: true, logger: { warn() {}, error() {} } });
  await ledger.open();
  await ledger.tick();
  const positionsBefore = Object.values(ledger.state.agents).reduce((sum, book) => sum + book.positions.length, 0);
  assert.ok(positionsBefore >= 1, 'a live liquid market opens at least one paper position');

  await proxy.down();
  try {
    now += 31 * 60_000;
    await assert.rejects(ledger.tick());
    assert.equal(ledger.disabledByConflict, false, 'a transient outage is not a competing-writer conflict');
  } finally {
    await proxy.up();
  }
  await ledger.tick();
  assert.equal(ledger.lastSavedAt, now);
  const savedState = await store.load();
  assert.equal(savedState.updatedAt, new Date(now).toISOString());
  assert.deepEqual(savedState.agents, ledger.state.agents);
  assert.equal(Object.values(savedState.agents).reduce((sum, book) => sum + book.positions.length, 0), positionsBefore);

  const reopened = new PerpPaperLedger({ store: makeStore('perp-paper-resilience'), fetchMarkets, clock: () => now, enabled: true, logger: { warn() {}, error() {} } });
  await reopened.open();
  assert.deepEqual(reopened.state.agents, ledger.state.agents);
  assert.equal(Object.values(reopened.state.agents).reduce((sum, book) => sum + book.positions.length, 0), positionsBefore);
});

const rustCore = path.join(root, 'rust/target/debug/table-core');
const webDist = path.join(root, 'web/dist');
const serverSkip = existsSync(rustCore) && existsSync(webDist)
  ? false
  : 'requires built Rust core and web/dist (run npm run build first)';

test('Production server reports database outage honestly and recovers cleanly', { skip: serverSkip }, async () => {
  const matchesDirectory = await mkdtemp(path.join(os.tmpdir(), 'aae-resilience-server-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '0',
      MATCHES_DIR: matchesDirectory,
      DATABASE_URL: appUrl,
      PUBLIC_ORIGIN: 'https://lastseat.ing',
      HOST_SESSION_SECRET: 'resilience-ci-session-secret-000000000000000000',
      DATABASE_POOL_MAX: '8',
      DATABASE_HEALTH_TIMEOUT_MS: '500',
      DATABASE_HEALTH_CACHE_MS: '150',
      DATABASE_HEALTH_FAILURE_CACHE_MS: '200',
      MARKET_MODELS_ENABLED: '0',
      MARKET_RESEARCH_AUTO_MS: '0',
      MARKET_QUOTE_REFRESH_MS: '0',
      MARKET_DISCOVERY_MS: '15000',
      MARKET_PERP_PAPER_ENABLED: '0',
      WORLD_INFERENCE_CREDITS_ENABLED: '0',
      ENABLE_PUBLIC_MODEL_INFERENCE: 'false',
      EXTERNAL_AGENTS_WORLD_ENABLED: 'false',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: 'false',
      WORLD_SOL_PAYOUTS_ENABLED: '0',
      PREDICTIONS_ENABLED: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const getJson = async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: await response.json() };
  };
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not start:\n${stdout}\n${stderr}`)), 60_000);
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`server exited during startup (${code}):\n${stdout}\n${stderr}`)); });
      const check = () => {
        if (/"event":"server_started"/.test(stdout)) {
          const match = stdout.match(/"port":(\d+)/);
          if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
        }
      };
      child.stdout.on('data', check);
      check();
    });

    const healthy = await getJson(`${base}/api/health`);
    assert.equal(healthy.status, 200, JSON.stringify(healthy.body));
    assert.equal(healthy.body.ok, true);
    assert.equal(healthy.body.application, 'ready');
    assert.equal(healthy.body.storage, 'ok');
    assert.equal(healthy.body.database.ok, true);
    assert.equal(healthy.body.database.reachable, true);
    assert.equal((await getJson(`${base}/api/ready`)).status, 200);

    await proxy.down();
    try {
      await waitFor(async () => (await fetch(`${base}/api/health`)).status === 503, { timeoutMs: 8_000, intervalMs: 100, label: 'degraded health' });
      const health = await getJson(`${base}/api/health`);
      assert.equal(health.status, 503);
      assert.equal(health.body.ok, false);
      assert.equal(health.body.application, 'degraded');
      assert.equal(health.body.storage, 'unavailable');
      assert.equal(health.body.database.ok, false);
      assert.equal(health.body.database.status, 'unavailable');
      assert.equal(health.body.database.reachable, false);
      assert.equal(health.body.production_storage.status, 'unavailable');
      const ready = await getJson(`${base}/api/ready`);
      assert.equal(ready.status, 503);
      assert.equal(ready.body.ok, false);
      assert.equal(ready.body.ready, false);
      assert.equal(ready.body.storage, 'unavailable');
      const status = await getJson(`${base}/api/status`);
      assert.equal(status.status, 200);
      assert.equal(status.body.ok, false);
      assert.equal(status.body.status, 'degraded');
      assert.equal(status.body.database.status, 'unavailable');
      assert.equal(status.body.database.reachable, false);
      assert.equal(status.body.components.find(component => component.id === 'database').state, 'degraded');
    } finally {
      await proxy.up();
    }

    await waitFor(async () => (await fetch(`${base}/api/health`)).status === 200, { timeoutMs: 15_000, intervalMs: 150, label: 'recovered health' });
    const recovered = await getJson(`${base}/api/health`);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.ok, true);
    assert.equal(recovered.body.application, 'ready');
    assert.equal(recovered.body.storage, 'ok');
    assert.equal(recovered.body.database.ok, true);
    assert.equal(recovered.body.production_storage.status, 'ok');
    const ready = await getJson(`${base}/api/ready`);
    assert.equal(ready.status, 200);
    assert.equal(ready.body.ready, true);
    const status = await getJson(`${base}/api/status`);
    assert.equal(status.status, 200);
    assert.equal(status.body.ok, true);
    assert.equal(status.body.status, 'operational');
    assert.equal(status.body.database.status, 'ok');
    assert.equal(status.body.database.reachable, true);
    assert.equal(status.body.components.find(component => component.id === 'database').state, 'operational');

    child.kill('SIGTERM');
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not shut down:\n${stdout}\n${stderr}`)), 20_000);
      child.once('exit', exitCode => { clearTimeout(timer); resolve(exitCode); });
    });
    assert.equal(code, 0, `clean shutdown expected:\n${stdout}\n${stderr}`);
    assert.match(stdout, /"event":"server_shutdown_complete"/);
  } finally {
    if (!proxy.online) await proxy.up();
    if (child.exitCode === null) child.kill('SIGKILL');
    await rm(matchesDirectory, { recursive: true, force: true });
  }
});
