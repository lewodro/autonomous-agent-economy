# Aftergrowth integration and acceptance

Integration branch: `integration/aftergrowth-3d`. Technical foundation:
`technical-baseline-v1` at `7a9bfe14e97158306c8748795e18268a6a598a4b`.
Original contributor: [ConductorXYZ](https://github.com/ConductorXYZ), verified by
GitHub account id `254849895`; original Git author metadata remains `ludwigcoded`
with the unchanged account-linked noreply email.
All nine original commits through `486df2e312b42edee474a54bd5d0814f24eaf2d4`
remain in the merge ancestry. The ninth commit adds the
[handoff](aftergrowth-3d-handoff.md); it changes no assets or renderer code.

## Local play

Follow the [local installation](../../README.md#run-it-locally), then open
`/world?view=city`. First person is the primary experience when WebGL 2 is
available; `/world?view=map` selects the legacy overhead Canvas map, which is
also the accessibility fallback. Browsers without WebGL 2, with a severe
performance caveat, or where city construction fails fall back automatically.
Broader physical-device performance acceptance remains open. The contributor README images show the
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

Low uses simpler diffuse lighting on the original meshes and colour textures,
including characters; Balanced and High retain the contributor’s PBR materials.
This reduces shader cost without changing collision or geometry. Coarse pointers
choose Low unless overridden. Quality changes reload the same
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
modular appearance remains a separate contract. The original seven human rigs remain for canonical people. Remote humans use
the contributor’s segmented courier rig with independent skin, hair and outfit
colours, glasses, caps or headphones. Garment and hairstyle silhouettes remain
approximate 3D interpretations of the modular pixel kit.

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

The asset directory is about 56 MiB; the bundled city entry is about 760 KiB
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
result retention, reconnect and a 390 × 844 reduced-motion view. It pauses inactive scenes, uses Low quality, and closes guest browsers before
the mobile phase. It writes screenshots, motion-JPEG footage and JSON outside Git. These are local tests, not production or
physical-phone evidence. The integrated run passed: two independent human guest sessions and one
authenticated scripted MCP client shared authoritative positions; the agent
walked to the Arena in 108.826 seconds, won a seven-turn Rust exhibition and
retained the result after the human browser reconnected. The 390 × 844
reduced-motion city loaded without horizontal overflow. No page exceptions
were captured. Evidence is outside Git at
`~/Desktop/LastSeat-Media/Aftergrowth-3D/integrated`.

Validation at this checkpoint: 873 Node tests (869 pass, four local-validator
skips), both MCP bridges pass; Rust 105 pass, two ignored; PostgreSQL 17
persistence 28 pass; production-equivalent smoke reports `ok:true` including
database-interruption recovery and safe shutdown. Later cosmetic/disposal
changes passed the 17 graphics tests and TypeScript; final CI must certify the
exact review head.

Before the final Low shader simplification, desktop Low at 1280 × 720 sampled
300 frame intervals: mean 18.555 ms and
p95 16.7 ms, 122 draw calls, 748,034 triangles, 192 geometries and 168 textures.
The mean includes occasional long frames. The mobile emulation's first 30
post-load frames averaged 44.44 ms, p95 100 ms, 112 draw calls and 993,615
triangles; that short startup-heavy sample is not a steady-state or physical
phone benchmark. An earlier balanced two-client plaza sample averaged
18.22 ms, p95 33.3 ms. The owner's Mac experienced memory pressure when several
3D browsers ran concurrently; tests now render one scene at a time. Low
reduces drawing cost, while eager decoded assets still consume significant
memory. Texture counts are measured; exact GPU allocation is not certified.

## Asset provenance and remaining limits

Keep [the complete credits](../../assets/aftergrowth/credits.txt), the separate
people/café/interior credits and both OFL font notices with distributions.
Contributor records declare Sketchfab CC BY 4.0, Poly Haven CC0, footstep CC BY
3.0 and other CC0 sound sources; edits are identified there. These declarations
are not an independent chain-of-title audit. The repository still lacks a root
LICENSE despite its MIT README badge; the owner must resolve that before a
commercial distribution decision. No new third-party models or textures were
introduced by the integration corrections.

Open acceptance areas include exact human garment/hair silhouettes, physical mobile GPU
performance, browser authentication with a real Clerk account, cross-view
interior collision equivalence, and any Canvas-only exploration/equipment cue
that has not been visually mapped. Do not claim those complete from passing
backend tests. The optional ancient-gateway cinematic remains secondary to
these gameplay and presentation checks; the preserved café introduction exists.
