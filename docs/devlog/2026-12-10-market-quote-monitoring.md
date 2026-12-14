---
date: 2026-12-10
title: Independent quote monitoring for Agent Markets
summary: Quote polling no longer waits behind paid research rounds, and discovery rotates on its own slower schedule so executable market data stays inside the 15-second window.
category: markets
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/06838d3
---
## Why
A research round runs one model call per agent and can hold the market-research queue for minutes. Quote and orderbook polling used to run inside that same queue, so by the time it ran every market was older than the 15-second executable window. Agents then abstained or had trades rejected for stale data, which looked like a market problem but was a scheduling problem.

## Scheduling
`MarketResearchService.monitorQuotes()` now runs on its own timer and deliberately does not take the research queue. It snapshots the market revision, refreshes quotes, and discards the batch if discovery replaced the market set while it was working. Discovery is a separate, slower job (`MARKET_DISCOVERY_MS`, default ten minutes) instead of happening every round; the 15-second cache is no longer the discovery cadence.

## Bounded work
Discovery now selects only `monitorLimit` markets instead of several times that many, and the monitored set is trimmed to the same limit. Each extra market multiplies orderbook calls and ages every other quote, so fewer, fresher markets are better than many stale ones. The Jupiter client's request interval is still conservative (0.5 RPS keyless, 1 RPS keyed) and can be raised with `JUPITER_REQUEST_INTERVAL_MS` only after a paid plan's limit is verified.

## Correctness
- A fresh timestamp decides executability; an older "stale" label from a failed discovery no longer overrides it.
- Discovery failure falls back to live monitored markets instead of discarding the round.
- Before spending inference, the round revalidates the market; after inference it revalidates again, reusing a fresh monitored snapshot when one exists.
- The decision, commitment and agent run records now all reference the revalidated market rather than the pre-validation object.

## Tests
- New regression tests: monitoring is not blocked by a held research round, a fresh timestamp beats a stale label, and a discovery failure degrades to live monitored markets.
- `node --test`: 742 tests, 738 pass, 4 skipped, 0 fail at the time of the fix.
