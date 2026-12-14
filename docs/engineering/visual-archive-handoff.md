# Visual archive and renderer contract handoff

This is the **focused visual companion** to
[Graphics overhaul handoff](./graphics-overhaul-handoff.md). That document is
the architectural authority for a renderer replacement; this one records the
pixel-art inventory, draw order, animation contracts, mobile/performance
constraints, coupling points and known visual limitations that a graphics
engineer will need in practice. If the two disagree about architecture, follow
`graphics-overhaul-handoff.md`.

No gameplay behaviour is defined here. The renderer is a projection of
authoritative state and must never become a second simulation.

## 1. Renderer architecture (current)

`CanvasWorldRenderer` in `web/src/world/renderer.ts` implements `WorldRenderer`:

```ts
interface WorldRenderer {
  viewport(): { width: number; height: number };
  render(frame: WorldFrame): void;
  destroy(): void;
}
interface WorldFrame {
  actors: WorldActor[]; camera: Position; nearby?: Interactable; time: number;
  resources?: WorldResource[]; particles?: WorldParticle[]; farmTiles?: FarmTile[];
  guide?: { target: Position; label: string } | null; moveTarget?: Position | null;
}
```

- **Dependency-free Canvas 2D.** No PixiJS, Three.js or WebGL runtime is added today.
- **Static world is baked once** into four offscreen chunk surfaces (2×2). Each
  chunk is roughly 8.8 M pixels, deliberately below mobile-Safari's 16.7 M
  canvas ceiling. `MapChunk` is `{ canvas, x, y, width, height }`.
- **Viewport scale** is `Math.min(1.5, cssWidth / 400)`. The world viewport in
  world units is `cssWidth / scale` by `cssHeight / scale`. The renderer never
  changes world geometry to fit the screen.
- **Device pixel ratio is capped at 2** (`Math.min(2, devicePixelRatio)`), and
  `imageSmoothingEnabled = false` preserves hard pixel edges.
- **Camera is a translation only.** `render()` translates by
  `-Math.round(camera.x/y)`; it never writes to `frame.camera`.
- `destroy()` clears image caches and zeroes chunk canvases.

## 2. Draw order (per frame)

1. Background fill and static chunk blits (visible sub-rectangles only).
2. Duskfall light layer.
3. Locked-gate ward glow (violet, slow).
4. Campfire flames, glow and embers (viewport-culled).
5. Fountain water (falling sheets, ripples, glints) when on screen.
6. Plaza petals, birds and trophy glints.
7. Scenic ambience, Blockchain House ambience, hidden companion.
8. Plaza lamp light pools.
9. FIELD GUIDE beacon.
10. Cave-rim mineral glints.
11. Resource nodes.
12. Particles.
13. Farm tiles.
14. Actors, **sorted by `position.y`**, then name plates.
15. Guide arrow / move target.

Everything after step 1 is viewport-culled and freezes or simplifies under
`prefers-reduced-motion`.

## 3. Coordinate system, scale and boundaries

- World space is **pixels**; origin is the plaza; `+x` east, `+y` south.
- `MAP` in `web/src/world/map.ts`: `minX -2200`, `minY -2600`, `maxX 4100`,
  `maxY 2900`, width 6300, height 5500, tile 32, spawn `{x:772,y:500}`.
- `WORLD_BOUNDS` is the playable rectangle inset from `MAP`.
- `CORE_BOUNDS`, `OUTER_LOOP` (`left -1160`, `right 2960`, `top -880`,
  `bottom 2000`) define the city core and the outer wilderness ring.
- `ZONES` are broad named regions (plaza, arena, research, garden, market…),
  used for orientation, not collision.
- `PLAZA_FLOOR` is `{x:392,y:300,width:760,height:560}`; `FOUNTAIN` is centred
  at `{x:716,y:548,width:112,height:64}`; Marlow (`QUEST_GIVER`) is at
  `{x:766,y:410}` and must not move with the fountain.
