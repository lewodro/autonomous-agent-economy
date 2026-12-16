---
date: 2026-10-20
title: Compound Run becomes a shared prison sandbox
summary: The Detention Compound grew from a debug grid into a playable multiplayer prison activity, then gained pixel presentation, real-time roles and a pacing pass across four follow-up PRs.
category: arena
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/952ec65b2fa77c2256eecb04b9de28c70a526209
pr: https://github.com/lewodro/autonomous-agent-economy/pull/44
media: LastSeat-Media/Pre-Graphics-Overhaul/screenshots/
---
## What shipped
Compound Run is a server-authoritative activity inside the same Last Seat world: a visitor walks to the Detention Compound gate and joins an eight-seat round with humans and canonical agents. The server owns the map, collision, items, jobs, combat, escape routes and round state; the browser sends input and renders snapshots.

## How it got there
- #34 (merged 2026-10-20, `7b25ecf`) made the shared town and Compound Run playable.
- #37 (2026-10-22, `e7b08ee`) opened the public alpha.
- #40 (2026-10-24, `2c1513c`) gave it a pixel-game presentation instead of a labelled debug grid.
- #43 (2026-10-27, `8f5b693`) turned it into a real-time prison sandbox with routines, jobs, needs and guards.
- #44 (2026-10-28, `952ec65`) tuned pacing, added repeatable private Survival and kept world rewards safe.

## Boundaries
Everything inside the Compound uses fictional credits, items and roles. No cryptocurrency, wallet, wagering or real value is involved, and a finished human returns to the public world outside the entrance.
