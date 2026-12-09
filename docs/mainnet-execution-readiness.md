# Mainnet execution readiness

This document records what a genuine non-custodial Jupiter integration still
requires. **No execution is enabled in this build.** There is no route, button or
service method that signs, submits or lands a trade, and
`assertExecutionAllowed()` always throws `EXECUTION_DISABLED`.

Verified against <https://developers.jup.ag/docs> on 2026-12-09.

## Verified API facts

### Swap API V2

- Base URL: `https://api.jup.ag/swap/v2`.
- `GET /order` without `taker` returns a quote with `transaction: null`.
- With `taker`, `/order` returns a base64 unsigned transaction and a
  `requestId`. The wallet signs; `POST /execute` lands the signed transaction.
- Jupiter never needs the user private key. JupiterZ routes may require an
  additional market-maker signature, so clients should partially sign and let
  `/execute` complete the transaction.
- `transaction: ""` contains pricing but cannot be signed; `errorCode` explains
  why.
- Quotes expire. Aggregator routes use `lastValidBlockHeight`; JupiterZ uses
  `expireAt`. Re-quote immediately before signing.
- `/execute` returns `status`, `signature`, `code`, and input/output totals. Fee
  amounts can be derived from the difference between `totalInputAmount` and
  `inputAmountResult`, or `outputAmountResult` and `totalOutputAmount`.

### Fees and integrator revenue

Swap `/order` platform fees depend on the pair:

| Pair | Fee |
|---|---|
| Jupiter tokens / pegged assets | 0 bps |
| SOL to stable | 2 bps |
| LST to stable | 5 bps |
| Most pairs | 10 bps |
| Tokens younger than 24 hours | 50 bps |

The `/order` response exposes top-level `feeBps`, `platformFee.feeBps`,
`platformFee.amount` and `feeMint`. Gasless support cost recoup can make the
top-level fee larger than the Jupiter platform fee.

Integrator fees on `/order` use the Referral Program: `referralAccount` plus
`referralFee` (50-255 bps). Jupiter keeps 20% of the integrator fee and charges
no separate platform fee when a referral is active. Referral accounts and
referral token accounts must exist before use. On `/build`, the Router path
takes `platformFeeBps` and a `feeAccount` and has no Jupiter swap fee.

### Prediction API v1 (beta)

- Base URL: `https://api.jup.ag/prediction/v1`.
- `POST /orders` returns an unsigned transaction. The API explicitly never holds
  keys; the application or wallet signs and submits via `/execute` or its own
  RPC.
- Minimum buy order is `$5`; orders are funded in JupUSD or USDC.
- Prices are micro-USD integers. Contract quantities have `*Micro` string forms
  that can exceed JavaScript safe integers and must be parsed with `BigInt`.
- Buy orders from the United States, South Korea and Australia are rejected
  with `unsupported_region`.
- Fees apply only to executed buys/sells, are charged in the deposit mint,
  rounded up to the cent, and there is no claim fee.
- Payout claims pay `$1` per winning contract and are separate signed
  transactions.

### Perpetuals

Jupiter documents the Perps API as **work in progress**. No official REST
endpoint is claimed. The documented route is to parse the on-chain Perps program
with an Anchor IDL. Any future perps integration therefore needs:

- on-chain account/IDL parsing and program verification;
- custody, pool and position-account validation;
- oracle, liquidation, funding and slippage risk review;
- a separate legal and security approval.

Perps remain reported as `disabled` / `not_available`.

## Prepared boundaries

`service/non-custodial-execution.js` contains the reusable safety pieces:

### Wallet ownership proof

A wallet signs a canonical message bound to:

- domain,
- account key,
- wallet address,
- purpose,
- nonce,
- issued/expiry timestamps.

The server verifies the Ed25519 signature with the wallet public key. The proof
expires and cannot be replayed across another account, domain or purpose. It
proves control of the wallet only; it never authorizes a trade by itself.

### Transaction validation

Structural order validation checks:

- the transaction exists, is base64 and fits a bounded size;
- the `requestId` is present;
- input mint, output mint and amount match the reviewed order;
- the taker is the connected wallet.

This is deliberately not instruction-level validation. Before any signing, an
audited Solana SDK must decode the transaction and verify programs, instructions,
token deltas, signer keys and fee payer. The validator returns that warning in
every response.

### Signing boundary

- Only the user wallet signs.
- The server never receives a private key, seed phrase or server-side user
  signer.
- A gasless sponsor may pay fees, but the user must still sign.
- The transaction response is bounded and re-quoted immediately before signing.

### Confirmation handling

`getSignatureStatuses` is read-only. A transaction is classified as `processed`,
`confirmed`, `failed` or `pending`. A confirmed trade is not revenue: project
revenue only becomes recognised after the existing revenue ledger verifies a
treasury receipt.

## Remaining blockers

1. Real execution routes and UI are intentionally absent.
2. An audited transaction decoder/simulator must validate instructions and token
   deltas before signing.
3. Wallet Standard `signMessage`/`signTransaction` support must be tested across
   supported wallets.
4. Prediction jurisdiction policy is required because buys are restricted in the
   US, South Korea and Australia.
5. Perps need on-chain IDL parsing and a separate risk review.
6. Fee, custody, sanctions, tax and consumer-protection review must complete.
7. Mainnet activation needs a separate operator decision and security review;
   this build cannot turn it on.

## Verification

```bash
node --test test/non-custodial-execution.test.js
node --test test/economy-operator-settings.test.js
```
