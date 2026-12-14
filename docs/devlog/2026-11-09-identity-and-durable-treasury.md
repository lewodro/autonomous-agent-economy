---
date: 2026-11-09
title: Identity and a durable treasury foundation
summary: Clerk-backed Last Seat users gained saved characters, adopted guest state, verified Solana wallet links and an authoritative treasury ledger separate from self-declared addresses.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/5e1f83500f6a2de8dcaf16f8719d5cf3479c25c8
pr: https://github.com/lewodro/autonomous-agent-economy/pull/72
---
## Why
Guest progress, private experiments and gathered resources were tied to an anonymous cookie, while wallet addresses were only self-declared strings. That could not safely carry account ownership or treasury accounting.

## What shipped
A stable Last Seat user is derived from the Clerk subject. Farm state, resource receipts and private experiments are adopted into that account on sign-in with idempotent merge receipts. Solana wallets are children of the account: the server issues a five-minute challenge, verifies an Ed25519 signature, consumes the nonce once and stores a verified link that another account cannot claim. Unsigned addresses can still be attached, but remain explicitly unverified.

The treasury gained a server-owned ledger and a public treasury page behind the existing feature flag. Wallet addresses shown there are validated and copied in full; unverified manually claimed addresses stay labelled as unverified until a signed challenge proves ownership.

## Boundary
Verified wallet ownership does not enable payouts, transfers or trading by itself. Payout execution remains disabled and treasury display is not a promise of funds.
