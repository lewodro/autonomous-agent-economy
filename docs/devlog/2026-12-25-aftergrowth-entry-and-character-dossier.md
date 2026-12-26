---
date: 2026-12-25
title: Aftergrowth entry screen and character dossier
summary: A cinematic launch screen and a tabbed character dossier now gate world startup. The city renderer, Canvas fallback and multiplayer presence wait for an explicit entry choice.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/e7e98dc6b3a1e9a42079273de64514452f6030cc
category: world
status: open-pr
---
## Entry and character

- The launch screen keeps the existing Research House art, with desktop-only scene motion and a still for reduced motion, touch and Low graphics. It creates no WebGL context or multiplayer connection.
- **Play as Guest** keeps the existing browser-scoped identity. **Login / Sign Up** keeps Clerk; returning saved accounts show their name, level, XP and character portrait. Choosing guest from a saved account clears the world sign-in first.
- A fresh tab on a direct world URL sees the character menu first. A tab where entry was confirmed resumes on reload or venue return. Entry initializes one renderer, one presence join and the existing Canvas fallback. Gameplay input, timers, social requests and the frame loop stay off before confirmation.
- Six tabs: Overview, Inventory, Equipment, Progression, Achievements and Appearance. Desktop uses identity/loadout, tab content and statistics/combat columns; mobile uses a scrollable tab strip and bottom sheet. Equipment and hotbar actions use the existing server commands. Trophies stay separate from account achievements, and guests do not receive account progression.
- Launch settings persist quality (`lastseat-graphics-v1`) and shared city audio (`aftergrowth-audio-v1`). The cave reads the same quality preference. The in-game menu saves quality too. A `?quality=` link overrides the saved choice for that visit.

## Graphics and measurements

Low keeps its 650k pixel budget and Lambert path; it now requests the intended non-MSAA WebGL context instead of using the strict probe's anti-aliasing. Balanced keeps full lighting with a slower shadow refresh and more open fog. High keeps the existing film pass and improves already-generated mipmap filtering. No new models, textures or dependencies.

One local headless-Chrome sample at 1280×900, 1× DPR, reduced motion, isolated service. Before is main `9b331f8`; after is this branch. HTTP cache was cleared between quality runs; driver cache, actor counts and garbage collection were not controlled. JavaScript heap is CDP measurement, not total process/GPU memory. City timing starts at navigation before and at entry confirmation afterwards, so it is not a like-for-like speedup.

| Surface | FCP or city ready | JS heap | Draw calls | Mean / p95 interval |
| --- | --- | --- | --- | --- |
| Launch | 208 → 144 ms | 0.89 → 0.96 MB | none | — |
| Direct dossier before entry | — → 167 ms to click | 2.94 MB | 0 before | no frame loop |
| City Low | 2.87 → 2.33 s | 82.2 → 93.5 MB | 138 → 138 | 16.7 / 16.7 → 16.7 / 16.8 ms |
| City Balanced | 5.26 → 2.40 s | 69.0 → 60.7 MB | 138 → 136 | 19.1 / 33.4 → 16.8 / 16.8 ms |
| City High | 8.43 → 2.87 s | 90.1 → 95.0 MB | 139 → 139 | 18.5 / 33.3 → 23.8 / 50.0 ms |

Launch transfer was 1.46 MB before and 0.44 MB after (12 versus 12 recorded resources for launch; 14 before). Balanced is the desktop default; High's slower p95 in this sample needs a GPU smoke before recommending it broadly. These screenshots are from Chrome capture only; see `docs/screenshots/entry-character-ui/`.

## Checks

- `npm test`: 1018 tests, 1014 passed, 4 skipped. Includes the built web and Rust test path.
- `npm run test:browser:landing`: passes direct entry, rapid reactivation, guest continuation, returning account, settings, keyboard tabs, equipment/hotbar actions, mobile touch, and Canvas fallback. A local Clerk SDK fixture covers cancellation, rejected token, verification/adoption and registration; it does not test live OAuth.
- `npm run test:browser:cave:world`: passes desktop with extraction and death/respawn, and mobile extraction (death skipped via skip flag). `npm run test:browser:cave`: passes.
- Other browser smoke scripts were adapted for the entry gate but not all run locally.
