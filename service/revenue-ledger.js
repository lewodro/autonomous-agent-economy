/**
 * Auditable project-revenue ledger on Postgres.
 *
 * Revenue is distinct from paper trading, simulated balances, user deposits
 * and trading volume. Those are rejected as revenue sources. On-chain receipts
 * are only counted after a read-only Solana RPC check confirms a successful
 * transaction credited the configured treasury.
 */

import { randomUUID } from 'node:crypto';
import { validPublicKey } from './solana-transaction.js';

export const REVENUE_SOURCES = Object.freeze([
  'jupiter_integration_fee',
  'hosted_inference',
  'agent_subscription',
  'agent_marketplace',
  'other_project_revenue',
]);
export const COST_SOURCES = Object.freeze(['operating_cost', 'network_fee', 'refund']);
export const ALL_SOURCES = Object.freeze([...REVENUE_SOURCES, ...COST_SOURCES]);
const FORBIDDEN_SOURCES = new Set(['paper_profit', 'simulated_balance', 'user_deposit', 'trading_volume', 'internal_credit']);
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{2,127}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,100}$/;

function positiveInteger(value, name) {
  const text = typeof value === 'number' ? String(value) : String(value ?? '');
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n || !Number.isSafeInteger(Number(text))) {
    throw Object.assign(new Error(`${name} must be a positive safe integer`), { code: 'INVALID_REVENUE_AMOUNT', status: 400 });
  }
  return Number(text);
}

export function sourceKind(source) {
  if (REVENUE_SOURCES.includes(source)) return 'revenue';
  if (COST_SOURCES.includes(source)) return source === 'refund' ? 'refund' : 'cost';
  throw Object.assign(new Error(`Unsupported revenue source: ${source}`), { code: 'INVALID_REVENUE_SOURCE', status: 400 });
}

function usd(microUsd) {
  const rounded = Math.round(microUsd);
  const sign = rounded < 0 ? '-' : '';
  const value = BigInt(Math.abs(rounded));
  return `${sign}${value / 1_000_000n}.${String(value % 1_000_000n).padStart(6, '0')}`;
}

/**
 * Pure summary over ledger rows. `pending_verification` on-chain rows are
 * reported but never included in recognised revenue.
 */
export function summarizeRevenue(events, { reserveMicroUsd = 0 } = {}) {
  const reserve = Number.isSafeInteger(reserveMicroUsd) && reserveMicroUsd > 0 ? reserveMicroUsd : 0;
  const bySource = {};
  let gross = 0, refunds = 0, operating = 0, network = 0, pending = 0, verifiedOnchain = 0, offchain = 0;
  for (const event of events || []) {
    const amount = Number(event.amount_micro_usd);
    if (!Number.isSafeInteger(amount) || amount < 0) continue;
    const kind = COST_SOURCES.includes(event.source) ? (event.source === 'refund' ? 'refund' : 'cost') : 'revenue';
    const pendingRow = event.status === 'pending_verification';
    if (pendingRow) { pending += amount; bySource[event.source] = bySource[event.source] || { micro_usd: 0, pending_micro_usd: 0 }; bySource[event.source].pending_micro_usd += amount; continue; }
    bySource[event.source] = bySource[event.source] || { micro_usd: 0, pending_micro_usd: 0 };
    bySource[event.source].micro_usd += amount;
    if (kind === 'revenue') {
      gross += amount;
      if (event.on_chain_signature) verifiedOnchain += amount; else offchain += amount;
    } else if (kind === 'refund') refunds += amount;
    else if (event.source === 'network_fee') network += amount;
    else operating += amount;
  }
  const net = gross - refunds - operating - network;
  const distributable = Math.max(0, net - reserve);
  return {
    unit: 'micro_usd',
    gross_revenue_micro_usd: gross,
    gross_revenue_usd: usd(gross),
    by_source: bySource,
    refunds_micro_usd: refunds,
    operating_costs_micro_usd: operating,
    network_fees_micro_usd: network,
    net_revenue_micro_usd: net,
    net_revenue_usd: usd(net),
    distributable_micro_usd: distributable,
    distributable_usd: usd(distributable),
    reserve_micro_usd: reserve,
    pending_verification_micro_usd: pending,
    onchain_verified_revenue_micro_usd: verifiedOnchain,
    offchain_recorded_revenue_micro_usd: offchain,
    note: 'Only recognised revenue is counted. Paper profits, simulated balances, deposits and trading volume are never revenue. SOL distribution budgets require a separate operator conversion and approval.',
  };
}

