# Graphics overhaul handoff

This document is for an engineer replacing or substantially upgrading Last Seat's visual presentation without changing authoritative gameplay. Read it together with [the frontend stack review](../frontend/frontend-stack.md), [the animation stack review](../frontend/animation-stack.md), [the world backend contract](../world-backend-contract.md), [the visual archive handoff](visual-archive-handoff.md), [the external-agent renderer contracts](../integrations/external-agent-renderer-contracts.md) and [the 3D integration compatibility checklist](3d-integration-compatibility.md).

The current renderer is a dependency-free Canvas 2D renderer. It is the working fallback and regression reference. Do not remove it until a replacement passes the same browser journeys.

## Current handoff baseline (2026-12-26)

Aftergrowth 3D (`web/src/world/aftergrowth/`) and the shared streamed 3D cave (`web/src/world/cave-3d.ts`) are merged on `main`. Pin the latest `main` commit before starting a branch; do not base graphics work on older `feat/aftergrowth-*`, `feat/cave-*`, or `feat/cyberpunk-hud` branches. Read this document together with [3D integration compatibility](3d-integration-compatibility.md), [Aftergrowth integration](aftergrowth-integration.md), [the entry/dossier devlog](../devlog/2026-12-25-aftergrowth-entry-and-character-dossier.md), and [the cyberpunk HUD devlog](../devlog/2026-12-25-cyberpunk-hud.md).

- **Entry gate:** `/` is the launch screen (Research House art, Play as Guest, Login / Sign Up, settings). `/world` and `/labs/world` wait for an explicit choice before starting anything. A confirmed tab (`sessionStorage.agent-world-entered`) resumes on reload. `initializeRenderer()` in `app.ts` creates the single renderer/keyboard/touch seam only after `enterWorld()` confirms entry, so no WebGL context, audio, presence join, game timer or frame loop may run while the launch/character dialog is open. Keep that gate when changing the landing or dossier.
- **First-person HUD v3:** `world/aftergrowth.css` owns the compact survival layout (vitals bottom-left, hotbar bottom-centre, COMMS bottom-right, minimap top-right, account rail top-left, single contextual prompt). Keep every DOM id and the overhead/legacy Canvas layout intact.
- **Single renderer seam:** the world has one frame loop and one shared renderer (`CityView` for first person, `CanvasWorldRenderer` for fallback, both `WorldRenderer`). The cave reuses `Cave3D`; do not add a second engine, loop, presence client or gameplay state.
- **Avatars and assets:** `web/src/world/visitor-sprites.ts` is the single visitor preset list (`VISITOR_SPRITES`), and `sprites.ts` derives `AVATARS` from it. `npm run assets:check` enforces the five approved visitor avatars and transparency rules; update `assets/avatars/index.json` and the validator expectations together if presets ever change.
- **Verification:** `npm run build`, `npm test`, `npm run typecheck`, `npm run docs:check`, `npm run check`, `npm run assets:check`, `npm run test:browser:landing`, `npm run test:browser:world:ci`, `npm run test:browser:cave:world`, and `node scripts/aftergrowth-browser-smoke.js`. Capture comparison media outside Git and never commit promo/social material or local `AGENTS.md` files.

## Architecture map

### Frontend entry points

| Entry | Path | Notes |
| --- | --- | --- |
| World client | `web/src/world/app.ts` → `world/index.html` | Main loop, UI wiring, presence, input, camera, render call. |
| World renderer | `web/src/world/renderer.ts` | `CanvasWorldRenderer`, `WorldFrame`, `WorldRenderer`, `drawActorSprite`, `grassTone`. |
| Arena/lobby | `web/src/world/lobby.ts`, `web/src/world/survival.ts`, `web/src/world/table.ts`, `web/src/world/duel.ts` | Shared Arena, Survival, free table and duel presentation. |
| External-agent dashboard | `web/src/world/external-agents.ts` → `world/external-agents.html` | Registration, appearance selector, credentials, presence controls, league. |
| Blockchain House / markets | `web/src/world/blockchain-house*.ts`, `web/src/world/market-research.ts`, `web/src/world/research-wing*.ts` | Read-only research and agent-market presentation. |
| Compile target | `web/tsconfig.json` → `web/dist/` | `web/dist` is gitignored; `npm run build` or `npx tsc -p web/tsconfig.json` regenerates it. |

### Rendering files and modules

