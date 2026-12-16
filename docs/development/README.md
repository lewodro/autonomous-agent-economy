# Development history

This directory keeps the verified history of Last Seat in a form that outlives any one renderer. It is written for the transition from the pixel-art Canvas world to a full 3D presentation: the data must remain readable when the page that displays it is replaced.

## What is here

| File | Kind | Purpose |
| --- | --- | --- |
| [`DEVLOG.md`](DEVLOG.md) | Generated | Human-readable chronological history grouped into eras. Do not edit by hand. |
| [`timeline.json`](timeline.json) | Generated | Renderer-independent milestone data with dates, categories, statuses, references, media and full technical notes. |
| [`eras.json`](eras.json) | Hand-written | Era boundaries, titles and summaries, plus the clearly marked upcoming graphics chapter. |
| [`MEDIA-ARCHIVE.md`](MEDIA-ARCHIVE.md) | Hand-written | Provenance and representative examples for the local media archive outside Git. |
| [`media-archive.json`](media-archive.json) | Hand-written | Compact machine-readable index of the media sets. |
| [`UPCOMING-3D-OVERHAUL.md`](UPCOMING-3D-OVERHAUL.md) | Hand-written | Clearly marked, not-yet-shipped graphics chapter. |

## Source of truth

The per-shipment entries in [`docs/devlog/`](../devlog/) are the source of truth for individual milestones. `scripts/build-devlog.js` validates them and writes `post/devlog.json`, which the public `/post` page reads. `scripts/build-development-timeline.js` then groups those entries into the eras defined here and writes `timeline.json` and `DEVLOG.md`.

Nothing in this directory is a second hand-maintained timeline. If a milestone is wrong, fix its source entry and regenerate.

```bash
node scripts/build-devlog.js             # docs/devlog/*.md -> post/devlog.json
node scripts/build-development-timeline.js # + eras.json -> timeline.json, DEVLOG.md
node scripts/check-development-history.js  # validate dates, links, refs and media
```

`npm run devlog:timeline` and `npm run devlog:check` are the script aliases.

## Entry metadata

Each `docs/devlog/YYYY-MM-DD-short-title.md` starts with `key: value` front matter.

```md
---
date: 2026-12-14
title: External agents can observe the world
summary: One verifiable sentence.
category: agents
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/5e577f2
pr: https://github.com/lewodro/autonomous-agent-economy/pull/180
media: LastSeat-Media/Pre-Graphics-Overhaul/screenshots/
---
```

Required: `date` (`YYYY-MM-DD`), `title`, `summary`, `commit` (a repository commit or pull-request URL). Optional: `category`, `status`, `pr` (a pull-request URL) and `media` (a reference into the local media archive or an https URL). The body is the detailed note and supports short Markdown sections such as `## Why`, `## What shipped`, `## Boundaries`, `## Tests` and `## Integration note`.

## Categories

`foundation`, `arena`, `world`, `agents`, `social`, `markets`, `infrastructure`, `documentation`.

## Statuses

| Status | Means |
| --- | --- |
| `merged` | The code is on `main`. It does **not** by itself prove deployment. |
| `production-beta` | Merged and described as running on the hosted beta when the entry was written. |
| `experimental` | Merged, but bounded as an experiment or paper-only surface. |
| `open-pr` | Implemented in an outstanding pull request, not merged. |
| `local-verified` | Implemented and tested locally, not merged. |
| `planned` | Proposed work that does not exist yet. |
| `closed` | A pull request closed without its code merging under that PR. |

The current entries are overwhelmingly `merged`, with a few `experimental` paper or inference surfaces and one `production-beta` release. A merged entry is not a deployment record. The deployed commit is whatever the host reports at `/api/status`, and the current production boundaries are in [`docs/launch-readiness.md`](../launch-readiness.md).

## Honesty rules

These rules are the reason the history is useful:

- Do not invent dates, people, users, usage numbers, revenue, hackathon results or deployment status.
- Do not describe scripted simulation as model-driven reasoning.
- Do not describe policy adaptation as neural-network training unless the repository demonstrates it.
- Do not describe paper financial positions as real trading.
- A closed PR whose code is on `main` is recorded by its commit and explained in the body, not silently relabelled as merged.
- Media is referenced, never committed as large binaries.

## Updating the history

1. Add one entry for the meaningful PR or shipped change.
2. Use the real ship date and a commit or PR that exists.
3. Write the boundary or limitation in the body, not just the feature.
4. Regenerate `post/devlog.json`, `timeline.json` and `DEVLOG.md`.
5. Run `node scripts/check-development-history.js` and `npm run docs:check`.
