# Agent notes

Guidance for agents changing Last Seat. Keep it short and factual.

## Ground rules

- Last Seat rules, settlement and combat authority live in the Rust engine
  (`rust/`) and the deterministic Node services. Do not move authority into the
  renderer, a model, or a background timer.
- Economic settlement, extraction, identity and progression writes are
  synchronous and durable. Optimize simulation and presentation first.
- Run `node --test` before committing. Browser tests need Chrome and are
  separate (`npm run test:browser*`).
- Never commit `node_modules`, `rust/target`, `web/dist`, local data
  directories, secrets or generated perf output.

## Where things live

- `server.js` - HTTP routes, service wiring, background schedulers, shutdown.
- `service/` - authoritative services (world presence, Compound, arena,
  market research, inference gateway, storage).
- `src/` - pure rules and economy primitives shared with the Rust side.
- `web/src/` - browser presentation. The visual agent owns this area.
- `rust/` - the Last Seat / Survival / economy engines.
- `test/` - `node:test` suites; one file per area.

## Performance work

The harness is `scripts/perf/harness.js`; usage and scenario arguments are in
`docs/performance/load-harness.md`, and measured numbers plus safe concurrency
limits are in `docs/performance/resource-report.md`.

Rules for optimization changes:

1. Measure first. Record a baseline with the harness (repeat runs; medians, not
   one sample) or an isolated benchmark.
2. Prefer a small change with a measurable effect over a rewrite.
3. Keep one clock per simulator. If you add a timer, unref it, clear it on close,
   and say what owns it.
4. Bound every Map/queue/cache you add, or delete entries when work completes.
5. Serialize an SSE frame once and write it to every viewer; never stringify per
   listener.
6. Model calls go through `InferenceGate` and a per-agent `InferenceBudget`.
   Routine gameplay must stay deterministic and offline; a saturated provider
   returns the validated fallback.
7. After changing a hot path, rerun the relevant load profile and the tests.

## Deployment

`render.yaml` describes the free Render setup (0.1 CPU / 512 MB web instance,
shared Postgres pool). Do not deploy, rotate secrets, enable payouts or upgrade
paid infrastructure from an agent session.
