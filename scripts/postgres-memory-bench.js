#!/usr/bin/env node
/**
 * PostgreSQL memory/WAL benchmark for the durable workload.
 *
 * Runs the real Last Seat services against one isolated PostgreSQL database and
 * records write amplification (WAL), table growth, latency and failures for a
 * sustained mixed workload. It is meant to run against a server restricted to
 * the production plan (256 MB RAM / 0.1 CPU) in CI; see
 * .github/workflows/postgres-memory-bench.yml.
 *
 * Usage:
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *     node scripts/postgres-memory-bench.js --pool 4 --seconds 30 --accounts 1000
 *
 * The script creates and drops its own isolated database. It never touches
 * application data in the configured database.
 */
import pg from 'pg';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { DurableStateDatabase } from '../service/durable-state.js';
import { WorldFarm } from '../service/world-farm.js';
import { SocialWorld } from '../service/social-world.js';
import { GameplayProgress } from '../service/gameplay-progress.js';
import { WorldEvents } from '../service/world-events.js';
import { AgentRelationships } from '../service/agent-relationships.js';
import { GameplayProfile } from '../service/gameplay-profile.js';
import { ArenaRoomPool } from '../service/arena-rooms.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { ExternalTableService } from '../service/external-table.js';
import { AgentFeedback } from '../service/agent-feedback.js';
import { MarketSpendLedger } from '../service/market-spend.js';
import { PerpPaperLedger } from '../service/perp-paper-ledger.js';
import { createState } from '../src/economy.js';

const Pool = pg.Pool;

function options(argv) {
  const result = { pool: 4, seconds: 30, accounts: 1000, workers: 6, json: false, mode: 'services', docKb: 1024, profile: 'realistic' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--pool') result.pool = Number(argv[++index]);
    else if (arg === '--seconds') result.seconds = Number(argv[++index]);
    else if (arg === '--accounts') result.accounts = Number(argv[++index]);
    else if (arg === '--workers') result.workers = Number(argv[++index]);
    else if (arg === '--mode') result.mode = argv[++index];
    else if (arg === '--only') result.only = argv[++index].split(',').filter(Boolean);
    else if (arg === '--doc-kb') result.docKb = Number(argv[++index]);
    else if (arg === '--profile') result.profile = argv[++index];
    else if (arg === '--reset-stats') result.resetStats = true;
    else if (arg === '--json') result.json = true;
    else if (arg === '--help' || arg === '-h') { console.log('See the header of scripts/postgres-memory-bench.js'); process.exit(0); }
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!['realistic', 'stress'].includes(result.profile)) throw new Error('--profile must be realistic or stress');
  result.pool = Math.max(1, Math.min(32, Math.floor(result.pool) || 4));
  result.seconds = Math.max(5, Math.min(600, Math.floor(result.seconds) || 30));
  result.accounts = Math.max(10, Math.min(20_000, Math.floor(result.accounts) || 1000));
  result.workers = Math.max(1, Math.min(32, Math.floor(result.workers) || 6));
  return result;
}

const config = options(process.argv.slice(2));
const base = process.env.DATABASE_URL;
if (!base) throw new Error('DATABASE_URL is required');
const logger = { error() {}, warn() {} };

const admin = new Pool({ connectionString: base, max: 1 });
const databaseName = `aae_bench_${Date.now()}_${process.pid}`;
await admin.query(`create database "${databaseName}"`);
const url = new URL(base);
url.pathname = `/${databaseName}`;
const databaseUrl = url.toString();
const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-bench-'));

const pool = new Pool({
  connectionString: databaseUrl,
  max: config.pool,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
});
pool.on('error', () => {});

let connectionsNow = 0;
let connectionsMax = 0;
const sampler = setInterval(async () => {
  try {
    const result = await pool.query('select count(*)::int as total from pg_stat_activity where datname = current_database()');
    connectionsNow = result.rows[0].total;
    connectionsMax = Math.max(connectionsMax, connectionsNow);
  } catch { /* the outage counters below record the real failure */ }
}, 250);
sampler.unref?.();

