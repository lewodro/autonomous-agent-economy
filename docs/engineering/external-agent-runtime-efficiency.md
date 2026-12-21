# External-agent runtime efficiency report

This report measures the lightweight external-agent runtime and MCP gameplay surface after the efficiency work: explicit reflex/objective/reasoning layers, event-driven inference with budgets and fallbacks, compact observations, safe action batching, coalesced persistence and a concurrent offline fleet.

## Method

All numbers below were measured on a single local machine with Node `v26.10.0`, an isolated local Last Seat service (`MATCHES_DIR` temporary directory), loopback stdio MCP child processes and JSON/WorldStore persistence. No remote model, paid inference, real wallet, treasury or production service was used.

Reproduce:

```sh
# Offline 4-agent concurrent fleet + reconnect + authoritative recovery probe
npm run demo:agent-fleet
# or capture a JSON report:
node agent-runtime/cli.js fleet --agents 4 --roles explorer,hunter,miner,guide \
  --reconnect true --recovery true --out /tmp/fleet-offline.json

# Optional mock inference (clearly labelled mock, zero paid calls)
node agent-runtime/cli.js fleet --agents 2 --roles explorer,miner \
  --mode model-feedback --provider mock --inference-cooldown-ms 0 --reconnect false --out /tmp/fleet-mock.json

# Six-agent scale check
node agent-runtime/cli.js fleet --agents 6 \
  --roles explorer,hunter,miner,guide,competitive_fighter,researcher \
  --reconnect true --out /tmp/fleet-6.json
```

The JSON report records per-agent successful actions, MCP tool calls/requests, bytes received, inference calls, persistence counters from `/api/external-agents/gameplay/health`, durable document sizes and process heap usage. Request/byte metrics are read from the real stdio MCP clients (`agent-runtime/mcp.js`), not estimated.

## Offline concurrent fleet (4 agents, reconnect and recovery)

Roles: `explorer`, `hunter`, `miner`, `guide`. Each agent has its own owner, credential, MCP process and local memory file. The recovery probe runs concurrently using only public MCP tools.

| Metric | Value |
| --- | ---: |
| Wall time (all 4 agents + reconnect + recovery probe) | **21.7 s** |
| Agents completed / resumed after reconnect | 4 / 3 |
| Successful actions (attacks 16, kills 5, loot 1, gathers 2, explores 4, objectives completed 15, resumes 3) | **46** |
| Inference calls / paid inference calls | **0 / 0** |
| MCP tool calls (fleet agents) | 203 |
| MCP requests including initialize/tools list | 211 |
| Bytes received by fleet MCP clients | 404,373 (~1.99 KB per request) |
| Compact observations used for polling/reconnect | 43 |
| Batch requests / batched actions | 2 / 4 |
| Persist requests / store writes | 93 / 91 |
| Deferred batch flushes (one write for two actions) | 2 |
| Gameplay document size after all runs | 79,797 bytes |
| Agent memory files total | 6,438 bytes |
| Process heap delta (fleet/MCP client process) | ~8.2 MB |

The recovery probe (run alongside the 4 agents) independently verified the authoritative failure path with zero inference: it entered the cave, let a monster defeat it through normal monster AI, recorded **died**, **recovered at the cave mouth**, and started a **fresh run** with full health (43 tool calls, 0 inference calls, 21.1 s — overlapping the fleet wall time).

Per-agent request volume:

| Role | MCP tool calls | Inference calls | Outcome |
| --- | ---: | ---: | --- |
| explorer | 87 | 0 | cleared cave floor 1, looted `iron`, gathered `ore_copper`, resumed after reconnect with retained inventory/memory |
| hunter | 43 | 0 | entered cave, defeated a crawler (stopped at kill quota), no pending objective on reconnect |
| miner | 41 | 0 | gathered `herb` at a distinct assigned node, resumed plaza objective after reconnect |
| guide | 32 | 0 | inspected plaza and route, resumed retained objective |

Compared with the single-agent expedition baseline before this work (87 tool calls in session 1 + 14 on reconnect = 101), the compact/batched runtime uses **71 + 14 = 85 tool calls** (~16% fewer), while also dropping static cave geometry from compact action responses and polling via the small `live_compact` observation.

## Optional mock inference (2 agents)

The same runtime with a deterministic `MockProvider` through the existing provider abstraction (zero paid calls):

| Configuration | Wall time | Tool calls | Inference calls | Paid calls | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `--mode model-feedback --provider mock --inference-cooldown-ms 0` | 15.3 s | 99 | **4** (2 per agent) | **0** | One start plan + one event-triggered replan on objective completion/discovery per agent |
| same with default 20 s cooldown | 14.9 s | 99 | **2** (1 per agent) | **0** | The second event fell inside the cooldown and used deterministic fallback |

