# Last Seat — Gameplay v2 Architecture

Status: implemented on `feat/gameplay-v2` (contract version 2). This document
records the Phase 0 audit, the architecture decisions, and what is deliberately
left unchanged.

## 1. Audit of the codebase before v2 (main `aabfb24`)

### What already worked and is preserved

| Area | Owner | Notes |
| --- | --- | --- |
| Shared overworld presence, SSE, chat, challenges | `service/world-presence.js`, `service/world-challenges.js`, `server.js` | Untouched. Human and external-agent actors remain server-authoritative. |
| Human accounts, credits, XP, crops, inventory, equipment, hotbar, quests, discoveries, wallet links | `service/world-farm.js` | Extended additively (`cave` progress, `cave_extracted` / `cave_defeat` commands). Version stays `3` because all new fields are defaulted on load. |
| Overworld resource gathering receipts | `service/world-economy.js` | Untouched for the overworld. Cave loot no longer writes into this test-credit ledger; it banks into `WorldFarm` at extraction. |
| Equipment shop, potion and hotbar commands | `src/world-equipment.js`, `service/world-farm.js` | Reused as the "Upgrade" step of the core loop. No new currency or gear system. |
| Wallet verification, payout ledger, treasury, Blockchain House | `service/world-farm.js`, `service/solana-payout-service.js`, `web/src/world/{treasury,blockchain-house,solscan}.ts` | Untouched behavior. UI now labels balances and links transactions explicitly. Payouts stay operator-disabled in production. |
| 3D Aftergrowth city, interiors, wilderness, render loop, HUD anchors | `web/src/world/aftergrowth/*`, `web/src/world/app.ts`, `world/index.html`, `world/aftergrowth.css` | Reused. A new cave scene renders inside the same `CityView`/`WebGLRenderer`. |
| 2D cave client | `web/src/world/cave.ts`, `web/src/world/cave-art.ts`, `world/cave.html` | Kept as the accessibility/legacy overhead cave client and updated to the shared contract. |
| Arena, Agent Markets, Compound, survival, MCP bridge | their own services/pages | Out of scope and unchanged. |

### Duplication, dead ends and tech debt found in Phase 0

1. **Two cave authorities in one file set.** `service/cave-layout.js` held
   authored floors, a depth scaler and an unbounded module-level `Map` of
   generated floors keyed only by depth. Two visitors entering different
   cave mouths saw the same layout, floors 4+ were copies of floor 3, and the
   cache could grow forever.
2. **Cave state was keyed by visitor only.** `CaveService.runs` was a `Map`
   with no upper bound; a busy server could accumulate runs until the 7-minute
   reset. The cave entrance site was not part of the run at all.
3. **Death destroyed everything.** Defeat called `WorldFarm.forfeitCredits`,
   which zeroed *all* internal credits, cleared `payout_eligible_inventory`,
   and separately zeroed the `WorldEconomy` test-credit profile. That made
   every run an all-or-nothing bet against unrelated progress.
4. **Monster kills paid immediately.** `onReward` wrote an economy receipt per
   kill. There was no extraction step, so "Return" had no mechanical meaning
   and carried loot could not be lost.
5. **No resource, hazard, stamina or discovery layer inside caves.** Overworld
   gathering and cave combat were separate loops with different ledgers.
6. **Client painted only `rooms`.** Corridors had to overlap rooms manually in
   the authored data to stay connected; there was no geometric corridor type.
7. **No 3D cave.** Entering any of the five cave sites navigated away from the
   first-person world to the 2D `/cave` page, breaking the shared scene.
8. **First-person HUD was a developer dashboard.** Health was only shown on the
   2D cave page; the overworld HUD showed farm metrics and the menu mixed
   technical links (stats, status, build log, GitHub, docs) with play actions.
9. **Balance labels were easy to misread.** The account panel showed a single
   "credits" number next to wallet controls and payout history.
10. **Legacy tests encoded the old rules.** `test/world-cave.test.js`,
    `world-cave-http.test.js` and `world-cave-credits.test.js` asserted three
    authored floors, full credit forfeit and per-kill rewards. They were
    deliberately rewritten for contract v2.

