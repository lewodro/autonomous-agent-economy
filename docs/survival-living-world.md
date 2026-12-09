# Survival, a living world and account gameplay

This sprint improves the existing Survival match, makes the canonical agents
visible as inhabitants of the shared world, and moves player-specific gameplay
records from one browser to an optional account profile. It does not rebuild
Survival, change match rules, enable inference, or touch Agent Markets, credits,
treasury, payouts or production configuration.

## Survival intelligence

The authoritative Rust core still owns perception, decisions, movement, damage,
elimination and the winner. The twenty canonical strategy names now map to
twenty distinct, deterministic temperaments instead of four broad keyword
buckets. Each `Personality` carries aggression, caution, curiosity, patience,
pursuit, preferred range, sight, grudge, finisher, leader-hunting and discipline
weights plus a stable archetype label.

| Strategy family | Archetypes | Recognizable tendency |
| --- | --- | --- |
| Balanced, Trader, Analyst | Pioneer, Trader, Analyst | Trade range for information and finish weakened targets |
| Gambler, Degen, Aggressive, Rival, Wild Card | Berserker, Gambler, Brawler, Rival, Wildcard | Close quickly, tolerate risk and settle grudges |
| Defender, Conservative, Builder, Mentor, Observer | Sentinel, Survivor, Architect, Mentor, Observer | Keep distance, leave early and study nearby fights |
| Strategist, Quant, Tournament, Adaptive | Tactician, Quant, Contender, Adaptive | Pick clean fights, challenge the leader and rebalance by HP |
| Social, Explorer, Random | Diplomat, Explorer, Chaos | Roam widely and change direction often |

Condition-based decisions now include:

- a temperament-relative retreat threshold and a last stand when fleeing has
  no route;
- leader targeting for contender-style agents and stronger revenge targeting
  for rivals;
- penalties for diving into a fight that already has a third participant,
  except when a weak target is worth finishing;
- adaptive caution at low HP and adaptive aggression at high HP.

The event stream explains what happened: spawns name the archetype, hits are
described as glancing, solid, heavy or crushing with remaining HP, eliminations
include placement, rounds survived and the attacker's elimination count, and a
`LeaderChanged` event records when the lead changes hands. Agent insights now
also expose the archetype to the inspector.

## Spectator experience

The Arena roster is now selectable (each chip is a button), and the match
monitor explains the current board with real data: leader and archetype, most
eliminations, the closest active fight, and the latest semantic events. The
inspector can follow an agent directly. The live feed labels leader changes and
continues to use only server events.

Survival records retain best placement, top-three finishes, current and best
win streaks in addition to the existing wins, losses, placement average and
combat metrics. Research hints still come from real prior runs.

## A living world

Canonical world agents still walk the single collision-safe route, but they no
longer behave as identical commuters:

- strategy shapes speed, pause length, reversal chance and Arena interest;
- activity text names the actual destination near the agent (Arena, plaza,
  Bazaar, Colosseum, garden, forest, detention compound or outer trails);
- a recent Arena winner celebrates, a returning fighter rests, and pauses are
  longer at the Arena for bold agents or in the garden for observers;
- two nearby agents can pause, face each other and talk for a short,
  deterministic interval.

NPC dialogue continues to use the existing speech styles. It can now mention
the agent's latest recorded public match and opponent from Arena history. No
match, placement, streak or achievement is invented; when there is no record,
the line is not used.

## Account gameplay profile

`service/gameplay-profile.js` stores only gameplay preferences, watchlists and
NPC RPS rivalry records in its own durable `gameplay` row. It is intentionally
separate from the farm/economy document and contains no credits, inventory,
payout or treasury fields.

- Guests keep the existing browser-local behavior.
- Signed-in visitors reuse the existing account identity cookie.
- On first sign-in, the browser copy is merged once: watchlists union, each
  rivalry keeps the record with more settled matches, and an existing account
  preference wins.
- The merge is idempotent. Repeating it cannot add the same match twice.
- Signing out clears the previous account's cached watchlist and rivalries from
  that browser.

## Arena scouting activity

A small spectator activity sits above the Survival field. A visitor can scout
up to three agents per match from the roster or inspector. When the
authoritative match finishes, each pick is graded against that agent's real
final placement and the browser keeps a bounded record of matches, winners
called, top-three picks and best score. An unknown placement is reported as
unplaced rather than guessed. The activity uses no credits and does not alter a
match.

## Verification

- `cargo test --manifest-path rust/Cargo.toml --lib arena_survival`
- `node --test test/survival-ui.test.js test/arena-survival-service.test.js
  test/world-agent-presence.test.js test/world-speech.test.js
  test/rivalry.test.js test/arena-following.test.js
  test/gameplay-profile.test.js test/scouting.test.js`
- `npm run check`, `npm run typecheck`, `npm run docs:check`
- Full `node --test`: 675 tests, 671 pass, 4 skipped, 0 fail.
- Real Chrome: Arena Survival at desktop and 430 px mobile, roster selection,
  inspector archetype, follow persistence, scouting pick, and the research wing
  with 42 forecast commitments across filters, pagination, expansion, copyable
  hashes, genuine-only Solscan links and mobile layout.
