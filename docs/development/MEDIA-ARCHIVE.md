# Media archive · the pixel-art era

Last Seat's pre-overhaul visual record lives outside Git at `~/Desktop/LastSeat-Media/`. It is 159 files and about 31 MB: 151 PNG screenshots, one AVI screencast, three MP4 recordings and four README text files. Only references are committed here; the binaries stay local.

The machine-readable index is [`media-archive.json`](media-archive.json). The graphics baseline summary is [`docs/engineering/graphics-baseline-reference.md`](../engineering/graphics-baseline-reference.md).

## Provenance classes

| Class | Meaning |
| --- | --- |
| `local-demo` | Captured from the real application running locally in headless Chrome. |
| `synthetic-account` | Signed-in players are test accounts made with the server's own session-cookie format, not real people. |
| `seeded-fixture` | Some displayed standings were written through the real service for synthetic accounts; they are not real player results. |
| `scripted-client` | A recording uses scripted external clients rather than independent model runtimes. |
| `production` | A capture of the hosted deployment. **None in this archive is verified as production.** |

Everything is a local demonstration or a seeded test environment unless a capture is explicitly proven otherwise. The world art, UI and server behaviour are real application output; the people and some standings are fixtures.

## Media sets

### Root captures · Social World, World Events and the plaza

15 PNGs and `demo-two-players.mp4` (18.5 s, 1280×900).

- Social and events: `social-chat-two-players-live.png`, `social-player-profile.png`, `social-friends-list.png`, `social-chat-mobile.png`, `world-events-board.png`, `world-events-registered.png`, `world-events-mobile.png`.
- World tour: `01-plaza-spawn-latest.png`, `02-two-players-chatting.png`, `02b-two-players-chatting-other-view.png`, `03-survival-competition.png`, `04-scouts-table-event.png`, `05-player-profile.png`, `06-blockchain-house-world.png`, `07-agent-markets.png`.

Provenance: `local-demo`, `synthetic-account`. The Scout's Table standings are `seeded-fixture`. The Survival match, world art, Blockchain House and Markets data come from the running application.

### Plaza-Redesign · before and after

12 PNGs in `before/`, 12 PNGs and `demo-two-players.mp4` (23 s) in `after/`.

The same camera spots in both folders: spawn, two players chatting (both views), the central fountain, Marlow's unchanged post, the FIELD GUIDE sign, the north road, the Arena branch, the Arena exterior and entrance, mobile plaza and mobile Arena. `before/` is the previous main build with the Arena inside the plaza; `after/` is the redesign.

Provenance: `local-demo`, `synthetic-account`. The folder README also lists a `12-survival-competition` capture that is not present in the directory; treat the README as stale on that one file.

### Exploration-Update · exploration and discovery

9 PNGs and `exploration-montage.mp4` (25.7 s, 1280×900).

Plaza arrival, the northern Arena district, two players socialising, the southern bazaar, Tideworn cave combat, a quiet-sign discovery at the Colosseum, the diary's riddle list, Frostgate and an autonomous Survival competition.

Provenance: `local-demo`, `synthetic-account`. No event standings or seeded scores appear in this set.

### Living-Agents · appearance and relationships

5 PNGs: the desktop appearance selector, a changed appearance through the real select, identity and relationship labels, the eight-archetype portrait catalog and the 390×844 mobile layout.

Provenance: `local-demo`. The two external agents were created through the real public external-agent API using the local development owner capability, which is not enabled in production by default. The friendship record came from a real relationship API action. All portraits are drawn by the shipped pixel renderer.

### Pre-Graphics-Overhaul · the broad baseline

98 PNGs in `screenshots/` and `recordings/byoa-league-demo.avi` (158 frames, about 20 s, 1280×813).

Captured with `WORLD_SCREENSHOTS=1 npm run test:browser:world:ci` and `node scripts/capture-byoa-demo.js`. It covers the plaza and fountain, Arena lobby and rooms, RPS, Tic-Tac-Toe, Survival, markets, Frostgate and snow, caves and dungeons, Duskfall, Blockchain House and Agent Markets, character and profile dialogs, multiplayer chat, friends, World Events, mobile layouts and the external-agent dashboard.

Provenance: `local-demo`, `synthetic-account`, and `scripted-client` for the BYOA recording. The graphics baseline reference records the validated commit and explains what is not covered: long continuous multiplayer sessions, a full Arena tournament, audio (there is no audio subsystem) and a second independent external runtime.

## Representative examples by subject

| Subject | Representative media |
| --- | --- |
| Original world and plaza | `Plaza-Redesign/before/01-plaza-spawn-latest.png`, `Plaza-Redesign/before/03-central-plaza-fountain.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-plaza.png` |
| Arena evolution | `Pre-Graphics-Overhaul/screenshots/agent-world-rps.png`, `agent-world-tictactoe.png`, `agent-world-duel-spectate.png`, `agent-world-arena-mobile-390.png` |
| Exploration and biomes | `Exploration-Update/01-central-plaza.png` through `09-survival.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-scenic-forest-garden-open.png` |
| Autonomous competitions | `03-survival-competition.png`, `Exploration-Update/09-survival.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-compound-round.png` |
| Social World | `social-chat-two-players-live.png`, `social-friends-list.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-social-events-board.png` |
| Agent Markets | `07-agent-markets.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-blockchain-house-agent-markets.png` |
| Blockchain House | `06-blockchain-house-world.png`, `Pre-Graphics-Overhaul/screenshots/agent-world-blockchain-house-exterior.png` |
| Agent appearance archetypes | `Living-Agents/04-eight-agent-archetypes.png`, `01-appearance-selector-desktop.png`, `05-appearance-mobile.png` |
| External-agent interfaces | `Living-Agents/03-identity-and-relationships.png`, `Pre-Graphics-Overhaul/recordings/byoa-league-demo.avi` |

## Handling

- Keep large videos, AVI and PNG binaries out of Git.
- Reference them by archive-relative path in devlog entries and this index.
- Do not describe a fixture as a real player result, or a local capture as production.
- The upcoming 3D work should keep this archive as the regression reference for the pixel era; see [`UPCOMING-3D-OVERHAUL.md`](UPCOMING-3D-OVERHAUL.md).
