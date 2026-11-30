# Vendored ArcDirector core — provenance

This directory contains a **compiled subset of the ArcDirector TypeScript library only**.
It is not a copy of the ArcDirector example game (`game/`, `kindling/`) and no demo
marketplace, dungeon, combat scene, artwork, model weights or WASM binaries are included.

- Upstream: https://github.com/danielsig/ArcDirector
- Pinned commit: `fb974903bc79e055389d2f460044204aef4cbd6a`
- Version: `0.7.0` ("v0.7.0 with improved memory, LLM responsiveness, better context, and more.")
- Commit date: 2026-11-24
- Package: `arc-director` (workspace path `arc-director/`)
- License: MIT, Copyright (c) 2026 Daniel Sigurdsson. Full notices in `LICENSE` and
  `arc-director-LICENSE` (both byte-identical upstream MIT texts).
- Build performed outside Last Seat at that commit:
  `npm install --no-save --ignore-scripts typescript@6.0.3 @types/node@20.19.43`
  followed by `npx tsc -p tsconfig.json` in `arc-director/`.
- Only emitted `dist/**/*.js` (excluding `*.test.js` and `dist/scripts/`) was copied.
  Declaration files, source maps, tests and scripts were omitted deliberately.
- Dependencies: the core library declares no runtime dependencies. `@wllama/wllama`
  is an **optional peer dependency** used only by the browser/WebGPU provider; it is
  dynamically imported and is not installed or used by this integration.

Do not update this directory without re-recording the exact upstream commit, rebuilding
from that commit, and re-running the integration tests.
