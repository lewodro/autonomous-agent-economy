import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEMO_PROGRAM_ID,
  base58Decode,
  base58Encode,
  buildMemoTransaction,
  commitForecastHash,
  createEphemeralPayer,
  DevnetRpc,
  verifyForecastProof,
  tamperedForecastProof,
} from '../service/forecast-commitment.js';
import { forecastCommitmentHash } from '../service/market-research.js';

test('base58 round trips public keys and blockhashes', () => {
  const bytes = Buffer.from(new Uint8Array(32).map((_, index) => index + 1));
  const encoded = base58Encode(bytes);
  assert.match(encoded, /^[1-9A-HJ-NP-Za-km-z]+$/);
  assert.deepEqual(base58Decode(encoded), bytes);
  assert.deepEqual(base58Decode(base58Encode(Buffer.from([0, 0, 1]))), Buffer.from([0, 0, 1]));
  assert.throws(() => base58Decode('0OIl'), /Invalid base58/);
});

test('the Devnet transaction contains only a memo instruction', () => {
  const payer = createEphemeralPayer();
  const blockhash = base58Encode(Buffer.alloc(32, 7));
  const hash = 'a'.repeat(64);
  const transaction = buildMemoTransaction({ payer, blockhash, memo: `LASTSEAT:${hash}` });
  // Signature count (1), 64-byte signature, then header + 2 keys + blockhash.
  assert.equal(transaction[0], 1);
  assert.equal(transaction.length > 1 + 64 + 3 + 2 + 64 + 32, true);
  assert.equal(payer.publicKey.length, 32);
  assert.equal(base58Decode(MEMO_PROGRAM_ID).length, 32);
  assert.equal(transaction.includes(Buffer.from(`LASTSEAT:${hash}`, 'utf8')), true);
  // A system transfer would encode the system program id as another key.
  assert.equal(transaction.includes(base58Decode('11111111111111111111111111111111')), false);
});

test('commitment only reports success after a confirmed Devnet memo', async () => {
  const calls = [];
  const rpc = {
    async health() { calls.push('health'); return 'ok'; },
    async airdrop() { calls.push('airdrop'); return 'airdrop-sig'; },
    async balance() { calls.push('balance'); return { value: 10_000_000 }; },
    async latestBlockhash() { calls.push('blockhash'); return { blockhash: base58Encode(Buffer.alloc(32, 5)), lastValidBlockHeight: 9 }; },
    async sendTransaction(transaction) { calls.push('send'); assert.equal(transaction.length > 96, true); return 'transaction-sig'; },
    async status() { calls.push('status'); return { value: [{ confirmationStatus: 'confirmed', err: null, slot: 42 }] }; },
  };
  const result = await commitForecastHash({ hash: 'b'.repeat(64), rpc, sleep: () => {}, logger: null });
  assert.equal(result.network, 'devnet');
  assert.equal(result.signature, 'transaction-sig');
  assert.equal(result.slot, 42);
  assert.equal(result.noTransfer, true);
  assert.equal(result.explorerUrl.includes('cluster=devnet'), true);
  assert.deepEqual(calls, ['health', 'airdrop', 'balance', 'blockhash', 'send', 'status']);

  const unavailable = {
    ...rpc,
    async balance() { return { value: 0 }; },
    async sendTransaction() { throw new Error('must not send'); },
  };
  await assert.rejects(
    () => commitForecastHash({ hash: 'c'.repeat(64), rpc: unavailable, sleep: () => {}, retries: 2, logger: null }),
    error => error.code === 'AIRDROP_UNAVAILABLE',
  );
});

test('Devnet RPC surfaces JSON-RPC errors instead of inventing a result', async () => {
  const rpc = new DevnetRpc({
    fetchImpl: async () => ({
      ok: true,
      async json() { return { error: { code: -32602, message: 'invalid param' } }; },
    }),
  });
  await assert.rejects(() => rpc.health(), /invalid param/);
});

test('verification recomputes the hash, checks the memo and rejects tampering', () => {
  const payload = {
    version: 1, agentId: 'agent-4', marketId: 'MKT-1', createdAt: '2026-12-05T00:00:00.000Z',
    probabilityYes: 0.62, confidence: 0.7, action: 'buy_yes', marketImpliedYes: 0.6,
    marketCloseTime: 4_102_444_800, model: 'qwen2.5:1.5b',
  };
  const hash = forecastCommitmentHash(payload);
  const decision = {
    commitment: {
      hash,
      payload,
      onChain: {signature: '1111111111111111111111111111111111111111111111111111111111111111', cluster: 'devnet', memo: `LASTSEAT:${hash}`},
    },
  };
  const valid = verifyForecastProof(decision);
  assert.equal(valid.ok, true);
  assert.equal(valid.hashMatches, true);
  assert.equal(valid.memoMatches, true);
  assert.equal(valid.reason, null);

  const transaction = {transaction: {message: {instructions: [{program: 'spl-memo', parsed: `LASTSEAT:${hash}`}]}}};
  assert.equal(verifyForecastProof(decision, {transaction}).finalized, true);

  const tampered = {...decision, commitment: {...decision.commitment, hash: 'f'.repeat(64)}};
  const bad = verifyForecastProof(tampered);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'HASH_MISMATCH');

  const proof = tamperedForecastProof(decision);
  assert.equal(proof.ok, true);
  assert.notEqual(proof.tamperedHash, proof.originalHash);
  assert.equal(proof.changedField, 'probabilityYes');
  assert.equal(verifyForecastProof({commitment: {hash: proof.tamperedHash, payload: {...payload, probabilityYes: proof.tamperedValue}}}).hashMatches, true);
});

test('finalization can be required before a commitment is reported', async () => {
  const statuses = [
    {value: [{confirmationStatus: 'confirmed', err: null, slot: 1}]},
    {value: [{confirmationStatus: 'finalized', err: null, slot: 2}]},
  ];
  let calls = 0;
  const rpc = {
    async health() { return 'ok'; },
    async airdrop() { return null; },
    async balance() { return {value: 10_000_000}; },
    async latestBlockhash() { return {blockhash: base58Encode(Buffer.alloc(32, 4)), lastValidBlockHeight: 10}; },
    async sendTransaction() { return 'sig'; },
    async status() { return statuses[calls++]; },
  };
  const result = await commitForecastHash({hash: 'd'.repeat(64), rpc, requireFinalized: true, sleep: () => {}, logger: null});
  assert.equal(result.confirmationStatus, 'finalized');
  assert.ok(result.finalizedAt);
  assert.equal(calls, 2);
});

test('latestBlockhash normalizes real Solana RPC result.value shape', async () => {
  const blockhash = base58Encode(Buffer.alloc(32, 9));
  const rpc = new DevnetRpc({
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {jsonrpc:'2.0', id:1, result:{context:{slot:42}, value:{blockhash, lastValidBlockHeight:123}}};
      },
    }),
  });
  const latest = await rpc.latestBlockhash();
  assert.equal(latest.blockhash, blockhash);
  assert.equal(latest.lastValidBlockHeight, 123);
  assert.equal(base58Decode(latest.blockhash).length, 32);
});
