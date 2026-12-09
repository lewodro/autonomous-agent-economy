# SOL withdrawals

`WORLD_SOL_PAYOUTS_ENABLED` defaults to `0`. This PR does not change Render or enable Mainnet. Keep the public treasury address configured in Render and visible in Treasury. The configured reserve address remains separate from the automatic operational signer.

## Who can withdraw

Only authenticated Clerk accounts with a cryptographically verified wallet can request payouts. Only new farming sale proceeds from crops harvested while signed in and wallet-verified are redeemable. Guest adoption, historical balances, play-time credits, cave rewards, Arena results, WorldEconomy receipts, and experimental balances do not become redeemable. A wallet address change invalidates verification; pending requests retain a destination snapshot and are held for review if that wallet is no longer the account's verified primary wallet. Each farming sale keeps its source in the durable farm ledger. Marketplace pricing and any task-reward program are separate economy work.

The current implementation uses an explicit fixed `WORLD_LAMPORTS_PER_CREDIT` snapshot. It has no USD price feed or fiat peg. The intended 40-credit / $10 quote is therefore **not implemented**; do not advertise it or activate Mainnet until the economy/price-quote work selects and validates a quote source, rounding rules, freshness window, and eligible earning policy.

## Payout modes

### Manual treasury signing (Mainnet default)

Set `WORLD_PAYOUT_MODE=manual`. Requests reserve eligible credits and enter `REQUIRES_REVIEW`. An allowlisted Clerk operator opens `/operator/payouts`, reviews account reference, verified recipient, eligible credits, earning provenance, and history, then approves the request. `Prepare and sign with wallet` asks the connected Wallet Standard wallet to sign the exact reviewed transaction. The server checks the treasury signer, destination, amount, asset, network, signature, and blockhash, then persists the signed bytes before broadcasting. The wallet private key stays inside the wallet; it is never exported to the app, Render, or this repository. The older local operator CLI remains available for controlled Devnet testing.

