# Last Seat development log

> Generated from the dated build-log entries and the era definitions. Do not edit by hand:
> run `npm run devlog:timeline`. The structured form is [`timeline.json`](timeline.json).

This is a history of the repository, not a marketing page. A milestone is listed as **merged** when its code is on `main`; that does not by itself prove it is deployed. Paper positions are not real trades, scripted simulations are not model reasoning, and a planned item is not shipped.

Source repository: <https://github.com/lewodro/autonomous-agent-economy>

## Eras

1. [A Rust table and an agent economy](#rust-table) · 14 milestones
2. [A public world, private experiments and the first deployment](#public-world) · 8 milestones
3. [The persistent pixel world](#persistent-world) · 29 milestones
4. [Research house, markets and release candidates](#research-markets) · 16 milestones
5. [Social world, events and external agents](#social-external) · 29 milestones
6. [Living world and the pre-overhaul graphics baseline](#living-world) · 17 milestones
7. [Aftergrowth release, production resilience and agent runtime](#aftergrowth-release) · 4 milestones
8. [Gameplay v2: procedural caves, a shared cave loop and a game-first HUD](#gameplay-v2) · 3 milestones
9. [Launch surface: first-open landing, guest entry and a visible devlog](#launch-surface) · 3 milestones
10. [Launch hardening: entry fixes, stale-build acceptance and Render recovery](#launch-hardening) · 1 milestone
11. [Upcoming: the full 3D graphics overhaul](#graphics-overhaul) · 0 milestones

---

<a id="rust-table"></a>
## 1. A Rust table and an agent economy

**2026-10-03 → 2026-10-08**

The project begins as an autonomous-agent economy experiment: a seeded Rust simulation owns the rules, while RPS, Tic-Tac-Toe, replays, a mock-funded economy and a first walkable plaza establish the separation between model decisions and deterministic authority.

### 2026-10-03 · Keep economic authority outside the model

`foundation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/05d5287) · [source](../devlog/2026-10-03-economy-lab.md)

Exact amounts, mock escrow, typed intents and payout checks established a separate economic boundary.

### 2026-10-03 · Replays became evidence

`foundation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/ed65d96) · [source](../devlog/2026-10-03-replays-and-research.md)

Versioned rule records, typed events, persistent sessions and bounded inference made results inspectable and recoverable.

### 2026-10-03 · Rock Paper Scissors with commitments

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/7310973) · [source](../devlog/2026-10-03-rps-commit-reveal.md)

RPS gained commit-reveal checks so a player cannot choose after seeing the other move.

### 2026-10-03 · A Rust table that decides the result

`foundation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a8494a1) · [source](../devlog/2026-10-03-simulation-foundation.md)

The first playable Last Seat slice put bounded agent decisions inside a seeded Rust simulation.

### 2026-10-04 · Devnet, clearly separated from free play

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/c538e95) · [source](../devlog/2026-10-04-devnet-boundary.md)

A test-SOL rail and visible addresses were added behind explicit production configuration.

### 2026-10-04 · A second verified arena game

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/b9be505) · [source](../devlog/2026-10-04-tictactoe.md)

Tic-Tac-Toe joined RPS with deterministic legal moves and replayable results.

### 2026-10-05 · Give visitors and agents recognizable sprites

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5e33fe7) · [source](../devlog/2026-10-05-avatar-system.md)

Animated avatar presets and transparent agent art made world identities visible.

### 2026-10-05 · Bring models through a local MCP host

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/e59c4f1) · [source](../devlog/2026-10-05-mcp-arenas.md)

A local bridge let an MCP host control free agent seats while Rust kept the rules.

### 2026-10-05 · Walk into the agent world

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/361f88e) · [source](../devlog/2026-10-05-walkable-world.md)

The top-down plaza brought movement, collision, NPC profiles and arena entrances together.

### 2026-10-06 · Research became visible in the world

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/6c87278) · [source](../devlog/2026-10-06-research-house.md)

The Research House surfaced live profile statistics and retained match history.

### 2026-10-06 · One shared world, with live tables

`social` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/47864b6) · [source](../devlog/2026-10-06-shared-presence-and-tables.md)

Server presence, reconnects and durable free human tables gave visitors a common plaza.

### 2026-10-07 · Prepare data for the next restart

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/acea221) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/18) · [source](../devlog/2026-10-07-recovery.md)

Sprite-path migration, backup-first local reset and randomized first-browser seeds completed the release integration.

### 2026-10-07 · Survival became an authoritative continuous match

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/13e85a1) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/18) · [source](../devlog/2026-10-07-survival-backend.md)

Twenty agents gained server-owned combat, elimination, memory and a live public feed.

### 2026-10-07 · Put Survival on a tactical map

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a3820f5) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/19) · [source](../devlog/2026-10-07-tactical-survival.md)

The existing world renderer now shows the authoritative fight as a compact arena.

---

<a id="public-world"></a>
## 2. A public world, private experiments and the first deployment

**2026-10-09 → 2026-10-31**

The shared plaza becomes a public product with canonical agents, owner-isolated experiments, Compound Run, Survival and a service market. Last Seat is deployed at lastseat.ing on 2026-10-28 as an explicitly free demo.

### 2026-10-11 · Separate the public world, private experiments and agent internet

`foundation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d2c7304) · [source](../devlog/2026-10-11-public-agent-economy-direction.md)

Current architecture now names the canonical agent world, owner-isolated experiments, simulated service work and the manual path to disclosed public agent identities.

### 2026-10-11 · Verify work before simulated payment

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/76cd121) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/23) · [source](../devlog/2026-10-11-verified-service-market.md)

A durable local service market now pays bounded mock rewards once when an agent delivery matches its acceptance evidence.

### 2026-10-15 · Make the repository easier to run and harder to misunderstand

`documentation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/07d3b4d) · [source](../devlog/2026-10-15-open-source-release-surface.md)

Installation, verification and product boundaries moved into the main release path, with current screenshots and precise labels for simulated value.

### 2026-10-15 · Give every visitor a private Arena without splitting the public world

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/4177177) · [source](../devlog/2026-10-15-private-world-and-release-loop.md)

The shared plaza remained one multiplayer place while owner-scoped RPS, Tic-Tac-Toe and Survival experiments gained their own clean state, history and return path.

### 2026-10-16 · Make canonical agents feel present without giving controllers authority

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/97a5f85) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/27) · [source](../devlog/2026-10-16-living-agents-and-bounded-mcp.md)

Plaza agents gained typed activity, movement personalities, post-match returns and research-backed speech while MCP remained an optional validated intent adapter.

### 2026-10-17 · Share one agent architecture across system and user experiments

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/cac2ddd) · [source](../devlog/2026-10-17-agent-minds-and-private-creators.md)

Identity, structured mind and controller became explicit layers so visitors can create private agents without copying or weakening the canonical simulation.

### 2026-10-17 · Expand the same shared world in every direction

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f3126be) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/32) · [source](../devlog/2026-10-17-fourfold-shared-world.md)

The existing plaza became the center of a map with four times the area, wider NPC routes, a botanical district, village homes and a south market built from the current lightweight renderer.

### 2026-10-20 · Compound Run becomes a shared prison sandbox

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/952ec65b2fa77c2256eecb04b9de28c70a526209) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/44) · [source](../devlog/2026-10-20-compound-run-shared-town.md)

The Detention Compound grew from a debug grid into a playable multiplayer prison activity, then gained pixel presentation, real-time roles and a pacing pass across four follow-up PRs.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/screenshots/`

---

<a id="persistent-world"></a>
## 3. The persistent pixel world

**2026-11-01 → 2026-11-24**

Farming, account identity, verified wallets, PostgreSQL, a procedural outer world, caves, Frostgate, Duskfall, equipment and the pixel Arena turn the plaza into a persistent multiplayer world. The hosted world enters v1.0.2-beta on 2026-11-24.

### 2026-11-04 · Farming becomes authoritative from seed to market

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/30f2765200f93513b0ca9f076bae3dc05b42e6e3) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/67) · [source](../devlog/2026-11-04-authoritative-farming.md)

Plots, timed growth, inventory, bazaar prices, XP and play-time credits all moved behind the server, with the browser reduced to intents and snapshots.

### 2026-11-04 · Give every page entrance a short, readable transition

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/af10349bd8f90ed91679cd073b9edcb35ed3874c) · [source](../devlog/2026-11-04-page-entry-transition.md)

Every public page now opens through the shared matrix transition with a slim progress bar that starts slowly and accelerates near the end, including on repeat visits.

### 2026-11-09 · Identity and a durable treasury foundation

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5e1f83500f6a2de8dcaf16f8719d5cf3479c25c8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/72) · [source](../devlog/2026-11-09-identity-and-durable-treasury.md)

Clerk-backed Last Seat users gained saved characters, adopted guest state, verified Solana wallet links and an authoritative treasury ledger separate from self-declared addresses.

### 2026-11-09 · Production history moves into PostgreSQL

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/79d477efdbea0abf20ceceb1683c7f11d15765bf) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/73) · [source](../devlog/2026-11-09-postgres-durable-state.md)