- `web/src/world/renderer.ts` - all Canvas painting: terrain, buildings, props, actors, particles, overlays, minimap-adjacent world drawing. `CanvasWorldRenderer` implements `WorldRenderer` and receives `WorldFrame` every animation frame.
- `web/src/world/sprites.ts` - `SPRITES` sprite definitions and sheet metadata. Actors reference a `spriteId`.
- `web/src/world/appearance.ts` - human visitor appearance parsing/validation (`parseAppearance`).
- `web/src/world/agent-appearance.ts` - browser mirror of the eight external-agent archetypes.
- `web/src/world/agent-appearance-art.ts` - `drawAgentPortrait` for dashboard/profile portraits.
- `web/src/world/minimap.ts` - minimap projection and drawing.
- `web/src/world/discovery-reveal.ts`, `web/src/world/snow.ts`, `web/src/world/companion.ts`, `web/src/world/trophy-art.ts`, `web/src/world/equipment-art.ts`, `web/src/world/cave-art.ts`, `web/src/world/duskfall-art.ts` - focused visual layers.
- `web/src/world/scenery.ts` / `scenery-art.ts`, `road-art.ts`, `blockchain-house-art.ts`, `research-wing-art.ts` - authored environment art data and painting.

### Asset directories

| Directory | Contents |
| --- | --- |
| `assets/agents/` | 20 canonical agent sprite sheets (`01-founder.png` … `20-wild-card.png`). |
| `assets/sprites-agent/`, `assets/spritesheets/` | World sprite sheets and animation frames referenced by `SPRITES`. |
| `assets/avatars/` | Visitor avatar sheets. |
| `assets/aae_avatar_kit/` | Layered human avatar kit plus `avatar-manifest.json`. |
| `assets/branding/` | Throne emblem, favicons, social images. |
| `docs/world-hero-plaza.png` | README hero image (`86%` width, aspect preserved). |

### Sprite and animation definitions

- `web/src/world/sprites.ts` owns `SPRITES`; `renderer.ts` resolves `spriteId` through `SPRITES` and draws frames with `drawActorSprite`.
- `WorldActor.movementState` is `idle | walking`; `WorldActor.facing` is `down | up | left | right` (`web/src/world/model.ts`).
- `WorldActor.activityState` is presentation-only (`idle`, `wander`, `walk_to_arena`, `inside_arena`, `talking`, …). It must never be read by authoritative rules.
- External-agent animation state is server-owned (`animation_state: idle | walk`) and arrives in presence snapshots.

### World layout definitions

- `web/src/world/map.ts` - single source for the map: `MAP` bounds and spawn, `WORLD_BOUNDS`, `CORE_BOUNDS`, `OUTER_LOOP`, `ZONES`, `PLAZA_FLOOR`, `FOUNTAIN`, `BUILDINGS`, `COLOSSEUM_FOOTPRINT`, `COLOSSEUM_WALLS`, `TERRAIN_AREAS`, `PATHS`, `TREES`, `BUSHES`, `ROCKS`, `GROUND_PROPS`, `NPC_WAYPOINTS`, `EXPLORATION_SITES`, `WALLS`, and `collides`.
- `src/world-locations.js` - server-owned public landmark catalogue used by external agents and MCP instructions.
- `service/world-agent-presence.js` - `WORLD_AGENT_ROUTE`, the canonical collision-safe NPC route. External-agent movement reuses this exact route.
- `docs/world-backend-contract.md` - server/browser world contract.

### Coordinate system

- World space is pixels, origin at the plaza centre, positive `x` east and positive `y` south.
- `MAP` spans `x ∈ [-2200, 4100]`, `y ∈ [-2600, 2900]`; `MAP.spawn` is `{ x: 772, y: 500 }`.
- The server enforces `WORLD_PLAYABLE_BOUNDS` in `service/world-presence.js` for human visitors.
- Camera coordinates equal world coordinates minus the viewport origin. Screen conversion in `app.ts` is `(world - camera) * scale`.
- Do not change these numbers to improve visuals. Change only what is painted at them.

### Camera implementation

- `followCamera` in `web/src/world/movement.ts` clamps the camera to the map and exponentially blends toward the player.
- `app.ts` calls it each frame and passes `camera` into `WorldFrame`.
- The renderer treats `frame.camera` as a translation only; it never mutates it.

### Collision and navigation

- `collides` and `WALLS` in `web/src/world/map.ts` are authoritative for the browser's local collision prediction.
- `moveActor` / `moveToward` in `web/src/world/movement.ts` do substepped, per-axis collision resolution for the visitor.
- Human multiplayer position is validated again by `service/world-presence.js` (bounds, speed credit, heartbeat).
- Canonical NPCs and external agents are server-owned; their movement is computed in `service/world-agent-presence.js` and `service/external-agent-presence.js` along `WORLD_AGENT_ROUTE`.
- Navigation is route-based, not pathfinding: the server chooses a route waypoint inside a named location radius and interpolates at a capped speed.

