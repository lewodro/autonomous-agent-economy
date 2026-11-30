# Last Seat × ArcDirector — integration feasibility study

**Status:** experimental, opt-in, disabled by default. Not an official partnership.
**Upstream evaluated:** `danielsig/ArcDirector` commit `fb974903bc79e055389d2f460044204aef4cbd6a` (v0.7.0, 2026‑11‑24), cloned to a separate research directory outside Last Seat.
**Local inference:** Ollama 0.40.16 on Apple M4 (10.7 GiB unified memory), `qwen2.5-coder:7b` Q4_K_M (~4.43 GiB VRAM).

---

## 1. ArcDirector architecture overview

ArcDirector is a TypeScript library (`arc-director/`, MIT, no runtime dependencies; optional `@wllama/wllama` peer for browsers). The example game (`game/`, `kindling/`) is **not** part of the published library and was not copied.

| Subsystem | Implementation | What it does |
|---|---|---|
| Facade | `director/ArcDirector.ts` (`tick`, `connect`, `addCharacter`, `addCollective`, `onVerb`, `onStep`, `onThink`, `exportCast`, `restoreCast`, `pushEvent`) | Composition root; owns cast, verbs, queue, features, model registry |
| Arc VM | `arc/arc-machine.ts`, `arc/validate.ts`, `arc/parse.ts`, `arc/schema.ts`, `arc/wire.ts` | Model replies become validated `Arc = Step[]`; steps join with `&&` / `;` / `||` |
| Verbs | `arc/stock-verbs.ts`, `collective/collective-verbs.ts`, `rts/rts-verbs.ts`, `genre/genre.ts` | Stock grammar: `go_to`, `wander`, `pick_up`, `give`, `offer`, `say`, `wait`, `remember`, `set_goal`, `watch`, `loop`, `when`, `law`, `choose`, `command`, RTS/RPG verbs |
| Minds/characters | `mind/mind.ts` (1998 lines), `character/ArcRunner.ts`, `Persona.ts`, `GoalsFeature.ts` | `Mind.tick` / `Mind.thinkNow` produce an arc; `Persona` holds identity, goals, memories, watches |
| Collectives | `collective/Collective.ts` | **One mind** commands many characters; `command()` assigns each unit its own arc; no hard roster cap |
| Memory | `memory/store.ts`, `mind/MindMemory.ts` | Shared `MemoryPool` with per-character views, forgetting (`FORGETFULNESS=60`), embeddings, `exportCast`/`restoreCast` |
| Perception | `perception/SightFeature.ts`, `hearing`, `carrying`, `mind/TalkFeature.ts`, `mind/MapFeature.ts` | Host supplies `Sight {self, objects[]}`, inventory, sound, talk ranges, map snapshots |
| Scheduling | `think/scheduler.ts`, `think/queue.ts`, `director/ModelSlots.ts` | Priority think queue (start/major/watch/rethink), `batchWait`, `maxParallel` leases, abortable thinks |
| Inference | `inference/http.ts`, `presets.ts`, `browser.ts`, `system-one.ts`, `fake.ts` | `addOllama`, `addLMStudio`, `addHttp`, `addWllama` (WebGPU/WASM), `addJev`, `addFake`; JSON-schema replies, retries, timings, catalog |
| Host contract | `host.ts`, `world/world-types.ts` | `HostWorld.find`, `geometry.getPose`, `routes.steerToward`, `transfers.transfer`; verbs call these callbacks |
| Tooling | `control/` (WS hub on 127.0.0.1:3921), `mcp/` (stdio MCP tools), `bench/` | Dev control, AI logs, scenario benches; MCP has no auth beyond localhost + session id |

The library is **provider-independent at the application boundary** (`InferenceProvider.chat`), and its host callbacks are likewise a thin contract. This is what makes an adapter possible: Last Seat can supply observations and receive arcs without importing any inference or game code.

---

## 2. Compatibility with Last Seat

