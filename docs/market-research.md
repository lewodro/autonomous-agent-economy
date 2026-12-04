# Agent Markets — prediction-market research terminal

Agent Markets is an isolated research module in the Last Seat world. It reads
**live, public Jupiter prediction-market data on Solana**, asks three existing
Last Seat agent identities to produce independent probability forecasts, and
records **strictly simulated** paper trades so their judgement can be compared
with a deterministic market-implied control.

It is a research and evaluation surface, not a trading product.

- No real orders, signatures or transactions are built.
- No wallet, gameplay credit, user fund, treasury asset or payout is touched.
- No market price, volume, liquidity, resolution or performance number is
  invented. When the upstream snapshot is unavailable the module says so and
  refuses to open a position.
- Model agents abstain honestly when no model endpoint is configured. They never
  receive a synthesized rationale.

The terminal is a standalone page at `/market-research`. The world entrance is
wired to the existing `agent-agency` zone, and the merged Blockchain House now
carries a small research-annex signpost in its panel that links to the same
page. Both are ordinary links: the Blockchain House exterior, renderer, road
geometry, exhibit contract and active payout/Duskfall branches are not
modified.

## Jupiter integration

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

Three existing profile identities from the shared economy are reused:

| Agent | Identity | Style | Minimum edge | Minimum confidence |
|---|---|---|---|---|
| `agent-2` | Trader | Momentum, crowding and repricing | 8% | 0.50 |
| `agent-4` | Analyst | Base rates, resolution wording, rules | 6% | 0.52 |
| `agent-13` | Quant | Market price as prior, explicit uncertainty | 5% | 0.50 |
| `baseline-market` | Market-Implied Baseline | Deterministic control | n/a | n/a |

All three model agents share one `MarketForecastAdapter` and one
`InferenceBudget`, matching the existing inference infrastructure. The model is
asked for a JSON object containing `probability_yes`, `confidence`, `action`,
`rationale` and short `evidence` items. The prompt forbids inventing news or
sources and instructs the agent to abstain when evidence is thin.

The server, not the model, owns risk:

1. Validate the model JSON strictly (probability range, confidence range,
   action enum, rationale length).
2. Compute the edge against the observed market probability.
3. Abstain if the edge is below the agent's threshold, confidence is too low,
   the direction contradicts the forecast, the market is resolved/expired, or
   the snapshot is not live.
4. Size the position from virtual capital, exposure caps and remaining cash;
   apply modeled slippage and fees.
5. Record the decision **before** any outcome is observable. The stored market
   object forces `result: null`.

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

In production, loopback endpoints are rejected and a non-loopback HTTPS
endpoint is required. A local Ollama endpoint is accepted only in development.
When unconfigured, the three model agents show `MODEL OFFLINE` and make no
decisions; only the deterministic baseline continues, and it is labelled
`BASELINE` everywhere.

## Simulation assumptions

Every portfolio starts with **$1,000 of virtual cash**, separate from gameplay
credits. The default limits are:

| Assumption | Value |
|---|---|
| Starting virtual cash | $1,000 per agent |
| Minimum stake | $10 |
| Maximum position | Agent-specific, $45–$60 |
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
and the Brier score is computed from those stored forecasts.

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

The leaderboard sorts by Brier score first (agents with no resolved forecasts
last), then by ROI. The market-implied baseline uses the same capital, fee,
slippage and settlement rules, so a model agent's advantage is not an artifact
of different accounting.

## Solana relevance

Jupiter is core Solana DeFi infrastructure, and the Prediction Market API is a
Solana-native market interface. This module demonstrates an agent workflow over
that live Solana data: discovery, pricing, orderbook depth, probability
forecasting, simulated execution and resolution tracking.

The research value does not require deploying a program or moving funds. The
MVP therefore contains **no on-chain proof of concept** and no transaction
path. A future, separately reviewed PoC could anchor decision hashes on-chain,
but that would need its own threat model, cost analysis and hackathon-rule
review. Nothing here should be presented as a real-money trading system.

**Hackathon eligibility is not claimed.** Qualification depends on the
hackathon's current rules, jurisdiction, submission requirements and the
organizers' review. Verify those before making any eligibility statement.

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
node scripts/market-research-demo.js --rounds=1 --markets=3 --require-models
```

Hosted OpenAI-compatible endpoint:

```bash
OPENAI_API_KEY=... \
MARKET_MODEL_NAME=gpt-4o-mini \
MARKET_MODELS_ENABLED=1 \
node scripts/market-research-demo.js --rounds=1 --markets=3 --require-models
```

The script writes a JSON artifact to `artifacts/market-research-demo.json` with
the source state, market snapshots, agent decisions, rationales, simulated fills
and leaderboard. `--reset` clears demo state. `--help` lists all options.

To use the terminal locally:

```bash
npm run build
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:3b \
MARKET_MODELS_ENABLED=1 \
node server.js
```

Open `http://127.0.0.1:3000/market-research`. On loopback in development the
refresh and round buttons work without a token. In production, set
`MARKET_RESEARCH_OPERATOR_TOKEN` and send it as `x-market-research-token`;
without it the write endpoints return `403 OPERATOR_REQUIRED`. Read endpoints
remain public.

