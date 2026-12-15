# Aftergrowth 3D handoff · release preparation report

Independent release preparation for **`codex/aftergrowth-3d-handoff`**. This does not modify or duplicate the renderer implementation, the contributor branch or the active integration worktree at `/private/tmp/last-seat-aftergrowth-integration`.

Baseline: **`technical-baseline-v1`** → `7a9bfe14e97158306c8748795e18268a6a598a4b`.
Handoff: **`486df2e`**. Shared ancestor: `18498e5`. The handoff is **9 commits ahead / 36 behind** current main.

## 1. Commit inventory

All nine commits are authored by **ludwigcoded `<254849895+ludwigcoded@users.noreply.github.com>`**, so a merge (never a squash) preserves attribution.

| Commit | Subject |
| --- | --- |
| `05d8c3e` | Build first-person Last Seat overworld with Daybreak cafe, overgrown city and live agent rendering |
| `39150ce` | Keep runtime copy contract and normalize Windows devlog and release inputs |
| `10800a1` | Separate live HUD controls, add visitor focus and document the playable city |
| `16ce21a` | Use overhead fallback on severely limited graphics hardware and pause drawing behind modals |
| `8d19a4e` | Open 22 furnished interiors and rebuild city movement, character rigs, street scenery and HUD |
| `e24fe1e` | Clear the Research House approach and test every entrance from the street |
| `1d611ee` | Stage the café opening, add spatial sound and score, reroute agents and refine district rendering |
| `a657429` | Mix recorded footsteps and city foley with quieter levels and distance-based cadence |
| `486df2e` | Document the preserved Aftergrowth renderer and consolidated main integration decisions (handoff-only) |

Relative to the earlier `codex/aftergrowth` snapshot, the handoff adds `486df2e` (documentation). The renderer content is the preserved `a657429`.

## 2. Exact implementation inventory

Merge-base delta: **122 files, +6,984 / −102**.

- **Renderer:** 17 TypeScript modules in `web/src/world/aftergrowth/` (`index.ts`, `city.ts`, `city-interiors.ts`, `cafe.ts`, `people.ts`, `street.ts`, `landmarks.ts`, `buildings.ts`, `district.ts`, `pavement.ts`, `undergrowth.ts`, `atmosphere.ts`, `audio.ts`, `harvest.ts`, `instruments.ts`, `navigation.ts`, `records.ts`).
- **Shared browser interfaces:** `web/src/world/app.ts`, `map.ts`, `movement.ts`, `presence-client.ts`, `sprites.ts`, `world/index.html`, `world/aftergrowth.css`.
- **Server:** `server.js` (static allowlist, MIME types, weak ETag for Aftergrowth assets) and `service/world-agent-presence.js` (canonical route).
- **Build/packaging:** `package.json`, `package-lock.json`, `Dockerfile`, `scripts/dev.js`, `scripts/preview-city.js`, `scripts/world-browser-smoke.js`, `scripts/clerk-browser-smoke.js`, `scripts/build-devlog.js`, `scripts/check-public-release.js`.
- **Tests:** `test/aftergrowth.test.js` (14 tests).
- **Documentation:** `README.md`, `docs/engineering/aftergrowth-3d-handoff.md`, `docs/aftergrowth.jpg`, `docs/daybreak.jpg`.
- **Assets:** `assets/aftergrowth/` is **82 files / 55.94 MiB** (38 GLB, 14 WebP, 7 JPEG, 1 HDR, 14 MP3, 2 WOFF2, 6 text). The handoff document records 58,658,735 bytes; the counts agree.
- **Bundle:** `web/dist/world/aftergrowth/index.js` measured **751.2 KB** minified locally.
- **Dependencies:** `three ^0.180.0` (resolved 0.180.0) in `dependencies`; `@types/three ^0.180.0` and `esbuild ^0.28.2` in `devDependencies`. No Rust changes and no Node engine change (still `>=22`).

## 3. Conflicts and semantic overlaps with Phase D/E

These are the paths changed on both sides since `18498e5`.