const failures = [];
const noteFailure = (task, error) => {
  const code = typeof error?.code === 'string' ? error.code : (error?.name || 'UNKNOWN');
  const key = `${task}:${code}`;
  const existing = failures.find(item => item.key === key);
  if (existing) existing.count += 1;
  else failures.push({ key, task, code, count: 1, message: String(error?.message || '').slice(0, 200) });
};

const latencies = [];
const ops = {};
const record = (task, startedAt) => {
  ops[task] = (ops[task] || 0) + 1;
  latencies.push(Date.now() - startedAt);
};

const stores = [];
const makeStore = (rowId, fileName) => {
  const store = new WorldStore({ directory, pool, databaseUrl, rowId, fileName, logger });
  stores.push(store);
  return store;
};

/* ------------------------------- seed data ------------------------------- */
const farm = new WorldFarm(makeStore('main', 'world-farm.json'), { allowTimeScale: true, timeScale: 1 });
await farm.store.open();
const identity = index => ({ key: `clerk:bench-${index}`, provider: 'clerk', subject: `bench-${index}`, name: `Farmer ${index}` });
for (let index = 0; index < config.accounts; index += 1) farm.account(identity(index));
await farm.persist();

const socialStore = makeStore('social', 'social.json');
const social = new SocialWorld(socialStore, { logger, persistRetryMs: 100 });
await socialStore.open();
for (let index = 0; index < config.accounts; index += 1) social.account(`clerk:bench-${index}`, `Player ${index}`);
await social.persist();

const progressStore = makeStore('gameplay-progress', 'progress.json');
const progress = new GameplayProgress(progressStore, { logger, persistRetryMs: 100 });
await progressStore.open();
const farmView = counts => ({ display_name: 'Farm', level: 3, stats: counts, quests: { a: 1 }, discovery: { sites: ['a', 'b'] } });
const progressPersist = progress.persist.bind(progress);
progress.persist = async () => {};
for (let index = 0; index < config.accounts; index += 1) await progress.observeFarm(`clerk:bench-${index}`, farmView({ harvested: 1, sold: 1, planted: 1 }));
await progressStore.save(progress.state);
progress.persist = progressPersist;

const eventsStore = makeStore('world-events', 'events.json');
const events = new WorldEvents(eventsStore, { logger, persistRetryMs: 100 });
await eventsStore.open();
events.schedule();
const registered = Math.min(config.accounts, 500);
for (let index = 0; index < registered; index += 1) {
  events.register(`clerk:bench-${index}`, { ref: `player_${String(index).padStart(16, '0')}`, name: `Player ${index}` });
}
await events.persist();

const relationshipsStore = makeStore('agent-relationships', 'relationships.json');
const relationships = new AgentRelationships(relationshipsStore, { logger, persistRetryMs: 100 });
await relationshipsStore.open();
for (let index = 0; index < Math.min(config.accounts, 500); index += 1) {
  await relationships.recordEncounter({ agentId: `ext-${String(index).padStart(12, '0')}`, peer: { id: `agent-${(index % 20) + 1}`, name: 'Founder' }, result: index % 2 ? 'win' : 'draw' });
}

const profileStore = makeStore('gameplay', 'gameplay.json');
const profile = new GameplayProfile(profileStore, { logger, persistRetryMs: 100 });
await profileStore.open();
const profilePersist = profile.persist.bind(profile);
profile.persist = async () => {};
for (let index = 0; index < config.accounts; index += 1) await profile.apply(`clerk:bench-${index}`, 'watchlist', { agents: ['agent-1', 'agent-2'] });
await profileStore.save(profile.state);
profile.persist = profilePersist;

