import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ForecastCommitmentService, canonicalJson, commitmentConfig, decodeBase58,
  encodeBase58, forecastCommitmentPayload, hashCommitmentPayload, loadCommitmentKeypair,
  marketSnapshotId, memoForCommitment, memoMessage, sha256Hex, signedTransaction,
  verifyCommitmentPayload,
} from '../service/forecast-commitment.js';

const market = {
  marketId: 'POLY-1-0', eventId: 'POLY-1',
  impliedYes: 0.42, status: 'open', closeTime: 1_800_000_000,
  prices: {buyYes: 0.43, sellYes: 0.41, buyNo: 0.57, sellNo: 0.59},
  source: {kind: 'live', fetchedAt: '2026-12-04T10:00:00.000Z'},
  historyFetchedAt: '2026-12-04T10:00:01.000Z',
};

function decision(overrides = {}) {
  return {
    id: 'decision-1', agentId: 'agent-2', marketId: market.marketId,
    createdAt: '2026-12-04T10:00:02.000Z',
    model: {provider: 'local', model: 'qwen2.5:3b'},
    forecast: {probabilityYes: 0.61, confidence: 0.66, rationale: 'Base rate and rule wording support a modest update above the reference class.'},
    ...overrides,
  };
}

function makeKeypairArray() {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const seed = privateKey.export({format: 'der', type: 'pkcs8'}).subarray(-32);
  const pub = publicKey.export({format: 'der', type: 'spki'}).subarray(-32);
  return [...seed, ...pub];
}

async function writeKey(array, mode = 0o600) {
  const dir = await mkdtemp(path.join(tmpdir(), 'market-commit-'));
  const file = path.join(dir, 'devnet.json');
  await writeFile(file, JSON.stringify(array), {mode});
  return {dir, file};
}

test('canonical JSON is stable regardless of key insertion order', () => {
  assert.equal(canonicalJson({b: 2, a: {d: 4, c: 3}}), '{"a":{"c":3,"d":4},"b":2}');
  assert.equal(canonicalJson([{z: 1, a: 2}]), '[{"a":2,"z":1}]');
  assert.equal(sha256Hex('lastseat'), sha256Hex('lastseat'));
  assert.equal(sha256Hex('lastseat').length, 64);
});

test('a snapshot id binds the exact observation and changes with the price', () => {
  const first = marketSnapshotId(market);
  const second = marketSnapshotId({...market, impliedYes: 0.44});
  const third = marketSnapshotId({...market, source: {kind: 'live', fetchedAt: '2026-12-04T10:05:00.000Z'}});
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second, 'a changed price is a different snapshot');
  assert.notEqual(first, third, 'a refreshed source is a different snapshot');
  assert.equal(first, marketSnapshotId(structuredClone(market)), 'the same observation reproduces the same id');
});

test('a forecast payload hashes to a verifiable canonical commitment', () => {
  const payload = forecastCommitmentPayload(decision(), market);
  assert.equal(payload.v, 1);
  assert.equal(payload.forecastId, 'decision-1');
  assert.equal(payload.agentId, 'agent-2');
  assert.equal(payload.modelId, 'local/qwen2.5:3b');
  assert.equal(payload.probabilityYes, 0.61);
  assert.equal(payload.marketSnapshotId, marketSnapshotId(market));
  assert.equal(payload.rationaleSha256, sha256Hex(decision().forecast.rationale));
  const hash = hashCommitmentPayload(payload);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(verifyCommitmentPayload(payload, hash), true);
  assert.equal(verifyCommitmentPayload({...payload, probabilityYes: 0.99}, hash), false);
  assert.equal(verifyCommitmentPayload(payload, 'not-a-hash'), false);
});

test('the memo carries the hash and falls back to a compact prefix when needed', () => {
  const payload = forecastCommitmentPayload(decision(), market);
  const hash = hashCommitmentPayload(payload);
  const memo = memoForCommitment(hash, payload);
  assert.ok(memo.startsWith(`lastseat:forecast:v1:${hash}:`));
  assert.ok(memo.includes('"forecastId":"decision-1"'), 'short payloads reveal the canonical forecast');
  const oversized = memoForCommitment(hash, {...payload, padding: 'x'.repeat(900)});
  assert.equal(oversized, `lastseat:forecast:v1:${hash}:`, 'oversized memos reveal only the hash');
});

test('a signed memo transaction is a well-formed Solana message', () => {
  const key = makeKeypairArray();
  const publicKey = Buffer.from(key.slice(32));
  const address = encodeBase58(publicKey);
  const blockhash = encodeBase58(randomBytes(32));
  const message = memoMessage({feePayer: address, memo: 'lastseat:forecast:v1:abc', blockhash});
  assert.equal(message[0], 1, 'one required signature');
  assert.equal(message[1], 0, 'no read-only signed accounts');
  assert.equal(message[2], 1, 'one read-only unsigned account');
  assert.ok(decodeBase58(address).equals(publicKey));
  assert.equal(message.includes(Buffer.from('lastseat:forecast:v1:abc')), true);
  const signature = randomBytes(64);
  const transaction = signedTransaction(message, signature);
  assert.equal(transaction[0], 1);
  assert.ok(transaction.subarray(1).includes(signature));
});

