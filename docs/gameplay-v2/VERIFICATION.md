# Integration & stabilization sprint — verification record

Date: 2026-12-21
Branch: `integration/gameplay-v2-sprint`
Integration commits: `9708cbd` (cave unification), `9aefaab` (external agents),
`aa567d1` (browser journeys); docs/devlog follow this record.

This is **local verification only**. Nothing was deployed to production, no
production secrets, features, payout settings or market flags were changed, and
no live production or mainnet behaviour is claimed. The branch is ready to hand
to a performance agent after review.

Environment: macOS (Apple Silicon), Node.js v26.10.0, npm 11.19.1, Rust/Cargo
1.99.0, PostgreSQL 17.11 (temporary local cluster on port 56001), headless
Google Chrome 159.0.8154.110.

## Merge baseline and decisions

- Baseline `main` (`aabfb24`) was merged with `feat/gameplay-v2` (`3cab2cd`,
  `bfd0623`, `716b1d4`), PR #216 (`feat/aftergrowth-pilgrimage`), PR #218
  (`feat/cave-3d-presentation`) and PR #219 (`feat/agent-world-runtime-v2`).
  Merge commits preserve contributor history; no squash or force-push was used.
- PR #217 (`feat/agent-runtime-sessions`) was inspected and deferred. It
  overlaps #219 in the runtime CLI/docs but is not superseded and is not needed
  for the cave loop.
