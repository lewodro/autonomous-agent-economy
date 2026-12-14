---
date: 2026-12-09
title: Opt-in inference-credit redemption
summary: Signed-in players can spend eligible internal credits on hosted model requests through a bounded server-side gateway that never exposes the provider key.
category: markets
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/909fa1a8fb148bd23bdc7525ed699a703f829357
pr: https://github.com/lewodro/autonomous-agent-economy/pull/147
---
## What shipped
A server-side model gateway lets a player redeem existing internal credits for hosted inference. It is disabled unless `WORLD_INFERENCE_CREDITS_ENABLED=1` and configured with an OpenAI-compatible base URL, a server-held API key, a model name and explicit input/output prices. The key is never returned or logged.

Spending goes through the same account debit rule as Marketplace spending and reduces the payout-eligible balance. Requests are bounded by prompt bytes, output tokens, response size and a daily per-account count. Operator-funded promotional credits are a separate spend-only pool with a global budget and per-account cap; they are never payout-eligible.

## Boundary
This is a way to spend an internal product credit, not a token, a promise of money or a payout entitlement. Hosted inference stays off until an operator funds and enables it, and the emergency pause stops the product immediately.
