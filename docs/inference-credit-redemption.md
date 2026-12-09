# Inference credit redemption

This dependent change adds an opt-in, server-side model gateway. It uses the player's existing internal credit balance and calls the configured hosted DeepSeek (or other OpenAI-compatible) model provider without returning or logging its API key. This balance remains an internal product credit: it is not a token, a promise of money, or a payout entitlement. Spending eligible credits through this gateway reduces the payout-eligible balance using the same account debit rule as Marketplace spending.

## Configuration

Disabled unless `WORLD_INFERENCE_CREDITS_ENABLED=1`. Configure the following together on the server:

```text
WORLD_INFERENCE_CREDITS_ENABLED=1
WORLD_INFERENCE_BASE_URL=https://api.deepseek.com/v1
WORLD_INFERENCE_API_KEY_ENV=DEEPSEEK_API_KEY
DEEPSEEK_API_KEY=<server-side Render secret>
WORLD_INFERENCE_MODEL=deepseek-flash
WORLD_INFERENCE_MAX_INPUT_TOKENS=2000
WORLD_INFERENCE_MAX_OUTPUT_TOKENS=500
WORLD_INFERENCE_CREDITS_PER_1K_TOKENS=1
WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS=<provider input price in micro-USD>
WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS=<provider output price in micro-USD>
WORLD_INFERENCE_DAILY_REQUESTS_PER_ACCOUNT=20
```

The API key environment variable name is configurable, but the value must exist in the server environment. Input/output prices are explicitly configured per model and persisted as integer micro-USD based on provider-reported usage; update them whenever provider pricing changes. The provider endpoint must pass the existing outbound transport policy. Requests are limited by prompt byte size, output tokens, response body size, and daily account request count. The UI/service should explain the configured rate before the player submits a request.

## API

- `GET /api/world/inference/usage` returns the authenticated account's most recent requests and daily request count.
- `POST /api/world/inference/complete` accepts `{ "request_id": "...", "prompt": "..." }` from a signed-in account. The server reserves the configured maximum cost before contacting the provider, then bills from provider-reported token usage and releases the unused reservation.

The durable Postgres request row makes request IDs idempotent. Successful replays return the stored response without calling the provider again. Provider timeouts, server errors, malformed usage, or a crash after reservation can leave the request in `REQUIRES_REVIEW`; its maximum reservation remains unavailable until an allowlisted operator resolves it. Operator endpoints are `GET /api/operator/inference/review` and `POST /api/operator/inference/{id}/refund` or `/charge-max`, using the same current Clerk session and operator allowlist as payout operations. Refund only after confirming no billable provider call occurred; `charge-max` settles the maximum reserved cost when an ambiguous provider outcome may have been billed. All actions are audited. The gateway never retries such a provider request automatically because a timeout may occur after billable work was accepted. It does not implement account purchases or administrative credit grants.

The response is private to the account. Token usage, internal credit charge, and estimated provider cost in integer micro-USD are tracked in durable rows and account ledger events. Provider keys, emails, Clerk IDs, and prompts are not added to public world state or telemetry. The gateway requires Postgres and refuses startup in JSON fallback mode when enabled.

## Validation and merge order

Durable payout credits and shared account debit semantics are already incorporated in current `main`; this change remains a separate opt-in inference gateway. Run the isolated Postgres restart suite (`npm run test:postgres`) alongside `node --test`, TypeScript, syntax, and browser CI. The model gateway is separate from Solana withdrawal settlement; Mainnet payouts remain disabled until explicitly activated.

Budgets are independent: user inference uses `world_inference_credit_requests` and ordinary account credits; autonomous Agent Markets research uses `market-spend.js` with its own durable daily/total caps ($0.50/day and $5 total in production). No real-money trading or treasury spending is enabled.
