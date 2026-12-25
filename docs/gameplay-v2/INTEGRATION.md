# Gameplay v2 — Integration Contract

Status: published with contract version `2` on `feat/gameplay-v2` and consolidated on `integration/gameplay-v2-sprint` (see `ADR-001-unified-cave-integration.md` and `VERIFICATION.md`).
Audience: main gameplay work, the Visual Agent (rendering/HUD/caves) and the
Eternal Agent (MCP, autonomous agents, economy surfaces).

## 1. Contract sources

- Server constants + pure helpers: `src/gameplay-contracts.js`
- Browser types + mirrored constants: `web/src/world/gameplay-contracts.ts`
- Drift test: `test/gameplay-contracts.test.js` (deep-compares both modules
  and the cave entrance table against `EXPLORATION_SITES` in the world map).

Any change below is a breaking contract change and must bump
`GAMEPLAY_CONTRACT_VERSION` and update both files in the same commit.

### Stable constants (v2)

| Constant | Value |
| --- | --- |
| `CAVE_CONTRACT.bounds` | `{ x: 0, y: 0, width: 960, height: 720 }` |
| `CAVE_CONTRACT.max_depth` | `50` |
| `CAVE_CONTRACT.floor_cache_size` | `64` |
| `CAVE_CONTRACT.max_active_runs` | `400` |
| `CAVE_CONTRACT.player.speed / sprint_speed` | `150 / 210` units/s |
| `CAVE_CONTRACT.player.radius` | `12` |
| `CAVE_CONTRACT.player.max_hp / max_stamina` | `100 / 100` |
| Guard stance | cost 2 stamina, duration 1400 ms, +0.5 mitigation (cap 0.8) |
| `CAVE_CONTRACT.player.interact_radius / gather_radius` | `96 / 88` |
| `CAVE_CONTRACT.run.reset_ms` | `420000` (7 min) |
| `CAVE_CONTRACT.run.carry_cap_credits / xp` | `500 / 800` |
| `CAVE_CONTRACT.run.death_toll_cap / rate` | `10` credits / `0.10` of spendable internal credits |
| `CAVE_ACTIONS` | `start, move, attack, defend, descend, chest, potion, gather, relic, exit, respawn` |
| Cave sites | `cave-north, cave-east, cave-south, cave-west, echo-cave` (exterior coordinates in `CAVE_SITES`) |

Monster, resource, hazard and relic tables also live in the contract
(`CAVE_MONSTER_KINDS`, `CAVE_RESOURCE_KINDS`, `CAVE_HAZARD_KINDS`, `CAVE_RELICS`,
`CAVE_LOOT_ITEMS`) and in `BALANCE_CLASSES` for player-facing balance labels.

## 2. HTTP API (`/api/world/cave`)

All routes are cookie-based (`visitorSession`), same-origin, JSON. `GET`
routes are read-only. `POST` bodies are limited to 4 KiB. Errors are
`{ error, code }` with the statuses listed below.

### `GET /api/world/cave/config`

Public, cacheable configuration. Includes legacy preview `levels` for the 2D
pixel art plus:

```json
{
  "contract_version": 2,
  "actions": ["start", "move", "attack", "defend", "..."],
  "sites": [{ "id": "cave-north", "label": "Northern cave", "exterior": { "x": -700, "y": -880 } }],
  "max_depth": 50,
  "player": { "...": "CAVE_CONTRACT.player" },
  "run": { "...": "CAVE_CONTRACT.run" }
}
```

### `GET /api/world/cave`

Returns `{ run: CaveRunView | null }` for the current visitor. Snapshots while
`status === "playing"` advance monster AI, hazards and stamina regeneration.

### `POST /api/world/cave/<action>`

Common body field: `run_id` (`cave-<uuid>`). Unknown actions return 404.
Idempotent commands take `request_id` matching `^[a-zA-Z0-9_-]{8,96}$`.
Duplicate request IDs replay the stored result with `duplicate: true`.

