---
date: 2026-12-25
title: First-open landing, guest or Google entry and a visible devlog
summary: The root page becomes a 3D-era landing with an explicit Continue with Google or Continue as guest choice, the old pixel arena moves to the classic compatibility route, and the build log gets a current hero, /devlog alias and cleaned-up statuses.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/7368a06b
pr: https://github.com/lewodro/autonomous-agent-economy/pull/220
category: world
status: open-pr
---
## Why
The domain root still served the world page while an orphaned pre-3D pixel arena lived at `/home`. A first-time visitor had no clear explanation of Aftergrowth, no single "create account or continue as guest" choice, and an old pixel throne as the social card. Meanwhile the build log was accurate in data but buried under System and its static copy still claimed no 3D renderer existed.

## First-open entry
- `/` now serves a new landing page: 3D Aftergrowth hero, cave/city gallery, honest economy strip, X share link and a first-open **Enter Last Seat** card.
- The card offers **Continue with Google** (Clerk when `CLERK_PUBLISHABLE_KEY` is configured) and **Continue as guest** (browser-scoped temporary account). Without Clerk, Google is disabled with an honest note and guest play remains complete.
- The choice is remembered in `lastseat-entry-v1`; `/world?enter=guest` or `/world?enter=account` opens the shared world without a second blocking character dialog. Direct `/world` links keep the existing in-game character/account dialog and Google linking.
- Legacy root links still work: `/?view=map` and `/?view=city` open the world, and `/?match=` / `/?watch=` open the preserved `classic.html` pixel-arena page.
- `/post/` gets a `/devlog` alias. The devlog hero, copy, stats and gallery are updated to the shipped Aftergrowth/cave/agents era; recent milestones have real category/status badges.

## Launch assets
- New 1200x630 OG/Twitter card based on the 3D city and first-person cave capture; landing and devlog metadata now say **Last Seat · Aftergrowth**.
- Landing images are real current captures (`assets/landing/`), served from the same immutable asset path set.
- Cave page branding now links Last Seat → `/world` instead of the old Arena label; the world footer and landing carry an X share intent to `lastseat.ing`.

## Verification
- `npm run build` (Rust + web + devlog), `npm run typecheck`, `npm run check`, `npm run docs:check`, `npm run devlog:check`, `npm run release:check`.
- `node --test` full suite, including updated `world-http`, `world-farm-http`, `public-host`, `deployment-artifacts` and `public-economy-copy` contracts.
- New `npm run test:browser:landing`: headless Chrome opens `/`, verifies the auth/guest card and X/OG metadata, clicks Continue as guest, confirms `/world` opens without the character dialog, verifies `/devlog/` renders 121 current entries with no stale 3D copy, and checks the 390x844 mobile landing for overflow.
- Existing `test:browser:world:ci`, cave and mobile journeys confirm the world is unchanged for direct links.