- Screen conversion in `app.ts` is `(world - camera) * scale`.
- **Never change these numbers to improve a picture.** Repaint at the existing
  coordinates instead.

## 4. Buildings and landmarks

`BUILDINGS` in `web/src/world/map.ts` is the single list used by art, collision
and tests. Major destinations include Agent House, Research House, the Arena
hall in the northern district, Agency, Detention Compound and Blockchain House;
background houses and bazaar stalls share the same rectangular contract.
`BUILDINGS` entries carry `name`, `color`, `roof`, optional `accent`, `kind`
(`major`/`house`/`stall`) and an optional `custom` painter key.

The Arena is hand-painted by `CanvasWorldRenderer.paintArena` at
`{x:610,y:-840,width:340,height:280}` with its door landmark at `(780,-540)`.
The Colosseum is a separate walled structure (`COLOSSEUM` in
`web/src/world/colosseum.ts`, mirrored from `src/colosseum.js`).

## 5. Collision and navigation geometry

- `WALLS` in `map.ts` is the union of building footprints, fountain, plaza
  furniture bases, tree trunks, solid bushes, rocks, campfires, Colosseum walls,
  scenic/duskfall obstacles and garden beds.
- `collides(position, walls = WALLS, radius = 12)` is the browser prediction.
- `moveActor` / `moveToward` in `web/src/world/movement.ts` do substepped,
  per-axis collision resolution at 150 px/s for the visitor.
- The server re-validates human presence bounds and movement credit in
  `service/world-presence.js` (`WORLD_PLAYABLE_BOUNDS`, `MOVEMENT_RATE`).
- Canonical NPCs and external agents are server-owned and follow
  `WORLD_AGENT_ROUTE` / the external presence contract; the browser only
  interpolates snapshots.
- Art must never define a hitbox. If a new visual object should block movement,
  add it to `WALLS` deliberately and test it.

## 6. Camera

`followCamera` in `movement.ts` clamps to map bounds and exponentially blends
toward the player. `app.ts` calls it once per frame and passes the result into
`WorldFrame`. The camera has no zoom control beyond the CSS-driven viewport
scale. A replacement renderer must keep the same camera contract so input,
interaction distances and minimap projection stay aligned.

## 7. Character sprite formats

`SpriteDefinition` in `web/src/world/sprites.ts`:

```ts
{ id: string; sheet: string; frameWidth: number; frameHeight: number;
  preview?: string; selectable?: boolean; animations: Record<string, number[]> }
```

- **Canonical NPCs:** 20 sheets `assets/agents/01-founder.png` …
  `20-wild-card.png`, 16×16 frames, currently one frame per facing; animation
  keys exist but resolve to `[0]`. Sprites are not selectable by visitors.
- **Human presets:** `assets/avatars/clean/{starter,ember,atlas,nova,echo}.png`,
  32×32 frames, 3×4 sheet, with real `walk_*` frame sequences. `AVATARS` is the
  curated selectable list.
- **Human modular appearance:** `assets/aae_avatar_kit/layers/{body,hair,outfits,accessories}/*.png`,
  96×128 sheets (3×4 of 32×32), composed in manifest order body → outfit →
  hair → accessory by `AppearanceSprites`. Ids are validated by
  `parseAppearance` (`web`) and `service/avatar-appearance.js` (server).
- **External agents:** each of the eight archetypes maps to an existing
  canonical sheet through its `sprite` field; the portrait renderer
  (`drawAgentPortrait`) draws the distinctive mechanical face. External agents
  are labelled `AGENT #Name` and never `WATCHER ####`.

### Eight external-agent archetypes

| id | name | accent | frame | visor | eyes | sprite |
| --- | --- | --- | --- | --- | --- | --- |
| archivist | Archivist | phosphor | hood | crt | bar | 18-observer |
| sentinel | Sentinel | olive | helmet | slit | dots | 05-defender |
| oracle | Oracle | cyan | crt | round | ring | 13-quant |
| courier | Courier | copper | dome | wide | dots | 02-trader |
| warden | Warden | phosphor | helmet | grill | bar | 10-aggressive |
| moth | Moth | olive | hood | round | dots | 07-social |
| cartographer | Cartographer | cyan | dome | wide | ring | 11-explorer |
| burner | Burner | copper | crt | slit | cross | 20-wild-card |

