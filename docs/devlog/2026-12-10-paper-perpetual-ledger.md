---
date: 2026-12-10
title: A separate Jupiter perpetual paper ledger
summary: A dedicated paper ledger observes Jupiter Perps reference prices and simulates long and short positions without sending an order or claiming an executable venue quote.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/c9041d01b4d5b40b542cd6dc3833c0cdfc7124bb
pr: https://github.com/lewodro/autonomous-agent-economy/pull/156
---
## Why
The spot and prediction paper positions were being described as if they covered perpetuals. They did not. Conflating the two made the public reporting less honest, not more complete.

## What shipped
A separate ledger (`MARKET_PERP_PAPER_ENABLED`, `GET /api/market-research/perps`) keeps its own positions, cash, fees and PnL for simulated long and short perp exposure. It observes Jupiter Perps reference prices and records the source timestamp with each mark.

## What is not claimed
No order is built, signed or sent. The ledger does not claim an executable perp quote, funding rates or open interest, because those were not verified. It is a paper research exercise, not trading, and it touches no wallet, user funds or treasury asset.
