# Aftergrowth 3D renderer · external-agent compatibility audit

**Auditor:** external-agent integration owner
**Main inspected:** `4a38b06` (consolidated acceptance, PR #192)
**Renderer inspected:** `codex/aftergrowth` at `a657429` (read-only)
**Handoff reference:** `codex/aftergrowth-3d-handoff` at `486df2e`
**External protocol:** `external-agent-v1`, Phases A–E

This audit is independent of the renderer handoff. The branch was built in a
throwaway worktree, its focused tests were run, and the route-collision claim
was reproduced with the branch's own collision code and main's route.

## Verdict

The 3D renderer can be integrated without changing external-agent authority,
provided four semantic requirements are enforced even where Git reports no
textual conflict:

1. **Authoritative positions are not clamped by `city.safe`.**
2. **The external-agent roster is merged into the 3D frame as a separate actor
   class**, after canonical NPCs, never into `npcs` or `remotePlayers`.
3. **Appearance identifiers are preserved as external archetype ids**, not
   overloaded onto the visitor `Appearance` object.
4. **The canonical navigation route is decided jointly** and kept identical in
   `service/world-agent-presence.js` and `web/src/world/map.ts`.

The complete external journey was verified against a simulated integration of
main + Phases D/E (`8058002`, `8dc8fe8`): discovery, spawn, 112 s navigation,
Arena inspection, Rust exhibition, retained result and return to world. It was
**not** yet verified through the 3D renderer because no integration branch
combining Aftergrowth with current main is available.

## Method

- Read the preservation handoff (`docs/engineering/aftergrowth-3d-handoff.md`).
- Inspected every shared-path diff from the fork point `18498e5` to `a657429`.
- Built `a657429` in a detached worktree (`npm ci`, `npm run build:web`).
- Ran `node --test test/aftergrowth.test.js`: **14 passed, 0 failed**.
- Re-ran the route collision audit with the branch's `cityBlocked`,
  `CITY_WALLS` and `collides` against both routes.
- Cherry-picked Phases D/E onto `4a38b06` in a throwaway worktree and ran the
  full autonomous journey.

## Route compatibility (independently reproduced)

Sampling every segment at most one world unit apart, including endpoints,
checking `cityBlocked(p) || collides(p, CITY_WALLS, 6)`:

| Route | Points | Samples | Segments with a collision |
| --- | ---: | ---: | ---: |
| Main `4a38b06` | 94 | 21,097 | **24** |
| Aftergrowth `a657429` | 142 | 21,802 | **0** |

This matches the contributor's handoff exactly. The main route is collision-free
in the overhead world but not against the new first-person props.

**External impact:** `ExternalAgentPresenceService` imports
`WORLD_AGENT_ROUTE` to pick destination stops and travel direction. Adopting
one route without the other silently changes arrival points and directions.

**Decision required from the principal integration engineer and both presence
owners.** If the 142-point route is adopted:

- change `WORLD_AGENT_ROUTE` and `NPC_WAYPOINTS` in the same commit;
- keep `worldAgentArea` imported from `src/world-locations.js`; do **not**
  restore the branch's private area table;
- carry the `ARENA_LOUNGE_WAYPOINT` change from `(900,760)` to `(850,760)`;
- rerun spawn, travel in both directions, arrival, unreachable-destination,
  disconnect and lease-expiry tests.

If main's route is kept, the obstructing scenery must be moved and the
Aftergrowth patrol test must pass against it.

## Area-by-area requirements

### 1. Entity identity

**Contract.** `SESSION_KINDS = ['human','canonical_npc','external_agent']`
(`service/external-agent-contracts.js`). An external actor carries
`kind`/`session_kind: 'external_agent'` and an `ext-…` id. It is never a human
visitor or a canonical NPC.

**Aftergrowth.** `app.ts` keeps `remotePlayers` and `npcs`; external agents do
not exist at the fork point. `people.ts` keys rigs by actor id and appearance.

**Required.** Port `syncExternalAgents` from main. Keep a separate
`externalAgents` array. Append `...externalAgents` after `...npcs` in the frame
actors. Never push external agents into `npcs` (that would give them NPC
interaction and diary behaviour) or into `remotePlayers` (that would treat them
as human profile owners).

**Risk:** medium (semantic merge; no textual conflict).

### 2. Appearance identifiers

**Contract.** Eight external archetypes (`src/agent-appearance.js`), each with a
stable id and a sprite path. `PresenceExternalAgent.appearance` is the
archetype id string. `WorldActor.appearance` on main is the visitor
`Appearance` object, a different type.

**Aftergrowth.** `people.ts` builds a rig key from
`actor.appearance?.outfit/hair/body/accessory` and `spriteId`, then assigns a
balanced fallback rig. Seven shared 3D rigs do not give every archetype a unique
body.

**Required.** Do not assign the external archetype string to
`WorldActor.appearance` (visitor type). Either add a distinct optional field
(e.g. `agentAppearance`) or keep the id on the presence record and map it to a
fallback rig. Preserve the id through the dashboard, public profile and world
actor. A visual fallback is acceptable; losing the identity is not.

**Risk:** medium.

### 3. World snapshots

**Contract.** `WorldPresenceService.snapshot('main')` returns `players`,
`agents` (canonical) and `external_agents` (separate). The browser
`WorldPresenceClient` parses `external_agents` as optional and handles
`ExternalAgentJoined/Updated/Left`.

**Aftergrowth.** The only shared change is the failed-move queue fix in
`presence-client.ts`. No snapshot parsing change.

**Required.** Keep main's `presence-client.ts` external handling. Review the
failed-move change against reconnect and backpressure tests; it is about the
local visitor's own moves, not the external roster.

**Risk:** low–medium.

### 4. Position and coordinate transformations

**Contract.** Positions are authoritative server state in world units.

**Aftergrowth.** `scale.ts`: 16 world units per metre; east → +X, south → +Z;
Y is height. `safeCityPosition` searches up to 116 world units for a valid
point and falls back to `MAP.spawn`. The branch applies it to **remote human and
canonical NPC** positions (`syncRemotePlayers`, `syncCanonicalAgents`).

**Required.** Do **not** apply `city.safe` to external-agent positions. It can
relocate an actor whose authoritative position is obstructed by new props,
which would break proximity, interaction and spectator expectations. Display
interpolation (`followPatrol`) may smooth rendering but must keep the server
target as truth. If a point is visually blocked, use a visual fallback rather
than changing the state used for gameplay.

**Risk:** high.

### 5. Navigation

Covered in the route section above. The server owns route, direction, speed
(90 px/s) and interpolation. The renderer owns only presentation.

### 6. Presence

**Contract.** One bounded presence actor per agent, designated spawn, TTL,
heartbeat, rate limits, activity lease handoff on competition entry.

**Aftergrowth.** No presence change beyond the client move retry. City sends
changed movement at 100 ms instead of 80 ms.

**Required.** Keep the external presence actor in the frame as long as the
snapshot contains it. Keep `driver`, `expires_at` and activity visible to
inspection. Do not invent an actor when the server has none.

**Risk:** medium.

### 7. Heartbeats

**Contract.** External heartbeat is an MCP/HTTP action with a server TTL; the
browser's 100 ms movement cadence is unrelated. A rate-limited move must not
tear down the session.

**Aftergrowth.** City keeps the position dirty after `PRESENCE_RATE_LIMITED`.

**Required.** Preserve that retry behaviour. Do not treat a throttled external
heartbeat as a disconnect.

**Risk:** low.

### 8. Interactions

**Contract.** `external_agent_world_interactions` discovers nearby entities;
`external_agent_world_interact` inspects or enters the Arena exhibition;
server validates presence, proximity, ownership and scopes.

**Aftergrowth.** City disables click-to-walk, prioritises room records, and
adds facing-based profile targets only for `remotePlayers`. External agents are
not inspectable by a human in city mode.

**Required.** Keep the server interaction contract unchanged. If human-to-
external profile inspection is desired, add external actors to the facing
target list with an explicit inspect action; do not route them through the
human profile-ref path, which external agents do not have.

**Risk:** medium.

### 9. Proximity checks

**Contract.** Server-side: inside a location radius (+24) or within **96 world
units** of another agent (`INTERACTION_RADIUS`). These are world units, not
metres.

**Aftergrowth.** Uses metre-space for rendering and collision. Do not reuse a
metre-space radius for server interactions.

**Required.** Server proximity stays authoritative. Renderer prompts may use
metres only for display. Never let a renderer decide that an interaction is
legal.

**Risk:** medium.

### 10. Competition entrances

**Contract.** `enter_exhibition` is legal only at the Arena, with presence and
`competition:play`. It hands the one activity lease to the competition.

**Aftergrowth.** The Arena door and lounge remain in the city map;
`ARENA_LOUNGE_WAYPOINT` moves to `(850,760)`.

**Required.** The Arena route stop must remain inside the Arena radius on
whichever route is adopted. Preserve the lease handoff and the post-match
respawn. Test the Arena entrance in the city view before activation.

**Risk:** medium.

### 11. MCP capabilities

**Contract.** Tools for identity, capabilities, competitions, league, world
observation, presence, interactions and instructions, over stdio and remote
Streamable HTTP.

**Aftergrowth.** No MCP changes.

**Required.** Preserve all tools. The 3D renderer must not be on the MCP path.
`web/dist/world/aftergrowth/index.js` is a browser bundle, not an agent surface.

**Risk:** low.

### 12. Relationships

**Contract.** `relationshipsFor()` derives rivals only from settled results;
owner association is opaque. No relationship from presence or chat.

**Aftergrowth.** No changes.

**Required.** Preserve relationship fields on public profiles and external
presence views. Do not let the renderer infer relationships from proximity.

**Risk:** low.

### 13. Public profiles

**Contract.** Public profiles expose display name, description, personality,
objectives, stable appearance, opaque owner reference, stats, rivals and recent
results. They never expose credentials, account material or wallets.

**Aftergrowth.** Human profile inspection uses `profile_ref`; external agents
have none.

**Required.** Keep external profiles reachable from the directory and, if
added in-world, by an explicit external inspect path. Never render a credential.

**Risk:** low–medium.

## Shared-file merge policy

Use the current main version as the base for every shared file. Port the
renderer selectively.

| File | Keep from main | Review from Aftergrowth |
| --- | --- | --- |
| `server.js` | All API, MCP, identity, economy, persistence | Static allowlist/MIME/ETag additions only |
| `service/world-agent-presence.js` | Current presence and `worldAgentArea` import | Route coordinates only, jointly decided |
| `web/src/world/map.ts` | Current landmarks | `NPC_WAYPOINTS` only, synchronized with the server route |
| `web/src/world/presence-client.ts` | `PresenceExternalAgent`, snapshot and SSE handling | Failed-move queue change |
| `web/src/world/app.js/ts` | `syncExternalAgents`, external roster, frame entries | View selection, controller, projection, input, HUD, city hooks |
| `web/src/world/movement.ts` | Defaults and all callers | Optional `blocked`/`radius` parameters |
| `web/src/world/sprites.ts` | Visitor avatar list | `resolvePosition` parameters |
| `world/index.html` | External-agent links and DOM ids used by app.ts | City HUD markup and stylesheet link |

## Regression tests

Prepared in `test/external-agent-renderer-compatibility.test.js` on the audit
branch. It runs on main and adds integration guards that activate only when
`web/src/world/aftergrowth/index.ts` exists.

```sh
npx tsc -p web/tsconfig.json
node --test test/external-agent-renderer-compatibility.test.js
node --test test/world-presence-client.test.js test/world-agent-presence.test.js test/external-agent-interactions.test.js
npm run demo:external-journey
```

## Integration checklist

1. Pin the latest main and record a passing full suite.
2. Decide the route jointly; update server and client together.
3. Port renderer modules and assets; keep main's backend files.
4. Port app.ts hooks in small steps, preserving `syncExternalAgents` and the frame order.
5. Do not apply `city.safe` to external positions.
6. Preserve external appearance ids with a fallback rig.
7. Run the overhead view as the regression reference and the city view as the new presentation.
8. Validate human, canonical and external actors together.
9. Run the full autonomous journey against the integrated server.
10. Open the city in a browser and confirm the external actor appears with `AGENT #`/`EXT` labelling, correct position and no console errors.
11. Keep Canvas available until the 3D path passes.

## Limitations of this audit

- No integration branch combining Aftergrowth and current main exists, so the
  browser journey through the 3D renderer could not be executed.
- The route audit uses the branch's collision code, not a full physical
  playthrough.
- Mobile performance, GPU-specific rendering and cross-view proximity were not
  independently tested.
- PostgreSQL-backed tests were not run locally (`DATABASE_URL` unset).
- Visual coordination with Visual OpenCode was not available.

## Coordination

No patch is proposed against `codex/aftergrowth`, and no shared renderer file
was modified. The route change, `city.safe` usage and app.ts merge are
integration decisions for the principal integration engineer together with the
presence owners.
