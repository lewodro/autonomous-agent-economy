/**
 * Durable, operator-only reward distribution previews and audit records.
 *
 * Batches are PREVIEW_ONLY or CANCELLED. There is intentionally no execute,
 * sign, submit or transfer method: real distributions remain disabled and must
 * eventually reuse SolanaPayoutService under a separate explicit approval.
 */

import { createHash, randomUUID } from 'node:crypto';
import { planSolRewardDistribution } from './reward-distribution.js';

export const REWARD_BATCH_STATUSES = Object.freeze(['PREVIEW_ONLY', 'CANCELLED']);

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

export function distributionFingerprint({config = {}, snapshot = null, preview = null} = {}) {
  return createHash('sha256').update(stable({
    tokenMint: preview?.tokenMint || config?.tokenMint || snapshot?.mint || null,
    snapshotSlot: snapshot?.slot ?? null,
    snapshotTotal: snapshot?.parsedTotalAmount ?? null,
    formula: config?.formula || {},
    eligibility: config?.eligibility || {},
    exclusions: config?.exclusions || {},
    proposals: (preview?.proposals || []).map(proposal => ({owner: proposal.owner, lamports: proposal.lamports})),
  })).digest('hex');
}

export class RewardDistributionBatchStore {
  constructor({store, now = () => Date.now(), planner = planSolRewardDistribution} = {}) {
    if (!store) throw new Error('RewardDistributionBatchStore requires a WorldStore');
    this.store = store;
    this.now = now;
    this.planner = planner;
  }

  get available() { return this.store.mode === 'postgres'; }

  async open() {
    if (!this.available) return;
    await this.store.pool.query(`create table if not exists world_reward_distribution_batches(
      id text primary key,fingerprint text not null unique,status text not null default 'PREVIEW_ONLY',
      token_mint text,snapshot_slot bigint,snapshot jsonb not null,config jsonb not null,preview jsonb not null,
      total_lamports numeric not null default 0,recipient_count integer not null default 0,
      created_by text not null,note text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      check(status in ('PREVIEW_ONLY','CANCELLED')))`);
    await this.store.pool.query('create index if not exists world_reward_batches_created on world_reward_distribution_batches(created_at desc)');
    await this.store.pool.query(`create table if not exists world_reward_distribution_audit(
      id bigserial primary key,batch_id text,actor text not null,action text not null,details jsonb,
      created_at timestamptz not null default now())`);
    await this.store.pool.query('create index if not exists world_reward_audit_batch on world_reward_distribution_audit(batch_id,created_at)');
  }

  _requireAvailable() {
    if (!this.available) throw Object.assign(new Error('Reward distribution batches require Postgres-backed storage'), {code: 'POSTGRES_REQUIRED', status: 503});
  }

  preview({config = {}, snapshot = null, accounts = null} = {}) {
    return this.planner({
      snapshot,
      accounts,
      formula: config.formula || {},
      eligibility: config.eligibility || {},
      exclusions: config.exclusions || {},
      tokenMint: config.tokenMint || snapshot?.mint || null,
    });
  }