## 2. Gameplay v2 model

### Core loop

`Explore (overworld or cave) → Encounter (monsters, hazards) → Fight →
Collect (monster loot, resources, chests, relics into carried sack) → Return
(to the cave entrance, ascending floors) → Extract (bank at depth 1) →
Upgrade (existing equipment shop at the Bazaar) → Explore deeper (procedural
floors, scaling difficulty)`.

- **Health**: 100 base + armor bonus. Mitigated by equipped armor. Restored by
  health potions (existing `use_potion` farm command) and by respawn.
- **Stamina**: 100. Sprinting drains 20/s, attacks cost 6, gathering costs 2;
  regenerates at 16/s after a 700 ms pause. Exhausted attacks still land for
  60% damage. All server-owned.
- **Carried loot**: credits, XP, item counts (`ore`, `crystal`, `herb`,
  `relic`) and relic IDs. Capped at 500 credits / 800 XP per run. Loot lives
  in memory until extraction (the risk).
- **Extraction**: leaving at the depth-1 exit commits carried loot to
  `WorldFarm` through `settleCaveExtraction`, keyed by
  `<run_id>:extract:<n>`. Idempotent, durable, synchronous before the HTTP
  response. Credits are internal game credits and are never payout-eligible.
- **Death**: carried loot is lost; a bounded toll of
  `min(10, floor(spendable_internal_credits × 0.1))` is taken from non-eligible
  internal credits. Banked credits, payout-eligible credits, XP, produce,
  equipment and relic history are preserved. Settlement is keyed by
  `<run_id>:death:<n>`.
- **Respawn**: `respawn` (or `start` while dead) restarts the same run at depth
  1 with fresh monsters/resources, full health and stamina, empty carried sack.
  A defeated visitor can also `exit` to the saved exterior without a second
  penalty.
- **Progression**: XP comes from kills, gathering, relics, chests and depth
  reached. Level uses the existing `levelFor(xp)` formula in `WorldFarm`.
  `account.cave` records deepest depth, per-entrance depth, relic IDs, runs
  extracted and deaths; `account.stats` gains `cave_kills`, `cave_gathered`,
  `cave_runs`, `cave_deaths`.

### Procedural caves

`service/cave-generator.js` is the single source of truth for cave geometry.

- **Deterministic**: `caveFloorSeed(site_id, depth) = FNV-1a("site:depth:v2")`
  drives a `mulberry32` stream. Same entrance + depth always yields the same
  floor across processes.
- **Entrances**: five sites from `CAVE_SITES` (mirrors `EXPLORATION_SITES` in
  `web/src/world/map.ts`): `cave-north`, `cave-east`, `cave-south`, `cave-west`,
  `echo-cave`. Their exterior coordinates are part of the contract.
- **Layout**: 960×720 local units. 5–9 rooms (entry room first, others by
  rejection sampling with deterministic fallbacks), 72-unit-wide L-shaped
  corridors forming a spanning tree plus 1–2 loops on deeper floors. Walkable
  space is `rooms ∪ corridors` shrunk by the 12-unit actor radius.
- **Contents per floor**:
  - 4–9 monsters; every 5th depth adds a boss (`grizzly` at depth 5, `warden`
    at depth ≥10). Stats scale with `caveDepthScale` and are capped (damage
    ≤ 40, reward ≤ 20, speed ≤ 110).
  - 2–4 resource nodes (`herb`, `ore`, `crystal` from depth 2).
  - 1–3 hazards from depth 2 (`spores`, `cold`, `lava`, `pit`) ticking once per
    second while stood in.
  - Weapon chests on depths 2 (`iron`) and 3 (`caveforged`), loot chests every
    third depth from 4.
  - A relic on every depth divisible by 4, plus a 35% roll on other depths ≥ 4.
- **Bounds**: depth 1–50 (`CAVE_CONTRACT.max_depth`); immutable cached floors
  in an LRU of 64 (`CaveFloorCache`); active runs capped at 400 with oldest
  eviction and the existing 7-minute inactivity reset.
- **Re-entry**: per-run visited floor states are retained (cleared floors stay
  cleared, gathered nodes stay gathered) so ascending and descending cannot be
  farmed for duplicate loot.

