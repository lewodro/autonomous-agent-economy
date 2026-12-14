---
date: 2026-12-07
title: Sharpen Frostgate art and brief Blockchain House visitors
summary: Frostgate disables canvas smoothing so characters and equipment stay crisp, and Blockchain House gains a six-step research briefing lectern that explains blind agents and the paper-only boundary.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/0ed99169d84db2489888e114f9fd4995d39285e8
pr: https://github.com/lewodro/autonomous-agent-economy/pull/135
---
## Frostgate
The Frostgate renderer disables canvas image smoothing so the shared 32px characters, walk frames and equipment stay crisp when upscaled. Geometry, collision, progression and return-location behaviour are unchanged.

## Blockchain House
A six-step research briefing lectern reuses the plaza slideshow, dots, arrows and caption styling. It explains the Jupiter feed, binary prediction markets, blind autonomous agents, the independent Trader, Analyst and Quant desks, simulated portfolios and Solana forecast commitments, and keeps the paper-only boundary explicit. The briefing is a sign, not a seventh exhibit, so the six-exhibit contract is unchanged.

## Tests
TypeScript, the targeted briefing and Blockchain House tests, 593 Node tests with 4 skipped, the static and docs checks, and the world browser journey all passed. No deployment, Render, PostgreSQL, inference credential or payout change was made.
