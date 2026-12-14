---
date: 2026-11-25
title: Expand Frostgate into a climbable snow region
summary: Frostgate grew from a small snow room into a 3600x20000 second region with five elevation bands, a seven-roof village, five interiors and seven discoveries.
category: world
status: merged
media: LastSeat-Media/Pre-Graphics-Overhaul/screenshots/
commit: https://github.com/lewodro/autonomous-agent-economy/commit/6a72cbc05336ce2c37dbd79e8855c5d0641052ae
pr: https://github.com/lewodro/autonomous-agent-economy/pull/106
---
## World
The snow region expanded from 1920x3200 to 3600x20000 and is drawn through a 12-surface LRU cache of 600x1000 canvases instead of one oversized surface, keeping mobile Safari within bounds.

## Height
Five named elevation bands are separated by 28 ridges, with alternating west and east ramps, switchbacks, stairs and an ice bridge. The authored trail is about 82k world pixels, roughly a nine-minute climb at the standard walk speed, and discovery detours bring a full playthrough to about ten minutes.

## Village and discoveries
A compact village of seven roofs adds five enterable interiors: a hearth hall, cottage, lantern house, winter-supply shop and watch cabin, with lamplight and exact doorway returns. Seven Frostgate landmarks join the existing discovery journal and stay off the main-world minimap.

## Tests
TypeScript, the static check, 429 Node tests with 425 passing and 4 skipped, and the desktop and mobile browser CI journey all passed. No economy, combat, auth or main-world terrain rules changed.
