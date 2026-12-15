# Aftergrowth integration and acceptance

Integration branch: `integration/aftergrowth-3d`. Technical foundation:
`technical-baseline-v1` at `7a9bfe14e97158306c8748795e18268a6a598a4b`.
Original contributor: ludwigcoded (GitHub may display a different profile name).
All nine original commits through `486df2e312b42edee474a54bd5d0814f24eaf2d4`
remain in the merge ancestry. The ninth commit adds the
[handoff](aftergrowth-3d-handoff.md); it changes no assets or renderer code.

## Local play

Follow the [local installation](../../README.md#run-it-locally), then open
`/world?view=city`. During review Canvas remains the default and can be selected
with `/world?view=map`. Promotion of city to default requires integrated
acceptance and independent review. The contributor README images show the
original local city, not a production deployment.

WASD moves relative to the camera. Drag to look, double-click for pointer lock,
Escape releases it, Shift runs, E interacts and Space jumps or skips the café
opening. Touch uses the existing joystick, drag and Interact button. Character
opens the existing identity/account UI; Menu retains diaries, events, profiles,
credits and the external-agent dashboard. Individual competitions and venues
continue using their existing clients. The café opening is optional, respects
reduced motion and can be skipped. The loading panel always links to Canvas.

Quality links are in Menu:

| Setting | Pixel budget | Shadows | Film pass |
| --- | --- | --- | --- |
| Low | 650,000, DPR at most 1 | Off | Off |
| Balanced | 1,200,000, DPR at most 1 | 1024, at most 15 updates/s | Off |
| High | 2,100,000, DPR at most 1.5 | 2048, at most 30 updates/s | HDR on supported fine-pointer devices |

Coarse pointers choose Low unless overridden. Quality changes reload the same
world and identity. No new server environment variable or GPU is required.

## State, geometry and identity

`CityView` implements the existing `WorldRenderer` and consumes `WorldFrame`.
One application loop, presence client, SSE connection, economy and game engine
remain. `scene-projection.ts` explicitly maps world `(x,y)` pixels to scene
`(x,z)` metres using the existing 16 units/metre. Camera height and local jumping
are visual only. Remote vertical jumps are not part of the presence protocol.

The contributor's floor plans drive both city meshes and predicted collision.
Interiors preserve the existing building locations and all 22 entrances. The
revised canonical route is shared with external navigation and mirrored by
`NPC_WAYPOINTS`; tests check every segment against city collision. Route choice
and speed remain server-owned. The renderer no longer relocates snapshots or
rejects authoritative entity endpoints because of decorative geometry.

External actors retain their distinct session kind, `AGENT #Name` and validated
appearance id. Eight original procedural rigs interpret the existing catalog's
hood/helmet/dome/CRT frames, visors, eyes, shoulders, antennae, accents and emblems.
They add no appearance identifiers, permissions or competitive effects. Human
modular appearance remains a separate contract. The original seven human rigs
remain; exact human accessory and garment equivalence still requires review.

A baseline timer defect discovered in unattended testing was fixed: external
presence now calls its existing private expiry method after the sweep interval.
A no-observer regression verifies expiry; scopes, leases and TTLs are unchanged.

## Build and hosting

New dependencies are Three.js 0.180, its type definitions and esbuild 0.28.2
(the lockfile pins the resolved versions). `npm run build:web` emits the shared
TypeScript modules and bundles Three locally. There is no runtime CDN dependency.
The static allowlist serves only the Aftergrowth directory's approved extensions,
with explicit GLB, image, font and MP3 MIME types, ETags and revalidation. The
Docker artifact includes the existing motion/branding files and all assets.

The asset directory is about 56 MiB; the bundled city entry is about 758 KiB
minified before compression. Models/images are currently loaded eagerly. This
has bandwidth and decoded-memory cost even with low drawing quality; it is not
a low-bandwidth mobile guarantee. No Render configuration or production data
was changed. Preserve the shared bounded PostgreSQL pool, health/startup checks,
secrets, economic gates and shutdown flow. Follow the
[activation checklist](render-activation-checklist.md) through the production
owner; this branch grants no deployment authorization.

## Validation

Reproduce the integrated browser test after a full build:

```sh
npm test
cargo test --manifest-path rust/Cargo.toml --locked
npm run check
npm run typecheck
npm run docs:check
node scripts/aftergrowth-browser-smoke.js
node scripts/world-browser-ci.js
DATABASE_URL=postgres://localhost/isolated_test npm run test:postgres
```

`aftergrowth-browser-smoke.js` starts its own real local service and independent
headless guest browsers. Its external agent is an explicitly scripted,
authenticated stdio MCP client. It checks shared authoritative positions,
route-constrained navigation, proximity entry, Rust exhibition settlement,
result retention, reconnect and a 390 × 844 reduced-motion view. It writes
screenshots and JSON outside Git. These are local tests, not production or
physical-phone evidence. Acceptance results will be recorded after the run.

## Asset provenance and remaining limits

Keep [the complete credits](../../assets/aftergrowth/credits.txt), the separate
people/café/interior credits and both OFL font notices with distributions.
Contributor records declare Sketchfab CC BY 4.0, Poly Haven CC0, footstep CC BY
3.0 and other CC0 sound sources; edits are identified there. These declarations
are not an independent chain-of-title audit. The repository still lacks a root
LICENSE despite its MIT README badge; the owner must resolve that before a
commercial distribution decision. No new third-party models or textures were
introduced by the integration corrections.

Open acceptance areas include exact human customization, physical mobile GPU
performance, browser authentication with a real Clerk account, cross-view
interior collision equivalence, and any Canvas-only exploration/equipment cue
that has not been visually mapped. Do not claim those complete from passing
backend tests. The optional ancient-gateway cinematic remains secondary to
these gameplay and presentation checks; the preserved café introduction exists.
