---
date: 2026-12-11
title: World Events · the Scout's Table championship
summary: Recurring community events with registration, live standings from verified Survival scouting, completed history, shareable result cards and reward evidence for the existing inference campaign.
category: social
status: merged
media: LastSeat-Media/ (world-events captures)
commit: https://github.com/lewodro/autonomous-agent-economy/commit/fc764db
---
## Why
The world needed a reason to gather beyond a single visit. World Events give players a recurring competition they can join together, watch the autonomous agents, and compare on a shared board.

## Events
A persistent weekly calendar always keeps one active event and the next upcoming one, with completed events retained for twelve weeks. Each event has a name, description, rules, UTC start and end times, explicit registration, a live countdown and phase announcements. The board lives in the existing world menu and the FIELD GUIDE sign; no new building was added.

## The Scout's Table
The first championship reuses the authoritative Survival scouting flow. A settled report already comes from the server's own retained match history with three picks and final placements. Event points are the placement score plus a winner-call and top-3 bonus. Only reports settled after registration and inside the active window count, and one account can score a given match once, so retries, restarts and multiple tabs cannot inflate standings.

## Social and rewards
Event opens and closes are announced once through Marlow in global chat, friends can invite each other to events, public profiles show event participation, and standings double as the event leaderboard. Completed results are exposed as read-only evidence for the existing developer-sponsored inference campaign; the event never grants credits, and there are no entry fees, betting, random cash prizes or SOL payouts.

## Shareability
Completed events render a result card with the player's real rank, points and winner calls, a copy button and an X share intent. The two-browser Chrome journey captures the event board, registered state and mobile layout alongside the existing Social World screenshots.

## Tests
`test/world-events.test.js` covers the weekly calendar, history, registration, duplicate-proof scoring, tiebreakers, privacy, persistence, reward evidence, profile summaries and phase announcements. `test/world-http.test.js` covers the public board, auth-gated registration, detail and eligibility routes. The Chrome journeys for wallet, world, progression and social pass with event registration, event invites, reconnect persistence, share card and mobile layout. Full suite: 794 tests, 790 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass.
