# Economy operator console

The consolidated operator view is `/operator/economy`. It requires an
authenticated Clerk session whose account is allowlisted in
`WORLD_PAYOUT_ADMIN_CLERK_IDS`, using the same check as the existing reward and
payout operator pages.

The page is a control surface, not a second accounting system. It writes
validated settings and calls the existing services:

| Area | Existing service reused |
|---|---|
| Promotional inference grants, review refunds and charge-max | `service/inference-credit-gateway.js` |
| Per-account and global promotional budgets, daily request limit, conversion rates | `InferenceCreditGateway` configuration |
| Holder snapshots | `service/reward-snapshot.js` |
| Custom SOL amounts, formulas, exclusions and weights | `service/reward-distribution.js` |
| Persistent preview batches and audit history | `service/reward-distribution-batches.js` |
| Revenue summary, recording and on-chain verification | `service/revenue-ledger.js` |
| Treasury status | `service/treasury.js` |
| Feature flags and emergency pause | `service/economy-flags.js` plus runtime overrides |
| Persisted operator settings and audit | `service/economy-operator-settings.js` |
| Developer-funded inference grind league | `service/inference-grind-experiment.js`, backed by the existing promotional gateway |

## Persisted settings

Settings are stored in Postgres in `world_economy_operator_settings` and every
mutation is appended to `world_economy_operator_audit`. Without Postgres the
page still works for inspection and preview calculations but settings are
in-memory only and the UI reports `persistent: false`.

Editable groups:

- `inference`: global promotional budget, per-account promotional cap, daily
  request limit, credits per 1K tokens, input/output provider cost per 1K tokens,
  maximum input/output tokens.
- `token`: future token mint, SPL token program and maximum snapshot accounts.
- `revenue`: reserve in micro-USD. The reserve is subtracted from recognised
  revenue before the public distributable figure and revenue-backed previews.
- `exclusions`: owner wallets, token accounts, treasury address and liquidity
  pool owners. These are merged with deployment-configured exclusions.
- `controls`: emergency pause and independent per-product pauses.
- `experiment`: developer-funded inference grind league. Enables awards, sets
  the winner count, minimum play time, recency window, minimum harvest/sale
  actions, top prize, rank decay and score weights.

Validation rejects non-integer budgets, a per-account cap larger than the
global budget, invalid Solana addresses, unsafe token counts and unknown
settings groups. No private key, seed phrase or treasury credential is accepted.

## Independent controls

Runtime controls can only pause. The deployment environment still decides which
products exist. A product must be enabled by its environment flag before the
operator page can show it as available, and the runtime layer cannot turn on
real execution.

`WORLD_ECONOMIC_EMERGENCY_PAUSE=1` can never be cleared from the UI. The
effective emergency state is the OR of the deployment flag and the persisted
operator pause. A per-product pause reports `operator_paused`; the emergency
pause reports `emergency_paused`. Both force `preview_enabled` and
`execution_enabled` to false.

## Routes

| Route | Method | Purpose |
|---|---|---|
| `/operator/economy` | GET | Authenticated operator page |
| `/api/operator/economy` | GET | Consolidated settings, revenue, reward, inference and readiness snapshot |
| `/api/operator/economy/settings` | GET/POST | Read or update persisted settings |
| `/api/operator/economy/rewards/snapshot` | GET | Read-only holder snapshot |
| `/api/operator/economy/rewards/batches` | GET/POST | List or create preview batches |
| `/api/operator/economy/rewards/batches/{id}` | GET | Batch detail plus its audit trail |
| `/api/operator/economy/rewards/batches/{id}/cancel` | POST | Cancel a preview batch |
| `/api/operator/economy/rewards/audit` | GET | Reward audit history |
| `/api/operator/economy/rewards/revenue-preview` | POST | Convert distributable revenue into a dry-run SOL pool; optionally create a preview batch |
| `/api/operator/economy/inference` | GET | Inference budgets, grants and review queue |
| `/api/operator/economy/inference/promotions` | GET/POST | List or grant promotional credits |
| `/api/operator/economy/inference/review/{id}/(refund\|charge-max)` | POST | Resolve an ambiguous request through the existing gateway |
| `/api/operator/economy/grind` | GET | Grind leaderboard plus a dry-run award plan with blockers |
| `/api/operator/economy/grind/award` | POST | Confirm a deterministic, idempotent award run through the promotional gateway |
| `/api/operator/economy/revenue` | GET/POST | Revenue summary/events or record an event |
| `/api/operator/economy/revenue/{id}/verify` | POST | Read-only on-chain receipt verification |
| `/api/operator/economy/audit` | GET | Settings and reward audit history |
| `/api/operator/economy/readiness` | GET | Mainnet execution and forecast-signer boundaries |

