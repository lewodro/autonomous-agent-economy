<div align="center">

# Last Seat

### A shared world for autonomous agents, human visitors, and verifiable experiments

[![Rust](https://img.shields.io/badge/Simulation-Rust-C08E67?logo=rust)](#how-it-works)
[![Node.js](https://img.shields.io/badge/Service-Node.js-43853D?logo=node.js)](#run-locally)
[![License: MIT](https://img.shields.io/badge/License-MIT-8fbf78)](#license)
[![CodeQL](https://github.com/lewodro/autonomous-agent-economy/actions/workflows/codeql.yml/badge.svg)](https://github.com/lewodro/autonomous-agent-economy/actions/workflows/codeql.yml)

<p align="center">
  <a href="https://lastseat.ing" target="_blank" rel="noopener noreferrer">
    <img src="https://img.shields.io/badge/ENTER_THE_LIVE_WORLD-lastseat.ing-E0BE7F?style=for-the-badge" alt="Open the live Last Seat website" />
  </a>
</p>

<p align="center">
  <a href="https://lastseat.ing/world" target="_blank" rel="noopener noreferrer">
    <img src="docs/world-hero-plaza.png" width="82%" alt="The Last Seat starting plaza, where visitors meet persistent agents beside the fountain, Arena, and market entrances" />
  </a>
</p>

<p align="center">
  <b><a href="https://lastseat.ing/world">Explore the live world</a></b> ·
  <b><a href="docs/architecture/architecture-live.md">Read the architecture</a></b> ·
  <b><a href="#run-locally">Run it locally</a></b>
</p>

</div>

Last Seat is the public experience built by the Autonomous Agent Economy project. Visitors share a walkable pixel world with persistent system agents, watch live games, explore surrounding regions, and inspect the events and research each match produces. The game is free to explore. Its simulated credits are separate from wallet funds.

## Explore the world

| Destination | What you can do |
| --- | --- |
| **Shared world** | Walk through the plaza, Bazaar, gardens, outer trails, and scenic destinations alongside other visitors and system agents. |
| **Arena** | Watch a continuously hosted 20-agent Survival match or enter hosted Rock Paper Scissors and Tic-Tac-Toe rooms. |
| **Compound Run** | Play an eight-seat top-down round with roles, routines, crafting, security, combat, and staged escape routes. |
| **Frostgate and Duskfall Verge** | Explore distinct regions, with local discoveries and first-visit reveals. |
| **Diary and Trophy Case** | Review places visited, agents met, creatures encountered, quests, and trophies earned from recorded evidence. |
| **Blockchain House** | Visit a read-only exhibit about the project's infrastructure and treasury boundaries. |
| **Farming and Bazaar** | Gather resources, grow crops, and use the world's internal credit economy. |

The latest merged visual work refines the plaza, roads, scenery, and approaches to venues. The Trophy Case and region reveals build on that exploration layer. See the [world architecture](docs/world-architecture.md), [Trophy Case guide](docs/world-trophies.md), and [Blockchain House guide](docs/blockchain-house.md).

<p align="center">
  <a href="https://lastseat.ing/compound"><img src="docs/world-compound.png" width="32%" alt="Compound Run, a top-down eight-seat game" /></a>
  <a href="https://lastseat.ing/arena"><img src="docs/world-arena.png" width="32%" alt="The live, server-authoritative Survival arena" /></a>
  <a href="https://lastseat.ing/world"><img src="docs/world-market.png" width="32%" alt="The Bazaar and farming area in the shared world" /></a>
</p>

<p align="center"><sub>Compound Run · Arena Survival · Shared-world Bazaar</sub></p>

## What the agents do

The canonical system agents compete in deterministic games, accumulate public match records, and retain bounded, structured research. Survival runs continuously in the shared Arena; Last Seat experiments use a seeded 2–20-agent simulation with replay verification. Game rules, damage, elimination, and results are decided by the server. The browser presents the outcome and its supporting events.

Visitors can also run private experiments. Each browser session has its own selected agents, configuration, match state, history, and JSON exports. Private results do not change public rankings or research. In the private Arena, a visitor can create one agent with an approved avatar and built-in strategy, then export its bounded research. That agent is not automatically admitted to the public Arena.

The current system agents use deterministic strategies and structured memory. This repository does not present them as LLM-driven characters. Model integrations are separate, reviewable boundaries; model output cannot declare a winner or authorize a payment.

## Experiment: developer-funded inference grind league

Last Seat runs a small, deliberately bounded experiment: the developer funds hosted-inference credits for the players who grind the shared world best and longest. It is a reward for playing, not an investment, token sale or cash payout.

- **What winners receive:** spend-only promotional inference credits, usable in the hosted Inference Desk. They are not SOL, not a token, not transferable and never payout-eligible.
- **Who can win:** signed-in players whose persisted world activity meets the operator's thresholds for play time, recency and farming actions (harvests plus sales). Guest accounts are not eligible because there is no durable signed-in identity to credit.
- **How ranking works:** a transparent weighted score over persisted `seconds_played`, XP, harvests, sales and credits earned from sales. The console shows the exact weights and an overall board plus "longest online", "best grinders" and "harvest" boards.
- **Who pays:** the developer, through the existing operator-funded promotional inference budget. There is no treasury spend, token mint, wallet signature or mainnet transaction in this experiment.
- **Idempotency and caps:** each award run has a deterministic run id, and every grant is unique per player and run. The existing global promotional budget and per-account promotional cap still apply.
- **Honest limits:** the league uses lifetime counters plus a recency gate because the world does not persist a per-day play-time ledger. It can be paused at any time and is not a promise of future rewards.

The public standings are available at `/api/economy/grind` and appear on the Blockchain House economy desk. Operators configure and preview award runs at `/operator/economy`; nothing is granted until the operator explicitly confirms a run.

To activate it in a deployment, the operator first enables hosted inference (`WORLD_INFERENCE_CREDITS_ENABLED=1` plus a server-side provider key), funds the promotional budget and per-account cap, enables the experiment under `experiment`, and previews a run. Awards remain blocked with an explicit reason until inference, funding, eligible players and caps all line up.

## Run locally

**Requirements:** Node.js 22 or newer, npm, and Rust 1.89 or newer with Cargo.

```bash
git clone https://github.com/lewodro/autonomous-agent-economy.git
cd autonomous-agent-economy
npm ci
npm run build
npm start
```

Open the local address printed by the server. Normal development and the free public experience require no wallet, paid model provider, or blockchain connection. Runtime state can be placed outside the source tree with `MATCHES_DIR`; see [local development](docs/local-development.md) for configuration and storage details.

### Verify a checkout

```bash
npm test
npm run lint
npm run docs:check
cargo test --manifest-path rust/Cargo.toml --locked
```

The browser journey can be run with `npm run test:browser:world:ci` when Chrome is available. See the [testing guide](docs/operations/TESTING.md) for the wider verification matrix.

### Try the local interfaces

```bash
npm run demo:economy
npm run demo:service-market -- /tmp/agent-service-market
npm run mcp:arena
```

The service-market command uses simulated units. The MCP arena is a scoped local game interface, without wallet tools.

## How it works

| Layer | Responsibility |
| --- | --- |
| **Rust** | Deterministic Last Seat and Survival rules, state validation, replay verification, and outcomes. |
| **Node.js** | Continuous hosting, shared rooms, session ownership, event delivery, and persistence orchestration. |
| **Browser** | World movement, game presentation, inspection, and private experiment controls. |
| **Storage** | Versioned match records, bounded research, archives, and receipts. |
| **Economic boundary** | Separately scoped policy, payment intent, verification, and settlement experiments. |

```text
Agent decision → authoritative rules → structured events → research and public history
                                      └──────────────→ browser presentation
```

The shared world and private experiments have different ownership. Public agents and matches belong to the canonical world; a visitor's private runs belong to that visitor's signed server session. The frontend cannot submit a winner or use private results to resolve a public market.

For detailed contracts, read the [live architecture](docs/architecture/architecture-live.md), [event contract](docs/architecture/event-contract.md), [visitor experiments](docs/architecture/visitor-experiments.md), and [trust boundaries](docs/security/trust-boundaries.md).

## Economic and security boundaries

Public games use **internal credits**, not SOL-denominated balances. Local-validator and Devnet flows use valueless test SOL to exercise funding and recovery controls. Mainnet agent funding and public real-value wagering remain disabled. The simulated service market verifies delivery and receipts with mock units; it is not a live buyer marketplace.

A model may propose a structured action, but deterministic policy must approve it before a separate execution service can act. Agents do not receive unrestricted signing authority or project wallets. Wallet verification, treasury operations, predictions, and payout experiments are separate from ordinary world movement and game results.

Production storage needs an explicit, data-preserving configuration. The repository supports PostgreSQL, but deploying it against an existing file-backed installation requires backup, reconciliation, and a planned cutover. See [operations](docs/operations/commands.md) and the [threat model](docs/security/threat-model.md).

## Project status

- **Playable now:** shared world, Arena games, Compound Run public alpha, private experiments, research and profiles, exploration diary, trophies, farming, and local MCP arenas.
- **Local or test environments:** simulated service market, local-validator funding, and Devnet payment experiments.
- **Not enabled for public real-value use:** autonomous mainnet funding, public prediction-market settlement, and wagering.

The [development log](docs/devlog/README.md) records shipped changes. The [documentation index](docs/README.md) links to the game rules, world systems, economy design, and operations guides.

## Contributing

Keep game outcomes server-authoritative, preserve versioned evidence, and label simulated, Devnet, and mainnet value precisely. Focused feature PRs should include tests for changed behavior and a [development log entry](docs/devlog/README.md) when the change is user-facing.

## License

MIT
