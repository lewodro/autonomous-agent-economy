# Automatic SOL withdrawals

Payouts are disabled unless `WORLD_SOL_PAYOUTS_ENABLED=1`. Do not enable mainnet until the production checklist below has been reviewed. Public reserve address and operational wallet are separate: `WORLD_TREASURY_ADDRESS` is display/accounting only; `WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS` is the limited-balance fee payer. Never give the application the public reserve key.

Only new farming sale proceeds earned by a signed-in account with an already verified wallet are marked redeemable. Historical balances, guest-adopted credits, play-time credits, cave rewards, WorldEconomy resource receipts and experimental balances remain nonredeemable. The resource/agent economy stays explicitly payout-disabled even while player farming withdrawals are enabled. Crops harvested while signed in and wallet-verified retain redeemable provenance; selling those crops converts their fixed in-game sale value into redeemable credits. This is not a USD conversion or a promise of value.

## Secure signing configuration

### Local Devnet

Use a dedicated test-only keypair, never a personal wallet. Store the Solana CLI JSON keypair in a local secret directory with mode `0600` (`chmod 600 <path>`); set `WORLD_PAYOUT_SIGNER_MODE=devnet-file` and `WORLD_PAYOUT_DEVNET_KEYFILE` to its absolute path. Do not commit the key file. Obtain Devnet SOL from the faucet. The signer only signs a single SystemProgram transfer message; the service validates the signed message and persists the signed transaction before submission.

### Production HSM/KMS

Set `WORLD_PAYOUT_SIGNER_MODE=remote-hsm`, `WORLD_PAYOUT_SIGNER_URL` to an HTTPS signing-adapter endpoint, `WORLD_PAYOUT_SIGNER_TOKEN` as a Render secret (32+ random characters), and `WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS` to the HSM public key. The adapter must authenticate the bearer token, accept only `POST /v1/sign-message` JSON fields `withdrawal_id`, `cluster`, `blockhash`, `fee_payer`, and `message_base64`, sign the exact message with the configured Ed25519 key, and return `{ "withdrawal_id": "...", "public_key": "...", "signature_base64": "..." }`. It must never broadcast, change the message, log request bodies/tokens, or sign for a different fee payer. Use an HSM policy limited to this operational wallet and transfer workflow. No key or seed phrase belongs in chat, the app, frontend, or repo.

## Explicit economics and network pinning

Before enabling, configure durable `DATABASE_URL` and an absolute writable `MATCHES_DIR`; set all of: `WORLD_SOL_PAYOUT_CLUSTER`, matching `SOLANA_NETWORK`, `WORLD_SOL_PAYOUT_ACK` (`I_UNDERSTAND_TEST_SOL_ONLY` on Devnet, `I_UNDERSTAND_REAL_SOL` on mainnet), `WORLD_LAMPORTS_PER_CREDIT`, `WORLD_MIN_WITHDRAWAL_CREDITS`, `WORLD_MAX_WITHDRAWAL_CREDITS`, `WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS`, `WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS`, `WORLD_MAX_PENDING_WITHDRAWALS`, `WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS`, `WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS`, `WORLD_AUTO_APPROVAL_MAX_LAMPORTS`, and `WORLD_PAYOUT_ACCOUNT_AGE_DAYS`.

Also set HTTPS `WORLD_PAYOUT_RPC_URL` and `WORLD_PAYOUT_GENESIS_HASH` for that exact cluster, operational and public treasury addresses, and signer settings. Never copy a mainnet endpoint/hash into a Devnet deployment. Production requires Postgres. `WORLD_PAYOUT_EMERGENCY_PAUSE=1` prevents new requests at startup; runtime operators can pause immediately with the CLI below.

## Operator CLI

Run from a trusted operator shell with production secrets loaded and `WORLD_PAYOUT_ADMIN_ACTOR` set to the operator identity:

```sh
node scripts/payout-admin.js pending
node scripts/payout-admin.js balance
node scripts/payout-admin.js pause
node scripts/payout-admin.js resume
node scripts/payout-admin.js approve <withdrawal-id> "reviewed low-value request"
node scripts/payout-admin.js reconcile
```

Approval accepts only an intact, still-reserved request with no signed transaction or signature. Ambiguous/submitted transfers cannot be approved for a replacement payment. `reconcile` checks/retries persisted transactions; an expired/ambiguous one stays in review. Operator invocations are written to `world_payout_admin_audit`. Protect shell access and secrets as production administrative credentials.

## Controlled activation checklist

1. Keep mainnet payouts disabled while staging the signer, RPC, database schema and production environment variables.
2. Fund only the operational wallet with a limited amount, keeping the public treasury reserve in its separate cold/controlled address. Set a reserve floor and fee allowance.
3. Start with a conservative explicit conversion, minimum, per-request/daily/global caps, pending cap and account-age threshold. There is no USD peg.
4. Test in Devnet, including verified recipient, duplicate request, worker restart, RPC ambiguity, and pause/review behavior. Devnet is valueless.
5. Enable mainnet only after legal, tax, sanctions, consumer-protection, custody, and abuse reviews relevant to the jurisdictions/users; these are launch blockers to assess, not claims this code resolves.
6. Pause payouts, inspect the operational balance and pending queue, then make one manually reviewed low-value payout. Verify finalized transaction details in the correct Solscan network before increasing limits.
7. Monitor payout status, Postgres health, RPC failures, signer availability, wallet balance and daily obligations. Use CLI pause as the emergency stop. Never treat RPC submission as payment completion.

On-chain addresses and transfers are public; linking an address to a Last Seat account is private application data. Ordinary SOL transfers are not anonymous. Solscan links use `https://solscan.io/tx/<signature>` (with `?cluster=devnet` on Devnet).
