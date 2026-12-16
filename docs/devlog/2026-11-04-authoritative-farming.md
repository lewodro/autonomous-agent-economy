---
date: 2026-11-04
title: Farming becomes authoritative from seed to market
summary: Plots, timed growth, inventory, bazaar prices, XP and play-time credits all moved behind the server, with the browser reduced to intents and snapshots.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/30f2765200f93513b0ca9f076bae3dc05b42e6e3
pr: https://github.com/lewodro/autonomous-agent-economy/pull/67
---
## Why
The world needed a human activity that made exploring and returning matter, without letting the browser decide what a crop was worth.

## What shipped
Visitors plant wheat, carrot or pumpkin on open-ground plots, wait for a server timestamp, harvest one produce item and sell it at the southern bazaar for credits and XP. Crop level gates, growth times, sale prices and minute-based play credits are server-owned. `WORLD_FARM_TIME_SCALE` shortens the clock only outside production.

## Persistence
Farm plots, inventory, credits and the payout ledger are part of the durable world document, which used an atomic local JSON file at this point; the Postgres migration followed on 2026-11-09. Closing the browser does not pause a crop.

## Boundaries
World credits are an internal product balance, not SOL. Wallet-linked payout requests stay behind a disabled execution boundary and are not a promise of value.