| Action | Extra body | Result |
| --- | --- | --- |
| `start` | `site_id` (default `cave-north`), optional `exterior` (defaults to site exterior) | `{ run, resumed, respawned, account }` |
| `move` | `x`, `y`, optional `facing`, optional `sprint` | `CaveRunView` + `sprinting` |
| `attack` | `request_id` | `CaveRunView` + `hit`, `target_id`, `defeated`, `reward`, `exhausted` |
| `defend` | optional `request_id` | `CaveRunView` + `guarding: true`, `guard_until`, `guard_ms` |
| `gather` | `request_id`, `resource_id` | `CaveRunView` + `gathered`, `resource_id`, `loot` |
| `relic` | `request_id` | `CaveRunView` + `collected`, `relic_found` |
| `descend` | — | `CaveRunView` (next depth, fresh kills) |
| `chest` | `chest_id` | `CaveRunView` + `opened`, `found_weapon`, `loot` |
| `potion` | `request_id` | `CaveRunView` + `healed`, `potion_heal` |
| `exit` | — | depth 1: extraction `{ view, exterior, settlement, account }`; depth > 1: `CaveRunView` + `ascended: true, from_depth`; dead run: `{ view, exterior }` without extra penalty |
| `respawn` | — | `CaveRunView` + `respawned: true` (dead runs only) |

`start` when an exited run is still within the reset window returns
`resumed: true` and keeps its saved progress. `start` while dead respawns the
same run (`respawned: true`). `start` while playing returns 409
`CAVE_ALREADY_ACTIVE`.

### `CaveRunView` (public projection)

```ts
interface CaveRunView {
  contract_version: 2;
  run_id: string; site_id: string; site_name: string; seed: number;
  depth: number; level: number;           // aliases kept for the 2D client
  level_name: string;
  level_layout: CaveFloorLayout;          // rooms, corridors, entry, exit, descent, hazards, resources, chests, relic...
  status: 'playing' | 'dead' | 'exited';
  player: { x, y, facing, hp, max_hp, stamina, max_stamina, hit };
  monsters: Array<{ id, kind, boss, x, y, hp, max_hp, alive, state, hit, hit_until }>;
  resources: Array<{ id, kind, variant, label, x, y, credits, xp, item, gathered }>;
  hazards: Array<{ id, kind, label, x, y, radius, damage, cooldown_ms }>;
  relic: { id, relic_id, name, x, y, credits, xp, collected } | null;
  chests: Array<{ id, x, y, opened }>;
  kills: number; required: number; cleared: boolean; can_descend: boolean; max_depth: number;
  weapon: { id, name, damage, range }; armor: { id, name, mitigation } | null;
  potion: { available, heal };
  carried: { credits, xp, items: { ore, crystal, herb, relic }, relics: string[] };
  stats: { kills, gathered, depth_reached, relics, deaths };  // depth, site_id, seed, guarding
  reset_at: string;
  guarding?: boolean; guard_ms_remaining?: number;
  settlement?: Record<string, unknown>;   // last death/extraction summary
  respawn?: { available: true, deaths: number }; // only when status === 'dead'
  banked?: Record<string, unknown>;       // last extraction summary after exit
}
```

The public projection never includes `credential`, aggro/cooldown stats,
reward keys or farm internals. `level_layout` carries no monster roster.

### Error codes

`CAVE_*` (400/404/409/503), plus `INVALID_REQUEST_ID`, `INVALID_EXTERIOR`,
`INVALID_CREDENTIAL`, `INVALID_MOVE`, `INVALID_VISITOR`, `POTION_NOT_OWNED`.
Notable ones: `CAVE_UNKNOWN_SITE` (404), `CAVE_DEPTH_LIMIT` (409),
`CAVE_WALL`, `CAVE_MOVE_TOO_FAR`, `CAVE_FLOOR_SEALED`, `CAVE_NOT_AT_*`,
`CAVE_NO_TARGET`, `CAVE_NO_POTION`, `CAVE_NOT_AT_EXIT`, `CAVE_NOT_DEAD`,
`CAVE_RUN_NOT_FOUND` (404), `CAVE_RUN_ENDED` (409), `CAVE_ALREADY_ACTIVE` (409).

### Rate limits

- `move`: 1800 requests / minute (global sliding window; 3D client sends ~8/s).
- all other cave actions: 600 / minute.
- External-agent routes: 360 requests / minute per credential, with a separate
  360 / minute gameplay limiter per agent.