export class RevenueLedger {
  constructor({ store, now = () => Date.now() } = {}) {
    if (!store) throw new Error('RevenueLedger requires a WorldStore');
    this.store = store;
    this.now = now;
  }

  get available() { return this.store.mode === 'postgres'; }

  async open() {
    if (!this.available) return;
    await this.store.pool.query(`create table if not exists world_revenue_events(
      id text primary key,reference_id text not null unique,source text not null,kind text not null,
      amount_micro_usd bigint not null check(amount_micro_usd>0),asset text not null default 'USD',
      status text not null,on_chain_signature text,expected_lamports bigint,verified_lamports bigint,
      verification jsonb,actor text not null,metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      check(status in ('recorded','pending_verification','verified','reversed')))`);
    await this.store.pool.query('create index if not exists world_revenue_created on world_revenue_events(created_at desc)');
  }

  _require() {
    if (!this.available) throw Object.assign(new Error('Revenue accounting requires Postgres-backed storage'), { code: 'POSTGRES_REQUIRED', status: 503 });
  }

  async record({ source, amountMicroUsd, referenceId, actor, asset = 'USD', onChainSignature = null, expectedLamports = null, metadata = {} } = {}) {
    this._require();
    if (FORBIDDEN_SOURCES.has(source)) throw Object.assign(new Error('Paper, simulated, deposit and volume values are not project revenue'), { code: 'INVALID_REVENUE_SOURCE', status: 400 });
    const kind = sourceKind(source);
    const amount = positiveInteger(amountMicroUsd, 'amountMicroUsd');
    if (typeof referenceId !== 'string' || !REFERENCE.test(referenceId)) throw Object.assign(new Error('A valid referenceId is required'), { code: 'INVALID_REFERENCE', status: 400 });
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), { code: 'INVALID_ACTOR', status: 403 });
    if (!['USD', 'USDC', 'SOL'].includes(asset)) throw Object.assign(new Error('asset must be USD, USDC or SOL'), { code: 'INVALID_ASSET', status: 400 });
    if (onChainSignature !== null && (typeof onChainSignature !== 'string' || !SIGNATURE.test(onChainSignature))) throw Object.assign(new Error('A valid on-chain transaction signature is required'), { code: 'INVALID_SIGNATURE', status: 400 });
    const expected = expectedLamports === null || expectedLamports === undefined ? null : positiveInteger(expectedLamports, 'expectedLamports');
    if (onChainSignature && expected === null) throw Object.assign(new Error('expectedLamports is required when recording an on-chain receipt'), { code: 'INVALID_ONCHAIN_RECEIPT', status: 400 });
    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata) || Buffer.byteLength(JSON.stringify(metadata)) > 8_000) throw Object.assign(new Error('metadata must be a bounded JSON object'), { code: 'INVALID_METADATA', status: 400 });

    const existing = await this.store.pool.query('select * from world_revenue_events where reference_id=$1', [referenceId]);
    if (existing.rows[0]) return { event: this._public(existing.rows[0]), duplicate: true };

    const id = `rev_${randomUUID()}`, status = onChainSignature ? 'pending_verification' : 'recorded';
    let inserted;
    try {
      inserted = await this.store.pool.query(`insert into world_revenue_events(
        id,reference_id,source,kind,amount_micro_usd,asset,status,on_chain_signature,expected_lamports,actor,metadata,created_at,updated_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$12) returning *`,
      [id, referenceId, source, kind, amount, asset, status, onChainSignature, expected, actor, JSON.stringify(metadata), new Date(this.now()).toISOString()]);
    } catch (error) {
      // Concurrent identical references race on the unique reference_id. The
      // ledger is idempotent, so return the winner rather than double-counting.
      if (error?.code !== '23505') throw error;
      const winner = await this.store.pool.query('select * from world_revenue_events where reference_id=$1', [referenceId]);
      if (!winner.rows[0]) throw error;
      return { event: this._public(winner.rows[0]), duplicate: true };
    }
    return { event: this._public(inserted.rows[0]), duplicate: false };
  }

  async verifyOnChain(id, { rpc, treasuryAddress } = {}) {
    this._require();
    if (!rpc || typeof rpc.call !== 'function') throw Object.assign(new Error('A read-only Solana RPC is required'), { code: 'RPC_REQUIRED', status: 503 });
    if (!validPublicKey(treasuryAddress)) throw Object.assign(new Error('A valid treasury address is required for verification'), { code: 'TREASURY_REQUIRED', status: 503 });
    const found = await this.store.pool.query('select * from world_revenue_events where id=$1', [String(id || '')]);
    const row = found.rows[0];
    if (!row) throw Object.assign(new Error('Revenue event not found'), { code: 'REVENUE_NOT_FOUND', status: 404 });
    if (!row.on_chain_signature) throw Object.assign(new Error('This revenue event has no on-chain receipt'), { code: 'NOT_ONCHAIN', status: 400 });
    if (row.status !== 'pending_verification') return { event: this._public(row), verified: row.status === 'verified', duplicate: true };
    const transaction = await rpc.call('getTransaction', [row.on_chain_signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
    if (!transaction) return { event: this._public(row), verified: false, reason: 'transaction_not_found' };
    if (transaction.meta?.err) throw Object.assign(new Error('On-chain transaction failed; it cannot be recognised as revenue'), { code: 'TRANSACTION_FAILED', status: 409 });
    const keys = transaction.transaction?.message?.accountKeys || [];
    const index = keys.findIndex(key => (typeof key === 'string' ? key : key?.pubkey) === treasuryAddress);
    if (index < 0 || !Array.isArray(transaction.meta?.preBalances) || !Array.isArray(transaction.meta?.postBalances)) {
      return { event: this._public(row), verified: false, reason: 'treasury_not_in_transaction' };
    }
    const delta = Number(transaction.meta.postBalances[index]) - Number(transaction.meta.preBalances[index]);
    const received = delta - Number(transaction.meta.fee || 0) * (index === 0 ? 1 : 0);
    if (!Number.isFinite(delta) || received < Number(row.expected_lamports)) {
      return { event: this._public(row), verified: false, reason: 'insufficient_treasury_credit', treasury_delta_lamports: delta };
    }
    const verification = {
      slot: transaction.slot ?? null,
      block_time: transaction.blockTime ?? null,
      signature: row.on_chain_signature,
      treasury_address: treasuryAddress,
      treasury_delta_lamports: delta,
      recognized_lamports: received,
      checked_at: new Date(this.now()).toISOString(),
    };
    const updated = await this.store.pool.query("update world_revenue_events set status='verified',verified_lamports=$2,verification=$3::jsonb,updated_at=now() where id=$1 returning *", [row.id, received, JSON.stringify(verification)]);
    return { event: this._public(updated.rows[0]), verified: true, duplicate: false };
  }

  async list({ limit = 100 } = {}) {
    this._require();
    const bounded = Math.max(1, Math.min(500, Number(limit) || 100));
    const result = await this.store.pool.query('select * from world_revenue_events order by created_at desc limit $1', [bounded]);
    return result.rows.map(row => this._public(row));
  }

  async summary({ reserveMicroUsd = 0, events = null } = {}) {
    this._require();
    const rows = events || (await this.store.pool.query('select * from world_revenue_events')).rows;
    return summarizeRevenue(rows.map(row => ({ ...row, amount_micro_usd: Number(row.amount_micro_usd) })), { reserveMicroUsd });
  }

  _public(row) {
    return {
      id: row.id,
      reference_id: row.reference_id,
      source: row.source,
      kind: row.kind,
      amount_micro_usd: Number(row.amount_micro_usd),
      asset: row.asset,
      status: row.status,
      on_chain_signature: row.on_chain_signature || null,
      expected_lamports: row.expected_lamports === null || row.expected_lamports === undefined ? null : Number(row.expected_lamports),
      verified_lamports: row.verified_lamports === null || row.verified_lamports === undefined ? null : Number(row.verified_lamports),
      verification: row.verification || null,
      actor: row.actor,
      metadata: row.metadata || {},
      created_at: row.created_at,
      explorer_url: row.on_chain_signature ? `https://solscan.io/tx/${encodeURIComponent(row.on_chain_signature)}` : null,
    };
  }
}
