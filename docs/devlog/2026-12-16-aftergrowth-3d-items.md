---
date: 2026-12-16
title: Real 3D items and a held-item rig in Aftergrowth
summary: The first-person city now draws procedural 3D swords, armor, potions and produce, rendered item previews in the hotbar, a camera-held item with use animation, and a refreshed terminal HUD.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/f9b282a
category: world
status: merged
---
## Why
The 3D city looked far better than the inherited 12x12 pixel item icons. Equipment, resources and the hotbar now share the same dimensional language as the world.

## Items
A new procedural item library builds low-poly Three.js models for every existing equipment id - wooden, iron, steel and frost swords, light armor and the health potion - plus wheat, carrot and pumpkin. Each model has real volume, tier-appropriate materials, trim, emissive accents and a declared held pose. Identifiers are unchanged, and no stats, inventory or economy rule is touched.

## Held item
The camera owns a view-model rig with walking bob, idle breathing and a short swing arc. Selecting a hotbar slot equips its model, and using a consumable swings it. Swapping or tearing down disposes the previous geometry and materials, so GPU memory stays bounded.

## Previews and HUD
Hotbar, resource and picker icons now come from rendered previews using one small offscreen WebGL context, with the original pixel icons as an automatic fallback. The preview cache is capped at 64 entries and each model is disposed after rendering. The first-person item HUD, picker, tooltip and character swatches were refined in the Aftergrowth terminal style while keeping every DOM id.

## Research stations
The Research House and Arena exhibits gained a physical competition station with framed glowing boards. Their readable terminals now link to the real Arena and Survival pages. Reading still grants no progress.

## Tests
New unit tests cover model coverage for every existing id, finite bounds, low-poly vertex budgets, zero shadow casting, disposal, unknown ids, held-item equip/swap/swing and teardown. Full suite: 901 tests, 897 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass; browser journeys run in GitHub CI.
