# Configurable SOL reward distribution (disabled scaffolding)

`service/reward-distribution.js` provides `planSolRewardDistribution`, a pure
**dry-run** calculator for a future token holder reward program. It does **not**
create a transfer, enqueue or execute a payout, touch treasury credits or SOL,
sign a transaction, inspect live token holders, contact Solana, or enable
Mainnet/Devnet payouts. Output proposals are `DRY_RUN_NOT_SENT`, require
explicit approval, and `executable` is always `false`.

No server route or scheduler imports this helper. There is no token launch,
reward pool, snapshot source or distribution schedule in this change.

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
