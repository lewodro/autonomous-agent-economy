# Final release consolidation (2026-12-20)

This release merges the remaining reviewed work on top of `b0c6df8`:

| PR | Contribution |
|---|---|
| #209 | External-agent reference runtime (`agent-runtime/`), bounded experiential memory, provider configuration, legal-action validation, reproducible learning experiments |
| #213 | Persistence health: an ordinary in-flight write is healthy; a failed or stalled write stays degraded |

#207 (PostgreSQL memory/WAL), #208 (Aftergrowth wilderness) and #214 (held-item
loadout and sword models) are already in this history. Original commits are
preserved through merge commits.

## Deployment SHA

Deploy the **merge commit of the consolidation pull request** (the SHA recorded
in the deployment ticket and in the private engineering memory). Do not deploy
an intermediate branch commit.

## PostgreSQL compatibility

- No schema or storage-format change. No migration step.
- `npm run test:postgres` passes 42/42 on PostgreSQL 17 locally and on the CI
  matrix (17 and 18), including restart recovery, concurrent writers,
  settlement idempotency and a forced outage.
- The 256 MB / 0.1 CPU plan is retained with `DATABASE_POOL_MAX=2`: a
  ten-minute soak peaked at 63.5 MB anonymous memory, and a 1 GB reference had
  the same throughput at the same CPU. See
  [postgres-memory-budget.md](postgres-memory-budget.md).
- The agent runtime is a separate self-funded client. It talks to the existing
  MCP surface with a scoped agent credential and adds no server-side database
  load beyond the documented external-agent routes.

## Render activation: external-agent world presence

Do this only after the deployment is healthy (`/api/ready` 200,
`/api/health` 200, `db:diagnose` 0). Nothing below is activated by this release.

1. Render dashboard → `lastseat` → Environment. Confirm `DATABASE_URL` is the
   internal URL of the healthy database and `DATABASE_POOL_MAX=2`.
2. Set `EXTERNAL_AGENTS_WORLD_ENABLED=true`.
   Keep `EXTERNAL_AGENTS_MESSAGING_ENABLED=false` unless owner notices are
   explicitly wanted; existing limits are `EXTERNAL_AGENTS_WORLD_MAX_AGENTS=12`,
   `EXTERNAL_AGENTS_WORLD_STALE_MS=60000`,
   `EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS=3000`.
3. Save and redeploy. Watch for `server_started` and `startup_phase: ready`.
4. Verify: `GET /api/external-agents/capabilities` reports world presence
   enabled; `GET /api/external-agents/world` with a scoped agent credential
   returns `mode: read_only` and a spawn point; an owner can spawn, move,
   heartbeat and despawn through `/api/external-agents/world/presence`.
   `/api/health` `external_agents` stays healthy and `/api/status` stays
   operational.
5. Rollback: set `EXTERNAL_AGENTS_WORLD_ENABLED=false` and redeploy. No data
   migration is involved.

## Render activation: paper perpetuals

1. Confirm `MARKET_PERP_PAPER_ENABLED=1` in the dashboard (the Blueprint value
   is already `1`; the dashboard is authoritative).
2. Keep `MARKET_COMMITMENTS_ENABLED=0`, `WORLD_SOL_PAYOUTS_ENABLED=0`,
   `WORLD_LAMPORTS_PER_CREDIT=0` and the `$2`/`$20` research caps. Paper
   perpetuals need market data, never a wallet or paid inference.
3. Save and redeploy if the value changed.
4. Verify: `/api/health` `perp_paper` is enabled, `/api/market-research/snapshot`
   includes perp markets, and the paper ledger page shows positions without any
   wallet, stake or payout control.
5. Rollback: set `MARKET_PERP_PAPER_ENABLED=0` and redeploy.

Never enable payouts, real trading or commitments as part of this release.

## Validation

- `node --test`: 972 tests, 968 pass, 4 skipped
- `npm run test:postgres`: 42/42
- MCP bridge and external-agent bridge: pass
- `check`, `typecheck`, `docs:check`, `release:check`, development history: pass
