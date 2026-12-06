/**
 * Minimal, dependency-free Solana forecast commitment.
 *
 * This module builds exactly one instruction: a SPL Memo containing the SHA-256
 * hash of a pre-outcome forecast. The fee payer is a Devnet-only keypair
 * (pre-funded existing wallet, isolated seed, or ephemeral fallback). There is
 * no transfer, no token, no custody, no user wallet connection and no mainnet
 * path. It cannot move value beyond the 5,000-lamport memo fee on Devnet.
 *
 * The transaction is assembled against the documented Solana wire format:
 * https://solana.com/docs/core/transactions
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { forecastCommitmentHash, forecastCommitmentPayload } from './market-research.js';

export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const EXPLORER = 'https://solscan.io';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Encode(bytes) {
  const input = Buffer.from(bytes);
  let value = 0n;
  for (const byte of input) value = (value << 8n) | BigInt(byte);
  let encoded = '';
  while (value > 0n) {
    encoded = BASE58[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  for (const byte of input) {
    if (byte === 0) encoded = '1' + encoded;
    else break;
  }
  return encoded || '1';
}

export function base58Decode(value) {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(value)) throw new Error('Invalid base58 value');
  let number = 0n;
  for (const char of value) number = number * 58n + BigInt(BASE58.indexOf(char));
  let bytes = [];
  while (number > 0n) {
    bytes.unshift(Number(number & 0xffn));
    number >>= 8n;
  }
  for (const char of value) {
    if (char === '1') bytes.unshift(0);
    else break;
  }
  return Buffer.from(bytes);
}

function compactU16(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 65_535) throw new Error('Invalid compact-u16 value');
  if (value < 128) return Buffer.from([value]);
  const low = value & 0x7f;
  const high = value >>> 7;
  return Buffer.from([low | 0x80, high]);
}

function spkiPublicKey(keyObject) {
  const der = keyObject.export({ format: 'der', type: 'spki' });
  return der.subarray(der.length - 32);
}

function pkcs8Seed(keyObject) {
  const der = keyObject.export({ format: 'der', type: 'pkcs8' });
  return der.subarray(der.length - 32);
}

export function createEphemeralPayer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: spkiPublicKey(publicKey),
    publicKeyBase58: base58Encode(spkiPublicKey(publicKey)),
    privateKey,
    privateSeed: pkcs8Seed(privateKey),
  };
}

/** Restore an ephemeral Devnet-only payer from a saved 32-byte seed. */
export function payerFromSeed(seed) {
  const bytes = typeof seed === 'string' ? Buffer.from(seed.replace(/^0x/, ''), 'hex') : Buffer.from(seed);
  if (bytes.length !== 32) throw new Error('A Devnet payer seed must be 32 bytes');
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = createPrivateKey({ key: Buffer.concat([prefix, bytes]), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey(privateKey);
  const raw = spkiPublicKey(publicKey);
  return { publicKey: raw, publicKeyBase58: base58Encode(raw), privateKey, privateSeed: bytes };
}

/** Build a memo-only transaction. No other instruction can be supplied. */
export function buildMemoTransaction({ payer, blockhash, memo }) {
  if (!payer?.publicKey || !payer?.privateKey) throw new Error('A payer keypair is required');
  if (typeof memo !== 'string' || !memo || Buffer.byteLength(memo) > 900) throw new Error('Memo must be 1-900 bytes');
  const blockhashBytes = base58Decode(blockhash);
  if (blockhashBytes.length !== 32) throw new Error('Invalid blockhash');
  const memoProgram = base58Decode(MEMO_PROGRAM_ID);
  const header = Buffer.from([1, 0, 1]);
  const keys = Buffer.concat([compactU16(2), payer.publicKey, memoProgram]);
  const instruction = Buffer.concat([
    Buffer.from([1]), // memo program index
    compactU16(1), Buffer.from([0]), // the fee payer signs the memo
    compactU16(Buffer.byteLength(memo)), Buffer.from(memo, 'utf8'),
  ]);
  const message = Buffer.concat([
    header, keys, blockhashBytes, compactU16(1), instruction,
  ]);
  const signature = sign(null, message, payer.privateKey);
  return Buffer.concat([compactU16(1), signature, message]);
}

/** Tiny JSON-RPC client. All credentials and keys stay in this process. */
export class DevnetRpc {
  constructor({ endpoint = DEVNET_RPC, fetchImpl = globalThis.fetch, timeoutMs = 20_000, logger = console } = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('DevnetRpc requires fetch');
    this.endpoint = endpoint;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.logger = logger;
    this.requestId = 0;
  }

  async call(method, params = []) {
    const id = ++this.requestId;
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`Devnet RPC HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.error) {
      const error = new Error(payload.error.message || 'Devnet RPC error');
      error.code = payload.error.code;
      throw error;
    }
    return payload.result;
  }

  async health() { return this.call('getHealth'); }
  async airdrop(address, lamports = 10_000_000) { return this.call('requestAirdrop', [address, lamports]); }
  async balance(address) { return this.call('getBalance', [address, { commitment: 'confirmed' }]); }
  async latestBlockhash() {
    const result = await this.call('getLatestBlockhash', [{ commitment: 'finalized' }]);
    // Real Solana RPC wraps the blockhash in `value`; tests and adapters may
    // return the compact shape directly.
    return result?.value ? { ...result, ...result.value } : result;
  }
  async sendTransaction(transaction) {
    return this.call('sendTransaction', [base58Encode(transaction), { encoding: 'base58', preflightCommitment: 'confirmed' }]);
  }
  async status(signature) { return this.call('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]); }
  async transaction(signature, commitment = 'finalized') {
    return this.call('getTransaction', [signature, { encoding: 'jsonParsed', commitment, maxSupportedTransactionVersion: 0 }]);
  }
}

/**
 * Commit a hash to Devnet. Returns evidence only when the RPC actually accepts
 * and confirms the transaction; otherwise it throws and the caller must say so.
 */
export async function commitForecastHash({
  hash,
  decisionId = null,
  rpc = new DevnetRpc(),
  payer = null,
  airdrop = true,
  requireFinalized = false,
  airdropLamports = 10_000_000,
  waitMs = 400,
  retries = 30,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  logger = console,
} = {}) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('A 64-character SHA-256 hash is required');
  const feePayer = payer || createEphemeralPayer();
  const memo = `LASTSEAT:${hash}`;
  const health = await rpc.health();
  if (health !== 'ok') throw new Error(`Devnet RPC is not healthy: ${String(health)}`);
  let airdropSignature = null;
  let airdropError = null;
  if (airdrop) {
    try {
      airdropSignature = await rpc.airdrop(feePayer.publicKeyBase58, airdropLamports);
    } catch (error) {
      // The public Devnet RPC faucet is currently closed. A pre-funded
      // ephemeral payer can still complete the commitment.
      airdropError = error;
    }
  }
  let funded = false;
  for (let attempt = 0; attempt < retries; attempt++) {
    const balance = await rpc.balance(feePayer.publicKeyBase58);
    if (balance?.value > 5_000) { funded = true; break; }
    await sleep(waitMs);
  }
  if (!funded) {
    const error = new Error('Devnet payer has no test SOL; no transaction was sent');
    error.code = 'AIRDROP_UNAVAILABLE';
    error.cause = airdropError;
    error.fundingAddress = feePayer.publicKeyBase58;
    error.airdropSignature = airdropSignature;
    throw error;
  }
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
  const transaction = buildMemoTransaction({ payer: feePayer, blockhash, memo });
  const signature = await rpc.sendTransaction(transaction);
  let confirmation = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    const statuses = await rpc.status(signature);
    const status = statuses?.value?.[0];
    const finalized = status?.confirmationStatus === 'finalized';
    const confirmed = finalized || status?.confirmationStatus === 'confirmed';
    if (confirmed && (!requireFinalized || finalized)) {
      if (status.err) throw new Error('Devnet transaction failed on chain');
      confirmation = status;
      break;
    }
    await sleep(waitMs);
  }
  if (!confirmation) {
    const error = new Error(`Devnet transaction was submitted but not ${requireFinalized ? 'finalized' : 'confirmed'} before the deadline`);
    error.code = 'CONFIRMATION_TIMEOUT';
    error.signature = signature;
    throw error;
  }
  logger?.info?.(JSON.stringify({ event: 'forecast_commitment', decisionId, signature, slot: confirmation.slot, status: confirmation.confirmationStatus }));
  return {
    network: 'devnet',
    cluster: 'devnet',
    signature,
    slot: confirmation.slot ?? null,
    confirmationStatus: confirmation.confirmationStatus,
    finalizedAt: new Date().toISOString(),
    blockhash,
    lastValidBlockHeight: lastValidBlockHeight ?? null,
    memo,
    hash,
    decisionId,
    feePayer: feePayer.publicKeyBase58,
    airdropSignature,
    airdropError: airdropError ? String(airdropError.message || airdropError) : null,
    explorerUrl: `${EXPLORER}/tx/${signature}?cluster=devnet`,
    solscanUrl: `${EXPLORER}/tx/${signature}?cluster=devnet`,
    program: MEMO_PROGRAM_ID,
    instructions: ['memo'],
    noTransfer: true,
    committedAt: new Date().toISOString(),
  };
}

/**
 * Independently recompute a forecast hash and, when supplied with a finalized
 * Devnet transaction, verify the memo contains that exact hash. No network call
 * is made here: the caller decides whether to fetch the transaction.
 */
export function verifyForecastProof(decision, {transaction = null} = {}) {
  if (!decision?.commitment?.hash) return {ok: false, reason: 'NO_COMMITMENT'};
  const payload = decision.commitment.payload || forecastCommitmentPayload(decision);
  const storedHash = decision.commitment.hash;
  const recomputedHash = forecastCommitmentHash(payload);
  const hashMatches = storedHash === recomputedHash;
  const onChain = decision.commitment.onChain || null;
  let memoMatches = null;
  if (onChain?.memo && storedHash) memoMatches = String(onChain.memo).includes(storedHash);
  if (transaction) {
    const instructions = transaction?.transaction?.message?.instructions || [];
    const memo = instructions.find(item => item.program === 'spl-memo' || /memo/i.test(String(item.programId || '')));
    const text = memo?.parsed ?? memo?.data ?? null;
    if (typeof text === 'string') memoMatches = text.includes(storedHash);
  }
  const transactionSuccess = !transaction || transaction?.meta?.err == null;
  const finalized = Boolean(transaction) && transaction?.transaction?.message != null && transactionSuccess;
  return {
    ok: hashMatches && memoMatches !== false && transactionSuccess && (!transaction || finalized),
    storedHash,
    recomputedHash,
    hashMatches,
    memoMatches,
    signature: onChain?.signature || null,
    cluster: onChain?.cluster || null,
    transactionSuccess,
    finalized,
    reason: !hashMatches ? 'HASH_MISMATCH'
      : memoMatches === false ? 'MEMO_MISMATCH'
        : !onChain?.signature ? 'NOT_COMMITTED_ON_CHAIN'
          : transaction && !finalized ? 'NOT_FINALIZED' : null,
  };
}

/** Demonstrate that changing any forecast field breaks the commitment. */
export function tamperedForecastProof(decision, {probabilityDelta = 0.01} = {}) {
  const original = decision?.commitment?.payload || null;
  if (!original) return {ok: false, reason: 'NO_COMMITMENT'};
  const changed = {
    ...original,
    probabilityYes: Math.min(0.99, Math.max(0.01, Number(original.probabilityYes) + probabilityDelta)),
  };
  const tamperedHash = forecastCommitmentHash(changed);
  return {
    ok: tamperedHash !== decision.commitment.hash,
    originalHash: decision.commitment.hash,
    tamperedHash,
    changedField: 'probabilityYes',
    originalValue: original.probabilityYes,
    tamperedValue: changed.probabilityYes,
  };
}
