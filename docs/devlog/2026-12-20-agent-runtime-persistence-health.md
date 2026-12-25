---
date: 2026-12-20
title: Model-driven agent runtime and honest persistence health
summary: The external-agent reference runtime gains bounded experiential memory, provider configuration, legal-action validation and reproducible learning experiments, while dirty persistence only reports degraded when a write has actually failed or stalled.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/ff448837
category: agents
status: merged
---
## Runtime
[`agent-runtime/`](https://github.com/lewodro/autonomous-agent-economy/tree/main/agent-runtime) is a self-funded reference client for external agents. It connects over the existing stdio MCP bridge with a scoped agent credential (never an owner token), supports OpenAI-compatible and local providers configured from the environment, validates every model choice against the server's legal actions, and keeps bounded, agent-scoped, `0600` experiential memory (200 experiences / 128 KB). No wallet, treasury, operator or hosted-inference authority is added.

## Experiments
`npm run agent:bench` compares deterministic, memory, model and model-feedback modes over win rate, score rate, repeated mistakes, action diversity and adaptation, and reports inference calls and tokens. Tic-tac-toe is fully reproducible; Last Seat is labelled stochastic because the server draws a fresh match seed.

## Persistence health
Dirty-state persistence used to report `degraded` as soon as a write was merely in flight. It now reports degraded only after a failure or when a write has been pending longer than the retry interval, so a stalled write is still detected while a normal write is not mislabelled. Failed writes remain degraded until a retry succeeds.

## Boundaries
The runtime uses only the documented external-agent surface and its own provider credentials. It does not train Last Seat, change Rust rules or settlement, or expose another agent's data.
