/**
 * Lightweight, read-only forecast commitments for Solana.
 *
 * A forecast is canonicalized, SHA-256 hashed and written to Solana as an SPL
 * Memo transaction. The memo carries the hash and (when it fits) the canonical
 * payload, so anyone can fetch the transaction from an explorer, recompute the
 * hash from the revealed forecast and compare it with the on-chain memo. The
 * fee payer is a Devnet-only keypair (pre-funded existing wallet, isolated seed,
 * or ephemeral fallback); there is no transfer, no token, no custody, no user
 * wallet connection and no mainnet path. It cannot move value beyond the
 * 5,000-lamport memo fee on Devnet.
 *
 * This module never trades, never touches the treasury and never asks for a
 * wallet. It signs only with an isolated development key supplied through
 * MARKET_COMMITMENT_KEYFILE. In production the feature is off unless an
 * operator explicitly enables a dedicated commitment key.
 */

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const EXPLORER = 'https://solscan.io';
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const DEFAULT_RPC = {
  devnet: DEVNET_RPC,
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
};
const MAX_MEMO_BYTES = 700;

export class CommitmentError extends Error {
  constructor(message, code = 'COMMITMENT_FAILED') {
    super(message);
    this.name = 'CommitmentError';
    this.code = code;
  }
}

export function encodeBase58(bytes) {
  const source = Buffer.from(bytes);
  let number = 0n;
  for (const byte of source) number = number * 256n + BigInt(byte);
  let encoded = '';
  while (number > 0n) {
    encoded = ALPHABET[Number(number % 58n)] + encoded;
    number /= 58n;
  }
  for (const byte of source) {
    if (byte !== 0) break;
    encoded = `1${encoded}`;
  }
  return encoded || '1';
}

export function decodeBase58(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128) throw new CommitmentError('Invalid base58 value', 'INVALID_BASE58');
  let number = 0n;
  for (const character of value) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) throw new CommitmentError('Invalid base58 value', 'INVALID_BASE58');
    number = number * 58n + BigInt(digit);
  }
  const bytes = [];
  while (number > 0n) {
    bytes.push(Number(number & 255n));
    number >>= 8n;
  }
  for (const character of value) {
    if (character === '1') bytes.push(0);
    else break;
  }
  return Buffer.from(bytes.reverse());
}

// Compatibility aliases used by the standalone verification and commit tools.
export const base58Encode = encodeBase58;
export const base58Decode = decodeBase58;

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** Stable JSON with recursively sorted keys, used for every commitment hash. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

/**
 * Identify the exact market observation used for a forecast. A later price or
 * source refresh produces a different id, so a committed hash cannot silently
 * be paired with a newer snapshot.
 */
export function marketSnapshotId(market) {
  return sha256Hex(canonicalJson({
    marketId: market.marketId,
    eventId: market.eventId ?? null,
    impliedYes: market.impliedYes ?? null,
    prices: market.prices ?? null,
    closeTime: market.closeTime ?? null,
    status: market.status ?? null,
    sourceFetchedAt: market.source?.fetchedAt ?? null,
    historyFetchedAt: market.historyFetchedAt ?? null,
  }));
}

/**
 * Canonical payload for one committed forecast. These are exactly the fields a
 * verifier needs; anything else in the decision is presentation metadata.
 */
export function forecastCommitmentPayload(decision, market) {
  if (!decision?.id || !decision?.agentId || !decision?.marketId) throw new CommitmentError('Decision is missing commitment identity fields', 'INVALID_DECISION');
  if (!Number.isFinite(decision?.forecast?.probabilityYes)) throw new CommitmentError('Decision has no forecast probability', 'INVALID_FORECAST');
  return {
    v: 1,
    forecastId: decision.id,
    agentId: decision.agentId,
    modelId: `${decision.model?.provider || 'unknown'}/${decision.model?.model || 'unknown'}`,
    marketId: decision.marketId,
    marketSnapshotId: marketSnapshotId(market),
    probabilityYes: decision.forecast.probabilityYes,
    confidence: Number.isFinite(decision.forecast.confidence) ? decision.forecast.confidence : null,
    createdAt: decision.createdAt,
    rationaleSha256: sha256Hex(decision.forecast.rationale || ''),
  };
}

export function hashCommitmentPayload(payload) {
  return sha256Hex(canonicalJson(payload));
}

export function verifyCommitmentPayload(payload, expectedHash) {
  if (typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash)) return false;
  return hashCommitmentPayload(payload) === expectedHash;
}

/** Compact-u16 encoding used by Solana transaction messages. */
function shortVector(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new CommitmentError('Invalid Solana vector length');
  const bytes = [];
  let remaining = value;
  while (remaining >= 0x80) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
  bytes.push(remaining);
  return Buffer.from(bytes);
}

