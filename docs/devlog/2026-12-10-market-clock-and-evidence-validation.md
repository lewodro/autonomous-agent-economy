---
date: 2026-12-10
title: Market clock recovery and evidence validation
summary: The market terminal shows the correct next tick after a restart, and live research evidence and forecast validation no longer accept stale or malformed inputs.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/e2a8dfae483f5366dee32eda47b8b1651c37a0d2
pr: https://github.com/lewodro/autonomous-agent-economy/pull/155
---
## What shipped
#148 fixed the next-tick display after a scheduler restart. #155 fixed live research evidence and forecast validation so a forecast is checked against the evidence that actually produced it.

## Why it matters
Restart recovery and evidence validation are both honesty problems. A wrong clock makes a stale round look live; unvalidated evidence makes a forecast look better supported than it is.

## Boundary
The output remains a research forecast with simulated paper positions. No real order, payout or treasury transfer is created.
