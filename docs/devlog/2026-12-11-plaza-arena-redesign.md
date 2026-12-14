---
date: 2026-12-11
title: A classical Arena district and a centred plaza
summary: The Arena became a detailed classical hall on the northern Frostgate road, the fountain moved to the plaza centre, Marlow stayed put, and the FIELD GUIDE gained a proper stone setting.
category: world
status: merged
media: LastSeat-Media/Plaza-Redesign/
commit: https://github.com/lewodro/autonomous-agent-economy/commit/b8e5a1a
---
## Why
The Arena was the least detailed major building and it consumed a large part of the plaza. Earlier work had not landed: PR #141 centred the plaza floor and added trophy decor, while the follow-up layout PR remained unmerged and conflicting. This change starts from current main and finishes the composition without moving Marlow, the bazaar or Frostgate.

## Arena
The Arena is now a classical competitive hall painted at its collision footprint: a stepped stone stylobate, six fluted columns with capitals and gold abaci, a triglyph entablature, a stepped pediment with a carved laurel and title, terracotta raking roof tiles with antefixes, a recessed bronze arch with a portcullis rhythm, crimson banners, flanking braziers, topiary cypresses and warm interior light. It reads as a venue rather than an oversized box.

## Northern district
The building moved from the central plaza to the east side of the Frostgate road's northern stretch, with a paved forecourt, a branch that meets the road without blocking it, framing woodland and a clear entrance approach. The door landmark, first-steps tour, minimap marker, directions, tutorial copy and browser probes all follow the new district.

## Plaza
The fountain sits at the exact centre of the plaza floor. Marlow keeps his established post north of it. Trophy plinths, the compass and NPC spawn points were re-spaced around the square, and the visitor spawn sits just north of the fountain for a clean first impression. The southern markets, Blockchain House, Frostgate and their paths are untouched.

## FIELD GUIDE
It keeps its location and all tutorial and event functionality, with a stepped stone plinth, iron brackets and laurel planters so it reads as built world furniture instead of a board on the grass.

## Tests
Full suite: 785 tests, 781 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass. The Chrome journeys for wallet, world, progression and social pass on desktop and mobile. Before and after captures are saved in `~/Desktop/LastSeat-Media/Plaza-Redesign`.
