---
date: 2026-12-10
title: Developer-funded inference grind league experiment
summary: Signed-in players who grind the shared world can receive spend-only promotional inference credits from the developer-funded budget.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/0fb242e
---
## Why
The project needed a fun, crypto-adjacent reason to stay in the shared world without turning game activity into a token promise, SOL payout or custody product. The league rewards the players who put in the most real farming activity and play time, using credits the developer already funds for hosted inference.

## Economy
`service/inference-grind-experiment.js` ranks signed-in `clerk:` accounts from persisted `seconds_played`, XP, harvests, sales and sale credits. Eligibility also requires recency, minimum play time and a minimum number of harvest plus sale actions. The operator can tune the top-N prize ladder, weights and thresholds in `/operator/economy`.

Awards call the existing `InferenceCreditGateway.grantPromotion` path. There is no second ledger. Promotional credits remain spend-only and are never payout-eligible, and the existing global budget and per-account cap still apply. Award request ids are deterministic per run and rank, so retries and process restarts cannot double-pay.

## Frontend
The operator console shows the overall, longest-online, best-grinder and harvest boards, the exact prize ladder, budget state, caps, blockers and a dry-run award plan. The Blockchain House economy desk shows a public top-five standings panel. Public responses use hashed account references and never return Clerk account keys.

## Boundaries
The experiment does not sign, trade, mint a token, spend treasury funds or move SOL. Rankings use lifetime counters plus a recency gate because the world does not persist a per-day play-time ledger. Operators can pause the league at any time and should pause it if activity looks scripted.

## Tests
- `node --test`: 733 tests, 729 pass, 4 skipped, 0 fail.
- `npm run test:postgres`: 27 tests pass, including award persistence, restart idempotency, budget and per-account caps.
- `npm run typecheck`, `npm run docs:check` and `node scripts/check.js` pass.
- The operator page inline module parses as an ES module.