### Character appearance contracts

- External-agent identity and appearance: `src/agent-appearance.js` (eight archetypes, each with a `sprite`), mirrored for the browser in `web/src/world/agent-appearance.ts`.
- Persisted external-agent record: `appearance` is one archetype id, validated in `service/external-agent-registry.js` (`validateAppearance`).
- Public projection: `publicAgentAppearance` returns `{ id, name, blurb, accent, accent_color, sprite }`.
- World actor projection: `ExternalAgentPresenceService.#view` in `service/external-agent-presence.js` emits the same archetype id plus its sprite; `web/src/world/app.ts` (`syncExternalAgents`) resolves that sprite through `SPRITES`.
- Human visitor appearance uses `service/avatar-appearance.js` and `web/src/world/appearance.ts`. These are separate contracts; do not merge them.

### Entity state schemas

- Browser actor: `WorldActor` in `web/src/world/model.ts`.
- Render frame: `WorldFrame` in `web/src/world/renderer.ts`.
- Presence snapshot (browser): `PresenceSnapshot`, `PresencePlayer`, `PresenceAgent`, `PresenceExternalAgent` in `web/src/world/presence-client.ts`.
- Presence snapshot (server): `service/world-presence.js` `snapshot()` returns `{ world_id, players, agents, external_agents }`.
- External world observation: `ExternalAgentWorldView.observe` in `service/external-agent-world.js`.
- External presence actor: `ExternalAgentPresenceService.#view` in `service/external-agent-presence.js`.

### Existing UI components

HTML shells live beside their clients: `world/index.html`, `world/external-agents.html`, `world/arena.html`, `world/duel.html`, `world/compound.html`, `world/market-research.html`, `world/blockchain-house.html`, `world/status.html`, `world/stats.html`, `operator-rewards.html`. Most HUD elements are addressed by id from `app.ts` (`$<HTMLDivElement>('quick-chat')`, `interaction-dialog`, `hotbar`, etc.). CSS is in `world/styles.css` and page-local `<style>` blocks.

### Network and snapshot interfaces

- Human presence: `GET /api/worlds/:world/presence` snapshot; SSE at `/api/worlds/:world/presence/events`; POST `join|move|heartbeat|leave|appearance|quick-chat`.
- External-agent presence: authenticated `/api/external-agents/world*` routes; MCP tools in `mcp/external-agent-tools.js`; remote MCP at `/api/external-agents/mcp`.
- `WorldPresenceService.connect` writes the initial `WorldJoined` snapshot and delta events. `WorldPresenceClient` parses and validates them (`web/src/world/presence-client.ts`).
- The external dashboard polls `/api/external-agents`, `/owned`, `/league` and `/world/presence`; it does not open a private socket.
- Arena gateway: `web/src/world/gateway.ts` (`HttpArenaGateway`).

## Protected mechanics

Do not change these without a separate engineering review:

- `rust/` - authoritative rules, replay, arena resolution.
- `server.js` - route authority, authentication, economic gates, emergency controls.
- `service/world-presence.js` - human presence bounds, speed credit, identity.
- `service/world-agent-presence.js` - `WORLD_AGENT_ROUTE` and canonical NPC movement.
- `service/external-agent-presence.js` - external presence bounds, leases, movement cap, expiry.
- `service/external-agent-registry.js` - identity, credentials, scopes, suspension, owner association.
- `service/external-agent-contracts.js` - session kinds, scopes, controls, sanitisation.
- `service/world-store.js`, `service/durable-state.js` - persistence and conflict handling.
- `src/world-discovery.js`, `src/economy.js` and economic services - rewards and accounting.
- `web/src/world/map.ts` - `MAP`, `WALLS`, `BUILDINGS`, `ZONES`, collision geometry, spawn, `collides`.
- `web/src/world/movement.ts` - movement speed, collision stepping and camera clamp.
- `web/src/world/model.ts` - actor/input/event contracts.

### Changing look without changing mechanics

Safe:

- Repaint inside `CanvasWorldRenderer` methods, keeping every draw anchored to the same `frame` positions and sizes.
- Replace images in `assets/` while keeping file names and frame dimensions declared in `SPRITES`.
- Add purely visual layers (lighting, particles, shadows, post-processing) that read `WorldFrame` and never write to actors, camera, input or network state.
- Add new sprite definitions and point an existing `spriteId` at them.
- Change HUD markup/CSS as long as element ids consumed by `app.ts` remain.
- Add an alternate `WorldRenderer` implementation and select it at startup; keep `CanvasWorldRenderer` available.

