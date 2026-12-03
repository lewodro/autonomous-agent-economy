# PR #112 economy audit

This document is a review aid only. It records the **exact** economy changes in this PR so they can be checked before merge. No further economy changes are included, and nothing here promises a USD conversion.

## Scope

Only three knobs changed: crop sale prices, idle credit generation, and the minimum withdrawal threshold. Seed costs, growth durations, XP rewards, ledger structure, donation/payout ledger semantics, lamports-per-credit and the payout-enabled flag were **not** changed.

| Setting | Before (`origin/main` at branch point, `e60184d`) | After (this PR) | Where |
| --- | --- | --- | --- |
| Wheat sale price | 4 credits | **1 credit** | `CROPS.wheat.sell` in `service/world-farm.js` |
| Carrot sale price | 10 credits | **3 credits** | `CROPS.carrot.sell` |
| Pumpkin sale price | 18 credits | **6 credits** | `CROPS.pumpkin.sell` |
| Wheat seed cost | 0 | 0 (unchanged) | `CROPS.wheat.seedCost` |
| Carrot seed cost | 2 | 2 (unchanged) | `CROPS.carrot.seedCost` |
| Pumpkin seed cost | 4 | 4 (unchanged) | `CROPS.pumpkin.seedCost` |
| Growth times | 3 / 6 / 9 minutes | unchanged | `growMs` |
| Passive credits | 1 credit/min | **0 credits/min** | `creditsPerMinute` default in `WorldFarm`, `WORLD_CREDITS_PER_MINUTE` in `server.js` and `.env.example` |
| Minimum withdrawal | 50 credits | **40 credits** | `minWithdrawalCredits` default, `WORLD_MIN_WITHDRAWAL_CREDITS`, client fallback in `web/src/world/app.ts` |
| Lamports per credit | 0 | unchanged | `WORLD_LAMPORTS_PER_CREDIT` |
| Real payouts | disabled by default | unchanged | `WORLD_SOL_PAYOUTS_ENABLED` |

## Exact effects

- **Crop sales:** selling one wheat, carrot or pumpkin now credits 1, 3 or 6 internal credits instead of 4, 10 or 18. A batch of three wheat pays 3 credits instead of 12. Net profit after seed cost is +1 carrot and +2 pumpkin per crop, down from +8 and +14.
- **Idle play:** the server no longer grants credits for `heartbeat` play time at the default rate. Ten minutes of idle play previously added 10 credits; it now adds 0. `WORLD_CREDITS_PER_MINUTE` can still be set explicitly (integer `0..60`) if a deployment wants to restore a rate.
- **Withdrawal floor:** a queued payout requires at least 40 internal credits instead of 50. This only gates requests that reach a separately enabled payout path with a verified wallet; it does not create a payable balance or convert credits.
- **Quest rewards:** the new outer-loop camp quest pays 3 internal credits once per account through the farm ledger (`quest_completed` event). This is a new reward source, not a change to the three knobs above.
- **Existing accounts:** balances, crops, ledger history and payout records are preserved. The new defaults apply to new sessions and to the class-level config; an explicit env override still wins.

## Configuration

```bash
# server.js reads these at startup; .env.example documents the two that changed.
WORLD_CREDITS_PER_MINUTE=0       # integer 0..60; default 0 in this PR
WORLD_MIN_WITHDRAWAL_CREDITS=40  # integer, clamped 1..1_000_000; default 40
WORLD_LAMPORTS_PER_CREDIT=0      # unchanged
WORLD_SOL_PAYOUTS_ENABLED=0      # unchanged; payouts remain opt-in
```

The farm snapshot exposes the active values at `rates.credits_per_minute`, `rates.lamports_per_credit` and `rates.min_withdrawal_credits`. The client uses the snapshot value and only falls back to 40 if the snapshot has not loaded.

## Money-language boundary

Internal credits are **not** SOL, wallet funds or a claim on project funds. The earlier “~$5” note was a rough planning hint, not a conversion rate or guarantee. No USD conversion is configured or implied by this PR; any payout behaviour depends on separate wallet verification and payout infrastructure that remain outside this change.

## Verification

- `test/world-farm.test.js` asserts sale prices 1/3/6, seed costs 0/2/4, zero default idle credits and a 40-credit floor.
- `test/world-farm-http.test.js` asserts the live snapshot prices and rates.
- `test/world-quests.test.js` asserts a single 3-credit quest grant with replay safety.
- Full suite and browser smoke were run against latest `origin/main`.