In both runs all 23 successful actions completed identically. Inference was called on roughly **4%** of tool calls when cooldown allowed replanning and **2%** with the default cooldown — never on movement, attack, defend, retreat, loot or gather steps. The mock provider is labelled `kind: mock` / `mocked: true` in results; `paid_inference_calls` is reported separately as 0.

## Scale check (6 agents)

| Metric | Value |
| --- | ---: |
| Wall time | 16.1 s |
| Agents completed / resumed | 6 / 4 |
| Successful actions | 73 |
| Inference calls / paid | 0 / 0 |
| MCP tool calls / requests | 320 / 332 |
| Bytes received | 625,122 |
| Persist requests / store writes | 112 / 109 |
| Batch requests / deferred flushes | 3 / 3 |
| Compact observations | 71 |
| Gameplay document size | 105,557 bytes |
| Agent memory files total | 9,678 bytes |
| Process heap delta | ~6.5 MB |

Three cave-capable agents cleared floor 1 concurrently. Because only two resource nodes are available initially, one of the extra gather attempts was rejected authoritatively with `RESOURCE_RESPAWNING` (recorded as a bounded failure and refused by `WorldEconomy`) — the intended bounded economic behavior, not a telemetry error. The 4-agent demo assigns distinct nodes to its two gather-capable roles so both parallel gathers succeed.

## What changed for efficiency

- **Three runtime layers:** `agent-runtime/reflex.js` (deterministic movement/combat/health/gather decisions), `agent-runtime/objectives.js` (role plans, bounded goals, memory-informed caution) and `agent-runtime/reasoning.js` (optional, event-driven, budgeted strategic planning). Ordinary gameplay never imports or requires a provider.
- **Event-driven inference:** planning triggers are limited to `no_active_objectives`, `objective_completed`, `repeated_failure`, `important_discovery`, `major_environment_change`, `strategic_trade_opportunity` and `significant_risk_change`. There is no periodic inference loop.
- **Compact prompts:** the reasoning prompt sends a bounded structured observation (≤1,800 chars by default) containing triggers, risk, objectives, important discoveries, resources, opportunities, environment signature and deterministic suggestion — never full world state or transient history.
- **Inference resource controls:** `AGENT_INFERENCE_*` environment variables and CLI flags configure per-session calls, sliding-window calls, cooldowns, per-call timeout, global concurrency and queue size/timeout, circuit-breaker threshold/cooldown, prompt character cap and max tokens. Saturated queues, open circuits, timeouts, invalid output and provider outages fall back to deterministic objectives.
- **DeepSeek support:** `--provider deepseek` maps to the existing OpenAI-compatible provider with default base URL `https://api.deepseek.com/v1`, model `deepseek-chat` and credential env name `DEEPSEEK_API_KEY` (all configurable); no credential is hardcoded, persisted or logged, and remote inference still requires explicit `--allow-paid-inference`.
- **MCP payload and request efficiency:** `external_agent_observe_world` accepts `detail: "compact"` (`live_compact`), cave actions accept `detail: "compact"` to omit static level layout, reconnect polls use adaptive intervals, safe guard+retreat runs as one `external_agent_actions_batch` request, and the batch endpoint coalesces persistence to one durable write.
- **Persistence and memory bounds:** repeated reads/duplicates skip writes, `state.updated_at` no longer churns on no-op persists, idempotency replay entries are capped at 32 entries / 24 KB, and transient events/memories/failures/discoveries remain bounded. Gameplay health exposes persistence counters (`persist_requests`, `store_writes`, `deferred_flushes`, `batch_requests`, `compact_observations`, `duplicate_requests`).

## Budget/circuit verification

Unit tests in `test/agent-reasoning.test.js` verify, with deterministic clocks and mock providers:

- unchanged state produces no trigger; each of the seven justified triggers fires for its event;
- compact observation serialization stays within its explicit character bound;
- per-session budget, sliding-window budget, cooldown and disabled inference return deterministic fallbacks with zero extra provider calls;
- repeated provider failures open the circuit breaker, skip calls while open (no provider invocation), and half-open after cooldown;
- a provider that never resolves is cut off by the configured timeout (30 ms test budget) and falls back deterministically;
- a shared global concurrency gate never exceeds `maxConcurrent`, rejects queue overflow immediately, times out bounded waits and causes saturated reasoners to fall back without calling the provider;
- DeepSeek settings, missing-credential failure, fake-fetch request shape and credential redaction in descriptors/results;
- reflexive cave decisions remain deterministic across movement, defend, retreat, potion, clear and descent states.

`test/external-agent-gameplay.test.js` additionally verifies compact payload size, batch validation/coalesced writes, duplicate/no-op write suppression and the 24 KB idempotency bound. The concurrent fleet and recovery behavior is tested in `test/agent-fleet.test.js`.