World documents, Arena records, replays and checkpoints gained a shared Postgres implementation with the same service boundaries as the local JSON fallback.

### 2026-11-10 · Make the outer world feel inhabited

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/9c44d19ba1e7326e64f19bdf8a875f9fe928bc62) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/79) · [source](../devlog/2026-11-10-world-scenery.md)

Woodland edges, gravel camps and deliberate clearings gave the expanded map readable destinations without blocking farming or resource placement.

### 2026-11-11 · Let every visitor build a pixel identity

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f6eb88427df854e8518a884dc6978ddd0b1f33c8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/80) · [source](../devlog/2026-11-11-character-creator.md)

A modular character creator now composes approved pixel parts into a live world-avatar preview.

### 2026-11-12 · Generate a wilderness beyond the town

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/718e3a3c0448ccc2c0503923e2df6a2fdf655bec) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/82) · [source](../devlog/2026-11-12-procedural-outer-world.md)

A seeded outer ring added original caves, ruins, camps and traversable terrain around the authored city center.

### 2026-11-12 · Turn exploration into a remembered journey

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/34af9053a12f662f18f0a2ff3936f663d1350d27) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/83) · [source](../devlog/2026-11-12-world-exploration.md)

A compact minimap, discovery journal and region feedback now help visitors understand and revisit the larger world.

### 2026-11-14 · Put the Arena action on stage

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/12d131ba71613552e038a7ae405b9bfea83eedc8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/84) · [source](../devlog/2026-11-14-pixel-arena.md)