## 3. Durable settlement contract (`WorldFarm`)

New state on each account (defaulted for older checkpoints):

```ts
cave: { deepest_depth: number; entrances: Record<string, number>; relics: string[]; runs_extracted: number; deaths: number }
stats: { ..., cave_kills, cave_gathered, cave_runs, cave_deaths }
```

New methods:

- `settleCaveExtraction(identity, { run_id, request_id, site_id, depth, credits, xp, items, relics, kills, gathered })`
  → `{ account, settlement, event_id }`. Idempotent by farm request ID
  (`<run_id>:extract:<n>`). Adds internal credits + XP, records cave progress
  and ledger event `cave_extracted`. Never marks credits payout-eligible.
- `settleCaveDeath(identity, { run_id, request_id, site_id, depth, carried_credits, carried_items })`
  → `{ reason, lost_credits, credits, carried_lost, account, event_id }`.
  Idempotent by farm request ID (`<run_id>:death:<n>`). Applies the bounded
  toll, records `cave_defeat`, preserves gear/inventory/XP/eligible credits.
- `forfeitCredits` remains as a legacy alias for `settleCaveDeath`; it no
  longer zeroes all credits.

## 4. Ownership and integration points

| Surface | Owner | Status | Notes |
| --- | --- | --- | --- |
| Contracts (`src/gameplay-contracts.js`, TS mirror) | Main gameplay | ✅ Done | Bump version for changes; drift test enforces parity. |
| Procedural generator + LRU (`service/cave-generator.js`) | Main gameplay | ✅ Done | Pure/deterministic; Visual Agent consumes `level_layout`. |
| Cave service + HTTP routes (`service/world-cave.js`, `server.js`) | Main gameplay | ✅ Done | 3D and 2D clients share it. |
| Farm settlement + cave progress (`service/world-farm.js`) | Main gameplay | ✅ Done | Uses existing command idempotency + ledger. |
| Shared 3D cave scene + audio (`web/src/world/cave-3d.ts`, `cave-audio.ts`) | Visual Agent (integrated + adapted to v2) | ✅ Done | One module with `diorama` (/cave) and `first-person` (CityView borrowed renderer) modes; streamed chunks, procedural audio, quality presets, 2D fallback. |
| 3D session controller (`web/src/world/app.ts`) | Main gameplay | ✅ Done | Enter cave from world site in first-person; `/cave` remains fallback for overhead map. |
| HUD + menu (`world/index.html`, `world/aftergrowth.css`, `web/src/world/app.ts`, `farm.ts`) | Visual Agent / main shared | ✅ Baseline | Stable DOM ids listed below; Visual Agent may restyle, keep ids/actions. |
| 2D cave fallback + 3D overlay (`web/src/world/cave.ts`, `cave-art.ts`, `world/cave.html`) | Main gameplay | ✅ Updated | Uses the same contract; streamed 3D diorama overlay with pixel fallback, resources, hazards, relics, stamina, defend, respawn. |
| External-agent gameplay + MCP (`service/external-agent-gameplay.js`, `external-agent-mcp.js`, `mcp/external-agent-tools.js`, `agent-runtime/expedition.js`) | Eternal Agent (integrated + adapted to v2) | ✅ Done | HTTP routes `/api/external-agents/gameplay/*` and MCP tools use the shared `CaveService`/`WorldFarm` with real cave sites and verified approaches (`cave-north`, `cave-east`, `cave-south`, `cave-west`, `echo-cave`). Two ledgers (WorldFarm internal / WorldEconomy test credits) are reported separately. |
| Arena, Agent Markets, Compound, survival | Other owners | ➖ Unchanged | No changes to their routes or state. |
| Wallets, treasury, payouts, Blockchain House | Eternal Agent + main shared | ✅ Preserved; UI clarified | Payouts remain disabled in production. No changes to signing/queues. |

### Stable DOM ids for the 3D HUD / 2D client

