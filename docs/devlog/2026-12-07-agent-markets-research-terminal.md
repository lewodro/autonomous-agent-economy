---
date: 2026-12-07
title: Ship the Agent Markets prediction research terminal
summary: Agent Markets turns live Jupiter prediction markets into blind probability forecasts from three Last Seat agents, executed only as simulated paper positions against a market-implied control.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/acbcbf1e9becfd73cb41a92369c035eebb8a8575
pr: https://github.com/lewodro/autonomous-agent-economy/pull/127
---
## Separation
Models see the question, rules, volume, liquidity, expiry and recent direction, but not the price or implied probability. They return only probability, confidence, rationale, evidence and uncertainties; the server risk policy owns direction, thresholds, sizing and abstention, so a forecast and its action cannot diverge.

## Data and execution
The Jupiter Prediction API beta is labelled live, stale or unavailable, and trading is refused on stale, unavailable, expired, resolved or non-live data. Portfolios start at $1,000 per agent, including the market-implied control, with a $10 minimum, per-agent caps, a probability-aware fee, half-spread and depth slippage capped at 400 basis points, and ask-in and best-bid marking.

## Boundary
The module is paper only: no wallet connection for trading, no real orders, no real money and no treasury or payout access. The research wing is reachable from Blockchain House, and the terminal remains an evaluation surface rather than a trading product.
