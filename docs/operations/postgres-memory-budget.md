# PostgreSQL memory and WAL budget on the 256 MB plan

The production database is Render PostgreSQL 18.7 on a 256 MB RAM / 0.1 CPU
plan ($6/month). Render reported the database unavailable (OOM) with repeated
restarts, while storage use was only 3.62% of 5 GB. This document records the
measured behaviour of the real workload against an equivalent constrained
server and the changes that keep the plan viable.

Reproduce with:

```sh
DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres \
  npm run bench:postgres-memory -- --pool 2 --seconds 120 --accounts 1000
```

The full plan comparison (pools 2/4/8, a 1 GB reference and a 10-minute soak)
runs in `.github/workflows/postgres-memory-bench.yml` against a `postgres:17`
container limited with `--memory 256m --cpus 0.1` (and `--memory 1g` for the
reference), `shared_buffers=64MB`, `max_connections=20`, `work_mem=2MB`,
`maintenance_work_mem=32MB`, `wal_buffers=4MB`.

## Document sizes

Measured at 1,000 accounts per service on PostgreSQL 17. "Raw" is the JSON the
application sends; "stored" is `pg_column_size` after JSONB/TOAST compression.
PostgreSQL allocates memory for the raw document while parsing and rewriting it.

| Document | Raw | Stored |
|---|---:|---:|
| `world_state/main` (farm, accounts, tiles) | 984 KB | 71 KB |
| `world_state/gameplay-progress` | 1.77 MB | 78 KB |
| `world_state/agent-relationships` | 818 KB | 37 KB |
| `world_state/social` | 386 KB | 32 KB |
| `world_state/world-events` | 260 KB | 27 KB |
| `world_state/gameplay` | 221 KB | 7 KB |
| `durable_state/arena-rooms` (per room, 2 min) | - | 22-47 KB |
| `durable_state/arena-rooms` (per room, steady) | - | up to ~200 KB |

Document size grows with the number of accounts. Re-run the benchmark with
`--accounts` matching production before changing plan.

## Sustained results (256 MB / 0.1 CPU, 120 s, pool comparison)

| Pool | Ops/s | p50 | p95 | p99 | WAL | WAL/op | Peak anon | Peak file |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 5.21 | 101 ms | 891 ms | 1.15 s | 23.7 MB | 37.9 KB | 58.0 MB | 127.3 MB |
| 4 | 5.23 | 95 ms | 895 ms | 1.14 s | 23.8 MB | 37.9 KB | 94.1 MB | 131.4 MB |
| 8 | 5.18 | 98 ms | 991 ms | 1.29 s | 23.6 MB | 37.9 KB | 109.5 MB | 130.8 MB |

Ten-minute soak at pool 2: 3,061 operations (5.1/s), p50 153 ms, p95 1.04 s,
p99 1.39 s, zero failures, 177 MB WAL (58 KB/op), peak **anon 63.5 MB** /
file 211.7 MB.

Reference 1 GB container, same 0.1 CPU: pool 2 anon peak 57.7 MB, pool 4
94.5 MB, with the same ~5.2 ops/s and p95 (~0.9 s). Raising RAM alone does not
raise throughput.

Findings:

- Sustained throughput is identical for 2, 4 and 8 connections: the server is
  CPU-bound at the 0.1 CPU quota. More connections do not add capacity.
- Anonymous memory (what can trigger the OOM killer) is 58 MB at pool 2,
  94 MB at pool 4 and 110 MB at pool 8. Two connections leave ~200 MB of the
  256 MB plan free.
- The `memory.current` peak near the plan limit is reclaimable page cache
  (`file`), not anonymous memory; it is not by itself an OOM prediction.
- Latency percentiles do not improve consistently with more connections.
- WAL is ~38-58 KB per operation: almost every operation rewrites a whole
  JSONB document, so WAL is proportional to document size, not to the changed
  field. At steady state the Arena room checkpoints dominate.
- The 1 GB reference has the same throughput and anon footprint as the 256 MB
  plan at the same CPU. The plan's RAM is not the throughput limit.

## Recommendation

Retain the 256 MB / 0.1 CPU plan and set `DATABASE_POOL_MAX=2`. The measured
application workload uses ~64 MB of anonymous memory in a ten-minute soak, has
no failures, and matches the throughput of both a larger pool and a 1 GB
reference. The observed production OOM is not reproduced by the application
workload; if Render reports it again while anon stays near this level, the
cause is provider-side overhead, so raise it with Render support before paying
for more RAM.

CPU, not RAM, is the capacity limit: 0.1 CPU sustains ~5 operations/s at
p95 ~1 s. An upgrade only helps if real traffic exceeds that, and it must add
CPU as well as memory.

Environment variables:

| Variable | Value | Why |
|---|---|---|
| `DATABASE_POOL_MAX` | `2` | Lowest measured anon memory with unchanged sustained throughput. |
| `DATABASE_HEALTH_TIMEOUT_MS` | `2000` (default) | Bounded health probe. |
| `DATABASE_HEALTH_CACHE_MS` | `3000` (default) | Avoid probing on every request. |
| `DATABASE_HEALTH_FAILURE_CACHE_MS` | `5000` (default) | Avoid hammering a failing database. |
| `COMPOUND_HISTORY_RETRY_MS` | `2000` (default) | Retry interval for completed Compound history. |

Keep payouts, trading and commitments disabled as configured; none of these
changes defer an economic transaction or a verified result.


## What changed

- `WorldStore` coalesces queued writes into the newest snapshot (one JSONB
  write and WAL record per burst) and skips a write identical to the last
  successful one. Joined callers still see the batch outcome.
- `DurableStateCollection` collapses an identical repeated `put`.
- `transactionState` keeps a digest instead of a second full copy of the
  document while the mutator runs.
- Arena rotated runs are archived once in `run-<id>` records; the hot room
  checkpoint holds only the current run and previous run ids.
- Survival checkpoints every 100 ticks (18 s) instead of 30 (5.4 s).
  Settlement and finished results still persist immediately.
- The shared pool defaults to 2 connections.

Not changed: immediate durable commits for economic transactions, progression
rewards, verified results and account changes; no retry logic; no fallback to
file storage.

## Verification

`npm run test:postgres` covers restart recovery, concurrent writers,
settlement idempotency and durable data integrity against a real PostgreSQL,
including a forced outage through a TCP fault proxy.
