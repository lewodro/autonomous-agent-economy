---
date: 2026-12-11
title: A central fountain spawn and a grander Arena
summary: The plaza fountain now anchors the world spawn at the centre of the plaza, the FIELD GUIDE sign and Marlow moved into the square, and the Arena became a detailed hall far to the east.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/364958a
---
## Why
The plaza is the first thing a visitor sees, but arrival happened in a corner, the guide sign sat out on the Bazaar road, and the Arena building crowded the square. Centering the fountain makes the plaza read like a proper world spawn, and pushing the Arena out gives the town room to breathe.

## World
The fountain footprint now sits at the exact centre of the plaza floor, with the visitor spawn just north of it. Trophy plinths, a bench and the NPC spawn grid were re-spaced so nothing overlaps the basin or crowds the arrival point. The gold FIELD GUIDE sign moved to the middle of the plaza, Marlow stands beside the square, and the intro copy and tour text point visitors at the new layout.

## Arena
The Arena moved from the plaza's east side to a 300 by 230 hall in the eastern expansions. It now has a bespoke pixel facade instead of the generic major-building block: a three-step plinth, crenellated towers with hanging banners, warm arrow slits, flanking braziers, a gold-trimmed portcullis arch and a tiled crown. The door landmark, minimap marker, first-steps tour and developer probes all follow the new location.

## Terrain
The garden-east farm anchor moved so plots stay at least 900 units from the new spawn. Two companion trees were authored so every farm and resource site still sits beside a canopy without crossing the canonical agent route.

## Tests
Full suite: 755 tests, 751 pass, 4 skipped. `npm run check` and `npm run docs:check` pass. The Chrome browser journeys for wallet, world and progression pass, including desktop and mobile layouts, the relocated Arena door and the updated garden walk probes.
