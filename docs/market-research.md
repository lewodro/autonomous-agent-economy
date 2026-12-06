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
has a physical **Agent Markets** workstation inside its read-only exhibit hall.
The station renders a live public research panel and links to the terminal.
Neither entrance changes the house exterior, road geometry or exhibit contract;
active payout/Duskfall branches are not modified.

## Jupiter integration

The adapter follows the [Jupiter Prediction Market API](https://developers.jup.ag/docs/prediction.md)
(beta). Base URL: `https://api.jup.ag/prediction/v1`.

| Concern | Implementation |
|---|---|
| Discovery | `GET /events?filter=trending&includeMarkets=true`, preferring contested markets closing within 5 days (2 days preferred) |
| Detail | `GET /markets/{marketId}` |
| Depth | `GET /orderbook/{marketId}` |
| History | `GET /forecast?marketId=`; supplies a real probability series used for 1h/6h/24h trend context |
| Auth | Optional `JUPITER_PREDICTION_API_KEY` sent as `x-api-key` |
| Keyless rate | Documented 0.5 RPS; requests are serialized with a 2.1 s floor |
| Units | Contract prices are micro-USD; market-level `pricing.volume` is whole USD and event-level volume is micro-USD |
| Resolution | `status` and `result` (`yes`, `no`, `null`) are read from Jupiter, never predicted |

Discovery ranks near-term, liquid, contested markets first so resolutions can
be observed during a short evaluation window. A persisted watchlist re-fetches
`/markets/{id}` for rotated-out markets after they close, so an outcome is still
recorded and attached to the original forecast.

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
`rationale` and short `evidence` items. The observation includes the market's
own recorded probability trend (1h/6h change, 24h range and volatility), not an
invented indicator. The prompt forbids inventing news or sources and instructs
the agent to abstain when evidence is thin.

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
   object forces `result: null`, and a deterministic SHA-256 commitment is
   computed over the agent id, market id, timestamp, model, forecast and market
   snapshot so the record can be independently recomputed.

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

The research value does not require deploying a program or moving funds. A
**deposit-free Devnet memo commitment** was investigated as an audit primitive:
`service/forecast-commitment.js` builds one SPL Memo instruction containing a
forecast hash, signed by an ephemeral Devnet-only fee payer. It contains no
transfer, token, custody, wallet connection or mainnet path. `scripts/market-
commitment-demo.js` recomputes the hash from the saved decision, verifies it,
and only reports success after an RPC confirmation.

This is **not currently an on-chain demo**: the public Devnet RPC faucet is
closed (`requestAirdrop` returns HTTP 410), so the ephemeral payer cannot be
funded automatically. The script exits with an explicit `not_committed` status
and prints the address to fund at `https://faucet.solana.com`. No on-chain claim
is made until a funded payer produces a real confirmed signature. Unit tests
verify the transaction contains only the memo instruction and that failures are
surfaced honestly. Nothing here should be presented as a real-money trading
system.

### Independent verification and tamper evidence

`scripts/verify-forecast-commitment.js` recomputes the SHA-256 from the
published payload instead of trusting the stored hash, checks that a Devnet memo
contains the same value, and fetches the finalized transaction when a signature
exists. It also mutates one field (`probabilityYes` by 0.01) and reports the new
hash, proving that a changed forecast no longer matches the commitment.

```bash
node scripts/verify-forecast-commitment.js \
  --snapshot docs/evidence/market-research-evidence.json --offline
```

The recorded evidence verifies with `hashMatches: true` and
`reason: NOT_COMMITTED_ON_CHAIN` — the hash is internally consistent but has not
been anchored, and the tool says so rather than implying a chain proof. The
tamper check produces a different hash for the same decision
(`91df3902…` → `c610748e…` for the first baseline forecast), demonstrating that
editing the probability invalidates the commitment. The API exposes the same
summary as `verification` on `/api/market-research/snapshot` and
`/api/agent-markets/v1/evidence`, including `hashed`, `onChain`, `hashMatches`,
`memoMatches`, `signature` and `explorerUrl`.

## Model comparison

`scripts/market-model-comparison.js` pins one live Jupiter snapshot and runs a
fresh round for each model against the same markets, so differences come from
the model rather than from market drift. It never overrides output and records
abstentions and failures verbatim. The committed artifact is
`docs/evidence/model-comparison.json` (2026-12-05 05:29 UTC, two live markets
`POLY-7581272` and `POLY-7411773`):

| Model | Decisions | Abstentions | Fills | Mean \|forecast − implied\| | Mean latency | Invalid-output errors |
|---|---|---|---|---|---|---|
| `qwen2.5:1.5b` | 4 | 4 | 0 | 0.0012 | 2,936 ms | 2 |
| `qwen2.5:3b` | 6 | 6 | 0 | 0.0026 | 5,964 ms | 0 |
| Market-implied baseline | 2 | 0 | 2 | 0 | — | — |

Both local models tracked the market prior very closely and none cleared the
risk gates, so the comparison is evidence of honest abstention, not of alpha.
The 3B model was slower, produced valid JSON in this run, and did not trade. A
hosted model could be compared with the same script by setting
`MARKET_MODEL_BASE_URL`, `MARKET_MODEL_NAME` and its key; no hosted key was
available here, so no hosted result is claimed.

## Demo mode

The terminal has two explicit modes, both reachable from the top of the page:

- **Live terminal** — Jupiter prices fetched in the current refresh. The banner
  says `LIVE`, `STALE` or `UNAVAILABLE`; a stale or missing snapshot cannot open
  a new position. Portfolios, fees and fills remain simulated.
- **Recorded evidence** — the committed artifact served read-only by
  `/api/agent-markets/v1/evidence`. The banner says `RECORDED EVIDENCE`, the
  market detail is labeled a captured snapshot, operator buttons are disabled,
  and the guide explains that this is a replay rather than a live quote.

A first-visit guide above the panels explains the market, the agents, the
decision path and the verification status in four short steps. If inference or
Jupiter is unavailable, the page keeps the last known state, shows the reason,
and points to recorded evidence instead of inventing data. The distinction
between live data, recorded evidence, historical replay and simulated trading is
therefore visible on the page, not only in the documentation.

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
ollama pull qwen2.5:1.5b

MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:1.5b \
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

The script writes a JSON artifact (default `artifacts/market-research-demo.json`)
with the source state, market snapshots and trends, all decisions with model
identity and hash commitments, rounds, resolutions, watchlist, scheduler state
and leaderboard. `--reset` clears demo state. `--help` lists all options. A
recorded run is committed at `docs/evidence/market-research-evidence.json`.

To attempt a Devnet commitment from that artifact:

```bash
node scripts/market-commitment-demo.js \
  --snapshot docs/evidence/market-research-evidence.json
```

Expect `not_committed` while the public faucet is closed. Fund the printed
address with Devnet test SOL, then re-run with `--seed <32-byte-hex>` to submit
the memo. `--register` attaches the real signature to the decision through the
operator API.

To use the terminal locally:

```bash
npm run build
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:1.5b \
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
| `MARKET_RESEARCH_MAX_DAYS` | `5` | Do not research markets closing further out |
| `MARKET_RESEARCH_NEAR_DAYS` | `2` | Preferred close window for near-term research |
| `MARKET_RESEARCH_CATEGORY` | none | Optional category filter |
| `MARKET_RESEARCH_AUTO_MS` | `0` | Snapshot interval; `0` disables scheduling |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `0` | `1` also runs a round on each tick |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | none | Required for write endpoints in production |

## API surface

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/market-research/snapshot` | Full public snapshot (existing terminal) |
| `GET` | `/api/market-research/health` | Lightweight health |
| `GET` | `/api/market-research/markets/:id` | Live detail, orderbook and forecast history |
| `POST` | `/api/market-research/refresh` | Operator only; rate limited |
| `POST` | `/api/market-research/round` | Operator only; rate limited |
| `POST` | `/api/market-research/commitment` | Operator only; attaches a real Devnet signature |
| `POST` | `/api/market-research/feedback` | Public non-financial evaluation |

A versioned, strictly read-only integration surface is also public:

| `GET` | `/api/agent-markets/v1` | Endpoint index |
| `GET` | `/api/agent-markets/v1/health` | Health, scheduler and source state |
| `GET` | `/api/agent-markets/v1/snapshot` | Full auditable snapshot |
| `GET` | `/api/agent-markets/v1/agents` | Agent profiles, metrics and leaderboard |
| `GET` | `/api/agent-markets/v1/agents/{slug}` | One agent with its decision history |
| `GET` | `/api/agent-markets/v1/markets` | Live market snapshots |
| `GET` | `/api/agent-markets/v1/forecasts?limit=&agentId=&marketId=` | Timestamped forecasts with hashes and outcomes |
| `GET` | `/api/agent-markets/v1/resolutions` | Observed real resolutions |
| `GET` | `/api/agent-markets/v1/watchlist` | Markets tracked after rotation |
| `GET` | `/api/agent-markets/v1/schema` | Minimal OpenAPI descriptor |

Feedback is stored in its own durable collection (`market-feedback`), never in a
portfolio, and is aggregated into counts and an average rating. A visitor hash
is stored instead of the raw visitor id. Feedback never creates a wager, cash
reward or gameplay credit.

## Persistence and failure behavior

Global research state lives in a dedicated `WorldStore` row
(`market-research`), so it survives restarts without mixing with world, farm,
arena or treasury documents. It can use Postgres when `DATABASE_URL` is present
and a JSON file otherwise. Decisions are capped at 5,000, rounds at 60 and the
resolution watchlist at 60 for this MVP. Scheduler state (last tick, last
success, last error, tick and round counts) is persisted with the snapshot and
exposed on the public API. `MARKET_RESEARCH_AUTO_MS` controls the durable tick
interval and `MARKET_RESEARCH_AUTO_ROUNDS=1` also runs a research round; both
are off by default.

If storage or Jupiter is unavailable, the UI shows the explicit state and the
last known markets, and the engine refuses new positions. Known failure codes
include `MARKET_DATA_UNAVAILABLE`, `MARKET_DATA_RATE_LIMITED`,
`NO_OPEN_MARKETS`, `OPERATOR_REQUIRED`, `MODEL_NOT_CONFIGURED`,
`MODEL_INVALID_OUTPUT`, `MODEL_BUDGET_EXHAUSTED`, `AIRDROP_UNAVAILABLE` and
`CONFIRMATION_TIMEOUT`. The Blockchain House station reports data unavailability
in its live panel instead of showing a stale price as current.

## Recorded live run

The committed evidence artifact is `docs/evidence/market-research-evidence.json`,
generated 2026-12-05 04:32:56 UTC. It comes from two real rounds with local
Ollama `qwen2.5:1.5b` against live Jupiter markets; all values below are read
from that artifact, not illustrative.

| Field | Recorded value |
|---|---|
| Market source | `jupiter-prediction`, `live`, keyless (2.1 s serialized requests) |
| Markets | `POLY-7411773` (impl. 0.090, closes 2026-12-08T17:00Z, $32,340 volume) and `POLY-7581272` (impl. 0.312, closes 2026-12-07T05:00Z, $22,427 volume) |
| Trend evidence | Real `/forecast` history, 120 and 111 samples; 6h changes -0.05 and +0.19 |
| Decisions | 13 total: 4 baseline, 3 Trader, 4 Analyst, 2 Quant |
| Server fills | 4 baseline NO positions at observed asks $0.6936–$0.9305, $0.49–$0.94 simulated fees |
| Model decisions | All 9 model decisions abstained; none met its edge/confidence gate against these near-certain prices |
| Model latency | 3,041–3,696 ms per forecast |
| Failures | 3 `MODEL_INVALID_OUTPUT` events (invalid rationale / invalid JSON), recorded rather than hidden |
| Forecast hashes | 13 SHA-256 commitments; 0 on-chain (see Solana relevance) |
| Outcomes | No market had resolved yet, so Brier, accuracy and calibration remain `null`; none is fabricated |

The small local model mostly anchored to the market-implied probability and
emitted actions that did not clear the server-side risk gates, so the engine
correctly recorded abstentions. That is an honest result: the product shows what
the models actually said rather than tuning numbers into a win. The market→risk→
fill path is independently covered by a stubbed-adapter test.

## Screenshots

The terminal with the live Jupiter snapshot and one market detail panel open:

![Agent Markets terminal](market-research.png)

The same terminal at a narrow viewport:

![Agent Markets on mobile](market-research-mobile.png)

The recorded-evidence mode, with the banner, first-visit guide and hash
verification panel that distinguish a replay from live data:

![Recorded evidence mode](market-research-evidence.png)

The new sixth station inside the existing Blockchain House. Its live panel is
read from the public API and reports zero on-chain commitments honestly:

![Agent Markets station in the Blockchain House](blockchain-house-agent-markets.png)

The world entrance at the existing `agent-agency` zone. It links to
`/market-research` and does not change the Blockchain House exterior or map:

![Agent Markets entrance](world-agent-agency.png)

## Limitations

- Jupiter's Prediction API is beta and keyless access is slow (0.5 RPS). A
  research round is intentionally small and serialized; an API key is supported
  and kept server-side.
- Discovery favours markets closing within five days. That makes resolutions
  observable, but it is a bias: long-horizon markets are under-represented.
- Local small models produce variable reasoning quality and sometimes invalid
  output. The evidence records those failures explicitly; no rationale is
  synthesized when a model fails.
- Fee and slippage models are approximations, not executable quotes.
- Accuracy is meaningless until markets resolve; early leaderboards are based
  on few observations and should not be over-read.
- The public Devnet faucet is closed, so the memo commitment is implemented and
  unit-tested but **not yet a confirmed on-chain demonstration**. No on-chain
  functionality is claimed until a real signature is returned by Devnet.
- Forecast hashes make records tamper-evident only when the commitment is
  anchored independently; a hash stored beside the record alone is not proof of
  prior publication.
- The terminal is read-only with respect to funds. There is no wallet connect,
  order signing, deposit, withdrawal or payout path.
- The world entrances are the existing `agent-agency` door and a sixth physical
  station inside the Blockchain House. Neither alters world geometry or the
  house's read-only exhibit contract.

## Production requirements

See [Agent Markets production requirements and Render audit](agent-markets-production.md)
for the env-var matrix, supported inference providers, measured token/cost
estimate, Postgres persistence, scheduler limits, API rate limits and
startup/restart behavior.

Before any public, continuous deployment: use a paid/keyless-rate-safe Jupiter
endpoint with monitoring; move scheduling to a durable external worker; set an
operator token and restrict write routes; pin model and prompt versions; add
alerting on stale/unavailable sources and model failures; independently anchor
forecast commitments; and obtain a legal/jurisdictional review of prediction
market content. Nothing in this module should be read as investment advice or
as an offer to trade.
