# Forecast commitment signer

The existing Solana forecast commitment service signs a small memo transaction
with a dedicated keypair. This document defines the bounded signer architecture
that a future mainnet deployment must satisfy. **Mainnet signing is disabled in
this build.**

## Existing implementation

`service/forecast-commitment.js` already provides:

- canonical SHA-256 commitment payloads;
- a memo transaction;
- confirmation polling with `getSignatureStatuses`;
- explorer links;
- public verification through the Agent Markets API and
  `verify-forecast-commitment` tooling.

The service currently supports Devnet by default. Production commits are
restricted unless the cluster is explicitly set and mainnet is deliberately
allowed. This change does not alter that service and does not read its key file.

## Bounded signer policy

`service/forecast-signer-policy.js` prepares the policy layer:

| Requirement | Policy |
|---|---|
| Dedicated wallet | `MARKET_COMMITMENT_WALLET_ADDRESS` must be set, valid and different from every treasury address |
| Key material | `MARKET_COMMITMENT_KEYFILE` may be used by the existing service; the policy module never reads it |
| Daily budget | `MARKET_COMMITMENT_DAILY_FEE_BUDGET_LAMPORTS` must be positive |
| Per-transaction cap | `MARKET_COMMITMENT_MAX_FEE_LAMPORTS` must be positive and no larger than the daily budget |
| Balance reserve | `MARKET_COMMITMENT_MIN_BALANCE_LAMPORTS` is retained as a policy field |
| Confirmation | `confirmed`, polled with `getSignatureStatuses` |
| Public verification | Canonical hash plus optional on-chain memo signature |
| Mainnet | Hard-disabled (`FORECAST_MAINNET_SIGNING_ENABLED = false`) |

The policy rejects:

- a signer that equals a treasury address;
- a signer that differs from the dedicated wallet;
- a fee above the per-transaction cap;
- a spend above the daily fee budget;
- any mainnet commitment while mainnet signing is disabled.

## Public verification

A commitment can be verified without trusting the server:

1. Recompute the canonical SHA-256 payload hash.
2. Compare it with the published hash.
3. If an on-chain commitment exists, fetch the transaction and verify the memo
   contains the same hash and the signer is the dedicated commitment wallet.
4. Confirm the transaction succeeded at the stated commitment level.

The existing public Agent Markets verification endpoint remains the source of
truth for published commitments.

## Survival Codex handoff

Survival Codex owns production deployment and Agent Markets. Activation requires
a joint review:

- choose a dedicated commitment wallet that is not a treasury wallet;
- fund only the bounded fee budget, never the treasury;
- provision the key through the deployment secret store, not the repository;
- set the daily/per-transaction caps and minimum reserve;
- verify confirmation polling and public verification against Devnet first;
- obtain separate operator, legal and security approval before any mainnet
  enablement.

This work does not enable mainnet signing, read treasury credentials, create a
wallet, send a transaction or change the existing commitment service.

## Verification

```bash
node --test test/forecast-signer-policy.test.js
```