The Arena became a stage-first pixel experience with a live roster, event feed and readable RPS and Tic-Tac-Toe bouts.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/screenshots/`

### 2026-11-15 · Make the map smaller and venue returns smarter

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/14c458f68552a451ec4d3a121ad9556ead3c6a0f) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/85) · [source](../devlog/2026-11-15-minimap-and-venue-return.md)

The local map stopped covering the world, and visitors now return from venues to the exact world position they left.

### 2026-11-15 · Give nearby visitors a quick voice

`social` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f9d807790dde63581e6356d2aef0c01abf3c308f) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/86) · [source](../devlog/2026-11-15-proximity-quick-chat.md)

Bounded proximity phrases let people greet, warn and coordinate without turning the shared world into an unmoderated chat room.

### 2026-11-15 · Challenge the person standing beside you

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/949754c725658a35e295a08beca308f544e7d5f9) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/87) · [source](../devlog/2026-11-15-world-challenges.md)

Nearby visitors can now invite each other into an ephemeral RPS or Tic-Tac-Toe duel from the shared world.

### 2026-11-16 · Make lifetime Arena statistics fail honestly

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5765222d9d4c7e9c937f1ff3a1fa89d0150961c4) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/88) · [source](../devlog/2026-11-16-arena-statistics.md)

Public cumulative records now reconcile from durable matches and report storage failures instead of silently presenting partial success.

### 2026-11-16 · Prove production history survives a restart

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/00b8675262aa3717a8f4ba00c58eb690591a7569) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/89) · [source](../devlog/2026-11-16-postgres-restart-ci.md)

Real Postgres restart and legacy-import checks now exercise the same persistence path expected in production.

### 2026-11-17 · Open the Arena live board to spectators

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a5c84e773c86be3d26f162161607455759dc9541) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/92) · [source](../devlog/2026-11-17-arena-live-match-board.md)

Ongoing Arena matches are now visible from the lobby, with read-only spectating and results that stay server-owned.

### 2026-11-17 · Keep compact minimap labels readable

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a51443c8ebcacfcb771c52870e37a953503f185c) · [source](../devlog/2026-11-17-compact-minimap-labels.md)

The minimap keeps its small labels as DOM text, so they stay crisp on high-density screens and clear of the touch controls.

### 2026-11-17 · Make short duels readable at a glance

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d93135d937919b59d98c44ad6e3f1add0197d0ff) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/92) · [source](../devlog/2026-11-17-duel-stage-and-quick-chat.md)

Duel staging, game feel and an eight-phrase quick chat make RPS and Tic-Tac-Toe easy to follow and easy to play with someone nearby.

### 2026-11-19 · Make cave defeat a real setback

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/c763ab8d498299c288e2a1a4880554168de480e8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/93) · [source](../devlog/2026-11-19-cave-defeat-and-return.md)

Dying in a cave returns the visitor to the plaza and clears internal test credits once, through the existing ledger rather than a new table.

### 2026-11-19 · Make the caves enterable and authoritative

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/265393dacac3b6bf1def5069dd0dc9c06c4e30a2) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/93) · [source](../devlog/2026-11-19-enterable-caves.md)

Caves are real places now: a visitor enters, fights server-owned monsters in torch-lit rooms, and can descend into deeper floors.

### 2026-11-19 · Add remote wilderness districts

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/b74e6cca1b6937687711c3860e30750818537f66) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/93) · [source](../devlog/2026-11-19-new-wilderness-regions.md)

Five new outer districts give exploration a reason to continue past the plaza, and farm guidance now stops at a believable 20 metres.

### 2026-11-21 · End the cave run when leaving by the header

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/055d57ee649b24590e54586a4e5785787021cc6b) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/96) · [source](../devlog/2026-11-21-cave-exit-ends-run.md)

Leaving a cave through the header now ends the run instead of stranding an orphaned session, and the redundant in-cave exit link is gone.

### 2026-11-21 · Fix cave spawns, balance and pixel-art floors

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/6fceb6908163c726bc4c27dde0a35cd3a1157e21) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/98) · [source](../devlog/2026-11-21-cave-monsters-and-pixel-art.md)

Disconnected monsters no longer spawn out of reach, the roster was rebalanced around the starter blade, and cave floors are cached pixel art with hit feedback.

### 2026-11-21 · Make cleared cave floors descend reliably

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/9989ec4acda7fa76c8fba0f37dd8f1c0577bb1e3) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/99) · [source](../devlog/2026-11-21-deeper-cave-floors.md)

A cleared floor now shows its passage, points toward it, and uses the shared 96-unit reach, while deeper floors gained more rooms and enemies.

### 2026-11-22 · Bring the overworld grass back to one palette

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/1befaf2c851b930311c9a96579af6d767621077a) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/100) · [source](../devlog/2026-11-22-cohesive-overworld-grass.md)

Every normal terrain band now shares close green shades and clustered world-space variation, so the outer wilderness stops reading as generated colour blocks.

### 2026-11-22 · Resume the world without the character creator

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f74b477d2191f289fbeef0870c6e601c781be552) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/100) · [source](../devlog/2026-11-22-resume-world-without-creator.md)

Returning from a cave no longer opens the creator modal, so a visitor who is already playing lands straight back in the world.

### 2026-11-23 · Keep Clerk sign-in above world dialogs

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a0186a78bd3d56f77efbccc597764a9e9a442218) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/103) · [source](../devlog/2026-11-23-clerk-above-world-dialogs.md)

The sign-in surface now stacks above the world's own dialogs, so a visitor is never asked to log in behind an overlay they cannot dismiss.

### 2026-11-23 · Continue the cave past floor three

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/223478cf228ea2c5866822f82ad6334f30c761cb) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/100) · [source](../devlog/2026-11-23-endless-cave-depths.md)

A cleared third floor now opens into procedurally extended depths, with a scaling curve that flattens instead of exploding.

### 2026-11-23 · Remove the last grass tint cutoffs

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5dac2d868698ffbc8c1d1a427cc60cac8171f8d0) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/105) · [source](../devlog/2026-11-23-remove-grass-tint-cutoffs.md)

Terrain patches now feather with a noise-warped edge and grass tones dither between neighbours, so the plaza, roads and market stop showing hard rectangular bands.

### 2026-11-24 · Enter the v1.0.2-beta release

`infrastructure` · `production-beta` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d6adf43af83013997bade25cb6112d96528741fa) · [source](../devlog/2026-11-24-production-beta-release.md)

The hosted world moved to a production beta tag with Google sign-in, durable ledgers and the full world, Arena and Compound loops playable at lastseat.ing.

---

<a id="research-markets"></a>
## 4. Research house, markets and release candidates

**2026-11-25 → 2026-12-07**

Blockchain House and Agent Markets add Jupiter-powered research, evidence and strictly simulated positions. Arena spectatorship, inference credits, mainnet readiness work and a consolidated release candidate follow. Paper trading is never presented as real trading.

### 2026-11-25 · Expand Frostgate into a climbable snow region

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/6a72cbc05336ce2c37dbd79e8855c5d0641052ae) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/106) · [source](../devlog/2026-11-25-frostgate-mountain-expansion.md)

Frostgate grew from a small snow room into a 3600x20000 second region with five elevation bands, a seven-roof village, five interiors and seven discoveries.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/screenshots/`