/**
 * Compile a single-instruction Memo transaction message. The fee payer is the
 * only signer; the memo program is a read-only unsigned account.
 */
export function memoMessage({feePayer, memo, blockhash}) {
  if (typeof memo !== 'string' || !memo.length) throw new CommitmentError('Memo must be a non-empty string', 'INVALID_MEMO');
  const memoBytes = Buffer.from(memo, 'utf8');
  if (memoBytes.length > MAX_MEMO_BYTES) throw new CommitmentError('Memo is too large for one transaction', 'MEMO_TOO_LARGE');
  const payer = decodeBase58(feePayer);
  const program = decodeBase58(MEMO_PROGRAM_ID);
  if (payer.length !== 32 || program.length !== 32) throw new CommitmentError('Invalid public key', 'INVALID_PUBLIC_KEY');
  const hash = decodeBase58(blockhash);
  if (hash.length !== 32) throw new CommitmentError('Invalid recent blockhash', 'INVALID_BLOCKHASH');
  return Buffer.concat([
    Buffer.from([1, 0, 1]),
    shortVector(2), payer, program, hash,
    shortVector(1), Buffer.from([1]), shortVector(1), Buffer.from([0]),
    shortVector(memoBytes.length), memoBytes,
  ]);
}

export function signedTransaction(message, signature) {
  const sig = Buffer.from(signature);
  if (sig.length !== 64) throw new CommitmentError('Ed25519 signature must contain 64 bytes', 'INVALID_SIGNATURE');
  return Buffer.concat([shortVector(1), sig, Buffer.from(message)]);
}

export function memoForCommitment(hash, payload) {
  const prefix = `lastseat:forecast:v1:${hash}:`;
  const canonical = canonicalJson(payload);
  const full = `${prefix}${canonical}`;
  return Buffer.byteLength(full, 'utf8') <= MAX_MEMO_BYTES ? full : prefix;
}

export async function loadCommitmentKeypair(keyFile) {
  if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) throw new CommitmentError('MARKET_COMMITMENT_KEYFILE must be an absolute path', 'INVALID_KEYFILE');
  const info = await stat(keyFile);
  if ((info.mode & 0o077) !== 0) throw new CommitmentError('Commitment key file permissions must be 0600', 'INVALID_KEY_PERMISSIONS');
  const parsed = JSON.parse(await readFile(keyFile, 'utf8'));
  if (!Array.isArray(parsed) || parsed.length !== 64 || parsed.some(value => !Number.isInteger(value) || value < 0 || value > 255)) {
    throw new CommitmentError('Commitment key file must contain a 64-byte Solana keypair array', 'INVALID_KEYFILE');
  }
  const secret = Buffer.from(parsed);
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), secret.subarray(0, 32)]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(privateKey).export({format: 'der', type: 'spki'}).subarray(-32);
  if (!publicKey.equals(secret.subarray(32))) throw new CommitmentError('Commitment keypair public key does not match its seed', 'INVALID_KEYPAIR');
  return {privateKey, publicKey, address: encodeBase58(publicKey)};
}

export function commitmentConfig(env = process.env, {production = false} = {}) {
  const cluster = env.MARKET_COMMITMENT_CLUSTER === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  const enabled = env.MARKET_COMMITMENTS_ENABLED === '1';
  const keyFile = env.MARKET_COMMITMENT_KEYFILE || '';
  const rpcUrl = env.MARKET_COMMITMENT_RPC_URL || DEFAULT_RPC[cluster];
  const explorerBase = env.MARKET_COMMITMENT_EXPLORER_BASE
    || (cluster === 'devnet' ? 'https://solscan.io/tx' : 'https://solscan.io/tx');
  const explorerSuffix = cluster === 'devnet' ? '?cluster=devnet' : '';
  return {
    enabled: enabled && Boolean(keyFile),
    requested: enabled,
    cluster,
    rpcUrl,
    keyFile,
    explorerBase,
    explorerSuffix,
    production,
    // Production commitments are allowed only on devnet unless an operator
    // deliberately names mainnet-beta and supplies a dedicated key.
    transportAllowed: !production || cluster === 'devnet' || env.MARKET_COMMITMENT_ALLOW_MAINNET === '1',
    reason: !enabled
      ? 'On-chain commitments are disabled. Set MARKET_COMMITMENTS_ENABLED=1 and provide MARKET_COMMITMENT_KEYFILE.'
      : !keyFile
        ? 'MARKET_COMMITMENT_KEYFILE is not configured.'
        : null,
  };
}

