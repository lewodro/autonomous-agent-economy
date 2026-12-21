# First enterable cave

The first cave is a small, per-visitor dungeon reached through any discovered
cave mouth on the outer loop. It is a frontend/game-feel extension of the
shared world: no new database tables, no auth, wallet, treasury or Arena
statistics changes.

## Where state lives

| State | Owner | Lifetime |
| --- | --- | --- |
| Cave run, level, position, health, monsters, kills, chests, weapon, attack idempotency | `service/world-cave.js` (in memory) | Per visitor, per run; discarded after `CAVE_RESET_MS` |
| Level geometry, torches, props, monster anchors, floor targets, weapon chests | `service/cave-layout.js`, served by `GET /api/world/cave/config` | Deterministic, static |
| Internal credit loss and cave rewards | `WorldFarm` ledger and `WorldEconomy` receipts | Durable, idempotent by run/monster key |
| Saved exterior position | Existing localStorage settings | Per visitor, same as other venues |

Cave state is **per visitor and per run**. Monsters are never shared between
visitors, and no high-frequency combat state is written to Postgres. A base
monster stays dead for the active run; when a run has been inactive for
`CAVE_RESET_MS = 7 * 60 * 1000` the next entry creates a fresh run with the
base monsters respawned. Reset uses timestamps, not background timers.

## Authority

The browser sends movement, attack, descent and exit intents. The server owns
position, health, monster health, range checks, damage, death and rewards:

- `POST /api/world/cave/start` begins or resumes a run at the saved exterior.
- `POST /api/world/cave/move` is range- and wall-checked against the shared
  geometry; it cannot teleport or cross rock.
- `POST /api/world/cave/attack` requires a request ID. Duplicates replay the
  original result without applying damage twice; dead monsters cannot grant a
  second reward. Damage and reach come from the equipped cave weapon.
- `POST /api/world/cave/chest` opens a nearby weapon chest once. The server
  equips the better cave-only blade; a repeated request never opens it twice.
- `POST /api/world/cave/descend` requires a cleared floor (and standing at the
  passage). The next floor respawns its own monsters, chest and kill count.
- `POST /api/world/cave/exit` ends the run and returns the saved exterior.

`GET /api/world/cave` is a read-only snapshot. No visitor UUID, credential or
hidden encounter state is included in public responses.

## Floors, monsters and weapons

The cave has three deterministic floors. Each floor seals its descent until
enough monsters are defeated: entrance `4/4`, narrow ways `5/5`, deep chamber
`4/4` (including a 120 HP Grizzly; the final floor has no descent). The compact HUD shows
`CAVE · LEVEL n`, `HP x/y`, `MONSTERS x/y` and the equipped blade.

Monsters are original code-drawn pixel creatures (crawler, bat, stone and Grizzly
creature), not coloured rectangles. The player uses the exact shared-world
avatar appearance and directional frames, composed from the same saved
settings as the plaza.

Cave blades are cave-only and server-owned:

| Weapon | Source | Damage | Reach |
| --- | --- | --- | --- |
| Rusted Blade | start of every run | 12 | 62 |
| Iron Sword | floor 2 chest | 18 | 70 |
| Caveforged Blade | floor 3 chest | 26 | 78 |

There is no overworld inventory, weapon picker or PvP use. A chest is
authoritative and cannot be opened twice. When the inactive run is discarded
after `CAVE_RESET_MS`, monsters, floors, chests and the weapon all reset.

## Controls

- Desktop: WASD/arrows move; click ground to walk, click a monster to chase and
  attack, click a chest/passage to walk to it and interact; `E` interacts with a
  chest, passage or exit, and strikes the nearest monster when nothing else is
  in reach. The joystick and large touch buttons are hidden for fine pointers.
- Mobile: the existing joystick moves; compact ATTACK and E buttons stay inside
  the viewport at 390×844 and 430×932.

## Credits and return paths

Entering shows an explicit `DANGEROUS AREA` warning. A normal exit returns to
the exact exterior coordinate and removes no credits. Defeat ends the run,
returns the visitor to the main plaza, and forfeits all **internal test game
credits** exactly once through `cave_defeat` ledger/receipt entries. Wallet
balances, SOL, treasury reserve and payout balances are never read, debited or
credited by cave code.

## Lighting

The 2D fallback canvas is a bounded 480×360 pixel viewport. One small darkness
mask uses soft radial holes around the visitor and each torch. Ambient darkness
increases on deeper levels; torch flicker is bounded and disabled under
`prefers-reduced-motion`.

## 3D presentation layer

`web/src/world/cave-3d.ts` paints the same authoritative view with three.js
while `cave.ts` keeps every rule, input and server intent. The original 2D
canvas stays in the DOM at 480×360 as the layout surface and fallback: if WebGL
or the renderer cannot start, the existing canvas art keeps playing unchanged.

- **Geometry** comes only from the shared layout (`rooms`, `bounds`, `torches`,
  `props`) already used for collision. The room union is sampled on a 20-unit
  grid; floor cells and their boundary walls are merged per chunk with
  `BufferGeometryUtils`, using the Aftergrowth stone/moss palette and a
  procedural bump texture. No external models, textures or audio are added.
- **Streaming**: a floor is split into 240×180-unit chunks. Only chunks within
  the quality preset's radius of the camera are built; farther chunks are
  disposed. Descending to a new floor disposes the previous floor's chunks,
  props, creatures and materials. Deeper floors are the server's `caveLevel`
  scaling, delivered as `level_layout`, so the underground continues without
  holding all of it in memory.
- **Presentation only**: creature health bars, hit flashes, sparks, floating
  damage numbers, death fades, chest openings and the sword arc are driven by
  server fields (`hp`, `alive`, `state`, `hit`, `opened`, `weapon`). The 3D
  layer never calls a cave endpoint and never decides a hit, kill or reward.
- **Camera and input**: an orthographic camera is tilted 24° over the same
  480×360 region as the 2D camera. Pointer coordinates are ray-cast onto the
  floor plane, so click-to-walk, chase and interact keep their existing
  semantics; keyboard and touch still target the original canvas.
- **Quality**: `caveQuality()` chooses low/balanced/high from viewport size and
  pointer type, and can be lowered or raised from the cave HUD. It bounds pixel
  ratio, torch light count, dust/spark particles and chunk radius. The choice is
  stored locally; low quality keeps a single pixel ratio and two torch lights.
- **Metrics**: `window.__caveGraphics` reports mode, quality, FPS, draw calls,
  triangles, streamed chunks, lights, monsters and level for measurements.

`npm run test:browser:cave` starts an isolated server and a real cave run, loads
the page in headless Chrome, asserts the 3D mode, bounded draw calls and
triangles, streamed chunks, a walk-to-monster attack that reduces authoritative
HP, and no console errors. It writes screenshots and metrics to
`CAVE_MEDIA_DIR` (default: a temporary directory). Measured at 1280×900 on
balanced quality: ~57 draw calls, ~10k triangles, 16 streamed chunks; at
390×844 on low quality: ~54 draw calls, ~8k triangles, 9 chunks.

## Distance scale

`web/src/world/scale.ts` is the single conversion: 16 world units = 1 in-world
metre (a 32-unit tile reads as two metres). Contextual farm guidance uses the
same helper and only appears within 20 metres; the farm itself stays on the
known minimap.
