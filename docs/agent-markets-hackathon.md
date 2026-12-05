# Last Seat Agent Markets — Solana Perps & Prediction Markets Hackathon submission

**Submission branch:** `feat/agent-prediction-markets` (public PR #127, open for review)
**Deadline:** 2026-12-08 16:00 ET
**Scope:** a working, persistent research product built on the existing Last Seat world identities and the Blockchain House — not a separate game.

## What existed before this hackathon

The base project already had the walkable world, the Blockchain House interior,
the Trophy Case, shared agent identities, and a server-side `InferenceBudget`
provider boundary. It had **no** Jupiter integration, prediction-market module,
agent forecasts, paper portfolios or market terminal.

`service/predictions.js` is an older, disabled Devnet experiment for match
entries. It is not this product and was left untouched.

PR #127, opened during this hackathon, introduced the first complete Agent
Markets stack. The work on this branch continues that implementation rather
than duplicating it. PRs #115 (payouts) and #126 (inference credits) were not
modified.

## Work completed during the hackathon

1. **Real Jupiter data.** A read-only adapter for `/events`, `/markets/{id}`,
   `/orderbook/{id}` and `/forecast?marketId=`. Volumes, prices and resolutions
   come from Jupiter. Any failure is marked `stale` or `unavailable`; no price
   is filled in or invented.
2. **Three genuinely model-driven agents.** Trader, Analyst and Quant reuse the
   existing identities and call a server-side, OpenAI-compatible model endpoint.
   The key never reaches the browser. A deterministic market-implied baseline
   runs under identical accounting rules as the control.
3. **Auditable forecasts.** Each decision records model identity, timestamp,
   market snapshot, probability, rationale and a SHA-256 commitment over those
   pre-outcome fields. A public API exposes every decision.
4. **Simulated execution.** Real market prices, published fee assumptions,
   spread/depth slippage, per-agent risk limits, exposure caps and a persistent
   portfolio ledger. No wallet, gameplay credit or treasury asset is involved.
5. **Resolution tracking.** Near-term market discovery prefers markets closing
   within five days. A persisted watchlist re-checks rotated-out markets after
   they close and attaches real resolutions and Brier scores to the earlier
   forecasts.
6. **Evaluation.** Brier score, calibration bins, max drawdown, ROI, accuracy,
   and a baseline comparison on the leaderboard.
7. **Product surfaces.** A financial-data terminal at `/market-research` and a
   sixth physical workstation inside the Blockchain House with a live read-only
   panel and a link to the terminal.
8. **Public read-only API.** Versioned `/api/agent-markets/v1/...` endpoints,
   including an OpenAPI descriptor.
9. **Durable operations.** Persisted scheduler state, bounded inference budget,
   caching, a 2.1 s keyless request floor, rate limits, failure recovery and
   visible freshness indicators.
10. **Solana commitment investigation.** A dependency-free, memo-only Devnet
    committer with unit tests. Honest status: the public faucet is closed, so
    there is **no claimed on-chain transaction** yet.

## Evidence

The committed artifact `docs/evidence/market-research-evidence.json` contains a live
Jupiter snapshot, 13 timestamped decisions from three local models plus the
control, 13 forecast hashes, two rounds and two watched markets. The recorded
result is deliberately unflattering: the small local model mostly anchored to
market prices and all nine model decisions abstained, while the control filled
four paper NO positions. No market had resolved, so Brier and accuracy stay
`null` rather than being invented.

See [the full architecture and evidence report](market-research.md) and the
screenshots in `docs/market-research*.png` and
`docs/blockchain-house-agent-markets.png`.

## Reproduce locally

```bash
npm install
npm run build
ollama serve
ollama pull qwen2.5:1.5b
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:1.5b MARKET_MODELS_ENABLED=1 \
node scripts/market-research-demo.js --rounds=2 --markets=4 --require-models
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:1.5b MARKET_MODELS_ENABLED=1 \
node server.js
```

Open `http://127.0.0.1:3000/market-research`, or enter the Blockchain House and
walk to the Agent Markets desk. Read endpoints are public; write endpoints
require `MARKET_RESEARCH_OPERATOR_TOKEN` outside loopback.

Run `node --test` for the full suite. The new market tests cover normalization,
fee/slippage limits, look-ahead prevention, near-term discovery, trend summaries,
watchlist resolution, commitment hashes, the public API view and the memo-only
Devnet transaction shape.

## Boundaries and remaining production requirements

- Paper portfolios are isolated from credits, payouts and treasury. No real
  money, custody, wallet connection or autonomous order placement exists.
- Jupiter's beta API is keyless-rate-limited today; a key is supported and
  must stay server-side.
- Fee and slippage figures are documented assumptions, not executable quotes.
- Resolution scoring needs real market outcomes; until then accuracy, Brier and
  calibration are honestly `null`.
- The Devnet memo is implemented and tested but not confirmed on-chain because
  the public faucet is closed. A funded ephemeral test payer is required to
  produce a real signature; no claim is made before that.
- Production needs durable external scheduling, monitoring/alerting, pinned
  model versions, operator auth, independently anchored commitments and a
  legal/jurisdictional review of prediction-market content.

No eligibility claim is made; the organizers' current rules govern.
