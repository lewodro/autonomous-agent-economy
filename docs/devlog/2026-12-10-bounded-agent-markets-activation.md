---
date: 2026-12-10
title: Bounded Agent Markets activation and honest paper-perp reporting
summary: The checked-in production configuration now runs bounded 30-minute research rounds with a hard spend cap, and every public surface describes the separate paper perpetual ledger instead of claiming there is no Jupiter Perps integration.
category: markets
status: experimental
commit: https://github.com/lewodro/autonomous-agent-economy/commit/55e767c
---
## Why
The quote-monitoring fix made executable market data reliable, but the deployment blueprint still described a read-only, automated-off system with old budgets, and the economy desk still said Jupiter perpetuals had no REST integration after the paper ledger landed. This change aligns the checked-in configuration and the public descriptions with what the system actually does.

## Configuration
`render.yaml` now records: four researched markets, six monitored markets, a 12-second quote refresh, ten-minute discovery, a 30-minute research round, `$2` daily and `$20` total estimated-spend caps, DeepSeek thinking at high effort with 1,200 output tokens and a 60-second timeout, no retries, raised request/token guards, and the separate paper perpetual ledger. The model name and base URL stay in the secret store (`sync: false`).

The durable spend ledger enforces the dollar caps before each hosted request. The request/token guards are secondary per-process limits. Four markets times three agents times 48 rounds is up to 576 hosted requests per UTC day, so the request guard is 1,000 rather than the old 300.

## Honesty
- The economy capability note now says there is no real perp execution, that a separate paper ledger observes Jupiter Perps reference prices, and that no funding rate, open interest or executable quote is claimed.
- The Blockchain House research wing shows the perp reference prices and paper equity it reads from `/api/market-research/perps`, labelled as a separate simulation.
- The supervised-round script validates the deployment's actual bounded limits instead of the previous hard-coded `$0.50/$5` and two-market values.
- The README now separates playable, experimental, dry-run, read-only and disabled functionality.

## Boundaries
Real trading, mainnet payouts, treasury transfers, holder distributions and mainnet signing remain disabled. Paper profit is not revenue. No deployment was verified from this checkout; the configuration is prepared for an operator with dashboard access.

## Tests
- `node --test`: 747 tests, 743 pass, 4 skipped, 0 fail.
- `npm run test:postgres` against local PostgreSQL: 27 pass.
- `node scripts/check.js`, `tsc -p web/tsconfig.json --noEmit` and `node scripts/check-docs.js` pass.
