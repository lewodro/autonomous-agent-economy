---
date: 2026-12-31
title: Render deploy recovery, startup retries and stale-build acceptance
summary: Render builds succeeded while deploys failed on a PostgreSQL connection drop during startup restores. Every database-backed startup phase now retries transient failures within a bounded budget, and live acceptance rejects stale builds and wrong commits.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/6e47f1f52d9321530acf87bc2e24c5ea9389cfa6
category: infrastructure
status: merged
---
## Why
Render Docker builds and image exports completed, but the deploy failed during startup with `startup_recovery_failed` in `phase: world_farm` (`Connection terminated unexpectedly`, `attempts: 1`). The bounded startup retry only wrapped the initial `durable_database` open; later PostgreSQL-backed restore phases were unguarded, so a single transient database drop exited the process on attempt 1.

The restarted instance recovered `durable_database` after three attempts (`ECONNREFUSED`, then `57P03`) and logged `server_started` on port 10000, then PostgreSQL dropped connections again (`ECONNREFUSED` across arena, market and social writes). With Render checking the strict `/api/health` endpoint — which correctly returns 503 while PostgreSQL is unreachable — the deploy never reached a healthy state and the origin returned 502. Meanwhile the old `aabfb249` build passed the previous `accept:live` matrix even though `/api/live` and `/devlog/` were 404 and new main was not deployed.

## Changes
- `771f7949` adds `/devlog/` and `/api/live` checks to `scripts/acceptance-live.js` plus an optional `--expect-commit <sha>` assertion, so an old build or wrong commit cannot pass acceptance. Tests and recovery docs updated.
- `6e47f1f5` routes every PostgreSQL-backed startup restore phase through `withStartupRetry` in `server.js`, logging `startup_database_retry` / `startup_database_recovered` and still failing closed if the database never becomes reachable. Only transient transport and PostgreSQL shutdown/startup codes are retried; schema, permission and data errors still fail immediately.
- `render.yaml` now sets `STARTUP_DB_RETRY_ATTEMPTS=12` and `STARTUP_DB_RETRY_BUDGET_MS=120000`; `docs/operations/launch-day-render-clerk-postgres.md` documents the wider retry coverage and the `/api/live` Render health-check requirement.

## Deployment checklist
- Set Render → `lastseat` → Settings → Health Check Path to `/api/live` in the dashboard; Blueprint changes do not always update an existing service.
- Keep `DATABASE_POOL_MAX=2` and confirm `lastseat-db` is stable before redeploying.
- Deploy latest `main` and verify with `npm run accept:live -- --expect-commit <deployed-sha>`; all 14 checks must pass alongside `/api/live`, `/api/ready`, `/api/health`, `/api/status` and `/devlog/`.

## Verification
- GitHub Actions on both `771f7949` and `6e47f1f5`: Node.js CI, Offline validation, CodeQL and Production Docker runtime all succeeded.
- Targeted tests passed: `test/startup-retry.test.js` (7/7), `test/acceptance-live.test.js` (6/6), deployment/config/database-health tests (12/12); `node --check`, `docs:check`, `release:check` passed.
- The deployed `6e47f1f5` build served `/api/live`, `/api/ready`, `/api/health`, `/api/status`, `/devlog/` and `/` with HTTP 200 while PostgreSQL was reachable, then returned 502 during later database-origin disruption. This entry records the deploy-hardening code; Render Postgres availability remains the operator dependency.
