---
date: 2026-12-14
title: Archive the renderer contracts for the graphics overhaul
summary: A focused visual handoff inventories the Canvas 2D renderer, draw order, coordinates, collision geometry, camera, sprite formats, appearance archetypes, UI, mobile behaviour, performance limits and the gameplay-to-graphics coupling map.
category: documentation
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/779628fd2fe1ed67b3287c6bda136f673539908a
pr: https://github.com/lewodro/autonomous-agent-economy/pull/188
media: LastSeat-Media/Pre-Graphics-Overhaul/
---
## What shipped
`docs/engineering/visual-archive-handoff.md` is the companion to the existing architecture handoff. It records what a new renderer must reproduce and what it must not absorb: authoritative positions, collision and navigation geometry, server-owned animation state, and the identity formats for humans, canonical NPCs and external agents.

## Why it matters
A renderer replacement can look correct and still break the world if it derives hitboxes from artwork, moves collision to fit a model, or lets an animation resolve a turn. The archive makes those couplings explicit while the pixel implementation still exists to compare against.

## Boundary
Documentation only: no runtime, visual, economic or production change, and no deployment.
