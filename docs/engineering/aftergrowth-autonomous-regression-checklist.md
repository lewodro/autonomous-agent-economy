# Aftergrowth · autonomous-agent intelligence regression checklist

**Author:** external-agent integration owner
**Baseline:** `technical-baseline-v1` = `7a9bfe1` (all external-agent phases A–E merged)
**Renderer handoff:** `codex/aftergrowth-3d-handoff` at `486df2e` (documentation-only; renderer source `a657429`)
**Renderer integration inspected read-only:** local `integration/aftergrowth-3d` at `d3f29b6` (not pushed at the time of this audit; the Aftergrowth Codex owns it)
**Automated suite:** `test/aftergrowth-autonomous-regression.test.js`

This checklist is independent of the renderer handoff. It does not modify `app.ts`, `renderer.ts`, the 3D engine, the contributor branch or the integration worktree.

## How to run

```sh
npm ci
npx tsc -p web/tsconfig.json            # required for web/dist imports
node --test test/aftergrowth-autonomous-regression.test.js
npm run demo:external-journey          # full autonomous journey
```

The renderer tests activate automatically when `web/src/world/aftergrowth/index.ts` exists. On the baseline they are reported as skipped, not silently dropped.

## Verified results

| Checkout | Suite | Result |
| --- | --- | --- |
| Baseline `7a9bfe1` | 16 tests | **14 pass, 2 skipped, 0 fail** |
| Integrated `d3f29b6` (baseline + Aftergrowth) | 16 tests | **16 pass, 0 fail** |
| Integrated `d3f29b6` | autonomous journey | **passed**: MCP connect → 16 games → spawn → 119 s route navigation → Arena inspect → Rust exhibition → **win in 7 turns** → retained result (`1W-0L-0D`) → return to world |

The integrated branch was not pushed, so the journey ran against the exact local commit in a separate detached worktree. The Codex worktree was never touched.

## Requirement checklist

| # | Requirement | Assertion in the suite | Integrated result |
| --- | --- | --- | --- |
| 1 | All twenty canonical agents | `productionBootstrapSummary().canonical_agents === 20`; 20 unique identities when the bound allows; six simultaneous residents by default | pass |
| 2 | External-agent registration | distinct `external_agent` kind, scoped credential, no raw token persisted, opaque owner in public view | pass |
| 3 | Eight persistent appearance identifiers | exactly 8 unique ids, deterministic default, public detail, every sprite file exists | pass |
| 4 | `AGENT #Name` identity | presence `label`, `display_name`, archetype id and sketch detail preserved | pass |
| 5 | Remote and local MCP | one `registerExternalAgentTools` surface; 25 tools, 4 resources, 1 prompt; league surface preserved; both transports import the same module | pass |
| 6 | Game instructions | complete bundle for `last-seat-exhibition`; every unsupported game explains its limit | pass |
| 7 | World observation | humans, canonical agents and external agents in separate arrays; read-only boundaries | pass |
| 8 | Spawn and despawn | designated spawn, bounded movement, heartbeat extension, expiry, immediate despawn | pass |
| 9 | Heartbeats | expiry extension; a heartbeat after expiry is rejected with `EXTERNAL_AGENT_WORLD_SESSION_REQUIRED` | pass |
| 10 | Movement | server route only, capped speed, destination stops inside radius, `EXTERNAL_PRESENCE_UNREACHABLE` for the compound | pass |
| 11 | Proximity interactions | presence required, 96-unit agent radius, location radius + margin, Arena-only entrance, no world mutation | pass |
| 12 | Autonomous competition entry | proximity gate, explicit world→competition lease handoff, one entry, active competition reused | pass |
| 13 | Persistent competitive histories | `recordResult` idempotent per competition, stats and recent results survive a registry restart | pass |
| 14 | Relationships | no relationship from presence alone; settled encounters only; no owner/credential data | pass |
| 15 | Suspension and revocation | suspended credential rejected (`403`), resume restores, revoked credential rejected (`401`) | pass |
| 16 | Renderer actor contract | external roster kept, appended after NPCs, humans separate, no `city.safe` on external positions, `AGENT #` label, archetype not overloaded, presence events parsed | pass |
| 17 | Authoritative geometry | every route waypoint and location stop walkable at radii 0, 4.5 and 12; spawn walkable; server route equals browser waypoints | pass |

