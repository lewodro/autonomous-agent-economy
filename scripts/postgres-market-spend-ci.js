import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { MarketSpendLedger } from '../service/market-spend.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const Pool = pg.Pool || pg.default?.Pool;

test('PostgreSQL reserves model spending and a round lease across independent store instances', async () => {
  const rowId = `market-spend-test-${randomUUID()}`;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lastseat-market-spend-'));
  const stores = [];
  try {
    const open = async () => {
      const store = new WorldStore({directory, databaseUrl, rowId, fileName: 'market-spend.json'});
      stores.push(store);
      const ledger = new MarketSpendLedger({store, dailyUsd: 0.001, totalUsd: 0.005,
        inputCostPerMTok: 0.3, outputCostPerMTok: 1.2});
      await ledger.open();
      return ledger;
    };
    const first = await open();
    const reservation = await first.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'});
    const second = await open();
    await assert.rejects(() => second.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'}), {code: 'MARKET_SPEND_LIMIT'});
    await first.settle(reservation.id, {prompt_tokens: 100, completion_tokens: 50});
    const next = await second.reserve({promptBytes: 1000, maxOutputTokens: 100, model: 'deepseek-flash'});
    assert.equal(next.reservedMicro, 840);
    const lease = await first.acquireRound();
    await assert.rejects(() => second.acquireRound(), {code: 'MARKET_ROUND_IN_PROGRESS'});
    await first.releaseRound(lease);
    const restarted = await open();
    assert.equal(restarted.view().totalReservedOrSpentUsd, 0.00093);
  } finally {
    await Promise.all(stores.map(store => store.close()));
    const cleanup = new Pool({connectionString: databaseUrl, max: 1});
    try {await cleanup.query('delete from world_state where id=$1', [rowId]);}
    finally {await cleanup.end();}
    await rm(directory, {recursive: true, force: true});
  }
});
