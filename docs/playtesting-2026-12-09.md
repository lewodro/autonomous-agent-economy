# World playtesting · 2026-12-09

Real Chrome (CDP) at 1280×1000 desktop and 390/430 px mobile, against the local
authoritative server. The audit covered onboarding, movement, NPC interaction,
Rivalry RPS, the shared Tic-Tac-Toe table, Arena spectatorship and scouting,
Survival competition, Frostgate, the trophy diary, Blockchain House, the
research wing and account persistence.

## Measured health

- 60 fps on the world, Arena, Blockchain House, research wing and Frostgate
  (average 16.5 ms, p95 16.8 ms per frame).
- No uncaught page exceptions and no failed requests on initial loads.
- No horizontal page overflow at 390 or 430 px after the fixes below.
- Full suite: 688 tests, 684 pass, 4 skipped, 0 fail.

## Issues found and fixed

### Survival field clipped on phones

`.survival-field-wrap` combined `aspect-ratio: 3/2` with a mobile
`min-height: 280px`. The resulting automatic width was 420 px inside a 322 px
grid column, so the right side of the Arena canvas was clipped. The field now
has an explicit `width: 100%` and `min-width: 0`; the measured canvas is 320 px
inside a 322 px column at 390 px viewport width.

### Closed disclosure panels leaked onto the page

`.world-legend__grid` and `.world-menu__panel` set an explicit `display`, which
overrides the browser's closed-`details` hiding. The Directions panel was
therefore painted while closed, and its Close button extended past the viewport
on mobile. A `:not([open])` rule restores the disclosure behavior. With the
panel open, the sheet now measures 10–380 px inside a 390 px viewport.

### Scouting an eliminated agent

The match inspector offered `SCOUT` for agents that were already eliminated,
which is not a prediction. The button is now `ELIMINATED` and disabled. The
decision is a pure `scoutButtonState` function covered by tests.

### Stale browser-only copy

The Arena watchlist hint, watchlist status and rivalry notes still said the
records never leave the browser. They now state that guests stay local while
signed-in records follow the account.

### Broken Inference desk link

The Blockchain House and Treasury linked `/world/inference`, which returned
404 because the page is served at `/world/inference.html`. Both links now use
the working path. The route alias remains owned by the inference agent.

## Verified without change

- Character onboarding, plaza movement and camera, quest giver, NPC profile and
  thought, Rivalry RPS record updates, shared table practice flow, trophy case.
- Account profile: guest data migrated to the account, local caches cleared,
  reload restored watchlist, rivalry and preferences from the server.
- Survival archetypes over 24 matches: attacks 7.6–12.2, retreats 1.4–5.3,
  eliminations 0.42–2.08 and average placement 7.8–13.2 per strategy. Leader
  changes average 2.8 per match, so the new event is informative rather than
  spammy. Match length averaged 495 rounds (about 89 seconds).
- Research wing with 42 synthetic commitments: filters, paging, expansion,
  copyable hashes, genuine-only Solscan links and mobile layout.