- Decisions and the pre-merge dependency/conflict map are in
  [`ADR-001-unified-cave-integration.md`](ADR-001-unified-cave-integration.md).
  The superseded implementation list is in the ADR and in
  [`INTEGRATION.md`](INTEGRATION.md#7-superseded-implementations-and-follow-ups).

## Automated suites (all executed)

| Suite | Command | Result |
| --- | --- | --- |
| Build (Rust, web, devlog) | `npm run build` | exit 0; `cave-bundle.js` 631.4 kB and `aftergrowth/index.js` 832.3 kB minified; devlog built with 120 milestones |
| Node unit/HTTP/integration | `npm test` | exit 0 — see counts below |
| — Node test runner | `node --test` | **1017 tests, 1013 pass, 0 fail, 4 skipped**, 30.1 s |
| — MCP stdio bridge | `node scripts/test-mcp-bridge.js` | `OK MCP stdio creates and advances a free arena with its saved scoped host session.` |
| — MCP external agents | `node scripts/test-mcp-external-agents.js` | `OK MCP external-agent tools authenticate with a scoped credential and submit one structured action.` |
| TypeScript | `npm run typecheck` (`tsc -p web/tsconfig.json --noEmit`) | exit 0 |
| JavaScript syntax check | `npm run check` | `Syntax checked 388 JavaScript files.` |
| Documentation links | `npm run docs:check` | `OK 251 Markdown files, 434 local links, 19 Mermaid headers.` |
| Development history | `npm run devlog:check` | OK after `npm run build` + `npm run devlog:timeline` |
| Public release safety | `npm run release:check` | `OK canonical domain, Postgres durability, Render safety flags, and provider-neutral production origin.` |
| Rust tests | `cargo test --manifest-path rust/Cargo.toml --locked` | 105 passed (across library, binaries and integration test binaries), 0 failed, 2 ignored by design |
| Rust formatting | `cargo fmt --manifest-path rust/Cargo.toml --check` | exit 0 |
| Rust lints | `cargo clippy --manifest-path rust/Cargo.toml --locked --all-targets -- -D warnings` | exit 0 |
| PostgreSQL persistence | `DATABASE_URL=postgresql://postgres@127.0.0.1:56001/postgres npm run test:postgres` | **42 tests, 42 pass, 0 fail, 0 skipped** |

The 4 skipped Node tests are the pre-existing local-validator/Solana payout
tests that skip without a local validator:
`local validator verifies exact funded pots, payouts and restarts across five
entry configurations`, `local submitted payout recovers from worker crash by
verification without a second broadcast`, `local partial refunds resume the
original transactions after worker crash`, and `RPC failure preserves an
unsubmitted intent and retries it after restart`. The 2 ignored Rust tests are
the same pre-existing ignored set as on `main`.

## Browser journeys (real headless Chrome, executed)

All browser commands ran against isolated local servers and real Vite/esbuild
bundles built from this worktree; none used mocked gameplay responses.

| Journey | Command | Viewport | Result |
| --- | --- | --- | --- |
| `/cave` shared 3D overlay | `node scripts/cave-browser-check.js` | 1280×900 desktop | PASS — `diorama`, quality `balanced`, 16 streamed chunks, 5 lights, 93 draw calls / 9,964 triangles at entry (95 / 9,968 in combat); click-to-monster walk sent real intents and reduced authoritative monster HP; no console errors |
| `/cave` mobile + fallback surface | `CAVE_VIEWPORT=390x844 node scripts/cave-browser-check.js` | 390×844 mobile | PASS — `diorama`, quality `low`, 9 chunks, 3 lights, 92 draw calls / 8,904 triangles; 480×360 pixel canvas retained underneath; no overflow/console errors |
| First-person 3D cave in `/world` | `node scripts/cave-world-browser-check.js` | 1280×800 desktop | PASS — enter real cave mouth, `first-person` mode borrowing CityView's renderer, 12 chunks, 13 draw calls / 2,590 triangles, W movement, F guard, E kill, extraction banking through WorldFarm, death overlay + respawn + re-extract; no console errors |
| First-person 3D cave, mobile | `CAVE_WORLD_VIEWPORT=390x844 node scripts/cave-world-browser-check.js` | 390×844 mobile | PASS — `first-person`, quality `low`, 6 chunks, 10 draw calls / 2,462 triangles; full journey including death and respawn at mobile size; no console errors |
| Full world browser CI harness | `npm run test:browser:world:ci` | desktop + two Chrome sessions | PASS — wallet profile (shortened address, copy, explorer, refresh, change, removal); world smoke (character, NPC profile, live render loop, Survival, RPS/TTT, **v2 cave entry/guard/E strike/extraction/return**, mobile joystick); progression (discovery rewards, Bazaar equipment, cave loadout, two-browser Sword Duel, mobile controls); social (chat, friends, invites, event registration, share card, reconnect history, mobile) |
| Aftergrowth multiplayer + MCP smoke | `AFTERGROWTH_TEST_WIDTH=640 AFTERGROWTH_TEST_HEIGHT=360 node scripts/aftergrowth-browser-smoke.js` | CI viewport | PASS (exit 0) — two guest sessions and an authenticated stdio MCP actor share authoritative coordinates; real MCP route, proximity entry, Rust competition and retained result; human reconnect and external result retention; 390×844 reduced-motion low quality loads with no horizontal overflow |

Notes on what the browser journeys prove:

- The browser never decides combat, loot or settlement. In both `/cave` and
  `/world`, the test asserts the **server** run changed after real clicks or
  key presses, and the 3D module has no fetch or cave API references
  (`test/cave-3d.test.js`).
- `/cave` keeps the original 480×360 canvas as the fallback and switches to
  `2d` mode if WebGL cannot start; the CI harness runs Chrome with
  `--disable-gpu`, exercising that fallback while the dedicated cave journeys
  exercise both streamed 3D modes.
- Chunk counts stay bounded by `caveQuality().chunkRadius` (9–16 chunks at
  these viewports) and out-of-range chunks are disposed.

## Concurrency, reconnect, idempotency, death and restart evidence

| Requirement | Evidence | Result |
| --- | --- | --- |
| Human and external agent play concurrently | `test/human-agent-concurrent-http.test.js` — human starts `cave-east`, external agent walks to `cave-south` and enters the same shared service; both runs remain independent | PASS |
| Separate economic settlement | Same test — agent banks carried loot into `WorldFarm` under `external:<id>`; human account stays at 0 until its own extraction; `test_credits` stay on `WorldEconomy` | PASS |
| Extraction idempotency | Same test replays `leave_cave` with the same `request_id` (`duplicate: true`, no double credit); `test/external-agent-gameplay.test.js` also replays attack/exchange requests; `WorldFarm` settlement keys use `<run_id>:extract:<n>` | PASS |
| External-agent reconnect/resume | `test/external-agent-expedition-http.test.js` — new MCP process reconnects, reads retained memory/objectives/inventory, observes world and resumes the outstanding objective; `enter_cave` returns a live run with `resumed: true` | PASS |
| Deterministic controller without an LLM | Same expedition test runs `ExpeditionRuntime` in `memory` mode: walk real route → gather → enter `cave-south` → clear depth 1 → descend, loot iron chest → return to exit, climb, extract → remember lesson → reconnect | PASS (~22 s) |
| Death recovery | `test/external-agent-gameplay.test.js` — defeat loses carried loot, applies capped 10% rescue toll, preserves banked credits/gear/XP, records danger memory, fresh run starts at full HP; browser journey covers human death card + respawn + re-extract; `external_agent_respawn_cave` covers in-run respawn | PASS |
| Server restart persistence | `test/human-agent-concurrent-http.test.js` restarts the server on the same data directory and same session secret: human visitor cookie/farm cave progress persists; external credential, internal credits, cave entrances and durable memory persist; both can immediately start a new cave run; `npm run test:postgres` covers Postgres-backed stores | PASS |
| Existing preserved systems | `npm test` suites for presence/identity/wallet, Blockchain House, Transaction Observatory, Agent Markets, paper perps, Arena, Compound, persistence, MCP; full world browser CI (wallet profile, world, progression, social); Postgres suite; `release:check` | PASS |

## Preserved guardrails

- No real payouts were enabled and no production secrets/flags were changed.
  External-agent and cave credits are non-redeemable simulated/internal
  balances; `payout_eligible_credits` from cave play stays 0.
- The cave depth cap remains 50 and is documented as a finite deterministic
  bound, not infinite content. Floors are cached in an immutable 64-entry LRU;
  active runs are capped at 400; memory, discoveries, objectives, trades and
  event history are bounded.
- One authoritative cave system (`service/world-cave.js`, `service/cave-generator.js`,
  `WorldFarm` settlement) serves `/world`, `/cave` and external agents.
- One shared 3D cave implementation (`web/src/world/cave-3d.ts`) serves both
  camera modes; `web/src/world/aftergrowth/cave.ts` is deleted.
- No production deployment, no live-mainnet verification and no PR merge were
  performed in this sprint. PR #217 remains open and deferred. Shared
  multiplayer cave instances remain out of scope.

## Reproduce locally

```sh
npm ci
npm run build
npm test
npm run devlog:timeline
npm run typecheck
npm run check
npm run docs:check
npm run devlog:check
npm run release:check
cargo test --manifest-path rust/Cargo.toml --locked
cargo fmt --manifest-path rust/Cargo.toml --check
cargo clippy --manifest-path rust/Cargo.toml --locked --all-targets -- -D warnings

# With a local PostgreSQL:
DATABASE_URL=postgresql://postgres@127.0.0.1:56001/postgres npm run test:postgres

# Browser journeys (headless Chrome; desktop + mobile cave runs):
node scripts/cave-browser-check.js
CAVE_VIEWPORT=390x844 node scripts/cave-browser-check.js
node scripts/cave-world-browser-check.js
CAVE_WORLD_VIEWPORT=390x844 node scripts/cave-world-browser-check.js
npm run test:browser:world:ci
AFTERGROWTH_TEST_WIDTH=640 AFTERGROWTH_TEST_HEIGHT=360 node scripts/aftergrowth-browser-smoke.js
```
