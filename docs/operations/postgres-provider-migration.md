# Contingency: moving production PostgreSQL to another managed provider

Status: **plan only.** No database has been created, migrated or cut over.
This document describes how an owner-approved migration would be executed if
Render PostgreSQL cannot be recovered or its plan/region/retention becomes
unacceptable.

The application is provider-neutral: it only needs a PostgreSQL connection
string in `DATABASE_URL`. There is no provider SDK, no vendor-specific schema
and no migration framework - tables are created on boot with
`create table if not exists`.

## Requirements for the target provider

- PostgreSQL 17 or 18 (never older than the source major version; restoring a
  newer dump into an older server fails).
- TLS required (`sslmode=require`; the app accepts the provider certificate for
  Render-style URLs - review this for a new provider).
- Connection limit comfortably above the application's bounded pool:
  `DATABASE_POOL_MAX=2` for a 256 MB plan plus operator/diagnostic sessions.
  Size it from the benchmark for a larger target; prefer a pooler that
  supports session mode if the provider's direct limit is small.
- Automated backups and point-in-time recovery with a retention window longer
  than the detection time of an incident.
- Same region as the web service when possible; the app tolerates latency but
  startup and every write are synchronous.
- No extensions are required beyond stock PostgreSQL. Verify the restored
  database has no dependency the target lacks.

## 1. Preflight (read-only)

1. Record the source server version, database size, connection count and the
   latest `world_state` revisions:

   ```sh
   psql "$DATABASE_URL_EXTERNAL" -v ON_ERROR_STOP=1 \
     -c "select current_setting('server_version'), pg_size_pretty(pg_database_size(current_database()))" \
     -c 'select id, revision, updated_at from world_state order by id' \
     -c 'select namespace, count(*) from durable_state group by 1 order by 1'
   ```

2. Inventory the web service environment keys (never values) against
   `render.yaml`.
3. Confirm the target provider's version, TLS mode, connection limit, backup
   retention and region. Do not create the target database as part of this
   repository's work; an owner must approve and provision it.

## 2. Rehearsal (required)

1. Take a fresh source dump (see [render-postgres-recovery.md](render-postgres-recovery.md)
   step 3) with `pg_dump --format=custom --no-owner --no-acl`.
2. Restore it into a **separate empty staging database** on the target
   provider.
3. Start the same application revision against staging with
   `DATABASE_URL=<staging>`, `NODE_ENV=production`, payouts disabled and every
   external financial execution disabled. Verify startup, `/api/health`,
   `/api/ready`, `/api/status`, `npm run accept:live` against the staging origin
   if one exists, one test account, and a restart preserving revisions.
4. Compare table inventory and counts with the source. A mismatch is a stop
   condition.

## 3. Cutover window (owner-approved)

1. Announce maintenance; freeze writes by putting the web service in
   maintenance or suspending it.
2. Take the final source dump and checksum. Keep the previous rehearsal dump
   too.
3. Restore the final dump into the target database.
4. Run the verification queries from
   [render-postgres-recovery.md](render-postgres-recovery.md) step 5 against the
   target.
5. Change only `DATABASE_URL` in the web service to the target's internal URL
   (keep every other key, especially `HOST_SESSION_SECRET`). Keep the source
   database intact.
6. Deploy the reviewed commit and watch the startup phases. Then run:

   ```sh
   npm run accept:live
   DATABASE_URL="$TARGET_DATABASE_URL" npm run db:diagnose
   ```

7. Verify one real account and a restart/redeploy preserving the same values
   and revisions.
8. Resume traffic.

## 4. Rollback

- **Before any write on the target:** point `DATABASE_URL` back to the source
  database and redeploy. The source was never modified.
- **After writes on the target:** do not switch back. Freeze writes, dump the
  target, reconcile it into the source (or restore forward), and repeat
  verification. Keep both databases until acceptance passes.
- Keep the source database for the provider's retention window after a
  successful cutover; decommission it only with explicit owner approval.

## 5. Boundaries

This plan does not enable payouts, real trading, commitments or treasury
spending. `WORLD_SOL_PAYOUTS_ENABLED=0`, `WORLD_LAMPORTS_PER_CREDIT=0` and
`MARKET_COMMITMENTS_ENABLED=0` remain in force throughout. No secrets are
committed or printed; connection strings stay in the secret store and a
private terminal.
