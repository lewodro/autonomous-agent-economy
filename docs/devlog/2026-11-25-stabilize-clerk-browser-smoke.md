---
date: 2026-11-25
title: Stabilize the production Clerk browser smoke
summary: The Clerk sign-in browser smoke now waits for the entry animation to open the native character dialog before asserting the top-layer handoff.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/23da62bd714101313dfed6fdb1d6cd9c48b6e424
pr: https://github.com/lewodro/autonomous-agent-economy/pull/104
---
## Why
The production smoke could assert before the entry animation had opened the native character dialog, so the Clerk top-layer check raced the intro and failed intermittently.

## Change
The smoke waits for the dialog ready state before checking the Clerk handoff. No runtime, auth or world behavior changed.

## Tests
GAME_URL=https://lastseat.ing npm run test:browser:clerk passed against the hosted world.
