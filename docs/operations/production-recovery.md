# Production recovery runbook

Applies to the single Render web service `lastseat` (Docker) and its Render
PostgreSQL database. The checked-in blueprint requests the free plan, but do
not assume the live plan: read the current instance type, disk and instance
count from the dashboard first. Read this before restarting, redeploying, rolling
back or changing environment variables.

## Symptom: the origin returns 502

A Render 502 means the platform could not get a healthy response from the
instance. It is not proof that the database is broken, and it is not fixed by
"just redeploying" in every case.

Observed on 2026-12-11: `lastseat.ing` returned 502 on `/`, `/world` and
`/api/health`, then returned 200 on all three a short time later with no action
taken. Later the same day it flapped again (two 502s, then 200 within 30
seconds). The market snapshot's `scheduler.startedAt` changed between checks
(07:17 and 08:39), proving the process restarted. Fast 502 responses (about
0.16 s) come from the platform router, not the app. Render logs and events are
required to distinguish free-plan sleep/wake, a crash restart or a deploy gap;
none were available from this checkout. By 11:10 UTC the origin had returned
502 continuously for over an hour, with the Render edge header
`x-render-routing: dynamic-paid-error`, so this was no longer a simple cold
start. At 18:47 UTC the origin returned 200 again; the market snapshot showed a
process started at 18:45, and the build was still the old one (no `/api/status`).
The outage therefore ended without a code deploy - a platform/instance
recovery - but its cause still requires the Render events log to confirm. It
lasted roughly nine hours.

## Connection-refused evidence (2026-12-11 ~13:56 UTC, from the Render logs)

```
arena_room_failed roomId=ttt-1 errorType=StorageError code=ECONNREFUSED
arena_room_failed roomId=ttt-2 errorType=StorageError code=ECONNREFUSED
# both rooms exhausted the four-attempt retry budget
arena_survival_failed (repeated)
market_research_background_failed job=quote_monitor
```

`ECONNREFUSED` is a connection failure, not a game-rule or settlement
failure. It affected Arena checkpoints, Survival and the market quote monitor,
which all write through PostgreSQL-backed stores. Investigate in this order:

1. **Database availability** - is `lastseat-db` available, restarting or at its
   connection limit? Check its status, connection graph and Render events.
2. **Connection count** - until this release every durable document had its own
   pool (up to four clients each, fourteen pools). During a rolling deploy two
   instances could double that and exceed the plan's limit. This release shares
   one bounded pool (`DATABASE_POOL_MAX`, default 2 for the 256 MB plan).
3. **DATABASE_URL** - confirm the service uses the database's internal
   connection string, not an old external/localhost URL. Never print it.
4. **Deployment overlap** - check whether two deploys were live at once.
5. **Postgres maintenance** - provider restarts refuse connections briefly;
   pools should recover on the next query.

After deploying this release, `/api/status` reports
`database.pool {max,total,idle,waiting}` and `arena.failures`. A waiting count
that stays high, or `total` at `max`, means the pool is saturated: lower
`DATABASE_POOL_MAX` only with measured headroom, otherwise investigate slow
queries. The 256 MB plan benchmark is in
[postgres-memory-budget.md](postgres-memory-budget.md): two connections match
the sustained throughput of eight while using substantially less memory. Run `npm run smoke:production-equivalent` locally, which now
terminates the server's database connections mid-run and verifies recovery.

Failed-run rotation is **not** a fix for `ECONNREFUSED`; it only unsticks a room
whose settlement failed for a non-connectivity reason.

### Startup database gate (bounded and fail-closed)

Before any durable store is opened, startup probes the shared pool with
`select 1` and then opens the durable tables. Only transient connection errors
(`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN`, `ENOTFOUND`, server
starting/shutting down SQLSTATEs, and temporarily refused sessions) are
retried; authentication, schema and data errors fail immediately. Logs are
structured and contain no credentials or connection strings:

- `startup_database_retry` - one refused attempt and the delay before the next.
- `startup_database_recovered` - the database became reachable; startup continues.
- `startup_database_failed` - the attempt or time budget is exhausted.
- `startup_recovery_failed` - the process exits non-zero; persistence is never
  disabled, downgraded or replaced by a fresh store.

Defaults bound startup to 6 attempts, exponential backoff from 1 s to 8 s and a
45 s budget, well inside the platform port-bind window. Operators can tune
`STARTUP_DB_RETRY_ATTEMPTS`, `STARTUP_DB_RETRY_BASE_MS`,
`STARTUP_DB_RETRY_MAX_MS` and `STARTUP_DB_RETRY_BUDGET_MS` without a code
change. Retry only bridges a short outage: if `Session recovery failed during
durable_database: connect ECONNREFUSED` persists, the database endpoint itself
is unavailable. In the Render dashboard check that `lastseat-db` is Available
(not expired or suspended), that it and `lastseat` are in the same region and
workspace, and that `DATABASE_URL` is the database's current internal
connection string (a hostname, never a hardcoded IP). Do not delete, reset or
recreate `lastseat-db` to clear the error; durable Arena, world and ledger
history lives there.

### December 14 read-only audit

