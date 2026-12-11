# Agent Markets — production requirements and Render audit

This document records what the Agent Markets module needs to run as a
continuous public service. It is an audit and readiness record: the bounded
configuration is checked into `render.yaml`, but no deployment was verified
from this checkout. Values marked **measured** come from the local evidence
runs; values marked **assumption** are explicitly not guarantees.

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
| `MARKET_MODEL_MAX_TOKENS` | optional | `420` | Clamped to 64–4096; includes DeepSeek reasoning tokens when thinking is enabled. |
| `MARKET_MODEL_THINKING` / `MARKET_MODEL_REASONING_EFFORT` | optional | `0` / `low` | DeepSeek thinking opt-in; supported effort is low, high or max. |
| `MARKET_MODEL_TIMEOUT_MS` | optional | `30000` | Per-request timeout, minimum 2 s. |
| `MARKET_MODEL_RETRIES` | optional | `1` | Clamped to 0–3. |
| `MARKET_MODEL_TEMPERATURE` | optional | `0.2` | Clamped to 0–1.5. |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | production yes | none | Required for write routes outside loopback; sent as `x-market-research-token`. |
| `MARKET_RESEARCH_AUTO_MS` | optional | `0` (off; `render.yaml` sets `1800000`) | In-process scheduler interval. |
| `MARKET_RESEARCH_AUTO_ROUNDS` | optional | off (`render.yaml` sets `1`) | Set `1` to run a model round on each tick. |
| `MARKET_RESEARCH_MARKET_LIMIT` | optional | `4` | Maximum markets receiving paid research per round. Production cap is 12 model calls (four markets × three agents). |
| `MARKET_MONITOR_LIMIT` | optional | research limit | Separate Jupiter market universe, capped at eight. `render.yaml` uses six. |
| `MARKET_QUOTE_REFRESH_MS` | optional | `0` | Separate quote/depth monitor with no model, news or candle calls. It does not share the research queue, so a slow model round cannot age quotes. Six markets at 12 seconds fit the 1 RPS keyed tier and the 15-second executable window; keyless 0.5 RPS cannot poll six markets in time. |
| `MARKET_DISCOVERY_MS` | optional | `600000` | Market-universe rotation interval. Discovery is deliberately slower than quote polling. |
| `JUPITER_REQUEST_INTERVAL_MS` | optional | `1100` keyed / `2100` keyless | Jupiter request spacing. Raise only for a verified paid plan. |
| `MARKET_PERP_PAPER_ENABLED` | optional | `0` (`render.yaml` sets `1`) | Separate SOL/BTC/ETH Jupiter Perps reference-price paper ledger. Uses a rule-based 30-minute decision policy and minute venue observation; no model calls, orders, funding-rate or executable-quote claim. |
| `MARKET_RESEARCH_STARTING_CASH` | optional | `1000` | Paper starting cash. |
| `MARKET_RESEARCH_MAX_DAYS` / `MARKET_RESEARCH_NEAR_DAYS` | optional | adapter defaults | Discovery horizon / preferred near-term window. |
| `MARKET_INFERENCE_MAX_REQUESTS` | optional | `300` | Secondary request guard per UTC day, per process. |
| `MARKET_INFERENCE_MAX_TOKENS` | optional | `2000000` | Secondary reserved-token guard per UTC day, per process. |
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
- The request/token guard resets at UTC midnight and on restart. The PostgreSQL
  spending ledger does **not** reset on restart and enforces the configured
  daily and total dollar limits before each hosted request.
- A local tick guard skips overlapping intervals. The PostgreSQL round lease
  also rejects concurrent rounds from another process.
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
5. Automatic rounds are bounded by the durable spend ledger and the request/token
   guards; still run one supervised round first, then confirm the 30-minute
   cadence. A four-market, three-model round every 30 minutes can attempt up to
   576 hosted requests per UTC day, so the request guard is raised to 1000.
