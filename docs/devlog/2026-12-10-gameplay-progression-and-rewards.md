---
date: 2026-12-10
title: Season progression, verified activity and a rewards panel
summary: Signed-in players get daily and weekly objectives, achievement badges, bounded active-play records, Survival scouting records and leaderboards, plus a rewards panel that only shows backend-supported campaign values.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/112b2e4
---
## Why
Playing for a longer session had little to show for it. Trophies and the journal covered exploration, but there was no durable record of genuine participation, competitive results or progression that a later developer-sponsored reward campaign could read. This adds that record without touching credits, treasury or payouts.

## Backend
A new account-scoped `GameplayProgress` document lives beside the farm and economy state and contains no credits, inventory, treasury, signing or payout fields. It tracks daily and weekly objectives, achievements, bounded history, hashed leaderboard references and Survival scouting settlement from the server's own retained match history. Shared Tic-Tac-Toe results and NPC rivalry deltas are recorded from authoritative events.

Active seconds are a bounded heartbeat: a report needs real input, can claim at most 30 seconds, is rate-limited against wall-clock time so multiple tabs cannot double-claim, and stops at 2 hours per UTC day and 10 hours per week.

## Frontend
The world menu gains Season & rewards, the Diary opens with a season section, the HUD shows a season chip for signed-in players, and the account dialog shows campaigns and claimed promotional inference credits. Guests see honest local-only copy. Arena scouting still works locally for guests and additionally syncs picks for signed-in accounts.

## Economy
Rewards are read-only. The panel displays the public grind campaign rules, the account's promotional inference credits and grant history, and farm-based eligibility as returned by the server. Nothing in the browser can grant credits or decide eligibility.

## Tests
`node --test test/gameplay-progress.test.js` covers objectives and resets, anti-AFK caps, achievements, scouting settlement, table de-duplication, leaderboards and restart persistence. `test/world-http.test.js` covers guest and signed-in progress, active reports, leaderboards, rewards and scouting routes. Full suite: 741 tests, 737 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass. The Chrome browser journeys for wallet, world and progression pass on desktop and mobile emulation.

## Known issues
The browser journey suite is occasionally flaky under headless Chrome; an unrelated Compound lobby wait and a Runtime.evaluate timeout each failed once and passed on rerun.
