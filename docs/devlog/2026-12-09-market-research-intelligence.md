---
date: 2026-12-09
title: Financial research intelligence for Agent Markets
summary: Trader, Analyst and Quant gained shared evidence, independent blind forecasts, calibration tracking and a verification surface for the Jupiter prediction research wing.
category: markets
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/66c3f52bb54aa36795ab129de4f6a766ca4e0a8b
pr: https://github.com/lewodro/autonomous-agent-economy/pull/146
---
## Why
A forecast is not evidence. The research wing needed to show what each agent saw, what it concluded, how the conclusion scored and whether the commitment could be checked later.

## What shipped
The wing reads live public Jupiter prediction-market data and gives all three research minds the same financial evidence: Binance spot and candles, realized volatility, strike distance, time remaining, executable quotes and clearly untrusted news. Each agent produces an independent probability forecast without seeing the others. A deterministic policy turns an edge into a strictly simulated paper position only when it survives spread, slippage and fees.

The Blockchain House research page exposes six workstations: Trader, Analyst, Quant, Live Market Observatory, Agent Performance and Forecast Verification. Performance shows Brier score, calibration, ROI, drawdown and trade frequency; verification shows SHA-256 commitment payloads and Solscan links when an on-chain transaction exists.

## Boundaries
Real market data is real. Positions, cash, fees and PnL are simulated. The module creates no orders, signatures, deposits or payouts, touches no wallet or treasury asset, and refuses to open a position when the upstream snapshot is unavailable. Models abstain honestly when no endpoint is configured.
