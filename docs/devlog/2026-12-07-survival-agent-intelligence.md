---
date: 2026-12-07
title: Give Survival agents sight, memory and steering
summary: Survival agents now see only what is nearby, remember recent contact and choose bounded utility goals, replacing omniscient per-tick targeting with staggered decisions and cached steering.
category: arena
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/067d4fd6b158ca091f94f13e6ac69f639c6f1080
pr: https://github.com/lewodro/autonomous-agent-economy/pull/131
---
## Intelligence
Limited sight, bounded memory, a utility policy and cached steering goals replace per-tick omniscient target selection and grid movement. Decisions are staggered, agents wake for encounters, damage, lost sight and arrival, movement initiative rotates, and seeded spawn shuffling removes fixed identity-to-slot placement.

## Authority and observability
Rust keeps authoritative melee damage, cooldowns, elimination, research and historical checkpoints. The Survival inspector exposes actual decision state, reason, threat assessment and recent events, and a repeatable three-seed audit records the behavior.

## Results
Three full browser matches finished by elimination at rounds 319, 266 and 204. Three fixed 20-agent seeds finished at 186, 185 and 425 rounds, before the 1,800-round cap. Mean core tick duration was 520, 546 and 466 microseconds, and total user CPU for the three runs was 0.37 seconds versus 0.53 on the prior main. These are local debug measurements, not a concurrent load test.
