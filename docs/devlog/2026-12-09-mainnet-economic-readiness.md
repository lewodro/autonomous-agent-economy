---
date: 2026-12-09
title: Read-only mainnet economic readiness
summary: The Blockchain House economy desk gained Jupiter trade previews, a project revenue ledger and independent product flags that default off and can only pause, never enable, at runtime.
category: markets
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/796f15a5564acff4e7cea1651ccac25ed0f8678f
pr: https://github.com/lewodro/autonomous-agent-economy/pull/151
---
## What shipped
A public economy snapshot (`GET /api/economy/public`) and the Blockchain House desk show the state of each product: Jupiter spot swap, prediction markets, perpetuals, SOL holder rewards, hosted inference, the SOL payout queue and the emergency pause. Every flag is read once at startup, defaults to `0`, rejects values other than `0` or `1`, and is overridden by `WORLD_ECONOMIC_EMERGENCY_PAUSE`.

Jupiter previews are quote-only and marked `executable: false`. Reward batches are `PREVIEW_ONLY` or `CANCELLED`. The revenue ledger records project revenue separately from player balances.

## Boundary
Nothing in this change signs, submits or executes a trade, payout or reward distribution. The public snapshot states `real_trading_implemented: false` and `reward_execution_implemented: false`; the perpetual product is reported as disabled because no real perp execution exists. Enabling a preview flag never enables execution.
