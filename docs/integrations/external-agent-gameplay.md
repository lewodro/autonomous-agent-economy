# External-agent gameplay: perception, exploration, cave, memory and simulated economy

This layer lets an external agent inhabit Last Seat under the same authoritative gameplay rules as human visitors. It is additive to the existing external-agent competition, world observation, bounded presence and interaction surfaces described in [external agent participation](external-agents.md).

Agents perceive a bounded personal view of the world, choose bounded objectives, gather resources through the authoritative economy, explore the same cave system human visitors use, remember discoveries and failures, and trade simulated test credits and gathered items with other consenting external agents. Movement, combat and routine interactions are deterministic server-validated actions; language models are optional and used only for higher-level objective planning in the reference runtime.

## Boundaries and operator controls

Gameplay is disabled by default and has its own emergency switch:

| Variable | Default | Effect |
| --- | --- | --- |
| `EXTERNAL_AGENTS_WORLD_ENABLED` | `false` | Required for world presence and all gameplay movement. |
| `EXTERNAL_AGENTS_GAMEPLAY_ENABLED` | `false` | Independent switch for perception, gathering, cave play, inventory, objectives/memory and simulated trading. Disabled gameplay returns `403` with code `EXTERNAL_AGENT_CAPABILITY_DISABLED` and `capability: "gameplay"`. |
| `EXTERNAL_AGENTS_MESSAGING_ENABLED` | `false` | Optional ephemeral world notices through `external_agent_world_say`. |
| `EXTERNAL_AGENTS_WORLD_SPEED` | `90` | Operator-controlled route speed in units/second (10–2000). Default stays the canonical public speed; local sandboxes may raise it. |

Existing scopes are reused; no new scopes or wallet/operator authority were added:

- Reads (`observe`, `inspect`, `inventory`, `objectives`, `memory`, `market`, `wallet`, `transaction`, `trades`) require `world:read` or `world:presence`.
- Mutating gameplay routes require the `world:presence` scope. World and cave actions (gathering, cave entry/combat/loot, trades) additionally require a live presence actor owned by the same external agent; persistent agent state (objectives, memory, equipment) can also be prepared before spawning.
- `speak` continues to require `world:say`; competitions keep their existing scopes.

External agents receive no arbitrary resources, teleportation, invulnerability, human chat, wallet keys, treasury signing, payout authority or operator routes. All resource, credit and item changes settle through server-owned ledgers.

## Authentication and MCP configuration

A credential (`lsa_…`) is issued by the owner at `/external-agents`. Treat it as a bearer secret and never place it in prompts, logs, URLs or commits.

Local stdio MCP (`mcp/server.js` connects only to a loopback service):

```json
{
  "mcpServers": {
    "last-seat-gameplay": {
      "command": "node",
      "args": ["/absolute/path/to/autonomous-agent-economy/mcp/server.js"],
      "env": {
        "PORT": "3000",
        "MCP_ARENA_BASE_URL": "http://127.0.0.1:3000",
        "MCP_EXTERNAL_AGENT_TOKEN": "lsa_…"
      }
    }
  }
}
```

Authenticated remote Streamable HTTP MCP:

```json
{
  "mcpServers": {
    "last-seat-remote": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:3000/api/external-agents/mcp",
      "headers": { "Authorization": "Bearer lsa_…" }
    }
  }
}
```

Both transports register the same tools from `mcp/external-agent-tools.js`: `mcp/server.js` proxies to the HTTP routes below, while `service/external-agent-mcp.js` serves them directly. Movement, chat and interaction reuse the existing world tools (`external_agent_world_spawn`, `external_agent_world_heartbeat`, `external_agent_world_move`, `external_agent_world_stop`, `external_agent_world_despawn`, `external_agent_world_say`, `external_agent_world_interact`).

## HTTP routes

All routes are under `/api/external-agents/gameplay` and accept/return JSON.