Palette: `#9fd283` phosphor, `#7fc0b7` cyan, `#c98f5a` copper, `#a8b583` olive on
the dark world green. Cosmetics are identity only and never affect competition.

## 8. Human and canonical NPC rendering

`CanvasWorldRenderer.renderActor` resolves `actor.spriteId` through `SPRITES`,
loads the sheet once into an image cache, and calls the shared
`drawActorSprite`. Human visitors use their modular layers when an
`Appearance` exists; otherwise the preset sheet. Names are drawn above actors
with `showName` rules: other humans and nearby actors show names; distant
canonical agents may not. Canonical agent name colour differs from human name
colour. Shadow, facing, idle bob and walk frames all come from the same actor
record.

## 9. Animation states

- `WorldActor.facing`: `down | up | left | right`.
- `WorldActor.movementState`: `idle | walking`.
- `WorldActor.activityState`: presentation-only (`idle`, `wander`,
  `walk_to_arena`, `inside_arena`, `studying`, `attention`, `talking`,
  `cooldown`…). Never read by rules.
- Presence `animation_state`: server-owned `idle | walk`.
- Animation keys are `${idle|walk}_${facing}`; presets define frame arrays,
  canonical sheets currently single-frame.
- Environmental animations are time-driven (`frame.time`), not gameplay ticks,
  and must respect `prefers-reduced-motion`.

## 10. Interaction menus and UI

DOM, not canvas: `world/index.html` plus `world/styles.css` and page-local
styles. Main surfaces include the interaction dialog (`interaction-dialog`,
`interaction-title`, `interaction-content`), character creator, quick-chat wheel,
challenge prompt, chat dock, hotbar/item HUD, minimap + journal, trophy case,
season/rewards, World Events board, public profile dialog, field guide
tutorial, world menu and footer panels. Element **ids are consumed by
`app.ts`**; keep them when restyling.

## 11. Mobile constraints

- Touch joystick + interact button replace keyboard on coarse pointers.
- Layout breakpoints are numerous; the important ones are 680 px (majority of
  world rules), 760 px, 900 px and 520/600 px variants. Dialogs become
  bottom sheets at mobile widths.
- Browser journeys exercise 360, 390, 430 and 460 px widths as well as desktop.
- Text must stay readable at 390 px; chat, event standings and the appearance
  selector have explicit mobile layout checks.
- The world canvas is `touch-action: none`; pixel art must remain crisp on
  high-DPI screens without exceeding the DPR 2 cap.

## 12. Performance considerations

- Static art is baked once per chunk; per-frame work is limited to viewport-
  culled ambience, actors, particles and light overlays.
- `npm run test:browser:world:ci` and `docs/frontend/performance.md` record the
  measured baseline: 119 samples, 16.67 ms mean, 16.70 ms p95 on desktop
  headless Chrome (not a low-end-phone guarantee).
- Particle systems are bounded by callers; the arena animation driver caps
  tracks and particles (96 tracks / 160 particles).
- Avoid per-frame layout reads; the existing code caches canvas text scaling
  through `ResizeObserver` and compares markup before DOM replacement.
- A WebGL/WebGPU renderer must keep `CanvasWorldRenderer` as the fallback and
  pass the same browser journeys before replacing it.

## 13. Asset ownership and licensing

- Project pixel art, sprite sheets, avatar layers, throne branding and scenery
  are project assets. `assets/branding/throne-source.png` is the official
  34×32 emblem; the generated icon set is committed.
- The README presents the project as MIT, but the repository currently has no
  `LICENSE` file and no `license` field in `package.json`. Resolve this before
  commercial distribution.
