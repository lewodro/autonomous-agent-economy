# Public beta launch readiness

Updated 2026-12-11 for the consolidated public beta release (PR #164). The live
origin is `https://lastseat.ing`.

## Release state

- Social World (#163) is merged on `main` (`a3b0d6b`).
- World Events (#165) is integrated into this release.
- This release adds runtime stability fixes, richer diagnostics and the
  signed-in beta journey: market, Compound and Survival background work can no
  longer crash the process through an unhandled rejection, a competing
  PostgreSQL writer stops the affected loop instead of corrupting state, and
  `/api/status` now reports the deployed commit, startup phase, uptime,
  database revision and last writer conflict, market scheduler and quote
  freshness, research spend and campaign progress.
- `npm run smoke:production-equivalent` boots the real server in production
  mode against PostgreSQL with paper markets, paper perpetuals, the research
  scheduler, hosted inference and an enabled campaign, then verifies the public
  endpoints and a clean shutdown.
- The deployed origin is **behind this release**. It lacks `/api/status`,
  `/api/economy/campaign` and the grind/gameplay-progress fields. A deploy is
  required.

## Origin availability

The origin was **intermittent and then down for roughly nine hours** on
2026-12-11. It returned 200 again at 18:47 UTC with a process started at 18:45,
still running the old build - a platform/instance recovery, not a code deploy.

| Time (UTC, 2026-12-11) | Observation |
|---|---|
| 07:20 | 200; process started 07:17 |
| 08:30 | Two 502s, then 200 within 30 s |
| 08:39-08:44 | 200; process started 08:39 |
| 09:01 | Process started again |
| 09:15 | 200 |
| ~10:52-18:47 | Sustained 502 on `/`, `/world`, `/api/health`, `/api/economy/public`, `/api/market-research/*`, `/blockchain-house/*` |
| 18:47 | 200; process started 18:45; still the old build (no `/api/status`) |

Fast ~0.16 s 502 responses come from Render's edge, not the application. The
process start time changing repeatedly proves restarts. Without Render logs we
cannot distinguish free-plan sleep/wake, a crash loop, resource exhaustion or a
deploy in progress. The deployed build still contains crash paths fixed by this
release (Compound save errors, market monitor rejections), so a crash loop is
plausible. See [production recovery](operations/production-recovery.md).

## What was verified while the origin was up

| Area | Evidence | Status |
|---|---|---|
| Storage | `/api/health`: `production_storage.mode=postgres`; world farm and treasury `postgres` | OK |
| Agent Markets data | 4 live Jupiter markets, fresh quotes, orderbook depth | OK |
| Autonomous research | latest saved round: 4 markets, 12 model decisions, 7 paper fills, 0 errors | OK |
| Research spend | `$0.774876` total, `$0.037424` today, limits `$2/day` and `$20` total | OK |
| Perp reference prices | SOL/BTC/ETH live from Jupiter Perps | OK |
| Paper perp ledger | not enabled on the deployed build | Operator action |
| Hosted inference | disabled by deployment configuration | Gated |
| Payouts and real trading | `real_trading_implemented=false`, `reward_execution_implemented=false`, payouts disabled | Gated |
| Secrets | no tracked `.env`, keypair, PEM or provider key; `.env.example` only | OK |

## The authenticated beta journey

The full chain is covered by `scripts/beta-journey-ci.js` against real
PostgreSQL (part of `npm run test:postgres`): two signed-in accounts chat, become
friends, complete verified harvest/sale objectives, earn bounded active seconds,
finish a shared table match, unlock achievements, pass the campaign criteria,
receive an operator-approved promotional grant, repeat the approval without
double-payment, and spend the grant on a hosted model request. Promotional
credits never become payout-eligible.

What still requires a real browser and Clerk session (operator):

1. Create an account at the live site.
2. Enter the world.
3. Chat with another signed-in player.
4. Add a friend.
5. Play games and complete objectives.
6. See campaign eligibility in the rewards panel.
7. Receive an approved allocation from `/operator/economy`.
8. Spend it in the Inference Desk on hosted DeepSeek.

## Launch gates

| Gate | Status |
|---|---|
| Healthy production deployment | **Not met** - origin returning 502 |
| Working social features | Code integrated and CI-tested; not verified in production |
| Verified account persistence | Postgres-backed production accounts and a Postgres journey test; recheck after deploy |
| Functional sponsored inference | Campaign and gateway verified in tests; hosted inference disabled in production |
| Clear public campaign rules | `/api/economy/campaign` implemented; not deployed |
| Working mobile experience | Browser CI covers mobile emulation; production unavailable |
| Moderation controls | Reports, blocks, mutes, timeouts, message deletion, operator gated |
| No exposed secrets | Repository scan clean |
| Confirmed spending limits | `$2/day`, `$20` total, visible on the origin when up |
| Real-money trading, mainnet payouts, holder distributions | Disabled |

## Operator checklist

### 1. Recover and deploy (Render access)
- [ ] Open Render → `lastseat` → Logs/Events and record the restart reason.
- [ ] If it is a crash loop, deploy the latest release (it contains the crash
      fixes) or roll back to the previous healthy deploy.
- [ ] Keep one instance; do not scale horizontally.
- [ ] Confirm the deploy is the merged release commit.
- [ ] `GET /api/health` → `ok:true`, `production_storage.mode=postgres`.
- [ ] `GET /api/status` → `operational`, and note `started_at`.
- [ ] Recheck `started_at` after 30 minutes; it must not change without a deploy.
- [ ] Decide on a paid always-on instance (or external uptime monitor) if
      free-plan sleep is the cause. The free plan cannot guarantee continuous
      autonomous agents.

### 2. Reconcile environment values
- [ ] `MARKET_MONITOR_LIMIT=6`, `MARKET_QUOTE_REFRESH_MS=12000` if the Jupiter keyed
      tier supports it; the origin currently shows 4 markets / 20 s.
- [ ] `MARKET_PERP_PAPER_ENABLED=1` for the separate paper perpetual ledger.
- [ ] `MARKET_INFERENCE_MAX_REQUESTS` / `MARKET_INFERENCE_MAX_TOKENS` match the
      blueprint (1,000 / 4,000,000) or an intentional choice.
- [ ] Confirm `$2/day`, `$20` total, `deepseek-flash`, 4 researched markets.

### 3. Agent Markets
- [ ] Run `node scripts/market-supervised-round.js https://lastseat.ing`.
- [ ] Watch one 30-minute round; confirm quote freshness during research.
- [ ] Check `/market-research` and `/blockchain-house/research` against real
      responses.

### 4. Sponsored inference
- [ ] Set the provider key and enable hosted inference.
- [ ] Fund the global promo budget and per-account cap.
- [ ] `/operator/economy` → campaign: verify 500 total, 50 per account,
      5 daily / 20 weekly / 10 achievement, `mode = approval`.
- [ ] Tick **Enable campaign**, save, **Preview**, then **Confirm and award**.
- [ ] Spend one granted credit in the Inference Desk against DeepSeek.
- [ ] Emergency stop: untick the campaign or set
      `WORLD_ECONOMIC_EMERGENCY_PAUSE=1`.

### 5. Public checks
- [ ] Mobile and desktop world, Arena, Compound, Blockchain House.
- [ ] Moderation page reachable by an allowlisted operator.
- [ ] Payout, trading and distribution routes still disabled.
- [ ] No secret in logs or pages.

## Remaining operator requirements

- Render dashboard access (deploy, logs, events, metrics).
- Server-side DeepSeek and Jupiter keys.
- Clerk publishable key and operator allowlist.
- Legal review of prediction-market content, leaderboards, chat and
  promotional credits.
- A hosting decision for continuous operation.
- Closing superseded PRs #126 and #128.
