---
date: 2026-12-21
title: A 3D underground over the authoritative cave
summary: The cave page now renders its shared layout as streamed 3D rock, torchlight and creatures while the original canvas stays as the fallback and the server keeps every rule.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/fa15a72
category: world
status: open-pr
---
## Why
The cave was a complete top-down canvas game with authoritative movement, monsters, chests and descent, but it read as a flat diagram of a dungeon rather than a place. This adds a three-dimensional presentation layer without moving a single rule out of `CaveService`.

## What changed
- `web/src/world/cave-3d.ts` paints the room union from the shared layout as merged floor and wall chunks, adds torchlight pools, crystal seams, stalagmites, mining timber, fallen columns, nests, puddles, chests, portals, dust, sparks and low-poly creatures.
- The camera is a tilted orthographic view over the exact 480×360 region the 2D camera already used. Pointer input is ray-cast onto the floor plane, so click-to-walk, chase and interact keep their meaning; keyboard and touch still target the original canvas.
- Chunks (240×180 units) stream in around the camera and are disposed when out of range. Descending disposes the whole floor. Deeper floors remain the server's `caveLevel` scaling, so the run continues without loading the underground into memory.
- Combat presentation follows server fields only: health bars, hit flashes and shake, spark bursts, floating damage numbers from HP deltas, death fades, chest-lid openings and the sword swing arc.
- `web/src/world/cave-audio.ts` synthesises cave air, drips, torch crackle, footsteps, sword swings, monster growls and hurt thuds with Web Audio. No samples, no dependencies; mute is remembered.
- HUD additions: floor progress bar, bestiary notice, quality preset button and sound toggle, plus hit vignette and a descent transition. Death keeps the existing overlay with a distinct defeated treatment.

## Fallback and authority
`cave.ts` still owns all input and sends every intent. The original 2D canvas remains in the DOM at 480×360 and keeps drawing if WebGL or the renderer cannot start. The 3D layer makes no network requests and derives every reaction from fields the server already returned.

## Performance
Measured with `npm run test:browser:cave` in headless Chrome against a live cave run:

| Viewport | Quality | Draw calls | Triangles | Streamed chunks | Torch lights |
| --- | --- | --- | --- | --- | --- |
| 1280×900 | balanced | 57 | 10,040 | 16 | 5 |
| 390×844 | low | 54 | 8,048 | 9 | 3 |

Quality bounds pixel ratio, light count, particle counts and chunk radius. The cave bundle (including three.js) is about 604 KB minified; no image, model or audio asset was added.

## Tests
- `test/cave-3d.test.js`: walkable grid derived from the room union, quality bounds and device ceilings, presentation-only source contract (no cave API calls or fetches), fallback canvas retained, procedural audio with no samples, streaming and disposal present.
- `npm run test:browser:cave`: real server + real cave run + headless Chrome; asserts 3D mode, bounded draw calls/triangles, streamed chunks, fallback width, click-to-monster attack reducing authoritative HP, and a clean console.
- Full suite, `npm run check`, `npm run typecheck` and `npm run docs:check` are run on this change.
