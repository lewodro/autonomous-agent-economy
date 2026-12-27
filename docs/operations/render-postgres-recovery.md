# Recovering the production Render PostgreSQL database

This is the operator runbook for the Render PostgreSQL instance behind
`lastseat.ing` (`lastseat-db`). It covers evidence gathering, a safe backup,
restore into a **new** database, verification, environment reconciliation,
deployment acceptance and rollback.

It is written to be usable without a developer laptop in the dashboard, and
with `psql`/`pg_dump` from a trusted terminal. Nothing here creates, migrates or
deletes a database by itself.

> **Stop conditions.** Do not continue if you cannot take a backup, cannot
> identify the live database, or are asked to "reset" the instance. Keep the
> original database untouched until acceptance passes and the retention window
> has elapsed.

See also [production-recovery.md](production-recovery.md) for the
symptom-first response and [production-postgres-cutover.md](production-postgres-cutover.md)
for the historical cutover record.

## 0. Facts to collect before changing anything

From a terminal (read-only):

```sh
curl -sS -o /tmp/status.json -w 'status %{http_code}\n' https://lastseat.ing/api/status
curl -sS -o /tmp/health.json -w 'health %{http_code}\n' https://lastseat.ing/api/health
curl -sS -o /tmp/ready.json  -w 'ready  %{http_code}\n' https://lastseat.ing/api/ready
node -e 'for (const f of ["status","health","ready"]) { try { const j=require(`/tmp/${f}.json`); console.log(f, JSON.stringify({ok:j.ok,status:j.status,application:j.application,storage:j.storage,database:j.database&&{status:j.database.status,reachable:j.database.reachable,code:j.database.probe&&j.database.probe.code},degraded:j.degraded_components,commit:j.commit})); } catch (e) { console.log(f, "not json"); } }'
```

Record: deployed commit, `database.status`, the safe probe code, degraded
components, and the timestamp. Then read the Render dashboard:

- **lastseat** web service → Logs: look for `Session recovery failed during
  <phase>`, `world_store_restart_required`, repeated `request_failed`, and
  `ECONNREFUSED`.
- **lastseat-db** → status, connections, disk, latest backup/PITR window.
- **Events/Deploys**: was the last change a deploy, restart, OOM or suspend?

If the web service is up but the database refuses connections, the database is
the subject; do not redeploy the web service as a first response.

## 1. Freeze writes

Before any backup or restore, stop new writes so the backup is a real point in
time:

1. Put the web service in maintenance mode, or suspend it from the dashboard.
2. Record the exact time and the last healthy `/api/status` database revision.
3. Do not change environment variables yet.

If the service is already crash-looping or refusing all database writes, note
that instead; it is evidence, not a reason to skip the backup.

## 2. Assess the database read-only

In the Render dashboard open **lastseat-db**. If it reports a failed state,
disk exhaustion, or a provider incident, stop and use Render support / the
provider's restore UI. Do not attempt a manual restore over it.

Take the **external** connection string from the database page into a private
shell (never into a command line, file, CI log or pull request):

```sh
read -rs DATABASE_URL_EXTERNAL   # paste the external URL, press Enter
export PGSSLMODE=require         # Render external connections require TLS
```

Inspect without writing:

```sh
psql "$DATABASE_URL_EXTERNAL" -v ON_ERROR_STOP=1 \
  -c 'select 1 as ok' \
  -c 'select pg_is_in_recovery() as standby' \
  -c "select current_setting('server_version') as version, current_setting('max_connections') as max_connections" \
  -c "select count(*) as connections from pg_stat_activity where datname = current_database()" \
  -c "select table_name from information_schema.tables where table_schema='public' order by 1"
```

If this fails with `ECONNREFUSED`, authentication, or TLS errors, run the
application diagnostics for a safe classification (it never prints the URL):

```sh
DATABASE_URL="$DATABASE_URL_EXTERNAL" npm run db:diagnose
# 0 ok · 2 configuration · 3 DNS · 4 TCP · 5 PostgreSQL auth/handshake · 6 SELECT 1
```

