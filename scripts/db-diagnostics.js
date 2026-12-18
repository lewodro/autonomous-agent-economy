#!/usr/bin/env node
/**
 * Credential-safe database diagnostics. Reads DATABASE_URL from the process
 * environment so credentials never appear in argv. Prints one JSON object.
 *
 * Exit codes: 0 ok, 2 configuration, 3 DNS, 4 TCP, 5 PostgreSQL auth/handshake,
 * 6 SELECT 1 query.
 */
import { runDatabaseDiagnostics } from '../service/database-diagnostics.js';

const timeoutMs = process.env.DB_DIAGNOSTICS_TIMEOUT_MS || 5_000;
const result = await runDatabaseDiagnostics({
  databaseUrl: process.env.DATABASE_URL,
  timeoutMs,
});
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.exit_code;
