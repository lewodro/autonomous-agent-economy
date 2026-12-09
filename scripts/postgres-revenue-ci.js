import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { RevenueLedger } from '../service/revenue-ledger.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; the revenue ledger CI never falls back to in-memory storage');
const Pool = pg.Pool || pg.default?.Pool;

const TREASURY = 'A9AKqsipV53biLSB9ZFZZwMcRsqQ9MS5m3Wzw6HpwQMh';
const SENDER = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SIGNATURE = '5'.padEnd(64, '1');

async function isolatedDatabase() {
  const name = `aae_revenue_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`create database "${name}"`);
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async close() {
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]);
      await admin.query(`drop database if exists "${name}"`);
      await admin.end();
    },
  };
}

async function openLedger(databaseUrlForTest, directory) {
  const store = await new WorldStore({ directory, databaseUrl: databaseUrlForTest }).open();
  const ledger = new RevenueLedger({ store });
  await ledger.open();
  return { store, ledger };
}

function receiptRpc(transaction) {
  return {
    calls: [],
    async call(method, params) {
      this.calls.push({ method, params });
      return transaction;
    },
  };
}

function creditedTransaction({ expected, fee = 5_000, error = null } = {}) {
  return {
    slot: 777,
    blockTime: 1_766_000_000,
    meta: {
      err: error,
      fee,
      preBalances: [1_000_000_000, 0],
      postBalances: [1_000_000_000 - fee, expected],
    },
    transaction: { message: { accountKeys: [SENDER, TREASURY] } },
  };
}

test('recorded revenue persists across restart and duplicates reuse the same event', { timeout: 120_000 }, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-revenue-cash-'));
  let opened = null;
  try {
    opened = await openLedger(database.url, directory);
    const first = await opened.ledger.record({
      source: 'hosted_inference', amountMicroUsd: 2_000_000, referenceId: 'invoice:inference:0001',
      actor: 'clerk:operator', metadata: { model: 'deepseek-flash' },
    });
    assert.equal(first.duplicate, false);
    assert.equal(first.event.status, 'recorded');
    assert.equal(first.event.amount_micro_usd, 2_000_000);
    assert.equal(first.event.explorer_url, null);

    const duplicate = await opened.ledger.record({
      source: 'hosted_inference', amountMicroUsd: 2_000_000, referenceId: 'invoice:inference:0001',
      actor: 'clerk:operator',
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.event.id, first.event.id);

    const summary = await opened.ledger.summary();
    assert.equal(summary.gross_revenue_micro_usd, 2_000_000);
    assert.equal(summary.gross_revenue_usd, '2.000000');

    await opened.store.close();
    opened = null;

    opened = await openLedger(database.url, directory);
    const rows = await opened.ledger.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].reference_id, 'invoice:inference:0001');
    assert.deepEqual(rows[0].metadata, { model: 'deepseek-flash' });
    const afterRestart = await opened.ledger.summary();
    assert.equal(afterRestart.gross_revenue_micro_usd, 2_000_000);
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('concurrent identical references create exactly one ledger row', { timeout: 120_000 }, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-revenue-race-'));
  let opened = null;
  try {
    opened = await openLedger(database.url, directory);
    const results = await Promise.all(Array.from({ length: 5 }, () => opened.ledger.record({
      source: 'agent_marketplace', amountMicroUsd: 750_000, referenceId: 'sale:agent:0001', actor: 'clerk:operator',
    })));
    assert.equal(new Set(results.map(result => result.event.id)).size, 1, 'all records point at one event');
    assert.equal(results.filter(result => !result.duplicate).length, 1, 'exactly one insert wins');
    assert.equal((await opened.ledger.list()).length, 1);
    const summary = await opened.ledger.summary();
    assert.equal(summary.gross_revenue_micro_usd, 750_000, 'concurrency never double-counts');
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('on-chain receipts are recognized only after the treasury is verifiably credited', { timeout: 120_000 }, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-revenue-verify-'));
  let opened = null;
  try {
    opened = await openLedger(database.url, directory);
    const recorded = await opened.ledger.record({
      source: 'jupiter_integration_fee', amountMicroUsd: 1_500_000, referenceId: 'swap:fee:0001',
      actor: 'clerk:operator', onChainSignature: SIGNATURE, expectedLamports: 1_000,
    });
    assert.equal(recorded.event.status, 'pending_verification');
    assert.equal(recorded.event.explorer_url, `https://solscan.io/tx/${SIGNATURE}`);

    const before = await opened.ledger.summary();
    assert.equal(before.gross_revenue_micro_usd, 0, 'pending receipts are not recognized revenue');
    assert.equal(before.pending_verification_micro_usd, 1_500_000);
    assert.equal(before.by_source.jupiter_integration_fee.pending_micro_usd, 1_500_000);

    const rpc = receiptRpc(creditedTransaction({ expected: 2_000 }));
    const verified = await opened.ledger.verifyOnChain(recorded.event.id, { rpc, treasuryAddress: TREASURY });
    assert.equal(verified.verified, true);
    assert.equal(verified.event.status, 'verified');
    assert.equal(verified.event.verified_lamports, 2_000);
    assert.equal(verified.event.verification.treasury_address, TREASURY);
    assert.equal(verified.event.verification.treasury_delta_lamports, 2_000);
    assert.equal(rpc.calls[0].method, 'getTransaction');
    assert.equal(rpc.calls[0].params[0], SIGNATURE);

    const after = await opened.ledger.summary();
    assert.equal(after.gross_revenue_micro_usd, 1_500_000);
    assert.equal(after.onchain_verified_revenue_micro_usd, 1_500_000);
    assert.equal(after.pending_verification_micro_usd, 0);

    const idempotent = await opened.ledger.verifyOnChain(recorded.event.id, { rpc, treasuryAddress: TREASURY });
    assert.equal(idempotent.verified, true);
    assert.equal(idempotent.duplicate, true);
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('under-credited, missing and failed transactions are never recognized', { timeout: 120_000 }, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-revenue-mismatch-'));
  let opened = null;
  try {
    opened = await openLedger(database.url, directory);
    const record = reference => opened.ledger.record({
      source: 'jupiter_integration_fee', amountMicroUsd: 1_000_000, referenceId: reference,
      actor: 'clerk:operator', onChainSignature: SIGNATURE, expectedLamports: 1_000,
    });

    const under = await record('swap:fee:under');
    const short = await opened.ledger.verifyOnChain(under.event.id, { rpc: receiptRpc(creditedTransaction({ expected: 999 })), treasuryAddress: TREASURY });
    assert.equal(short.verified, false);
    assert.equal(short.reason, 'insufficient_treasury_credit');
    assert.equal((await opened.ledger.list())[0].status, 'pending_verification');

    const missing = await record('swap:fee:missing');
    const absent = await opened.ledger.verifyOnChain(missing.event.id, { rpc: receiptRpc(null), treasuryAddress: TREASURY });
    assert.equal(absent.verified, false);
    assert.equal(absent.reason, 'transaction_not_found');

    const failedReceipt = await record('swap:fee:failed');
    await assert.rejects(
      opened.ledger.verifyOnChain(failedReceipt.event.id, {
        rpc: receiptRpc(creditedTransaction({ expected: 2_000, error: { InstructionError: [0, 'Custom'] } })),
        treasuryAddress: TREASURY,
      }),
      error => error.code === 'TRANSACTION_FAILED',
    );

    const absentTreasury = await record('swap:fee:wrong-account');
    const notCredited = await opened.ledger.verifyOnChain(absentTreasury.event.id, {
      rpc: receiptRpc({ ...creditedTransaction({ expected: 2_000 }), transaction: { message: { accountKeys: [SENDER, 'So11111111111111111111111111111111111111112'] } } }),
      treasuryAddress: TREASURY,
    });
    assert.equal(notCredited.verified, false);
    assert.equal(notCredited.reason, 'treasury_not_in_transaction');

    const summary = await opened.ledger.summary();
    assert.equal(summary.gross_revenue_micro_usd, 0, 'mismatched receipts never become revenue');
    assert.equal(summary.pending_verification_micro_usd, 4_000_000);
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});

test('paper, simulated, deposit, volume and internal-credit values are rejected', { timeout: 120_000 }, async () => {
  const database = await isolatedDatabase();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aae-revenue-forbidden-'));
  let opened = null;
  try {
    opened = await openLedger(database.url, directory);
    for (const source of ['paper_profit', 'simulated_balance', 'user_deposit', 'trading_volume', 'internal_credit']) {
      await assert.rejects(
        opened.ledger.record({ source, amountMicroUsd: 1_000_000, referenceId: `bad:${source}`, actor: 'clerk:operator' }),
        error => error.code === 'INVALID_REVENUE_SOURCE',
        `${source} must be rejected`,
      );
    }
    await assert.rejects(
      opened.ledger.record({ source: 'hosted_inference', amountMicroUsd: 0, referenceId: 'bad:zero', actor: 'clerk:operator' }),
      error => error.code === 'INVALID_REVENUE_AMOUNT',
    );
    await assert.rejects(
      opened.ledger.record({ source: 'jupiter_integration_fee', amountMicroUsd: 1_000_000, referenceId: 'bad:no-expected', actor: 'clerk:operator', onChainSignature: SIGNATURE }),
      error => error.code === 'INVALID_ONCHAIN_RECEIPT',
    );
    await assert.rejects(
      opened.ledger.record({ source: 'jupiter_integration_fee', amountMicroUsd: 1_000_000, referenceId: 'bad:sig', actor: 'clerk:operator', onChainSignature: 'not-a-signature!', expectedLamports: 1 }),
      error => error.code === 'INVALID_SIGNATURE',
    );
    assert.equal((await opened.ledger.list()).length, 0);
  } finally {
    if (opened) await opened.store.close();
    await rm(directory, { recursive: true, force: true });
    await database.close();
  }
});
