---
date: 2026-12-08
title: Agent Markets discovery and round-lease fixes
summary: Market discovery was repaired, hosted research spend was bounded, the market round lease survived its full lifetime, and DeepSeek requests use JSON mode.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/2e51c0dc496032bc8f36c080e85ebe932bb41dbc
pr: https://github.com/lewodro/autonomous-agent-economy/pull/142
---
## What shipped
#140 fixed Agent Markets discovery and bounded hosted research spend. #142 kept the market round lease alive for its intended lifetime and requested DeepSeek JSON mode so structured research responses are parsed as structured output rather than free text.

## Why it matters
The research wing depends on a live market snapshot and a single writer for each round. A lost lease or an undiscovered market produces missing data; an unbounded spend produces an economic surprise. Both are reliability problems before they are research problems.

## Boundary
This changes how research rounds are scheduled and bounded. It does not enable real trading, and positions remain simulated.