The dashboard requires `WORLD_PAYOUT_ADMIN_CLERK_IDS` to contain comma-separated Clerk subject IDs. Its write APIs additionally require `WORLD_PAYOUT_EXECUTOR_CLERK_IDS` to contain the same operator's subject ID, a current Clerk session token, and the same signed application account cookie. The executor allowlist defaults to empty. The static dashboard reveals no account data unless the view allowlist passes. Every operator mutation is written to `world_payout_admin_audit`. With payouts disabled, the dashboard remains read-only and records inspections in the PostgreSQL audit table or a file-backed audit log.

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
WORLD_TREASURY_ADDRESS               Public reserve address configured in Render
WORLD_PAYOUT_ASSET                   SOL or SPL_TOKEN
WORLD_MIN_WITHDRAWAL_CREDITS         Explicit positive integer
WORLD_MAX_WITHDRAWAL_CREDITS         Explicit maximum per request
WORLD_MAX_PENDING_WITHDRAWALS        Explicit positive integer
WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS  Minimum balance retained in the signer wallet
WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS  Maximum allowed network fee per transfer
WORLD_PAYOUT_ADMIN_CLERK_IDS          Comma-separated operator Clerk subject IDs
WORLD_PAYOUT_ACCOUNT_AGE_DAYS         At least 7 on Mainnet
WORLD_PAYOUT_RPC_URL                 HTTPS Mainnet RPC endpoint
WORLD_PAYOUT_GENESIS_HASH             Mainnet genesis hash returned by the selected RPC
WORLD_PAYOUT_EMERGENCY_PAUSE          Set 1 for startup pause; runtime CLI pause is also available
```

For SOL, also configure `WORLD_LAMPORTS_PER_CREDIT`, `WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS`, `WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS`, `WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS`, and `WORLD_AUTO_APPROVAL_MAX_LAMPORTS`.

For a manually reviewed payout in an already existing classic SPL token, configure its actual mint and choose the credit conversion explicitly. Do not use a token ticker as proof of issuer or value:

```text
WORLD_PAYOUT_ASSET                         SPL_TOKEN
WORLD_PAYOUT_TOKEN_SYMBOL                 <operator-chosen ticker>
WORLD_PAYOUT_TOKEN_MINT                   <existing token mint address>
WORLD_PAYOUT_TOKEN_DECIMALS               <verified mint decimals>
WORLD_PAYOUT_CREDITS_PER_TOKEN             <explicit integer conversion>
WORLD_MIN_WITHDRAWAL_CREDITS               <reviewed minimum>
WORLD_MAX_WITHDRAWAL_CREDITS               <reviewed per-request maximum>
WORLD_DAILY_PAYOUT_ACCOUNT_CAP_TOKEN_BASE_UNITS  <integer token base-unit cap>
WORLD_GLOBAL_DAILY_PAYOUT_CAP_TOKEN_BASE_UNITS   <integer token base-unit cap>
WORLD_PAYOUT_GLOBAL_BUDGET_TOKEN_BASE_UNITS      <funded hard ceiling in base units>
WORLD_AUTO_APPROVAL_MAX_TOKEN_BASE_UNITS         0 for manual review
WORLD_PAYOUT_TOKEN_PROGRAM_ID                     TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
```

For Mainnet, Solana's expected genesis hash is `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`. Verify it from the chosen RPC when configuring Render. Set the hard budget no higher than the matching SOL or SPL-token amount actually deposited into the operational wallet. Set per-account and daily ceilings separately to the reviewed amount. Never treat example numbers as proof that funds were deposited.

The configured conversion is an operator-selected token amount per eligible credit, represented in integer base units. It makes no fiat quote or price guarantee. The service snapshots asset/mint/decimals on each request, counts pending plus confirmed obligations against the configured budget, and checks the operational token and SOL balances before signing. `WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS` and `WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS` remain SOL-denominated because fees and recipient associated-token-account rent are paid in SOL. SPL transfers support only the classic Token Program; Token-2022/extensions are rejected. The mint must already exist and be independently verified. This code does not create or launch a token.

Manual mode uses `WORLD_TREASURY_ADDRESS` as fee payer and signer. It does **not** need a server-side signer variable or key file. The operator wallet signs in the private dashboard and remains in the browser wallet/hardware wallet.

Automatic mode additionally requires:

```text
WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS  HSM public key, distinct from WORLD_TREASURY_ADDRESS
WORLD_PAYOUT_SIGNER_MODE                 remote-hsm
WORLD_PAYOUT_SIGNER_URL                  HTTPS signing-adapter URL
WORLD_PAYOUT_SIGNER_TOKEN                32+ random characters stored as a Render secret
```

For automatic SPL payouts, configure the HSM public address as the separate operational signer and fund only the reviewed daily/global token budget plus SOL for transaction fees and ATA rent. Set `WORLD_PAYOUT_SIGNER_MODE=remote-hsm` and use a remote signer policy that accepts only the exact server-constructed transaction message for the operational wallet. The existing signer adapter uses bearer credentials and signature verification; keep its URL/token in Render secrets. Never upload a Devnet key or use it on Mainnet. For SOL or SPL, the corresponding global budget is a hard cap on pending plus confirmed principal; rejected/refunded requests release the reservation. Check the RPC genesis hash and mint against official issuer documentation before activation.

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

The private dashboard shows registered players by their Last Seat display name and an opaque account reference, their linked wallet and signature-backed verification status, eligible/reserved balances, pending and historical withdrawals, transaction signatures, and earning provenance. The operator can approve a withdrawal from the row without copying an address, then reviews its exact recipient, asset, mint, amount, and network before asking the connected treasury wallet to sign. The server checks the signed transaction against the stored request. It has no fiat-price quote; it never guesses an exchange value. The dashboard records every approval, rejection, pause, signing, and reconcile action in `world_payout_admin_audit` and exposes no email, OAuth identity, or raw Clerk account key. The CLI is also available for trusted local diagnostics.

Reject releases reserved credits only while a request has no signed transaction. Approval and signing are state-checked and idempotent. `reconcile <id>` accepts only a persisted signed transaction and cannot prepare, sign, or broadcast an unsigned request. If a transaction's outcome is ambiguous or its blockhash expires, the request stays in review; the system does not create a replacement payment automatically. A manual signature is durably stored before the CLI broadcasts it.

Player statuses are Pending review, Approved / awaiting signing, Awaiting treasury signature, Confirming on Solana, Paid, Rejected / credits released, or Failed / credits returned. Initial payouts are not instant.

## Remaining launch dependencies

- Confirm marketplace purchases debit eligible credits before considering the payout/economy PRs ready together; the code now does this for equipment marketplace purchases.
- Review task-reward eligibility and funding provenance separately before making task credits redeemable.
- Select and independently review the payout asset (SOL or one configured existing SPL token), conversion, funded budget, HSM or local signer custody, RPC availability, fraud policy, and relevant legal/tax/compliance obligations. The implementation does not quote USD.

Inference-credit redemption is in a dependent PR and is not enabled by this payout PR.

## Controlled activation checklist

1. Merge reviewed payout and economy PRs; deploy the stable release.
2. Confirm Render `WORLD_SOL_PAYOUTS_ENABLED=0`, Postgres health, treasury address, Mainnet RPC, and genesis hash.
3. Configure the reviewed asset conversion and lifetime/daily caps, fee allowance, reserve floor, and seven-day account age. Do not advertise a fiat equivalent without a separately reviewed quote source.
4. Verify emergency pause with the CLI and confirm no unsigned item is worker-processed in manual mode.
5. Configure `WORLD_PAYOUT_MODE=manual` and the operator Clerk allowlist; the server must not receive a treasury key.
6. Enable the payout request path only after all configuration is reviewed; create a controlled request with eligible credits.
7. Inspect provenance and destination, approve, check the exact asset/amount/address in the wallet, and sign one low-value Mainnet payout.
8. Verify finalized transaction, exact destination/amount, durable credit settlement, and Solscan link.
9. Start with limited manually reviewed player payouts and watch obligations against the hard lamport budget.
10. Consider automatic mode only after reviewing real activity; then configure a distinct, limited-balance HSM-backed operational wallet and keep emergency pause tested.

On-chain addresses and transfers are public. Their association with a Last Seat account is private application data. Ordinary SOL transfers are not anonymous. Solscan links use `https://solscan.io/tx/<signature>` (add `?cluster=devnet` on Devnet).