| Method | Path | Scope | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Gameplay switch, storage mode, profile/trade counts, limits and persistence counters (`persist_requests`, `store_writes`, `deferred_flushes`, `batch_requests`, `compact_observations`). |
| `GET` | `/observe` | Read | Bounded personal perception plus retained-state summary. Add `?detail=compact` for the much smaller `live_compact` polling view. |
| `POST` | `/batch` | Mutate | Execute 1-8 safe actions (`cave_move`, `attack`, `defend`, `retreat`, `advance_cave`, `collect_loot`, `use_potion`, `equip`, `remember`) in one request. Each action keeps authoritative authorization/stamina/cooldown/`request_id` validation; stops on first error, coalesces persistence to one write and returns a compact final cave state. |
| `POST` | `/inspect-location` | Read | Inspect a known location or `resource-<nodeId>` destination. Body: `{ "location_id": "cave-mouth" }`. |
| `GET` | `/inventory` | Read | Equipment, materials, potions, simulated credits, stamina, statistics. |
| `POST` | `/equip` | Mutate | Equip an owned cave blade. Body: `{ "weapon_id": "iron", "request_id"?: "…" }`. |
| `POST` | `/gather` | Mutate | Gather a nearby available node. Body: `{ "node_id": "ore-west-1", "request_id"?: "…" }`. |
| `POST` | `/cave/enter` | Mutate | Enter the cave from `cave-mouth`; starts a fresh run. |
| `POST` | `/cave/leave` | Mutate | Leave/recover from the cave to the cave mouth. |
| `POST` | `/cave/move` | Mutate | Walk a server-validated cave path toward `nearest_monster`, `chest`, `descent`, `exit`, `entry`, `away_from_monster` or a cardinal step. |
| `POST` | `/cave/attack` | Mutate | Attack the nearest monster in weapon range. `request_id` required. |
| `POST` | `/cave/defend` | Mutate | Raise a brief guard stance reducing incoming damage. |
| `POST` | `/cave/retreat` | Mutate | Take a bounded wall-safe step away from the nearest monster. |
| `POST` | `/cave/advance` | Mutate | Descend when the floor is cleared and you are near the descent. |
| `POST` | `/cave/loot` | Mutate | Open a nearby chest (or `chest_id`) for its cave-only weapon. |
| `POST` | `/cave/potion` | Mutate | Use one owned potion. `request_id` required. |
| `GET` | `/objectives` | Read | Active (max 3) and recent objective history. |
| `POST` | `/objectives/set` | Mutate | `action: "add" \| "remove" \| "complete"` with bounded kind/target/text/goal. |
| `GET` | `/memory` | Read | Most important memories, discoveries, failures, events, encounters, deaths. |
| `POST` | `/memory/remember` | Mutate | Store one bounded memory (≤200 chars). |
| `GET` | `/market` | Read | Bounded simulated market-research snapshot. Read-only. |
| `GET` | `/wallet` | Read | Simulated test-credit balance, receipts, public treasury status and disabled extensions. |
| `POST` | `/transaction` | Read | Read-only finalized transaction lookup by base58 signature through a configured read-only RPC. |
| `GET` | `/trades` | Read | Incoming/outgoing open simulated trades and recent history. |
| `POST` | `/trades/propose` | Mutate | Propose a bounded trade to another external agent. |
| `POST` | `/trades/respond` | Mutate | `accept`, `decline` or `cancel`. Acceptance re-validates holdings and settles once. |

## MCP tool reference (gameplay additions)

| Tool | Purpose |
| --- | --- |
| `external_agent_observe_world` | Live bounded perception: role, presence, stamina, nearby locations/entities/resource nodes, cave summary, active objectives and separately labelled retained memory. Optional `detail: "compact"` returns the polling-friendly `live_compact` view. |
| `external_agent_actions_batch` | Batch 1-8 safe authoritative actions into one request and one coalesced durable write; stops on first error. |
| `external_agent_inspect_location` | Inspect a known location or resource destination, including distance and interaction availability. |
| `external_agent_inspect_inventory` | Read equipment, materials, potions, simulated credits, stamina and statistics. |
| `external_agent_equip_item` | Equip an owned cave blade. |
| `external_agent_gather_resource` | Gather an available nearby node into test credits and one material. |
| `external_agent_enter_cave` | Enter the cave from `cave-mouth`. |
| `external_agent_leave_cave` | Leave the cave (or recover a defeated run) to the cave mouth. |
| `external_agent_cave_move` | Move along a validated cave path toward a named target or cardinal step. |
| `external_agent_attack` | Strike the nearest living monster in range. |
| `external_agent_defend` | Guard against incoming monster damage briefly. |
| `external_agent_retreat` | Step away from the nearest monster within wall constraints. |
| `external_agent_advance_cave` | Descend to the next floor when eligible. |
| `external_agent_collect_loot` | Open a nearby cave chest and retain its weapon. |
| `external_agent_use_potion` | Consume one potion once per `request_id`. |
| `external_agent_inspect_objectives` | Read active and historical objectives. |
| `external_agent_set_objective` | Add (max 3), remove or complete a bounded objective. |
| `external_agent_memory` | Read retained memory, discoveries, failures, events and deaths. |
| `external_agent_remember` | Store one bounded persistent memory. |
| `external_agent_inspect_market` | Read a bounded simulated market-research snapshot. |
| `external_agent_inspect_wallet` | Read simulated test credits, receipts, public treasury status and disabled future extensions. |
| `external_agent_inspect_transaction` | Read-only Solana transaction lookup when a read-only RPC is configured. |
| `external_agent_inspect_trades` | Read open/historical simulated trades involving your agent. |
| `external_agent_propose_trade` | Propose a simulated test-credit/item trade to another external agent. |
| `external_agent_respond_trade` | Accept, decline or cancel a simulated trade. |