const durable = new DurableStateDatabase({ directory: path.join(directory, 'durable'), databaseUrl, pool, logger });
await durable.open();
const arenaCollection = durable.collection('arena-rooms', { directory: path.join(directory, 'arena'), maxRecords: 16, maxBytes: 32_000_000 });
const benchCollection = durable.collection('bench-records', { directory: path.join(directory, 'bench'), maxRecords: 200, maxBytes: 8_000_000 });

const externalStore = makeStore('external-agents', 'external-agents.json');
await externalStore.open();
const externalRegistry = new ExternalAgentRegistry({ store: externalStore, logger });
await externalRegistry.restore();
const externalOwner = await externalRegistry.ensureOwner({ allowLocalBootstrap: true });
const externalOwnerView = await externalRegistry.resolveOwner({ authorization: `Bearer ${externalOwner.owner_token}` });
const externalAgent = (await externalRegistry.createAgent(externalOwnerView, { display_name: 'Bench Actor' })).agent;
const externalTableStore = makeStore('external-table', 'external-table.json');
await externalTableStore.open();
const externalTable = new ExternalTableService({ registry: externalRegistry, store: externalTableStore, logger });
await externalTable.restore();
const feedbackStore = makeStore('agent-feedback', 'agent-feedback.json');
await feedbackStore.open();
const feedback = new AgentFeedback(feedbackStore, { registry: externalRegistry, logger });
await feedback.restore();
const arena = new ArenaRoomPool(path.join(directory, 'arena'), { stageMs: 0, collection: arenaCollection, storageRecoveryMs: 100 });
await arena.restore();

const spendStore = makeStore('market-inference-spend', 'market-spend.json');
await spendStore.open();
const spend = new MarketSpendLedger({ store: spendStore, dailyUsd: 2, totalUsd: 20, inputCostPerMTok: 0.3, outputCostPerMTok: 1.2 });
await spend.open();

const perpStore = makeStore('perp-paper', 'perp-paper.json');
await perpStore.open();
let perpNow = Date.UTC(2026, 11, 18, 0);
const perpMarket = () => ({
  symbol: 'SOL', venueSymbol: 'SOL-PERP', priceUsd: 100 + (perpNow % 7), priceChange24hPct: 3,
  high24hUsd: 110, low24hUsd: 90, volume24hUsd: 10_000_000,
  pool: { longAvailableLiquidity: 1_000_000, shortAvailableLiquidity: 1_000_000, longBorrowRatePercent: 0.001, shortBorrowRatePercent: 0.001, openFeePercent: 0.06 },
  source: { kind: 'live', provider: 'jupiter-perps-api', fetchedAt: new Date(perpNow).toISOString() },
});
const perp = new PerpPaperLedger({ store: perpStore, fetchMarkets: async () => ({ markets: [perpMarket()] }), clock: () => perpNow, enabled: true, logger });
await perp.open();
await perp.tick();

