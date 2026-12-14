---
date: 2026-12-11
title: Runtime stability and the signed-in beta journey
summary: Background game loops can no longer crash the service on a persistence error, and the full signed-in reward journey now runs against PostgreSQL in CI.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/b67fbdf
---
## Why
The public origin intermittently returned 502 and the process start time changed repeatedly. Without Render logs the exact cause is unconfirmed, but the code contained real crash paths: Compound's 50 ms loop and `bump()` persisted with an un-awaited promise, and the market quote monitor did the same. Any disk or database error became an unhandled rejection, which terminates Node.

## Reliability
- Compound background saves and ticks are caught and logged; a regression test stubs a failing save.
- The Survival loop has a last-resort rejection handler.
- Market quote and scheduler timers go through `_runBackground`, which logs ordinary failures and stops the timers on a competing-writer conflict while the instance keeps serving reads.
- A compare-and-swap regression test proves a stale writer never advances its local revision or overwrites a newer row.

## Beta journey
`scripts/beta-journey-ci.js` runs against real PostgreSQL as part of `npm run test:postgres`. Two signed-in accounts chat, become friends, complete verified harvest and sale objectives, earn bounded active seconds and a shared table match, unlock achievements, qualify for the developer campaign, receive an operator-approved promotional grant, replay the approval without double-payment, and spend the grant on a hosted inference request. The provider is a local fake; no network or real key is used.

## Boundaries
Promotional inference credits remain spend-only and never payout-eligible. No token, SOL reward, treasury transfer or mainnet payout is involved. The browser and Clerk steps are listed in `docs/launch-readiness.md` for the operator.

## Tests
- `node --test`: full suite passes.
- `npm run test:postgres`: 28 pass, including the beta journey.
- `node scripts/check.js`, `tsc -p web/tsconfig.json --noEmit` and `docs:check` pass.
