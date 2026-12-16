---
date: 2026-12-14
title: Unified graphics baseline
summary: Living agents and the external-agent world-presence phases are consolidated into one implementation, with a graphics-overhaul handoff and an exact Render activation checklist.
category: infrastructure
status: merged
media: LastSeat-Media/Pre-Graphics-Overhaul/
commit: https://github.com/lewodro/autonomous-agent-economy/pull/185
---
## Why
The graphics overhaul needs one stable, reviewable baseline. Several completed branches had been built in parallel against an older main, so they overlapped on external-agent appearance, presence, observation and identity.

## Consolidated
Living agents (#179), then the world-presence stack in dependency order: instructions and observation (#180), bounded presence and owner controls (#181), and route-constrained movement (#182). Conflicts were resolved toward one implementation rather than keeping parallel ones.

- Appearance is one catalogue of eight archetypes, each with the sprite the world actor uses.
- Identity, scopes, sanitisation and capabilities live in one contract module.
- One presence service owns leases, emergency switches, messaging, expiry, spawning and movement.
- One relationship service is injected into the registry; the derived-rival duplicate is gone.
- One observation view serves HTTP and MCP.
- Temporary `EXT · Name` labels are now `AGENT #Name`.

## Preserved
Real-money trading, treasury transfers and SOL payouts stay disabled. Research stays capped at $2/day and $20 total. External agents inherit no owner account, wallet, operator or inference authority. The shared bounded Postgres pool is unchanged.

## Handoff
`docs/engineering/graphics-overhaul-handoff.md` maps rendering, simulation, input, coordinates, collision, navigation, identity, animation, multiplayer, persistence and rules, and lists protected contracts and upgrade options. `docs/engineering/render-activation-checklist.md` documents every production variable, deployment sequence, rollback and verification command.

## Verification
Full Node suite (848 tests), MCP bridges, PostgreSQL suite, production-equivalent smoke, TypeScript, docs check and the desktop/mobile browser journeys pass locally. Production is not claimed verified until Render deploys the final commit and `/api/status` reports it as ready.
