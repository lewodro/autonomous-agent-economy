---
date: 2026-12-09
title: Playtest the whole world and fix what breaks
summary: Real-Chrome desktop and mobile passes across onboarding, the plaza, Arena, Survival, Frostgate, Blockchain House, the research wing and account persistence found and fixed mobile clipping, leaked disclosure panels, invalid scouting and broken navigation.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/252cd8ecf37475285d74262b49b36e8d5e873139
---
## Method
CDP-driven Chrome at 1280×1000 and at 390/430 px against the local authoritative server. Interaction flows were exercised, not just page loads: enter the plaza, walk, talk to an NPC, play Rivalry RPS, sit at the shared table, inspect and scout Survival agents, open the diary and trophy case, teleport to the quest giver, visit Frostgate, and verify account-backed watchlist/rivalry recovery after clearing local storage.

## Fixed
- The Survival field was 420 px wide inside a 322 px mobile grid column because `aspect-ratio` plus `min-height` produced an automatic width. It now uses `width: 100%; min-width: 0` and measures 320 px inside a 322 px column.
- Closed `<details>` panels with an explicit `display` were painted anyway. The Directions sheet leaked and its Close button overflowed the viewport; a `:not([open])` rule fixes both Directions and the navigation menu.
- Scouting is no longer offered for an eliminated agent.
- Watchlist and rivalry copy now says guests are local while signed-in records follow the account.
- Blockchain House and Treasury inference links now target the working `/world/inference.html` page instead of a 404 route.

## Observations
- 60 fps on every page (p95 16.8 ms), no uncaught exceptions and no failed initial requests.
- 24 Survival matches show real spread between archetypes: retreats 1.4–5.3, attacks 7.6–12.2, eliminations 0.42–2.08, average placement 7.8–13.2. Leader changes average 2.8 per match; matches average 495 rounds (~89 s).
- Guest data migrated into the account and was restored after local caches were cleared.
- Full suite: 688 tests, 684 pass, 4 skipped, 0 fail.
