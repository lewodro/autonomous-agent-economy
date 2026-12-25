---
date: 2026-12-20
title: The keepers' round through the woodland groves
summary: Readable records, a connecting pilgrim road, positional woodland ambience, richer diary feedback and furnished camps turn the three groves into one explorable journey.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/7795d43
category: world
status: open-pr
---
## Why
The three woodland interiors had places to stand and secrets to find, but little to read, hear or follow between them. This layer gives the groves one shared story, a physical road and a quieter, more inhabited atmosphere without adding assets, dependencies or economy changes.

## The keepers' story
Nine readable fixtures now sit in the ruins, three per grove, using the existing record interaction:

- **Forest Clearing** - a re-nailed waymark, the waystation ledger ("Bus north took six. Kept the lamp on for the seventh.") and a cistern inscription.
- **Whispering Grove** - a waymark, the olive-press tally and the copper chime's six names for five keepers.
- **Lantern Grove** - a waymark, the chapel ledger and the keeper's meditation.

Each waymark points at another grove, so the round reads west to east and closes back at the waystation. Records are defined once in `woodland.ts`; the interaction table (`records.ts`) and the physical fixtures in `wilderness.ts` both read that list, so a record can never exist without its stand.

## Journey and camps
- A new pilgrim road leaves the Whispering Grove through a gap in its south boundary and joins the Lantern Grove trail, painted with the same ribbon builder and verified walkable at body radius.
- The canonical/external agent route now connects the two grove stops directly instead of backtracking to the loop: `(3152,1250) → (3152,1420) → (3210,1500) → (3180,1620) → (3090,1760)`. Browser `NPC_WAYPOINTS` and server `WORLD_AGENT_ROUTE` stay identical and clear every wall.
- Camps gained interiors: bedroll and pillow, banded chest, stool and work table with a bowl and candle, herb drying rack, hanging lamp and stacked baskets. The cloister gained an olive press; the chapel a pew and a copper bell frame.

## Ambience
`woodland.ts` describes an acoustic identity per grove (canopy wind, leaf rustle, whisper band, cistern water, copper chime, filter cutoff) and blends them by distance with `groveMixAt`. The audio engine folds that mix into its existing wind/water clips plus a two-second procedural noise buffer and a synthesised two-partial bell. No audio files were added; everything respects the existing ambience slider and mute.

## Diary and feedback
- Discovery entries now carry their riddle and payoff text, and the toast shows the first sentence of the discovery for secrets, staying up long enough to read.
- The Quiet Signs section shows the next unanswered riddle (`NEXT · ...`), and `quietSigns` reports progress for every unmarked site, not only the woodland ones.
- The three grove hints and discoveries were rewritten so each one leads to the next.

## Resource gathering investigation
The harvest renderer and gather interaction already work from any server `WorldResource`, so extending gathering to the groves needs no client change. The only change would be node data in `service/world-economy.js` (`RESOURCE_NODES`), which is authoritative economy content. Recommended for owner review: two common herb nodes (reward 1, long respawn) at the press and chapel garden. This branch does **not** change economy rules, rewards, spawn pools or production data.

## Performance
Records and camp furniture reuse the existing merged `Surfaces` batches (stone, copper, path, ivy, glow); no new draw-call families, textures or models. The audio bed adds one looping noise buffer and two filtered loops already decoded for the world. The connecting trail adds one painted ribbon.

## Tests
`test/aftergrowth-wilderness.test.js` now also covers: readable records with unique ids and walkable approaches, record/fixture parity, waymark continuity across all three groves, the ordered and closing pilgrim round, bounded positional ambience with silence outside the groves and no new samples, the connecting road joining both groves, and the diary's next-riddle helper. Full suite: 962 tests, 958 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass; a local headless-Chrome boot of the 3D city reaches ready with no console errors.