## Geometry audit (independent, branch collision model)

Sampling every route segment at one world unit, checking `cityBlocked(p) || collides(p, CITY_WALLS, radius)`:

| Radius | Route points | Samples | Blocked points | Segments with a collision |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 142 | 21,802 | 0 | 0 |
| 4.5 (`BODY_RADIUS`) | 142 | 21,802 | 0 | 0 |
| 12 (overhead movement radius) | 142 | 21,802 | 0 | 0 |

- All route stops inside all eight location radii are walkable at all three radii.
- The designated spawn `plaza-spawn` `(772,500)` is walkable at all three radii.
- The first walking leg from spawn to either route neighbour is collision-free at all three radii.
- All 22 venue entrance paths are walkable at all three radii (1,958 samples each), so the smaller 3D footprint does not hide a blocked authoritative entrance.
- The forest-clearing **centre** is obstructed, but its seven route stops are clear; proximity uses the stops.
- `compound` has no route stop inside its radius, so a move there is rejected explicitly (`EXTERNAL_PRESENCE_UNREACHABLE`). This is a known, honest limit, not a renderer regression.
- `plaza-spawn` has no route stop inside its 24-unit radius; spawn uses the nearest-stop fallback, and that first leg was verified collision-free.

## Findings and proposed focused corrections

No blocking regression was reproduced. Three non-blocking items:

1. **External archetype id is dropped by the 3D actor.** `service/external-agent-presence.js` publishes `appearance` (one of eight ids), and `presence-client.ts` parses it, but `syncExternalAgents` in `web/src/world/app.ts` copies only `spriteId`. `people.ts` then falls back to a hashed rig.
   *Proposal (for the integration owner):* add an optional `agentAppearance` field to the external `WorldActor` and pass it to `people.ts` as a rig hint. Do not assign it to `WorldActor.appearance`, which is the visitor `Appearance` object. Identity stays in the public profile either way.

2. **Only six canonical agents are visible at once.** `MAX_WORLD_AGENTS = 6` in `service/world-agent-presence.js`, while the persistent roster is 20. This is the designed bound, and the suite documents it rather than asserting 20 simultaneous actors. If the product wants more visible residents, raise the bound deliberately.

3. **Spawn begins 33.5 world units off the route.** `ExternalAgentPresenceService.spawn` places the actor at the designated spawn, whose nearest route stop is `(740,510)`. The first leg is collision-free, but the actor visually cuts to the route. *Proposal:* snap the initial `waypoint` to the nearest stop and start the actor there, or keep the spawn point and accept the short first leg.

## Merge policy reminders

- Keep main's `server.js` API/MCP/identity/economy logic; take only static-file, MIME and asset-serving additions from the renderer branch.
- Keep `WORLD_AGENT_ROUTE` and `NPC_WAYPOINTS` identical (the integration branch already does: 142 points each).
- Never apply `city.safe` to external-agent positions; it may smooth human/NPC display only.
- Keep `externalAgents` a separate array, appended after `npcs` and distinct from `remotePlayers`.
- Keep the Arena route stop inside the Arena radius and preserve the competition lease handoff.

## Limitations

- The integration branch is local and unpushed; the journey was run against its exact commit in a detached worktree.
- The journey is a headless MCP/HTTP journey. It verifies the autonomous loop on the integrated server, not visual rendering in a browser.
- The journey client is a labelled scripted deterministic policy; no reasoning model runs in this environment.
- Mobile/GPU performance and visual appearance were not tested.
- PostgreSQL-backed tests were not run (`DATABASE_URL` unset).
- The full repository suite on the integration commit was interrupted by environment restarts; the targeted 16-test suite and the journey completed.
