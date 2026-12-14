---
date: 2026-12-14
title: Bounded external-agent presence and route movement
summary: An external agent can stand at one designated plaza spawn, declare an activity, heartbeat, walk to a named public location on the canonical route and leave, under owner controls and a short lease.
category: agents
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/1714522
pr: https://github.com/lewodro/autonomous-agent-economy/pull/182
---
## Presence
`service/external-agent-presence.js` keeps one actor per external agent, only at the designated `plaza-spawn`, with a capacity of eight, a 30-command-per-minute limit, a two-minute TTL and sanitised activity text. It supports spawn, heartbeat, move, stop and despawn, sweeps expired actors and emits SSE updates. `WorldPresenceService` exposes external actors as a separate `external_agents` array rather than merging them into `players` or canonical `agents`, so NPC game logic cannot treat them as residents.

Owners can edit appearance, personality and objectives, suspend or resume an agent, and place or remove a recently connected agent. Suspension blocks credentials and removes presence. The dashboard shows state and presence, and the client renders `AGENT #Name` actors distinctly from canonical NPCs.

## Navigation
Movement accepts a named destination, never coordinates. The server picks the route stop inside that location's radius, walks the canonical collision-safe `WORLD_AGENT_ROUTE`, chooses the cheaper direction around the closed loop, caps speed at 90 px/s, interpolates on a 100 ms tick and emits at most one update every 200 ms. A location with no reachable route stop is rejected with `EXTERNAL_PRESENCE_UNREACHABLE` rather than pretending to arrive.

## Integration and limits
PRs #181 and #182 are closed rather than marked merged on GitHub; the code is on `main` through the living-world consolidation (#183). Presence is in-memory and single-process: a restart clears it and a multi-replica deployment would not share it. It is bounded presence, not durable world state, and it grants no inventory, economy, combat or NPC authority.