### Existing seam

`service/adapters.js` already exposes `adapterFactories` and `decisionsFor(config, observation, budget)`; `service/runtime.js:29` calls it, merges decisions with Rust defaults, and enforces `busy` + `expected_turn`. `service/model-adapter.js` already provides `InferenceBudget` (requests/tokens/per-agent caps), bounded 8 KB JSON parsing, `validateDecision` (action allowlist `work|guard|challenge|cooperate`), retry/fallback, and `publicDecisionReason` that strips private reasoning.

The new provider registers through that exact seam; no rewrite of the agent system.

### Concrete mapping

| Last Seat | ArcDirector | Adapter treatment |
|---|---|---|
| `service/adapters.js` `adapterFactories` | provider registry (`addOllama`/`addHttp`/`addFake`) | `'arcdirector'` factory registered only in `server.js` when `ENABLE_ARCDIRECTOR=1` |
| `decisionsFor` → `decide(observation)` | `Mind.thinkNow({about, enact:false})` → `Arc` | Arc steps are mapped to `{agent_id, action, target}` and passed to `validateDecision` |
| `service/agent-mind.js` (`goals`, `short_term`, `long_term`, `controller`) | `Persona` goals, `MemoryPool`, `MindMemory` | ArcDirector `exportCast()` persisted atomically (mode 0600) under `ARC_DIRECTOR_CAST_DIR`; restored on next mind creation |
| Rust `strategy::choose` fallback | host-driven characters (no mind) | Still authoritative fallback when ArcDirector is unavailable, invalid or over budget |
| `WorldAgentPresenceService` route walk | `go_to` / `wander` stock verbs | Dev controller maps `navigate`/`explore` to bounded `setIntent({waypoint})`; movement still advanced by the server's 100 ms tick and adjacent-waypoint rule |
| `WorldEconomy.gather` (test credits, idempotency key) | `pick_up` / RTS `gather` | Direct call with `agent:<id>` owner; range and respawn enforced by `WorldEconomy`, never by the model |
| Arena `work/guard/challenge/cooperate` | custom schema-only verbs | Arc step verb becomes the validated action; `challenge`/`cooperate` targets are checked against living agents |
| `service/event-stream.js`, arena logs | `onLog`, `onThink`, `onStep` | Dev-only ring buffer at `/api/arcdirector/status` (loopback, non-production); no prompts or memory exposed |

### What ArcDirector can replace / extend / coexist with

- **Replace:** nothing by default. Heuristic decisions remain for all existing agents.
- **Extend:** the *decision source* for explicitly opted-in agents in private experiments (arena) and up to three plaza agents in dev.
- **Coexist:** Rust engine, arena/survival/compound schedulers, durable state and SSE presence are unchanged. All ArcDirector outputs are requests; Last Seat remains authoritative for movement, inventory, credits, identity and permissions.

### What is deliberately not integrated

- Marketplace purchase/equip verbs: no shared-world marketplace purchase or equipment endpoint exists in Last Seat (`ServiceMarket` is a Rust demo; farm/funded flows are separate). Inventing one would be a fake integration.
- ArcDirector's example game scenes, sprites, WASM/GGUF weights, MCP control hub and Jev decision service are not vendored or used.
- The compiled core is vendored from the pinned commit (`vendor/arcdirector/`, MIT notices and `PROVENANCE.md`). ArcDirector is not published on npm; it cannot be pinned as a normal dependency.

---

## 3. Existing agent architecture (for comparison)

