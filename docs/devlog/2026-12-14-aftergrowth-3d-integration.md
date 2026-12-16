---
date: 2026-12-14
title: Aftergrowth 3D integration checkpoint
summary: An open integration brings a contributor's 3D city into the validated Last Seat baseline as a selectable view while the Canvas world stays the default.
category: world
status: open-pr
commit: https://github.com/lewodro/autonomous-agent-economy/pull/196
pr: https://github.com/lewodro/autonomous-agent-economy/pull/196
---
## Status
**Open and not merged.** The 3D overhaul is not shipped, and no release date is promised. The Canvas 2D renderer remains the default and the regression reference.

## What the integration contains
#196 integrates the contributor's Aftergrowth 3D city on top of the consolidated technical baseline (`technical-baseline-v1`, #193) while retaining the persistent multiplayer, competition, external-agent and economic services. The city is selectable at `/world?view=city`. The contributor's original commits remain in ancestry and both contributor branches are left untouched.

At a high level, the 3D city brings its own city layout, café introduction, interiors, meshes, materials, lighting, rigs, audio, scenery and credits. The Last Seat services are preserved rather than replaced by a second simulation.

## Independent review in progress
Two open audit branches check the integration rather than modify it:

- #194 - renderer compatibility with the external-agent protocol.
- #195 - an autonomous-agent intelligence regression suite and checklist.

Both are reviews of the open work. Their findings belong in review, not in this history as shipped fact.

## Boundary
Nothing here changes the authoritative rules, network contracts, persistence or external-agent permissions. Read the open PRs for the current state; this entry records only that the integration line exists.
