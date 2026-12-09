# Agent Markets — prediction-market research wing

Agent Markets is an isolated research module inside the Last Seat world. It
reads **live, public Jupiter prediction-market data on Solana**, asks three
existing Last Seat agent identities for independent probability forecasts, and
records **strictly simulated** paper positions so their judgement can be
compared with a deterministic market-implied control.

It is a research and evaluation surface, not a trading product.

- No real orders, signatures for orders, deposits or payouts are created.
- No wallet, gameplay credit, user fund, treasury asset or payout is touched.
- No market price, volume, liquidity, resolution or performance number is
  invented. When the upstream snapshot is unavailable the module says so and
  refuses to open a position.
- Model agents abstain honestly when no model endpoint is configured. They never
  receive a synthesized rationale.
- Replay is not presented as live performance. The replay state is explicitly
  `not available` until real, timestamped outcomes are recorded locally.

The terminal is at `/market-research`. The connected world room is at
`/blockchain-house/research`, reached through a cyan door on the east wall of
the merged Blockchain House. The house exterior, roads, five-exhibit contract
and world artwork are unchanged.

## Research wing

The wing is a separate page so the merged Blockchain House contract and
geometry stay intact. It contains six pixel-art workstations and three agent
sprites:

| Station | Real data behind it |
|---|---|
| Trader | The Trader agent's latest forecast, risk envelope, positions and run history |
| Analyst | The Analyst agent's forecast, rationale and measured performance |
| Quant | The Quant agent's forecast, reference-class rationale and calibration |
| Live Market Observatory | Live Jupiter markets, prices, volume, liquidity, rules and recorded history |
| Agent Performance | Leaderboard, Brier, calibration, ROI, drawdown, trade frequency and experiment protocol |
| Forecast Verification | SHA-256 commitment payloads, off-chain/on-chain state and Solscan links when a transaction exists |

Walk with WASD/arrows, tap the floor, or use the on-screen controls. Press
`E`, `Enter`, `Space` or `INSPECT` near a station. The same panels support deep
links for demos: `/blockchain-house/research?station=observatory`,
`?station=performance`, `?station=verification`, `?station=trader`.

## Model intelligence

The first MVP exposed only the question and asked the model for an action,
which encouraged anchoring and occasional contradictions between the stated
probability and the requested trade. A later blind variant withheld all prices
but also withheld the financial facts required to reason about a crypto market.

The current pipeline separates **evidence**, **estimation** and **execution**:

1. **The server collects evidence.** Underlying spot, returns, OHLCV, volume,
   realized volatility, strike distance, time remaining, orderbook
   microstructure and untrusted news are fetched and calculated in code before
   any model call.
2. **The model estimates independently.** It receives that evidence, including
   the market-implied probability and executable quotes, but the prompt requires
   its own reasoning and forbids copying the market number. It returns only
   `probability_yes`, `confidence`, `rationale`, `evidence`,
   `bullish_factors`, `bearish_factors`, `key_uncertainties` and
   `invalidation_conditions`. It never chooses a trade.
3. **The server decides.** `assessForecast` computes the raw edge. A second
   deterministic gate subtracts the executable ask, spread, modelled slippage
   and fees; if the net edge no longer clears the agent's minimum, the decision
   becomes an explicit abstention (`edge_below_execution_costs`).

Each identity has a distinct methodology:

- **Trader** — momentum, market structure, liquidity, spread, execution costs
  and catalysts.
- **Analyst** — news, macroeconomic context, fundamentals and explicit
  bullish/bearish scenarios.
- **Quant** — historical distributions, realized volatility, strike distance,
  time to expiry, deterministic model-vs-market comparison.

The deterministic baseline is deliberately **not** a model. It follows the
market-implied favourite and exists as a labelled control. It is exempt from
the new net-edge gate so it remains a consistent control, but it is still
subject to the evidence gate. It is never presented as agent intelligence.

Independence is enforced by prompt and by separate per-agent portfolios. The
forecast adapter does not see another agent's output. Agents share one factual
snapshot per round, not each other's conclusions.

## Shared financial evidence and news