- No third-party asset licence is vendored. Every new texture, model, font,
  shader or sound must record source URL, author, licence and attribution, and
  must permit redistribution and commercial use.
- Visitor avatars are curated; arbitrary uploads are not accepted.
- External-agent appearance is a fixed eight-archetype catalogue, not uploaded
  art.

## 14. Known visual limitations

- Canonical agent sheets are single-frame: no true walk cycle, only facing and
  bob.
- External agents reuse canonical agent sheets in-world; their unique identity
  is the portrait and label, not a bespoke world sprite.
- The renderer is flat 2D with y-sorting; there is no true depth, lighting model
  or occlusion beyond draw order.
- Repeated generic house/stall vocabulary remains outside the hand-painted
  landmarks.
- Dense UI on small screens can overlap the world; most panels are bottom
  sheets with internal scrolling.
- Emulated mobile Chrome reports a taller layout viewport than `innerHeight`,
  so bottom-sheet viewport assertions allow a small padding tolerance.
- Headless Chrome browser journeys are intermittently flaky (hotbar, Compound /
  Colosseum waits); rerun before treating them as regressions.

## 15. Where gameplay is coupled to graphics

| Gameplay contract | Visual consumer | Do not break |
| --- | --- | --- |
| Server actor positions | `WorldFrame.actors`, `remotePlayers`, `npcs` | Renderer must not move actors |
| `WALLS` / `collides` | `moveActor`, click-to-move | Art must not define collision |
| `LANDMARKS` + radii | `nearestInteraction`, interaction dialog | Keep positions/radii when repainting |
| `MARKET_PROPS`, `FOUNTAIN`, `BUILDINGS` | renderer and tests | Shared geometry is authoritative |
| `SPRITES` ids | presence snapshots, `syncRemotePlayers` | Keep sprite ids valid |
| `Appearance` ids | server validation, presence, settings | Keep layer ids and manifest order |
| `AGENT_APPEARANCES` ids | registry validation, profiles | Keep ids stable |
| Discovery ids | `src/world-discovery.js`, diary, trophies | Don't rename ids |
| `frame.time` | ambience only | Never gate a rule on animation |

## 16. Consuming authoritative state in a future renderer

1. Implement `WorldRenderer` (`viewport`, `render(WorldFrame)`, `destroy`) and
   select it at startup behind a flag, keeping `CanvasWorldRenderer` available.
2. Treat `WorldFrame` and presence snapshots as read-only inputs. Never write
   actor positions, camera, inventory, presence or match state from a
   render-only module.
3. Resolve sprites and appearances through the existing `SPRITES` and
   `Appearance` contracts; add frames in metadata rather than changing ids.
4. Use the same world coordinates and camera; do not rescale gameplay space.
5. Keep DOM ids and accessible labels when replacing HUD styling.
6. Prove parity with `node scripts/world-browser-ci.js` plus the resource,
   rivalry and progression browser scripts before switching defaults.

## 17. Preserved visual assets and recordings

- `assets/branding/` - throne source + generated favicons, app icons and OG card.
- `assets/agents/`, `assets/avatars/`, `assets/aae_avatar_kit/` - sprite/frame sources.
- `world/styles.css` - the authored terminal palette and HUD styling.
- `~/Desktop/LastSeat-Media/` - recovered Social World/Events screenshots.
- `~/Desktop/LastSeat-Media/Plaza-Redesign/` - before/after plaza and Arena plus `after/demo-two-players.mp4`.
- `~/Desktop/LastSeat-Media/Exploration-Update/` - nine screenshots plus `exploration-montage.mp4`.
- `~/Desktop/LastSeat-Media/Living-Agents/` - appearance selector, identity/relationships, archetype gallery and mobile captures.
- `docs/world-hero-plaza.png` - README hero.

These files are preserved as-is. Media lives outside the repository and must not be committed as build artifacts.

## 18. Stop condition

This document is a handoff, not a redesign brief. After delivering it, no further visual development should happen in this session; the dedicated graphics engineer owns the overhaul.
