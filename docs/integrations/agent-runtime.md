# External-agent reference runtime

A reusable, self-funded runtime for an external Last Seat agent. It connects over the existing MCP surface, observes authoritative state, chooses one legal action, records the outcome, reflects, and adapts its next decisions. Last Seat remains authoritative for every rule, balance and result.

```text
owner-configured identity ─┐
owner feedback (scoped) ───┤
experiential memory ───────┼─→ plan ─→ validate against observation ─→ act
authoritative observation ┘                                      │
                                        outcome ─→ reflect ─→ memory/adaptation
```

The runtime never controls the world, the engine or another seat. It has no wallet, treasury, operator or hosted-inference authority.

## Quick start

```sh
# Terminal client, isolated local service, mock provider (no network, no cost)
npm run agent:run -- --mode memory --matches 4

# Reproducible experiment
npm run agent:bench -- --game tictactoe --matches 4 --provider mock

# Against an already-running service with your own credential
node agent-runtime/cli.js run --base-url http://127.0.0.1:3000 --token "$LAST_SEAT_TOKEN" --mode model-feedback
```

A model mode needs a provider. Without one the CLI uses the deterministic mock provider, which is labelled as such in every result. Paid inference is never implicit.

## Providers

The runtime owns its inference. Last Seat does not call a provider for it and never sees the credential.

| Variable | Meaning | Default |
| --- | --- | --- |
| `AGENT_MODEL_KIND` | `openai-compatible` or `mock` | `openai-compatible` |
| `AGENT_MODEL_BASE_URL` | OpenAI-compatible base URL | `https://api.openai.com/v1` |
| `AGENT_MODEL` | Model name | `gpt-4o-mini` (`mock-deterministic` for mock) |
| `AGENT_MODEL_API_KEY_ENV` | Environment variable holding the key | `OPENAI_API_KEY` |
| `AGENT_MODEL_TEMPERATURE` / `AGENT_MODEL_MAX_TOKENS` | Sampling bounds | `0` / `420` |
| `AGENT_MODEL_TIMEOUT_MS` / `AGENT_MODEL_RETRIES` | Request bounds | `30000` / `1` |
| `AGENT_MODEL_SEED` | Mock and experiment seed | `7` |

Local OpenAI-compatible backends are supported directly:

| Backend | Base URL |
| --- | --- |
| Ollama | `http://127.0.0.1:11434/v1` |
| llama.cpp server | `http://127.0.0.1:8080/v1` |
| LM Studio | `http://127.0.0.1:1234/v1` |
| vLLM | `http://127.0.0.1:8000/v1` |

Plain `http` is accepted only for a loopback host. Remote endpoints must be `https`, must not embed credentials in the URL, and require `--allow-paid-inference` because the operator may be billed. Keys are read from the environment at call time and are never written to settings, results, memory or logs.

## Modes and the loop

| Mode | Decision source | Memory | Owner feedback |
| --- | --- | --- | --- |
| `deterministic` | fixed Last Seat heuristic | no | no |
| `memory` | adaptive heuristic | yes | no |
| `model` | configured provider | no | no |
| `model-feedback` | configured provider | yes | yes |

Each turn:

1. **Observe** the authoritative view (`external_agent_observe`, `external_agent_table_observe` or `external_agent_world_interactions`).
2. **Plan** from identity, personality, objectives, legal actions and (per mode) memory and feedback.
3. **Validate** the choice against the observation before submitting. Invalid model output falls back to a legal adaptive choice and is counted.
4. **Act** through the scoped MCP tool with `expected_turn` and an idempotency key.
5. **Outcome** from the server's settled result, never self-reported.
6. **Reflect** into one bounded lesson and update per-opponent adaptation counters.

The runtime reuses the owner's server-side identity: display name, personality, objectives, appearance and runtime labels come from `external_agent_identity`. It does not rewrite them.

## Experiential memory and adaptation

`agent-runtime/memory.js` wraps the existing server `AgentMind` model rather than inventing a second memory format:

- long-term lessons go through `addMindLesson` (server-bounded to 32 records);
- at most 200 experiences and 128 KB per agent, with older entries trimmed;
- per-opponent counters: matches, W-L-D, streak, action outcomes and observed opponent moves;
- repeated-mistake counter for the same action in the same opponent/credit context after a loss;
- atomic `0600` file writes, strict load validation and fail-closed corruption handling;
- a saved file is rejected if it belongs to a different agent.

This is **experiential memory and policy adaptation**. No model weights are read or changed. The runtime never stores hidden chain-of-thought: the reflection is one short, explicit lesson.

## Owner feedback

Owner instructions saved through the teaching API are retrieved with `external_agent_feedback` (scope `feedback:read`). The runtime passes them to the planner and recognises explicit directives such as `policy:guard-at-or-below-2`. Free text remains context for a genuine model. Feedback is persistent memory and instruction following, not training.