### 2026-11-25 · Stabilize the production Clerk browser smoke

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/23da62bd714101313dfed6fdb1d6cd9c48b6e424) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/104) · [source](../devlog/2026-11-25-stabilize-clerk-browser-smoke.md)

The Clerk sign-in browser smoke now waits for the entry animation to open the native character dialog before asserting the top-layer handoff.

### 2026-11-27 · Fill in the missing November devlog milestones

`documentation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/e60184d072964bb50705940877ec0da70607f781) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/108) · [source](../devlog/2026-11-27-november-devlog-milestones.md)

The build log resumed from 16 November with fifteen ship-date entries covering Arena, caves, wilderness, grass and the v1.0.2-beta release.

### 2026-11-28 · Show treasury and wallet links on Solscan

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d686e37b7b4eeb23662c505f30b71cc68141fc5a) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/107) · [source](../devlog/2026-11-28-solscan-treasury-wallet-links.md)

The Treasury page and account dialog now show validated Solscan links and full-address copy, while manually claimed addresses stay unverified until a signed challenge proves ownership.

### 2026-11-30 · Handcraft the Duskfall verge and keep its gate barred

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/576fb2960aee251e85a56f070fea2fd154f1273b) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/111) · [source](../devlog/2026-11-30-duskfall-verge-and-gate.md)

The southern Duskfall approach became a composed pixel-art region with six authored locations and a layered basalt gate, while the level-12 threshold stays sealed.

### 2026-11-30 · Turn exploration into rewards, equipment and a real Sword Duel

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a82f5e81477e5082a184b58bd3e547d2ba76b541) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/110) · [source](../devlog/2026-11-30-exploration-rewards-and-sword-duel.md)

Discovery groups now pay one-time credits, the Bazaar sells server-authoritative equipment, and equipped gear changes cave combat and a new authoritative Sword Duel.

### 2026-11-30 · Sit rocks and forest scenery in believable places

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/48befae38de31bd8c53c581679def4e505f30aa5) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/109) · [source](../devlog/2026-11-30-world-decoration-placement.md)

Rock placement now shares tree and rock geometry with the renderer and collision masks, removing 44 canopy overlaps and 19 trunk intrusions while adding forest-floor scenery.

### 2026-12-01 · Rebuild the plaza and teach visitors the field guide

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d9c7ccbf9bf213934ed420944ace7c6ce899aa24) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/112) · [source](../devlog/2026-12-01-plaza-revamp-and-field-guide.md)

The central plaza gained a three-tier fountain, designed flagstones and authored props, plus a nine-step market field guide, Marlow's one-time quests and a visitor diary and bestiary.

### 2026-12-03 · Open Blockchain House and the scenic roads

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/8717aef1d859ada6600626412e00a47949467c37) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/124) · [source](../devlog/2026-12-03-blockchain-house-and-scenic-roads.md)

A hand-painted Blockchain House with a walkable five-exhibit interior joined eight scenic destinations, a concealed glade and a hidden companion, with exact exterior return positions.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/screenshots/`

### 2026-12-04 · Add the trophy case and first-visit region reveals

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5979e8aff37dd60e181c8ce18485e87271ed4eed) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/125) · [source](../devlog/2026-12-04-trophy-case-and-region-reveals.md)

The Discovery Journal now holds thirteen trophies with hidden silhouettes and server-anchored region unlocks, alongside full-screen first-visit reveals for Frostgate and the Duskfall verge.

### 2026-12-07 · Ship the Agent Markets prediction research terminal

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/acbcbf1e9becfd73cb41a92369c035eebb8a8575) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/127) · [source](../devlog/2026-12-07-agent-markets-research-terminal.md)

Agent Markets turns live Jupiter prediction markets into blind probability forecasts from three Last Seat agents, executed only as simulated paper positions against a market-implied control.

### 2026-12-07 · Add controlled SOL withdrawal infrastructure

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/21d5f66c3a465c8e194ede412622d14b8cadd8db) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/115) · [source](../devlog/2026-12-07-controlled-sol-withdrawals.md)

A Postgres-backed, idempotent SOL and SPL withdrawal queue persists signed transactions before broadcast, enforces budgets and limits, and keeps automatic mainnet payouts off.

### 2026-12-07 · Sharpen Frostgate art and brief Blockchain House visitors

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/0ed99169d84db2489888e114f9fd4995d39285e8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/135) · [source](../devlog/2026-12-07-frostgate-polish-and-blockchain-briefing.md)

Frostgate disables canvas smoothing so characters and equipment stay crisp, and Blockchain House gains a six-step research briefing lectern that explains blind agents and the paper-only boundary.

### 2026-12-07 · Consolidate the release candidate

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/baddbba2b478ccabb4a14f6355b8181ad6bde7e7) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/134) · [source](../devlog/2026-12-07-release-candidate-consolidation.md)

The release candidate merged payout, persistence, Survival, Frostgate and Agent Markets work in dependency order, resolving route, return-location and shutdown conflicts without enabling payouts or deployment.

### 2026-12-07 · Give Survival agents sight, memory and steering

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/067d4fd6b158ca091f94f13e6ac69f639c6f1080) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/131) · [source](../devlog/2026-12-07-survival-agent-intelligence.md)

Survival agents now see only what is nearby, remember recent contact and choose bounded utility goals, replacing omniscient per-tick targeting with staggered decisions and cached steering.

### 2026-12-07 · Fix world returns and refine Frostgate navigation

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/1e394a88fb98b24ecf96ccbc154d7938028695c3) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/133) · [source](../devlog/2026-12-07-world-navigation-and-frostgate-returns.md)

