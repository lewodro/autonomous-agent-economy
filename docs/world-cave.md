# Cave expeditions (gameplay contract v2)

Five cave mouths on the outer loop (`cave-north`, `cave-east`, `cave-south`,
`cave-west`, `echo-cave`) open onto deterministic procedural floors reached
through the same server-authoritative contract in both the 3D Aftergrowth
world and the 2D `/cave` fallback. The full design, ownership and integration
rules live in:

- [`docs/gameplay-v2/ARCHITECTURE.md`](gameplay-v2/ARCHITECTURE.md)
- [`docs/gameplay-v2/INTEGRATION.md`](gameplay-v2/INTEGRATION.md)

## The loop

Explore a floor → fight monsters and avoid hazards → gather resources, open
chests and collect rare relics into your carried sack → return to the entrance
(ascending floors if needed) → extract at depth 1 to bank credits and XP →
upgrade gear at the Bazaar workshop → descend deeper for better loot.

- Floors are generated from `(site_id, depth)` with a stable seed, 5–9 rooms
  joined by 72-unit corridors, 4–9 monsters (a boss every fifth depth), 1–3
  hazards from depth 2, 2–4 resource nodes, weapon chests at depths 2–3, loot
  chests deeper, and relics from depth 4.
- Depth is capped at 50. Generated floors are immutable and cached in a
  64-entry LRU; active runs are capped at 400 with the existing 7-minute reset.
- Health, stamina, monster AI, hazards, loot, chests and results are all
  server-owned. Clients only send intents.

## State and settlement

| State | Owner | Lifetime |
| --- | --- | --- |
| Active run: position, HP, stamina, monsters, hazards, carried loot, visited floor state | `service/world-cave.js` | In memory per visitor; reset after `CAVE_RESET_MS` (7 min) |
| Floor geometry and contents | `service/cave-generator.js` | Deterministic per entrance + depth; bounded LRU |
| Banked credits, XP, cave progress, relics, deaths, ledger | `WorldFarm` (`settleCaveExtraction`, `settleCaveDeath`) | Durable, idempotent per run extraction/death counter |
| Saved exterior position | Existing browser settings / presence | Same as other venues |

- **Extraction** (leaving at the depth-1 exit) commits carried credits, XP,
  items and relics once through `WorldFarm`. Cave credits are internal game
  credits and are never payout-eligible.
- **Defeat** loses carried loot and applies a bounded toll of
  `min(10, floor(spendable internal credits × 0.1))`. Banked credits,
  payout-eligible credits, XP, produce and equipment are preserved.
- **Respawn** restarts at depth 1 with full health and stamina and an empty
  carried sack. A defeated visitor may also leave the cave without a further
  penalty.
- Wallet, SOL and treasury balances are never affected. No new database
  tables or environment variables were added. Older farm checkpoints load
  with defaulted cave progress.

## Clients

- `/world` first-person: entering a cave mouth starts the session in place and
  renders a procedural 3D cave through `CityView`/`CaveView`. The HUD shows
  health, stamina, depth, floor progress, carried loot, a small cave map and a
  single contextual `E` action. Death shows a respawn/leave card.
- `/cave`: the original pixel client, updated to the same contract; it paints
  corridors, resources, hazards and relics, shows stamina/carried loot and
  supports respawn.
- The legacy `CAVE_LEVELS` in `service/cave-layout.js` remain only as a static
  preview served by `GET /api/world/cave/config`; active runs use the
  generator.
