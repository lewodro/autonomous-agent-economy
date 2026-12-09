# Blockchain House

The Blockchain House is a public, read-only institution just north of the east
road. It exists to explain networks, agent infrastructure, privacy and the
public treasury in the shared world's own visual language. It is deliberately
separate from treasury execution, wallet verification, payouts, credits and
marketplace pricing.

## Exterior contract

| Element | Value |
|---|---|
| Footprint | `{ x: 1180, y: 176, width: 244, height: 184 }` |
| Door | `{ x: 1302, y: 374 }` |
| Interaction circle | `{ x: 1302, y: 398 }`, radius `68` |
| Approach | Stone forecourt and gravel spur joining the east road at `y=420` |
| Collision | The footprint is a normal solid `BUILDING` in `WALLS` |

The exterior is painted by `blockchain-house-art.ts` rather than the generic
house vocabulary: ashlar stone, a stepped slate roof, engineering wings, cyan
glazing, recessed entrance pilasters, a sign plaque, banners, a forecourt mosaic,
planted beds, benches and warm lamps. The art is drawn at the authored footprint, and the beds, benches
and lamps contribute matching collision rectangles. Generated rocks, bushes,
props and trees use the shared placement filters, so none of them can cover the
door approach or the interaction circle.

The door is a normal zone interaction. Walking into its circle enables the
contextual prompt and the same `interact` control used by the Arena, Treasury,
Compound, caves and scenic sites.

## Interior

`world/blockchain-house.html` and `blockchain-house-page.ts` host a compact
walkable hall on a `832 × 512` pixel canvas. The visitor spawns just inside the
south threshold, can move with WASD, the arrow keys, the on-screen controls or
tap-to-walk, and sees one proximity prompt at a time.

The room is composed rather than decorated at random:

- reception desk and directory board near the entrance;
- network terminal and agent-infrastructure stations along the north wall;
- a central observatory table with a static node lattice;
- research desks, a low cabinet and an engineering bench;
- animated server racks, a vault, machinery and warm wall sconces;
- cyan floor inlays that lead the eye from the door to the observatory.

Ambient animation covers server LEDs, observatory packets, screen breathing,
sconce glow and a slowly pulsing threshold. Reduced-motion mode freezes the
animation while keeping every station legible.

The south threshold is an exit. Leaving navigates to
`/world?return=blockchain-house`; the world recognises the venue return and
restores the visitor to the exact exterior position saved before entry. It does
not reset the visitor to the plaza spawn.

## Exhibits

All six stations are educational and read-only. The Agent Markets desk reads the public Agent Markets API and links to the existing terminal; it cannot trade, sign or move funds.

| Station | Accent | Topic |
|---|---|---|
| Network Terminal | Cyan | Signing, gossip, validation and hash-linked history |
| Agent Infrastructure | Violet | Public agent identities, bounded permissions and shared-world work |
| Privacy Research | Amber | Public chain data versus private application data |
| Transaction Observatory | Cyan | An illustrative peer network and transaction flow |
| Treasury Directory | Amber | A signpost to the existing public treasury page |

Only the Treasury Directory carries a transaction-free outbound link to the
existing `/treasury` page. The Economy Desk links to public status pages such as
the treasury directory, inference desk and market research. The house does not
call a private API, hold a second ledger, connect a wallet, request a signature,
submit a transaction, offer a withdrawal or display a live balance. Each exhibit
states that boundary in its own copy.

## Economy desk

The hall renders the public economic status panel from `GET /api/economy/public`
through `economy-desk.ts`. It shows treasury status, recorded reserves and
confirmed payouts, recognised project revenue, distributable revenue, reward
preview counts, inference status and per-product capabilities. Each value is
labelled **live**, **recorded**, **preview** or **disabled**. Paper profits,
simulated balances, deposits and trading volume are never shown as revenue, and
treasury totals are recorded accounting rather than a live chain balance.

The desk is read-only: it never connects a wallet, requests a signature, trades,
spends treasury funds or mutates credits. Execution remains disabled or requires
a separate operator path. See
[mainnet economic readiness](economy-readiness.md) for flags, Jupiter preview
boundaries and the revenue ledger.

## Hidden companion

A single original, terracotta-orange AI companion lives in a concealed survey
glade reached by a short trail from the lantern-grove route. It has an idle
blink, a small bounce and one short interaction. It is intentionally absent from
the discovery journal, the minimap, the tutorial and every list; it offers no
reward, currency, item or quest. Its exact position is kept in the developer
report and the source data rather than in public documentation, so players find
it by exploring.

## Testing

`test/world-blockchain-house.test.js` checks the building footprint, door and
interaction clearance, approach roads, exhibit uniqueness and read-only links,
interior wall gaps, reachable station interaction points, scenic connectivity,
and the companion's absence from lists and economy copy. The world browser
journey enters through the physical door, walks to the network terminal, reads
it, exits through the threshold, verifies the restored exterior position, and
checks a scenic destination and the hidden companion.

Run:

```bash
npx tsc -p web/tsconfig.json
node scripts/check.js
node scripts/check-docs.js
node --test test/world-blockchain-house.test.js test/world.test.js test/world-decoration.test.js test/explore.test.js
node scripts/world-browser-ci.js
```

## Non-goals

The Blockchain House is not a wallet, exchange, bank, payout surface or second
treasury. It must not gain transaction signing, balance mutation, credit
accounting, reward eligibility, marketplace pricing or withdrawal controls.
Those responsibilities stay with the existing treasury and farm services.