- **~20 identities, four rosters:** JS `src/economy.js` `PROFILES`/`createState(20)`; Rust `rust/src/config.rs` `default_config` (Ember/Moss/Pip/Luna roles); arena rooms (`service/arena-rooms.js`), survival (`service/arena-survival.js`), Compound (`service/compound-game.js`, capacity 4–12) and plaza presence (`service/world-agent-presence.js`, `MAX_WORLD_AGENTS=6`).
- **Decisions today are heuristic/mixed:** `rust/src/strategy.rs` `choose`, `src/strategies.js`, `rust/src/arena_survival.rs`, `service/compound-game.js` `agentAct`; plaza agents follow a fixed route with no model call. Existing opt-in model path is `HttpModelAdapter.decide()` (OpenAI-compatible only, gated in production).
- **Identity/persistence:** `service/agent-mind.js` v1 mind schema, `service/durable-state.js` (Postgres jsonb or file), session checkpoints (`service/session-store.js`), arena/survival/compound stores.
- **Observation/action:** Rust `observe`/`decide`/`step` with `expected_turn`; HTTP presence/cave/duel/economy/farm/compound routes with body caps, allowlists, cooldowns and sliding-window limiters.
- **Scheduling:** 100 ms plaza tick, 180 ms survival tick, ~3.5 s arena matches, 500 ms Compound logic, per-agent 0.3–1.2 s jitter; client-driven experiment turns.

ArcDirector adds persistent per-agent goals/memories, a generated arc rather than a single action, priority/event-triggered replanning, and a provider boundary. Last Seat keeps identity, authority and persistence.

---

## 4. Recommended deployment model

**A. Dedicated runtime (recommended).** One Node process (the Last Seat server) hosts one compiled ArcDirector core and one loaded model via Ollama (`http://127.0.0.1:11434/v1`) or LM Studio. The server owns leases, serialization, staggering, budgets and persistence; Last Seat remains authoritative. Ollama binds to loopback and is never exposed publicly. `ARC_DIRECTOR_PROVIDER=http` supports a hosted OpenAI-compatible endpoint with `validateProviderTransport` and a dedicated `*_API_KEY` env var; in production it must pass the existing `ENABLE_PUBLIC_MODEL_INFERENCE` admission check.

**B. Browser-local WebGPU (possible, not used for shared agents).** Chrome on this machine exposes WebGPU (`vendor: apple`, `architecture: metal-3`, adapter/device available). ArcDirector's `BrowserProvider` uses `@wllama/wllama` WASM workers, requires JSPI/cross-origin isolation and downloads split GGUF models; it is designed for a player's private NPCs. A browser must never independently control global agents: it has no authoritative roster lease, can disconnect/suspend GPU work, and cannot be trusted. Recommended use is private experiments with explicitly assigned, ephemeral agents whose actions are simulated locally or submitted as *requests* to the server with the same allowlist and rate limits. Not enabled in this prototype.

**C. Ownership/lease rules implemented here.** One server-side runtime, one mind per `(mode, agent_id)`, bounded queue (20), per-think timeout, staggered decision start, `busy` guard on the world controller, atomic cast persistence, and fallback on any failure. A browser disconnect cannot remove or duplicate an agent: agents are server-owned roster entries; spectator SSE is read-only for agents. State recovery uses the same checkpoint path as other experiments plus the ArcDirector cast file.

---

## 5. Prototype results

Enabled with `ENABLE_ARCDIRECTOR=1`, `ENABLE_ARCDIRECTOR_WORLD=1`, provider `ollama`, model `qwen2.5-coder:7b`.

**Arena experiment** (session `1035f9a1-6a2b-4fba-b2d7-8766065319fa`, 3 agents, 3 turns):

- All three agents used the `arcdirector` provider; `GET /api/experiments/...` replay showed `AgentThinking` → `AgentActionSelected` → `WorkCompleted` → `ResourceChanged` events.
- Credits changed from 12 each to **14 / 15 / 18** after three authoritative turns — real, observable game state driven by model-generated decisions.
- One live arc from agent‑1:
  `work(until=prev.credits >= 4) && challenge(target=agent-2, until=prev.credits >= 4) && work(...) && challenge(target=agent-3, ...)`
  The adapter selected the first allowed verb (`work`) and passed it through `validateDecision`.

**World controller** (three plaza agents with distinct goals/allowlists):

