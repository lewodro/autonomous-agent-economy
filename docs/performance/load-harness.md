# Performance load harness

`scripts/perf/harness.js` starts a real Last Seat server in an isolated
temporary data directory, drives synthetic traffic, and reports measurements
taken from inside that process. It never touches production, never uses real
inference, and never spends credits.

## Quick start

```sh
npm run perf:idle
npm run perf:presence
npm run perf:compound
```

Or choose a scenario and load directly:

```sh
node scripts/perf/harness.js --scenario idle --seconds 60
node scripts/perf/harness.js --scenario mixed --players 20 --viewers 50 --seconds 15
node scripts/perf/harness.js --scenario sse-fanout --players 20 --viewers 50 --seconds 15
node scripts/perf/harness.js --scenario compound --players 4 --seconds 15
node scripts/perf/harness.js --scenario mixed --players 20 --viewers 50 --seconds 15 --json
```

| Argument | Meaning |
| --- | --- |
| `--scenario` | `idle`, `presence` (players + viewers, no movement), `sse-fanout` or `mixed` (players move at 10 Hz while viewers consume SSE), `compound` |
| `--players` | Synthetic world visitors, 0-40 (the server cap) |
| `--viewers` | Read-only SSE viewers, 0-100 (the server cap) |
| `--seconds` | Measured window; warm-up and cooldown are excluded from the summary |
| `--cooldown` | Seconds after clients disconnect, used to observe retained memory |
| `--json` | Print the full report as JSON |
| `--database-url` | Run against Postgres and report statement counts, pool clients and per-row writes |
| `--gc-ms` | Spawn with `--expose-gc` and force a collection every N ms (distinguishes lazy GC from a leak) |

## What is measured

`scripts/perf/instrument.js` is preloaded with `--import` and records one JSONL
row per interval:

- RSS, heap used/total, external and array-buffer memory;
- CPU time as a fraction of one core;
- event-loop delay (mean, p99, max) and event-loop utilization;
- active handles and requests.

When `--database-url` is supplied it also wraps the shared `pg` pool to count
statements by verb/table, `durable_state` namespaces and `world_state` row IDs,
plus the maximum number of pool clients observed. The wrapper exists only in the
harness process; production SQL and code paths are unchanged.

HTTP health latency and presence-call latency are recorded by the harness, and
SSE totals count messages and bytes actually delivered.

## Isolated infrastructure

- `MATCHES_DIR` points at a fresh temporary directory per run.
- Visitor identities are real signed cookies minted by the server; each client
  keeps its own cookie.
- Market discovery and quote polling are disabled for the run.
- Hosted/public model inference is disabled; no provider is contacted.
- Economic values are the simulation defaults; no payout path is enabled.

## Interpreting a run

- **CPU fraction** is relative to one core. Render's free instance is
  `0.1 CPU / 512 MB`, so 10% here is roughly a whole free-instance core budget
  (exact parity depends on hardware).
- **Event-loop utilization** above ~50% or **p99 delay** above ~100 ms means
  latency-sensitive gameplay is at risk, even if the mean looks fine.
- **RSS after cooldown** includes V8 pages that are freed but not returned to the
  OS. Pair a run with `--gc-ms 15000` and compare heap after cooldown before
  concluding that memory leaked.
- Runs on a shared developer machine vary by several points; repeat a scenario
  three times and compare medians rather than single runs.