test('commitment configuration defaults off and stays devnet-only in production', () => {
  const off = commitmentConfig({});
  assert.equal(off.enabled, false);
  assert.equal(off.requested, false);
  assert.equal(off.cluster, 'devnet');
  assert.match(off.reason, /disabled/i);
  const mainnet = commitmentConfig({MARKET_COMMITMENTS_ENABLED: '1', MARKET_COMMITMENT_CLUSTER: 'mainnet-beta', MARKET_COMMITMENT_KEYFILE: '/tmp/k.json'}, {production: true});
  assert.equal(mainnet.cluster, 'mainnet-beta');
  assert.equal(mainnet.transportAllowed, false, 'production mainnet requires an explicit opt-in');
  const allowed = commitmentConfig({MARKET_COMMITMENTS_ENABLED: '1', MARKET_COMMITMENT_CLUSTER: 'mainnet-beta', MARKET_COMMITMENT_KEYFILE: '/tmp/k.json', MARKET_COMMITMENT_ALLOW_MAINNET: '1'}, {production: true});
  assert.equal(allowed.transportAllowed, true);
});

test('a disabled commitment service records an honest off-chain hash', () => {
  const service = new ForecastCommitmentService({config: commitmentConfig({}), logger: {warn() {}}});
  assert.equal(service.available, false);
  const result = service.offchain(decision(), market);
  assert.equal(result.status, 'offchain');
  assert.equal(result.signature, null);
  assert.equal(result.explorerUrl, null);
  assert.equal(result.note, 'On-chain commitments are disabled. Set MARKET_COMMITMENTS_ENABLED=1 and provide MARKET_COMMITMENT_KEYFILE.');
  assert.equal(verifyCommitmentPayload(result.payload, result.hash), true);
});

test('commitment key loading rejects unsafe permissions and mismatched keypairs', async () => {
  const key = makeKeypairArray();
  const safe = await writeKey(key, 0o600);
  try {
    const loaded = await loadCommitmentKeypair(safe.file);
    assert.equal(loaded.address, encodeBase58(Buffer.from(key.slice(32))));
  } finally {
    await rm(safe.dir, {recursive: true, force: true});
  }
  const unsafe = await writeKey(key, 0o644);
  try {
    await assert.rejects(() => loadCommitmentKeypair(unsafe.file), /permissions/i);
  } finally {
    await rm(unsafe.dir, {recursive: true, force: true});
  }
  const broken = [...key];
  broken[63] ^= 1;
  const mismatch = await writeKey(broken, 0o600);
  try {
    await assert.rejects(() => loadCommitmentKeypair(mismatch.file), /does not match/i);
  } finally {
    await rm(mismatch.dir, {recursive: true, force: true});
  }
});

test('the commitment service submits, confirms and links a memo through an injected RPC', async () => {
  const key = await writeKey(makeKeypairArray(), 0o600);
  const calls = [];
  const signature = encodeBase58(randomBytes(64));
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.method);
    let result;
    if (body.method === 'getLatestBlockhash') result = {value: {blockhash: encodeBase58(randomBytes(32))}};
    else if (body.method === 'sendTransaction') result = signature;
    else if (body.method === 'getSignatureStatuses') result = {value: [{confirmationStatus: 'confirmed', err: null}]};
    else throw new Error(`Unexpected RPC ${body.method}`);
    return {ok: true, json: async () => ({jsonrpc: '2.0', id: 1, result})};
  };
  const config = commitmentConfig({
    MARKET_COMMITMENTS_ENABLED: '1',
    MARKET_COMMITMENT_CLUSTER: 'devnet',
    MARKET_COMMITMENT_KEYFILE: key.file,
    MARKET_COMMITMENT_RPC_URL: 'https://api.devnet.solana.com',
  });
  const service = new ForecastCommitmentService({config, fetchImpl, now: () => Date.parse('2026-12-04T10:01:00.000Z'), logger: {warn() {}}});
  await service.open();
  try {
    assert.equal(service.available, true);
    const result = await service.commit(decision(), market);
    assert.equal(result.status, 'committed');
    assert.equal(result.signature, signature);
    assert.equal(result.cluster, 'devnet');
    assert.match(result.explorerUrl, new RegExp(`${signature}\\?cluster=devnet$`));
    assert.equal(result.note, undefined);
    assert.equal(verifyCommitmentPayload(result.payload, result.hash), true);
    assert.deepEqual(calls, ['getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']);
    assert.equal(service.health().configured, true);
  } finally {
    await rm(key.dir, {recursive: true, force: true});
  }
});
