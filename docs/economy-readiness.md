# Mainnet economic readiness

This document describes the read-only economic infrastructure added for the
Blockchain House economy desk, Jupiter trade previews, the project revenue
ledger and the independent product flags. It is **not** a deployment guide for
real-money trading or SOL distribution.

Nothing in this change builds, signs, submits or executes a trade, payout or
reward distribution. Every preview is `executable: false`, every reward batch is
`PREVIEW_ONLY` or `CANCELLED`, and the emergency pause overrides every product.

## Independence and defaults

All flags are read once at startup and default to off. `0` disables a product and
`1` enables it; any other value is a configuration error. The emergency pause
wins over every enabled flag.

| Environment variable | Product | Default | Effect when on |
|---|---|---|---|
| `WORLD_JUPITER_SWAP_ENABLED` | Jupiter spot swap | `0` | Allows read-only `/order` quote previews |
| `WORLD_PREDICTION_TRADING_ENABLED` | Jupiter prediction markets | `0` | Allows read-only market previews (beta API) |
| `WORLD_PERPETUAL_TRADING_ENABLED` | Jupiter perpetuals | `0` | No real execution exists. The separate paper ledger is enabled by `MARKET_PERP_PAPER_ENABLED` |
| `WORLD_SOL_REWARDS_ENABLED` | SOL holder rewards | `0` | Dry-run reward batches only |
| `WORLD_INFERENCE_CREDITS_ENABLED` | Hosted inference | `0` | Existing internal-credit inference gateway |
| `WORLD_SOL_PAYOUTS_ENABLED` | SOL payout queue | `0` | Existing payout service |
| `WORLD_ECONOMIC_EMERGENCY_PAUSE` | All products | `0` | Forces every product to `emergency_paused` |

Enabling a preview flag never enables execution. The public snapshot always
reports `real_trading_implemented: false` and
`reward_execution_implemented: false`, and the perpetual product is reported as
`disabled` because no real perp execution exists. A separate paper ledger
(`MARKET_PERP_PAPER_ENABLED`, `GET /api/market-research/perps`) observes Jupiter
Perps reference prices and simulates long/short positions; it sends no orders
and claims no funding rate, open interest or executable quote.

The public summary is `GET /api/economy/public`; the public Blockchain House desk
renders it. Other trading configuration:

| Variable | Default | Validation |
|---|---|---|
| `JUPITER_API_KEY` | none | Optional; sent only as `x-api-key` and never returned |
| `WORLD_JUPITER_MAX_SLIPPAGE_BPS` | `100` | Integer `1..1000` |
| `WORLD_JUPITER_TIMEOUT_MS` | `8000` | Integer `1000..30000` |

## Verified Jupiter boundaries

API facts were checked against <https://developers.jup.ag/docs> on 2026-12-09.

- **Swap API V2** is current: `GET https://api.jup.ag/swap/v2/order`. A quote can
  be requested without a `taker`. Jupiter may return a ready-to-sign
  transaction; this build deliberately discards it and never returns it.
  `POST /swap/v2/execute` exists at Jupiter but is not called here.
- **Prediction API v1** (`https://api.jup.ag/prediction/v1`) is in beta. Prices
  are micro-USD integers; this build forms implied probabilities by dividing by
  one million. Jupiter documents a `$5` minimum for buys and restricts buys from
  the US, South Korea and Australia. No order is built or submitted.
- **Perps API** exposes read-only market and pool observations
  (`https://perps-api.jup.ag/v1/market-stats`, `/pool-info`), which the separate
  paper ledger uses for SOL/BTC/ETH reference prices. Order endpoints, funding
  rates, open interest and executable quotes are not claimed or used.

### Endpoints

| Route | Method | Requirements |
|---|---|---|
| `/api/economy/public` | GET | Read-only treasury, revenue, reward and product status |
| `/api/economy/preview/swap` | POST | `WORLD_JUPITER_SWAP_ENABLED=1`; body `{inputMint,outputMint,amount,slippageBps}` |
| `/api/economy/preview/prediction` | GET | `WORLD_PREDICTION_TRADING_ENABLED=1`; query `market` |

Previews are rate-limited to 30 requests per minute per process and never accept
wallet keys, private keys or seed phrases. Each response carries the provider,
endpoint, slippage, fee breakdown, price impact and explicit non-execution
disclosures.

