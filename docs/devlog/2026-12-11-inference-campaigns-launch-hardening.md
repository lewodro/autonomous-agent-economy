---
date: 2026-12-11
title: Developer-sponsored inference campaigns and launch hardening
summary: A campaign workflow turns verified season activity into bounded, spend-only inference credits, and background market research now survives competing writers instead of crashing.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/5ced731
---
## Why
The project already had verified activity, season objectives, achievements, promotional inference credits and a grind league. What was missing was the operator workflow that ties them together for a public beta: transparent criteria, a campaign budget, per-account caps, idempotent grants, public rules and a way to run either manually or automatically.

## Campaign
`service/inference-campaigns.js` reads `GameplayProgress` and grants through `InferenceCreditGateway`. There is no second ledger. Daily, weekly and achievement awards use request ids of the form `campaign-{id}-{kind}-{window}-{accountRef}` so retries and automatic runs cannot double-pay. Settings are persisted with the other economy settings and validated; the seeded beta is 500 credits total, 50 per account, 5 daily / 20 weekly / 10 achievement, and stays disabled until an operator enables it. `GET /api/economy/campaign` publishes the rules and aggregate progress without account keys. The operator console previews and awards from the same plan.

## Reliability
The market-research timers previously called `void monitorQuotes()`; a `STALE_WORLD_STATE` save failure during a rolling deploy became an unhandled rejection and terminated the process. Timer work now goes through `_runBackground`, which logs ordinary failures and, on a competing-writer conflict, records the error and stops its own timers while continuing to serve reads until the platform drains the instance.

## Operations
`docs/operations/production-recovery.md` records the 502 response observed on 2026-12-11, the recovery order, where to find Render logs, which background services to disable temporarily and safe rollback rules. The PostgreSQL cutover document now notes that production is running in Postgres mode.

## Tests
- `node --test`: 770 tests, 766 pass, 4 skipped, 0 fail.
- `npm run test:postgres`: 27 pass, including the campaign grant-prefix query.
- `node scripts/check.js`, `tsc -p web/tsconfig.json --noEmit` and `docs:check` pass.