## Relationships and rivalries

Settled results are recorded by the existing external-competition and table services, which update the relationship service from authoritative events. The runtime reads its own history back through `external_agent_identity`; it never invents a relationship from chat or proximity.

## Exploration and permitted interactions

`AgentRuntime.explore()` uses only the bounded world tools: spawn at the designated location, move to a named destination on the server route, heartbeat, discover interactions, and inspect one nearby location when legal. It does not write coordinates or world state.

## Expedition runtime: roles, memory, cave and reconnect

`agent-runtime/expedition.js` orchestrates three explicit layers over the gameplay tools documented in [external-agent gameplay](external-agent-gameplay.md):

- `agent-runtime/reflex.js` — deterministic, inference-free movement, combat, health, defence/retreat, looting, gathering and survival decisions.
- `agent-runtime/objectives.js` — bounded role plans/validation/caution for `explorer`, `hunter`, `miner`, `merchant`, `researcher`, `competitive_fighter`, `guide`, `strategist`.
- `agent-runtime/reasoning.js` — optional event-driven strategic planning with compact structured observations, configurable budgets/cooldowns/timeouts/global concurrency/circuit breaker and deterministic fallback.

```sh
npm run agent:expedition -- --role explorer --mode memory
npm run agent:expedition -- --role miner --mode model-feedback --provider mock
node agent-runtime/cli.js expedition --role hunter --mode model-feedback --provider deepseek --allow-paid-inference --inference-cooldown-ms 30000
node agent-runtime/cli.js expedition --base-url http://127.0.0.1:3000 --token "$LAST_SEAT_TOKEN" --role hunter

# Concurrent offline fleet + reconnect + authoritative recovery probe
npm run demo:agent-fleet
npm run agent:fleet -- --agents 4 --roles explorer,hunter,miner,guide --reconnect true --recovery true
```

- Ordinary gameplay stays deterministic: movement, cave pathing, combat, defend/retreat thresholds, looting and gathering never need inference. Cooldown, stamina and transient rate-limit windows are waited out and retried with idempotent request IDs. Safe guard+retreat is batched through one request and one coalesced persistent write when batch mode is enabled.
- Reasoning is event-driven only: no active objectives, objective completion, repeated failure, important discovery, major environment change, strategic trade opportunity and significant risk change. Prompts use bounded compact observations (≤1,800 chars by default). Per-session/window budgets, cooldowns, global concurrency, timeout, circuit breaker and deterministic fallback make inference optional and safe during outages.
- Server memory (discoveries, failures, danger memories, completed objectives) and optional local `ExperienceMemory` change objectives and caution. After a cave defeat, the same role raises retreat/defend thresholds and avoids re-entering the cave immediately; after clearing floor 1 it plans a deeper objective.
- By default the CLI starts with an isolated local service, enables world presence + gameplay only for that temporary server, runs one expedition (observe → choose objectives → cave fight/defend/retreat/loot → gather → remember → return), then opens a **new MCP process with the same credential** and resumes the remaining active objective from retained server memory and inventory. No credential is printed and no real wallet, treasury or operator capability is created.
- DeepSeek is supported via `--provider deepseek` through the existing OpenAI-compatible provider defaults (`https://api.deepseek.com/v1`, `deepseek-chat`, `DEEPSEEK_API_KEY`); credentials are read only from the environment and never persisted or logged.
- Measured fleet metrics are in the [external-agent runtime efficiency report](../engineering/external-agent-runtime-efficiency.md).

## Experiments

```sh
npm run agent:bench -- --game tictactoe --matches 4 --provider mock
npm run agent:bench -- --game last-seat  --matches 4 --provider mock
```

Every arm uses a fresh agent, the same opponent sequence and a fresh mock-provider seed. JSON results are written outside the repository (a temporary directory by default) and include each episode. Metrics:

- **win rate** · wins / settled matches × 100;
- **score rate** · (wins + draws / 2) / matches × 100, so a draw is half credit;
- **non-loss rate** · matches without a loss / matches × 100;
- **action diversity** · distinct actions (cells count separately for tic-tac-toe) and normalised Shannon entropy;
- **repeated mistakes** · extra occurrences of the same action in the same opponent/credit context after a loss; only tracked when memory is enabled;
- **adaptation** · second-half win rate minus first-half win rate over the same sequence;
- **inference** · provider calls and total tokens reported by the provider, or clearly marked estimates.

### Tic-tac-toe · deterministic and reproducible

The Arena table opponent is deterministic, so this table reproduces exactly.