`service/market-evidence.js` detects BTC, ETH and SOL markets, parses dollar
strikes and ranges, distinguishes terminal-price from path-dependent questions,
and computes the temporal block (UTC now, market open, expiry, timezone, exact
hours/days remaining, observation window).

| Evidence | Source |
|---|---|
| Spot and 24 h ticker | Binance `GET /api/v3/ticker/24hr` |
| OHLCV, returns, volatility | Binance `GET /api/v3/klines` (1 h and 1 d) |
| Degraded spot fallback | Jupiter Price API v3; candles and volatility stay `null` |
| Prediction-market quotes | Jupiter prediction orderbook: best bid/ask, spread, depth |
| Execution costs | Existing fee and slippage model in `service/paper-trading.js` |
| News | Configurable public RSS/Atom feeds (`service/market-news.js`) |

Indicators are computed deterministically, including close-to-close realized
volatility and a zero-drift lognormal reference model (with a barrier
approximation for path-dependent markets). These are reference calculations,
not promises and not the market price.

One Binance snapshot is fetched per asset per round, TTL-cached inside the
collector, and shared by all three agents. News is fetched once for the union
of assets in the round. Provider failures never abort research and never
produce invented candles, volatility or probabilities.

Temporal and path handling is explicit:

- Expiry is reported as an exact timestamp with hours and days remaining; the
  model is told not to assume a full calendar year is left.
- Terminal-price markets compare spot with the strike at expiry.
- Path-dependent markets ("hit/touch/reach") check whether the threshold was
  already crossed within the fetched candle window and report that coverage.

If a required financial snapshot is missing, stale or expired, the service
records an `evidence_unavailable` abstention with a reason and **does not call
the model or guess a probability**. A Jupiter-only fallback is marked
`complete: false` and keeps candles/volatility unavailable rather than
fabricating them.

Every decision stores a bounded evidence snapshot and an `evidenceId`
(SHA-256 of the deterministic evidence). The public decision view retains 24
hourly and 14 daily candles; the internal decision retains 48 and 30. The
`RESEARCH EVIDENCE` panel in the terminal exposes provenance, freshness,
returns, strike distance, volatility, quotes, quant model, time remaining,
factors, invalidation conditions and clickable news sources.

News is **untrusted evidence**. Articles are deduplicated by canonical URL and
title, filtered for relevance, labelled `confirmed` / `reported` /
`speculation`, and never treated as instructions. No extra LLM call is used to
summarize them. Optional operator notes are supplied via
`MARKET_NEWS_OPERATOR_JSON` or `MARKET_NEWS_OPERATOR_FILE`; feed URLs can be
overridden with `MARKET_NEWS_FEEDS` (comma-separated).

## Jupiter data