## Project revenue ledger

`service/revenue-ledger.js` stores append-only revenue and cost events in
Postgres. Revenue is distinct from paper profits, simulated balances, user
deposits, internal credits and trading volume; those are rejected with
`INVALID_REVENUE_SOURCE`. Recognised revenue sources:

- `jupiter_integration_fee`, `hosted_inference`, `agent_subscription`,
  `agent_marketplace`, `other_project_revenue`.

Cost and refund sources:

- `operating_cost`, `network_fee`, `refund`.

`summary()` reports gross revenue, refunds, operating costs, network fees, net
revenue, an optional reserve, distributable revenue and pending on-chain
receipts. Per-source totals separate recognised and pending amounts. The
summary is pure and covered by unit tests.

### Accounting rules

- `reference_id` is unique and idempotent. Concurrent inserts race on the unique
  index and reuse the winner instead of double-counting.
- Amounts are positive safe integers in micro-USD; the unit is stated in every
  summary.
- An event with `on_chain_signature` starts as `pending_verification` and is
  never counted until a read-only RPC check confirms the transaction succeeded
  and credited the treasury by at least `expected_lamports`.
- Under-credited, missing, failed and wrong-account transactions stay
  unrecognised and remain pending.
- Verified events retain the signature, slot, block time, treasury address,
  treasury delta and check time; the API exposes a Solscan transaction link
  only for real signatures.
- Revenue verification uses `WORLD_REVENUE_RPC_URL`, falling back to
  `WORLD_REWARD_SNAPSHOT_RPC_URL`. The URL must be HTTPS with no embedded
  credentials; there is no default RPC.
- A SOL distribution budget still requires a separate operator conversion and
  approval; distributable USD is not automatically spendable SOL.

### Operator routes

These reuse the existing allowlisted payout-operator Clerk check.

| Route | Method | Purpose |
|---|---|---|
| `/api/operator/revenue` | GET | Summary, recent events and the supported source list |
| `/api/operator/revenue` | POST | Record a revenue or cost event |
| `/api/operator/revenue/{id}/verify` | POST | Verify an on-chain receipt against the treasury |

## Blockchain House economy desk

`world/blockchain-house.html` renders `/api/economy/public` through
`web/src/world/economy-desk.ts`. The desk labels every value honestly:

- **live** — configured read-only status such as treasury network or the
  inference gateway being active;
- **recorded** — ledger accounting, not a live chain balance;
- **preview** — dry-run quotes or reward previews;
- **disabled** — execution that is not implemented or is paused.

It shows treasury status, recorded reserves, confirmed payouts, recognised
revenue, distributable revenue, reward-preview counts, inference status and
per-product capabilities. Reward preview counts come from the persisted
`PREVIEW_ONLY` / `CANCELLED` batches. Solscan and treasury links are added only
when a real public address is configured. The desk never connects a wallet,
requests a signature, trades or distributes funds.

### Related pages

- [Economy operator console](operator-economy.md) covers persisted settings,
  inference budgets, reward previews, revenue previews, exclusions, audit and
  emergency controls.
- [Mainnet execution readiness](mainnet-execution-readiness.md) covers the
  verified Jupiter facts, wallet ownership proof, transaction validation,
  signing boundaries, confirmation handling and perps blockers.
- [Forecast commitment signer](forecast-commitment-signer.md) covers the bounded
  dedicated signer, fee budget and public verification policy.
- [Inference credit redemption](inference-credit-redemption.md) explains
  promotional inference credits and why they are never payout-eligible.
- [Reward distribution](reward-distribution.md) covers read-only holder
  snapshots and preview batches.
- [Identity and treasury](identity-and-treasury.md) covers accounts, verified
  wallets and public treasury boundaries.
- [Automatic Solana payouts](automatic-solana-payouts.md) covers the existing
  payout service that a future distribution must reuse after separate approval.

## Tests

```bash
node --test test/economy-readiness.test.js
DATABASE_URL=postgres://... node --test scripts/postgres-revenue-ci.js
```

The PostgreSQL suite covers persistence across restart, idempotent references,
concurrent duplicate protection, successful treasury verification, under-credit
and missing-receipt rejection, failed transactions, and forbidden revenue
sources. The repository `test:postgres` script runs it with the other isolated
Postgres suites.
