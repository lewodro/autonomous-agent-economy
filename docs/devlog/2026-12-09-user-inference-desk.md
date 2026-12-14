---
date: 2026-12-09
title: User inference desk and reward previews
summary: Signed-in players gained an inference desk and operators gained configurable SOL reward-distribution previews that cannot execute.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/a48951ae71d8d96a09398297814c0d704d0183e7
pr: https://github.com/lewodro/autonomous-agent-economy/pull/150
---
## What shipped
A user-facing inference desk spends eligible internal credits through the bounded hosted-inference gateway. On the operator side, `service/reward-distribution.js` plans a future SOL holder reward distribution as a pure dry run: `planSolRewardDistribution` produces `DRY_RUN_NOT_SENT` proposals with `executable: false`, and a read-only snapshot can record holder supply and ownership provenance.

## Boundary
The reward planner does not create a transfer, enqueue or execute a payout, touch treasury credits or SOL, sign a transaction, or contact Solana to send anything. Batches are `PREVIEW_ONLY` or `CANCELLED` and require explicit approval. Hosted inference remains an internal product credit, not a token or payout entitlement.