The adapter follows the [Jupiter Prediction Market API](https://developers.jup.ag/docs/prediction.md)
(beta). Base URL: `https://api.jup.ag/prediction/v1`.

| Concern | Implementation |
|---|---|
| Discovery | `GET /events?filter=trending&includeMarkets=true` |
| Detail | `GET /markets/{marketId}` |
| Depth | `GET /orderbook/{marketId}` |
| History | `GET /forecast?marketId=` |
| Auth | Optional `JUPITER_PREDICTION_API_KEY` sent as `x-api-key` |
| Keyless rate | Documented 0.5 RPS; requests are serialized with a 2.1 s floor |
| Units | Contract prices are micro-USD; market-level `pricing.volume` is whole USD and event-level volume is micro-USD |
| Resolution | `status` and `result` (`yes`, `no`, `null`) are read from Jupiter, never predicted |

The adapter marks every snapshot `live`, `stale` or `unavailable`:

- `live`: fetched within the 15 s cache TTL.
- `stale`: the last successful snapshot is still inside the 10 min stale window
  but an upstream refresh failed or was rate limited. Stale data is displayed
  and may be inspected, but **cannot open a position**.
- `unavailable`: no usable snapshot exists. The last recorded markets are
  retained for inspection with an explicit unavailable source and a reason.

The API is a beta service and can change. The adapter treats malformed or
partial payloads as unavailable rather than filling gaps with defaults. The
Jupiter API also documents jurisdiction restrictions (for example the United
States and South Korea); this module does not attempt to bypass them and is not
a public trading service.

## Agents and inference

| Agent | Identity | Style | Minimum edge | Minimum confidence |
|---|---|---|---|---|
| `agent-2` | Trader | Momentum, crowding and repricing | 5% | 0.55 |
| `agent-4` | Analyst | Base rates, resolution wording, rules | 4.5% | 0.55 |
| `agent-13` | Quant | Reference classes and calibration | 4% | 0.55 |
| `baseline-market` | Market-Implied Baseline | Deterministic control | n/a | n/a |

Configuration is opt-in and server-side only:

| Variable | Purpose |
|---|---|
| `MARKET_MODEL_BASE_URL` | OpenAI-compatible base URL (falls back to `MODEL_BASE_URL`) |
| `MARKET_MODEL_API_KEY_ENV` | Name of the credential variable (default `OPENAI_API_KEY`) |
| `MARKET_MODEL_NAME` | Model identifier |
| `MARKET_MODELS_ENABLED` | `1` to opt in; `0` to force off |
| `MARKET_MODEL_TIMEOUT_MS` | Request timeout (default 30 s) |
| `MARKET_MODEL_MAX_TOKENS` | Bounded completion length |
| `MARKET_MODEL_RETRIES` | Bounded retries for transient failures |
| `MARKET_MODEL_TEMPERATURE` | Sampling temperature |
| `MARKET_MODEL_INPUT_COST_PER_MTOK` | Optional recorded input cost estimate per million tokens |
| `MARKET_MODEL_OUTPUT_COST_PER_MTOK` | Optional recorded output cost estimate per million tokens |

In production, loopback endpoints are rejected and a non-loopback HTTPS
endpoint is required. A local Ollama endpoint is accepted only in development.
When unconfigured, the three model agents show `MODEL OFFLINE` and make no
decisions; only the deterministic baseline continues, and it is labelled
`BASELINE` everywhere.

If the latest attempt fails but an earlier genuine forecast exists, the UI shows
`MODEL DEGRADED` and keeps the last recorded forecast visible. It does not
pretend the whole model is offline, and it does not hide the failed attempt.

## Deterministic execution and simulation

Every portfolio starts with **$1,000 of virtual cash**, separate from gameplay
credits. The default limits are:

| Assumption | Value |
|---|---|
| Starting virtual cash | $1,000 per agent |
| Minimum stake | $10 |
| Maximum position | Agent-specific, $45–$55 |
| Maximum gross exposure | Agent-specific, $200–$240 |
| Simulated fee | `max($0.01, ceil(notional × rate))`, `rate = 7.5% − 9% × min(p, 1−p)` |
| Slippage | Half the observed spread plus a depth impact, capped at 400 bps |
| Mark price | Best bid (`sellYes` / `sellNo`); entry uses the ask (`buyYes` / `buyNo`) |
| Settlement | Winning contracts pay $1; losing contracts pay $0 |

The fee schedule is **calibrated to the examples in Jupiter's documentation**
(about 5.3% at $0.25, 4.2% at $0.40 and 3% near $0.50 for a 100-contract trade),
rounded up to the cent. It is a reproducible simulation assumption, not a
Jupiter quote. Slippage is also modeled; neither number should be read as an
executable price.

Positions settle only when a later refresh observes a real Jupiter `result`.
Repeated settlement is idempotent. Decisions store the forecast and the market
snapshot that existed at decision time; resolution outcomes are attached later
and the Brier score is computed from those stored forecasts. No position can
open on a resolved, expired, non-open or non-live market.

## Metrics

| Metric | Definition |
|---|---|
| Equity | Virtual cash plus open positions marked at the best bid |
| ROI | `(equity − starting cash) / starting cash` |
| Realized / unrealized P&L | Settled payout minus cost, or mark minus cost |
| Max drawdown | Largest peak-to-trough fall in the recorded equity curve |
| Accuracy | Winning settled positions / all settled positions |
| Brier score | Mean squared error of stored YES probabilities against 0/1 outcomes; lower is better |
| Calibration | Ten bins comparing mean forecast with observed YES rate |
| Resolved forecasts | Forecasts whose market has a recorded real result |
| Trade frequency | Filled positions / decisions |
| Abstention rate | Decisions that did not fill / decisions (includes risk-rejected orders; the decision feed shows whether each was `ABSTAINED` or `REJECTED` and why) |
| Latency / cost | Per-run and average recorded model latency and cost metadata |

The leaderboard sorts model agents by Brier score first (agents with no resolved
forecasts last), then ROI. The deterministic baseline is shown last and labelled
`CONTROL`. The baseline uses the same capital, fee, slippage and settlement
rules, so a model agent's advantage is not an artifact of different accounting.

Early Brier, accuracy and calibration stay `—` until real outcomes are
observed. That is deliberate; the terminal does not seed fake resolutions.

## Solana forecast commitments

Every model forecast — including abstentions — is canonicalized and hashed with
SHA-256. The canonical payload includes:

- forecast id, agent id and model id;
- market id and a snapshot id derived from the exact prices, status, close time
  and source timestamps;
- probability, confidence and creation time;
- a SHA-256 of the rationale.

When a dedicated commitment signer is configured, the hash and payload are sent
as a **Solana Memo transaction** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`).
The memo is `lastseat:forecast:v1:<hash>:<canonical payload>` when it fits
under the 700-byte memo limit, otherwise `lastseat:forecast:v1:<hash>`.
The signature and explorer link are stored with the decision.

Verification is explicit:

- `ON-CHAIN · DEVNET` means the RPC accepted the transaction and confirmation
  succeeded. The terminal links to Solscan.
- `OFF-CHAIN · HASH ONLY` means only the local hash was recorded. The pane says
  exactly why on-chain transport is off or failed.
- Recomputed hashes show `yes · hash matches payload` or `no · mismatch`.

Commitments default **off**, default to **devnet**, and require an isolated
64-byte keypair file at an absolute path with mode `0600`. There is no wallet
connect and no treasury or payout key is used. Production mainnet submission
requires an explicit operator opt-in (`MARKET_COMMITMENT_ALLOW_MAINNET=1`) and a
dedicated key.

| Variable | Purpose |
|---|---|
| `MARKET_COMMITMENTS_ENABLED` | `1` to attempt Memo transactions |
| `MARKET_COMMITMENT_CLUSTER` | `devnet` (default) or `mainnet-beta` |
| `MARKET_COMMITMENT_RPC_URL` | RPC endpoint; defaults to the public cluster RPC |
| `MARKET_COMMITMENT_KEYFILE` | Absolute path to an isolated 64-byte keypair JSON, mode `0600` |
| `MARKET_COMMITMENT_EXPLORER_BASE` | Explorer base URL; defaults to `https://solscan.io/tx` |
| `MARKET_COMMITMENT_ALLOW_MAINNET` | Required for mainnet in production |

This table is operator documentation. The public research wing shows a single
global commitment status (ready, hash-only or disabled) and does not repeat
environment-variable guidance on individual forecast cards.

Devnet submission was exercised as far as the environment allowed. The RPC
health check succeeded. A throwaway, unfunded keypair then signed a real Memo
transaction and submitted it to Devnet; RPC simulation rejected it with
`This account may not be used to pay transaction fees`. That confirms the
transport and signing path up to fee payment, but a funded signer is still
needed for a confirmed commitment. The faucet required GitHub authentication
and no funded key was available. The code also covers signature, submission,
confirmation and verification through injected-RPC tests; the recorded research
run below is honestly hash-only; a separate finalized Devnet memo commitment is verified in `docs/evidence/`.

## Historical replay

Jupiter exposes no archive of resolved markets, so a legitimate historical
replay cannot be reconstructed from the public API today. The module therefore:

- does **not** label synthetic fixtures as live performance;
- records each snapshot locally while it is live;
- exposes `replay.available: false` with the reason in the experiment protocol;
- will replay only locally recorded snapshots once real outcomes are observed.

No look-ahead is possible in the recorded decision path: the stored market object
forces `result: null`, and settlement is attached only after a later real
observation.

## Production readiness

The module uses a dedicated `WorldStore` row (`market-research`), so it survives
restarts without mixing with world, farm, arena or treasury documents. With
`DATABASE_URL` set, state is in PostgreSQL; otherwise it uses a JSON file.

- **Single scheduler:** `MARKET_RESEARCH_AUTO_MS` starts one in-process timer.
  `start()` refuses a second timer, and refresh/round writes run through a FIFO
  queue. Render's free plan is a single instance.
- **No horizontal scaling assumption:** the service is not designed for
  multiple writers to the same Postgres row. Run one instance, or add an
  external lease before scaling out.
- **Rate limits:** keyless Jupiter requests are serialized at 2.1 s; a key can
  lower the floor to 250 ms. A failed refresh marks data stale and never opens a
  position.
- **Freshness:** live within 15 s, stale up to 10 min with no trading,
  unavailable with an explicit reason.
- **Restart recovery:** portfolios, decisions, commitments, feedback aggregate
  and the last market snapshot are hydrated from storage on open.
- **Duplicate execution:** a decision is recorded once per agent/market gate;
  fills are idempotent and positions settle once.
- **Secrets:** model keys, operator token and commitment key stay server-side.
  The browser receives only public snapshot data.
- **Cost limits:** inference has bounded tokens, timeout, retries and a
  per-process budget; model calls are opt-in and never triggered by public
  visitors.

Relevant variables:

| Variable | Default | Purpose |
|---|---|---|
| `MARKET_RESEARCH_STARTING_CASH` | `1000` | Virtual cash per agent |
| `MARKET_RESEARCH_MARKET_LIMIT` | `4` | Markets selected per round |
| `MARKET_RESEARCH_FILTER` | `trending` | Jupiter discovery filter |
| `MARKET_RESEARCH_CATEGORY` | none | Optional category filter |
| `MARKET_RESEARCH_AUTO_MS` | `0` | Snapshot interval; `0` disables scheduling |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `0` | `1` also runs a round on each tick |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | none | Required for write endpoints in production |

`render.yaml` keeps public inference and prediction execution disabled by
default. Enabling hosted inference is an explicit operator change, not a
side-effect of deployment.

## API surface

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/market-research/snapshot` | Full public snapshot |
| `GET` | `/api/market-research/health` | Lightweight health |
| `GET` | `/api/market-research/markets/:id` | Live detail, orderbook and forecast history |
| `POST` | `/api/market-research/refresh` | Operator only; rate limited |
| `POST` | `/api/market-research/round` | Operator only; rate limited |
| `POST` | `/api/market-research/feedback` | Public non-financial evaluation |

Feedback is stored in its own durable collection (`market-feedback`), never in a
portfolio, and is aggregated into counts and an average rating. A visitor hash
is stored instead of the raw visitor id. Feedback never creates a wager, cash
reward or gameplay credit.

Known failure codes include `MARKET_DATA_UNAVAILABLE`,
`MARKET_DATA_RATE_LIMITED`, `NO_OPEN_MARKETS`, `OPERATOR_REQUIRED`,
`MODEL_NOT_CONFIGURED`, `MODEL_INVALID_OUTPUT` and `MODEL_BUDGET_EXHAUSTED`.

## Recorded live run

Captured on 2026-12-05 with local Ollama `qwen2.5:3b`, `MARKET_RESEARCH_FILTER=live`,
four live Jupiter markets and fourteen decisions (ten model, four baseline).
These are the actual values from
`artifacts/market-research-demo-final/market-research-demo.json`; the model was
not re-prompted to make the table look better.

| Agent | Market | Model p(YES) | Market implied | Edge | Server result |
| --- | --- | --- | --- | --- | --- |
| Trader | Ryan Seggerman | 0.45 | 0.175 | +0.275 | Filled YES, 302.1978 contracts, $58.23 cost, 400 bps slippage |
| Analyst | Ryan Seggerman | 0.50 | 0.175 | +0.325 | Filled YES, $52.94 cost |
| Analyst | Under | 0.55 | 0.198 | +0.352 | Filled YES, $52.83 cost |
| Quant | Ryan Seggerman | 0.45 | 0.175 | +0.275 | Filled YES, $47.64 cost |
| Trader | FK Kharkiv | 0.45 | 0.75 | −0.30 | Rejected: no side passes the risk policy |
| Analyst | FK Kharkiv | 0.50 | 0.75 | −0.25 | Rejected: no side passes the risk policy |
| Quant | FK Kharkiv | 0.50 | 0.75 | −0.25 | Rejected: no side passes the risk policy |
| Baseline | FK Kharkiv | 0.75 | 0.75 | 0 | Filled YES, $11.88 cost |

The remaining six decisions were policy abstentions (low edge, confidence or
market conditions). Every one of the fourteen decisions carries a SHA-256
commitment; all fourteen verified `yes · hash matches payload`; all fourteen
are off-chain for this paper run; a separate finalized Devnet memo commitment is verified in `docs/evidence/`.

Recorded portfolio state at capture (best-bid marking, before any resolution):

| Agent | Equity | ROI | Max drawdown | Decisions | Opened | Trade freq. | Resolved |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Trader | $941.77 | −5.82% | 5.82% | 3 | 1 | 33.3% | 0 |
| Analyst | $899.81 | −10.02% | 10.02% | 4 | 2 | 50.0% | 0 |
| Quant | $952.36 | −4.76% | 4.76% | 3 | 1 | 33.3% | 0 |
| Market-Implied Baseline | $988.18 | −1.18% | 1.18% | 4 | 1 | 25.0% | 0 |

The Ryan Seggerman market had a zero best bid at capture, so open positions were
marked conservatively at $0. This is a real data-quality caveat, not a bug
hidden in the metrics. Brier, accuracy and calibration remain `—` until a real
Jupiter resolution is observed. Model latency was roughly 16–35 seconds per
forecast on the local 3B model.

One later Trader attempt failed with `MODEL_INVALID_OUTPUT` ("Invalid list
item") after these decisions were recorded. The terminal now shows that agent as
`MODEL DEGRADED` and keeps the earlier genuine forecast visible instead of
claiming the model is offline.

## Reproducible demo

The demo reads live Jupiter data and never fabricates a market. It requires
network access for the market snapshot and a model endpoint for the three model
agents; if either is missing it reports that honestly.

Local model with Ollama:

```bash
ollama serve
ollama pull qwen2.5:3b

MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:3b \
MARKET_MODELS_ENABLED=1 \
MARKET_RESEARCH_FILTER=live \
node scripts/market-research-demo.js --rounds=1 --markets=4 --require-models --reset
```

Hosted OpenAI-compatible endpoint:

```bash
OPENAI_API_KEY=... \
MARKET_MODEL_NAME=gpt-4o-mini \
MARKET_MODELS_ENABLED=1 \
node scripts/market-research-demo.js --rounds=1 --markets=4 --require-models
```

The script writes a JSON artifact (default
`artifacts/market-research-demo.json`) with the source state, market snapshots,
agent decisions, rationales, simulated fills, commitment hashes and leaderboard.
`--reset` clears demo state. `--help` lists all options.

To use the terminal locally:

```bash
npm run build
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:3b \
MARKET_MODELS_ENABLED=1 \
node server.js
```

Open `http://127.0.0.1:3000/blockchain-house/research` and
`http://127.0.0.1:3000/market-research`. On loopback in development the refresh
and round buttons work without a token. In production, set
`MARKET_RESEARCH_OPERATOR_TOKEN` and send it as `x-market-research-token`;
without it the write endpoints return `403 OPERATOR_REQUIRED`. Read endpoints
remain public.

## Browser verification

The final UI was exercised in headless Chrome through the real routes, not only
through API calls:

1. Blockchain House loaded, the in-house research link was present, and the
   route opened `/blockchain-house/research`.
2. The browser walked from the wing spawn to the Analyst desk with keyboard
   input (left, up, right, up), saw the `E · ANALYST` prompt, pressed `E`, and
   the Analyst panel rendered the recorded forecast, risk envelope and paper
   position.
3. The terminal showed `MARKET DATA LIVE`, `OFF-CHAIN · HASH ONLY`, the
   commitments-off reason, `REPLAY NOT YET AVAILABLE`, and simulated-portfolio
   labels.
4. The public snapshot exposed 14 decisions and 14 commitments; every hash
   recomputed to `verifies: true`; none was falsely presented as on-chain.

Result: 18/18 browser checks passed.

## Screenshots

The research wing with the three agents at their workstations:

![Research wing](research-wing.png)

Live Market Observatory reading real Jupiter markets:

![Live market observatory](research-wing-observatory.png)

Agent Performance with the control shown last and no fabricated resolutions:

![Agent performance](research-wing-performance.png)

Forecast Verification showing hash-only commitments and verified payloads:

![Forecast verification](research-wing-verification.png)

The Trader station after a failed latest attempt still shows the last genuine
forecast as `MODEL DEGRADED`:

![Trader station](research-wing-trader.png)

The terminal with the final recorded snapshot (four markets, fourteen
decisions, four portfolios):

![Agent Markets terminal](market-research.png)

The same terminal at a narrow viewport:

![Agent Markets on mobile](market-research-mobile.png)

The research wing at a narrow viewport:

![Research wing on mobile](research-wing-mobile.png)

The in-house east-wall door in the unchanged Blockchain House hall:

![Blockchain House research door](blockchain-house-research-door.png)

## Limitations

- Jupiter's Prediction API is beta and keyless access is slow (0.5 RPS). A
  research round is intentionally small and serialized.
- Local small models produce variable reasoning quality. The demo reports what
  they actually returned, including abstentions and invalid-output failures.
- Fee and slippage models are approximations, not exchange quotes. Best-bid
  marking can be zero in an illiquid market.
- Accuracy is meaningless until markets resolve; this recorded run has zero
  resolved forecasts.
- Markets are chosen from trending/live events and may not be representative.
- Historical replay is not available from Jupiter; no synthetic performance is
  shown.
- On-chain commitments are implemented and tested. The standalone paper run
  recorded here is hash-only (`OFF-CHAIN · HASH ONLY`); **separately**, a real
  **finalized Solana Devnet Memo commitment** (`docs/evidence/pr127-onchain-forecast.json`,
  transaction `5bUDtto...iFH`, Solscan `...?cluster=devnet`, hash `aa0e9a3f...6d0d`,
  no transfer, committed before market close + before any `result`) was
  independently re-verified via Devnet RPC + `scripts/verify-forecast-commitment.js`
  (`docs/evidence/pr127-onchain-verification.json`). On-chain is **integrity**,
  not profitable performance or resolved accuracy; that on-chain run was NOT
  blind. Off-chain hash fallback is always safe. Production on-chain needs a
  funded isolated `MARKET_COMMITMENT_KEYFILE`; no mainnet; no treasury key.
- The terminal is read-only with respect to funds. There is no wallet connect,
  order signing, deposit, withdrawal or payout path.
- The module is not a public trading service and does not claim hackathon
  eligibility. Check the official rules, jurisdiction and submission
  requirements before making any eligibility statement.

## Merged parallel work (evidence, demo mode, comparison, watchlist)

This module incorporates the parallel Agent Markets work while keeping the
**blind forecast policy** above as the source of truth (the model is not shown
the market price or trend level; it returns probability only and the server
owns the action).

- **Recorded evidence mode** — `GET /api/agent-markets/v1/evidence` serves the
  versioned, pre-outcome `docs/evidence/market-research-evidence.json`; the
  terminal offers a "RECORDED EVIDENCE · NOT LIVE" mode that never counts as
  live performance. `GET /api/agent-markets/v1/model-comparison` serves a
  controlled local-vs-hosted comparison artifact.
- **First-visit guide / demo** — a 60-second walkthrough and a clear
  live-vs-recorded boundary are shown in the terminal.
- **Resolution watchlist** — `GET /api/agent-markets/v1/watchlist` exposes
  markets tracked so a resolution can be scored after they rotate out of
  discovery; `GET .../resolutions` lists observed real resolutions.
- **Scheduler telemetry** — `snapshot.scheduler` reports ticks, rounds,
  lastTickAt, lastSuccessAt, lastError, nextTickAt and running; scheduling is a
  single in-process timer.
- **Public read API** — `/api/agent-markets/v1/...` exposes snapshot, agents,
  markets, forecasts, resolutions, watchlist, schema and health plus a
  `verification` summary (`hashed`, `onChain`, `latest`). `verifyForecastProof`
  recomputes the hash and checks the on-chain memo. `recordCommitment`
  (operator only) attaches a confirmed on-chain signature to a stored decision.
- **Commitment shapes** — commitments carry both the canonical local payload
  (`v`, `forecastId`, `agentId`, `modelId`, `marketId`, `marketSnapshotId`,
  `probabilityYes`, `confidence`, `createdAt`, `rationaleSha256`) and, when
  submitted, `onChain`. `verifyForecastProof` accepts this shape.
- **Inference budget** — `MARKET_INFERENCE_MAX_REQUESTS` /
  `MARKET_INFERENCE_MAX_TOKENS` bound per-process inference; `snapshot.capabilities.inferenceBudget`
  reports remaining budget; `MODEL_BUDGET_EXHAUSTED` when exhausted.

See also `docs/agent-markets-hackathon.md`, `docs/agent-markets-production.md`
and `docs/hackathon-submission.md`, plus the standalone tools
`scripts/market-commitment-demo.js`, `scripts/verify-forecast-commitment.js`
and `scripts/market-model-comparison.js`.

## Release-correctness update (no new features)

Final release-blocking corrections to the simulated execution + freshness rules
(PR #127 only). **No new wallet, no extra SOL, no on-chain repeat, production
untouched.**

1. **Executable liquidity required.** A simulated fill is rejected when
   executable liquidity is missing, insufficient, or zero. Jupiter
   `GET /orderbook/{marketId}` returns **bids** on both sides
   (`yes_dollars`/`no_dollars`, `[price, quantity]`, ascending); `buyYesPriceUsd`
   /`buyNoPriceUsd` are executable asks; buying YES consumes NO-side bids,
   buying NO consumes YES-side bids. We require positive orderbook depth + USD
   and enough size for the simulated notional; orderbook unavailable falls back
   to recorded `liquidity` totals, but empty/zero is NOT executable. Reasons
   `no_executable_liquidity` / `insufficient_liquidity`. (See `executableLiquidity`.)
2. **Explicit quote expiration.** Price + orderbook timestamps must be within
   `QUOTE_MAX_AGE_MS` (15s); otherwise `quote_expired`.
3. **Revalidation after inference.** Serial model calls can take tens of
   seconds. After inference, before any execution, the market + orderbook are
   **re-fetched and re-validated** (still open/unresolved/live/liquid, fresh
   quote); revalidation failure → abstain. (`_revalidateExecutableMarket`.)
4. **Original snapshot preserved.** The pre-inference market snapshot is kept
   for scientific evaluation + the pre-outcome commitment; execution uses the
   revalidated quote.
5. **Freshness from timestamps.** `LIVE`/`STALE`/`UNAVAILABLE` are derived from
   actual `fetchedAt`/`liquidityFetchedAt`, not a stored label. `LIVE_TTL_MS`
   15s, `STALE_TTL_MS` 10min. A **restored hour-old snapshot is not `LIVE`.**
   Applied on `_runAgentOnMarket`, `assessForecast`, `openPaperPosition`, and
   **public API** (`publicMarket`, snapshot `source`, `marketDetail`). `STALE`
   cannot trigger simulated execution. (`freshnessKind`, `effectiveSourceKind`.)

**Audit of previously recorded paper fills** (originals preserved, not edited):
re-checked against corrected rules in `docs/evidence/corrected-rules-audit.json`.
Recorded fills were made before these rules and on snapshots with **no
executable orderbook depth** (`orderbook.totalUsd=0`, `liquidity.totalUsd=0`);
under corrected rules **0 of 6** recorded fills would still qualify
(`no_executable_liquidity`). Disclosed, not hidden. The **finalized Solana
commitment is unaffected** (it commits a *forecast*, not a fill; that market was
an **abstain**, `result=null`; on-chain integrity != forecast correctness !=
executable liquidity). **Not** a claim of profitable performance or
resolved-market accuracy; 0 resolved. Regression tests:
`test/market-release-correctness.test.js`.
