# SOL withdrawals

`WORLD_SOL_PAYOUTS_ENABLED` defaults to `0`. This PR does not change the live Render service or enable Mainnet. Keep the public treasury address `EtKdm2EMAkMDr1srNUHwxBciwE12rE8EcwSDjGaZshCn` visible in Treasury. It is the launch source for manual mode; automatic mode must use a different, limited-balance operational wallet.

## Who can withdraw

Only authenticated Clerk accounts with a cryptographically verified wallet can request payouts. Only new farming sale proceeds from crops harvested while signed in and wallet-verified are redeemable. Guest adoption, historical balances, play-time credits, cave rewards, Arena results, WorldEconomy receipts, and experimental balances do not become redeemable. A wallet address change invalidates verification; pending requests retain a destination snapshot and are held for review if that wallet is no longer the account's verified primary wallet. Each farming sale keeps its source in the durable farm ledger. Marketplace pricing and any task-reward program are separate economy work.

The current implementation uses an explicit fixed `WORLD_LAMPORTS_PER_CREDIT` snapshot. It has no USD price feed or fiat peg. The intended 40-credit / $10 quote is therefore **not implemented**; do not advertise it or activate Mainnet until the economy/price-quote work selects and validates a quote source, rounding rules, freshness window, and eligible earning policy.

## Payout modes

### Manual treasury signing (Mainnet default)

Set `WORLD_PAYOUT_MODE=manual`. Requests reserve eligible credits and enter `REQUIRES_REVIEW`. The worker does not sign or broadcast unsigned requests. An operator uses the local CLI to review, approve, prepare a single-transfer transaction, and sign locally. The CLI requires a 0600 keypair file on the operator's machine and prompts for a confirmation string containing the withdrawal ID suffix. The service verifies signer, destination, amount, network, and blockhash; it persists the signed bytes and signature before the CLI allows broadcast/reconciliation. No seed phrase or private key is sent to Render, the web application, or this repository. The configured signer address must be the official treasury wallet.

The local keyfile CLI is a software-key fallback, not a hardware-wallet integration. If the treasury wallet is only available through a hardware wallet or browser extension, do not export its seed/key to use this CLI; use a separate reviewed wallet-signing adapter before Mainnet.

### Automatic operational wallet

Set `WORLD_PAYOUT_MODE=automatic`. The server signs only through the configured remote HSM/KMS adapter. Set `WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS` to its public key, separate from the public treasury reserve. Devnet's `devnet-file` signer is restricted to non-production Devnet. Automatic Mainnet processing remains disabled unless the feature flag is deliberately changed.

The signer adapter accepts only `POST /v1/sign-message` with `withdrawal_id`, `cluster`, `blockhash`, `fee_payer`, and `message_base64`; it signs the exact message and returns `withdrawal_id`, `public_key`, and `signature_base64`. It never broadcasts or logs credentials. Use an HSM policy limited to the operational wallet and transfer operation.

## Exact payout configuration

For a controlled Mainnet deployment, configure the following in the Render service only after review. `WORLD_SOL_PAYOUTS_ENABLED` must remain `0` until explicit activation.

Required in both modes:

```text
DATABASE_URL                         Render Postgres connection string
WORLD_SOL_PAYOUTS_ENABLED            0 until authorized; 1 to accept requests
WORLD_PAYOUT_MODE                    manual or automatic
WORLD_SOL_PAYOUT_CLUSTER             mainnet-beta
SOLANA_NETWORK                       mainnet-beta
WORLD_SOL_PAYOUT_ACK                 I_UNDERSTAND_REAL_SOL
WORLD_TREASURY_ADDRESS               EtKdm2EMAkMDr1srNUHwxBciwE12rE8EcwSDjGaZshCn
WORLD_LAMPORTS_PER_CREDIT            Explicit positive integer; fixed rate, not USD-pegged
WORLD_MIN_WITHDRAWAL_CREDITS         Explicit positive integer
WORLD_MAX_WITHDRAWAL_CREDITS         Explicit maximum per request
WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS  Explicit positive integer
WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS  Explicit positive integer
WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS  Hard lifetime cap on pending + confirmed payout principal
WORLD_MAX_PENDING_WITHDRAWALS        Explicit positive integer
WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS  Minimum balance retained in the signer wallet
WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS  Maximum allowed network fee per transfer
WORLD_AUTO_APPROVAL_MAX_LAMPORTS     Set 0 for reviewed manual mode
WORLD_PAYOUT_ACCOUNT_AGE_DAYS         At least 7 on Mainnet
WORLD_PAYOUT_RPC_URL                 HTTPS Mainnet RPC endpoint
WORLD_PAYOUT_GENESIS_HASH             Mainnet genesis hash returned by the selected RPC
WORLD_PAYOUT_EMERGENCY_PAUSE          Set 1 for startup pause; runtime CLI pause is also available
```