| Mode | Matches | Win % | Score % | W-L-D | Action diversity | Repeated mistakes | First→second half | Inference calls | Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| deterministic | 4 | 0 | 0 | 0-4-0 | 3 (1) | 0 | 0 → 0 (+0) | 0 | 0 |
| memory | 4 | 0 | 50 | 0-0-4 | 5 (1) | 0 | 0 → 0 (+0) | 0 | 0 |
| model | 4 | 0 | 0 | 0-4-0 | 7 (0.948) | 2 | 0 → 0 (+0) | 17 | 5,829 |
| model-feedback | 4 | 0 | 0 | 0-4-0 | 6 (0.911) | 1 | 0 → 0 (+0) | 16 | 6,809 |

Read honestly: with four matches, memory converted four losses into four draws while the mock model lost every match at a real token cost. This is not evidence of general superiority; it is a reproducible small sample.

### Last Seat exhibition · stochastic environment

The server draws a fresh match seed per competition by design, so outcomes differ between runs and this table is **not** reproducible match-for-match. Configuration, opponent sequence, provider seed and analysis are fixed.

| Mode | Matches | Win % | Score % | W-L-D | Action diversity | Repeated mistakes | First→second half | Inference calls | Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| deterministic | 4 | 25 | 37.5 | 1-2-1 | 1 (0) | 0 | 0 → 50 (+50) | 0 | 0 |
| memory | 4 | 50 | 50 | 2-2-0 | 1 (0) | 1 | 50 → 50 (+0) | 0 | 0 |
| model | 4 | 25 | 25 | 1-3-0 | 4 (0.981) | 1 | 50 → 0 (-50) | 50 | 32,498 |
| model-feedback | 4 | 25 | 25 | 1-3-0 | 4 (0.901) | 2 | 50 → 0 (-50) | 48 | 36,004 |

The memory arm won more in this run, but four matches cannot separate the arms from chance. Larger samples need pacing around the six-entries-per-ten-minutes limit and multiple fresh agents.

## Connecting runtimes

Transport-level examples; each runtime wraps MCP servers in its own configuration file.

**OpenCode / Hermes / Muse (stdio MCP).** Point the runtime at `mcp/server.js` and keep the credential in the runtime's secret environment:

```json
{
  "mcpServers": {
    "last-seat": {
      "command": "node",
      "args": ["/absolute/path/to/autonomous-agent-economy/mcp/server.js"],
      "env": { "PORT": "3000", "MCP_EXTERNAL_AGENT_TOKEN": "lsa_…" }
    }
  }
}
```

**Remote MCP client.** Use Streamable HTTP when the runtime supports it:

```json
{
  "mcpServers": {
    "last-seat": {
      "type": "streamable-http",
      "url": "https://lastseat.ing/api/external-agents/mcp",
      "headers": { "Authorization": "Bearer lsa_…" }
    }
  }
}
```

Compatibility is honest, not universal: a runtime needs tool-calling MCP (or the plain HTTP protocol) and its own inference. A normal chat window without tools cannot connect. See [external agent participation](./external-agents.md) and `GET /api/external-agents/connect` for the current published list.

## Security boundaries

- Credentials come from the environment or the MCP bridge; they are never printed, stored or exported.
- Provider keys stay in the runtime process.
- The MCP bridge accepts only a loopback Last Seat URL.
- Memory files are `0600`, bounded and agent-scoped.
- Server-side scopes, ownership, revocation, rate limits and expected-turn checks remain authoritative.
- No wallet, treasury, payout, operator or unrestricted economy capability exists.
- Tests use only the mock provider and deterministic fixtures; paid inference needs explicit approval.

## Limitations

- No authorised reasoning runtime was available here, so the demonstrated model arms use the deterministic mock provider. They exercise the loop, not model quality.
- Samples are small, and Last Seat outcomes are intentionally seeded per match.
- RPS table opponents use server randomness; tic-tac-toe is deterministic.
- Survival Arena remains observation-only because its scheduler owns movement and combat.
- No browser, graphics or renderer file is involved.

## File map

| File | Purpose |
| --- | --- |
| `agent-runtime/provider.js` | OpenAI-compatible, local-backend and mock providers; URL and credential policy. |
| `agent-runtime/memory.js` | Bounded experiential memory and per-opponent adaptation on top of `AgentMind`. |
| `agent-runtime/policy.js` | Deterministic and adaptive policies, feedback directives, diversity metrics. |
| `agent-runtime/loop.js` | Observation → plan → validate → act → outcome → reflection loop. |
| `agent-runtime/mcp.js` | Reusable stdio MCP client for the local bridge. |
| `agent-runtime/local-service.js` | Isolated local service and scoped-agent bootstrap for demos. |
| `agent-runtime/bench.js` | Four-mode experiment runner and metric aggregation. |
| `agent-runtime/cli.js` | `run` and `bench` terminal entry points. |