The live service was still running commit `506df5e` from the public-beta
release, not the later main branch. Its one web instance was `1c-2g`; the
PostgreSQL 18 instance was `0.1c-256mb` with 5 GB storage and no Render
connection pooler. `/api/health` returned HTTP 200 but reported all four
Arena rooms degraded. The research scheduler had not completed a round since
December 11; the quote monitor was logging a failure about every 20 seconds.
The spending ledger reported a $2 daily and $20 total limit with no pending
reservation. The database dashboard said Available; its connection and
transaction charts had no data for the selected 12-hour range. These
observations do not establish the original cause of connection refusal.

The current main branch uses one bounded pool, whereas the live `506df5e`
commit still creates independent document pools. A later release must be
verified as a whole before deployment. Once the storage-recovery correction
is integrated, Arena rooms continue probing after a storage error at a slow
interval while remaining degraded until a checkpoint succeeds. Research,
social and paper-perpetual document stores may retry later writes after a
failed attempt; the failed caller still receives the error and revision checks
still prevent an older writer from replacing a newer row. Do not manually
reset an Arena room or database document to clear this condition.

## Where to look

1. Render dashboard → the `lastseat` web service → **Logs**. Filter for:
   - `Session recovery failed during <phase>:` - a store open or restore
     failed and the process exited. The phase names the subsystem (for example
     `social`, `treasury`, `gameplay_progress` or `compound`), so the operator
     knows what to inspect before changing anything.
   - `world_store_restart_required` - a competing writer advanced the
     PostgreSQL revision; the instance deliberately exits to reload.
   - `market_research_start_failed`, `perp_paper_start_failed`,
     `market_research_background_failed` - a background subsystem failed.
   - `server_started` / `server_shutdown_started` - deployment overlap or
     restarts.
   - `request_failed` with a repeated error code - a runtime fault, not startup.
2. **Events** - did the instance restart, spin down, exhaust memory (OOM) or
   fail a deploy? A free instance sleeps when idle and wakes on request; a paid
   instance should not.
3. **Metrics** - memory near the 512 MB free-plan limit, or sustained CPU.
4. **Deploys** - which commit is live, and whether an older deploy is still
   draining during a rolling deploy.
5. `https://lastseat.ing/api/health` - once it responds, this is the fastest
   way to see storage mode, background subsystems and their status.

## Render dashboard procedure (when access is available)

1. Open the `lastseat` web service. Read the header: plan, instance count,
   region and last deploy time. Do not change anything yet.
2. **Logs** → stream the last 15 minutes. Search for the markers above. Copy
   the failing line and the timestamp.
3. **Events** → read the last 24 hours in order. Note whether the last event was
   a deploy, a restart, an OOM, a suspend or a manual restart.
4. **Deploys** → identify the live deploy's commit and status. Compare it with
   `git log -1 origin/main` locally. A 502 with a live old deploy means the
   build is not the problem; a failed deploy means it is.
5. **Environment** → compare keys with `render.yaml`. Never print secret values.
   If a value is wrong, change it and save; Render redeploys.
6. **Metrics** → check memory against the plan limit and sustained CPU.
7. **Database** → `lastseat-db` → status and connections. Do not reset, delete
   or restore the database to fix a web-service 502.
8. Recover with the least destructive action:
   - failed deploy → redeploy the same commit, or roll back to the last healthy deploy;
   - crash loop → disable the optional services below, deploy, then read `startup_phase`;
   - OOM → reduce services or upgrade the plan;
   - suspended → resume;
   - platform error → wait, then contact Render support with the `rndr-id` header.
9. After recovery, verify the checks in "Post-recovery verification".

## Local production-equivalent check

With a local PostgreSQL:

```sh
DATABASE_URL=postgres://postgres@localhost:55432/postgres npm run smoke:production-equivalent
```

It boots the real server with `NODE_ENV=production`, isolated Postgres, paper
markets, paper perpetuals, the research scheduler, hosted inference and an
enabled campaign. It performs read-only Jupiter discovery, verifies
`/api/health`, `/api/status`, `/api/economy/*`, `/api/market-research/*` and
`/status`, then asserts a clean SIGTERM shutdown. It makes no paid model call
(the model key is a placeholder and the first round is 30 minutes away).

## Database diagnostics and honest readiness

When the origin answers but persistence is in doubt, run the credential-safe
diagnostics command where `DATABASE_URL` is configured (locally, or inside the
running container):

```sh
npm run db:diagnose
# container: docker exec <container> node scripts/db-diagnostics.js
```

It prints one JSON object and checks configuration, DNS, TCP, PostgreSQL
auth/handshake and `SELECT 1`, in that order. Exit codes are `0` ok, `2`
configuration, `3` DNS, `4` TCP, `5` PostgreSQL auth/handshake and `6` the
query. It never prints the connection URL, credentials, host names, SQL or
driver messages, so its output is safe to paste into an issue.

Read the public endpoints as follows:

- `/api/ready` returns 200 only while the process is started, not shutting
  down, and the database probe succeeds. Anything else is 503.
