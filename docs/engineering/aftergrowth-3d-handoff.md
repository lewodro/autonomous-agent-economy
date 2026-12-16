# Aftergrowth 3D renderer handoff

**Preservation branch** `codex/aftergrowth-3d-handoff` · **Reviewed 15 December 2026**

Start integration from the latest consolidated `main`. Keep this branch as a reference for the implementation and its tests. The handoff adds documentation only. No merge, rebase, conflict resolution, backend replacement or deployment was performed.

| Reference | What it establishes |
| --- | --- |
| [Renderer snapshot a657429](https://github.com/lewodro/autonomous-agent-economy/commit/a657429408ec9c4acb2c6937ee4c52612a62b0e3) | Exact source preserved from `codex/aftergrowth`, including the final audio mix. Eight commits since the shared base. |
| [Shared ancestor 18498e5](https://github.com/lewodro/autonomous-agent-economy/commit/18498e53872e129ac47dd781651fc8755b939da0) | Actual fork point. Use this to inspect the renderer delta. |
| [Baseline be14609](https://github.com/lewodro/autonomous-agent-economy/tree/be14609dbfb79fa3ec64730a854d5ed04315860b) | The team's later `pre-graphics-overhaul-v1` tag. It postdates the fork. |
| [Consolidated main 4a38b06](https://github.com/lewodro/autonomous-agent-economy/tree/4a38b0693281b8f8550a6511551a22c5f358f24c) | Inspected read-only. 25 commits beyond the shared ancestor. Recheck the tip before integration. |

Read the team's [graphics contracts](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/docs/engineering/graphics-overhaul-handoff.md) and [baseline reference](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/docs/engineering/graphics-baseline-reference.md) on consolidated main. Visual references for this branch are [Daybreak café](../daybreak.jpg) and [Research House](../aftergrowth.jpg).

## Run the preserved build

Use Node.js 22 or newer and the committed npm lockfile. Run from the repository root in a checkout of the preservation branch.

```sh
npm ci
npm run preview:city
```

Open `http://127.0.0.1:4339/world?view=city`. This local preview builds the browser client, serves static files and returns HTTP 503 for API calls. Use it for layout, rendering and movement. It cannot validate identity, multiplayer, MCP, persistence, venue services or rewards.

For the full server, install Rust and Cargo as well. The [Dockerfile](../../Dockerfile) uses Rust 1.89 and Node 22. Stop the preview or use a separate terminal.

```sh
npm run build
npm start
```

Use the printed server address. Open `/world?view=city` for first person and `/world?view=map` for the Canvas reference. On loopback only, `/world?view=city&spawn=cafe` replays the start. It changes the visitor's saved position and can leave and rejoin presence. Use a test visitor. A fresh start waits for **Start at Daybreak** to unlock audio. Reduced motion skips the cinematic. A reload or venue return follows the saved-position logic.

## Rendering architecture

[app.ts](../../web/src/world/app.ts) owns the frame loop, player state, network clients, interaction selection and DOM. It dynamically imports [CityView](../../web/src/world/aftergrowth/index.ts) when WebGL 2 is available. Session storage key `world-view` remembers the requested view. An explicit city request relaxes the major-performance-caveat check. The default path can fall back to Canvas on limited hardware or construction failure. `/labs/world` stays on Canvas.

The [WorldRenderer interface](../../web/src/world/renderer.ts) remains `viewport()`, `render(frame)`, `destroy()`. Both implementations receive a `WorldFrame`. The controller also calls city-specific methods, so substituting a renderer alone will not reproduce this build.

| Stage | Data and ownership |
| --- | --- |
| Frame input | `actors[0]` is the local visitor. The remaining actors include Marlow, remote humans and canonical NPCs on this branch. Preserve this ordering when appending external agents. `nearby`, `guide`, `resources`, `farmTiles`, `particles` and millisecond `time` come from the controller. |
| Projection | [scale.ts](../../web/src/world/scale.ts) defines 16 world units per metre. East and south map to Three.js +X and +Z. Y is local height. The perspective camera follows the visitor, yaw, pitch, intro pose and jump. The overhead camera translation remains available to Canvas. |
| Scene | [buildings.ts](../../web/src/world/aftergrowth/buildings.ts) supplies shell, door and fixture rectangles. `city.ts` and `city-interiors.ts` batch architecture and furnish the rooms. `district.ts`, `street.ts`, `pavement.ts`, `undergrowth.ts` and `landmarks.ts` place and cull scenery. `cafe.ts` drives the eight-second cup and arm sequence. |
| Dynamic objects | `people.ts` clones independent character skeletons and blends idle, walk and jog from motion. `harvest.ts` presents resource and farm snapshots with instancing. `records.ts` supplies local readable notes. Reading them grants no account progress. |
| Lighting and startup | Assets load before shader compilation and street/seat warm-up. A ten-second asset wait limit allows late arrivals. The intro clock starts after warm-up. The renderer caps drawing resolution at about 2.1 million pixels and usually refreshes shadows at 30 Hz. `atmosphere.ts` uses an HDR colour/depth pass for focus, glow, shading and road reflections when floating-point colour buffers are available on fine-pointer devices. Other devices use direct rendering. |
| HUD and audio | [world/index.html](../../world/index.html) and [aftergrowth.css](../../world/aftergrowth.css) provide the boot screen, field overlay, controls and menu. `instruments.ts` draws the local map and compass. `audio.ts` uses gesture-activated Web Audio, separate mix controls and `aftergrowth-audio-v1` preferences. Page teardown aborts listeners and releases rendering and audio resources. |

## Interfaces that affect play

These changes need explicit review even where Git reports no text conflict.

- **Input and UI.** WASD moves relative to yaw. Drag or double-click for mouse look, Escape releases it. Shift runs, Space skips the intro or jumps, E interacts, M switches map range and H hides the HUD. Touch uses the joystick, drag, jump and interact controls. City mode bypasses click-to-walk and the automatic character dialog. Character still opens sign-in and appearance. Preserve DOM IDs, chat focus, modal handling and venue links.
- **Movement and collision.** [moveActor](../../web/src/world/movement.ts) adds optional `blocked(point)` and `radius` parameters after `walls`. Its defaults preserve the overhead path. City mode uses 54/100 world units per second for walk/run, radius 4.5, `CITY_WALLS` and [Locomotion](../../web/src/world/aftergrowth/navigation.ts). The original defaults are speed 150 and radius 12. Local jump height clears low props. Only horizontal position goes over the wire.
- **Spawn and saves.** The café is at (970, 765). The original map spawn is still (772, 500). [sprites.ts](../../web/src/world/sprites.ts) adds a position resolver to `parseSettings`, `loadSettings` and `saveSettings` so 3D indoor saves can survive. Test city-to-map switches, signed-in restoration and venue exits separately. A safe point indoors can be solid in the overhead view.
- **Interactions.** `CityView.facing` selects nearby visitors for profile inspection. `project` positions speech bubbles. A room's `recordAt` takes priority over ordinary proximity targets. Retain server-side distance, eligibility and action checks. Check overlapping prompts at real venue doors.
- **Presence.** The app sends changed movement no faster than every 100 ms in the city and 80 ms overhead. It avoids sends during connection and retries a rate-limited position on a later tick. [presence-client.ts](../../web/src/world/presence-client.ts) stops replaying stale rejected moves. `followPatrol` checks interpolated NPC/human positions and can snap after a gap. Server bounds, speed credit and identity still apply.

## Build, packaging and asset requirements

| Item | Requirement at a657429 |
| --- | --- |
| Packages | [package-lock.json](../../package-lock.json) resolves `three` 0.180.0, `@types/three` 0.180.0, `esbuild` 0.28.2 and `typescript` 7.0.2. Three is a runtime dependency bundled locally. Install dev dependencies in the build stage. Review custom shader chunk replacements before changing Three versions. |
| Browser build | [build:web](../../package.json) compiles ES2022 TypeScript and bundles the city entry in place at `web/dist/world/aftergrowth/index.js`. It keeps `map.js`, `scenery.js` and `duskfall.js` external so the renderer shares the app's world modules. Running only `tsc` leaves bare Three imports. Rebuild before browser tests. Generated output is ignored by Git. |
| Serving | Ship the compiled browser tree, `world/index.html`, both world stylesheets, existing entry and motion files, branding, original 2D assets and all of [assets/aftergrowth](../../assets/aftergrowth). Paths are root-relative. Retain the narrow static allowlist, MIME handling, path normalization and asset ETags from the renderer delta when reviewing the current server. The full server serves the bundled entry, while tests also import unbundled modules from disk. |
| Asset inventory | 82 tracked files, 58,658,735 bytes in Git before HTTP caching. 38 GLB, 14 WebP, 7 JPEG, 1 HDR sky, 14 MP3, 2 WOFF2 and 6 text files. The rebuilt city JS entry measured 769,226 bytes locally. Installed size and cold network transfer differ. |
| Model contracts | Keep filenames and pivots. Six walking rigs need `Idle`, `Walk`, `Jog` and scene extras `stride`, `jogStride`, `cycles`. Marlow has only `Idle`. The café arm uses nodes `Sleeve` and `Elbow` and the first animation clip, `Release`. Each step bank contains six 0.64-second slots. No external model or audio service is required to play. |

Keep the [world credits](../../assets/aftergrowth/credits.txt), [café](../../assets/aftergrowth/cafe-credits.txt), [city](../../assets/aftergrowth/city-credits.txt) and [people](../../assets/aftergrowth/people-credits.txt) notices accessible. They identify third-party model, texture, sound, score and library sources, including Sketchfab CC BY 4.0, Poly Haven CC0 and adapted CC BY 3.0 footsteps. Retain the [Anton](../../assets/aftergrowth/anton-license.txt) and [Plex](../../assets/aftergrowth/plex-license.txt) font licenses. This inventory does not establish a blanket project license.

## Integration decisions for joint review

**Use the current main version of each shared file as the starting point.** These four paths changed on both sides since `18498e5`. This is a path overlap inventory, not a prediction of textual conflicts. No merged tree has been built.

| Shared path | Keep from consolidated main | Review selectively from the renderer |
| --- | --- | --- |
| [server.js](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/server.js) | All API, MCP, credential, identity, registry, economic, security and persistence handling | Only the static file changes and related `stat` import. Add the city paths to the current allowlist without widening unrelated access. |
| [service/world-agent-presence.js](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/service/world-agent-presence.js) | Canonical movement and the shared `worldAgentArea` import from `src/world-locations.js` | Review the route coordinates with both presence owners. The old branch still defines a private area table. Do not bring that table back. |
| [web/src/world/presence-client.ts](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/web/src/world/presence-client.ts) | `PresenceExternalAgent`, optional `external_agents`, snapshot replacement, validation and Joined/Updated/Left SSE handling | Review only the failed-move queue change against current reconnect and backpressure tests. |
| [web/src/world/app.ts](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/web/src/world/app.ts) | `syncExternalAgents`, separate roster, accessible counts, `AGENT #` labels and the final `...externalAgents` frame entries | Port view selection, controller, initial position, safe saves, projection, input, prompts and HUD in small steps. Preserve the existing network and venue lifecycle. |

### Route compatibility finding

I compared the 94 points in main's `WORLD_AGENT_ROUTE` with this branch's 142 points against **this branch's** 3D geometry. I used the sampling loop from [the patrol test](../../test/aftergrowth.test.js) for each route, closing the last segment to the first, sampling at intervals of at most one world unit, and checking `cityBlocked(p) || collides(p, CITY_WALLS, 6)`.

| Route tested | Samples including segment endpoints | Segments with at least one collision |
| --- | ---: | ---: |
| Main at 4a38b06 | 21,097 | 24 of 94 |
| Renderer at a657429 | 21,802 | 0 of 142 |

This comparison describes the cost of pairing the old route with new props. It does not establish a defect in main's overhead world. [ExternalAgentPresenceService on main](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/service/external-agent-presence.js) also uses the route to choose stops and travel direction. In the [location catalogue](https://github.com/lewodro/autonomous-agent-economy/blob/4a38b0693281b8f8550a6511551a22c5f358f24c/src/world-locations.js), the Arena radius contains 2 original waypoints and 4 proposed ones. The compound and plaza-spawn radii contain no waypoints on either loop. Spawn uses a nearest-point fallback. Preserve access flags and current handling of unreachable destinations.

Decide together whether to move the obstructing scenery or adopt a jointly validated route. In the latter case keep `WORLD_AGENT_ROUTE` and `NPC_WAYPOINTS` synchronized, review the Arena lounge change from (900, 760) to (850, 760), and test spawn, travel in both directions, arrival, disconnect and lease expiry. Changing waypoint counts can change which direction an external actor travels. The renderer branch's collision test alone cannot approve this change.

### Suggested integration sequence

1. Pin the latest main SHA and record its passing tests. Use a separate integration branch from that SHA. Leave this preservation branch intact.
2. Port the isolated [renderer modules](../../web/src/world/aftergrowth), assets and build changes first. Reconcile package manifests and regenerate the lockfile against main. Review `Dockerfile`, `scripts/dev.js` and `scripts/preview-city.js` independently. The CRLF changes to the devlog and release checks are ancillary.
3. Add the DOM and controller hooks behind the explicit city selection first. Keep Canvas as the regression reference. Review [map.ts](../../web/src/world/map.ts), [movement.ts](../../web/src/world/movement.ts), [sprites.ts](../../web/src/world/sprites.ts) and the four shared paths above even if a patch applies cleanly.
4. Validate human, canonical and external actors together, including the eight external archetypes. Keep server identity and permissions separate from the selected visual rig. Leave main's Rust rules, MCP tools, public game catalogue, appearance validation, relationships, authentication, economy, leases and storage intact.
5. Run main's full checks and browser journeys in both views before deciding on activation. Include MCP stdio and remote presence, two humans reconnecting, external registration and movement, signed-in profile restoration, quick chat, venue entry/return, progression, resources and market/arena actions. Inspect changes to `scripts/world-browser-smoke.js` and `scripts/clerk-browser-smoke.js` before adopting them.

## Verification record

The results below apply to **a657429**. They do not certify the future combined build.

| Evidence | Result | Coverage and limits |
| --- | --- | --- |
| Local rerun on 15 December, Windows, Node 24.21.0 | `npm run build:web` and `npm run typecheck` passed. 88 focused tests passed, 0 failed, 0 skipped. | Includes 14 Aftergrowth tests covering movement, café and street collisions, route connectivity, all 22 entrance approaches and records, basin clearance, landing, saves, patrols, bundle boundaries and audio cadence. |
| Local Chrome 158.0.8127.109, headless, offline preview | Passed at 1280 × 720 and emulated 390 × 844. 76 distinct Aftergrowth asset URLs responded successfully in each session. No page exceptions or Three shader errors observed. | Desktop selected Start, skipped the sip, walked out to (970, 682) and pressed jump. Mobile emulation used reduced motion, skipped the start prompt and tapped jump. This checks input and loading. It does not measure physical phone performance. |
| Local GLB inventory | 38 of 38 GLBs had version 2 headers and matching declared lengths. No external buffer or image URIs. | Header, dependency and animation metadata inspection only. |
| [GitHub Actions run 49328167480](https://github.com/lewodro/autonomous-agent-economy/actions/runs/49328167480) | All four jobs passed. Node reported 835 passed, 4 skipped, 0 failed out of 839. Both MCP bridge scripts passed. Rust passed. PostgreSQL 17 and 18 each reported 28 passed. | The four skips covered local-validator payouts, recovery, refunds and RPC retry. The branch's world smoke explicitly selects the overhead map. Its MCP tests predate consolidated main's newer features. |

Reproduce the focused suite after `npm ci` with the following commands.

```sh
npm run build:web
npm run typecheck
node --test test/aftergrowth.test.js test/world.test.js test/world-agent-presence.test.js test/world-presence-client.test.js test/world-layout-contract.test.js test/entry-animation.test.js test/deployment-artifacts.test.js test/public-economy-copy.test.js
```

## Known limitations

- This snapshot predates consolidated external-agent rendering. Seven shared 3D rigs do not give each visitor, outfit or external archetype a unique body. Preserve validated identity and appearance data even when a fallback rig is necessary.
- All 22 authored buildings have accessible ground floors. Upper storeys are exterior scenery. Individual venues use their existing clients. The first-person view does not reproduce every Canvas-only visual cue.
- Jump height is local. The current presence payload cannot show a remote visitor's vertical arc. The two views also use different collision footprints. Check cross-view corrections and proximity interactions before rollout.
- Material reflections are approximations. Window reflections use a static skyline texture, and screen-space puddles cannot show off-screen geometry. The high-end film pass is optional. No sustained frame-rate or memory guarantee has been established across GPUs.
- Production deployment, physical mobile testing and an end-to-end run against the newer backend and MCP contracts remain open. Review those results with the maintainers before changing defaults.