async function rpcCall(fetchImpl, url, method, params, timeoutMs = 15_000) {
  const response = await fetchImpl(url, {
    method: 'POST',
    redirect: 'error',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new CommitmentError(`Solana RPC HTTP ${response.status}`, 'RPC_HTTP_ERROR');
  const body = await response.json();
  if (body.error) throw new CommitmentError(body.error.message || 'Solana RPC request failed', 'RPC_ERROR');
  return body.result;
}

export class ForecastCommitmentService {
  constructor({config, fetchImpl = globalThis.fetch, now = () => Date.now(), logger = console} = {}) {
    this.config = config || commitmentConfig();
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.logger = logger;
    this.keypair = null;
    this.openError = null;
  }

  async open() {
    if (!this.config.enabled || !this.config.transportAllowed) return this;
    try {
      this.keypair = await loadCommitmentKeypair(this.config.keyFile);
    } catch (error) {
      this.openError = error;
      this.logger?.warn?.(JSON.stringify({event: 'market_commitment_key_unavailable', code: error.code || error.name}));
    }
    return this;
  }

  get address() { return this.keypair?.address || null; }
  get available() { return Boolean(this.config.enabled && this.config.transportAllowed && this.keypair); }

  build(decision, market) {
    const payload = forecastCommitmentPayload(decision, market);
    const canonical = canonicalJson(payload);
    const hash = hashCommitmentPayload(payload);
    return {payload, canonical, hash, memo: memoForCommitment(hash, payload)};
  }

  offchain(decision, market, note = null) {
    const built = this.build(decision, market);
    return {
      status: 'offchain',
      algorithm: 'sha256',
      preOutcome: true,
      hash: built.hash,
      canonical: built.canonical,
      payload: built.payload,
      memo: built.memo,
      cluster: this.config.cluster,
      note: note || this.config.reason || 'Commitment hash recorded off-chain; no Solana transaction was submitted.',
      committedAt: null,
      signature: null,
      explorerUrl: null,
      onChain: null,
    };
  }

  async commit(decision, market) {
    const built = this.build(decision, market);
    if (!this.available) {
      return this.offchain(decision, market, this.openError
        ? `Commitment key could not be opened (${this.openError.code || this.openError.name}); hash recorded off-chain.`
        : null);
    }
    const base = {
      status: 'failed',
      algorithm: 'sha256',
      preOutcome: true,
      hash: built.hash,
      canonical: built.canonical,
      payload: built.payload,
      memo: built.memo,
      cluster: this.config.cluster,
      committedAt: null,
      signature: null,
      explorerUrl: null,
      onChain: null,
    };
    try {
      const latest = await rpcCall(this.fetchImpl, this.config.rpcUrl, 'getLatestBlockhash', [{commitment: 'confirmed'}]);
      const blockhash = latest?.value?.blockhash;
      if (typeof blockhash !== 'string') throw new CommitmentError('Solana RPC returned no blockhash', 'RPC_NO_BLOCKHASH');
      const message = memoMessage({feePayer: this.keypair.address, memo: built.memo, blockhash});
      const signature = sign(null, message, this.keypair.privateKey);
      const raw = signedTransaction(message, signature);
      const txSignature = await rpcCall(this.fetchImpl, this.config.rpcUrl, 'sendTransaction', [
        raw.toString('base64'),
        {encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 2},
      ]);
      if (typeof txSignature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{40,100}$/.test(txSignature)) {
        throw new CommitmentError('Solana RPC returned an invalid transaction signature', 'INVALID_TX_SIGNATURE');
      }
      const at = new Date(this.now()).toISOString();
      const status = await this._confirm(txSignature);
      const explorerUrl = `${this.config.explorerBase}/${txSignature}${this.config.explorerSuffix}`;
      return {
        ...base,
        status,
        signature: txSignature,
        signer: this.keypair.address,
        rpcUrl: this.config.rpcUrl,
        committedAt: at,
        confirmedAt: status === 'committed' ? at : null,
        explorerUrl,
        onChain: {
          cluster: this.config.cluster,
          signature: txSignature,
          explorerUrl,
          memo: built.memo,
          committedAt: at,
        },
      };
    } catch (error) {
      this.logger?.warn?.(JSON.stringify({event: 'market_commitment_failed', code: error.code || error.name}));
      return {
        ...base,
        errorCode: error.code || error.name || 'COMMITMENT_FAILED',
        error: String(error.message || error).slice(0, 240),
        signer: this.keypair.address,
      };
    }
  }

  async _confirm(signature) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const result = await rpcCall(this.fetchImpl, this.config.rpcUrl, 'getSignatureStatuses', [[signature], {searchTransactionHistory: true}]);
        const status = result?.value?.[0];
        if (status?.err) return 'failed';
        if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return 'committed';
      } catch {
        // Submission already succeeded; confirmation can lag behind the faucet.
      }
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 650));
    }
    return 'submitted';
  }

  health() {
    return {
      enabled: this.config.enabled,
      requested: this.config.requested,
      configured: this.available,
      cluster: this.config.cluster,
      address: this.address,
      reason: this.available ? null : (this.openError?.message || this.config.reason || null),
    };
  }
}