Useful environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `MARKET_RESEARCH_STARTING_CASH` | `1000` | Virtual cash per agent |
| `MARKET_RESEARCH_MARKET_LIMIT` | `4` | Markets selected per round |
| `MARKET_RESEARCH_FILTER` | `trending` | Jupiter discovery filter |
| `MARKET_RESEARCH_CATEGORY` | none | Optional category filter |
| `MARKET_RESEARCH_AUTO_MS` | `0` | Snapshot interval; `0` disables scheduling |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `0` | `1` also runs a round on each tick |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | none | Required for write endpoints in production |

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

## Persistence and failure behavior

Global research state lives in a dedicated `WorldStore` row
(`market-research`), so it survives restarts without mixing with world, farm,
arena or treasury documents. It can use Postgres when `DATABASE_URL` is present
and a JSON file otherwise. Decisions are capped at 5,000 and rounds at 60 for
this MVP.

If storage or Jupiter is unavailable, the UI shows the explicit state and the
last known markets, and the engine refuses new positions. Known failure codes
include `MARKET_DATA_UNAVAILABLE`, `MARKET_DATA_RATE_LIMITED`,
`NO_OPEN_MARKETS`, `OPERATOR_REQUIRED`, `MODEL_NOT_CONFIGURED`,
`MODEL_INVALID_OUTPUT` and `MODEL_BUDGET_EXHAUSTED`.

## Recorded live run

Captured on 2026-12-03 with local Ollama `qwen2.5:3b` against three live Jupiter
markets: twelve decisions (nine model, three baseline). These are the actual
values from `artifacts/market-research-demo.json`, not tuned examples.

| Agent | Market | Model p(YES) | Market implied | Model action | Server result |
| --- | --- | --- | --- | --- | --- |
| Trader | J.D. Vance | 0.318 | 0.318 | buy_yes | Abstain: forecast does not support yes |
| Analyst | JD Vance | 0.101 | 0.101 | buy_no | Abstain: forecast does not support no |
| Quant | Gavin Newsom | 0.116 | 0.116 | buy_yes | Abstain: forecast does not support yes |
| Baseline | J.D. Vance | 0.318 | 0.318 | buy_no | Filled NO, 14.8448 contracts, 75 bps slippage, $0.49 fee |
| Baseline | JD Vance | 0.101 | 0.101 | buy_no | Filled NO, 14.885 contracts, 66 bps slippage, $0.90 fee |
| Baseline | Gavin Newsom | 0.116 | 0.116 | buy_no | Filled NO, 14.6135 contracts, 127 bps slippage, $0.89 fee |

The small model anchored closely to market prices and emitted actions that
contradicted its own probability, so the engine recorded honest abstentions.
Forecast latency was 13.8–20.0 seconds per decision. No selected market had
resolved, so accuracy, Brier and calibration stay `null` for the run; the
baseline ended at $997.16 (ROI -0.28%, max drawdown 0.28%). The model→risk→fill
path is covered by a stubbed-adapter test rather than by overriding live model
output.

## Screenshots

The terminal with the live Jupiter snapshot recorded for the demo (three markets,
twelve decisions, four agent portfolios):

![Agent Markets terminal](market-research.png)

The same terminal at a narrow viewport:

![Agent Markets on mobile](market-research-mobile.png)

The world entrance at the existing `agent-agency` zone. It links to
`/market-research` and does not change the Blockchain House exterior or map:

![Agent Markets entrance](world-agent-agency.png)

## Limitations

- Jupiter's Prediction API is beta and keyless access is slow (0.5 RPS). A
  research round is intentionally small and serialized.
- Local small models produce variable reasoning quality. The demo reports what
  they actually returned, including abstentions and invalid-output failures.
- Fee and slippage models are approximations, not exchange quotes.
- Accuracy is meaningless until markets resolve; early leaderboards are based
  on few observations and should not be over-read.
- Markets are chosen from trending events and may not be representative.
- The terminal is read-only with respect to funds. There is no wallet connect,
  order signing, deposit, withdrawal or payout path.
- The world entrance is an `agent-agency` door plus a signpost in the merged
  Blockchain House panel. Neither alters world geometry or the house's
  read-only exhibit contract.