- `/api/live` is the Render process-liveness check (200 while Node is running; independent of PostgreSQL). The dashboard Health Check Path must be `/api/live`; a Blueprint change does not always update an existing service automatically.
- `/api/health` returns 200 only when the database probe succeeds and every
  required component reports `ok`. During a database outage it returns 503 with
  `ok: false`, `application: "degraded"`, `storage: "unavailable"`, a safe
  `database` probe view and `production_storage.status: "unavailable"`. Render
  uses this path as its health check, so a database outage is intentionally
  reported as unhealthy.
- `/api/status` stays HTTP 200 for dashboards but reports
  `ok: false, status: "degraded"` with a `database` component and
  `database.status/reachable/probe`. HTTP 200 alone never means persistence is
  operational.

Optional tuning: `DATABASE_HEALTH_TIMEOUT_MS` (default 2000),
`DATABASE_HEALTH_CACHE_MS` (default 3000) and
`DATABASE_HEALTH_FAILURE_CACHE_MS` (default 5000).

## First response, in order

1. **Wait and retry once.** Request `/api/health` with a long timeout. A free
   instance may need up to a minute to wake. Do not redeploy while it is waking.
2. **If it returns 200:** record the health JSON and the deploy commit. Check
   that `production_storage.mode` is `postgres`, `world_farm.storage` is
   `postgres`, and that `market-research` reports the expected scheduler. No
   recovery action is needed; investigate the 502 window from the logs.
3. **If it stays 502:** open the logs before changing anything. Read the last
   `server_started`, failure line or restart reason. Do not recreate the
   database or the service.
4. **If the process is crash-looping on startup:** disable the optional
   background services below, then redeploy the same commit. If startup still
   fails on a durable store, stop and inspect the `world_state` rows before any
   further action.
5. **If the current deploy is broken and the previous one was healthy:** roll
   back to the previous successful deploy from the Render Deploys page. Do not
   roll back the database.

## Disabling background services temporarily

Set these in Render → Environment, then save (Render redeploys):

| Variable | Temporary value | Effect |
|---|---|---|
| `MARKET_MODELS_ENABLED` | `0` | Stops paid Agent Markets inference |
| `MARKET_RESEARCH_AUTO_MS` | `0` | Stops the 30-minute research scheduler |
| `MARKET_QUOTE_REFRESH_MS` | `0` | Stops the quote monitor |
| `MARKET_PERP_PAPER_ENABLED` | `0` | Stops the paper perpetual ledger |
| `WORLD_ECONOMIC_EMERGENCY_PAUSE` | `1` | Pauses every economic product |

These are diagnostic switches. Re-enable them one at a time and watch the logs
after the service is healthy. `WORLD_ECONOMIC_EMERGENCY_PAUSE=1` can always be
set, and runtime operator controls can only pause products, never enable one
the environment did not enable.

## Competing writers and deployment overlap

The world uses one authoritative PostgreSQL document per `rowId` with an
optimistic revision check. Two instances writing the same row cannot silently
overwrite each other: the loser receives `STALE_WORLD_STATE`.

- Keep the web service at **one instance**. Do not scale Render horizontally.
- During a rolling deploy the old and new instances can briefly overlap. The
  old instance may log `world_store_restart_required` and exit after the new
  one writes. That is the designed handoff, not corruption.
- `market_research` now catches background timer failures. On a stale revision
  it stops its own timers and keeps serving reads until Render drains it,
  instead of crashing on an unhandled rejection.
- `perp-paper` already disables itself and reloads the newer row on conflict.
- If repeated conflicts continue after the deploy settles, one deployment is
  still writing: identify and stop it in Render rather than deleting data.

## Never do this

- Never delete or recreate the Render PostgreSQL database, or run `drop table`.
- Never point production at an empty database or an empty `MATCHES_DIR` expecting it to "reinitialize".
- Never force-push over a deploy, or restore an old JSON snapshot over newer PostgreSQL writes.
- Never paste `DATABASE_URL`, API keys or the operator token into a PR, issue or chat.
- Never enable payouts, trading or mainnet signing to "test" recovery.

## Safe rollback

1. Roll back the **web service** to the previous successful deploy if the new commit is the cause.
2. Keep the database as-is; revisions are monotonic and an older process will detect a newer row instead of overwriting it.
3. If a configuration change caused the failure, revert the environment variable and redeploy.
4. If the database itself is unhealthy, use the Render PostgreSQL backup/restore tooling with the provider's support - never a hand-copied production file.
5. Verify `/api/health`, one real account, and a restart before reopening traffic.

## Post-recovery verification

- `/api/health` returns `ok: true` with `production_storage.mode=postgres`.
- `/api/ready` returns `ok: true, ready: true`.
- `npm run db:diagnose` exits `0` with every check `ok`.
- `npm run accept:live` passes every read-only check.
- `/api/status` returns `ok: true, status: "operational"` with
  `database.status: "ok"` and the `database` component `operational`.
- `/api/market-research/snapshot` returns markets and the expected scheduler limits.
- `/api/economy/public` returns treasury and revenue status without error.
- Sign in with a test Clerk account, read the balance, and confirm no payout or trade is possible.
- Redeploy once more and confirm the same account values and revisions persist.
