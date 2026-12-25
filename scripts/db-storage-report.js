#!/usr/bin/env node
/**
 * Read-only PostgreSQL storage report. Run with DATABASE_URL in a safe shell
 * (Render Shell / local operator terminal). It never prints credentials.
 *
 * Reports stored vs uncompressed JSON size per world_state row and per
 * durable_state namespace, to explain high server heap usage after startup.
 */
const databaseUrl = process.env.DATABASE_URL || '';
if (!databaseUrl) {
  console.error(JSON.stringify({ error: 'Set DATABASE_URL to inspect the database.' }));
  process.exit(2);
}

let pg;
try { pg = await import('pg'); }
catch { console.error(JSON.stringify({ error: 'The pg package is required.' })); process.exit(2); }
const Pool = pg.Pool || pg.default?.Pool;
const pool = new Pool({
  connectionString: databaseUrl,
  max: 1,
  connectionTimeoutMillis: 10_000,
  ssl: /sslmode=require|render\.com/.test(databaseUrl) ? { rejectUnauthorized: false } : undefined,
});

const bytes = value => Number(value) || 0;
const pretty = value => {
  const n = bytes(value);
  if (n >= 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
};

try {
  const db = await pool.query('select current_database() as database, pg_database_size(current_database()) as total_bytes');
  const report = {
    database: db.rows[0].database,
    total_size: pretty(db.rows[0].total_bytes),
    total_bytes: bytes(db.rows[0].total_bytes),
    world_state: [],
    durable_state: [],
    durable_records: [],
  };
  const hasWorldState = await pool.query("select to_regclass('public.world_state') is not null as present");
  if (hasWorldState.rows[0].present) {
    const rows = await pool.query(`
      select id, revision, updated_at,
             pg_column_size(state) as stored_bytes,
             octet_length(state::text) as json_bytes
      from world_state
      order by octet_length(state::text) desc nulls last
      limit 25
    `);
    report.world_state = rows.rows.map(row => ({
      id: row.id, revision: Number(row.revision), updated_at: row.updated_at,
      stored: pretty(row.stored_bytes), json: pretty(row.json_bytes), json_bytes: bytes(row.json_bytes),
    }));
  }
  const hasDurable = await pool.query("select to_regclass('public.durable_state') is not null as present");
  if (hasDurable.rows[0].present) {
    const groups = await pool.query(`
      select namespace, count(*)::int as records,
             coalesce(sum(pg_column_size(state)), 0) as stored_bytes,
             coalesce(sum(octet_length(state::text)), 0) as json_bytes
      from durable_state
      group by namespace
      order by coalesce(sum(octet_length(state::text)), 0) desc
    `);
    report.durable_state = groups.rows.map(row => ({
      namespace: row.namespace, records: row.records,
      stored: pretty(row.stored_bytes), json: pretty(row.json_bytes), json_bytes: bytes(row.json_bytes),
    }));
    const largest = await pool.query(`
      select namespace, record_id, pg_column_size(state) as stored_bytes,
             octet_length(state::text) as json_bytes, updated_at
      from durable_state
      order by octet_length(state::text) desc nulls last
      limit 15
    `);
    report.durable_records = largest.rows.map(row => ({
      namespace: row.namespace, record_id: row.record_id,
      stored: pretty(row.stored_bytes), json: pretty(row.json_bytes), json_bytes: bytes(row.json_bytes),
      updated_at: row.updated_at,
    }));
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  console.error(JSON.stringify({ error: error?.code || error?.name || 'DB_REPORT_FAILED' }));
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}
