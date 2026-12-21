# Resource consumption report

Measured with `scripts/perf/harness.js` (see [load harness](load-harness.md)).
All numbers come from a real server process; nothing here is estimated. The
harness uses isolated temporary storage, synthetic visitors, simulated credits
and no hosted inference.

## Deployment baseline

| Item | Value |
| --- | --- |
| Process topology | one Node HTTP process, one Rust `table-core` child, optional outbound market/model HTTP |
| Render web plan (`render.yaml`) | `free`: **0.1 CPU / 512 MB RAM** |
| Render database (`render.yaml`) | free Postgres, shared pool `DATABASE_POOL_MAX=8` |
| Durable documents | 14 `world_state` rows plus `durable_state` collections (matches, arena, market research, external agents) |
| Configured world caps | 40 players and 100 SSE viewers per world, 16 live match viewers |
| External agents | 1 active per owner, up to 12 in the world (world presence disabled by default) |
| Hosted inference | disabled in `render.yaml` (`ENABLE_PUBLIC_MODEL_INFERENCE=false`) |
| Market research | bounded paper research, 4 markets, 6h discovery, 30min auto round, hard USD caps |

Measurement machine: macOS, Node 26.10.0, local Postgres 17 for the database
counts. Absolute CPU numbers are machine-relative; the *shape* and the
before/after deltas are what transfer to Render.

## Idle baseline

Three minutes idle, file storage, after the changes below:

| Metric | Value |
| --- | --- |
| Startup RSS | 67.7 MB |
| RSS median / max | 94.7 / 123.5 MB |
| Heap median / max | 39.6 / 57.8 MB |
| CPU mean (of one core) | 2.95% |
| Event-loop utilization median | 4.9% |
| Event-loop delay mean / p99 max | 11.4 / 103.4 ms |
| Active handles median | 7 |
| RSS after cooldown | 124.7 MB |
| Heap after cooldown | 58.8 MB |

Forcing a collection every 15 s (`--gc-ms 15000`) leaves RSS at 121 MB but heap
after cooldown at 49.8 MB. The retained RSS is V8 pages that are freed but not
returned to the OS, not live objects; heap does not grow without bound over the
tested window. On a 512 MB instance this leaves roughly 390 MB for connections,
Postgres buffers and load, which the concurrency section below uses.

Idle CPU is dominated by the always-running arena simulation (Rust survival and
the four arena rooms) plus the Compound round clock and world-agent movement.
There is no duplicated timer: each simulator owns exactly one clock.

## Database traffic

Idle, 60 s, Postgres, after the changes:

- 73 statements in 61 s (1.2/s), of which 42 were `durable_state` inserts
  (`arena-rooms` checkpoints, `arena-survival` checkpoints) and 31 were
  `world_state` updates.
- Before coalescing arena statistics: 18 `world_state` updates hit the
  `arena-stats` row in ~32 s. After: 5 in the same window (**-72%**), because
  aggregate stats now write at most once per 5 s and still reconcile from the
  arena sources at startup.
- Observed pool clients: 1-2. `DATABASE_POOL_MAX=8` is well above the observed
  need; the remaining statements are startup DDL (`create table if not exists`
  and `alter table`) issued once per store per process start.

Arena and Survival checkpoints are the remaining steady writers. They are
deliberate durability for retained arena history; Survival already checkpoints
every 30 ticks and the arena rooms checkpoint once per settled match.

## Load profiles

| Scenario | CPU mean | ELU median | ELD p99 max | Health p95 | Presence p95 | RSS median / max |
| --- | --- | --- | --- | --- | --- | --- |
| Idle | 3.0% | 4.9% | 103 ms | - | - | 94.7 / 123.5 MB |
| Compound, 4 humans (12 seats) | 6.4% | 9.5% | 63 ms | 6.2 ms | - | 88 / 92 MB |
| 20 players moving, 50 SSE viewers | 13.2% | 19.3% | 55 ms | 18 ms | 25 ms | 87 / 89 MB |
| 40 players moving, 100 SSE viewers | 32.6% | 43.6% | 271 ms | 413 ms | 111 ms | 95 / 133 MB |

The last row is the configured ceiling and it stays functional with zero dropped
scenario requests, but p99 event-loop delay and health p95 are already too high
for comfortable gameplay. It is the point where the event loop, not memory, is
the limit.

At 40 players and 100 viewers the world stream delivered 781,100 SSE messages
(292 MB) in 20 s - about 39,000 messages/s. Each movement event is fanned out to
every viewer, so fanout cost grows with players × viewers.

## Optimizations and evidence

| Change | Evidence |
| --- | --- |
| Build each SSE frame once instead of once per viewer (`world-presence.js`) | Isolated benchmark with 100 viewers and 20,000 events: 510 ms → 11 ms (**44x**) for identical delivered frames |
| One keepalive timer per world instead of one per SSE connection (`world-presence.js`, `event-stream.js`) | 5 viewers now hold 1 timer (regression test asserts the timer starts once and stops with the last viewer); at 100 viewers that is 100 prune/write callbacks every 15 s reduced to 1 |
| Door lookup map and cached BFS in the Compound hot path (`compound-game.js`) | Compound CPU median 8.2% → 6.4% (-22%), ELU 11.2% → 9.5%, health p95 ~16 ms → 6 ms |
| Adaptive Compound clock (50 ms active, 250 ms lobby/finished) and coalesced in-round saves | Idle wakeups drop 5x outside a round; regression test asserts 10 logic ticks produce one queued write instead of ten |
| Coalesced arena statistics persistence (`server.js`) | `arena-stats` row updates 18 → 5 per ~32 s (-72%) |
| Skip idle perpetual market polling (`perp-paper-ledger.js`) | No venue request when there are no positions and research is not due; research still runs every 30 min |
| Global inference gate, request dedup and circuit breaker (`model-adapter.js`) | Regression tests cover the concurrency/queue bound, one provider call for identical in-flight observations, and breaker open/close without real credits |

