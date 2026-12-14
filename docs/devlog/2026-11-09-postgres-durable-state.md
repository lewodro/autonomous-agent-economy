---
date: 2026-11-09
title: Production history moves into PostgreSQL
summary: World documents, Arena records, replays and checkpoints gained a shared Postgres implementation with the same service boundaries as the local JSON fallback.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/79d477efdbea0abf20ceceb1683c7f11d15765bf
pr: https://github.com/lewodro/autonomous-agent-economy/pull/73
---
## Why
A Render filesystem is not a durable record. Restarting or redeploying could lose the history that makes Arena statistics, replays and player progress meaningful.

## What shipped
Postgres is the production source of truth whenever `DATABASE_URL` is configured; local and offline development keep atomic JSON files below `MATCHES_DIR`. Two durable shapes carry the data: independently keyed JSON documents in `durable_state` under a `(namespace, record_id)` key, and world documents in `world_state`. Writes are serialized and use upserts, and services still validate their own record schema before exposing recovered data.

Legacy JSON records are imported only when no matching database row exists, using `ON CONFLICT DO NOTHING`, so a restart or retry cannot duplicate or overwrite an accepted row. Movement frames and presence heartbeats stay ephemeral and are never written as durable ownership data.

## Follow-through
The restart and legacy-import path was later exercised against a real Postgres instance in CI on 2026-11-16, and the signed-in beta journey followed on 2026-12-11.