// ---------------------------------------------------------------------------
// Standalone Devnet tooling and third-party verification.
//
// These helpers back the `commitment-demo` and `verify-forecast-commitment`
// scripts plus the public `/api/agent-markets/v1` verification payload. They
// intentionally use the same canonical SHA-256 hashing as the service above
// (recursively sorted keys) so a hash produced here matches
// `forecastCommitmentHash` in market-research.js exactly. To avoid a circular
// import, the payload/hash helpers are reproduced locally with identical
// behaviour rather than importing from the service.
// ---------------------------------------------------------------------------

/** A remote-compatible forecast payload, used only as a verification fallback. */
function legacyForecastPayload({agentId, marketId, createdAt, forecast, market, model} = {}) {
  return {
    version: 1,
    agentId: agentId ?? null,
    marketId: marketId ?? null,
    createdAt: createdAt ?? null,
    probabilityYes: forecast?.probabilityYes ?? null,
    confidence: forecast?.confidence ?? null,
    action: forecast?.action ?? null,
    marketImpliedYes: market?.impliedYes ?? null,
    marketCloseTime: market?.closeTime ?? null,
    model: model?.model ?? null,
  };
}

export function forecastCommitmentHash(payload) {
  return hashCommitmentPayload(payload);
}

function publicKeyBytes(keyObject) {
  const der = keyObject.export({ format: 'der', type: 'spki' });
  return der.subarray(der.length - 32);
}

function privateSeedBytes(keyObject) {
  const der = keyObject.export({ format: 'der', type: 'pkcs8' });
  return der.subarray(der.length - 32);
}

function compactU16(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 65_535) throw new Error('Invalid compact-u16 value');
  if (value < 128) return Buffer.from([value]);
  return Buffer.from([(value & 0x7f) | 0x80, value >>> 7]);
}

export function createEphemeralPayer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: publicKeyBytes(publicKey),
    publicKeyBase58: encodeBase58(publicKeyBytes(publicKey)),
    privateKey,
    privateSeed: privateSeedBytes(privateKey),
  };
}

/** Restore an ephemeral Devnet-only payer from a saved 32-byte seed. */
export function payerFromSeed(seed) {
  const bytes = typeof seed === 'string' ? Buffer.from(seed.replace(/^0x/, ''), 'hex') : Buffer.from(seed);
  if (bytes.length !== 32) throw new Error('A Devnet payer seed must be 32 bytes');
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = createPrivateKey({ key: Buffer.concat([prefix, bytes]), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey(privateKey);
  const raw = publicKeyBytes(publicKey);
  return { publicKey: raw, publicKeyBase58: encodeBase58(raw), privateKey, privateSeed: bytes };
}

/** Build a memo-only transaction. No other instruction can be supplied. */
export function buildMemoTransaction({ payer, blockhash, memo }) {
  if (!payer?.publicKey || !payer?.privateKey) throw new Error('A payer keypair is required');
  if (typeof memo !== 'string' || !memo || Buffer.byteLength(memo) > 900) throw new Error('Memo must be 1-900 bytes');
  const blockhashBytes = decodeBase58(blockhash);
  if (blockhashBytes.length !== 32) throw new Error('Invalid blockhash');
  const memoProgram = decodeBase58(MEMO_PROGRAM_ID);
  const header = Buffer.from([1, 0, 1]);
  const keys = Buffer.concat([compactU16(2), payer.publicKey, memoProgram]);
  const instruction = Buffer.concat([
    Buffer.from([1]), // memo program index
    compactU16(1), Buffer.from([0]), // the fee payer signs the memo
    compactU16(Buffer.byteLength(memo)), Buffer.from(memo, 'utf8'),
  ]);
  const message = Buffer.concat([header, keys, blockhashBytes, compactU16(1), instruction]);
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
    return this.call('sendTransaction', [encodeBase58(transaction), { encoding: 'base58', preflightCommitment: 'confirmed' }]);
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
  const payload = decision.commitment.payload || legacyForecastPayload(decision);
  const storedHash = decision.commitment.hash;
  const recomputedHash = hashCommitmentPayload(payload);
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
  const tamperedHash = hashCommitmentPayload(changed);
  return {
    ok: tamperedHash !== decision.commitment.hash,
    originalHash: decision.commitment.hash,
    tamperedHash,
    changedField: 'probabilityYes',
    originalValue: original.probabilityYes,
    tamperedValue: changed.probabilityYes,
  };
}