A TCP failure (4) means the endpoint is down or unreachable: use the provider
status page/support or the restore UI. An auth failure (5) means the credential
is wrong or rotated: fix the credential, not the data.

## 3. Back up before restoring anything

Run from a trusted machine with a disk you control. `pg_dump` must be at least
the server's major version.

```sh
umask 077
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
pg_dump --format=custom --no-owner --no-acl --file="lastseat-$STAMP.dump" "$DATABASE_URL_EXTERNAL"
shasum -a 256 "lastseat-$STAMP.dump" | tee "lastseat-$STAMP.dump.sha256"
```

- Store the dump and checksum encrypted and off-machine (a second immutable
  copy is required before a restore).
- It contains player and treasury records. Never commit it, upload it to an
  issue, or paste it in chat.
- If `pg_dump` fails, stop. Do not proceed with a restore from an unknown
  source.
- If the database is unreachable, the only safe backup is Render's own latest
  backup/PITR snapshot. Record its timestamp and retention.

## 4. Restore into a new database (never over lastseat-db)

Preferred path: Render dashboard → **lastseat-db** → Backups/Recovery →
restore to a **new** database instance (or PITR to a new instance). Record the
new instance name and connection string. Never choose reset/delete/recreate.

Manual path, only into a newly provisioned **empty** database:

```sh
read -rs RESTORED_DATABASE_URL   # new empty database, never the live one
pg_restore --dbname="$RESTORED_DATABASE_URL" --no-owner --no-acl \
  --single-transaction --exit-on-error "lastseat-$STAMP.dump"
```

If the dump was taken with a different server major version, restore into the
same or a newer major version, never an older one.

## 5. Verify the restored database

Run the same read-only checks against `RESTORED_DATABASE_URL`, plus revision and
inventory checks. These queries print no player secrets.

```sh
psql "$RESTORED_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -c 'select 1 as ok' \
  -c "select count(*) as tables from information_schema.tables where table_schema='public'" \
  -c 'select id, revision, updated_at from world_state order by id' \
  -c 'select namespace, count(*) from durable_state group by 1 order by 1' \
  -c 'select count(*) from durable_state_imports' \
  -c 'select count(*) from world_inference_credit_requests' \
  -c 'select count(*) from world_payout_withdrawals' \
  -c 'select count(*) from world_revenue_events' \
  -c 'select count(*) from world_reward_distribution_batches'
```

Pass criteria:

- The expected tables exist (`world_state`, `durable_state`,
  `durable_state_imports`, the inference/payout/revenue/reward tables and the
  operator settings/audit tables).
- `world_state` contains the rows the live status reported (`main` and the
  other row ids), and no revision is lower than the pre-restore status.
- `durable_state` namespaces match the pre-restore snapshot; counts are equal
  or greater only if writes continued after the backup timestamp (they should
  not have, because writes were frozen).
- Treasury/payout/inference counts match the pre-restore snapshot.
- No startup migration is required: the application creates missing tables on
  boot, but a restore should already contain them.

Do not switch production to the restored database until these checks pass.

## 6. Reconcile the environment

Open the **lastseat** web service → Environment. Compare keys with
`render.yaml`. Never print values; copy only key names and whether a value is
set.

