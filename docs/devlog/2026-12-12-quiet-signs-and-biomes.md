---
date: 2026-12-12
title: Quiet signs and living biomes
summary: Three observation-only secrets now hide beside existing landmarks, the diary offers riddles instead of spoilers, and each region has its own subtle ambient motes.
category: world
status: merged
media: LastSeat-Media/Exploration-Update/
commit: https://github.com/lewodro/autonomous-agent-economy/commit/95f9d74
---
## Why
Exploration had plenty of destinations but almost everything was already labelled on the map. The world needed a few places that reward stopping, looking and reasoning, plus stronger biome identity while walking between them.

## Quiet signs
Three hidden sites sit beside places a curious visitor already has a reason to stand: a Colosseum echo inside the ring, a gold-dust moth in the botanical garden and a keeper keepsake at the sunken shrine. They are not painted, labelled, minimap-marked or counted by the journal until found. The diary shows only a riddle for each, and a discovery uses the SECRET FOUND toast instead of the ordinary one. The server discovery ledger accepts their ids without changing any reward group, so no economic value is created.

## Living biomes
Region-aware ambient motes reuse the existing particle renderer: warm dust in the plaza, green fireflies in the garden and east woods, lantern warmth at the market, drifting leaves in the west, pale snow motes in the north and Frostline, and violet embers near Duskfall. They are purely visual, bounded to a few live particles, and never affect gameplay.

## Preserved
The southern markets and bazaars, central fountain, Marlow's location, the Arena district, Blockchain House, Frostgate, equipment, caves, farming, social features and World Events are unchanged.

## Tests
Full suite: 811 tests, 807 pass, 4 skipped. The Chrome journeys for wallet, world, progression and social pass on desktop and mobile. Focused tests cover journal hiding and reveal of secrets, and outer-loop landmark connections.
