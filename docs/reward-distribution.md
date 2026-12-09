# Configurable SOL reward distribution (disabled scaffolding)

`service/reward-distribution.js` provides `planSolRewardDistribution`, a pure
**dry-run** calculator for a future token holder reward program. It does **not**
create a transfer, enqueue or execute a payout, touch treasury credits or SOL,
sign a transaction, inspect live token holders, contact Solana, or enable
Mainnet/Devnet payouts. Output proposals are `DRY_RUN_NOT_SENT`, require
explicit approval, and `executable` is always `false`.

`snapshotTokenHolders` in `service/reward-snapshot.js` performs read-only
Solana JSON-RPC reads (`getSlot`, `getBlockTime`, `getTokenSupply`,
`getProgramAccounts`) and records slot, block time, mint, token program,
provenance, parsed supply and account/owner counts. It never signs or sends.
`RewardDistributionBatchStore` in
`service/reward-distribution-batches.js` persists deterministic
`PREVIEW_ONLY` / `CANCELLED` batches and audit rows with duplicate protection by
fingerprint. There is still no execution, signing, transfer or scheduler path.

## Holder snapshots and owner wallets

A token account address is a custody address, **not** a recipient wallet. The
planner's snapshot mode aggregates token accounts by the SPL token account's
`owner` field and only ever proposes that owner address. A manually linked
public address is not proof of ownership; set
`eligibility.requireVerifiedWallet: true` together with verified primary wallet
links to require an account match.

Optional `exclusions` support excluded owner wallets, excluded token accounts
(their holdings are subtracted without excluding the owner's other tokens),
treasury address, liquidity-pool owners and arbitrary operator lists. Snapshot
metadata and `ownership` labels (`rpc_token_account_owner` or
`rpc_owner_matched_to_verified_link`) are retained in the preview.

Per-recipient `formula.maxPerRecipientSol` /
`maxPerRecipientLamports` and `minPerRecipientSol` /
`minPerRecipientLamports` bounds are applied deterministically after allocation;
`cappedCount` and `belowMinimumCount` report the effect. `customWeights` is an
optional owner-to-integer map.

## Operator preview interface

With Postgres storage, an allowlisted payout operator can use:

- `GET /api/operator/rewards` for token config, snapshot RPC availability and
  the explicit `execution_disabled: true` flag;
- `GET /api/operator/rewards/snapshot?mint=...` for a read-only holder snapshot
  from `WORLD_REWARD_SNAPSHOT_RPC_URL` (HTTPS only; no default endpoint);
- `POST /api/operator/rewards/batches` with `{config, snapshot}` or
  `{config, collect: true}` to create or reuse a preview batch;
- `GET /api/operator/rewards/batches`, `GET .../{id}` and
  `POST .../{id}/cancel`.

`/operator/rewards` is the authenticated operator page. Batches are stored in
`world_reward_distribution_batches` with `world_reward_distribution_audit`.
Real distributions remain disabled and must later reuse `SolanaPayoutService`
under explicit legal, security and operator approval.

## Reusing existing infrastructure later

An activated implementation should reuse, not rebuild:

- **Blockchain House** user accounts and operator/audit flows;
- **public wallet linking** in `WorldFarm`; eligibility requires a verified,
  primary Solana `wallet_links` entry matching `wallet_address`, as checked by
  `rewardWalletStillVerified` (same predicate shape as `SolanaPayoutService`);
- **`Marketplace` / account credit balances only if explicitly separated from
  treasury SOL**; user inference credits are not reward revenue;
- **`SolanaPayoutService`** for any eventually approved payout, including its
  durable ledger, idempotency, reservation, wallet recheck, signing, settlement
  and reconciliation. This helper deliberately does not submit proposals;
- existing treasury controls and separate per-distribution budgets.

A real run must also record token snapshot height/time, token supply, holder
balances, included/excluded programs (for example bonding-curve, locked,
escrowed, circulating supply), duplicate-wallet handling, minimum holding
period, tax/legal eligibility, sybil review and operator approval. These are
not inferred by this pure helper.

## Configurable formulas

`formula.kind` supports:

- `equal`: split `rewardPoolLamports` (or `rewardPoolSol`) equally among
  eligible holders. Integer lamports are floored; `dustLamports` remains
  unallocated unless separately approved.
- `pro_rata`: split a pool in proportion to a non-negative integer holder
  weight. `weightField` selects a share field (default `shares`, with
  `token_amount` / `tokenAmount` fallbacks).
- `pro_rata.weightPower`: integer exponent 0–8. `1` is linear holding shares;
  `2` is quadratic; `0` is equal. Other customizable formulas can map holder
  records to integer `shares` upstream.
- `fixed`: give each eligible holder `rewardPerRecipientLamports` (or
  `rewardPerRecipientSol`); total planned lamports scales with eligible count.

Reward amounts are **lamports**, not floating-point SOL. `solToLamports`
accepts non-negative decimal SOL with at most nine fractional digits. Formula
configuration can change pool size, per-recipient rewards, weighting, exponent,
eligibility and allow/block lists without changing code.

## Eligibility

Defaults: holder `shares >= 1`, holder `eligible` not `false`, `opted_out` /
`optOut` not `true`, and a verified matching primary Solana wallet.

Optional `eligibility`:

```js
{
  minShares,                 // integer base units
  requireVerifiedWallet,     // default true; explicitly false for testing only
  allowlistedAddresses,      // exact Solana address list
  blocklistedAddresses,      // exact Solana address list
  requireUnlockedShares,     // reject shares_locked when true
}
```

Ineligible recipients are returned with reasons; invalid share amounts are not
silently coerced. Solana address shape is checked with `validPublicKey`, but a
shape check is not proof of holder eligibility, wallet verification, token
ownership or token-holder snapshot accuracy.