- Agent A (explorer): `observe`, `explore`.
- Agent B (gatherer): `gather` → server replied `out-of-range` → replanned to `inspect_inventory`; four `gather` attempts were all rejected by server range/respawn checks (never by the model).
- Agent C (observer): `observe`, `interact` (when in roster).
- Telemetry recorded 29 decisions / 29 applied results; verbs observed: `observe` ×21, `gather` ×4, `inspect_inventory` ×3, `explore` ×1; 25 `ok`, 4 `out-of-range`.
- Browser world page held **60 FPS** (rAF median 16.7 ms, p95 16.7 ms) while the controller was running.

**Failure found and fixed:** a stalled model call once left queued thinks accumulating for ~17 minutes. The runtime now has a bounded queue (20), a per-think timeout (`ARC_DIRECTOR_TIMEOUT_MS + 5 s`), and a controller re-entrancy guard. A clean 45-second soak after the fix produced 13 decisions with max decision time **3.5 s** (model warm), including `gather` → `inspect_inventory` replanning. Regression tests cover the fake-provider path.

**Dev inspection:** `GET /api/arcdirector/status` (loopback, non-production) reports provider/model, active minds, current arc steps, action results, decision time, and runtime status. It does not return prompts, private memories or wallet data.

---

## 6. 20-agent benchmark (measured, not estimated)

Harness: `arcdirector-research/bench/ollama-bench.mjs` — compact public observation, JSON-only reply, allowlisted verbs, 2 rounds per agent, 250 ms stagger. Two server configurations were tested.

| Config | Agents | Calls | Success | Wall | Calls/min | Wall p50 | Queue p50 | Queue max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `OLLAMA_NUM_PARALLEL=1` | 1 | 2 | 100% | 8.7 s | 13.7 | 4.85 s | ~0.08 s* | — |
| `=1` | 5 | 10 | **50%** (transport failures) | 329.5 s | 1.8 | 4.87 s | — | — |
| `=4` | 1 | 2 | 100% | 10.0 s | 12.0 | 5.73 s | 0.004 s | 0.004 s |
| `=4` | 5 | 10 | 100% | 29.9 s | 20.0 | 10.7 s | 1.2 s | 8.3 s |
| `=4` | 10 | 20 | 100% | 49.7 s | 24.2 | 21.0 s | 11.4 s | 18.3 s |
| `=4` | 20 | 40 | **100%** | 128.3 s | 18.7 | 58.3 s | 45.9 s | 57.2 s |

\* With `np=1`, Ollama's `total_duration` includes queueing; queue is measured as `total − load − prompt_eval − eval`. The 5-agent `np=1` run also had five `fetch failed` errors, so it was not a reliable configuration.

**Fairness:** every agent received exactly its two calls in all `np=4` runs (1/5/10/20), with no starvation. **Invalid plans:** 0 in the raw harness (JSON parse + verb allowlist); in the live world prototype, invalid *actions* were range/respawn rejections from the authoritative service, not malformed arcs. **Replans:** 0 in the raw harness (no rejection feedback); 4 in the live world controller after `out-of-range` results. **Responsiveness:** a 20-agent share of one model gives a decision roughly once per minute per agent — acceptable for a persistent world, not for twitch gameplay. **Memory/CPU:** one `qwen2.5-coder:7b` Q4_K_M resident at 4.43 GiB VRAM; `llama-server` RSS ~5.9 GB; sampled CPU 2.4–18.6% (instantaneous `top` samples; GPU utilization unavailable without elevated privileges). Output ~21 tok/s under 20-way load vs ~26 tok/s single agent.

**Scope caveat:** these are **20 independent minds sharing one loaded model** (the adapter creates one ArcDirector character/mind per agent). ArcDirector also supports **20 characters driven by a few collective minds** (`Collective` with one `Mind`), which would be cheaper but was not benchmarked. **20 independent model instances** is not viable on this machine: one model already occupies ~4.4 GiB of 10.7 GiB. Browser WebGPU acceptance and Metal adapter were verified, but a 20-agent WebGPU run was **not** performed (wllama model download + JSPI setup not part of this prototype).

