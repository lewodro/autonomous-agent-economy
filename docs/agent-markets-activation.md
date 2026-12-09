# Agent Markets production activation

This is a paper research system. Jupiter supplies real binary prediction markets; Trader, Analyst and Quant make independent YES probability forecasts with DeepSeek Flash from shared financial evidence (Binance spot/OHLCV, realized volatility, strike distance, time remaining, executable quotes and untrusted news). A deterministic policy decides whether a simulated YES/NO position is allowed, and only if the edge survives spread, slippage and fees. No real orders are sent. A model may abstain, and a forecast is neither an accuracy nor profitability claim.

## Render configuration for one supervised round

Set these on the existing service and keep their values server-side. Never paste keys or the operator token into an issue, PR or chat.

| Variable | Value |
|---|---|
| `DATABASE_URL` | Existing PostgreSQL connection; required for durable inference spending |
| `JUPITER_PREDICTION_API_KEY` | Jupiter free API key, entered as a Render secret |
| `MARKET_MODELS_ENABLED` | `1` |
| `MARKET_MODEL_BASE_URL` | `https://api.deepseek.com` |
| `MARKET_MODEL_NAME` | `deepseek-flash` |
| `MARKET_MODEL_API_KEY_ENV` | `DEEPSEEK_API_KEY` |
| `DEEPSEEK_API_KEY` | Existing DeepSeek secret |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | Existing private operator secret |
| `MARKET_MODEL_INPUT_COST_PER_MTOK` | `0.30` |
| `MARKET_MODEL_OUTPUT_COST_PER_MTOK` | `1.20` |
| `MARKET_MODEL_MAX_TOKENS` | `800` |
| `MARKET_MODEL_TIMEOUT_MS` | `30000` |
| `MARKET_MODEL_RETRIES` | `0` |
| `MARKET_RESEARCH_MARKET_LIMIT` | `2` |
| `MARKET_RESEARCH_MAX_DAYS` | `30` |
| `MARKET_INFERENCE_DAILY_USD` | `0.50` |
| `MARKET_INFERENCE_TOTAL_USD` | `5.00` |
| `MARKET_RESEARCH_AUTO_MS` | `0` until the supervised round succeeds |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `0` until the supervised round succeeds |

The input and output rates use DeepSeek's published peak `deepseek-flash` rates as conservative **estimates**. The durable ledger reserves estimated spending before each model request, then reconciles the provider's reported token usage. Unknown usage keeps the reservation charged. This limits *estimated* spend, not the provider's invoice; keep a provider-side limit too. A pending reservation after a process crash remains charged. The ledger is a separate PostgreSQL row and survives redeployment. If PostgreSQL or rates are unavailable, production model calls fail closed.

Keep real-money trading, mainnet payouts, public inference-credit redemption and public world inference disabled.

## Supervised round

After the corrective PR is deployed, run locally in an interactive terminal:

```sh
node scripts/market-supervised-round.js https://lastseat.ing
```

The script reads the public snapshot first, checks the durable $0.50/day and $5 total limits, verifies a two-market limit and that automatic rounds are off, then prompts for the operator token without echoing it. It refreshes Jupiter, prints the actual selected markets, and requires typing `YES` before making one bounded research round. Inspect the output for three distinct model agents, model identity, token usage, estimated cost, structured forecasts, rationales, paper fills or abstentions, and a saved round. Check the public terminal and a fresh snapshot after a restart before enabling automation. Rotate the Jupiter key that was shared outside the secret store.

Only after that round succeeds and spending safeguards are verified, set `MARKET_RESEARCH_AUTO_MS=1800000` and `MARKET_RESEARCH_AUTO_ROUNDS=1`. The in-process scheduler does not replay missed ticks while the service is stopped. The PostgreSQL round lease prevents overlapping model rounds across instances, and each production round permits at most six model calls. Leave automation off if data is unavailable, the budget cannot be verified, or the production round fails.

Jupiter data may be stale or unavailable; the UI must say so. Discovery prioritizes actual crypto, finance and technology prediction contracts, their orderbook depth and useful close times. It excludes imminent expiry. The model receives timestamped Jupiter rules, forecast-price history, market-implied probability, executable quotes and a shared financial snapshot. Binance spot and klines are the primary reference for BTC/ETH/SOL; Jupiter Price API is an explicit degraded fallback and never fabricates candles or volatility. Public RSS/Atom news is fetched once per round, deduplicated and labelled, and every article is untrusted evidence. No extra LLM call summarises news. If required financial evidence is missing or stale, the round records an explicit `evidence_unavailable` abstention instead of a guessed probability. Operators may set `MARKET_NEWS_FEEDS`, `MARKET_NEWS_OPERATOR_JSON` or `MARKET_NEWS_OPERATOR_FILE`; no new secret is required.

Sources: [Jupiter Events and Markets](https://developers.jup.ag/docs/prediction/events-and-markets), [Jupiter orderbook](https://developers.jup.ag/docs/api-reference/prediction/get-orderbook), [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/).
