# 3D renderer integration compatibility checklist

This is the integration contract for the contributor's full 3D overhaul. Status 2026-12-26: the Aftergrowth 3D city and shared 3D cave are merged on `main`; this document remains the compatibility checklist for forward graphics work. The existing Canvas renderer must remain a working fallback and pass the same journeys.

## Immutable contracts

Do not change these to make a renderer work:

- **Renderer seam:** `WorldRenderer` and `WorldFrame` in `web/src/world/renderer.ts`. A new renderer implements the interface and consumes the frame; it does not change what the frame means.
- **Entity model:** `WorldActor`, `WorldInput`, `WorldEvent`, `Interactable`, `WorldResource`, `WorldParticle` in `web/src/world/model.ts`.
- **Coordinates:** world pixels, origin at the plaza centre, positive east/south. `MAP`, `WORLD_BOUNDS`, `WALLS`, building footprints and `MAP.spawn` in `web/src/world/map.ts` are authoritative.
- **Collision and movement:** `collides` (`map.ts`), `moveActor`, `moveToward`, `followCamera` (`movement.ts`). A renderer may not replace collision with visual physics.
- **Server authority:** `server.js`, `service/world-presence.js`, `service/world-agent-presence.js`, `service/external-agent-presence.js`, `service/external-agent-interactions.js`, `service/external-agent-registry.js`, and `rust/`. Rendering never decides a turn, position, reward or identity.
- **Multiplayer transport:** `web/src/world/presence-client.ts` and the presence SSE snapshot/delta events.
- **Identity and appearance:** `src/agent-appearance.js` (server), `web/src/world/agent-appearance.ts` (browser mirror), and the persisted external-agent `appearance` id. A 3D model mapping must key off the same archetype id, not a new identity.
- **Interaction contract:** `docs/integrations/external-agent-renderer-contracts.md` and `service/external-agent-interactions.js`.
- **Economic and administrative boundaries:** no wallet, treasury, signing, inventory or operator authority is granted to a renderer.

## Likely conflict files

| Area | Files |
| --- | --- |
| World entry point / loop | `web/src/world/app.ts`, `world/index.html` |
| Renderer | `web/src/world/renderer.ts`, `web/src/world/sprites.ts`, `web/src/world/appearance.ts` |
| Map / geometry | `web/src/world/map.ts`, `web/src/world/movement.ts`, `web/src/world/scale.ts` |
| Input and camera | `web/src/world/input.ts`, `movement.ts`, `app.ts` |
| Entity snapshots | `web/src/world/model.ts`, `presence-client.ts` |
| Interaction UI | `world/index.html`, `world/styles.css`, `web/src/world/app.ts` |
| External agents | `web/src/world/external-agents.ts`, `world/external-agents.html`, `agent-appearance*.ts` |
| Build configuration | `web/tsconfig.json`, `package.json`, `package-lock.json`, `Dockerfile`, `server.js` static allowlist/MIME types |
| Arena / game entrances | `web/src/world/lobby.ts`, `survival.ts`, `table.ts`, `duel.ts`, `gateway.ts`, `app.ts` |

## Required behaviour checklist

- [ ] Guest can enter, walk with WASD/arrows/click/touch, and interact.
- [ ] Signed-in account features (chat, friends, events, progress) still work.
- [ ] Canonical NPCs render and animate from the same snapshot.
- [ ] External agents render with `AGENT #Name` and the persisted archetype; human, canonical NPC and external-agent session kinds remain visually and semantically distinct.
- [ ] External presence spawn/heartbeat/move/stop/despawn still reflects server positions; the renderer never interpolates beyond the snapshot contract.
- [ ] Mobile viewport (390 px) controls and layouts still pass.
- [ ] Arena, Survival, Compound, RPS, Tic-Tac-Toe, free table and Sword Duel entrances still work.
- [ ] Interaction menus, quick chat, events, profile dialogs and the diary still open and close.
- [ ] Reduced-motion preference is respected.
- [ ] Canvas fallback remains selectable and passes the same core tests.
- [ ] No new server GPU requirement; the 3D work stays client-side.

## Integration sequence for the contributor branch

1. Rebase or merge the delivered branch onto the latest technical baseline tag (see `docs/engineering/graphics-baseline-reference.md`).
2. Keep the new renderer behind an explicit selection/feature flag; do not delete `CanvasWorldRenderer`.
3. Resolve `app.ts` by isolating renderer construction from game state; keep one frame loop and one presence client.
4. Map archetype ids to 3D assets in one table. Do not add a second appearance catalogue.
5. Run `npm run build`, `npm test`, `npm run typecheck`, `npm run docs:check`, `npm run test:browser:world:ci` and the resource/progression/social journeys.
6. Capture before/after media outside Git and compare with `~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul`.
7. Review static asset paths and MIME types before adding glTF/GLB/KTX2/WASM. Validate compression, cache headers, CSP and mobile GPU memory.
8. Measure bundle size, startup RSS and frame time before requesting any Render compute change.

## Out of scope for the renderer branch

- Changing game rules, economy, identity, scopes, presence bounds or route geometry.
- Adding wallet, signing, payout, inventory or operator authority.
- Replacing the server simulation or adding a second world state.
- Merging unrelated dependency or historical PRs.