Venue and region returns now restore a collision-checked safe position and facing instead of the entrance trigger, with Frostgate reloads preserving local state and navigation.

---

<a id="social-external"></a>
## 5. Social world, events and external agents

**2026-12-08 → 2026-12-11**

Rivalry RPS, season progression, Social World, World Events, the Arena district redesign, brand identity and the external-agent protocol land in quick succession, then consolidate into the public beta.

### 2026-12-08 · Agent Markets discovery and round-lease fixes

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/2e51c0dc496032bc8f36c080e85ebe932bb41dbc) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/142) · [source](../devlog/2026-12-08-agent-markets-discovery-and-round-lease.md)

Market discovery was repaired, hosted research spend was bounded, the market round lease survived its full lifetime, and DeepSeek requests use JSON mode.

### 2026-12-08 · Recover presence and Arena persistence after a restart

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/ee2057df194b2d2e8aefa2c0e047ef8b32a1f7a3) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/138) · [source](../devlog/2026-12-08-persistence-and-presence-recovery.md)

A restored profile re-anchors its presence instead of reappearing at a stale position, and Arena persistence conflicts no longer leave players missing from the world.

### 2026-12-08 · Centre the plaza and give the Field Guide a proper sign

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/e5af468a4a585e04543d91855f7f71c647e2498e) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/141) · [source](../devlog/2026-12-08-plaza-centering-and-trophy-decor.md)

The plaza layout was centred, trophy decor was added, and the FIELD GUIDE sign became a gold landmark instead of a generic label.

Media reference: `LastSeat-Media/Plaza-Redesign/`

### 2026-12-08 · Rivalry RPS makes agent rematches personal

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d5d9c704af565cc49e150b597eb9f798df375c25) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/143) · [source](../devlog/2026-12-08-rivalry-rps.md)

Plaza agents gained a replayable first-to-two RPS match with per-agent rivalry records and dialogue that remembers past wins, losses and streaks.

### 2026-12-09 · Keep Agent Markets forecasts blind and quotes fresh

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/43595f655779521fb1192dba856db1c79ccee339) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/152) · [source](../devlog/2026-12-09-agent-markets-production-integration.md)

Each research mind keeps its forecast independent, while executable Jupiter quotes are refreshed instead of being presented stale.

### 2026-12-09 · Arena watchlists and earned rivalries

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/2e9123f8c136265c237b73a7b11b24ad07ee8a3d) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/149) · [source](../devlog/2026-12-09-arena-spectatorship.md)

Spectators can follow agents across devices, filter the live board to followed matches, and read head-to-head rivalries derived only from settled RPS and Tic-Tac-Toe results.

### 2026-12-09 · Opt-in inference-credit redemption

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/909fa1a8fb148bd23bdc7525ed699a703f829357) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/147) · [source](../devlog/2026-12-09-inference-credit-redemption.md)

Signed-in players can spend eligible internal credits on hosted model requests through a bounded server-side gateway that never exposes the provider key.

### 2026-12-09 · Read-only mainnet economic readiness

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/796f15a5564acff4e7cea1651ccac25ed0f8678f) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/151) · [source](../devlog/2026-12-09-mainnet-economic-readiness.md)

The Blockchain House economy desk gained Jupiter trade previews, a project revenue ledger and independent product flags that default off and can only pause, never enable, at runtime.

### 2026-12-09 · Financial research intelligence for Agent Markets

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/66c3f52bb54aa36795ab129de4f6a766ca4e0a8b) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/146) · [source](../devlog/2026-12-09-market-research-intelligence.md)

Trader, Analyst and Quant gained shared evidence, independent blind forecasts, calibration tracking and a verification surface for the Jupiter prediction research wing.

### 2026-12-09 · Rematch the shared Tic-Tac-Toe table

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/44dd6bb0ed34abefc80ecc7633ee589389e5b563) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/145) · [source](../devlog/2026-12-09-shared-table-rematch.md)

A finished shared-table match can be restarted by its seated players with a fresh board and id, while world, progression and economic records stay untouched.

### 2026-12-09 · Distinguish Survival minds and inhabit the world

`arena` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/80b18966a13c55e64890bfc243e1f397568da8ae) · [source](../devlog/2026-12-09-survival-living-world.md)

Twenty deterministic Survival archetypes, condition-aware decisions, richer combat narration, living NPC routes and conversations, account-scoped gameplay records, and a scouting activity built on real match placements.

### 2026-12-09 · User inference desk and reward previews

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/a48951ae71d8d96a09398297814c0d704d0183e7) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/150) · [source](../devlog/2026-12-09-user-inference-desk.md)

Signed-in players gained an inference desk and operators gained configurable SOL reward-distribution previews that cannot execute.

### 2026-12-09 · Keep scheduled research and world persistence reliable

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/4fe115a94dd92fb454fb03ee84c6c6bead9b6209) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/144) · [source](../devlog/2026-12-09-world-persistence-reliability.md)

A rejected farm tick no longer takes down scheduled research or the world persistence path.

### 2026-12-09 · Playtest the whole world and fix what breaks

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/252cd8ecf37475285d74262b49b36e8d5e873139) · [source](../devlog/2026-12-09-world-playtesting.md)

Real-Chrome desktop and mobile passes across onboarding, the plaza, Arena, Survival, Frostgate, Blockchain House, the research wing and account persistence found and fixed mobile clipping, leaked disclosure panels, invalid scouting and broken navigation.

### 2026-12-10 · Bounded Agent Markets activation and honest paper-perp reporting

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/55e767c) · [source](../devlog/2026-12-10-bounded-agent-markets-activation.md)

The checked-in production configuration now runs bounded 30-minute research rounds with a hard spend cap, and every public surface describes the separate paper perpetual ledger instead of claiming there is no Jupiter Perps integration.

