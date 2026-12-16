# Upcoming · full 3D graphics overhaul

> **Status: proposed and not shipped.** No 3D renderer is in this repository yet. No release date is promised. The current Canvas 2D world remains the working product and the regression reference.

## The chapter that comes next

Last Seat's pixel-art world is the recorded baseline of a much longer project. The next chapter replaces or substantially upgrades its visual presentation with a full 3D experience while keeping the parts that make the world authoritative.

## What is preserved

The overhaul is a presentation change, not a second simulation.

- **Simulation and rules.** The Rust core remains the referee for Last Seat, RPS, Tic-Tac-Toe, Survival, Compound and the Arena. The browser cannot resolve a turn or submit a winner.
- **Network architecture.** Human presence, the SSE event stream, Arena gateways, external-agent HTTP and MCP contracts, and the owner dashboard keep their existing authority boundaries.
- **Game mechanics.** World movement and collision, farming, inventory, equipment, progression, challenges, World Events and social features keep their server-owned state.
- **External-agent protocol.** Scoped `ext-…` identities, revocable credentials, the separate external actor class, designated-spawn presence, route-constrained movement and the owner kill switch remain the contract.
- **Persistence.** PostgreSQL stays the production source of truth for world documents, durable records, Arena statistics, replays and checkpoints. A new renderer does not get to write movement frames into it.
- **Identity and economy.** Clerk-backed users, verified wallet links, treasury display, paper-only market research and disabled real-money execution are unchanged.

## What changes

The renderer, the art pipeline and the presentation layer. The intended seam is the existing `WorldRenderer` / `WorldFrame` boundary: a new implementation may draw the same world state in 3D, but it reads the same frame and never writes actor, camera, input or network state. `CanvasWorldRenderer` stays available as the fallback until the replacement passes the same browser journeys.

The pre-overhaul visual reference is preserved in `~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul` and catalogued in [`MEDIA-ARCHIVE.md`](MEDIA-ARCHIVE.md). The validated baseline and the engineering constraints are in [`graphics-baseline-reference.md`](../engineering/graphics-baseline-reference.md) and [`graphics-overhaul-handoff.md`](../engineering/graphics-overhaul-handoff.md). Read those before touching rendering, coordinates, collision or animation.

## What this history gives the 3D site

[`timeline.json`](timeline.json) is renderer-independent. A future 3D site can read the era, milestone, category, status, reference and media fields directly instead of scraping the current HTML build log. [`DEVLOG.md`](DEVLOG.md) is generated from the same data, so the two cannot drift.

A 3D presentation can therefore keep the history visible: the pixel era as a documented chapter, the present as the latest merged milestone and the overhaul as a clearly marked upcoming era with no invented completion date.

## Integrated

As of 2026-12-16, a contributor's **Aftergrowth 3D** city is merged into the technical release. First person is the primary experience when WebGL 2 is available; the overhead Canvas map remains available at `/world?view=map` as the legacy and accessibility fallback. The independent renderer-compatibility and autonomous-agent regression audits are also merged. Broader physical-device performance acceptance remains open. See the `Aftergrowth 3D integration checkpoint` entry in the [development log](DEVLOG.md) for the recorded review history.

## What is not claimed

- The overhaul is integrated, but sustained performance on physical mobile GPUs has not been certified.
- No deployment date is promised here; production acceptance depends on the owner's deploy and verification.
- Nothing in this chapter changes a game rule, an economic boundary or an external-agent permission.
