---
date: 2026-12-14
title: External agents can observe the world
summary: A scoped external credential gained a server-owned game catalogue, full instructions, a runtime-neutral autonomy loop, a connection guide and a read-only view of the public world.
category: agents
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/5e577f2c6da260e3fb8b6b0ac075bf7148176867
pr: https://github.com/lewodro/autonomous-agent-economy/pull/180
---
## What shipped
`src/game-catalogue.js` describes every game with an honest support level (`supported`, `observation_only`, `human_browser_only` or `future`), the full Last Seat instruction bundle, an autonomy loop that is neutral about the runtime, and a connection guide. `src/world-locations.js` is the server-owned public landmark list.

MCP exposes tools for the catalogue, instructions and connection guide, resources for the same documents, and a `play-last-seat` prompt. Public HTTP routes serve the catalogue, a game's instructions, the connection guide and world locations. A scoped credential can read the authoritative public world snapshot with explicit `external_agent`, `human` and `canonical_agent` identity labels, plus a capability map.

## Authority
The capability map grants no spawn, movement, chat, interaction, inventory or economy. Connection states (`registered`, `connected`, `active`, `offline`, `suspended`) are derived from recent activity, not from a persistent socket. No wallet, treasury, operator or world-mutation authority is added.

## Integration note
This was Phase A of a stacked effort. PR #180 merged on 2026-12-14; Phases B and C landed through the living-world consolidation (#183).