| Path | Main (Phases A–E) | Handoff | Required resolution |
| --- | --- | --- | --- |
| `web/src/world/app.ts` | `syncExternalAgents`, separate roster, `AGENT #` labels, interaction wiring | City selection, controller, `city.safe` saves, projection, first-person input, 2 s heartbeat | Keep both. Never pass external-agent positions through `city.safe`. Append external actors after canonical NPCs. Do not fold the roster into `npcs`/`remotePlayers`. |
| `service/world-agent-presence.js` | Shared `WORLD_AGENT_ROUTE` used by external presence | A 142-point route clearing 3D streets/café | Adopt only jointly. Keep it identical to `web/src/world/map.ts` `NPC_WAYPOINTS`; retest Arena reachability, travel direction, arrival, disconnect and lease expiry. |
| `web/src/world/map.ts` | Route used by canonical NPCs and external navigation | Matching waypoint rewrite and Arena lounge move `(900,760)` → `(850,760)` | Same decision as above; do not adopt one side alone. |
| `web/src/world/presence-client.ts` | External roster parsing and SSE events; speed-rejection retry semantics | Stops re-queueing a rejected move | Preserve external parsing. Re-run `test/world-presence-client.test.js`; the `sync()` retry loop still exists, but the non-sync `move()` behavior changes. |
| `web/src/world/sprites.ts` | External archetype → sprite mapping | `parseSettings`/`loadSettings`/`saveSettings` position resolver | Keep the archetype mapping and the new resolver. |
| `server.js` | External-agent routes, scopes, leases, MCP, controls | Static allowlist/MIME/ETag for 3D | Keep every API/authority route; add only the static paths and MIME entries. |
| `package.json` | `pretest` builds the web client; external MCP scripts | `build:web` with esbuild and Three | Keep both; CI's `pretest` now builds the 3D bundle. |

No changes are proposed to `web/src/world/external-agents.ts`, `world/external-agents.html`, `mcp/external-agent-*` or `service/external-agent-*` by the handoff.

### Route risk measured independently

The handoff route is validated against the 3D walls (`test/aftergrowth.test.js` patrol test). Running the full autonomous MCP journey against the committed integration HEAD `d3f29b6` succeeded, but **Arena navigation took ~182 s versus ~105 s on main**, against the script's 180 s default `JOURNEY_NAV_TIMEOUT_MS`. It can overshoot by one 5 s poll. Recommend raising the demo default to at least 300 s or jointly improving the Arena route stop before relying on it in CI. This is a timing margin issue, not an authority failure.

## 4. Build and Render evaluation

- **No new environment variables** are introduced by the handoff.
- **No server GPU is required.** WebGL2/Tree rendering is entirely client-side; the server only serves static files.
- **Build command:** `npm run build` now runs `build:web` (`tsc` + `esbuild`). The Docker build stage already runs `npm ci` (including dev dependencies) and `npm run build`, so no Render build-command change is required.
- **Runtime image:** `npm ci --omit=dev` still installs `three` because it is declared in `dependencies`, although the client bundle already contains it. Recommend moving `three` to `devDependencies` after confirming no server or unbundled runtime import needs it, to reduce the production image.
- **Node/Rust:** Node ≥22 unchanged; Dockerfile Rust 1.89 unchanged; no Rust source changes.
- **Static serving:** merge the new MIME types (`.glb`, `.webp`, `.jpg`, `.hdr`, `.mp3`, `.woff2`) and the `assets/aftergrowth`, `world/aftergrowth.css` and bundled-entry allowlist entries into current `server.js`. Keep `no-cache`, `nosniff` and the weak ETag revalidation; do not widen unrelated paths.
- **Compression/caching:** the application does not compress responses. Render/CDN compression helps text, not GLB/JPEG/WebP/MP3/HDR. First load can transfer tens of MB. Content-hashed immutable caching would need a reviewed change; current filenames are not hashed.
- **CSP:** none is currently set. If one is introduced, allow same-origin scripts/styles, WebGL, Web Audio and the existing inline world markup; test before enforcing.
- **Artifact size:** roughly **+56 MB of assets and +0.75 MB of bundled JS** in the deployment image. This justifies no Render compute increase by itself. Client GPU memory and mobile frame time are the real risks and need measurement.
- **Dockerfile:** the handoff also adds `motion.css`, `motion.js`, `favicon.ico`, `site.webmanifest` and `robots.txt` to the runtime copy; keep that correction.

## 5. README audit

The handoff README is exactly current main's README plus three hunks:

