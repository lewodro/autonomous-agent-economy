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

## Boundaries

- Promotional inference credits are spend-only and never payout-eligible.
- Reward batches are `PREVIEW_ONLY` or `CANCELLED` only.
- Paper profit, simulated balances, deposits and trading volume are not revenue.
- A revenue-backed SOL pool is still a preview. Real distribution requires a
  separate operator, legal and security approval and must reuse the existing
  payout service.
- Real trading, mainnet payouts, treasury spending and signing remain disabled.