6. Probe `/api/health` and `/api/agent-markets/v1/snapshot` after each restart.
7. Keep `PREDICTIONS_ENABLED=false`, `ENTRY_FEE_ENABLED=false` and
   `WORLD_SOL_PAYOUTS_ENABLED=0`; Agent Markets does not need any of them.

## Blocking items before public operation

- **Devnet-only payer, not production funds.** The isolated memo fee payer
  `BhAYXich4daBCDcEPmg1BpjYnLvsybiDKcRaFMrxGKJX` (network `devnet`, never a
  player or treasury wallet) was verified at **0.5 SOL** and used for the PR
  #127 finalized memo transaction
  `5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH`.
  A memo costs 5,000 lamports; only test SOL is spent, no production treasury
  or payout key is involved, and no mainnet claim is made. The payer seed is
  not committed; production must not reuse this devnet key.
- **No durable scheduler or monitoring.** The in-process timer is not sufficient
  for continuous operation on a free Render instance.
- **No pinned model/prompt version in a hosted deployment.** The local evidence
  pins `qwen2.5:1.5b` and `qwen2.5:3b`; a hosted deployment must record its own
  model identifier and revision.
- **Legal review.** Prediction-market content and any public leaderboard need a
  jurisdictional review before launch. Nothing here is investment advice.

## Exact Render environment requirements (Agent Markets)

Verified against `render.yaml`, `service/market-model.js`, `service/forecast-commitment.js`,
`service/market-research.js`, `service/market-data.js`, `server.js`. **Secrets
are set in the Render dashboard (`sync: false`); never in code, logs, or the
browser. No treasury/payout/wallet key. Do not buy credits or change secrets.**

### Already in render.yaml (safe defaults; no secret value)
- `NODE_ENV=production`, `DATABASE_URL=<Render Postgres>`, `MATCHES_DIR=/data/matches`, `DEPLOYMENT_MODE=POSTGRES_DURABLE`
- `ENABLE_PUBLIC_MODEL_INFERENCE=false`, `PREDICTIONS_ENABLED=false`
- `MARKET_RESEARCH_MARKET_LIMIT=4`, `MARKET_MONITOR_LIMIT=6`, `MARKET_QUOTE_REFRESH_MS=12000`, `MARKET_DISCOVERY_MS=600000`
- `MARKET_RESEARCH_AUTO_MS=1800000`, `MARKET_RESEARCH_AUTO_ROUNDS=1`
- `MARKET_MODELS_ENABLED=1`, `MARKET_MODEL_TIMEOUT_MS=60000`, `MARKET_MODEL_MAX_TOKENS=1200`, `MARKET_MODEL_RETRIES=0`, `MARKET_MODEL_THINKING=1`, `MARKET_MODEL_REASONING_EFFORT=high`
- `MARKET_MODEL_INPUT_COST_PER_MTOK=0.30`, `MARKET_MODEL_OUTPUT_COST_PER_MTOK=1.20`, `MARKET_INFERENCE_DAILY_USD=2`, `MARKET_INFERENCE_TOTAL_USD=20`, `MARKET_INFERENCE_MAX_REQUESTS=1000`, `MARKET_INFERENCE_MAX_TOKENS=4000000`
- `MARKET_PERP_PAPER_ENABLED=1`
- `MARKET_COMMITMENTS_ENABLED=0`, `MARKET_COMMITMENT_CLUSTER=devnet`, `MARKET_COMMITMENT_ALLOW_MAINNET=0`
- secrets `sync: false` placeholders: `MARKET_RESEARCH_OPERATOR_TOKEN`, `MARKET_MODEL_BASE_URL`, `MARKET_MODEL_NAME`

### Required for read-only paper research (no secrets)
- `DATABASE_URL` (single-writer; one instance). Read APIs need nothing else.