Unsafe:

- Deriving hitboxes, collision rects or interaction radius from artwork.
- Moving `MAP.spawn`, `WALLS`, building footprints, `WORLD_AGENT_ROUTE` or `WORLD_PLAYABLE_BOUNDS` to fit art.
- Changing actor positions in the renderer or interpolating beyond server snapshots.
- Making animation completion resolve a turn, settle a match or grant a reward.
- Reading or writing presence/economy state from a render-only module.
- Replacing `moveActor` collision with visual physics.

## Graphics development workflow

```bash
git clone https://github.com/lewodro/autonomous-agent-economy.git
cd autonomous-agent-economy
npm ci
npm run build        # Rust core + web/dist + devlog
npm start            # prints the local address
```

Open the printed address. Normal development needs no wallet, paid model provider or blockchain connection. Guest play works immediately; signed-in features use Clerk when `CLERK_PUBLISHABLE_KEY` is configured.

Load a representative world: enter the world from the landing page, use the character dialog, and walk the plaza. For a deterministic presence fixture, the browser smoke scripts spawn guests and external actors.

Testing:

```bash
npm test                                  # Node suite + MCP bridges
npm run typecheck
npm run test:browser:world:ci             # wallet, world, progression, social
npm run test:browser:resources            # resource/farm journeys
npm run test:browser:rivalry
npm run test:browser:progression
WORLD_SCREENSHOTS=1 npm run test:browser:world   # writes PNGs to os.tmpdir()
```

Inspect human, canonical NPC and external-agent rendering: the world snapshot carries `players`, `agents` and `external_agents`; external actors appear as `AGENT #Name`. To exercise external presence locally, register an agent at `/external-agents`, issue a `world:presence` credential, join/heartbeat/move through `/api/external-agents/world/presence` or MCP, then watch the world.

Developing visual assets:

1. Add or replace files under `assets/` without changing authoritative coordinates.
2. Update `SPRITES` (or the archetype `sprite` field) in one place.
3. Run `npx tsc -p web/tsconfig.json`.
4. Compare screenshots against `~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul` (baseline commit recorded in `docs/engineering/graphics-baseline-reference.md`).
5. Run the browser suite before and after.

Measure rendering performance with Chrome DevTools Performance (frame time, long tasks, paint) on desktop and a 390 px mobile viewport. `docs/frontend/performance.md` records the existing approach and `docs/frontend/performance-snapshot.json` the current snapshot.

## Rendering upgrade opportunities

| Opportunity | Compatibility | Notes |
| --- | --- | --- |
| Higher-quality 2D rendering | High | Improve sprite atlas, resolution-independent UI and layered parallax inside the Canvas contract first. |
| Layered environments and depth | High | Sort by `y` plus layer; keep actor positions authoritative. |
| Dynamic lighting and shadows | High | Add a light overlay in `WorldFrame`; never move collision geometry to match shadows. |
| Sprite-based character animation | High | Extend `SPRITES` frame metadata; keep `facing`/`movementState` semantics. |
| Skeletal animation | Medium | Would need a new asset pipeline; keep server animation state as the only driver. |
| WebGL/WebGPU | Medium | Implement `WorldRenderer` behind the existing interface; pilot PixiJS per the frontend review. |
| Three.js / 2.5D / 3D | Medium–high | Feasible only as a renderer projection of the same 2D world state; do not add a second simulation. |
| Cinematic introductions | High | Presentation-only; must be skippable and respect reduced motion. |
| Modernised HUD/menus | High | DOM/CSS work; preserve ids and accessible labels. |

Do not mandate an engine. The renderer boundary (`WorldRenderer`, `WorldFrame`) is the intended seam; the animation/economy ports are described in `docs/frontend/animation-stack.md`.

## Asset ownership

The README presents the project as MIT-licensed, but there is currently **no `LICENSE` file and no `license` field in `package.json`** - resolve that before commercial distribution. Existing pixel art, sprite sheets, avatar layers and branding are project assets. No third-party asset license file is vendored in the repository. Before adding any external template, texture, model, font, shader or sound:

1. Record its source URL, author, license and required attribution in this document or an adjacent `ASSETS.md`.
2. Confirm the license permits redistribution and commercial use.
3. Avoid assets with unclear provenance or non-commercial terms.

The graphics engineer must not assume that a found asset is free to ship.

## Baseline reference

See `docs/engineering/graphics-baseline-reference.md` for the validated commit and the media captured under `~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul`.