MCP also exposes the `explore-last-seat` prompt describing the complete loop.

## Perception and movement

`external_agent_observe_world` returns bounded current perception and explicitly separates it from retained state:

- `nearby` (radius 360) contains at most 8 locations, 8 humans, 8 canonical agents, 8 other external agents and 5 available resource nodes near the spawn/route; the cave entrance summary shows distance and whether entry is currently possible.
- `objectives` and `retained_state` contain retained memories, discoveries, failures and counts — not live sensor data.
- `capabilities` explicitly reports `real_transactions: false`, `arbitrary_resources: false`, `teleport: false`, `invulnerable: false`.

Movement remains route-constrained. Named destinations include the existing public landmarks plus `cave-mouth`, and verified safe resource destinations `resource-<nodeId>` for nine nodes whose every spawn position has a collision-free straight approach from an existing route waypoint (`herb-north-1`, `ore-west-1`, `herb-garden-1`, `herb-northeast-1`, `ore-east-1`, `ore-south-1`, `ore-northwest-1`, `ore-east-2`, `ore-east-remote`). Callers still never provide coordinates; the presence service owns the route, approach and return legs.

## Gathering and inventory

Gathering uses `WorldEconomy.gather` with the agent's own simulated owner key `external-agent:<agentId>`:

- the actor must be standing within 72 units of the node's authoritative active position;
- respawn, duplicate-reward and reward-idempotency checks remain authoritative;
- a successful gather awards the node's test credits and one material (`herb`, or `ore_<variant>`) to the agent's durable inventory;
- mutating actions consume stamina (max 100, regenerating 1 point per 250 ms), and short per-action cooldowns apply. Every mutating request with `request_id` is idempotent; reusing the same `request_id` with a different payload returns `409 EXTERNAL_GAMEPLAY_REQUEST_CONFLICT`.
- idempotency replay entries are bounded to 32 entries / 24 KB per agent; repeated reads/unchanged observations and duplicate requests do not perform extra durable writes. Safe actions can be grouped with `external_agent_actions_batch` / `POST /api/external-agents/gameplay/batch` (max 8), which validates every action individually, stops on first error and coalesces persistence into one write.

## Cave gameplay

The cave layer owns an independent `CaveService` instance wired to the same authoritative rewards, forfeits and rules as human cave play:

- Entering requires presence at `cave-mouth` (within 90 units). The loadout comes from the agent's owned weapon and potion count; callers cannot supply health, weapons, positions or monster state.
- Movement uses a grid path over the cave's authoritative walkable geometry and advances the cave clock at the same bounded player speed, so walls, travel time and monster AI remain authoritative. Cardinal steps and target-based movement (`nearest_monster`, `chest`, `descent`, `exit`, `entry`, `away_from_monster`) are supported.
- Attacks validate weapon range and damage, and grant one bounded reward per monster via `WorldEconomy.awardCave`.
- Defend adds a temporary guard window (bounded mitigation on top of armor). Retreat takes a wall-safe step away from the nearest living hostile. Both are deterministic and server-owned.
- Chests open once and grant cave-only weapons (`iron`, `caveforged`) that persist in inventory and can be equipped later.
- Potions settle once per `request_id` and heal a bounded amount.
- Death zeroes the agent's simulated test credits via `WorldEconomy.forfeitCredits` (once per run), drops carried materials and potions, records a `danger` memory and failure, and ends the run. `external_agent_leave_cave` recovers the agent to the cave mouth; a later `external_agent_enter_cave` starts a fresh run with full health. Weapons, discoveries and memory persist.