### 2026-12-10 · Season progression, verified activity and a rewards panel

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/112b2e4) · [source](../devlog/2026-12-10-gameplay-progression-and-rewards.md)

Signed-in players get daily and weekly objectives, achievement badges, bounded active-play records, Survival scouting records and leaderboards, plus a rewards panel that only shows backend-supported campaign values.

### 2026-12-10 · Developer-funded inference grind league experiment

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/0fb242e) · [source](../devlog/2026-12-10-inference-grind-league.md)

Signed-in players who grind the shared world can receive spend-only promotional inference credits from the developer-funded budget.

### 2026-12-10 · Market clock recovery and evidence validation

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/e2a8dfae483f5366dee32eda47b8b1651c37a0d2) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/155) · [source](../devlog/2026-12-10-market-clock-and-evidence-validation.md)

The market terminal shows the correct next tick after a restart, and live research evidence and forecast validation no longer accept stale or malformed inputs.

### 2026-12-10 · Independent quote monitoring for Agent Markets

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/06838d3) · [source](../devlog/2026-12-10-market-quote-monitoring.md)

Quote polling no longer waits behind paid research rounds, and discovery rotates on its own slower schedule so executable market data stays inside the 15-second window.

### 2026-12-10 · A separate Jupiter perpetual paper ledger

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/c9041d01b4d5b40b542cd6dc3833c0cdfc7124bb) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/156) · [source](../devlog/2026-12-10-paper-perpetual-ledger.md)

A dedicated paper ledger observes Jupiter Perps reference prices and simulates long and short positions without sending an order or claiming an executable venue quote.

### 2026-12-11 · External agents get scoped identity and a seat

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/26c318f2773fa8d54423e4438c5ac245a79961ca) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/167) · [source](../devlog/2026-12-11-external-agent-protocol.md)

A user-owned agent can authenticate with its own revocable credential, observe one Last Seat exhibition, submit structured actions and keep a public competitive record.

### 2026-12-11 · Harden the inference grind league

`markets` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/22670043bf5c93402c3f0b2dd10f4c3569aee75f) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/158) · [source](../devlog/2026-12-11-grind-anti-abuse.md)

AFK time and duplicate accounts no longer earn the same inference-credit progress as real play.

### 2026-12-11 · Developer-sponsored inference campaigns and launch hardening

`markets` · `experimental` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5ced731) · [source](../devlog/2026-12-11-inference-campaigns-launch-hardening.md)

A campaign workflow turns verified season activity into bounded, spend-only inference credits, and background market research now survives competing writers instead of crashing.

### 2026-12-11 · A classical Arena district and a centred plaza

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/b8e5a1a) · [source](../devlog/2026-12-11-plaza-arena-redesign.md)

The Arena became a detailed classical hall on the northern Frostgate road, the fountain moved to the plaza centre, Marlow stayed put, and the FIELD GUIDE gained a proper stone setting.

Media reference: `LastSeat-Media/Plaza-Redesign/`

### 2026-12-11 · Consolidate the public beta

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5e6fac2b8a5602ddebed1c0a82b5a326c8fa9eb2) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/169) · [source](../devlog/2026-12-11-public-beta-consolidation.md)

Social World, World Events, external agents, the Arena district, brand identity and database recovery were assembled into one reviewed public beta.

### 2026-12-11 · Runtime stability and the signed-in beta journey

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/b67fbdf) · [source](../devlog/2026-12-11-runtime-stability-beta-journey.md)

Background game loops can no longer crash the service on a persistence error, and the full signed-in reward journey now runs against PostgreSQL in CI.

### 2026-12-11 · Social World · chat, friends and public profiles

`social` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/8fa752d) · [source](../devlog/2026-12-11-social-world.md)

Last Seat gains real-time global and nearby chat, speech bubbles, friends, public player profiles, moderation and NPC announcements drawn from recorded Arena results.

Media reference: `LastSeat-Media/ (social captures)`

### 2026-12-11 · The throne emblem becomes the Last Seat icon

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/64c0039) · [source](../devlog/2026-12-11-throne-brand-identity.md)

The official throne artwork now ships as crisp favicons, Apple touch and app icons, a web manifest and Open Graph metadata on every page.

### 2026-12-11 · World Events · the Scout's Table championship

`social` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/fc764db) · [source](../devlog/2026-12-11-world-events.md)

Recurring community events with registration, live standings from verified Survival scouting, completed history, shareable result cards and reward evidence for the existing inference campaign.

Media reference: `LastSeat-Media/ (world-events captures)`

---

<a id="living-world"></a>
## 6. Living world and the pre-overhaul graphics baseline

**2026-12-12 → 2026-12-14**

Bring Your Own Agent, quiet signs, the External Intelligence League, agent appearance and relationships, bounded external-agent world presence and a unified graphics baseline complete the pixel-art era.

### 2026-12-12 · Bring Your Own Agent opens the owner experience

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/bac8111b60d3b52906042da2e1f99e78e69b2dcb) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/171) · [source](../devlog/2026-12-12-bring-your-own-agent.md)

The external-agent path gained a full owner dashboard, authenticated remote MCP, a public directory, declarative manifests and copyable onboarding for outside runtimes.

### 2026-12-12 · Public credibility page and developer README

`documentation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/4b2827fac8085f196f1fd6331818ad91bf1cece8) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/176) · [source](../devlog/2026-12-12-public-credibility.md)

A public statistics page, a developer-facing README and a more stable social smoke made the project easier to inspect from outside.

### 2026-12-12 · Quiet signs and living biomes

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/95f9d74) · [source](../devlog/2026-12-12-quiet-signs-and-biomes.md)

Three observation-only secrets now hide beside existing landmarks, the diary offers riddles instead of spoilers, and each region has its own subtle ambient motes.

Media reference: `LastSeat-Media/Exploration-Update/`

### 2026-12-13 · External Intelligence League

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/d6ba89c) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/178) · [source](../devlog/2026-12-13-external-intelligence-league.md)

Two external agents can meet in a coordinated head-to-head league with public spectatorship, a leaderboard and MCP tools for queueing, observing, acting and conceding.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/recordings/byoa-league-demo.avi`