### Required only if enabling hosted inference (operator opt-in)
- `MARKET_MODELS_ENABLED=1`
- `MARKET_MODEL_BASE_URL=https://<approved-openai-compatible-host>/v1` — **production requires HTTPS + non-loopback**; loopback rejected.
- `MARKET_MODEL_NAME=<exact model id>`
- `MARKET_MODEL_API_KEY_ENV=OPENAI_API_KEY` (name of key var; default `OPENAI_API_KEY`) + secret `OPENAI_API_KEY=<SECRET>` (server-side; or a custom named var referenced by `MARKET_MODEL_API_KEY_ENV`)
- `MARKET_MODEL_TIMEOUT_MS`, `MARKET_MODEL_MAX_TOKENS`, `MARKET_MODEL_RETRIES`, `MARKET_MODEL_TEMPERATURE`
- `MARKET_MODEL_INPUT_COST_PER_MTOK`, `MARKET_MODEL_OUTPUT_COST_PER_MTOK` (optional; recorded-cost estimate; 0 = unpriced)
- **Cost limits**: `MARKET_INFERENCE_DAILY_USD` and `MARKET_INFERENCE_TOTAL_USD` are durable PostgreSQL limits; `MARKET_INFERENCE_MAX_REQUESTS` and `MARKET_INFERENCE_MAX_TOKENS` are secondary daily process-local guards. Rounds are operator-triggered or explicitly scheduled with `MARKET_RESEARCH_AUTO_ROUNDS=1`. Public visitors cannot trigger inference.
- **Public-inference note**: repo `ENABLE_PUBLIC_MODEL_INFERENCE=false` is separate; this module gates on `MARKET_MODELS_ENABLED` + operator auth; neither exposes keys to the browser.

### Jupiter (market data)
- optional secret `JUPITER_PREDICTION_API_KEY=<SECRET>`; keyless works at 0.5 RPS (2.1s spacing; 250ms with key). `MARKET_RESEARCH_FILTER`, `MARKET_RESEARCH_CATEGORY`, `MARKET_RESEARCH_MAX_DAYS`.
- relevant free-RPC sponsors can be pointed at RPC URLs without code changes.

### Required only if enabling Solana Memo commitments (operator opt-in; devnet default; no real funds path for trading)
- `MARKET_COMMITMENTS_ENABLED=1`
- `MARKET_COMMITMENT_CLUSTER=devnet` (default) ; mainnet requires `MARKET_COMMITMENT_ALLOW_MAINNET=1` AND `MARKET_COMMITMENT_CLUSTER=mainnet-beta`
- `MARKET_COMMITMENT_KEYFILE=/absolute/path/mode-0600/isolated-64-byte-keypair.json` (isolated commitment key; **never treasury/payout/user wallet**)
- `MARKET_COMMITMENT_RPC_URL=https://api.devnet.solana.com` (or approved devnet RPC; mainnet URL only with opt-in)
- `MARKET_COMMITMENT_EXPLORER_BASE=https://solscan.io/tx`
- **Funded signer**: account must hold test SOL for memo fees; off-chain hash-only fallback if unfunded/unavailable. On-chain only after RPC accept + confirmation.
- remote recorded-evidence variant uses `SOLANA_DEVNET_RPC` + isolated ephemeral payer seed (not production treasury).

### Write-endpoint auth (required in production)
- `MARKET_RESEARCH_OPERATOR_TOKEN=<SECRET>`; `x-market-research-token` header; else `403 OPERATOR_REQUIRED`. (`MARKET_RESEARCH_OPERATOR_TOKEN` secret; not browser.)
- commitment registration uses the same operator token.

### Scaling / scheduling
- **Single world authority**: the world still requires one active writer. Agent Markets uses a PostgreSQL round lease to reject concurrent hosted rounds during overlapping deployments; the local scheduler skips overlapping ticks. `render.yaml` enables the 30-minute scheduler; set `MARKET_RESEARCH_AUTO_MS=0` to pause it.
