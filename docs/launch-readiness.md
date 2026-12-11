# Public beta launch readiness

Prepared 2026-12-11 against `main` `4fbbbe0`. The live origin is
`https://lastseat.ing`.

## What is verified

| Area | Evidence | Status |
|---|---|---|
| Origin reachable | `/`, `/world`, `/api/health` returned 200, but intermittent 502 bursts were observed: two 502s then 200 within 30 seconds | Flapping |
| Storage | `/api/health`: `production_storage.mode=postgres`, world farm and treasury `postgres` | OK |
| Agent Markets data | 4 live Jupiter markets, fresh quotes, orderbook depth | OK |
| Autonomous research | latest saved round: 4 markets, 12 model decisions, 7 paper fills, 0 errors | OK |
| Research spend | `$0.755866` total, `$0.018414` today, limits `$2/day` and `$20` total | OK |
| Perp reference prices | SOL/BTC/ETH live from Jupiter Perps | OK |
| Paper perp ledger | `MARKET_PERP_PAPER_ENABLED` not enabled on the deployed build | Operator action |
| Hosted inference | disabled by deployment configuration | Gated |
| Payouts and real trading | `real_trading_implemented=false`, `reward_execution_implemented=false`, payouts disabled | Gated |
| Deployed build | The origin lacks the grind, campaign and gameplay-progress fields that are on `main`, so it runs an older build | **Deploy required** |

The 502 is intermittent, not permanent: on 2026-12-11 the origin alternated
between 502 and 200 within the same minute, with fast 0.16 s 502 responses. The
market snapshot's `scheduler.startedAt` changed between checks (07:17, 08:39),
which means the process restarted. That is consistent with Render free-plan
sleep/wake or an instance restart. Render logs and events are required to
confirm which; see [production recovery](operations/production-recovery.md).
For a public launch, a paid always-on instance or an external uptime check is
recommended.

## Launch checklist

### 1. Deploy the merged commit (operator, Render access)
- [ ] Confirm the `lastseat` service is at one instance and the deploy is the merged `main` commit.
- [ ] Redeploy/restart and wait for the health check.
- [ ] `GET /api/health` → `ok:true`, `production_storage.mode=postgres`.
- [ ] `GET /api/status` → `operational` (or an explained `degraded`).
- [ ] `GET /api/market-research/snapshot` → expected scheduler, limits and spend.
- [ ] `GET /api/market-research/perps` → live venue prices.
- [ ] `GET /api/economy/public` and `GET /api/economy/campaign` → 200.
- [ ] Sign in with a test Clerk account; read balance, progress, rewards and inference desk; confirm no trade or payout is possible.

### 2. Agent Markets (operator)
- [ ] Secrets present: `DEEPSEEK_API_KEY`, `JUPITER_PREDICTION_API_KEY`, `MARKET_MODEL_BASE_URL`, `MARKET_MODEL_NAME`, `MARKET_MODEL_API_KEY_ENV`, `MARKET_RESEARCH_OPERATOR_TOKEN`.
- [ ] Limits: `$2/day`, `$20` total, 4 researched markets, request/token guards.
- [ ] Run `node scripts/market-supervised-round.js https://lastseat.ing`.
- [ ] Watch one 30-minute scheduled round and confirm the quote monitor keeps markets fresh while it runs.

### 3. Developer-sponsored inference campaign (operator)
- [ ] Fund the global promo budget and per-account cap in `/operator/economy` (at least the campaign budget and cap).
- [ ] Review the campaign settings: 500 total, 50 per account, 5 daily / 20 weekly / 10 achievement.
- [ ] Keep `mode = approval`, tick **Enable campaign**, save and **Preview**.
- [ ] Confirm every listed player meets the criteria from the season record.
- [ ] **Confirm and award**, then inspect `/api/operator/economy/inference` grants and the public `/api/economy/campaign`.
- [ ] Only switch to `auto` after repeated manual runs look correct.
- [ ] Emergency stop: untick **Enable campaign**, or set `WORLD_ECONOMIC_EMERGENCY_PAUSE=1`.

### 4. Inference desk (operator)
- [ ] Hosted inference stays disabled until a provider key is set and a bounded beta budget is approved.
- [ ] Recommended starting bounds: 5,000 promo credits total, 250 per account, 20 requests per account per day.
- [ ] Verify one signed-in conversation and its usage history before announcing availability.

### 5. Final public checks
- [ ] Mobile and desktop world, Arena, Compound and Blockchain House load.
- [ ] Every Blockchain House station shows live data, recorded evidence, simulation or a disabled label.
- [ ] Market terminal labels stale data honestly.
- [ ] Payout, trading and distribution routes still return disabled.
- [ ] No private key, seed phrase or API key appears in logs or pages.

## Remaining operator requirements

- Render dashboard access to deploy, read logs and confirm environment values.
- Provider-side Jupiter and DeepSeek keys (server-side only).
- Clerk publishable key and operator allowlist.
- Legal review of prediction-market content, leaderboards and promotional credits before public promotion.
- A decision on Render plan capacity if the free plan's sleep cycle is not acceptable for 30-minute research.

## Known non-blocking issues

- The headless-Chrome progression journey is occasionally flaky; a rerun passed.
- Production currently polls 4 markets every 20 s instead of the blueprint's 6 markets every 12 s, and the paper perp ledger is not enabled there. Both are environment values to reconcile at deploy time.
- Old PRs #126 and #128 are superseded by code already on `main`; they should be closed rather than merged.
