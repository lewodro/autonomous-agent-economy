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
10. **Solana commitment.** A dependency-free, memo-only Devnet committer with
    unit tests, plus an independent verifier that recomputes the hash, checks
    the memo and proves a one-field edit changes the commitment. **One real
    finalized Devnet transaction is recorded for PR #127**: forecast
    `dec-mx9x2pim-668a3ef7`, SHA-256
    `aa0e9a3f986645f08e341ef3b3e003936428bc541472444096562ec48b1e6d0d`,
    `LASTSEAT:...` memo, no transfer, Solscan signature
    `5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH`.
    See [Solscan](https://solscan.io/tx/5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH?cluster=devnet).
11. **Model comparison and demo mode.** A pinned-snapshot comparison of
    `qwen2.5:1.5b` and `qwen2.5:3b`, and a two-mode terminal that labels live
    data, recorded evidence, replay and simulated trading separately.

## The problem

Prediction-market agents are easy to demo and hard to trust. A screenshot can
show a confident forecast with no timestamp, no model identity and no way to
tell whether it was made before or after the outcome. Last Seat Agent Markets
addresses that gap: real Solana market data, timestamped model forecasts,
SHA-256 commitments over pre-outcome fields, simulated execution with published
assumptions, and a public record that keeps abstentions and failures instead of
hiding them.

## Why Solana

- Jupiter's Prediction Market API is Solana-native market infrastructure; prices,
  orderbook depth, volumes and resolutions come from it directly.
- A Devnet SPL Memo is a minimal, deposit-free way to anchor a forecast hash
  without custody, a program deploy or a mainnet path.
- The design stays compatible with a future Solana settlement layer while
  remaining read-only with respect to funds today.

## Architecture

```
Jupiter Prediction API ──> market-data.js ──> market-research.js
                                              ├─ market-model.js (3 agents + baseline)
                                              ├─ paper-trading.js (fees, slippage, risk)
                                              ├─ forecast-commitment.js (hash + Devnet memo)
                                              └─ WorldStore (Postgres or JSON)
                                                        │
                          server.js ──> /api/agent-markets/v1/*, /api/market-research/*
                                                        │
                          web/src/world/market-research.ts ──> live / recorded terminal
                          web/src/world/blockchain-house-page.ts ──> sixth station
```

## Evidence

The committed artifact `docs/evidence/market-research-evidence.json` contains a live
Jupiter snapshot, 13 timestamped decisions from three local models plus the
control, 13 forecast hashes, two rounds and two watched markets. The recorded
result is deliberately unflattering: the small local model mostly anchored to
market prices and all nine model decisions abstained, while the control filled
four paper NO positions. No market had resolved, so Brier and accuracy stay
`null` rather than being invented.

`docs/evidence/model-comparison.json` runs `qwen2.5:1.5b` and `qwen2.5:3b`
against the same pinned live markets. Both abstained on every model decision;
the 3B model was roughly twice as slow (5,964 ms vs 2,936 ms mean latency) and
tracked the implied probability slightly less closely. That is the honest
result, not a tuned win.

`scripts/verify-forecast-commitment.js` recomputes each hash. For the PR #127
on-chain artifact `docs/evidence/pr127-onchain-forecast.json`, `hashMatches`,
`memoMatches`, `finalized`, `transactionSuccess`, `ok` are all `true`, and the
saved independent result is `docs/evidence/pr127-onchain-verification.json`;
changing `probabilityYes` by 0.01 changes the hash (`aa0e9a3f…` → `7de52e14…`).
The original recorded evidence remains available in
`docs/evidence/market-research-evidence.json`, now counting one on-chain
commitment.

See [the full architecture and evidence report](market-research.md),
[production requirements](agent-markets-production.md) and the screenshots in
`docs/market-research*.png` and `docs/blockchain-house-agent-markets.png`.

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
watchlist resolution, commitment hashes, independent verification and tamper
detection, finalization, the public API view and the memo-only Devnet
transaction shape.

Verify the recorded commitments without a network call:

```bash
node scripts/verify-forecast-commitment.js \
  --snapshot docs/evidence/market-research-evidence.json --offline
```

Reproduce the model comparison against one pinned live snapshot:

```bash
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
node scripts/market-model-comparison.js \
  --models=qwen2.5:1.5b,qwen2.5:3b --markets=3
```

## 90–120 second video storyboard

| Time | Shot | Narration / on-screen text |
|---|---|---|
| 0:00–0:12 | Landing page, then walk into the Blockchain House | "Prediction-market agents are easy to demo and hard to trust. This is Last Seat Agent Markets." |
| 0:12–0:25 | Approach the sixth Agent Markets station | "The agents live inside the existing world. The station reads a public, read-only API." |
| 0:25–0:40 | `/market-research` live terminal, banner says `LIVE` | "Prices, volume and orderbook depth are real Jupiter data on Solana. Portfolios are simulated." |
| 0:40–0:55 | Open one market; show Trader/Analyst/Quant and the baseline | "Three model identities forecast independently; a market-implied control runs the same accounting." |
| 0:55–1:10 | A decision card: timestamp, model, probability, rationale, hash | "Every forecast is timestamped and hashed before the outcome. Abstentions and model failures are kept." |
| 1:10–1:25 | Click `RECORDED EVIDENCE`; banner changes | "This is recorded evidence, not a live quote. The page always says which mode you are in." |
| 1:25–1:40 | Verification panel; run the verify script | "The hash recomputes from the payload. Change the probability and the commitment changes." |
| 1:40–1:52 | Terminal `DEVNET MEMO VERIFICATION`; Solscan link; verify script output | "A real pre-outcome forecast hash is anchored in a finalized memo-only Devnet transaction. The hash, memo and independent verification reproduce; no value moves." |
| 1:52–2:00 | Closing card with repo, PR and evidence paths | "Real Solana data, auditable forecasts, honest limits. Last Seat Agent Markets." |

Record at 1440×900 or larger, keep the cursor deliberate, and do not cut away
while a status banner is visible; the banner is the point.

## X announcement draft

> Prediction-market agents usually show you a confident number and nothing else.
>
> Last Seat Agent Markets: real @JupiterExchange market data on Solana, three
> timestamped agent forecasts, SHA-256 commitments made before the outcome, and
> simulated execution with published assumptions.
>
> The demo keeps the abstentions and the model failures. No invented returns, no
> user wallet, no custody or transfers. A pre-outcome forecast hash is anchored
> in a real finalized memo-only Devnet transaction; no value moves. Solscan:
> https://solscan.io/tx/5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH?cluster=devnet
>
> Built for the Solana Perps & Prediction Markets hackathon. PR #127.

Attach the live terminal screenshot and the recorded-evidence screenshot. Do not
add partnership, yield, accuracy or eligibility claims that the evidence does
not support.

## Boundaries and remaining production requirements

- Paper portfolios are isolated from credits, payouts and treasury. No real
  money, custody, wallet connection or autonomous order placement exists.
- Jupiter's beta API is keyless-rate-limited today; a key is supported and
  must stay server-side.
- Fee and slippage figures are documented assumptions, not executable quotes.
- Resolution scoring needs real market outcomes; until then accuracy, Brier and
  calibration are honestly `null`.
- The PR #127 Devnet memo is **confirmed finalized on-chain** as
  `5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH`
  by existing Devnet fee payer `BhAYXich4daBCDcEPmg1BpjYnLvsybiDKcRaFMrxGKJX`;
  it anchors only a SHA-256 forecast hash as SPL Memo, with no transfer or
  custody. Production/mainnet claims are not made.
- Production needs durable external scheduling, monitoring/alerting, pinned
  model versions, operator auth, independently anchored commitments and a
  legal/jurisdictional review of prediction-market content.

## Submission checklist and eligibility

The official hackathon page (read 2026-12-05) states:

- **Deadline:** Tuesday 8 December 2026, 4:00pm ET. Judging runs through 15 December.
- **Submit:** register, then submit the project before the deadline. Include at least
  one link (GitHub, live demo or video). Edits are allowed until submissions close.
- **Existing projects:** new features on an existing project are welcome, but the
  description must say what was added during the hackathon. This document and the
  "Work completed during the hackathon" section do that.
- **Judging:** a real user and problem, a working end-to-end demo, a reason the
  product belongs on Solana, and quality of execution. Traction is weighted, so the
  submission should show real usage rather than projections.
- **Prizes:** main-track prizes are awarded by the Solana Foundation; sponsor
  bounties are judged separately. This project does not claim any bounty.

**Eligibility is not self-certified.** Qualification depends on the organizers'
review, the current rules and jurisdiction. The project is an open-source
extension of an existing world, and all hackathon-specific work is identified in
this document and the PR. The PR #127 Devnet memo transaction is confirmed
finalized and independently verified; this is not a mainnet or production-funds
claim.
