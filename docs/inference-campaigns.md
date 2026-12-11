# Developer-sponsored inference campaigns

A campaign sponsors active and successful players with **spend-only promotional
inference credits** for the hosted Inference Desk. It is an experiment in
rewarding verified play, not an investment, token sale, SOL reward or cash
payout.

## What already exists and is reused

| Concern | Existing service |
|---|---|
| Verified active time, daily/weekly objectives, achievements | `service/gameplay-progress.js` |
| Completed World Events results | `service/world-events.js` (`eligibility`) |
| Promotional ledger, global budget, per-account cap, idempotent grants | `service/inference-credit-gateway.js` |
| Persisted campaign settings and operator audit | `service/economy-operator-settings.js` |
| Operator console | `/operator/economy` |
| Public rules | `GET /api/economy/campaign` |
| Campaign planning and bounded grants | `service/inference-campaigns.js` |

The campaign does not keep a second ledger. It reads the season record, computes
an award, and calls `InferenceCreditGateway.grantPromotion` with a deterministic
request id.

## Eligibility

A signed-in `clerk:` account can receive each award once per UTC window:

- **Daily**: at least `daily.min_active_seconds` of server-verified active time
  and `daily.min_objectives` completed daily objectives → `daily.reward_credits`.
- **Weekly**: at least `weekly.min_active_seconds` and
  `weekly.min_objectives` completed weekly objectives → `weekly.reward_credits`.
- **Achievement**: at least `achievement.min_unlocked` unlocked achievements →
  `achievement.reward_credits` once per campaign.
- **World Event**: a completed event result with at least one settled match and
  `event.min_points` points → `event.reward_credits` once per event. Event
  results are read from the World Events service; it never grants credits.

Active seconds require real input, are rate-limited against wall-clock time and
are capped at two hours per day and ten hours per week. A tab left open earns
nothing. Objectives and achievements are server-owned; the browser cannot
submit a reward total.

## Bounds

- `budget_credits` caps the whole campaign. It is computed from existing grants
  whose request id starts with `campaign-<id>-`.
- `per_account_cap_credits` caps each account within the campaign. The gateway's
  own global per-account cap still applies.
- `max_grants_per_run` caps one award batch (at most 25 in automatic mode).
- The global promotional budget and `WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP` are
  enforced by the gateway.
- The per-account campaign cap is consumed cumulatively inside one run: awards
  are evaluated richest-first, so two awards cannot each pass against the same
  starting balance.
- `mode: approval` requires an operator to preview and confirm. `mode: auto`
  runs at most every ten minutes, only while enabled, and is bounded the same way.
- `WORLD_ECONOMIC_EMERGENCY_PAUSE=1` or an operator pause of hosted inference
  blocks campaign grants as well as every other economic product.

## Operator workflow

1. Open `/operator/economy` and find **Developer-sponsored inference campaign**.
2. Set the campaign id, title, dates, budget, per-account cap, window criteria
   and reward amounts, then **SAVE CAMPAIGN**. The seeded beta values are 500
   total credits, 50 per account, 5 daily / 20 weekly / 10 achievement.
3. **PREVIEW CAMPAIGN** shows eligible players, per-award status, remaining
   budget and blockers. No credits are granted.
4. **CONFIRM AND AWARD CAMPAIGN** grants the pending awards. Repeating it is
   idempotent: already-granted awards are reported as duplicates.
5. Watch `/api/operator/economy/inference` for grants and
   `GET /api/economy/campaign` for the public aggregate.

To activate the prepared public beta: keep `mode` on `approval`, tick
**Enable campaign**, save, preview, then award. Switch to `auto` only after the
manual runs look correct.

The operator console also shows the campaign budget, the global promotional
budget and cap, the current UTC day/week windows, each player's verified
activity, objectives, achievements and event points, every award's status
(pending, already awarded, per-account cap) and explicit blockers. Emergency
pauses: untick **Enable campaign**, or use the economic emergency pause; the
campaign refuses to plan or award while paused.

## Public disclosure

`GET /api/economy/campaign` returns the campaign title, dates, mode, criteria,
reward amounts, budget, per-account cap, aggregate granted/remaining credits and
the verification note. It never returns account keys, per-account balances or
conversation content. The Blockchain House economy desk renders the same rules.

## Boundaries

- Promotional credits are non-transferable, spend-only and never
  payout-eligible. They are stored separately from economic credits.
- The campaign never signs, trades, mints, moves SOL or spends treasury funds.
- It does not pay for uninterrupted screen time; it requires verified actions.
