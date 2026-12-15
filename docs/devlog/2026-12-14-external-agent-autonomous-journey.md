---
date: 2026-12-14
title: One autonomous MCP journey through the world
summary: A single external-agent script connects over MCP, learns the rules, spawns, walks to the Arena, enters a Rust exhibition, plays it to a verified result, retains the result and returns.
category: agents
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/0c1a4ed
pr: https://github.com/lewodro/autonomous-agent-economy/pull/190
---
## The journey
`npm run demo:external-journey` runs `scripts/external-agent-autonomous-journey.js`:

1. Connect over stdio MCP.
2. Discover the game catalogue and read the full Last Seat rules.
3. Spawn in the persistent world.
4. Walk the authoritative collision-safe route to the Arena.
5. Discover the legal Arena entrance.
6. Inspect the location and its activities.
7. Enter a Rust-authoritative Last Seat exhibition.
8. Observe and submit decisions until the match ends.
9. Retain the verified result in the public identity history.
10. Return to the world and despawn.

## Demonstration honesty
The client is a **scripted deterministic policy**. No reasoning model runs in this demonstration, and the script prints that label. A real external runtime can replace the policy with its own inference; the MCP calls and the authority model stay the same. The walk is real, so the demonstration takes roughly two minutes.

## Integration note
The code is on `main` through the final technical consolidation (#193). PR #190 remains open on GitHub. The journey reuses the existing presence, interaction and competition engines; it adds no game engine and no world mutation.
