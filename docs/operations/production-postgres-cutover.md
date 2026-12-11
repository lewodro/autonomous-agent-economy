# Production PostgreSQL cutover and release preflight

> **Status update 2026-12-11:** the cutover has since happened. The live
> `/api/health` reports `production_storage.mode=postgres`,
> `world_farm.storage=postgres`, `treasury.storage=postgres` and durable Arena
> history. The 2026-12-05 evidence below is kept as the historical record of why
> the cutover required a backup and rehearsal. For outage handling see the
> [production recovery runbook](production-recovery.md).

## Current evidence and stop condition

On 2026-12-05 the live `/api/health` response still reported `production_storage.mode=file`, `world_farm.storage=json`, zero registered accounts, and zero treasury events. The Render service's Environment page has **no `DATABASE_URL` key**. Its linked `lastseat-demo` Blueprint has only one resource (the web service), and its sole sync is commit `48e4293` from the original free-demo setup. That version of `render.yaml` has no database and sets `DEPLOYMENT_MODE=EPHEMERAL_DEMO`. Later code deploys did not sync the newer Blueprint definition. This is why the committed current `render.yaml`, which specifies `DATABASE_URL` from `lastseat-db`, differs from the live service. `server.js` passes `process.env.DATABASE_URL || null` to every durable store; absent that variable, `ensureProductionStorage` and `WorldStore` select file/JSON storage.

The live web service is on Render's Free plan. Its Disk page says persistent disks are unavailable, and its Shell page says shell access is unavailable on this plan. Its health response says file mode **requires** a persistent disk, so current file-backed state is not durably protected across instance replacement. Although account and treasury-event counts were zero, the live Arena lifetime count reached 38 settled matches on 2026-12-05 and continued increasing. The running instance has valuable state. Treat it as the only possible source until its complete state is inventoried. The health label `compound.storage=postgres_history` names its history collection implementation and does not establish a PostgreSQL connection; `production_storage.mode=file` and the missing `DATABASE_URL` are authoritative for storage selection.

**Do not add `DATABASE_URL` to the live service yet.** The current JSON files may be the only copy of accounts, wallet verification, credits, inventory, discoveries, quests, arena history, and treasury events. A fresh Render filesystem with PostgreSQL enabled would initialize empty rows if the old files are absent.

## Required source inventory and backup

1. Put the live service in maintenance or otherwise stop writes; record the final JSON-mode health counters and deployment revision. The existing startup importer is idempotent but cannot reconcile writes made after the source snapshot.
2. Obtain an offline, access-controlled copy of the complete `MATCHES_DIR` tree from the **currently running production instance**, including hidden files and nested directories. Render Free has neither an attached persistent disk nor dashboard shell access. Confirm a supported way to export the running filesystem before a restart, upgrade, Blueprint sync, or `DATABASE_URL` change; if no such path is available, stop and arrange an owner-approved secure export mechanism with Render support. Do not copy a local developer `matches/` tree. Include `world/world-farm.json`, `world/treasury-ledger.json`, `world/world-economy.json` if present, `world/arena-stats.json`, `arena/`, `sessions/`, `experiments/`, `private-arena/`, `compound/`, root replay files, and `operator-preflight-audit.jsonl`. Preserve file permissions. Keep a second immutable backup and record its archive checksum. Never put this backup, database dump, or connection string in GitHub.
3. On a trusted machine, run `node scripts/production-storage-reconcile.js /absolute/offline-snapshot`. This is read-only. It fails if the account document is absent or if it finds unclassified JSON files. Investigate every unclassified file before proceeding. The manifest contains paths and document hashes only; keep it private because paths may contain private IDs. `world/table.json` and `compound/compound.json` are reported as scratch. Completed Compound history requires separate validation because the service derives its durable history document from that checkpoint at startup.
4. Dry-run on a **separate empty staging PostgreSQL database** with the snapshot mounted as `MATCHES_DIR`. Start the same application revision with `DATABASE_URL` pointed at staging, payouts disabled, and all external financial execution disabled. Verify startup import receipts, account counts, wallet status, eligible and total credits, quest completions, inventory/equipment, discovery lists, treasury event counts, arena/Survival results, replay count, and private arena state. Private arena collections import lazily when each owner session is opened; exercise those owners in staging. Check completed Compound history separately. A failed or partial import is a stop condition.
5. Run `DATABASE_URL=<staging-url> node scripts/production-storage-reconcile.js /absolute/offline-snapshot --verify-db`. It requires each classified source document to match its PostgreSQL row exactly. A normal application restore or later write may legitimately change a row; run this immediately after the import before normal traffic, and investigate mismatches rather than bypassing them. Also compare domain counts and inspect representative account and treasury records with a restricted operator account.

The source data includes complete wallet public addresses and verification receipts. It contains no reason to export signing keys. Browser-local trophies from `web/src/world/trophies.ts` are not part of server JSON and cannot be migrated by the PostgreSQL importer; server-side discovery evidence is in `world_state/main`. Preserve the same web origin so existing browser-local trophies remain available on that browser.

## Production cutover (requires explicit owner approval)

