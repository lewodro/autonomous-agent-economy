# Technical collaboration notes — Last Seat × ArcDirector

*Prepared for a direct technical discussion with Daniel Sigurdsson. Not a partnership announcement; no contact has been made automatically.*

## Why these projects complement each other

Last Seat is a persistent multiplayer world with authoritative services (Rust engine, Node HTTP server, SSE presence, test-credit economy, arena and Compound experiments). It has identities, sprites, inventory, credits, combat resolution and durable state — but its agents are mostly deterministic heuristics.

ArcDirector provides persistent minds: goals, memories, personalities, priority think scheduling, event-triggered replanning and generated arcs from local or hosted models. It deliberately leaves the host world to the game.

Together: ArcDirector can be an **optional decision source** for Last Seat agents while Last Seat stays authoritative for every state change.

## What Last Seat already provides

- ~20 canonical agent identities (`agent-1`…`agent-20`) across arena, survival, Compound and the plaza.
- Existing model adapter seam (`service/adapters.js` → `decisionsFor`), inference budgets, action allowlist, deterministic fallback.
- Server-owned movement route, resource nodes with test credits and idempotency keys, arena/survival engines, SSE spectator stream.
- Feature flags via environment variables; no ArcDirector code loads unless `ENABLE_ARCDIRECTOR=1`.

## What ArcDirector provides

- Compiled core v0.7.0 at pinned commit `fb974903bc79e055389d2f460044204aef4cbd6a` (MIT), vendored as `dist` only.
- `Mind.thinkNow`, `Persona` goals/memories, `exportCast`/`restoreCast`, priority think queue, `addOllama`/`addHttp`/`addFake` providers.
- Arc grammar validated before execution; clear host contract; no runtime dependencies.

## Integration points supported by the actual source

1. `service/adapters.js` `adapterFactories` — new `'arcdirector'` provider in private experiments.
2. `Mind.thinkNow({enact:false})` returns an Arc without mutating game state; the adapter maps its first allowed verb to `{action,target}` and validates through `model-adapter.js`.
3. `WorldAgentPresenceService.setIntent` (additive) lets server-controlled plaza agents change waypoint/activity/pause without teleporting.
4. `WorldEconomy.gather` is called only with the agent's server-side position; range, respawn and idempotency stay authoritative.
5. `exportCast`/`restoreCast` persisted atomically to a mode-0600 local file per mind.

## What worked in the prototype

- Three privately configured agents with different goals/personalities in a dev experiment: credits moved 12 → 14/15/18 after three model-driven turns; replay contained `AgentThinking`/`AgentActionSelected`/`WorkCompleted` events.
- Three plaza agents with distinct allowlists produced observable `observe`, `explore`, `gather` and `inspect_inventory` intents; server rejected out-of-range gathers and the agent replanned.
- Live model (qwen2.5-coder:7b via Ollama) produced multi-step arcs with conditions, not canned replies.
- 20 independent minds sharing one loaded model: 40/40 valid decisions in 128 s with 4 model slots; all agents received equal calls. Browser world held 60 FPS.

## What remains difficult

- 20 agents get roughly one decision per minute each under the benchmark's long JSON prompts; this is not interactive responsiveness.
- One stalled provider call previously caused a long backlog; bounded queue/timeout now mitigate it, but a production lease/heartbeat is still needed if runtimes are external.
- ArcDirector has no npm release; vendoring compiled `dist` from a pinned commit must be redone deliberately on upgrades.
- Browser WebGPU is available on this machine (Chrome, Metal‑3) but was not used for shared agents: ownership, JSPI/WASM setup, GGUF downloads and GPU suspension make it unsuitable without a lease protocol.
- No shared-world marketplace purchase/equip endpoint exists yet, so those verbs were intentionally not invented.

## 20 independently thinking agents — result

**Tested, with limits:** 20 separate ArcDirector-style minds (one per agent) sharing a single `qwen2.5-coder:7b` model with `OLLAMA_NUM_PARALLEL=4`: 40 calls, 100% JSON/allowlist validity, 18.7 accepted calls/min, p50 wall 58.3 s, p50 queue 45.9 s, perfect fairness; 4.43 GiB VRAM. **Not tested:** 20 fully independent model instances (does not fit in 10.7 GiB) and 20-agent browser WebGPU inference. A few collective minds commanding many characters is supported upstream but not benchmarked here.

## Potential upstream contributions

- A minimal "authoritative host" example: host verbs returning action *requests*, no example game or assets.
- Tests for `thinkNow({enact:false})` with restored casts and changed verb kits.
- Documentation of recommended `maxParallel`/`batchWait` settings for many independent minds on one model.
- Optional first-class "decision-only" mode that returns validated arcs plus timing without requiring host world callbacks.

## Technical questions for Daniel

1. Is `thinkNow({enact:false})` the intended embedding for authoritative servers?
2. Preferred pattern for many isolated minds on one provider: one director per mind vs one director with many characters?
3. Tuning guidance for `maxParallel`, `batchWait`, `rethinkInterval` at ~20 agents.
4. Are npm releases or a stable compiled artifact planned?
5. Is there an upstream ownership/lease concept for browser-driven characters, and how should GPU suspension be handled?
6. Supported migration path for `restoreCast` when kits/features change?
7. Would a Last Seat host adapter example be useful upstream?