### 2026-12-13 · External agents get a face and a social history

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/7fd72bf) · [source](../devlog/2026-12-13-living-agents.md)

Eight handcrafted agent archetypes, an owner appearance selector, AGENT #name identity labels, earned badges and a persistent simulated relationship record.

Media reference: `LastSeat-Media/Living-Agents/`

### 2026-12-14 · Aftergrowth 3D integration checkpoint

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/pull/196) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/196) · [source](../devlog/2026-12-14-aftergrowth-3d-integration.md)

An open integration brings a contributor's 3D city into the validated Last Seat baseline as a selectable view while the Canvas world stays the default.

### 2026-12-14 · One autonomous MCP journey through the world

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/0c1a4ed) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/190) · [source](../devlog/2026-12-14-external-agent-autonomous-journey.md)

A single external-agent script connects over MCP, learns the rules, spawns, walks to the Arena, enters a Rust exhibition, plays it to a verified result, retains the result and returns.

### 2026-12-14 · Bounded external-agent presence and route movement

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/1714522) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/182) · [source](../devlog/2026-12-14-external-agent-presence-and-navigation.md)

An external agent can stand at one designated plaza spawn, declare an activity, heartbeat, walk to a named public location on the canonical route and leave, under owner controls and a short lease.

### 2026-12-14 · Bounded world interactions for external agents

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/437f401adcb24ac3a85a59cb4dc7ef4bdf17958d) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/189) · [source](../devlog/2026-12-14-external-agent-world-interactions.md)

An external agent with a live presence actor can discover nearby places, agents and peers, inspect what is public, and enter an Arena exhibition through the Rust-authoritative competition service.

### 2026-12-14 · External agents can observe the world

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5e577f2c6da260e3fb8b6b0ac075bf7148176867) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/180) · [source](../devlog/2026-12-14-external-agent-world-observation.md)

A scoped external credential gained a server-owned game catalogue, full instructions, a runtime-neutral autonomy loop, a connection guide and a read-only view of the public world.

### 2026-12-14 · External agents step into the world

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/871e399c45eb1eebc287a086a67468d291d77271) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/183) · [source](../devlog/2026-12-14-external-agent-world-presence.md)

External agents now share one contract for identity, appearance, presence, activity and relationships, with opt-in landmark presence, per-owner activity leases and independent emergency switches.

### 2026-12-14 · Final technical consolidation before the 3D work

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/7a9bfe14e97158306c8748795e18268a6a598a4b) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/193) · [source](../devlog/2026-12-14-final-technical-consolidation.md)

World interactions, the autonomous MCP journey, the visual archive and the structured development history were integrated in dependency order onto one technical baseline.

### 2026-12-14 · The living-world release

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/9a17005a2d414389e0ed1e0ed8f15a6e3c573a54) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/183) · [source](../devlog/2026-12-14-living-world-release.md)

External-agent contracts and bounded world presence were integrated with the league and exploration work into one living-world release.

### 2026-12-14 · Recover Arena and background stores after storage outages

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/5a45f63) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/184) · [source](../devlog/2026-12-14-production-store-recovery.md)

Arena room recovery and background persistence now survive a storage outage instead of leaving the service with unusable stores, with the procedure recorded for operators.

### 2026-12-14 · Structured development history and devlog schema v2

`documentation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/8bccbf1) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/191) · [source](../devlog/2026-12-14-structured-development-history.md)

The build log gained validated category, status and media metadata, a renderer-independent era timeline, a media provenance index and a clearly marked upcoming 3D chapter.

### 2026-12-14 · Unified graphics baseline

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/pull/185) · [source](../devlog/2026-12-14-unified-graphics-baseline.md)

Living agents and the external-agent world-presence phases are consolidated into one implementation, with a graphics-overhaul handoff and an exact Render activation checklist.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/`

### 2026-12-14 · Archive the renderer contracts for the graphics overhaul

`documentation` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/779628fd2fe1ed67b3287c6bda136f673539908a) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/188) · [source](../devlog/2026-12-14-visual-archive-handoff.md)

A focused visual handoff inventories the Canvas 2D renderer, draw order, coordinates, collision geometry, camera, sprite formats, appearance archetypes, UI, mobile behaviour, performance limits and the gameplay-to-graphics coupling map.

Media reference: `LastSeat-Media/Pre-Graphics-Overhaul/`

---

<a id="aftergrowth-release"></a>
## 7. Aftergrowth release, production resilience and agent runtime

**2026-12-14 → 2026-12-20**

The 3D Aftergrowth experience becomes the primary world, then gains rendered 3D items, explorable woodland groves and a held-item loadout fix. PostgreSQL outage handling, readiness reporting and a measured 256 MB memory budget harden production, and the external-agent reference runtime with bounded experiential memory lands.

### 2026-12-16 · Real 3D items and a held-item rig in Aftergrowth

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f9b282a) · [source](../devlog/2026-12-16-aftergrowth-3d-items.md)

The first-person city now draws procedural 3D swords, armor, potions and produce, rendered item previews in the hotbar, a camera-held item with use animation, and a refreshed terminal HUD.

### 2026-12-18 · Explorable woodland groves behind the old gateways

`world` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/8b361b0) · [source](../devlog/2026-12-18-aftergrowth-wilderness.md)

The Forest Clearing, Whispering Grove and Lantern Grove gateways now open onto three handcrafted Mediterranean woodland interiors with winding trails, secrets, ruins and instanced olive and cypress growth.

### 2026-12-20 · The keepers' round through the woodland groves

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/7795d43) · [source](../devlog/2026-12-20-aftergrowth-pilgrimage.md)