End-to-end CPU deltas for the SSE changes were within run-to-run noise on a
shared machine (before: 13-25%, after: 13-16%), so the serialization evidence
above is the isolated benchmark rather than a claim about the noisy end-to-end
median.

## Inference efficiency

Routine gameplay is deterministic: RPS/Tic-Tac-Toe use the local strategy
selectors, Compound agents use rule-based `agentAct`, and Survival runs in the
Rust engine. Model calls exist only at the provider boundary.

Verified controls:

- **Per-agent budgets**: `InferenceBudget` caps requests and reserved tokens per
  agent and per session; market rounds use `DailyMarketInferenceBudget` with
  daily/total USD, request and token caps.
- **Global concurrency and backpressure** (new): `InferenceGate`, default 4 in
  flight and a 64-request queue; a full queue returns the deterministic
  fallback instead of growing memory.
- **Timeouts**: `AbortSignal.timeout` on every provider request.
- **Circuit breaker** (new): three provider failures open a 30 s breaker that
  returns the fallback without contacting the provider.
- **Deduplication** (new): identical in-flight observations for one agent share
  a single billable request; the map only holds in-flight work.
- **Offline fallback**: no endpoint, bad output, budget exhaustion, timeout,
  saturation and open breaker all return a validated fallback action.
- **Bounded context**: observations are field-whitelisted and truncated; model
  responses are capped at 8 KB.

`render.yaml` keeps hosted inference off and market inference behind hard spend
caps, so automated load tests never spend real credits.

## Browser performance

The browser is owned by the visual agent; this report only records what was
verified so the two can be reconciled.

Verified in `web/src`:

- One main `requestAnimationFrame` loop in `app.ts`; `pagehide` cancels it and
  destroys the renderer, input, presence stream and timers.
- The Aftergrowth WebGL view has explicit `low`/`balanced`/`high` presets,
  defaults to `low` on coarse pointers, caps pixel ratio by quality and viewport
  area, disables shadows/atmosphere on low, and disposes geometries, materials,
  textures, environment and renderer.
- Hidden tabs skip Aftergrowth rendering and resize work.

Recommendation for the visual agent: pause the 4 s `refreshWorldLive` poll while
`document.hidden` (the presence heartbeat must keep running to stay in the
world). No visual code was changed by this work.

## Safe concurrency limits

Using event-loop utilization below ~25% as the comfortable target and keeping
p99 delay under ~100 ms:

| Plan | World players | SSE viewers | External agents in world | Notes |
| --- | --- | --- | --- | --- |
| Free (0.1 CPU / 512 MB) | ≤ 10 | ≤ 20 | ≤ 3 | Headroom for one active Compound round and one market round |
| Starter (0.5 CPU / 512 MB) | ≤ 20 | ≤ 50 | ≤ 12 | Matches the measured 13% CPU / 19% ELU profile with 2x headroom |
| Standard (1 CPU / 2 GB) | ≤ 40 | ≤ 100 | ≤ 12 | Configured caps; measured ELU 44% and p99 271 ms, monitor p99 |

These are per-world limits for the single shared world. The database pool should
stay at or below the database plan's connection limit; 8 is generous for the
observed 1-2 clients, and 4 is enough on the free plan.

## Suggested low-resource configuration

```sh
NODE_OPTIONS=--max-old-space-size=256
DATABASE_POOL_MAX=4
ARENA_STATS_PERSIST_MS=10000
COMPOUND_SAVE_COALESCE_MS=5000
INFERENCE_GLOBAL_CONCURRENCY=2
INFERENCE_MAX_QUEUE=16
MARKET_QUOTE_REFRESH_MS=30000
MARKET_RESEARCH_AUTO_MS=3600000
EXTERNAL_AGENTS_WORLD_MAX_AGENTS=6
```

These are suggestions for an operator; this work does not change `render.yaml`
or any secret, and it does not deploy.

## Graceful degradation

Priority order implemented or preserved:

1. **Authoritative gameplay** - combat, movement, persistence and settlement
   keep their clocks. Compound logic and movement are never skipped; only save
   writes are coalesced, and round results still save synchronously.
2. **Durability** - economic settlement, extraction, identity and progression
   writes stay synchronous. Arena aggregate statistics may lag 5 s and reconcile
   from arena sources on startup.
3. **Backpressure** - slow SSE consumers are destroyed at their buffer caps;
   model calls beyond the global queue get a deterministic offline fallback.
4. **Optional work** - market quote polls skip when there is nothing to mark or
   research; market background writers stop on a stale world revision instead of
   competing; external-agent capabilities are independently switchable.

No economic action is silently discarded: when inference capacity is exhausted
the action falls back deterministically and the fallback is recorded in the
reason string rather than dropped.

## Reproducing

```sh
npm run perf:idle
npm run perf:presence
npm run perf:compound
node scripts/perf/harness.js --scenario mixed --players 40 --viewers 100 --seconds 20
```