After the backup and staging reconciliation pass, provision a durable Render PostgreSQL instance and verify its retention/expiry policy. Take a pre-cutover database backup. Stage the validated source files where the **first PostgreSQL boot** can read them, using the same `MATCHES_DIR` paths. Ensure the `world_state` and `durable_state` target rows are absent or reconciled before import. During the maintenance window, set the live service's `DATABASE_URL` to its internal PostgreSQL connection string and deploy exactly the reviewed revision. Leave `WORLD_SOL_PAYOUTS_ENABLED=0` and `WORLD_LAMPORTS_PER_CREDIT=0`.

Before reopening traffic, confirm `/api/health` reports `production_storage.mode=postgres` and `world_farm.storage=postgres`; inspect `world_state` rows `main`, `world-economy`, `arena-stats`, `treasury-ledger`, and `durable_state`/`durable_state_imports`. Compare the snapshot hashes and domain counts. Test one existing Clerk account, its linked/verified wallet, credits, quests, inventory, and private history. Restart or redeploy once and verify the same values and database row revisions remain. Confirm the operator page works in read-only mode and payout execution still returns disabled.

If validation fails **before traffic resumes**, unset `DATABASE_URL`, restore the original file-backed deployment and its immutable JSON backup, and keep the service in maintenance until the original account counts are confirmed. Once PostgreSQL accepts new writes, do not simply switch back to old JSON: that would discard new player activity. Freeze writes, reconcile the newer PostgreSQL data with the backup, and restore from the appropriate PostgreSQL backup or a reviewed forward migration. Keep source files and import receipts until the production restart check passes.

## Render configuration while payouts remain disabled

| Setting | Status | Value / purpose |
|---|---|---|
| `DATABASE_URL` | Required **after approved cutover** | Secret internal Render PostgreSQL URL; never publish or set before backup/rehearsal. |
| `NODE_ENV`, `DEPLOYMENT_MODE` | Required | `production`, `POSTGRES_DURABLE` after cutover. |
| `MATCHES_DIR` | Required | Absolute writable path, currently `/data/matches`; on first cutover boot it must contain the validated legacy snapshot. Later it is scratch. |
| `PUBLIC_ORIGIN`, `WORLD_PUBLIC_DOMAIN` | Required | `https://lastseat.ing`, `lastseat.ing`. |
| `HOST_SESSION_SECRET` | Required secret | Stable random value of at least 32 characters; changing it invalidates signed account cookies. |
| `CLERK_PUBLISHABLE_KEY` | Required for sign-in/operator | Public `pk_live_...` key. Operator also needs an authenticated Clerk session. |
| `WORLD_PAYOUT_ADMIN_CLERK_IDS` | Required for private operator view | Comma-separated exact Clerk **subject IDs** of approved operators; the server also requires the matching signed account cookie and current bearer token. |
| `WORLD_PAYOUT_EXECUTOR_CLERK_IDS` | Optional, keep unset | Separate Clerk subject allowlist for payout mutations. It defaults to no executors; an executor also needs view access and a matching signed cookie/token. Do not set it while payouts are disabled. |
| `WORLD_TREASURY_ADDRESS`, `SOLANA_NETWORK` | Required for public treasury display | Public treasury address and `mainnet-beta`; no signer credential. |
| `WORLD_SOL_PAYOUTS_ENABLED`, `WORLD_LAMPORTS_PER_CREDIT` | Required safety hold | Keep `0`, `0`. The operator view remains read-only. |
| `WORLD_CREDITS_PER_MINUTE`, `WORLD_MIN_WITHDRAWAL_CREDITS` | Optional product controls | The current Blueprint proposes `1` and `50`. Both keys are absent from the live service's Environment list; review their effects before syncing the Blueprint. |
| `PREDICTIONS_ENABLED`, `ENABLE_PUBLIC_MODEL_INFERENCE` | Optional launch gates | Keep `false` until their respective PRs and policy are reviewed. |
| `CLERK_SECRET_KEY` | Not used by current server | Do not add solely for this cutover. |
| `WORLD_PAYOUT_*` signer, RPC, token, caps and acknowledgement values | Not required while disabled | Required only for a separately approved payout enablement. No production private keys belong in this PR or Render logs. |

A health response alone proves mode selection, not durability. Verify the same real account and treasury values after a process restart and in PostgreSQL directly.

## Integration sequence

This PR is stacked on #115 (`0d96ed7`) because its operator page and auth boundary live there. The safest sequence is #115, this preflight PR, then #127 and #126 after their owners finish. Keep Mainnet payouts disabled throughout. #127 Agent Markets is independent and actively developed; do not overwrite its branch. A read-only `git merge-tree` check against #127's `dbb30a5` found two textual conflict regions in `server.js`: payout versus market imports, and the static-file allowlist (`operator-payouts.html` versus `market-research.html`). Resolve by retaining both sets of imports and both explicit page paths.

#126 is also stacked on #115. A read-only merge-tree check against this PR found conflicts in `server.js` imports/config declarations and `package.json`'s `test:postgres` command. Preserve both the operator preflight and inference gateway, and run **both** PostgreSQL suites with #126's serial test-concurrency setting. Re-run Clerk isolation, payout-disabled, inference accounting, market, and PostgreSQL integration gates on the final combined tree. No merge or deployment is part of this PR.
