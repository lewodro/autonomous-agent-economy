---
date: 2026-12-07
title: Add controlled SOL withdrawal infrastructure
summary: A Postgres-backed, idempotent SOL and SPL withdrawal queue persists signed transactions before broadcast, enforces budgets and limits, and keeps automatic mainnet payouts off.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/21d5f66c3a465c8e194ede412622d14b8cadd8db
pr: https://github.com/lewodro/autonomous-agent-economy/pull/115
---
## Eligibility
Withdrawals use existing signed Clerk identities and verified Solana wallet links. Only new authenticated, verified-wallet farming-sale credits are redeemable; historical, guest, time-play, cave, Arena, World Economy and experimental balances stay excluded.

## Queue
Signed transactions are persisted before broadcast, the same signed bytes are reused after an ambiguous RPC outcome, and finalized status is monitored so credits settle once. Manual treasury review and signing remain available, while automatic mode stays behind a distinct limited-balance operational wallet and remote signer.

## Limits and tests
Configured lifetime budgets, daily limits, reserve floors, fee allowance, an emergency pause and an admin audit trail bound the path. Postgres restart, replay and import tests passed, along with six Postgres suites and Devnet SOL and SPL smoke commands. Mainnet was not touched and real payouts remain disabled.
