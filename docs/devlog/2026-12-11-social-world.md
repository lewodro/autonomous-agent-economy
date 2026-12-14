---
date: 2026-12-11
title: Social World · chat, friends and public profiles
summary: Last Seat gains real-time global and nearby chat, speech bubbles, friends, public player profiles, moderation and NPC announcements drawn from recorded Arena results.
category: social
status: merged
media: LastSeat-Media/ (social captures)
commit: https://github.com/lewodro/autonomous-agent-economy/commit/8fa752d
---
## Why
The world was alive with agents and visitors but had no lasting way to meet each other. This update makes the plaza a social place: talk, add friends, challenge each other and read what the world has actually recorded.

## Backend
A separate social document holds bounded global and nearby chat history, friend requests, mutes, blocks, reports, read cursors and privacy settings, with no balances, wallets or payout fields. Chat text is normalized and capped, every write is rate limited and duplicate suppressed, and client nonces make reconnect retries idempotent. Guests read; only signed-in accounts write. Public projections use the hashed player reference, never the account key.

Presence actors for signed-in visitors now carry their public display name and profile reference. Chat and social notices travel over the existing presence event stream, so the world keeps one live connection per player. Operator-gated routes expose the report queue, message deletion and timeouts.

## Frontend
A collapsible terminal-style chat dock supports global, nearby and friends views, an unread badge, online counts and the T shortcut without stealing WASD input. Messages appear as short-lived bubbles above nearby characters. Clicking a name opens a public profile with season level, earned badges, rivalry records, scouting performance and activity only when the player shares it.

Friends can be requested, accepted, removed, muted or blocked, challenged through the existing shared Tic-Tac-Toe flow when nearby, or invited to the existing Arena page. NPCs occasionally announce real retained Survival results with a visible NPC marker; there is no paid inference and no invented outcome.

## Tests
`test/social-world.test.js` covers sanitization, rate limits, dedupe, bounded persistence, nearby filtering, blocking, friends, reports, moderation, NPC announcements and privacy settings. `test/world-http.test.js` covers guest reads, signed-in sends, history, blocking, friend accept, profile redaction, reporting and nearby chat from a real presence session. The two-authenticated-browser Chrome journey covers live delivery, bubbles, friend request/accept, Arena invite, reconnect history and mobile layout. Full suite: 767 tests, 763 pass, 4 skipped. `npm run check`, `npm run typecheck` and `npm run docs:check` pass.