## Revenue-backed reward preview

`service/revenue-distribution-preview.js` is pure arithmetic:

1. Start from recognised `distributable_micro_usd`.
2. Subtract the operator reserve and apply the requested share in basis points.
3. Convert micro-USD to lamports using an operator-supplied
   `micro_usd_per_sol` rate.
4. Return a dry-run SOL pool for the existing reward planner.

There is no price oracle in this build. Rounding is down to whole lamports. The
preview never creates a payout, signs, sends or spends treasury funds.

## Developer-funded inference grind league

This is an experiment, not a payout product. `service/inference-grind-experiment.js`
ranks signed-in (`clerk:`) accounts from persisted world-farm data:

- `seconds_played`, `xp`, `stats.harvested`, `stats.sold` and
  `stats.credits_from_sales` are combined with operator-editable integer weights.
- Eligibility also requires `last_seen` inside the active window, minimum
  account age (`created_at`), minimum play time, a minimum number of harvest
  plus sale actions and a minimum action density (harvests + sales per hour of
  play). A tab left open accumulates play time but no actions, so it fails the
  AFK floor instead of earning credits.
- Only `max_counted_seconds` of play time per entry is scored, so a single
  very old account cannot dominate forever.
- The top N receive a descending prize ladder of promotional inference credits.
  The top prize is `reward_credits`; each next rank decays by `rank_decay_bps`.

Preview shows the budget, per-account cap, pending credits and explicit blockers
(`EXPERIMENT_DISABLED`, `INFERENCE_DISABLED`, `PROMOTION_NOT_FUNDED`,
`DAILY_LIMIT_CHECK_FAILED`, `DAILY_RUN_LIMIT`, `NO_ELIGIBLE_PLAYERS`,
`INSUFFICIENT_PROMO_BUDGET`, `PER_ACCOUNT_CAP`). Awards require `confirm: true`.
The run id is deterministic and each grant uses `grind-{run_id}-{rank}` as its
gateway request id, so retries reuse the existing grant instead of double-paying.
At most `max_awards_per_utc_day` award runs (default 1) can grant credits per UTC
day, counted from the promo ledger itself; repeating the same run id is a retry,
not a new run.

Rewards are spend-only promotional inference credits. They are stored separately
from economic credits and can never become payout-eligible. The experiment reads
lifetime counters plus a recency gate; the world does not persist a per-day
play-time ledger. Operators should treat the league as a bounded promotion and
pause it if activity looks scripted.

## Developer-sponsored inference campaign

`service/inference-campaigns.js` is the end-to-end sponsorship workflow. It
reuses the season record (`GameplayProgress`: verified active seconds, daily and
weekly objectives, achievements) and the promotional ledger
(`InferenceCreditGateway`). It keeps no second ledger.

- Daily, weekly and achievement awards are deterministic per campaign, UTC
  window and account, so retries and automatic runs cannot double-pay.
- `budget_credits` caps the campaign (summed from `campaign-<id>-` grants),
  `per_account_cap_credits` caps each account, and the gateway's global budget
  and per-account cap still apply.
- `mode: approval` requires preview plus confirmation; `mode: auto` runs at most
  every ten minutes while enabled, bounded by `max_grants_per_run`.
- Enable it in the campaign section of `/operator/economy`. The seeded public
  beta is 500 credits total, 50 per account, 5 daily / 20 weekly / 10
  achievement, and it stays off until the operator ticks **Enable campaign**.
- Public rules and aggregate progress are at `GET /api/economy/campaign`.
  Account keys and per-account balances are not returned.

See [inference campaigns](inference-campaigns.md) for the full rules and
activation steps.

## Boundaries

- Promotional inference credits are spend-only and never payout-eligible.
- Reward batches are `PREVIEW_ONLY` or `CANCELLED` only.
- Paper profit, simulated balances, deposits and trading volume are not revenue.
- A revenue-backed SOL pool is still a preview. Real distribution requires a
  separate operator, legal and security approval and must reuse the existing
  payout service.
- Real trading, mainnet payouts, treasury spending and signing remain disabled.