Manual mode uses `WORLD_TREASURY_ADDRESS` as the fee payer and signer address. It does **not** need a server-side signer variable. The local operator may set `WORLD_PAYOUT_OPERATOR_KEYFILE` to the absolute path of a 0600 Solana JSON keypair file for the configured Mainnet treasury wallet. This variable belongs only in the trusted local shell and must never be added to Render.

Automatic mode additionally requires:

```text
WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS  HSM public key, distinct from WORLD_TREASURY_ADDRESS
WORLD_PAYOUT_SIGNER_MODE                 remote-hsm
WORLD_PAYOUT_SIGNER_URL                  HTTPS signing-adapter URL
WORLD_PAYOUT_SIGNER_TOKEN                32+ random characters stored as a Render secret
```

Set a lifetime cap in **lamports** that corresponds to the approved initial reserve. This cap counts pending and confirmed payout principal; rejected, failed, and refunded requests release the reservation. Fees are separately bounded by the reserve floor and fee allowance. The code does not infer a USD value from the cap. Check the selected RPC's genesis hash; never copy a Devnet endpoint or signer into Mainnet settings.

## Operator workflow

Run the CLI from a trusted operator terminal with `DATABASE_URL`, `MATCHES_DIR`, the payout configuration above, and (only for `sign`) a local `WORLD_PAYOUT_OPERATOR_KEYFILE`:

```sh
node scripts/payout-admin.js pending
node scripts/payout-admin.js balance
node scripts/payout-admin.js approve <withdrawal-id> "reviewed eligible sale provenance"
node scripts/payout-admin.js prepare <withdrawal-id>
node scripts/payout-admin.js sign <withdrawal-id>
node scripts/payout-admin.js reconcile <withdrawal-id>
node scripts/payout-admin.js reject <withdrawal-id> "reason"
node scripts/payout-admin.js pause
node scripts/payout-admin.js resume
```

`pending` shows an opaque account reference, verified destination snapshot, credits and SOL amount, retained eligible-sale provenance, heuristic review flags, and an explicit `fiat_quote_status`. The fiat quote is currently `not_configured`; it is not guessed. The CLI records the local OS username and every administrative action in `world_payout_admin_audit`. There is no public admin HTTP endpoint. Protect the operator machine and database credentials as admin access.

Reject releases reserved credits only while a request has no signed transaction. Approval and signing are state-checked and idempotent. `reconcile <id>` accepts only a persisted signed transaction and cannot prepare, sign, or broadcast an unsigned request. If a transaction's outcome is ambiguous or its blockhash expires, the request stays in review; the system does not create a replacement payment automatically. A manual signature is durably stored before the CLI broadcasts it.

Player statuses are Pending review, Approved / awaiting signing, Awaiting treasury signature, Confirming on Solana, Paid, Rejected / credits released, or Failed / credits returned. Initial payouts are not instant.

## Remaining launch dependencies

- Add and review the economy PR for the 40-credit / $10 target, marketplace spend integration, and task-reward eligibility.
- Select a reliable SOL/USD quote source and snapshot price/freshness into each request before showing fiat quotes or enabling USD-denominated payouts.
- If the official treasury wallet is hardware/browser-only, build and audit its wallet-signing adapter; the local keyfile CLI is not hardware-wallet support.
- Configure and independently review the initial 600–1,000 USD-equivalent reserve, its lamport cap, HSM or local signer custody, RPC availability, fraud policy, and relevant legal/tax/compliance obligations.

## Controlled activation checklist

1. Merge reviewed payout and economy PRs; deploy the stable release.
2. Confirm Render `WORLD_SOL_PAYOUTS_ENABLED=0`, Postgres health, treasury address, Mainnet RPC, and genesis hash.
3. Configure the reviewed conversion and lifetime/daily caps, fee allowance, reserve floor, and seven-day account age. Do not configure a USD claim until the quote source and eligibility policy are approved.
4. Verify emergency pause with the CLI and confirm no unsigned item is worker-processed in manual mode.
5. Configure `WORLD_PAYOUT_MODE=manual`; the server must not receive a treasury key.
6. Enable the payout request path only after all configuration is reviewed; create a controlled request with eligible credits.
7. Inspect provenance and destination, approve, prepare, review the exact amount/address in the trusted signer, and sign one low-value Mainnet payout.
8. Verify finalized transaction, exact destination/amount, durable credit settlement, and Solscan link.
9. Start with limited manually reviewed player payouts and watch obligations against the hard lamport budget.
10. Consider automatic mode only after reviewing real activity; then configure a distinct, limited-balance HSM-backed operational wallet and keep emergency pause tested.

On-chain addresses and transfers are public. Their association with a Last Seat account is private application data. Ordinary SOL transfers are not anonymous. Solscan links use `https://solscan.io/tx/<signature>` (add `?cluster=devnet` on Devnet).
