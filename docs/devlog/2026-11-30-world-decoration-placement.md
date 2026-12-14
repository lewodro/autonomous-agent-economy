---
date: 2026-11-30
title: Sit rocks and forest scenery in believable places
summary: Rock placement now shares tree and rock geometry with the renderer and collision masks, removing 44 canopy overlaps and 19 trunk intrusions while adding forest-floor scenery.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/48befae38de31bd8c53c581679def4e505f30aa5
pr: https://github.com/lewodro/autonomous-agent-economy/pull/109
---
## Root cause
canPlaceRock() only checked natural ground and the exploration-site radius. It ignored trees, bushes, farm and resource sites, camps, NPC routes, market props and other rocks, and the outer-ring generator seeded rocks near the same cluster centers as trees.

## Placement
Tree trunk, dense canopy and rock footprint geometry is exported from map.ts and reused by placement, rendering and collision, so the rules cannot drift. Rocks and smaller scenery are screened against paths, buildings, landmarks, farm and resource nodes, camps, market props, the NPC polyline, exploration sites, trunks, crowns, bushes and other rocks. Outer-ring rocks now sit outside each grove.

## Result
The baseline had 44 rocks under canopies and 19 inside trunks across 41 trees. The change leaves zero of each while keeping 163 rocks, 118 of them naturally near a tree, and the grass palette and terrain tint are untouched.
