---
date: 2026-12-18
title: Explorable woodland groves behind the old gateways
summary: The Forest Clearing, Whispering Grove and Lantern Grove gateways now open onto three handcrafted Mediterranean woodland interiors with winding trails, secrets, ruins and instanced olive and cypress growth.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/8b361b0
category: world
status: merged
---
## Why
The Aftergrowth city was detailed, but the outer forest and grove gateways were still doorways into nothing. Three of those entrances now lead into real places to explore, with their own story, paths and hidden quiet signs.

## Places
- **Forest Clearing — the wayfarer's waystation.** A broken stone arch on a winding trail east of the sleeper bus opens onto a dry-stone courtyard with a raised cistern and copper spout, an abandoned canvas camp by the old tree, a cold fire ring and the Wayfarer's waystone.
- **Whispering Grove — the reclaimed olive cloister.** Six broken columns and lintels frame a dry well with a copper chime, boundary wall fragments, a pilgrim camp and the leaning Whisper stone.
- **Lantern Grove — the broken lantern chapel.** Five warm copper lantern posts follow the path to an apse with a cracked copper vault, a stone altar carrying the Keeper's lantern, camp remnants and terrace walls.

All three reuse the city's wall and ivy textures, procedural low-poly geometry and the existing pixel/Aftergrowth palette: weathered stone, muted olive foliage, dark cypress and copper. No new downloads, models or dependencies were added.

## Navigation and discovery
Winding stone trails connect each existing path to its clearing and pass around every solid ruin with generous clearance, on the ground and for the camera. Solid ruins, trunks and lantern posts join `CITY_WALLS`. The three new quiet signs are ordinary hidden `EXPLORATION_SITES`, so the existing diary riddles, interaction prompts, `SECRET FOUND` toast, discovery ledger and minimap reveal work unchanged. The HUD district label and local map now recognise the woodland areas.

The shared canonical/external agent route gains the two grove stops, and the public location catalogue lists Whispering Grove and Lantern Grove as observe-only exploration stops. The external-presence route test now heartbeats during the longer Arena walk, as a live owner process does.

## Performance
Olive, cypress and rubble geometry is instanced per area and culled by distance and the view frustum; masonry, paths, ivy and glow are merged into a handful of shared draw calls and the area groups dispose cleanly. There are no additional textures, GLB files or remote requests.

## Tests
New `test/aftergrowth-wilderness.test.js` covers area metadata and hidden sites, trail walkability under the 3D collision model, obstacle bounds and route clearance, discovery interaction range, and procedural/instanced asset rules. Full suite: 952 tests, 948 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass.
