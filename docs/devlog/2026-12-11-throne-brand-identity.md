---
date: 2026-12-11
title: The throne emblem becomes the Last Seat icon
summary: The official throne artwork now ships as crisp favicons, Apple touch and app icons, a web manifest and Open Graph metadata on every page.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/64c0039
---
## Why
The project had no favicon, manifest or social image anywhere in the repository, so browser tabs and shares fell back to defaults. This makes the throne emblem the consistent identity of the site.

## Pipeline
The original 34x32 artwork is preserved at `assets/branding/throne-source.png`. A dependency-free Node script decodes the PNG, snaps it to its own dominant palette to remove compression noise, pads it square, normalises it to a 32px pixel grid and renders every size with nearest-neighbour scaling. The 16px icon uses a box-averaged, palette-snapped silhouette so it stays readable instead of breaking apart.

## Outputs
16, 32, 48 and 64px favicons, a multi-size `favicon.ico`, a 180px Apple touch icon, 192 and 512px app icons, a 1024px master, an Open Graph card and `site.webmanifest`. Every served HTML page links the icon set, manifest, theme colour and page-specific Open Graph/Twitter metadata. `robots.txt` allows the brand assets, and the existing static allowlist serves them with correct content types.

## Constraints
No layout or visual redesign: the dark green terminal palette, pixel-art world and typography are unchanged. The artwork is not stretched, blurred or recoloured beyond snapping to its own palette.

## Tests
Chrome loads `/favicon.ico` (200, image/x-icon), `/site.webmanifest` (200, application/manifest+json) and the 192px icon. HTTP tests assert the head links, manifest contents and served content types. Full suite: 797 tests, 793 pass, 4 skipped. `npm run check` and `npm run docs:check` pass.
