# Trophy Case and region reveals

The Discovery Journal now opens with a compact Trophy Case. Trophies are pure
recognition: they grant no items, credits, stats, movement speed, combat power or
market advantage. Every trophy is reconstructed from evidence the game already
owns, so the case adds presentation rather than a second reward economy.

## What the case shows

The journal's summary line counts earned trophies next to places, agents,
creatures and quests. Below it, the case renders one tile per authored trophy:

- An undiscovered trophy is a dark grey silhouette with a `???` name and
  `UNKNOWN` rarity. Its description, rarity colour and claim state stay hidden.
- A discovered trophy shows its original 12×12 pixel art, name, description,
  rarity and evidence source.
- Selecting a tile opens a small detail panel with the same information plus a
  single claim button. Locked trophies cannot be claimed.
- On mobile the grid collapses to smaller tiles and the detail panel stacks so
  the journal still fits a 390px bottom sheet.

Trophy art lives in `web/src/world/trophy-art.ts`. Item-backed trophies reuse the
shared equipment icons from `web/src/world/equipment-art.ts`; the remaining
trophies (mountain, gate, ruin, shrine, compass, campfire, chest, brazier, crown)
are original matrices in the same file. A build-time check rejects any sprite
that drifts off the 12×12 grid or uses an unknown palette key.

## Sources and authority

`web/src/world/trophies.ts` owns the catalogue. Each trophy declares a category,
rarity, icon, requirement and one of two evidence authorities:

| Authority | Evidence | Claim-eligible |
| --- | --- | --- |
| `server` | Discovery ids the world account records | Yes, once every required id is server-recorded |
| `local` | Browser-local Frostgate loot, caches, caves and Sword Duel wins | Never |

The catalogue currently contains thirteen trophies:

- **Regions** — Frostgate (crossing the northern pass) and Duskfall Verge
  (reaching the sealed southern gate).
- **Exploration groups** — all outer-map caves, ruins, shrines, passes and the
  eight outer fire rings. These cover only the overworld sites the world account
  persists, so a completed group stays server-authoritative.
- **Relics** — the Frostblade, five Rime Crystals, all eight ice-cave caches and
  a visit to all three ice caves.
- **Duels** — the first qualifying Sword Duel win and three qualifying wins.

Frostgate's seven mountain landmarks are browser-local. They can earn the
Frostgate region trophy, but the server-recorded pass is the only claim anchor.
The group trophies deliberately exclude those local landmarks so they do not
become permanently unclaimable.

Sword Duels are settled by the server but are not persisted as match history, so
duel trophies are recorded from the finished server result into
`agent-world-trophies-v1` and remain browser-local. Duplicate polls of the same
duel id are ignored.

## Storage and sync

| Key | Contents |
| --- | --- |
| `agent-world-trophies-v1` | Earned trophy ids with timestamps, plus finished duel ids already counted |
| `agent-world-region-reveals-v1` | Regions whose first-visit reveal has played in this browser |

Both values are validated on load: unknown trophy ids, non-finite timestamps,
malformed duel ids and duplicate entries are discarded. `syncTrophyState` only
adds trophies; it never removes one. The world page recomputes evidence from
local discoveries, the signed-in world account's recorded sites, Frostgate loot
and duel ids, then saves any newly earned marks.

## Claim seam

`TrophyClaimProvider` is a provider-independent interface for a future optional
compressed-NFT claim. The only implementation today is
`COMING_SOON_CLAIM_PROVIDER`, which reports that claims are not enabled. This PR
does not implement minting, does not read or store signing keys, does not touch
the Solana treasury, and does not create a financial reward.

The UI states the boundary directly: server-recorded trophies may become
optional claims later, while ice-cave relics and duel marks stay in this browser
and are never claim-eligible. `trophyClaimable` returns false unless the trophy
authority is `server`, its requirement is a site group, and every required site
is present in the world account's recorded discoveries.

## First-visit region reveals

`web/src/world/discovery-reveal.ts` builds a full-screen reveal on demand, so no
page markup is required. Each region has its own copy and palette:

- **Frostgate** — ice-blue sigil, a drifting grain field, an atmospheric title
  and a short line about the brazier above the snow. It plays when the visitor
  first reaches the snow destination.
- **Duskfall Verge** — violet palette and gate sigil. It plays the first time the
  visitor enters the southern verge.

The reveal fades in, holds for about four seconds, then fades out smoothly.
Pressing Escape, Enter, Space or any pointer input skips it. A region is marked
seen before the animation starts, so a reload mid-reveal cannot replay it
forever.

Reduced-motion users get a short static card instead of the drifting and sweeping
animation: the grain is hidden, the entrance animations are disabled and the
hold is shortened. The overlay never blocks gameplay input, and the journal,
toast and reveal all respect the existing mobile breakpoints.

## Tests

`test/trophies.test.js` verifies catalogue integrity, hidden locked state,
region and exploration claim gating, local-only relic and duel authority,
idempotent duel recording, storage validation, the inert claim seam and reveal
validation. `scripts/world-browser-smoke.js` drives the real UI: it checks the
locked case before any discovery, the first exploration unlock, both region
reveals, and that cave relics and duel marks are never claim-eligible.
