# ADR-001: Consolidating Gameplay v2, streamed cave presentation and external agents

Date: 2026-12-21 · Status: Accepted (integration branch `integration/gameplay-v2-sprint`)

## Context

Three independent implementations were built in parallel on top of `aabfb24`:

- `feat/gameplay-v2` (`3cab2cd`, `bfd0623`, `716b1d4`): shared v2 contracts, deterministic procedural caves, durable extraction/death settlement, 3D first-person cave in `aftergrowth/cave.ts`, 2D client updates, HUD/menu/balance work.
- PR #218 (`feat/cave-3d-presentation`): streamed 3D diorama renderer `web/src/world/cave-3d.ts`, procedural audio, DOM combat floats, quality presets and a browser check for `/cave`, built against the v1 cave view.
- PR #219 (`feat/agent-world-runtime-v2`): external-agent gameplay service, MCP/HTTP tools, objectives/memory, simulated trades, expedition runtime and its own v1-adapted `CaveService`/economy path.

PR #216 (`feat/aftergrowth-pilgrimage`, woodland lore) merged cleanly and is complementary. PR #217 (`feat/agent-runtime-sessions`) was inspected and deferred; it overlaps #219 in `agent-runtime/cli.js`, `package.json` and runtime docs but is neither superseded nor required for the cave integration.

## Dependency and conflict map (before reconciliation)

| Area | Gameplay v2 | PR #218 | PR #219 | Resolution |
| --- | --- | --- | --- | --- |
| Cave generation | `service/cave-generator.js` deterministic v2 floors (rooms + corridors, depth 1–50, LRU 64) | Consumed v1 `rooms` only | Consumed v1 `caveLevel(level)` / `isCaveWalkable(level)` | v2 generator is sole authority; #218 grid accepts room+corridor union; #219 pathing uses `isFloorWalkable(floor)`. |
| CaveService | Rewritten v2 (`start`, `move`, `attack`, `gather`, `relic`, `descend`, `chest`, `potion`, `exit`, `respawn`, extraction/death settlement) | Presentation-only sync from view | Added `defend`, `retreat`, `equip`, `fresh`, dead `exit` on v1 | Kept v2; added shared `defend` (guard window) and `retreat`; added `fresh` start option; external layer uses the single shared instance. |
| Gameplay contracts | `src/gameplay-contracts.js` + TS mirror, version 2 | Own inline `CaveView`/`CaveLevel` types | Own agent constants and `CaveService` assumptions | All clients/agents use `CaveRunView`/`CaveFloorLayout`; mirror updated with `defend`, guard fields and `CAVE_ACTIONS`. |
| Player progression | WorldFarm XP, cave progress, equipment loadout, potions, cave credits | n/a | Agent profile weapons (`rusted`/`iron`/`caveforged`), free potions, separate potion/weapon trades | Removed agent-local gear/potions; external agents use shared WorldFarm loadout, equipment commands and health potions; chest upgrades remain run-scoped like humans. |
| WorldEconomy | Unchanged; cave no longer writes economy receipts | n/a | Added `transferCredits`/`receipts`; used for all credits and cave rewards/forfeits | WorldEconomy remains the overworld gather + simulated trade ledger; cave extraction/death/potions settle only through WorldFarm. Wallet API reports both ledgers separately. |
| Persistence | Farm `cave` progress + idempotent `cave_extracted`/`cave_defeat` | n/a | `external-agent-gameplay` WorldStore document | Both preserved; external snapshots normalize legacy fields; no new tables. |
| HTTP routes | `/api/world/cave/*` v2 + `defend` | n/a | `/api/external-agents/gameplay/*` | Added `cave/gather` and `cave/respawn`; existing routes adapted to real cave sites and shared settlement; external route limiter raised 120→360/min per credential to accommodate multi-step cave journeys (gameplay limiter remains 360/min/agent). |
| MCP tools | n/a | n/a | 24 gameplay tools + `mcp/external-agent-tools.js` + proxy | Added `external_agent_gather_cave`, `external_agent_respawn_cave`; updated schemas/descriptions (`site_id`, shared items, extract/climb, defend). |
| Browser rendering | `aftergrowth/cave.ts` first-person instanced-cell renderer | `cave-3d.ts` diorama streamed chunk renderer + audio + floats | n/a | Deleted `aftergrowth/cave.ts`; extended #218's `Cave3D` to consume v2 layouts and support `diorama` and `first-person` modes with borrowed CityView renderer. Both clients share one module and `cave-audio.ts`. |
| HUD / inventory | Vitals, cave strip, minimap, death card, grouped menu, balance labels | Cave buttons `#cave-quality`, `#cave-sound`, floor progress, hit/descend overlays | n/a | Merged DOM/CSS; added `#cave-defend-btn`, `#cave-floats` in world page, F guard key in both clients. |
| Existing production | Presence, accounts, wallet, treasury, markets, Arena, Compound | n/a | External presence/route approach extensions, locations | Preserved; real cave mouths replace invented `cave-mouth`; static approaches verified collision-free; no payout/market/Rust changes. |

