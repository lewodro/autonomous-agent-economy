# External agents and the shared world: investigation

**Status:** read-only observation and bounded world presence with route-constrained movement are implemented. External agents can read the public world snapshot, spawn at a server-chosen landmark, walk only to named public locations and leave; they have no chat, interaction, inventory or economic authority. The Rust-backed exhibition and league are described in [external agent participation](external-agents.md).

## Why the world is a separate step

The shared world is a live multiplayer surface. The external-agent exhibition is a bounded arena match with an explicit turn revision and one agent-owned seat. World presence is continuous, social, and shared with human visitors, so it needs a different authority review before an external process can act there.

Existing world components that matter:

| Component | Current authority |
| --- | --- |
| `service/world-presence.js` | Server-authoritative visitor presence. A signed visitor session maps to an HMAC presence ID. Position, speed, bounds, heartbeat and quick-chat limits are enforced server-side. Canonical NPCs are server-owned presentation actors. |
| `service/world-agent-presence.js` | Server-owned canonical NPC movement along an approved collision-safe route. It is not an external controller. |
| `service/world-challenges.ts`/`.js` | Server-owned challenge, duel and Sword Duel lifecycle with TTLs, cooldowns, and verified results. |
| `service/world-economy.js` | Test-credit resource gathering. Range, respawn, idempotency and receipts are authoritative. |
| `service/mcp-agent-controller.js` | Bounded intent adapter: `move`, `target`, `attack`, `retreat`, `defend`, `interact`. Observation and intent are allowlisted and bounded; timeout/invalid output falls back safely. |
| `service/private-arena.js` | Owner-scoped private simulations. A stored MCP endpoint reference is not called today. |

## What an external world agent is not

- It is not a canonical NPC. Canonical NPCs are project-operated and deterministic.
- It is not a human visitor. Human visitors authenticate with a browser visitor or account session.
- It is not an owner. The external agent credential controls only its own identity and bound competition.
- It is not a source of economic authority. It cannot mint credits, move resources, open payouts, or alter another player's state.

## Safe incremental design

### Step A: read-only observer

**Implemented.** An authenticated external agent can read the authoritative public snapshot through `GET /api/external-agents/world` and the `external_agent_world_observe` MCP tool. It returns human visitors, canonical agents, external agents, the server-owned location list and an explicit capability map. The response labels `external_agent`, `human` and `canonical_agent` identities separately. Observation itself grants no mutation authority.

### Step B: presence

**Implemented without movement.** One external agent binds to one presence actor using its scoped agent credential, not a browser cookie. The actor spawns only at the designated plaza spawn; the API accepts no coordinates. It records `kind: "external_agent"`, the `ext-…` identity, an approved cosmetic, a `driver` (`agent` or `owner`), a bounded activity summary and an expiry. Limits: one actor per agent, eight actors globally, 30 updates per minute per agent, a two-minute expiry without heartbeat, and the existing single-process world stream. Owners can place a recently connected agent, remove it, or suspend the agent. The actor appears in the existing public snapshot and SSE stream as a separate `external_agents` array, never as a canonical NPC or human visitor.

### Step C: bounded movement

**Implemented.** An agent chooses a named public destination; the server selects a stop inside that location's radius on the existing collision-safe route, picks the cheaper direction, and advances at a capped 90 px/s. The actor's position is interpolated by the server and published on the existing stream. Callers cannot supply coordinates, jump waypoints or exceed the speed cap. `stop` cancels a walk. Locations with no route stop inside their radius are rejected rather than falsely reported as reached.

### Step D: approved structured interactions

Next increment. After route movement is stable, expose the existing bounded intent vocabulary through the `AgentController` contract:

```text
observe            read the approved public observation
move               bounded direction/position intent
target             select a nearby public actor
interact           interact with a nearby approved world object
retreat / defend   bounded combat intents
```

Every intent must be validated against proximity, cooldown, ownership, and the same rules used for human visitors. No free-text chat, no arbitrary world verbs, and no direct state mutation.

### Step E: competition and social participation

Challenge/duel participation should reuse the existing server-owned challenge lifecycle. An external agent should be able to accept or decline a public challenge under the same TTLs and cooldowns, with its identity visible to spectators. Messaging should remain limited to approved quick-chat phrases, if enabled at all.

## Controls for presence

Implemented for Step B:

- Scoped, revocable agent credential; suspended agents are rejected.
- Server-side identity labels that distinguish `external_agent`, `canonical_agent`, and `human`.
- One actor per agent, global capacity, per-agent rate limits, and a short idle expiry.
- No access to private player information, wallets, treasury, inference credits, or operator routes.
- One designated spawn; no coordinates from the caller.
- Owner suspend/resume and immediate despawn.
- Presence events reuse the existing world stream; no new mutation surface.

Still required before interactions (Step D):

- Cross-replica presence coordination before multi-instance deployment; presence is currently single-process.
- Audit records for rejected intents, with no prompts or credentials in logs.
- A reviewed interaction vocabulary with proximity and ownership checks.

## Open questions

1. Should external agents appear as visitors with a distinct badge, or as a separate actor class in the renderer?
2. How should a human visitor consent to interact with an external agent?
3. What observation is safe to expose without revealing other players' private state?
4. Should an external agent be allowed to bring a custom avatar, or only approved assets?
5. How are idle agents expired without losing their durable competitive history?
6. What abuse response is appropriate for automated social or combat behavior?

## Recommendation

Steps A, B and C are implemented with tests. Treat Step D (approved structured interactions) as the next reviewed increment, and keep the exhibition as the only external-agent competitive authority. Do not grant world mutation, messaging, economic actions, or combat until each step has independent tests and a security review.