- Vitals: `#vital-hud`, `#vital-hp-fill`, `#vital-hp-text`, `#vital-stamina-fill`, `#vital-stamina-text`.
- Cave strip: `#cave-hud`, `#cave-depth`, `#cave-progress`, `#cave-carried`, `#cave-map` (canvas), `#cave-exit-hint`, `#cave-potion-btn`, `#cave-defend-btn`.
- Overlay/effects: `#cave-result` (`#cave-respawn`, `#cave-leave`), `#cave-floats` in `/world`; `#cave-overlay`, `#cave-webgl`, `#cave-floats`, `#cave-quality`, `#cave-sound`, `#cave-floor-fill` in `/cave`.
- Existing ids preserved: `#world-hud`, `#item-hud`, `#hotbar`, `#farm-notices`, `#field-overlay`, `#world-hint`, `#interaction-dialog`.
- Menu groups: `.world-menu__panel` contains `<section data-menu-group="play">`, `"world"`, `"agents"`, `"system"`, with `data-world-menu` buttons unchanged.

## 5. Breaking changes from legacy cave (v1 → v2)

1. Cave floors are procedural per `site_id` + depth; the authored
   `CAVE_LEVELS` remain only as the public `/api/world/cave/config` preview for
   the 2D pixel art. `caveLevel(level)` / `isCaveWalkable(level, ...)` remain
   exported for legacy preview helpers but `CaveService` uses the generator.
2. Kills no longer grant immediate credits. Loot is carried and banked on
   extraction. `onReward` is telemetry-only; `onExtract` is the settlement.
3. Defeat no longer zeroes all credits. It loses carried loot and a bounded
   toll (cap 10 credits, 10% of spendable internal credits). `forfeitCredits`
   routes to the same balanced settlement.
4. `exit` at depth 1 extracts; at depth > 1 it ascends one floor. A separate
   `respawn` action revives a dead run.
5. New actions: `gather`, `relic`, `defend`, `respawn`. New view fields:
   `carried`, `stats`, `resources`, `hazards`, `relic`, `settlement`, `respawn`,
   `banked`, `guarding`, `guard_ms_remaining`, `site_id`, `depth`, `seed`,
   `contract_version`.
6. `/api/world/cave/start` accepts `site_id` and returns `account`.

No breaking change to `/api/world/farm/*`, wallet verification, payout
history, treasury, Arena, Agent Markets or the overworld presence API.

## 6. Integration requirements

- Clients must treat `CaveRunView` as authoritative and never compute loot,
  damage, health, stamina or wall collision locally for submission. Model
  movement prediction is presentation-only.
- Any renderer must consume `level_layout.rooms` and `level_layout.corridors`
  for walkability so client prediction and server collision agree.
- New cave content (monster kinds, resources, hazards, relics, sites) must be
  added to both contract files, test fixtures and the generator; never in a
  renderer only.
- Balance numbers (costs, rewards, toll, caps) stay in `CAVE_CONTRACT` /
  tables. Do not hard-code parallel values in UI copy where a contract value
  can be displayed.
- Durable economic actions must remain idempotent and ledgered; keep payouts
  disabled unless the operator explicitly enables them.

## 7. Superseded implementations and follow-ups

Superseded during integration (details in `ADR-001-unified-cave-integration.md`):

- `web/src/world/aftergrowth/cave.ts` → shared `Cave3D` first-person mode.
- PR #218's v1 `Cave3D` types/`CaveView` and `layout.rooms`-only geometry → v2
  `CaveFloorLayout` (rooms + corridors, resources, hazards, relics).
- PR #219's independent v1 `CaveService`, agent-local weapons/potions, and
  `WorldEconomy` cave awards/forfeits → shared `CaveService` + `WorldFarm`
  extraction/death settlement; trades now exchange materials + test credits.
- Invented `cave-mouth` location → the five canonical `CAVE_SITES`.

Remaining follow-ups:

- PR #217 (agent runtime onboarding/sessions) is open and deferred; it overlaps
  #219 only in `agent-runtime/cli.js`/docs and is not required for the cave loop.
- Shared multiplayer cave presence is not part of v2; runs remain per visitor.
- Visual polish may continue inside the shared `Cave3D` modes; keep DOM ids,
  contract fields and the single-renderer ownership invariant.