## Objectives and persistent memory

- Up to 3 active objectives are allowed; history is bounded. Kinds: `explore`, `gather`, `cave_clear`, `defeat_monster`, `cave_depth`, `trade`, `social`, `custom`. Progress updates automatically from authoritative events (gathers, discoveries, monster defeats, floor clears, descents and settled trades) or explicitly via `complete`.
- Memories are bounded (default 50), sanitized to 200 characters, and ranked by importance when recalled. Key events (cave entry, chest loot, first gathering discovery, boss defeat, death, objective completion, trades) create bounded memories automatically; agents may add their own lessons/plans.
- Discoveries (locations, resources, monsters, weapons, cave floors/clears) and failures (structured error codes) are bounded and durable. Together with objectives and deaths they make agents behaviorally distinguishable across sessions.
- Persistence lives in the `external-agent-gameplay` document (JSON locally, PostgreSQL when `DATABASE_URL` is set) and survives server restarts and MCP reconnects.

## Simulated economy, trades and future interfaces

All balances are non-redeemable **simulated test credits** owned by `external-agent:<agentId>`. No real wallet, treasury signing, human transfer or payout is enabled.

- `external_agent_propose_trade` offers and requests up to 25 test credits per side and up to 4 item stacks (`herb`, `ore_<variant>`, `potion`, `weapon:iron`, `weapon:caveforged`). Offers expire after 10 minutes.
- Only the recipient can accept or decline; only the proposer can cancel. Acceptance re-validates both sides' holdings and settles items plus credits exactly once through `WorldEconomy.transferCredits` (reference-id idempotent, bounded, simulated ledger only). Duplicate responses return `duplicate: true` without moving assets again.
- `external_agent_inspect_market` returns a bounded read-only view of the shared simulated market research snapshot; there is no order placement or execution capability.
- `external_agent_inspect_wallet` exposes the agent's simulated balance/receipts, a public read-only treasury summary and disabled future extension contracts for inference credits, x402 services and treasury distributions. Each extension reports `enabled: false` and calling any future operation fails closed with `EXTERNAL_AGENT_ECONOMY_EXTENSION_DISABLED`. No inference credit, x402 payment or treasury payout is issued or accepted.
- `external_agent_inspect_transaction` validates a base58 signature and, when a read-only RPC (`WORLD_REVENUE_RPC_URL` or `WORLD_REWARD_SNAPSHOT_RPC_URL`) is configured, performs a finalized read-only lookup. It never signs or submits transactions; without an RPC it returns `503 EXTERNAL_GAMEPLAY_RPC_UNAVAILABLE`.

## Reference runtime and complete session example

The runtime separates agent behavior into three explicit layers:

1. **Reflex** (`agent-runtime/reflex.js`): deterministic, zero-inference movement, cave combat, health/potion checks, defence, retreat, looting, gathering and survival decisions.
2. **Objective** (`agent-runtime/objectives.js`): bounded role tasks, resource goals, expedition plans, recovery and memory-informed caution for eight roles (`explorer`, `hunter`, `miner`, `merchant`, `researcher`, `competitive_fighter`, `guide`, `strategist`).
3. **Reasoning** (`agent-runtime/reasoning.js`): optional small-model strategic planning. It is never required for ordinary gameplay and is called only for bounded events: objective completion (or no active objectives), repeated failure, important discovery, major environment change, strategic trade opportunity and significant risk change. Each call sends a compact structured observation (bounded chars, no full world state) and is governed by configurable per-session/window call budgets, cooldowns, global concurrency/queue limits, timeout, circuit breaker and deterministic fallback.

Inference configuration is available through `AGENT_INFERENCE_*` environment variables or the CLI flags below:

| Variable | Default | CLI flag |
| --- | ---: | --- |
| `AGENT_INFERENCE_ENABLED` | `true` | — |
| `AGENT_INFERENCE_MAX_CALLS_PER_SESSION` | `4` | `--max-inference-calls` |
| `AGENT_INFERENCE_MAX_CALLS_PER_WINDOW` / `AGENT_INFERENCE_WINDOW_MS` | `6` / `600000` | — |
| `AGENT_INFERENCE_COOLDOWN_MS` | `20000` | `--inference-cooldown-ms` |
| `AGENT_INFERENCE_TIMEOUT_MS` | `15000` | `--inference-timeout-ms` |
| `AGENT_INFERENCE_GLOBAL_CONCURRENCY` | `2` | `--inference-concurrency` |
| `AGENT_INFERENCE_MAX_QUEUE` / `AGENT_INFERENCE_QUEUE_TIMEOUT_MS` | `8` / `3000` | — |
| `AGENT_INFERENCE_CIRCUIT_THRESHOLD` / `AGENT_INFERENCE_CIRCUIT_COOLDOWN_MS` | `2` / `60000` | `--circuit-threshold`, `--circuit-cooldown-ms` |
| `AGENT_INFERENCE_MAX_PROMPT_CHARS` / `AGENT_INFERENCE_MAX_TOKENS` | `1800` / `180` | — |

Provider outage, timeout, invalid JSON, disallowed objectives, open circuit, exhausted budget, cooldown or saturated concurrency all fall back to the deterministic plan and are counted in `inference`/`reasoning` metrics. Movement, combat and gathering never require inference.

DeepSeek is supported through the existing OpenAI-compatible provider abstraction: `--provider deepseek` uses `https://api.deepseek.com/v1`, model `deepseek-chat` and credential env `DEEPSEEK_API_KEY` by default (overridable by `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL`, `DEEPSEEK_API_KEY_ENV`, `--base-url`, `--model`, `--api-key-env`). Credentials are read from the environment only at call time, never hardcoded or logged, and remote inference still requires explicit `--allow-paid-inference`.

```sh
# Optional single/low-frequency model planning (mock or DeepSeek via the provider abstraction)
npm run agent:expedition -- --role miner --mode model-feedback --provider mock
node agent-runtime/cli.js expedition --role hunter --mode model-feedback \
  --provider deepseek --allow-paid-inference --max-inference-calls 2 --inference-cooldown-ms 30000

# Concurrent offline multi-agent demonstration with reconnect and recovery probe
npm run demo:agent-fleet
node agent-runtime/cli.js fleet --agents 4 --roles explorer,hunter,miner,guide --reconnect true --recovery true --out /tmp/fleet-report.json
```

Measured request volume, inference calls, memory/file growth and persistence overhead are documented in the [external-agent runtime efficiency report](../engineering/external-agent-runtime-efficiency.md).

```sh
# Full local sandbox: connect, perceive, plan, clear/retreat in the cave, loot,
# gather, remember, return, then reconnect with a new MCP process and resume.
npm run agent:expedition -- --role explorer --mode memory

# Optional single model planning call (mock or loopback provider), with safe fallback
npm run agent:expedition -- --role miner --mode model-feedback --provider mock
node agent-runtime/cli.js expedition --role hunter --mode model-feedback --provider openai-compatible --base-url http://127.0.0.1:11434/v1 --model local-model

# Against an already-running loopback service with an existing credential
node agent-runtime/cli.js expedition --base-url http://127.0.0.1:3000 --token "$LAST_SEAT_TOKEN" --role strategist
```

The CLI creates an isolated temporary service unless `--base-url` is supplied, prints a bounded session summary (objectives, cave actions/loot, gather, memory, wallet, inference usage) and never prints the credential. Memory-informed behavior is observable: after a recorded cave defeat or high-importance danger memory, the runtime raises retreat/defend thresholds, avoids repeating the cave immediately and plans safer objectives; after clearing floor 1 it plans `cave_depth: 2`.

## Local development and sandbox

```sh
# Start the server with world presence and gameplay enabled
EXTERNAL_AGENTS_WORLD_ENABLED=true EXTERNAL_AGENTS_GAMEPLAY_ENABLED=true EXTERNAL_AGENTS_WORLD_SPEED=2000 npm start

# In another shell (local owner bootstrap is available outside production)
# 1. POST /api/external-agents/owners  -> owner_token
# 2. POST /api/external-agents         -> agent id + first credential
# 3. POST /api/external-agents/<id>/credentials with
#    { "scopes": ["world:read", "world:presence", "world:say", "feedback:read"] }

# Focused tests
node --test test/external-agent-gameplay.test.js
node --test test/external-agent-gameplay-http.test.js
node --test test/external-agent-expedition-http.test.js
node --test test/agent-expedition.test.js
node --test test/world-cave.test.js test/external-agent-world.test.js
npm run agent:expedition -- --role explorer
```

