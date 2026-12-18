import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

const TABLE = 'world_state';
const digest = value => createHash('sha256').update(value).digest('hex');

/**
 * One durable document holds the human world: accounts, farm tiles, inventory
 * and the payout ledger. Postgres is used whenever DATABASE_URL is present so
 * Render redeploys keep state; the JSON file keeps local development and tests
 * dependency-free. Writes are serialized and only ever replace the whole row,
 * which matches the existing single-process authoritative world.
 *
 * A second instance with a different rowId/fileName stores documents that must
 * outlive retained match checkpoints, such as cumulative arena statistics.
 */
export class WorldStore {
  constructor({ directory, databaseUrl = null, pool = null, logger = console, rowId = 'main', fileName = 'world-farm.json', continueAfterWriteFailure = false } = {}) {
    this.directory = directory;
    this.databaseUrl = databaseUrl;
    this.logger = logger;
    this.rowId = rowId;
    this.mode = databaseUrl ? 'postgres' : 'json';
    this.file = path.join(directory, fileName);
    this.continueAfterWriteFailure = continueAfterWriteFailure;
    // A caller may share one bounded pool across many documents. Only the
    // pool's creator ends it; a store never closes a borrowed connection pool.
    this.pool = pool;
    this.ownsPool = false;
    this.queue = Promise.resolve();
    this.pendingWrite = null;
    this.lastSavedDigest = null;
    this.revision = null;
  }

  async open() {
    if (this.mode === 'postgres') {
      if (!this.pool) {
        let pg;
        try { pg = await import('pg'); } catch { throw new Error('DATABASE_URL is set but the pg package is not installed. Run npm install.'); }
        const Pool = pg.Pool || pg.default?.Pool;
        if (!Pool) throw new Error('The pg package does not export a Pool.');
        this.pool = new Pool({
          connectionString: this.databaseUrl,
          max: 4,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 10_000,
          ssl: /sslmode=require|render\.com/.test(this.databaseUrl) ? { rejectUnauthorized: false } : undefined,
        });
        this.ownsPool = true;
        // pg emits errors from idle clients on the Pool. Without a listener,
        // a database restart or terminated idle connection crashes Node.
        this.pool.on('error', error => this.logger?.error?.(JSON.stringify({event: 'world_store_idle_client_error', rowId: this.rowId, code: error?.code || error?.name || 'UNKNOWN'})));
        this.pool.on('connect', client => client.on('error', error => this.logger?.error?.(JSON.stringify({event: 'world_store_client_error', rowId: this.rowId, code: error?.code || error?.name || 'UNKNOWN'}))));
      }
      await this.pool.query(`create table if not exists ${TABLE} (
        id text primary key,
        state jsonb not null,
        updated_at timestamptz not null default now(),
        revision bigint not null default 0
      )`);
      await this.pool.query(`alter table ${TABLE} add column if not exists revision bigint not null default 0`);
      return this;
    }
    await mkdir(this.directory, { recursive: true });
    return this;
  }

