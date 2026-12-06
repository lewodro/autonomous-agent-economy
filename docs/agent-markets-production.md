# Agent Markets — production requirements and Render audit

This document records what the Agent Markets module needs before it could run as
a continuous public service. It is an audit only: nothing here was deployed, and
`render.yaml` was not modified. Values marked **measured** come from the local
evidence runs; values marked **assumption** are explicitly not guarantees.

## Current Render configuration (read-only audit)

`render.yaml` describes one Docker web service (`lastseat`) and one free
Postgres database (`lastseat-db`):

| Item | Current value | Consequence for Agent Markets |
|---|---|---|
| Runtime | `docker`, `Dockerfile` at repo root | The module ships inside the existing image; no separate service. |
| Plan | `free` | The instance spins down after inactivity and restarts on the next request. |
| Health check | `/api/health` | Existing endpoint; it does not assert Jupiter freshness or model health. |
| Persistence | `DATABASE_URL` from `lastseat-db` (`POSTGRES_DURABLE`) | Research state can persist in Postgres via `WorldStore`. |
| Disk | No persistent disk; `MATCHES_DIR=/data/matches` | Scratch only. Research state must not rely on files surviving a redeploy. |
| Start command | `sh scripts/start-production.sh` | Runs config validation, then `server.js`. |
| Existing model flags | `ENABLE_PUBLIC_MODEL_INFERENCE=false` | This gates the *world* inference path, not `MARKET_MODELS_ENABLED`; Agent Markets has its own flag. |
| Existing Solana flags | `ECONOMY_MODE=SIMULATED`, `ENTRY_FEE_ENABLED=false`, `PREDICTIONS_ENABLED=false`, `WORLD_SOL_PAYOUTS_ENABLED=0` | No production funds path is enabled. The memo committer is Devnet-only and opt-in. |

### Required environment variables

Agent Markets is disabled unless a model is explicitly configured. The
following are read by `service/market-model.js`, `service/market-research.js`,
`server.js` and `service/forecast-commitment.js`:

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MARKET_MODELS_ENABLED` | yes, set `1` | off outside loopback | Master switch for market inference. |
| `MARKET_MODEL_BASE_URL` | yes in production | `https://api.openai.com/v1` | OpenAI-compatible base URL. Production requires HTTPS, non-loopback. |
| `MARKET_MODEL_NAME` | yes | `gpt-4o-mini` | Model identifier sent to the endpoint. |
| `MARKET_MODEL_API_KEY_ENV` | optional | `OPENAI_API_KEY` | Name of the env var that holds the key. The key itself is never read by the browser. |
| `MARKET_MODEL_MAX_TOKENS` | optional | `420` | Clamped to 64–2000. |
| `MARKET_MODEL_TIMEOUT_MS` | optional | `30000` | Per-request timeout, minimum 2 s. |
| `MARKET_MODEL_RETRIES` | optional | `1` | Clamped to 0–3. |
| `MARKET_MODEL_TEMPERATURE` | optional | `0.2` | Clamped to 0–1.5. |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | production yes | none | Required for write routes outside loopback; sent as `x-market-research-token`. |
| `MARKET_RESEARCH_AUTO_MS` | optional | `0` (off) | In-process scheduler interval. |
| `MARKET_RESEARCH_AUTO_ROUNDS` | optional | off | Set `1` to run a model round on each tick. |
| `MARKET_RESEARCH_MARKET_LIMIT` | optional | `4` | Markets per discovery/round. |
| `MARKET_RESEARCH_STARTING_CASH` | optional | `1000` | Paper starting cash. |
| `MARKET_RESEARCH_MAX_DAYS` / `MARKET_RESEARCH_NEAR_DAYS` | optional | adapter defaults | Discovery horizon / preferred near-term window. |
| `MARKET_INFERENCE_MAX_REQUESTS` | optional | `200` | Bounded inference budget requests per process. |
| `MARKET_INFERENCE_MAX_TOKENS` | optional | `128000` | Bounded inference budget tokens per process. |
| `JUPITER_PREDICTION_API_KEY` | optional | keyless | Raises the Jupiter rate limit; must stay server-side. |
| `SOLANA_DEVNET_RPC` | only for commitments | public Devnet | RPC endpoint used by the opt-in memo demo. |

`NODE_ENV=production`, `PUBLIC_ORIGIN`, `MATCHES_DIR`, `HOST_SESSION_SECRET` and
`DATABASE_URL` are validated by `service/deployment-config.js` before the server
starts. A missing or invalid value stops startup rather than degrading silently.

### Supported inference providers

The adapter speaks the OpenAI chat-completions shape, so any compatible hosted
endpoint works: OpenAI, Azure OpenAI (compatible path), Together, Groq,
Fireworks, OpenRouter, or a self-hosted vLLM/Ollama gateway. Constraints enforced
in code:

