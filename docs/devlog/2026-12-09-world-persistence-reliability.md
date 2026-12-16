---
date: 2026-12-09
title: Keep scheduled research and world persistence reliable
summary: A rejected farm tick no longer takes down scheduled research or the world persistence path.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/4fe115a94dd92fb454fb03ee84c6c6bead9b6209
pr: https://github.com/lewodro/autonomous-agent-economy/pull/144
---
## What shipped
The farm tick path now handles a rejected tick without breaking the scheduled research timer or the durable world write. The fix is about failure containment at a shared persistence boundary, not a change to crop rules.

## Why it matters
Background loops share the durable store with player actions. One rejected write must not become an unhandled rejection or a silent stop of unrelated scheduled work.