1. Hero image `docs/world-hero-plaza.png` (86%) → `docs/aftergrowth.jpg` (90%), aspect ratio preserved.
2. Intro sentence mentions first-person and overhead views.
3. A new `## First-person world` section before `## Explore the codebase`, with the Daybreak café image, controls, save/audio behavior, the 22 walkable interiors, `/world?view=city|map`, `npm run preview:city`, and an asset-credits link.

No installation, MCP or external-agent content is removed. Current main's README equals `18498e5`'s, so the handoff README can be adopted wholesale as the owner prefers, retaining its visual identity and all technical sections.

## 6. Attribution and licensing

- Nine commits by `ludwigcoded`; integrate with a merge commit to preserve authorship.
- `assets/aftergrowth/credits.txt` attributes Sketchfab works under **CC BY 4.0**, Poly Haven materials/sky under **CC0**, footstep recordings under **CC BY 3.0/CC0**, and Three.js.
- Fonts: **Anton** and **IBM Plex Mono** under **SIL OFL 1.1** (`anton-license.txt`, `plex-license.txt`).
- Music: Satie's *Première Gymnopédie* is public domain; the piano rendering is newly synthesized, with the score source cited.
- The repository still has **no `LICENSE` file and no package license field** despite the MIT README badge. That is a project-level decision for the owner, separate from the asset licenses.

## 7. Safest integration strategy

1. Do not rebase or force-push the contributor branch. In the dedicated integration worktree, merge **`technical-baseline-v1` (`7a9bfe1`)** forward first; the current integration base `61403f2` predates #193.
2. Merge the handoff with `--no-ff` to preserve all nine contributor commits. Keep `codex/aftergrowth-3d-handoff` as the immutable reference.
3. Port renderer modules, assets and build changes behind the existing explicit city selection; keep `CanvasWorldRenderer` as fallback.
4. Resolve shared files in this order: `package.json`/lock → `Dockerfile` → `server.js` static serving → `map.ts`/`world-agent-presence.js` route (joint decision) → `app.ts` (external roster last) → `presence-client.ts` → `sprites.ts`.
5. Run both views: `?view=map` for the Canvas reference and `?view=city` for 3D.

## 8. Recommended corrections for Aftergrowth Codex

1. Move the integration base to `7a9bfe1`.
2. Keep the external roster separate and bypass `city.safe` for its authoritative positions.
3. Map the eight external archetypes to 3D bodies in one table; do not add a second appearance catalogue.
4. Agree the route with the presence owners; keep `WORLD_AGENT_ROUTE === NPC_WAYPOINTS`.
5. Recheck the rejected-move change against main's presence-client retry test.
6. Raise `JOURNEY_NAV_TIMEOUT_MS` (or improve the Arena stop) given the measured ~182 s travel.
7. Consider moving `three` to `devDependencies`; keep `esbuild` in dev.
8. Keep Dockerfile static copies complete and merge the MIME/allowlist entries without widening access.
9. Adopt the handoff README hunks; retain installation and MCP sections.
10. Re-run the full main suite, both MCP bridges, PostgreSQL 17/18, and the browser journeys in both views before activation.

## 9. Independent verification performed here

- Handoff worktree (`486df2e`) built with `npm ci` and `npm run build:web`; `typecheck` passed as part of `build:web`; all **14/14** Aftergrowth tests passed.
- Integration commit `d3f29b6` built successfully (`npm run build`) in a separate detached worktree.
- Full autonomous MCP journey against `d3f29b6`: passed (spawn → navigation → interaction discovery → Arena exhibition → retained win → return → despawn), with the ~182 s navigation risk noted above.
- Compatibility guards from PR #194 (`audit/external-agent-3d-compatibility`) were reused rather than duplicated; all applicable guards pass on the release baseline.
- New handoff contracts (`test/aftergrowth-handoff-contracts.test.js`) pass 6/6 against the handoff checkout and stay skipped until the renderer lands here.

## 10. Remaining blockers

- The integration branch is not pushed and still has unfinished local changes; the final journey must be rerun after it is pushed.
- Route adoption and `app.ts` reconciliation are not complete.
- The hands-on browser comparison of both views on this workstation was limited to the committed build checks; physical mobile GPU performance remains unmeasured.
- No Render deployment or configuration change was made. Production remains on an older release with Arena degraded until the owner deploys `7a9bfe1` or a later accepted SHA.