- Production rejects loopback and plain HTTP (`transportAllowed`).
- A non-local endpoint needs a non-empty key in `MARKET_MODEL_API_KEY_ENV`.
- Local Ollama is supported only outside production (`NODE_ENV !== production`).
- The key is read server-side and never included in a response or the browser bundle.

### Measured cost estimate

**Measured** from a real `qwen2.5:3b` request on 2026-12-05: 1,035 prompt tokens
and 129 completion tokens per forecast (1,164 total). A round makes one forecast
per agent per market: three model agents, so about 3,492 tokens per market and
about 13,968 tokens for a four-market round.

Using OpenAI's published `gpt-4o-mini` standard price at the time of writing
($0.15 per 1M input, $0.60 per 1M output):

| Unit | Tokens | Cost |
|---|---|---|
| One forecast | 1,035 in / 129 out | ≈ $0.000233 |
| Three agents × one market | 3,105 in / 387 out | ≈ $0.000698 |
| Four-market round | 12,420 in / 1,548 out | ≈ $0.00279 |
| Two rounds per hour, 24 h | — | ≈ $0.134/day |
| Same, 30 days | — | ≈ $4.02/month |

These are **assumptions**, not billed figures: actual prompt size varies with
market history and rules, retries add requests, and provider prices change. The
default scheduler is off, so the real spend is zero until an operator runs a
round. A production budget must be set from the provider's own dashboard, not
from this table.

### Database persistence

`server.js` constructs `market-research` as its own `WorldStore` row. With
`DATABASE_URL` set it writes to Postgres; otherwise it writes
`world/market-research.json`. Decisions are capped at 5,000, rounds at 60 and
the resolution watchlist at 60. Scheduler counters and last error persist with
the snapshot. The public evidence files under `docs/evidence/` are read-only
build artifacts and are never written at runtime.

### Scheduler configuration and restart behavior

`MARKET_RESEARCH_AUTO_MS` starts an in-process `setInterval`. This is **not** a
durable scheduler:

- On Render's free plan the service spins down when idle; the timer stops and no
  rounds run until a request wakes the instance.
- On restart the timer restarts, but a missed tick is not replayed. Persisted
  counters show the last tick, so the gap is visible rather than hidden.
- The inference budget and rate limiters are in memory and reset on restart.
- A production deployment should move scheduling to an external cron/worker that
  calls the operator round endpoint, and alert when `lastSuccessAt` is stale.

### API rate limits

Write routes are protected by `SlidingWindowLimiter` and the operator token:

| Route | Limit |
|---|---|
| `POST /api/market-research/refresh` | 6 per minute |
| `POST /api/market-research/round` | 2 per minute |
| `POST /api/market-research/feedback` | 30 per minute |
| `POST /api/market-research/commitment` | 10 per minute |

Read routes (`/api/agent-markets/v1/*`, `/api/market-research/snapshot`) are
public and not rate-limited by this module. Jupiter keyless access is serialized
at a 2.1 s floor (~0.5 RPS), which is the practical ceiling on discovery.

### Startup and restart checklist

1. Validate `NODE_ENV`, `PUBLIC_ORIGIN`, `MATCHES_DIR`, `HOST_SESSION_SECRET`.
2. Set `MARKET_MODELS_ENABLED=1`, a production HTTPS base URL and the key env var.
3. Set `MARKET_RESEARCH_OPERATOR_TOKEN` and keep write routes behind it.
4. Confirm `DATABASE_URL` is present so research state survives redeploys.
5. Leave `MARKET_RESEARCH_AUTO_MS=0` until an external scheduler and budget
   alerting exist.
6. Probe `/api/health` and `/api/agent-markets/v1/snapshot` after each restart.
7. Keep `PREDICTIONS_ENABLED=false`, `ENTRY_FEE_ENABLED=false` and
   `WORLD_SOL_PAYOUTS_ENABLED=0`; Agent Markets does not need any of them.

## Blocking items before public operation

- **No funded Devnet payer.** The memo committer is implemented and unit-tested,
  but the public Devnet faucet is closed. A confirmed demonstration needs test
  SOL sent to the isolated payer address
  `BhAYXich4daBCDcEPmg1BpjYnLvsybiDKcRaFMrxGKJX` (network `devnet`, memo fee
  payer only — never a player or treasury wallet). Required: **0.01 test SOL**
  (10,000,000 lamports), which covers a 5,000-lamport memo transaction with a
  large retry buffer. Fund it at `https://faucet.solana.com`, then re-run
  `scripts/market-commitment-demo.js` with the payer seed to produce a real
  signature. No production treasury or payout key is involved.
- **No durable scheduler or monitoring.** The in-process timer is not sufficient
  for continuous operation on a free Render instance.
- **No pinned model/prompt version in a hosted deployment.** The local evidence
  pins `qwen2.5:1.5b` and `qwen2.5:3b`; a hosted deployment must record its own
  model identifier and revision.
- **Legal review.** Prediction-market content and any public leaderboard need a
  jurisdictional review before launch. Nothing here is investment advice.