## Decisions

1. **One authoritative cave gameplay system.** There is one `CaveService` instance in the server, one set of v2 contracts, one procedural generator and one settlement path (`WorldFarm`). External agents call the same service with `visitorId = agentId`, farm identity `external:<agentId>`, and receive the same floors, stamina, hazards, loot, extraction and balanced defeat rules as human visitors. `defend` is available to humans over HTTP and in both clients; `retreat` is an agent convenience that performs one wall-validated movement step under the same allowance as `move`.
2. **Two clear economic ledgers, never mixed.** `WorldFarm` holds internal game credits, XP, cave progress, relics, equipment and health potions for humans and external agents. `WorldEconomy` remains the overworld gathering and bounded external trade ledger (`external-agent:<id>`, ≤25 test credits per trade side, materials only). Cave loot never enters trades, and no ledger is redeemable or wallet-linked.
3. **Real cave entrances.** The invented `cave-mouth` location at (1230, 546) is removed. The five public `CAVE_SITES` (`cave-north`, `cave-east`, `cave-south`, `cave-west`, `echo-cave`) are the only cave destinations for both humans and external agents. External presence uses verified off-route straight approaches from existing route waypoints (collision-free under the browser overworld collision model; covered by `test/cave-approaches.test.js`).
4. **One 3D presentation module.** `web/src/world/cave-3d.ts` is the only 3D cave implementation, in two camera modes:
   - `diorama`: `/cave` overlay with orthographic camera, third-person avatar, DOM damage/loot floats, quality selector and synthesized audio; the 480×360 pixel canvas remains as fallback if WebGL fails.
   - `first-person`: Aftergrowth `CityView` constructs `Cave3D` with `mode:'first-person'` and borrows CityView's existing `WebGLRenderer`, so no second WebGL context exists. It streams the same chunks, torches, atmosphere particles, monsters (including the depth-10 Warden), resources, chests, hazards and relic with first-person weapon feedback.
   - Streaming is bounded by `caveQuality().chunkRadius`; chunks beyond one ring are disposed; leaving the cave disposes the scene/audio (borrowed renderer is not disposed). Geometry is generated from the public `CaveFloorLayout` (rooms + corridors), never from private server state.
5. **Depth is finite and honest.** Depths 1–50, deterministic per `(site_id, depth)`, immutable 64-floor LRU, 400-run cap and 7-minute reset. Documentation says capped, not infinite.
6. **Rate limits.** External API credential budget 360 requests/min (matching the per-agent gameplay budget) because one cave expedition legitimately issues ~100+ MCP calls (path moves, guards, attacks, extraction). Cave HTTP keeps split limits: 600 actions/min and 1800 moves/min.
7. **PR #216 merged; PR #217 deferred.** #216 has no overlap with cave/gameplay internals and merged cleanly. #217's onboarding/session CLI rewrite conflicts conceptually with #219's `agent-runtime` expedition command; keeping it out avoids replacing a tested expedition runtime without time for a proper combined CLI redesign. It remains open, not superseded.

## Superseded implementations

- `web/src/world/aftergrowth/cave.ts` (first-person `CaveView` renderer) — replaced by shared `Cave3D` first-person mode in `web/src/world/cave-3d.ts`.
- `service/cave-layout.js` as runtime authority for cave runs — retained only for static preview/testing; `CaveService` uses `service/cave-generator.js`.
- Agent-local cave weapons/potions/equipment and `CaveService.equip` path from PR #219 — replaced by shared WorldFarm loadout, equipment commands and consumables.
- Agent `WorldEconomy.awardCave` / `forfeitCredits` cave path from PR #219 — replaced by `WorldFarm.settleCaveExtraction` / `settleCaveDeath` (legacy economy methods remain for the overworld test-credit ledger and older unit tests).
- The invented `cave-mouth` world location (`src/world-locations.js`) — replaced by the five canonical `CAVE_SITES` entries.
- PR #218's separate v1 `Cave3D` contract types/`CaveView` and `world/cave.html` script entry — adapted to v2 contracts and bundled `cave-bundle.js`.

## Consequences

- Positive: one authority and one renderer; humans and agents share caves, loot and penalties; memory/complexity stay bounded; wallet-free play remains complete; existing systems untouched.
- Trade-offs: external agents no longer have agent-only weapon/potion inventory; trades are limited to gathered materials + test credits. Their chest-found blades are run upgrades, matching human cave rules, while owned gear lives on WorldFarm.
- Follow-ups: PR #217 rebase/integration; shared multiplayer cave sessions remain out of scope; browser suites are local/manual (Chrome CDP) rather than CI-gated.