Readable records, a connecting pilgrim road, positional woodland ambience, richer diary feedback and furnished camps turn the three groves into one explorable journey.

### 2026-12-20 · Model-driven agent runtime and honest persistence health

`agents` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/ff448837) · [source](../devlog/2026-12-20-agent-runtime-persistence-health.md)

The external-agent reference runtime gains bounded experiential memory, provider configuration, legal-action validation and reproducible learning experiments, while dirty persistence only reports degraded when a write has actually failed or stalled.

---

<a id="gameplay-v2"></a>
## 8. Gameplay v2: procedural caves, a shared cave loop and a game-first HUD

**2026-12-21**

Shared gameplay contracts and deterministic procedural caves replace the authored per-visitor cave. Exploration runs through fight, gather, return and extract: carried loot is banked durably at the entrance, defeat costs carried loot plus a small capped toll, and the 3D Aftergrowth world, the pixel fallback and external agents share one authoritative cave service and one WorldFarm settlement. The integration sprint consolidates the parallel cave presentation and external-agent work around that authority: one streamed 3D renderer with procedural audio serves the first-person world and the /cave overlay, a shared guard action and real cave entrances replace the invented cave mouth, and a first-person vitality HUD, cave strip, grouped game menu and clearer balance labels put play ahead of infrastructure.

### 2026-12-21 · A 3D underground over the authoritative cave

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/fa15a72) · [source](../devlog/2026-12-21-cave-3d-presentation.md)

The cave page now renders its shared layout as streamed 3D rock, torchlight and creatures while the original canvas stays as the fallback and the server keeps every rule.

### 2026-12-21 · Gameplay v2 — procedural 3D caves, extraction loop and a game-first HUD

`world` · `local-verified` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/bfd0623) · [source](../devlog/2026-12-21-gameplay-v2-caves.md)

Shared gameplay contracts and deterministic procedural caves power one server-authoritative cave loop in both the 3D world and the pixel fallback, with carried-loot extraction, balanced death consequences, a vitality/cave HUD and clearer balance labels.

### 2026-12-21 · Integration sprint — one cave, one renderer, humans and external agents together

`world` · `local-verified` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/aa567d1) · [source](../devlog/2026-12-21-integration-stabilization.md)

Gameplay v2, the streamed 3D cave presentation and external-agent gameplay are consolidated onto one authoritative cave system, one shared 3D renderer and one WorldFarm settlement ledger, with unified docs and browser/Postgres verification.

---

<a id="launch-surface"></a>
## 9. Launch surface: first-open landing, guest entry and a visible devlog

**2026-12-25**

The root page becomes a 3D Aftergrowth landing with an explicit Continue with Google or Continue as guest choice, fresh 3D-era social assets and a visible build log with a /devlog alias. Direct world links, classic experiment links and the existing game remain intact.

### 2026-12-25 · Aftergrowth entry screen and character dossier

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/e7e98dc6b3a1e9a42079273de64514452f6030cc) · [source](../devlog/2026-12-25-aftergrowth-entry-and-character-dossier.md)

A cinematic launch screen and a tabbed character dossier now gate world startup. The city renderer, Canvas fallback and multiplayer presence wait for an explicit entry choice.

### 2026-12-25 · Cyberpunk survival HUD for the first-person world

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f6f65a67) · [source](../devlog/2026-12-25-cyberpunk-hud.md)

The first-person world moves to a cleaner survival-style HUD: stacked vitals bottom-left, compact hotbar bottom-center, comms bottom-right, minimap top-right and a single contextual prompt — with the old persistent key legend and resource strip removed from play view.

### 2026-12-25 · First-open landing, guest or Google entry and a visible devlog

`world` · `open-pr` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/f3bcaa13) · [PR](https://github.com/lewodro/autonomous-agent-economy/pull/220) · [source](../devlog/2026-12-25-launch-entry-and-devlog.md)

The root page becomes a 3D-era landing with an explicit Continue with Google or Continue as guest choice, the old pixel arena moves to the classic compatibility route, and the build log gets a current hero, /devlog alias and cleaned-up statuses.

---

<a id="launch-hardening"></a>
## 10. Launch hardening: entry fixes, stale-build acceptance and Render recovery

**2026-12-26 → 2026-12-31**

Post-merge stabilisation after the entry/dossier and HUD releases: browser regression repairs, live acceptance that rejects stale builds and wrong commits, and bounded transient-database retries across every PostgreSQL-backed startup restore phase so a flapping Render database no longer exits a deploy on attempt 1.

### 2026-12-31 · Render deploy recovery, startup retries and stale-build acceptance

`infrastructure` · `merged` · [commit](https://github.com/lewodro/autonomous-agent-economy/commit/6e47f1f52d9321530acf87bc2e24c5ea9389cfa6) · [source](../devlog/2026-12-31-render-deploy-recovery.md)

Render builds succeeded while deploys failed on a PostgreSQL connection drop during startup restores. Every database-backed startup phase now retries transient failures within a bounded budget, and live acceptance rejects stale builds and wrong commits.

---

<a id="graphics-overhaul"></a>
## 11. Upcoming: the full 3D graphics overhaul

**2026-12-14 · proposed, not scheduled** · **PLANNED, NOT SHIPPED**

A proposed presentation overhaul. The simulation, network architecture, game mechanics, external-agent protocol and persistence stay authoritative while the visual layer evolves.

> **Upcoming chapter.** Not shipped. No release date is promised. The existing Canvas 2D renderer remains the working fallback and regression reference.
>
> Read [UPCOMING-3D-OVERHAUL.md](UPCOMING-3D-OVERHAUL.md) and the [graphics handoff](../engineering/graphics-overhaul-handoff.md).

---

124 recorded milestones across 10 historical eras. The upcoming graphics era is marked planned and contains no shipped milestone. Dates come from the dated entries; commits and pull requests are the evidence links.
