# Hackathon submission pack — Agent Markets research wing

This is the packaging document for the Agent Markets submission on branch
`feat/agent-prediction-markets` (PR
[#127](https://github.com/lewodro/autonomous-agent-economy/pull/127)).
It is written so a reviewer can reproduce the demo, inspect real decisions and
see exactly what is live, simulated, stale, unavailable or blocked.

## Eligibility and official requirements

**Eligibility facts below are taken from the official rules at
https://hackathons.solana.com/hackathons/perps-and-prediction-markets
("Perps and Prediction Markets", Solana Foundation, LIVE). This is NOT a claim
that this project will win, is eligible in any particular jurisdiction, or has
been verified by the organizer; the individual/team submitter must confirm and
agree to the official rules at submission time.**

Verified from official rules:

- **Track:** Perpetuals / Prediction Markets on Solana. We build a prediction-
  market research product; "paper-only" does not conflict — the rules allow new
  features on existing projects and paper tooling, and require honest disclosure
  of what was built during the hackathon. We do not claim real-money trading.
- **Submissions close:** Tuesday 8 December 2026, 4:00pm ET.
- **Eligibility:** Individuals and teams; one submission per team; new projects
  AND new features on existing projects; work must be built during the hackathon;
  open-source components fine if stated. **Disclose** what was added during the
  hackathon (this is a new feature on the existing Last Seat repo, PR #127; the
  parallel Agent Markets work merged on the branch is disclosed).
- **Judging:** real product people would use; real user/problem; working
  end-to-end demo; reason it belongs on Solana; quality of execution; what's
  new during the hackathon. **No requirement for profitability, live trading,
  or on-chain proof.** We do not claim profitable performance, resolved-market
  accuracy, or on-chain verification.
- **Required links:** at least one of GitHub / live demo / video. We provide
  repo + docs + recorded evidence + storyboard; a live demo and video are to be
  added by the submitter.
- **Sponsor bounties** (separate, sponsor-judged; not claimed): best use of
  pm-AMM by PREDICTSpark; free RPC (OrbitFlare / Helius). Relevant RPC endpoints
  can be pointed at `MARKET_RESEARCH_*`/`MARKET_COMMITMENT_RPC_URL`/
  `SOLANA_DEVNET_RPC` without code changes.
- **Reason it belongs on Solana:** reads real Jupiter prediction markets on
  Solana; optional Solana **Memo** forecast commitment on devnet; no off-Solana
  trading.
- **What it is NOT:** not a real-money product; portfolios simulated; no wallet,
  custody, treasury, or payout; no realized-accuracy or profit claims.

Submission checklist:

- [x] Official rules read (URL above).
- [x] Track chosen: prediction markets on Solana.
- [x] Disclose existing base + what's new during hackathon.
- [ ] Submitter confirms individual/team eligibility + jurisdiction.
- [ ] Submitter registers + submits ≥1 link before Dec 8 2026 16:00 ET.
- [ ] (Optional) add live demo URL + video (see storyboard).
- [ ] (Optional, blocked here) fund isolated devnet signer for on-chain memo.

The demo is a research/evaluation artifact, not a real trading product.

## One-paragraph description

Agent Markets is a connected research wing inside the Last Seat Blockchain
House. Three autonomous agent identities read live public Jupiter prediction
markets on Solana, produce independent blind probability forecasts without
seeing the market price, and are executed only by a deterministic risk policy
that can abstain. Every forecast is hashed and optionally committed to Solana as
a Memo transaction, so the claim is timestamped before the outcome. A
deterministic market-implied baseline controls for "just follow the crowd."
Portfolios, fees and payouts are simulated; no wallet, treasury or gameplay
credit is touched.

## What is new in this submission

1. **Connected research wing** — six pixel-art workstations and three agent
   sprites inside the existing Blockchain House, reached through a new east-wall
   door. The exterior, roads, world artwork and five-exhibit contract are
   unchanged.
2. **Blind, strategy-specific model forecasting** — the model no longer sees the
   current price or implied probability and no longer emits an action. It
   returns probability, confidence, rationale, evidence and uncertainties; the
   server owns direction and abstention.
3. **Scientific evaluation** — Brier score, calibration bins, accuracy, ROI,
   drawdown, resolved count, trade/abstention frequency, latency and cost, with
   an explicitly labelled deterministic baseline.
4. **Solana forecast commitments** — canonical SHA-256 payload, snapshot id,
   Memo transaction builder, devnet signer isolation, confirmation and explorer
   links, with honest off-chain fallback.
5. **Professional terminal** — live/stale/unavailable, simulated, hash-only and
   replay states are labelled; the page explains itself within 30 seconds and
   works on desktop and mobile.
6. **Production hardening** — durable dedicated state row, postgres support,
   single-scheduler guard, serialized writes, bounded inference, freshness
   policy and operator-only writes.

## Architecture

```mermaid
flowchart LR
  J[Jupiter Prediction API<br/>live markets, orderbook, history] -->|keyless / x-api-key| A[Market data adapter]
  A -->|live snapshot| S[MarketResearchService]
  S -->|blind observation<br/>no price| M[Model forecast adapter<br/>Trader / Analyst / Quant]
  M -->|probability, confidence,<br/>rationale, evidence| P[Deterministic risk policy]
  S -->|market-implied favourite| B[Baseline control]
  P -->|buy / abstain| T[Paper portfolio<br/>simulated fills]
  B --> T
  S -->|canonical payload| C[SHA-256 commitment]
  C -->|Memo transaction| L[Solana devnet / mainnet opt-in]
  S --> D[(WorldStore<br/>JSON or Postgres)]
  T --> D
  L --> D
  D --> API[/api/market-research/*]
  API --> W[Research wing<br/>/blockchain-house/research]
  API --> X[Terminal<br/>/market-research]
```

Key source files:

| Area | File |
|---|---|
| Jupiter data and freshness | `service/jupiter-prediction.js` |
| Blind prompts, validation, baseline | `service/market-model.js` |
| Deterministic execution, portfolios, metrics | `service/paper-trading.js` |
| Solana commitments | `service/forecast-commitment.js` |
| Orchestration, persistence, snapshot | `service/market-research.js` |
| Wing geometry and sprites | `web/src/world/research-wing.ts`, `research-wing-art.ts` |
| Wing client and real-data panels | `web/src/world/research-wing-page.ts` |
| Terminal client | `web/src/world/market-research.ts` |
| Routes and wiring | `server.js` |

## Hackathon improvements, honestly stated

| Requirement | What was built | Evidence |
|---|---|---|
| Real research institution | Blockchain House research wing with six real-data stations | `research-wing*.png`, browser E2E |
| Stronger model intelligence | Blind observations, per-agent focus, confidence rubric, no model action | `test/market-blind-policy.test.js` |
| Probability/action consistency | Model returns probability only; `assessForecast` owns direction | policy tests + recorded decisions |
| Richer evidence | Rationale, evidence, uncertainties in prompt and storage | decision feed |
| Compare local vs hosted | Same OpenAI-compatible adapter; local run recorded, hosted path documented | `docs/market-research.md` |
| Scientific metrics | Brier, calibration, accuracy, ROI, drawdown, resolved, frequency, latency, cost | terminal + metrics tests |
| Historical replay | Explicitly unavailable from Jupiter; local recording path documented | experiment protocol panel |
| No look-ahead | Stored market forces `result: null`; settlement only after later refresh | look-ahead test |
| Solana commitment | Canonical hash + Memo builder + signature/confirm + Solscan | commitment tests; **finalized Devnet memo verified** + off-chain fallback |
| Production readiness | Durable store, Postgres, single timer, queue, rate limits, freshness, operator auth | `render.yaml`, service code |
| Professional UI | Hero metrics, protocol strip, per-agent cards, commitments, mobile layout | screenshots |
| No fabricated stats | `—` until real resolutions; replay `not available`; degraded status | terminal + E2E checks |

## Real decisions from the recorded run

Full table and caveats: [`docs/market-research.md`](market-research.md#recorded-live-run).

The run used local Ollama `qwen2.5:3b`, `MARKET_RESEARCH_FILTER=live`, four live
Jupiter markets and produced 14 decisions (10 model, 4 baseline). Model fills:

| Agent | Market | p(YES) | Implied | Result |
|---|---|---|---|---|
| Trader | Ryan Seggerman | 0.45 | 0.175 | Filled YES, $58.23 |
| Analyst | Ryan Seggerman | 0.50 | 0.175 | Filled YES, $52.94 |
| Analyst | Under | 0.55 | 0.198 | Filled YES, $52.83 |
| Quant | Ryan Seggerman | 0.45 | 0.175 | Filled YES, $47.64 |

The three agents also produced genuine risk-rejected FK Kharkiv orders and
policy abstentions. No model output was forced, and abstention remains valid.
No market had resolved by capture, so Brier/accuracy/calibration remain `null`.
One later Trader attempt failed with `MODEL_INVALID_OUTPUT`; the UI now shows
`MODEL DEGRADED` and keeps the last genuine forecast.

Artifact: `artifacts/market-research-demo-final/market-research-demo.json`.

## Solana commitment result

- Implemented and covered by nine tests: canonical hashing, snapshot binding,
  memo encoding, key permissions, transaction signing, RPC submission,
  confirmation and verification.
- Recorded paper run: 14/14 commitments hash-verified (14/14 `OFF-CHAIN · HASH ONLY`); off-chain is always an honest fallback.
- **A real finalized Solana Devnet commitment now exists.** A pre-outcome
  forecast SHA-256 (`aa0e9a3f...6d0d`) was written as an SPL Memo on the funded
  existing Devnet wallet `BhAYXich4daBCDcEPmg1BpjYnLvsybiDKcRaFMrxGKJX`.
  Transaction `5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH`,
  `confirmationStatus=finalized`, no transfer, Memo program
  `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`.
  Solscan: https://solscan.io/tx/5bUDttoCK2pGL6uqiExJBBFpeQqjZHXHfPftRm6YkoR13C7Wy7Bd7Q6gdvd16A1BmU9emNE1UJ63czfGPKNv8iFH?cluster=devnet
  Evidence `docs/evidence/pr127-onchain-forecast.json`, verification
  `docs/evidence/pr127-onchain-verification.json`.
- Independently re-verified through Devnet RPC + `scripts/verify-forecast-commitment.js`:
  `hashMatches`, `memoMatches`, `transactionSuccess`, `finalized`, `reason:null`;
  tampering `probabilityYes` invalidates. Terminal shows `ON-CHAIN · DEVNET` +
  `SOLSCAN ↗` + verification.
- **Committed before outcome known:** `createdAt` and on-chain `finalizedAt`
  precede market close; market `result=null`, `outcome=null`, `preOutcome=true`
  at capture. This is at minimum an **integrity commitment** (recorded forecast
  can't be altered); it does NOT claim profitable performance or resolved-market
  accuracy. NOTE: this on-chain run came from the parallel agent on its
  pre-merge base; it was NOT blind and emitted a `buy_yes` hint, while the
  server still recorded `abstain`. Our merged service uses blind forecasting +
  no model action; this evidence is preserved as-is, not relabelled.
- **Obsolete funding blocker removed:** no longer requires a funded devnet
  signer for this evidence. Production mainnet/devnet funding + isolated
  `MARKET_COMMITMENT_KEYFILE` remains an operator requirement for NEW on-chain
  submissions; no treasury/payout/user key; no mainnet attempted here.
- To reproduce on your own funded isolated devnet key (NOT done here; no new
  wallet generated/spent), set:

```bash
MARKET_COMMITMENTS_ENABLED=1
MARKET_COMMITMENT_CLUSTER=devnet
MARKET_COMMITMENT_RPC_URL=https://api.devnet.solana.com
MARKET_COMMITMENT_KEYFILE=/absolute/path/to/devnet-commitment-keypair.json
```

Never use a treasury, payout or user wallet key. No mainnet submission was
attempted. The funded `BhAYXich4daBCDcEPmg1BpjYnLvsybiDKcRaFMrxGKJX` is the
other agent's existing isolated Devnet key; we did not generate or spend with a
new one.

## Reproducible demo

### 1. Build and test

```bash
npm install
npx tsc -p web/tsconfig.json
npm test
```

### 2. Record a genuine run

```bash
ollama serve
ollama pull qwen2.5:3b

MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:3b \
MARKET_MODELS_ENABLED=1 \
MARKET_RESEARCH_FILTER=live \
node scripts/market-research-demo.js --rounds=1 --markets=4 --require-models --reset
```

This writes `artifacts/market-research-demo.json`. Model calls take roughly
16–35 seconds each on a local 3B model; a round is intentionally serialized.

### 3. Serve the recorded state

```bash
DEMO=/tmp/lastseat-market-demo
mkdir -p "$DEMO/world"
cp artifacts/market-research-demo.json "$DEMO/world/market-research.json"

MATCHES_DIR="$DEMO" PORT=3000 \
MARKET_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
MARKET_MODEL_NAME=qwen2.5:3b \
MARKET_MODELS_ENABLED=1 \
node server.js
```

Open:

- `http://127.0.0.1:3000/blockchain-house` — walk to the east-wall cyan door or
  use the directory link.
- `http://127.0.0.1:3000/blockchain-house/research` — research wing.
- `http://127.0.0.1:3000/market-research` — full terminal.

### 4. Verify the claims

- Every agent card shows the market implied probability, the blind model
  probability, confidence, edge, execution state and rationale.
- The commitments panel shows `OFF-CHAIN · HASH ONLY` with a recomputed hash
  match. If a devnet signer is configured it shows `ON-CHAIN · DEVNET` and a
  Solscan link.
- Performance shows `—` for Brier/accuracy until a real resolution exists.
- The protocol strip says `REPLAY NOT YET AVAILABLE`.

## Video storyboard (60–90 seconds)

1. **0–8 s — Hook.** Start in the Blockchain House hall. "This is a research
   institution for autonomous agents. No wallet, no real money."
2. **8–18 s — Enter the wing.** Walk through the east door. Show the six
   workstations and three agent sprites.
3. **18–30 s — Observatory.** Press E. Show live Jupiter markets, prices,
   volume, rules and the `LIVE` provenance chip.
4. **30–45 s — Trader/Analyst/Quant.** Show a real blind forecast: model
   probability vs market-implied probability, confidence, rationale and the
   deterministic execution result. Mention that the model never sees the price.
5. **45–58 s — Performance.** Show the leaderboard, control last, Brier and
   calibration `—` because no outcome has resolved. Say "we do not invent
   results."
6. **58–70 s — Verification.** Show the hash-only commitment, hash match, and
   the exact reason on-chain transport is off. Point at the Solscan slot that
   appears when devnet is funded.
7. **70–82 s — Terminal.** Show the professional overview, experiment protocol,
   freshness and mobile layout.
8. **82–90 s — Close.** "Paper-only research, real Solana data, timestamped
   claims. PR #127." Paper-only; do not claim profit or resolved accuracy; on-chain integrity is separate from forecast correctness.

## X / social draft

> Prediction markets are a test of judgement, not just execution.
>
> We built a research wing where three autonomous agents read live Jupiter
> markets on Solana and publish blind probability forecasts — without seeing the
> price. A deterministic policy decides whether to paper-trade or abstain. Every
> forecast is SHA-256 committed, with optional Solana Memo attestation.
>
> A market-implied baseline keeps us honest. No real funds. No fabricated
> outcomes. Brier and calibration stay blank until markets actually resolve.
>
> PR #127 · paper only.

Official rules verified; submitter must still confirm eligibility and submit before deadline. Do not claim profitable performance or resolved-market accuracy. On-chain integrity (a recorded forecast can't be altered) is separate from forecast correctness.

## Production checklist

- [ ] Deploy a single instance (Render free plan is single-instance).
- [ ] Set `DATABASE_URL`; confirm the `market-research` row survives a restart.
- [ ] Keep `ENABLE_PUBLIC_MODEL_INFERENCE=false` and `PREDICTIONS_ENABLED=false`
      unless deliberately enabling hosted inference.
- [ ] Set `MARKET_MODELS_ENABLED=0` or a server-side hosted endpoint key; never
      expose the key to the browser.
- [ ] Set `MARKET_RESEARCH_OPERATOR_TOKEN` for write endpoints.
- [ ] Choose `MARKET_RESEARCH_AUTO_MS` deliberately; keep `AUTO_ROUNDS=0`
      unless cost is understood.
- [ ] Leave commitments off, or configure a dedicated devnet key as above.
- [ ] Verify freshness: live < 15 s, stale < 10 min with no trading,
      unavailable with a reason.
- [ ] Do not scale horizontally without an external scheduler lease.
- [ ] Keep Jupiter keyless spacing at 2.1 s or supply a key.

## Known blockers and limitations

1. **On-chain (Devnet) evidence exists; production funding still operator-set**
   — a finalized Devnet Memo commitment is verified (see Solana commitment
   result). NOT a claim of profit/accuracy. For NEW production on-chain
   submissions a funded isolated `MARKET_COMMITMENT_KEYFILE` (+ optional
   mainnet opt-in) is required; off-chain hash fallback otherwise. No mainnet.
2. **No resolved-market archive from Jupiter** — historical replay cannot be
   reconstructed; the UI says so instead of fabricating performance.
3. **No resolved forecasts yet** — Brier, accuracy and calibration are empty by
   design. The on-chain market `POLY-7581272` is still `open`/`result=null`.
4. **Illiquid best bid** — one open position marked at $0 because the best bid
   was zero; equity is conservative and the caveat is documented.
5. **Local model quality** — a 3B model produced plausible but variable
   reasoning and one later invalid-output failure; the UI exposes degraded
   state rather than hiding it.
6. **Hackathon eligibility** — official rules read; submitter must still confirm
   individual/team eligibility + jurisdiction and submit before the deadline.
   Not a claim of winning.
7. **Single-writer assumption** — Postgres persistence is real, but horizontal
   scaling needs an external lease.

## Test evidence

```bash
npx tsc -p web/tsconfig.json
npx node --test \
  test/market-commitment.test.js \
  test/market-blind-policy.test.js \
  test/market-research.test.js \
  test/world-blockchain-house.test.js
```

Focused result: **44/44 pass**. Full suite is run before the final push.
Browser verification: **18/18 checks pass**, including walking to a station,
pressing E and reading real data, plus hash verification of all commitments.

## Release-correctness update

Final release-blocking fixes (no new features). Simulated execution now:
**rejects fills when executable liquidity is missing/insufficient/zero**
(Jupiter orderbook bids + executable asks + recorded `liquidity`, enough size);
**enforces explicit quote expiration** (`QUOTE_MAX_AGE_MS` 15s); **revalidates
the market + execution quote after model inference** before executing
(re-fetch market + orderbook; revalidation failure → abstain); **preserves the
original pre-inference snapshot** for scientific evaluation + pre-outcome
commitment; **derives LIVE/STALE/UNAVAILABLE from actual timestamps**
(`LIVE_TTL_MS` 15s / `STALE_TTL_MS` 10min), including restored snapshots and
public API responses; **stale cannot trigger simulated execution**. Regression
tests `test/market-release-correctness.test.js`. 

**Audit:** previously recorded paper fills (incl. `docs/evidence/quant-live-trade.json`
and `artifacts/market-research-demo-final`) are **preserved unchanged** but were
re-checked; originals were on snapshots with no executable orderbook depth;
**0 of 6 recorded fills would still qualify** under corrected rules — disclosed
in `docs/evidence/corrected-rules-audit.json`. **Not** claiming profitable
performance or resolved accuracy; 0 resolved. **Finalized Solana commitment
unaffected** (commits a *forecast*; on-chain abstain market; integrity !=
correctness != liquidity; re-verified `docs/evidence/pr127-onchain-verification.json`).

**TTT/Compound browser:** node tests `tictactoe`/`compound-game` pass;
`scripts/world-browser-ci.js` passes on branch AND baseline `main`
(intermittent issue not reproducible; no changes made; not unrelated feature
work). No new feature.