  async load() {
    this.lastSavedDigest = null;
    if (this.mode === 'postgres') {
      const result = await this.pool.query(`select state, revision from ${TABLE} where id = $1`, [this.rowId]);
      if (result.rows[0]) { this.revision=Number(result.rows[0].revision);return result.rows[0].state; }
      let legacy;
      try {
        legacy = JSON.parse(await readFile(this.file, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      // The row ID is the migration receipt. Concurrent starts and repeated
      // reconciliation may both observe the legacy file, but only the first
      // insert wins and an existing Postgres document is never overwritten.
      await this.pool.query(
        `insert into ${TABLE} (id, state, updated_at) values ($1, $2::jsonb, now())
         on conflict (id) do nothing`,
        [this.rowId, JSON.stringify(legacy)],
      );
      const imported = await this.pool.query(`select state, revision from ${TABLE} where id = $1`, [this.rowId]);
      this.revision=Number(imported.rows[0]?.revision??0);
      return imported.rows[0]?.state ?? null;
    }
    try {
      return JSON.parse(await readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  save(state) {
    // Coalesce queued writes: every caller in a batch waits for the newest
    // snapshot at the moment the batch starts, so a burst of mutations becomes
    // one JSONB write and one WAL record instead of N. A failure rejects the
    // whole batch; a later batch retries with the still-latest state.
    if (this.pendingWrite) {
      this.pendingWrite.state = state;
      return this.pendingWrite.promise;
    }
    const batch = { state };
    batch.promise = this.queue.then(async () => {
      this.pendingWrite = null;
      // Snapshot when this write reaches the queue. A transaction queued ahead
      // of it may have updated the same in-memory document in the meantime.
      const snapshot = structuredClone(batch.state);
      const serialized = JSON.stringify(snapshot);
      const savedDigest = digest(serialized);
      // Nothing changed since the last successful write of this document.
      if (savedDigest === this.lastSavedDigest) return;
      if (this.mode === 'postgres') {
        if(this.revision===null){
          const inserted=await this.pool.query(`insert into ${TABLE}(id,state,updated_at,revision) values($1,$2::jsonb,now(),0) on conflict(id) do nothing returning revision`,[this.rowId,serialized]);
          if(!inserted.rowCount)throw await this.staleRevisionError();
          this.revision=0;
        }else{
          const updated=await this.pool.query(`update ${TABLE} set state=$2::jsonb,updated_at=now(),revision=revision+1 where id=$1 and revision=$3 returning revision`,[this.rowId,serialized,this.revision]);
          if(!updated.rowCount)throw await this.staleRevisionError();
          this.revision=Number(updated.rows[0].revision);
        }
        this.lastSavedDigest=savedDigest;
        return;
      }
      const temp = `${this.file}.${randomUUID()}.tmp`;
      await writeFile(temp, serialized, { mode: 0o600 });
      await rename(temp, this.file);
      this.lastSavedDigest=savedDigest;
    });
    // The failure reaches the caller that initiated this write, but a failed
    // serialized write must never poison the queue: after a transient database
    // outage the next save has to be able to persist again. The last-writer
    // revision check still rejects an unsafe state instead of overwriting it.
    this.pendingWrite = batch;
    this.queue = batch.promise.then(() => {}, () => {});
    return batch.promise;
  }

  async staleRevisionError() {
    const expectedRevision = this.revision;
    // A diagnostic read only. Never advance the local revision here: callers
    // must reload and reconcile before attempting another write.
    const current = await this.pool.query(`select revision from ${TABLE} where id=$1`, [this.rowId]);
    return Object.assign(new Error('World state changed in another process; reload before writing'), {
      code: 'STALE_WORLD_STATE', rowId: this.rowId, expectedRevision,
      observedRevision: current.rows[0] ? Number(current.rows[0].revision) : null,
    });
  }

  /**
   * Mutate the authoritative world document and related SQL records in one
   * Postgres transaction. Payout reservation/finalization use this so the
   * credit balance and withdrawal state cannot commit independently.
   */
  transactionState(mutator, { initialState = null } = {}) {
    if (this.mode !== 'postgres' || !this.pool) {
      throw Object.assign(new Error('This operation requires durable Postgres storage'), { code: 'POSTGRES_REQUIRED' });
    }
    const task = this.queue.then(async () => {
      const client = await this.pool.connect();
      // A checked-out client has no idle listener. If PostgreSQL disappears
      // between connect and query, pg emits 'error' on the client itself; an
      // unhandled emitter error would crash the whole process. Keep a listener
      // attached and discard the client when the transaction could not finish.
      let clientError = null;
      let failure = null;
      const onClientError = error => { clientError ??= error; };
      const listens = typeof client?.on === 'function' && typeof client?.removeListener === 'function';
      if (listens) client.on('error', onClientError);
      try {
        await client.query('begin');
        if (initialState) {
          await client.query(
            `insert into ${TABLE} (id, state, updated_at) values ($1, $2::jsonb, now()) on conflict (id) do nothing`,
            [this.rowId, JSON.stringify(initialState)],
          );
        }
        const selected = await client.query(`select state,revision from ${TABLE} where id = $1 for update`, [this.rowId]);
        if (!selected.rows[0]) throw new Error('Durable world state is missing');
        const state = selected.rows[0].state;
        // Retain only a digest, not a second full copy of the document, while
        // the mutator runs: large JSONB documents are the memory pressure.
        const beforeDigest = digest(JSON.stringify(state));
        const result = await mutator(client, state);
        let committedRevision = Number(selected.rows[0].revision);
        const serialized = JSON.stringify(state);
        const afterDigest = digest(serialized);
        if (afterDigest !== beforeDigest) {
          const updated=await client.query(`update ${TABLE} set state=$2::jsonb,updated_at=now(),revision=revision+1 where id=$1 returning revision`,[this.rowId,serialized]);
          committedRevision=Number(updated.rows[0].revision);
        }
        await client.query('commit');
        this.revision=committedRevision;
        this.lastSavedDigest = afterDigest;
        return { state, result };
      } catch (error) {
        failure = error;
        await client.query('rollback').catch(() => {});
        throw error;
      } finally {
        if (listens) client.removeListener('error', onClientError);
        client.release(failure || clientError || undefined);
      }
    });
    // A rejected business transaction must reach its caller but must not poison
    // the serial write queue and make every later payout impossible.
    this.queue = task.catch(() => {});
    return task;
  }

  async close() {
    try { await this.queue; } catch { /* reported by the caller that triggered the write */ }
    if (this.pool && this.ownsPool) await this.pool.end();
  }
}