### One server simulation, two clients

Both `/world` (3D Aftergrowth, default) and `/cave` (2D pixel client) read the
same `CaveRunView` returned by `CaveService` and send the same HTTP intents.
The shared contract lives in `src/gameplay-contracts.js` and is mirrored with
types in `web/src/world/gameplay-contracts.ts`; a test fails on drift.

### 3D cave rendering

`web/src/world/aftergrowth/cave.ts` builds a bounded procedural cave scene
from the public floor projection: floor tiles/ceiling per walkable grid cell,
instanced wall blocks where walkable cells meet rock, torches (emissive + a
small pool of point lights near the camera), monsters, resources, chests,
hazards, relic and exit/descent markers. `CityView` renders this scene instead
of the city while a cave session is active and restores the city unchanged on
exit. Geometry is rebuilt only when the floor changes and disposed on leave or
destroy.

### HUD and venue separation

- First-person HUD: vitals (health, stamina), compact cave strip (depth, site,
  carried loot, floor progress, minimap), existing three-slot hotbar, single
  contextual prompt, notifications, death/extraction overlay.
- Menu: play actions first; Agent Markets, Blockchain House, Arena and Treasury
  are links/venues; technical links are grouped under a collapsed "System"
  section. Infrastructure is hidden during exploration (H or clean view still
  hides the HUD).
- Account panel: separate labelled sections for internal game credits,
  payout-eligible credits, on-chain wallet assets and paper trading, with
  explorer links for the wallet and each payout transaction. Treasury and
  Blockchain House copy reinforces the same distinction.

## 3. Ownership and boundaries

| Concern | Module(s) |
| --- | --- |
| Contracts, constants, seeds, balance labels | `src/gameplay-contracts.js`, `web/src/world/gameplay-contracts.ts` |
| Procedural floors, walkability, LRU | `service/cave-generator.js` |
| Cave run authority, combat, gathering, hazards, extraction/death flow | `service/world-cave.js` |
| Durable bank/death settlement, cave progress, XP, gear | `service/world-farm.js` |
| HTTP routes and wiring | `server.js` (`/api/world/cave/*`, `/api/world/farm/*`) |
| 3D cave scene | `web/src/world/aftergrowth/cave.ts`, `web/src/world/aftergrowth/index.ts` |
| 3D session controller | `web/src/world/app.ts` |
| 2D cave client | `web/src/world/cave.ts`, `web/src/world/cave-art.ts`, `world/cave.html` |
| HUD, menu, account/balance UI | `world/index.html`, `world/aftergrowth.css`, `web/src/world/{app,farm}.ts` |
| Crypto/wallet/explorer surfaces | `web/src/world/{treasury,blockchain-house,solscan}.ts`, `service/solana-payout-service.js` |

## 4. Persistence and safety

- Active run state (positions, HP, stamina, monsters, hazard cooldowns, carried
  loot) is in memory by design; only durable outcomes (banked extraction,
  death settlement, cave progress) touch the farm store.
- Every durable cave outcome uses `WorldFarm.command` idempotency and the
  existing ledger, persisted before the HTTP response returns.
- Cave commands are bounded by input validation (finite positions, step
  distance vs elapsed time, wall containment, bounded loot, allowlisted
  actions) and separate sliding-window limiters for moves vs actions.
- No new database tables, no new environment variables, no change to payout
  flags. `WorldFarm` state version remains `3`; older checkpoints receive
  defaulted `cave` and stats fields on restore.
- Production payouts remain disabled; nothing in v2 signs, transfers or
  enables withdrawals.

## 5. Known limitations

- Active cave runs are not shared between visitors; multiplayer remains the
  overworld presence layer. Cave state is per visitor, as before.
- Run state is memory-only, so a process restart drops an in-progress run
  (banked progress is durable). This matches the existing Postgres 256 MB /
  0.1 CPU constraint.
- External-agent MCP tools do not yet expose cave commands directly; they use
  the same HTTP contract described in `INTEGRATION.md` once an agent session
  has a visitor cookie.
- Browser rendering is verified by build/unit tests plus local smoke checks,
  not by automated browser CI.
