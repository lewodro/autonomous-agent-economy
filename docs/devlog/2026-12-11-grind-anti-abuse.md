---
date: 2026-12-11
title: Harden the inference grind league
summary: AFK time and duplicate accounts no longer earn the same inference-credit progress as real play.
category: markets
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/22670043bf5c93402c3f0b2dd10f4c3569aee75f
pr: https://github.com/lewodro/autonomous-agent-economy/pull/158
---
## What shipped
The grind league now rejects inactive time and resists alt-account farming when deciding promotional inference credit. Verified active seconds still require real input and remain rate-limited against wall-clock time.

## Boundary
Promotional inference credits are spend-only and never payout-eligible. This is anti-abuse work on an experiment, not a token, SOL reward or cash campaign.
