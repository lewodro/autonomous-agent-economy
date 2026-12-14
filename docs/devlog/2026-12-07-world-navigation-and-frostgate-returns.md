---
date: 2026-12-07
title: Fix world returns and refine Frostgate navigation
summary: Venue and region returns now restore a collision-checked safe position and facing instead of the entrance trigger, with Frostgate reloads preserving local state and navigation.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/1e394a88fb98b24ecf96ccbc154d7938028695c3
pr: https://github.com/lewodro/autonomous-agent-economy/pull/133
---
## Root cause
Entering an interior or separate region saved the player's current position inside the entrance trigger and returned with only a query flag. That flag merely suppressed the spawn reset, never restored a precise collision-checked spot or facing, and offered no re-entry protection. The server also returned a hardcoded return position, and separate pages exposed unrestricted return shortcuts.

## Return location
A new return-location module records region, origin region, entrance id, return URL, position, facing, timestamp and origin position. Safe return tries the exact origin, an outward nudge from the entrance, a spiral search and a collision-checked fallback, always re-checking collision before the player is placed.

## Frostgate
Frostgate reloads now preserve local state instead of resetting health and rebuilding mobs, and its page navigation no longer teleports visitors out. The world return-location tests and presence tests were updated with the change.
