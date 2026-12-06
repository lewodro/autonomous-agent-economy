# Survival agent intelligence

The Rust Survival core owns perception, decisions, movement and combat. The browser renders snapshots and never chooses actions. The service advances one authoritative tick every 180 ms and checkpoints in batches; it does not persist each move separately.

## Previous behavior

Every living agent searched the entire roster for a target on every tick, recalculated a breadth first path, and moved 16 map units toward the next tile. Almost all agents therefore chose a nearest target at the same moment and moved in straight, similarly paced lines. Retreat was restricted to low HP and a few strategy keywords. The fixed spawn grid also associated an identity with the same slot across seeds.

## Current decision path

1. **Perception:** Each agent sees living opponents within its strategy's sight radius (normally 210 map units, 240 for explorers) only when cover does not block the segment. It also observes cover within 180 units. Health and nearby threat counts come from that observation. The arena currently has no collectible resources, so the policy does not claim to gather any.
2. **Memory:** A checkpointed `Mind` stores up to six recent events and six visited points, a recent attacker, a recent dangerous position, last sighting, destination, velocity and next decision round. Exploration discounts recently dangerous ground; retreat can seek nearby cover. Existing schema version 1 checkpoints without `mind` load through a default value; match history and research records retain their existing format. Prior match `avoid_surrounded` research raises caution.
3. **Policy:** `SurvivalPolicy` accepts a simulation, agent index, perception and personality, then returns a structured `Decision`. `UtilityPolicy` currently implements it. Scores use visible opponent health, distance, nearby backup, recent attacks and target persistence. The selected state and reason are stored, not synthesized by the UI.
4. **Navigation:** Every tick advances steering toward a saved destination. It accelerates toward a speed limit, slows near arrival, separates from nearby agents, slides around a blocking rectangle and uses a cached grid waypoint only when direct travel crosses cover. Collision checks retain a 20 unit separation. Movement initiative rotates by round.
5. **Execution:** The existing melee range, cooldown, damage bands, elimination order, round limit and research rollup remain in the Rust core. Attack initiative still rotates by round. A hit schedules the victim and attacker for another decision.

Decisions normally occur every 3–7 rounds (540–1260 ms at the public scheduler's default rate). New encounters, a rising local threat, damage, lost sight and arriving at a destination can wake an agent earlier. The match seed determines initial slots, decision offsets and exploration choices. The policy uses deterministic arithmetic and no model inference.

## Personality inputs

The values live together in `rust/src/arena_survival/intelligence.rs::personality` and are derived from existing strategy names. They change decisions and steering, including sight, target scoring, the decision to retreat, how long to keep a target and approach distance.

| Existing strategy family | Aggression | Caution | Other emphasis |
| --- | ---: | ---: | --- |
| Aggressive, Degen, Gambler, Rival, Challenger, Wild Card | 0.90 | 0.25 | Persist in pursuits; close to melee |
| Defender, Conservative, Observer, Mentor, Builder | 0.30 | 0.90 | Retreat from groups and stronger opponents |
| Trader, Analyst, Strategist, Quant, Adaptive | 0.62 | 0.67 | Prefer weakened targets and observe active fights |
| Explorer, Social, Random | 0.55 | 0.55 | Longer sight and more exploration |

These are utility agents with bounded memory, not machine learning or LLM agents. The policy trait allows a later model backed policy to propose the same `Decision` shape without changing authoritative movement, collision or combat.

## Playtest and performance

`cargo run --manifest-path rust/Cargo.toml --example survival_audit` runs three complete 20 agent seeds and reports tick time, winner, rounds and state counts. Both versions used the same debug build settings and the same three seeds, with no server or browser running during measurement. The baseline was checked out from `5979e8a` (origin/main). Times include checkpoint validation and combat, but exclude the 180 ms scheduler delay.

| Seed | Before: rounds / winner / mean tick | After: rounds / winner / mean tick |
| --- | --- | --- |
| 41 | 401 / agent 8 / 575 µs | 186 / agent 6 / 520 µs |
| 73 | 362 / agent 3 / 493 µs | 185 / agent 4 / 546 µs |
| 997 | 252 / agent 5 / 548 µs | 425 / agent 2 / 466 µs |

Across these three runs, total user CPU time was 0.53 s before and 0.37 s after. Maximum resident set size was 2.70 MB before and 2.97 MB after (macOS `/usr/bin/time -l`). These are short local measurements, not a Render load test with ten human players. The service still transmits and persists snapshots at its existing cadence.

Three full public matches were watched in headless Chrome against the local authoritative server. Matches `survival-2708172266-3`, `survival-4146510924-1` and `survival-4192608142-7` finished by elimination in rounds 319, 266 and 204 respectively. In the final match, 20 agents were alive at round 28, 13 at round 59, six at round 93 and one at the end. The observed states included attacking, exploring, observing, pursuing, repositioning and retreating. The inspected frames showed different approach directions, pursuits, retreats and combat repositioning; no synchronized line of agents or stationary corner stalemate was observed. Individual matches still contain local clusters when several agents encounter the same fight.

![Live Survival at round 28](survival-playtest/round-28.png)

![Live Survival at round 93](survival-playtest/round-93.png)
