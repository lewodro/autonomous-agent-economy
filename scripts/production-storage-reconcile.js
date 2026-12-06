#!/usr/bin/env node
/** Read-only inventory and reconciliation of an offline MATCHES_DIR snapshot. */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const worldDocuments = new Map([
  ['world/world-farm.json', 'main'],
  ['world/world-economy.json', 'world-economy'],
  ['world/arena-stats.json', 'arena-stats'],
  ['world/treasury-ledger.json', 'treasury-ledger'],
]);
function collection(relative) {
  const name = path.basename(relative, '.json');
  if (/^seat-[a-f0-9]{64}\.json$/.test(relative)) return ['replays', name];
  if (/^sessions\/[a-f0-9-]{36}\.json$/.test(relative)) return ['experiment-sessions', name];
  if (/^experiments\/[a-f0-9-]{36}\.json$/.test(relative)) return ['experiments', name];
  if (relative === 'arena/survival.json') return ['arena-survival', name];
  if (relative.startsWith('arena/') && !relative.slice(6).includes('/')) return ['arena-rooms', name];
  const privateMatch = /^private-arena\/([a-f0-9-]{36})\/(rooms|survival)\/([^/]+)\.json$/.exec(relative);
  if (privateMatch) return [`private-${privateMatch[2]}-${privateMatch[1].replaceAll('-', '').slice(0, 32)}`, privateMatch[3]];
  const privateAgent = /^private-arena\/([a-f0-9-]{36})\/agent\.json$/.exec(relative);
  if (privateAgent) return [`private-agent-${privateAgent[1].replaceAll('-', '').slice(0, 32)}`, 'agent'];
  return null;
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
async function files(directory, relative = '') {
  const names = await readdir(path.join(directory, relative), { withFileTypes: true });
  const result = [];
  for (const entry of names) {
    const next = path.posix.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Snapshot contains a symbolic link: ${next}`);
    if (entry.isDirectory()) result.push(...await files(directory, next));
    else if (entry.isFile() && entry.name.endsWith('.json')) result.push(next);
  }
  return result.sort();
}
export async function inspectSnapshot(directory, query = null) {
  const names = await files(directory), records = [], unclassified = [], scratch = [];
  for (const relative of names) {
    if (relative === 'world/table.json' || relative === 'compound/compound.json') {
      scratch.push(relative); continue;
    }
    const rowId = worldDocuments.get(relative), keyed = collection(relative);
    if (!rowId && !keyed) { unclassified.push(relative); continue; }
    const source = JSON.parse(await readFile(path.join(directory, relative), 'utf8'));
    const record = { path: relative, target: rowId ? `world_state/${rowId}` : `durable_state/${keyed[0]}/${keyed[1]}`, source_sha256: digest(source), matches: null };
    if (query) {
      const result = rowId
        ? await query('select state from world_state where id=$1', [rowId])
        : await query('select state from durable_state where namespace=$1 and record_id=$2', keyed);
      record.matches = result.rows[0] ? digest(result.rows[0].state) === record.source_sha256 : false;
    }
    records.push(record);
  }
  const farm = records.find(record => record.path === 'world/world-farm.json');
  if (!farm) throw new Error('Snapshot is missing world/world-farm.json; refusing to certify an empty account migration');
  return { source: path.resolve(directory), records, scratch, unclassified, verified: Boolean(query) && records.every(record => record.matches) && unclassified.length === 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const source = process.argv[2];
  if (!source || !path.isAbsolute(source)) throw new Error('Usage: node scripts/production-storage-reconcile.js /absolute/offline-snapshot [--verify-db]');
  const verify = process.argv[3] === '--verify-db';
  if (process.argv[3] && !verify) throw new Error('Unknown option');
  let pool;
  try {
    if (verify) {
      if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for --verify-db');
      const { Pool } = await import('pg');
      pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /sslmode=require|render\.com/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined });
    }
    const report = await inspectSnapshot(source, pool ? (...args) => pool.query(...args) : null);
    console.log(JSON.stringify(report, null, 2));
    if (report.unclassified.length || (verify && !report.verified)) process.exitCode = 1;
  } finally { await pool?.end(); }
}