| Key | Expected during recovery |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Internal URL of the **verified** database |
| `DATABASE_POOL_MAX` | `2` on the 256 MB plan (benchmarked; raise only with measured headroom) |
| `PUBLIC_ORIGIN` / `WORLD_PUBLIC_DOMAIN` | `https://lastseat.ing` / `lastseat.ing` |
| `MATCHES_DIR` | `/data/matches` (scratch; absolute and writable) |
| `DEPLOYMENT_MODE` | `POSTGRES_DURABLE` |
| `HOST_SESSION_SECRET` | **Keep the existing value.** Changing it invalidates signed account cookies |
| `CLERK_PUBLISHABLE_KEY` | Unchanged |
| `ECONOMY_MODE`, `ENTRY_FEE_ENABLED` | `SIMULATED`, `false` |
| `ENABLE_PUBLIC_MODEL_INFERENCE`, `PREDICTIONS_ENABLED` | `false` |
| `WORLD_SOL_PAYOUTS_ENABLED`, `WORLD_LAMPORTS_PER_CREDIT` | `0`, `0` |
| `WORLD_PAYOUT_EMERGENCY_PAUSE` | `1` if present |
| `MARKET_INFERENCE_DAILY_USD`, `MARKET_INFERENCE_TOTAL_USD` | `2`, `20` |
| `MARKET_COMMITMENTS_ENABLED` | `0` |
| `EXTERNAL_AGENTS_WORLD_ENABLED`, `EXTERNAL_AGENTS_MESSAGING_ENABLED` | `false` |

Rules:

- Change `DATABASE_URL` only, unless a value is demonstrably wrong.
- Secrets stay in Render's secret store; never paste them into a log, ticket,
  shell history or commit.
- Do not sync the Blueprint blindly: it can overwrite dashboard-only values.

## 7. Deploy and accept

Deploy the reviewed commit (the one this runbook ships with) and watch the
startup logs. The startup phases end with `server_started`; a failure prints
`startup_recovery_failed` with the phase and a safe code, then exits.

Then, from a terminal:

```sh
curl -fsS https://lastseat.ing/api/ready
curl -fsS https://lastseat.ing/api/health
npm run accept:live
DATABASE_URL="$DATABASE_URL_EXTERNAL" npm run db:diagnose
```

`accept:live` is read-only and checks the public origin, `/devlog/`, `/api/live`
liveness, status, health, readiness, canonical agents, Survival, external
agents, market research and economy endpoints. Pass `--expect-commit <sha>`
(for example `npm run accept:live -- --expect-commit "$(git rev-parse HEAD)"`)
to make it fail when Render is still serving an older build. `db:diagnose` must
exit `0`.

After those pass, and only with owner approval, run the deeper write check
(it creates one small private test experiment):

```sh
DEPLOYMENT_VERIFY_URL=https://lastseat.ing npm run verify:deployment
```

Finally verify one real account (credits, inventory, quests, history), that no
payout or trade is possible, and that a restart/redeploy preserves the same
values and revisions.

## 8. Rollback

- **Web deploy only:** Render → lastseat → Deploys → roll back to the previous
  healthy deploy. This does not touch the database.
- **Wrong database target, no writes yet:** point `DATABASE_URL` back to the
  original `lastseat-db`. It was never deleted, reset or restored over.
- **Writes already landed on the new database:** do **not** switch back
  blindly. Freeze writes, take a fresh dump of the newer database, reconcile it
  with the old one, and restore forward. Then repeat verification.
- **Bad environment change:** restore the previous values you recorded in
  step 6, then redeploy.

## 9. One-off diagnostics

Render Free has no shell. Run the diagnostics from a trusted terminal against
the external URL instead:

```sh
DATABASE_URL="$DATABASE_URL_EXTERNAL" npm run db:diagnose
```

The output contains only safe codes and host/port/database/ssl metadata - never
the URL, credentials, SQL or driver messages - so it is safe to attach to an
incident report.

## Never do this

- Delete, reset, recreate or "restore over" `lastseat-db`.
- Run `pg_restore --clean`, `dropdb`, `truncate` or `delete` during recovery.
- Restore a dump of unknown origin or age.
- Rotate `HOST_SESSION_SECRET` as part of an outage fix.
- Enable payouts, real trading or treasury spending to "test" recovery.
- Paste connection strings into shell history, CI, PRs, logs or screenshots.
- Assume HTTP 200 from `/api/health` means persistence is healthy: check
  `storage`, `database`, and `/api/status`.

For moving to a different managed PostgreSQL provider, see
[postgres-provider-migration.md](postgres-provider-migration.md). That document
is a plan only; no migration is performed by this repository.