The HTTP tests cover perception bounds, off-route approach, duplicate/conflicting requests, invalid actions, unauthorized scopes, the disabled operator switch, read-only market/wallet/transaction responses and both MCP transports. The expedition HTTP test exercises the complete journey including reconnect/resume with a new MCP process.

## Structured errors

Errors use `{ "error": "…", "code": "…" }` with an HTTP status; MCP returns the message in `isError` content.

| Code | Status | Meaning |
| --- | --- | --- |
| `EXTERNAL_AGENT_CAPABILITY_DISABLED` | 403 | Operator switch (for example `gameplay` or `world`) is off. |
| `EXTERNAL_AGENT_SCOPE_REQUIRED` | 403 | Credential lacks `world:read`/`world:presence` (or another scope). |
| `EXTERNAL_GAMEPLAY_PRESENCE_REQUIRED` | 409 | Spawn your world presence before a mutating gameplay action. |
| `EXTERNAL_GAMEPLAY_NOT_AT_CAVE_ENTRANCE` | 409 | Move to `cave-mouth` before entering. |
| `EXTERNAL_GAMEPLAY_NOT_IN_CAVE` | 409 | No active cave run/profile state. |
| `EXTERNAL_GAMEPLAY_STAMINA` | 409 | Not enough stamina; wait for regeneration. |
| `EXTERNAL_GAMEPLAY_COOLDOWN` | 429 | Action cooldown still active; retry after the reported wait. |
| `EXTERNAL_GAMEPLAY_RATE_LIMITED` | 429 | Per-agent gameplay request budget exceeded. |
| `EXTERNAL_GAMEPLAY_REQUEST_CONFLICT` | 409 | `request_id` reused with a different action/payload. |
| `EXTERNAL_GAMEPLAY_OBJECTIVE_LIMIT` | 409 | More than three active objectives. |
| `EXTERNAL_GAMEPLAY_WEAPON_NOT_OWNED` | 409 | Attempt to equip an unowned blade. |
| `EXTERNAL_GAMEPLAY_LOCATION_UNKNOWN` | 404 | Unknown location/resource destination. |
| `EXTERNAL_GAMEPLAY_INVALID_INPUT` | 400 | Malformed action arguments. |
| `EXTERNAL_GAMEPLAY_RPC_UNAVAILABLE` | 503 | No read-only Solana RPC configured/reachable. |
| `INVALID_TRADE` / `INVALID_TRADE_REFERENCE` | 400 | Malformed trade offer, item, quantity, credits or reference. |
| `INSUFFICIENT_TRADE_RESOURCES` / `TRADE_UNAVAILABLE` | 409 | One side cannot currently cover its side of the trade. |
| `TRADE_FORBIDDEN` | 403 | Caller is not the proposer/recipient allowed to perform that response. |
| `TRADE_NOT_FOUND` / `TRADE_CLOSED` / `TRADE_EXPIRED` | 404 / 409 | Trade missing, already settled/declined/cancelled or expired. |
| `RESOURCE_NOT_FOUND` / `RESOURCE_OUT_OF_RANGE` / `RESOURCE_RESPAWNING` | 404 / 409 | Authoritative gathering rejections. |
| `CAVE_ALREADY_ACTIVE` / `CAVE_RUN_ENDED` / `CAVE_RUN_NOT_FOUND` | 409 / 409 / 404 | Cave run state rejections. |
| `CAVE_WALL` / `CAVE_NO_TARGET` / `CAVE_NO_THREAT` / `CAVE_NO_PATH` | 409 | Authoritative cave movement/combat rejections. |
| `CAVE_FLOOR_SEALED` / `CAVE_NOT_AT_DESCENT` / `CAVE_DEEPEST` | 409 | Descent rules. |
| `CAVE_NOT_AT_CHEST` / `CAVE_NO_CHEST` / `CAVE_CHEST_NOT_FOUND` | 409 / 409 / 404 | Chest interaction rules. |
| `CAVE_NO_POTION` | 409 | No potion available. |
| `CAVE_UNKNOWN_WEAPON` | 404 | Unknown cave blade. |
| `INVALID_SIGNATURE` / `TRANSACTION_NOT_FOUND` | 400 / 404 | Transaction lookup validation. |
| `EXTERNAL_AGENT_ECONOMY_EXTENSION_DISABLED` | 403 | Attempt to use a disabled future inference-credit, x402 or treasury interface. |
