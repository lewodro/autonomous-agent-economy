---
date: 2026-12-08
title: Recover presence and Arena persistence after a restart
summary: A restored profile re-anchors its presence instead of reappearing at a stale position, and Arena persistence conflicts no longer leave players missing from the world.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/ee2057df194b2d2e8aefa2c0e047ef8b32a1f7a3
pr: https://github.com/lewodro/autonomous-agent-economy/pull/138
---
## What shipped
#137 re-anchored presence when a saved profile restored a position, so a returning player is placed through the current presence rules rather than an old coordinate. #138 recovered Arena persistence conflicts and restored player presence after the conflict path ran.

## Why it matters
Durable state is only useful if the live world can recover from it. These are recovery fixes around the boundary between stored records and in-memory presence, not a new game feature.

## Boundary
Presence remains ephemeral by design. The durable record is the profile and Arena history; a player's live position is reconstructed, never treated as permanent storage.
