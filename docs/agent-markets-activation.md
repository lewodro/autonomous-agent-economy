# Agent Markets production activation

This is a paper research system. Jupiter supplies real binary prediction markets; Trader, Analyst and Quant make independent YES probability forecasts with DeepSeek Flash from shared financial evidence (Binance spot/OHLCV, realized volatility, strike distance, time remaining, executable quotes and untrusted news). A deterministic policy decides whether a simulated YES/NO position is allowed, and only if the edge survives spread, slippage and fees. No real orders are sent. A model may abstain, and a forecast is neither an accuracy nor profitability claim.

A separate paper perpetual ledger observes real Jupiter Perps reference prices for SOL-PERP, BTC-PERP and ETH-PERP and keeps simulated long/short portfolios with leverage bounds. It sends no orders, claims no funding rate or executable quote, and is not connected to the binary prediction portfolios.

## Render configuration

The checked-in `render.yaml` contains this bounded configuration. Secrets stay in Render's secret store (`sync: false`) and must never be pasted into an issue, PR or chat.

| Variable | Value | Why |
|---|---|---|
| `DATABASE_URL` | Existing PostgreSQL connection | Durable inference spending and research state |
| `JUPITER_PREDICTION_API_KEY` | Jupiter free API key (secret) | Raises Jupiter from 0.5 to 1 request/second |
| `MARKET_MODELS_ENABLED` | `1` | Master switch; still requires a reachable key |
| `MARKET_MODEL_BASE_URL` | `https://api.deepseek.com` (secret-store value) | OpenAI-compatible endpoint |
| `MARKET_MODEL_NAME` | `deepseek-flash` (secret-store value) | Current DeepSeek model id |
| `MARKET_MODEL_API_KEY_ENV` | `DEEPSEEK_API_KEY` | Name of the env var holding the key |
| `DEEPSEEK_API_KEY` | Existing DeepSeek secret | Never exposed to the browser |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | Existing private operator secret | Required for write routes in production |
| `MARKET_MODEL_INPUT_COST_PER_MTOK` | `0.30` | DeepSeek peak input estimate |
| `MARKET_MODEL_OUTPUT_COST_PER_MTOK` | `1.20` | DeepSeek peak output estimate |
| `MARKET_MODEL_MAX_TOKENS` | `1200` | Includes reasoning tokens when thinking is on |
| `MARKET_MODEL_TIMEOUT_MS` | `60000` | One slow reasoning call must not kill the round |
| `MARKET_MODEL_RETRIES` | `0` | A retry is another paid request; the scheduler tries again later |
| `MARKET_MODEL_THINKING` | `1` | DeepSeek thinking mode |
| `MARKET_MODEL_REASONING_EFFORT` | `high` | More reasoning within the token cap |
| `MARKET_RESEARCH_MARKET_LIMIT` | `4` | Paid markets per round: at most 12 model calls |
| `MARKET_MONITOR_LIMIT` | `6` | Quote-monitored universe |
| `MARKET_QUOTE_REFRESH_MS` | `12000` | Keeps six markets inside the 15-second executable window at 1 RPS |
| `MARKET_DISCOVERY_MS` | `600000` | Rotate the market universe every ten minutes, not every round |
| `MARKET_RESEARCH_MAX_DAYS` | `30` | Discovery horizon |
| `MARKET_INFERENCE_DAILY_USD` | `2` | Hard estimated-spend cap per UTC day |
| `MARKET_INFERENCE_TOTAL_USD` | `20` | Hard estimated-spend cap for the deployment lifetime |
| `MARKET_INFERENCE_MAX_REQUESTS` | `1000` | Secondary request guard per UTC day |
| `MARKET_INFERENCE_MAX_TOKENS` | `4000000` | Secondary reserved-token guard per UTC day |
| `MARKET_RESEARCH_AUTO_MS` | `1800000` | One bounded round every 30 minutes |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `1` | The scheduler actually researches instead of only refreshing |
| `MARKET_PERP_PAPER_ENABLED` | `1` | Enables the separate paper perpetual ledger |

The input and output rates use DeepSeek's published peak `deepseek-flash` rates as conservative **estimates**. The durable ledger reserves estimated spending before each model request, then reconciles the provider's reported token usage. Unknown usage keeps the reservation charged. This limits *estimated* spend, not the provider's invoice; keep a provider-side limit too. A pending reservation after a process crash remains charged. The ledger is a separate PostgreSQL row and survives redeployment. If PostgreSQL or rates are unavailable, production model calls fail closed.

Keep real-money trading, mainnet payouts, public inference-credit redemption and public world inference disabled.

## Verifying the activation

1. Open the public snapshot at `/api/market-research` and confirm `scheduler.autoRefreshMs` is 1800000, `scheduler.discoveryMs` is 600000, `capabilities.quoteRefreshMs` is 12000, and `capabilities.inferenceSpend` shows the $2 daily / $20 total limits.
2. Run one supervised round from an interactive terminal:

   ```sh
   node scripts/market-supervised-round.js https://lastseat.ing
   ```

   The script reads the public snapshot first, checks the durable limits, verifies the four-market limit, then prompts for the operator token without echoing it. It refreshes Jupiter, prints the selected markets, and requires typing `YES` before one bounded round.
3. Inspect the output for three distinct model agents, model identity, token usage, estimated cost, structured forecasts, rationales, paper fills or abstentions, and a saved round.
4. Confirm the quote monitor keeps markets `LIVE` in the public terminal while a round is running. A quote older than 15 seconds is shown as stale and no trade is executed.
5. Check the public terminal and a fresh snapshot after a restart before trusting the 30-minute scheduler.

To pause paid research, set `MARKET_RESEARCH_AUTO_MS=0` (or `MARKET_MODELS_ENABLED=0`) in Render. The emergency economic pause also disables every economic product. The in-process scheduler does not replay missed ticks while the service is stopped. The PostgreSQL round lease prevents overlapping model rounds across instances.

## Data and honesty rules

Jupiter data may be stale or unavailable; the UI must say so. Discovery prioritizes actual crypto, finance and technology prediction contracts, their orderbook depth and useful close times, and excludes imminent expiry. The model receives timestamped Jupiter rules, forecast-price history, market-implied probability, executable quotes and a shared financial snapshot. Binance spot and klines are the primary reference for BTC/ETH/SOL; Jupiter Price API is an explicit degraded fallback and never fabricates candles or volatility. Public RSS/Atom news is fetched once per round, deduplicated and labelled, and every article is untrusted evidence. No extra LLM call summarises news. If required financial evidence is missing or stale, the round records an explicit `evidence_unavailable` abstention instead of a guessed probability. Operators may set `MARKET_NEWS_FEEDS`, `MARKET_NEWS_OPERATOR_JSON` or `MARKET_NEWS_OPERATOR_FILE`; no new secret is required.

Sources: [Jupiter Events and Markets](https://developers.jup.ag/docs/prediction/events-and-markets), [Jupiter orderbook](https://developers.jup.ag/docs/api-reference/prediction/get-orderbook), [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/).