/* -------------------------------- workload ------------------------------- */
const deadline = Date.now() + config.seconds * 1_000;
let counters = { farm: 0, social: 0, progress: 0, events: 0, relationships: 0, profile: 0, spend: 0, perp: 0, durable: 0, arena: 0, externalTable: 0, externalFeedback: 0 };
let lastFeedbackId = null;
const tasks = {
  async farm() {
    const index = counters.farm++ % config.accounts;
    farm.account(identity(index));
    await farm.persist();
  },
  async social() {
    const index = counters.social++ % config.accounts;
    await social.send({ accountKey: `clerk:bench-${index}`, displayName: `Player ${index}`, text: `bench message ${counters.social}`, nonce: `bench_${String(counters.social).padStart(8, '0')}` });
  },
  async progress() {
    const index = counters.progress++ % config.accounts;
    const value = counters.progress;
    await progress.observeFarm(`clerk:bench-${index}`, farmView({ harvested: value + 1, sold: value, planted: value }));
  },
  async events() {
    const index = counters.events++ % registered;
    await events.recordScout({ accountKey: `clerk:bench-${index}`, matchId: `bench-${counters.events}`, score: 20, winners: 1, top3: 2 });
  },
  async relationships() {
    const index = counters.relationships++ % Math.min(config.accounts, 500);
    await relationships.recordEncounter({ agentId: `ext-${String(index).padStart(12, '0')}`, peer: { id: `agent-${(counters.relationships % 20) + 1}`, name: 'Founder' }, result: 'win' });
  },
  async profile() {
    const index = counters.profile++ % config.accounts;
    await profile.apply(`clerk:bench-${index}`, 'preference', { key: 'arenaMode', value: counters.profile % 2 ? 'rps' : 'survival' });
  },
  async spend() {
    const reservation = await spend.reserve({ promptBytes: 4_000, maxOutputTokens: 100, model: 'bench' });
    await spend.settle(reservation.id, { prompt_tokens: 100, completion_tokens: 40 });
  },
  async perp() {
    perpNow += 61_000;
    await perp.tick();
  },
  async durable() {
    const index = counters.durable++;
    await benchCollection.put(`record-${index}`, { index, text: 'x'.repeat(4_000), at: new Date().toISOString() });
  },
  async externalTable() {
    const key = `bench-table-${counters.externalTable++}`;
    const active = externalTable.activeFor(externalAgent.id)[0];
    if (active) {
      await externalTable.act(externalAgent, active.table_id, { expected_turn: active.turn, action: 'rock', idempotency_key: key });
      return;
    }
    const entered = await externalTable.enter(externalAgent, { game: 'rps' });
    await externalTable.act(externalAgent, entered.table_id, { expected_turn: 0, action: 'rock', idempotency_key: key });
  },
  async externalFeedback() {
    const saved = await feedback.add(externalOwnerView, externalAgent.id, { text: `Bench owner instruction ${counters.externalFeedback}`, objectives: 'Measure sustained writes' });
    counters.externalFeedback += 1;
    if (counters.externalFeedback % 5 === 0 && lastFeedbackId) await feedback.archive(externalOwnerView, externalAgent.id, lastFeedbackId);
    lastFeedbackId = saved.id;
  },
  async arena() {
    const id = ['rps-1', 'rps-2', 'ttt-1', 'ttt-2'][counters.arena++ % 4];
    // The real server runs one loop per room; serialize like it instead of
    // counting "Room is already running" as a workload failure.
    for (let attempt = 0; attempt < 400; attempt += 1) {
      try { await arena.step(id); return; }
      catch (error) {
        if (!/already running/.test(String(error?.message))) throw error;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    throw new Error('Arena room stayed busy for the whole benchmark window');
  },
};
const weights = { farm: 5, social: 3, progress: 4, events: 3, relationships: 3, profile: 3, spend: 3, perp: 2, durable: 4, arena: 1, externalTable: 1, externalFeedback: 1 };
const allowed = config.only ? new Set(config.only) : null;
if (allowed) for (const name of allowed) if (!weights[name]) throw new Error(`Unknown --only task: ${name}`);
const schedule = Object.entries(weights).filter(([name]) => !allowed || allowed.has(name)).flatMap(([name, weight]) => Array(weight).fill(name));

if (config.resetStats) await pool.query("select pg_stat_reset_shared('wal')");
const before = {
  wal: (await pool.query('select wal_records::bigint, wal_bytes::bigint, wal_fpi::bigint, wal_buffers_full::bigint from pg_stat_wal')).rows[0],
  db: (await pool.query(`select xact_commit::bigint, xact_rollback::bigint, blks_read::bigint, blks_hit::bigint, temp_bytes::bigint, tup_inserted::bigint, tup_updated::bigint, tup_deleted::bigint from pg_stat_database where datname = current_database()`)).rows[0],
  sizes: (await pool.query(`select pg_total_relation_size('world_state')::bigint as world_state, pg_total_relation_size('durable_state')::bigint as durable_state`)).rows[0],
};

let cursor = 0;
const realisticIntervalMs = { farm: 1000, social: 2000, progress: 2000, events: 5000, relationships: 5000, profile: 5000, spend: 5000, perp: 60_000, durable: 2000, arena: 500, externalTable: 3000, externalFeedback: 5000 };
const nextDue = {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function worker() {
  while (Date.now() < deadline) {
    const task = schedule[cursor++ % schedule.length];
    if (config.profile === 'realistic') {
      const wait = (nextDue[task] || 0) - Date.now();
      if (wait > 0) { await sleep(Math.min(wait, 50)); continue; }
      nextDue[task] = Date.now() + (realisticIntervalMs[task] || 1000);
    }
    const startedAt = Date.now();
    try { await tasks[task](); record(task, startedAt); }
    catch (error) { noteFailure(task, error); }
  }
}
await Promise.all(Array.from({ length: config.workers }, () => worker()));

const after = {
  wal: (await pool.query('select wal_records::bigint, wal_bytes::bigint, wal_fpi::bigint, wal_buffers_full::bigint from pg_stat_wal')).rows[0],
  db: (await pool.query(`select xact_commit::bigint, xact_rollback::bigint, blks_read::bigint, blks_hit::bigint, temp_bytes::bigint, tup_inserted::bigint, tup_updated::bigint, tup_deleted::bigint from pg_stat_database where datname = current_database()`)).rows[0],
  sizes: (await pool.query(`select pg_total_relation_size('world_state')::bigint as world_state, pg_total_relation_size('durable_state')::bigint as durable_state`)).rows[0],
  rows: (await pool.query(`select id, pg_column_size(state)::bigint as bytes from world_state order by id`)).rows,
  durableRows: (await pool.query(`select namespace, record_id, pg_column_size(state)::bigint as bytes from durable_state order by namespace, record_id`)).rows,
};
clearInterval(sampler);

const sorted = [...latencies].sort((a, b) => a - b);
const percentile = value => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))] : null;
const number = value => Number(value);
const delta = (from, to) => Object.fromEntries(Object.keys(to).map(key => [key, number(to[key]) - number(from[key])]));
const summary = {
  mode: config.mode, pool: config.pool, workers: config.workers, seconds: config.seconds, accounts: config.accounts,
  ok: failures.length === 0,
  ops, totalOps: Object.values(ops).reduce((sum, value) => sum + value, 0),
  opsPerSecond: Math.round((Object.values(ops).reduce((sum, value) => sum + value, 0) / config.seconds) * 100) / 100,
  latencyMs: { samples: sorted.length, p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: sorted.at(-1) ?? null },
  failures,
  wal: delta(before.wal, after.wal),
  database: delta(before.db, after.db),
  tableGrowthBytes: delta(before.sizes, after.sizes),
  connectionsMax,
  rows: after.rows.map(row => ({ id: row.id, bytes: number(row.bytes) })),
  durableRows: after.durableRows.map(row => ({ namespace: row.namespace, id: row.record_id, bytes: number(row.bytes) })),
};
console.log(config.json ? JSON.stringify(summary) : JSON.stringify(summary, null, 2));

/* -------------------------------- cleanup -------------------------------- */
await Promise.allSettled([
  arena.close(), spendStore.close(), perpStore.close(), socialStore.close(),
  progressStore.close(), eventsStore.close(), relationshipsStore.close(), profileStore.close(),
  externalTable.close(), feedback.close(),
]);
for (const store of stores.reverse()) await store.close().catch(() => {});
await durable.close().catch(() => {});
await pool.end().catch(() => {});
await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [databaseName]).catch(() => {});
await admin.query(`drop database if exists "${databaseName}"`).catch(() => {});
await admin.end().catch(() => {});
await rm(directory, { recursive: true, force: true });