Therefore: 20 individually identified, remembered and scheduled agents are *technically demonstrated* with one shared local model; they are not yet demonstrated at interactive latency.

---

## 7. Privacy and security

- All model inputs are built from public observations (`observationSummary`, `sightFor`); private account data, wallet addresses, treasury signing, withdrawal routes and filesystem paths are never passed to the provider.
- Interpret every arc as untrusted. `enact:false` prevents ArcDirector from touching game state; Last Seat validates verb and arguments, maps to an allowlisted action, and applies it through existing authoritative services.
- Server retains movement validation (`WorldAgentPresenceService`), inventory/credits (`WorldEconomy`), purchases (none exposed to agents), combat results (Rust), identity and account permissions.
- `InferenceBudget` caps requests/tokens per agent; provider transport is validated (HTTPS in production, loopback otherwise); timeouts, bounded queue and deterministic fallback prevent stalls from becoming world stalls.
- Experimental credits are `mode:'test_credits'` only; no payout or treasury path is reachable from this adapter.
- Cast snapshots and logs are local files with mode 0600; diagnostics are loopback-only and omit prompts/memories.
- Not yet addressed: a signed lease token for externally hosted/browser-local runtimes, and per-agent rate limiting at the HTTP route layer (the current controller is server internal).

---

## 8. Questions for Daniel

1. Is `thinkNow({enact:false})` + `exportCast`/`restoreCast` the intended embedding pattern for a server-side host with authoritative actions, or is there a cleaner "decision-only" API?
2. What is the recommended way to run many independent minds on one `HttpProvider` model while keeping per-mind memory isolated — one `ArcDirector` per mind (as prototyped) or one director with many characters and explicit `thinkNow`?
3. How should `maxParallel`, `batchWait` and `rethinkInterval` be tuned for ~20 agents with ~1 decision/minute targets on a single 7B model?
4. Are there plans to publish `arc-director` on npm or provide an official compiled artifact? Vendoring `dist` from a pinned commit works but is awkward.
5. What are the practical limits of `BrowserProvider` (JSPI, COOP/COEP, split GGUF size) on a shared-world host, and is there an ownership/lease concept upstream for externally driven characters?
6. Does `restoreCast` have a supported migration story when verb kits or feature sets change between versions?
7. Would a "Last Seat host adapter" example (host verbs → server action requests, no example game) be a useful upstream contribution?

---

## 9. Recommended next steps

1. Keep the flag off in production; run a longer dev soak with 20 arena agents sharing one model and measure cost per accepted decision.
2. Add a signed lease + per-agent rate limiter if any inference is ever delegated to an external/browser runtime.
3. Benchmark a collective-driven configuration (e.g., 4 minds commanding 20 characters) against 20 independent minds.
4. Replace the fixed per-agent verb sets with a server-side policy file so goals/allowlists are reviewable without code changes.
5. Add a dev-only status page using existing styles if visual inspection is needed; do not modify the public world UI.
6. Discuss embedding pattern and browser ownership with Daniel before proposing any upstream PR.

---

## 10. Files added/changed

- `vendor/arcdirector/` — compiled core, MIT notices, `PROVENANCE.md`
- `service/arcdirector-runtime.js` — provider-independent runtime, minds, persistence, telemetry, bounded queue
- `service/arcdirector-integration.js` — arena adapter, world controller, action mapping
- `service/adapters.js`, `server.js`, `rust/src/config.rs` — opt-in registration, dev route, provider validation
- `service/world-agent-presence.js` — additive `setIntent` (bounded, server-authoritative)
- `test/arcdirector-integration.test.js` — targeted tests with the fake provider
- `.env.example`, `docs/arcdirector-integration.md`, `docs/arcdirector-collaboration.md`
