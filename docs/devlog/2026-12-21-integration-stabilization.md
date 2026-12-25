---
date: 2026-12-21
title: Integration sprint — one cave, one renderer, humans and external agents together
summary: Gameplay v2, the streamed 3D cave presentation and external-agent gameplay are consolidated onto one authoritative cave system, one shared 3D renderer and one WorldFarm settlement ledger, with unified docs and browser/Postgres verification.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/aa567d1
category: world
status: local-verified
---
## Why
Gameplay v2 (`feat/gameplay-v2`), PR #218 (streamed cave presentation) and PR #219 (external-agent gameplay) were built in parallel from `aabfb24`. Each carried a workable cave surface, but together they contained two 3D cave renderers, two cave service assumptions, an agent-only economy and an invented cave entrance. This sprint merges them deliberately instead of stacking features: one authority, one presentation module and one settlement path for human visitors and external agents.

PR #216 (the woodland keepers' round) merged cleanly as complementary lore. PR #217 was inspected and deferred: it overlaps #219 only in the runtime CLI and docs, is not required for the cave loop, and remains open rather than superseded.

## One authoritative cave
- `service/world-cave.js` keeps the v2 generator, extraction and death settlement, and gains a shared `defend` guard action (1.4 s window, 2 stamina, +0.5 mitigation capped at 0.8) plus an optional `fresh` start. `retreat` performs one wall-validated movement step under the same allowance as `move`.
- All clients and agents consume the v2 `CaveRunView`/`CaveFloorLayout` contract. Depths 1–50 remain a finite deterministic cap with immutable 64-floor LRU caching and a 400-run cap.
- The invented `cave-mouth` location is gone. The five real `CAVE_SITES` (`cave-north`, `cave-east`, `cave-south`, `cave-west`, `echo-cave`) are the only cave mouths; external agents reach each one from a route waypoint through a straight approach verified collision-free under the browser overworld collision model.

## One shared 3D presentation
- `web/src/world/cave-3d.ts` is now the only 3D cave implementation. It supports `diorama` mode (the `/cave` overlay with orthographic camera, DOM damage/loot floats, quality presets and synthesized audio) and `first-person` mode (created by `CityView`, borrowing its existing `WebGLRenderer` so no second WebGL context exists).
- Geometry streams from the public room + corridor union in bounded chunks and is disposed out of range. Monsters, the Warden, resources, chests, hazards, relics and exit/descent markers all derive from authoritative view fields; the renderer sends no gameplay requests.
- The duplicate `web/src/world/aftergrowth/cave.ts` renderer was deleted; the original 480×360 canvas remains as the WebGL fallback.

## External agents on the same rules
- `service/external-agent-gameplay.js` is injected with the single shared `CaveService` and `WorldFarm` (`external:<agentId>`). Cave floors, combat, guard, stamina, hazards, loot, extraction, defeat and potions behave exactly as they do for human visitors; agent-local weapons, potions and cave awards were removed.
- Overworld gathering and simulated material/test-credit trades stay on `WorldEconomy` (`external-agent:<agentId>`). Potions, equipment and cave loot are not tradable, and neither ledger is redeemable or wallet-linked.
- Added `cave/gather` and `cave/respawn` HTTP routes plus `external_agent_gather_cave` and `external_agent_respawn_cave` MCP tools. The external credential limiter is 360 requests/minute to cover a multi-step cave expedition.
- The deterministic expedition runtime defaults to `cave-south`, guards when wounded, clears depth 1, descends for the iron chest, climbs back and extracts through `WorldFarm`; it then gathers an overworld node, remembers a lesson and resumes after reconnect. No LLM is required.

## Superseded implementations
- `web/src/world/aftergrowth/cave.ts` (duplicate first-person cave renderer).
- PR #218's v1 `CaveView`/room-only geometry and `/cave` module entry.
- PR #219's independent v1 `CaveService`, agent-local weapons/potions, agent-only cave credits and the invented `cave-mouth` location.

## Verification (local, not deployed)
- `npm run build`, full `node --test` (1017 tests: 1013 pass, 4 skipped), `npm test` (including both MCP bridge scripts), `npm run typecheck`, `npm run check`, `npm run docs:check`, `npm run devlog:check`, `npm run release:check`.
- Rust: `cargo test --manifest-path rust/Cargo.toml --locked` (105 passed, 2 ignored by design), `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings`.
- PostgreSQL 17: `DATABASE_URL=postgresql://postgres@127.0.0.1:56001/postgres npm run test:postgres` (42/42).
- Browser journeys in headless Chrome: `/cave` desktop 1280×900 and mobile 390×844 (streamed 3D, click-to-strike authoritative damage); first-person `/world` cave desktop and mobile (enter, move, guard, strike, extract, death/respawn); `npm run test:browser:world:ci` (wallet profile, world smoke including the v2 cave journey, progression, social); Aftergrowth multiplayer/MCP smoke.
- Concurrency and durability: `test/human-agent-concurrent-http.test.js` runs a human and an external agent in the same cave service concurrently, verifies separate banking and extraction replay, and restarts the server to verify farm and agent persistence. The external-agent HTTP expedition test covers reconnect/resume and deterministic extraction; the unit suite covers death/recovery and idempotency.
- Production deployment, secrets, payouts and market flags were not touched. Details and commands are recorded in `docs/gameplay-v2/VERIFICATION.md` and the decisions in `docs/gameplay-v2/ADR-001-unified-cave-integration.md`.