## Devnet SPL smoke test

The payout script uses the existing isolated Devnet signer; it does not generate signing wallets or request airdrops. The signer must hold the configured SPL token and enough Devnet SOL for fees/associated-token-account rent. For a repeatable test, `npm run test:devnet:spl-fixture` creates an isolated valueless classic SPL mint on **Devnet only**, mints test units to that existing signer, and prints a fresh recipient address whose token account does not yet exist. It never creates or launches a Mainnet or production token. The fixture requires `DEVNET_SPL_FIXTURE_ACK=ISOLATED_DEVNET_TEST_ONLY` and `DEVNET_PAYOUT_TEST_KEYFILE` pointing to the existing 0600 Devnet key file. Never enter a private key or phrase outside the local key file.

With an isolated local/CI Postgres URL and an existing test recipient address:

```sh
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres \
DEVNET_PAYOUT_TEST_KEYFILE=/tmp/aae-devnet-payout-key.json \
DEVNET_PAYOUT_TEST_RECIPIENT_ADDRESS=<verified-devnet-recipient> \
DEVNET_PAYOUT_TOKEN_MINT=<existing-devnet-spl-mint> \
DEVNET_PAYOUT_TOKEN_SYMBOL=<ticker> \
DEVNET_PAYOUT_TOKEN_DECIMALS=<mint-decimals> \
DEVNET_PAYOUT_CREDITS_PER_TOKEN=<explicit-conversion> \
DEVNET_PAYOUT_TEST_CREDITS=<test-credit-amount> \
DEVNET_PAYOUT_REQUIRE_NEW_RECIPIENT_ATA=1 \
npm run test:devnet:payout-spl
```

The script creates and drops its own temporary database, requests the configured eligible test credits, signs with the existing Devnet wallet, and checks the exact configured token balance increase, newly created recipient associated token account, persisted signature, restart recovery, single settled withdrawal row, and duplicate-request idempotency. Mainnet is not contacted.

On 2026-12-03, the isolated test mint `sn5fLvx2VQUv2HyDCAb4CBnJszjWb8KnuuBCd3osTi8` (2 decimals) delivered 4,000 base units to a newly created recipient associated token account through [finalized Devnet transaction](https://solscan.io/tx/5mo4Eh3hE1Yx7qwYyPK34QfTcc6XfR5r6sV7pKj3h1ewNsbGX3ktWDpnyspTvoJnDo7zuQJ34LmtV8bMXoGGSdnB?cluster=devnet). Independent RPC inspection at slot 529267115 showed `createIdempotent` followed by `transferChecked` for the exact mint and amount. The script confirmed 40 eligible test credits settled once after restart and that replay did not change the recipient balance. This mint is a Devnet test fixture with no production use or value.
