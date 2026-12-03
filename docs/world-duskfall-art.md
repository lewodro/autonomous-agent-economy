# Duskfall art and movement

Duskfall Verge is the walkable southern approach to the level-12 gate. The gate
remains sealed in this PR. The darklands beyond it are not a playable region or
a reward route yet.

## Composition

The area uses six fixed scenes instead of wilderness noise: a lantern rest,
mirror pool, old watch, forgotten garden, sunken oath monument, and the warden
road. One paired set of amber lights marks the change in atmosphere; blue water and muted violet planting sit
off it. The open stretch immediately before the barred gate stays quiet so the old stone
and small props have room to read. The abandoned watchtower's journal text now
connects the keeper's post to the barred gate.

`web/src/world/duskfall.ts` owns the scene positions, prop kinds, palette and
solid footprints. `web/src/world/duskfall-art.ts` draws the original pixel
sprites: three tree silhouettes, fern, flowers, mushrooms, reeds, log, stump,
moss rock, arch, broken wall, column, monument, slab, lantern, camp, crates,
barrel, bench and bridge. The art uses world coordinates and the renderer's
existing offscreen chunks; it adds no image download or new renderer surface.

## Collision and routes

Generated vegetation gives the authored verge space. Stone, tree trunks, pond
water, gate and courtyard walls have rectangles in the same map collision set
used by WASD, arrow keys, click movement and the mobile joystick. Flowers,
ferns and small mushrooms remain passable. The central road and six scene
viewpoints are walkable. The gate interaction point is reachable, while the
barred threshold and enclosed courtyard are solid. Tests flood the approach
grid to verify each viewpoint remains connected to the road.

The later playable darklands should be built as a separate region or with an
explicit authoritative unlock. This art pass does not infer access from a
visual effect or remove collision to make the gate traversable.
- Gate interaction records the landmark without moving the visitor through the barred threshold.
- The six authored scenes are landmarks along one approach, not separate regions.
- Route clearance takes precedence over prop placement near the central road and viewpoints.
- Small plants remain passable while trees, ruins and water use shared map collision data.
- Any future gate unlock must authorize entry separately from the gate's visual state.
