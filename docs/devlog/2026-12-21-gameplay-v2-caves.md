---
date: 2026-12-21
title: Gameplay v2 — procedural 3D caves, extraction loop and a game-first HUD
summary: Shared gameplay contracts and deterministic procedural caves power one server-authoritative cave loop in both the 3D world and the pixel fallback, with carried-loot extraction, balanced death consequences, a vitality/cave HUD and clearer balance labels.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/bfd0623
category: world
status: local-verified
---
## Why
The cave was a three-floor authored dungeon that zeroed every internal credit on defeat, paid monster kills immediately and lived only in a 2D page outside the first-person world. First-person play had no health or stamina HUD, and the menu mixed technical links with play actions. Gameplay v2 makes the loop Explore → Encounter → Fight → Collect → Return → Upgrade → Explore deeper work end to end inside the 3D world while keeping one contract for every client.

## Contracts and procedural caves
- **Shared contract** in `src/gameplay-contracts.js` with a typed browser mirror in `web/src/world/gameplay-contracts.ts`; `test/gameplay-contracts.test.js` fails on drift and checks cave entrances against the world map.
- **Deterministic floors** from `(site_id, depth)` via an FNV-1a seed and `mulberry32`: 5–9 rooms, 72-unit corridors with loops, 4–9 monsters with a boss every fifth depth, hazards from depth 2, resources, weapon/loot chests and relics from depth 4. Depth is capped at 50; floors are immutable in a 64-entry LRU and active runs are capped at 400 with the existing 7-minute reset.
- **Authority** in `service/world-cave.js`: positions, HP, stamina, AI, hazard ticks, gathering, chests, relics and carried loot are server-owned. New actions: `gather`, `relic`, `respawn`; `exit` extracts at depth 1 and climbs one floor deeper.

## Durable, balanced settlement
- **Extraction** at the depth-1 exit commits carried credits, XP, loose items and relics once through `WorldFarm.settleCaveExtraction` (ledger `cave_extracted`, keyed by `<run_id>:extract:<n>`). Cave credits are internal game credits and never payout-eligible.
- **Defeat** loses carried loot and takes `min(10, floor(spendable internal credits × 0.1))`; banked credits, payout-eligible credits, XP, produce and equipment stay. Settlement is idempotent per death (`<run_id>:death:<n>`). The old `forfeitCredits` name now routes to this balanced settlement.
- Cave progress (deepest depth, per-entrance depth, relics, runs, deaths) persists on the existing farm account; older checkpoints receive defaulted fields. No new tables or environment variables, and payouts remain untouched.

## 3D and 2D clients
- `web/src/world/aftergrowth/cave.ts` builds a bounded procedural scene from the public floor layout: instanced floor/ceiling/wall cells, torches with a small light pool, monsters with health bars, resources, chests, hazards, relic and exit/descent markers, all disposed on leave.
- `CityView` renders the cave scene through the same WebGL renderer while a cave session is active; `app.ts` drives movement, actions, polling, respawn and extraction in place from the five world cave mouths.
- The 2D `/cave` client reads the same `CaveRunView`, paints corridors/resources/hazards/relics, supports respawn and auto-starts from `?site=`.

## HUD and balances
- First-person HUD adds health/stamina vitals, a cave strip with depth, floor progress, carried loot, potion button and a small cave map, plus a death card with respawn/leave actions.
- The menu leads with Play and groups world services (Agent Markets, Blockchain House, Treasury ledger), agents and a muted System section; Arena and Compound remain physical venues in the world.
- The account panel separates internal game credits, payout-eligible credits, on-chain wallet assets and paper Agent Markets balances, and links payout transactions to Solscan. Blockchain House repeats the four-balance distinction.

## Tests
- Rewritten cave unit/HTTP/credit tests cover determinism, bounded caches, connectivity, gathering, chests, hazards, relics, stamina, extraction, death/respawn, legacy checkpoint compatibility and a full wallet-free HTTP journey (explore, gather, fight, die, respawn, extract, reconnect).
- New tests cover the browser contract mirror, shared cave-session helpers, the 3D cave scene graph in Node and the HUD/menu/balance markup.
- Local verification: `npm run build`, full `node --test` (990 tests, 986 pass, 4 skipped), `npm run typecheck`, `npm run check`, `npm run docs:check`, and both MCP test scripts pass. Not merged, not deployed, and not browser-automated.