  async create({config = {}, snapshot = null, accounts = null, actor, note = null} = {}) {
    this._requireAvailable();
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), {code: 'INVALID_ACTOR', status: 403});
    if (note !== null && (typeof note !== 'string' || note.length > 500)) throw Object.assign(new Error('Note must be at most 500 characters'), {code: 'INVALID_NOTE', status: 400});
    const preview = this.preview({config, snapshot, accounts});
    const fingerprint = distributionFingerprint({config, snapshot, preview});
    const id = `rwb_${randomUUID()}`;
    const existing = await this.store.pool.query('select id,status,created_at from world_reward_distribution_batches where fingerprint=$1', [fingerprint]);
    if (existing.rows[0]) {
      await this.store.pool.query("insert into world_reward_distribution_audit(batch_id,actor,action,details) values($1,$2,'duplicate_preview_requested',$3::jsonb)", [existing.rows[0].id, actor, JSON.stringify({fingerprint})]);
      return {id: existing.rows[0].id, duplicate: true, status: existing.rows[0].status, created_at: existing.rows[0].created_at, fingerprint, preview};
    }
    let inserted;
    try {
      inserted = await this.store.pool.query(`insert into world_reward_distribution_batches(
        id,fingerprint,status,token_mint,snapshot_slot,snapshot,config,preview,total_lamports,recipient_count,created_by,note)
        values($1,$2,'PREVIEW_ONLY',$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11) returning id,status,created_at`,
      [id, fingerprint, preview.tokenMint, snapshot?.slot ?? null, JSON.stringify(snapshot || {}), JSON.stringify(config || {}), JSON.stringify(preview), preview.totalPlannedLamports, preview.proposals.length, actor, note]);
    } catch (error) {
      // Concurrent identical previews race on the unique fingerprint. Reuse
      // the winner instead of creating a second batch or failing the request.
      if (error?.code !== '23505') throw error;
      const winner = await this.store.pool.query('select id,status,created_at from world_reward_distribution_batches where fingerprint=$1', [fingerprint]);
      if (!winner.rows[0]) throw error;
      await this.store.pool.query("insert into world_reward_distribution_audit(batch_id,actor,action,details) values($1,$2,'duplicate_preview_requested',$3::jsonb)", [winner.rows[0].id, actor, JSON.stringify({fingerprint, concurrent: true})]);
      return {id: winner.rows[0].id, duplicate: true, status: winner.rows[0].status, created_at: winner.rows[0].created_at, fingerprint, preview};
    }
    await this.store.pool.query("insert into world_reward_distribution_audit(batch_id,actor,action,details) values($1,$2,'preview_created',$3::jsonb)", [id, actor, JSON.stringify({fingerprint, total_lamports: preview.totalPlannedLamports, recipient_count: preview.proposals.length})]);
    return {id, duplicate: false, status: 'PREVIEW_ONLY', created_at: inserted.rows[0].created_at, fingerprint, preview};
  }

  async list({limit = 50} = {}) {
    this._requireAvailable();
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50));
    const result = await this.store.pool.query('select id,fingerprint,status,token_mint,snapshot_slot,total_lamports,recipient_count,created_by,created_at,updated_at from world_reward_distribution_batches order by created_at desc limit $1', [bounded]);
    return result.rows.map(row => ({...row, total_lamports: String(row.total_lamports), snapshot_slot: row.snapshot_slot === null ? null : String(row.snapshot_slot)}));
  }

  async audit({limit = 50, batchId = null} = {}) {
    this._requireAvailable();
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50));
    const result = batchId
      ? await this.store.pool.query('select batch_id,actor,action,details,created_at from world_reward_distribution_audit where batch_id=$1 order by created_at desc,id desc limit $2', [String(batchId), bounded])
      : await this.store.pool.query('select batch_id,actor,action,details,created_at from world_reward_distribution_audit order by created_at desc,id desc limit $1', [bounded]);
    return result.rows;
  }

  async get(id) {
    this._requireAvailable();
    const result = await this.store.pool.query('select * from world_reward_distribution_batches where id=$1', [String(id || '')]);
    const row = result.rows[0];
    if (!row) throw Object.assign(new Error('Reward distribution batch not found'), {code: 'BATCH_NOT_FOUND', status: 404});
    const audit = await this.store.pool.query('select actor,action,details,created_at from world_reward_distribution_audit where batch_id=$1 order by created_at,id', [row.id]);
    return {...row, total_lamports: String(row.total_lamports), snapshot_slot: row.snapshot_slot === null ? null : String(row.snapshot_slot), audit: audit.rows};
  }

  async cancel(id, {actor, reason} = {}) {
    this._requireAvailable();
    if (typeof actor !== 'string' || !actor) throw Object.assign(new Error('An operator actor is required'), {code: 'INVALID_ACTOR', status: 403});
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 300) throw Object.assign(new Error('A cancellation reason of at most 300 characters is required'), {code: 'INVALID_REASON', status: 400});
    const updated = await this.store.pool.query("update world_reward_distribution_batches set status='CANCELLED',updated_at=now() where id=$1 and status='PREVIEW_ONLY' returning id,status", [String(id || '')]);
    if (!updated.rows[0]) throw Object.assign(new Error('Only a preview batch can be cancelled'), {code: 'BATCH_NOT_CANCELLABLE', status: 409});
    await this.store.pool.query("insert into world_reward_distribution_audit(batch_id,actor,action,details) values($1,$2,'preview_cancelled',$3::jsonb)", [updated.rows[0].id, actor, JSON.stringify({reason: reason.trim()})]);
    return {id: updated.rows[0].id, status: updated.rows[0].status};
  }
}
