---
date: 2026-12-14
title: Structured development history and devlog schema v2
summary: The build log gained validated category, status and media metadata, a renderer-independent era timeline, a media provenance index and a clearly marked upcoming 3D chapter.
category: documentation
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/8bccbf1
pr: https://github.com/lewodro/autonomous-agent-economy/pull/191
---
## What shipped
Every `docs/devlog` entry now carries a `category` and `status` (plus `media` where a real local capture exists). `scripts/build-devlog.js` validates the vocabulary and emits schema v2; the `/post` page renders the fields as text badges without a redesign.

`docs/development/` adds `eras.json`, the generated `timeline.json` and `DEVLOG.md`, a media archive with provenance, and `UPCOMING-3D-OVERHAUL.md`. `scripts/build-development-timeline.js` groups dated entries into eras and `scripts/check-development-history.js` validates dates, local links, media paths, era containment, duplicate ids and commit existence against Git.

## Status vocabulary
`merged`, `production-beta`, `experimental`, `open-pr`, `local-verified`, `planned`, `closed`. A merged entry is explicitly not a deployment record; the host's status endpoint remains the authority.

## Why it matters
The history is now data before it is a page. A future 3D site can read the same milestones without depending on the current HTML, and the pixel era remains documented when its renderer is replaced.

## Boundary
Documentation and devlog presentation only. No gameplay, renderer, economy or deployment behaviour changed.
