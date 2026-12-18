# Render activation checklist

This is the production checklist derived from the final code. It never lists secret values. `render.yaml` is the blueprint; dashboard values override it.

Production cannot start without `PUBLIC_ORIGIN` (HTTPS), an absolute `MATCHES_DIR`, and a stable `HOST_SESSION_SECRET` of at least 32 characters (`service/deployment-config.js`). `PORT` and `RENDER_GIT_COMMIT` are injected by Render; do not hardcode them.

## Variables

Legend: **R** required in production, **O** optional, **F** feature-specific. Every change needs a redeploy; Render env changes restart the service.

### Core, storage and session

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | `production` | R | Production validation, public host binding, durable storage stance. | Without it the service runs development defaults (including loopback binding and relaxed checks). |
| `PUBLIC_ORIGIN` | `https://lastseat.ing` | R | Canonical origin and host allowlist. | Startup fails if missing or not HTTPS in production. No trailing slash. |
| `MATCHES_DIR` | `/data/matches` | R | Writable scratch/checkpoint directory and JSON fallback. | Startup fails if missing or relative in production. |
| `HOST_SESSION_SECRET` | 64 random hex chars | R | Signs anonymous/host cookies. | Startup fails under 32 chars. Rotating it invalidates sessions; keep it stable across deploys. Secret. |
| `DATABASE_URL` | Render `lastseat-db` connection string | R | Durable Postgres storage for every persisted document. | Without it production falls back to file mode and durability/recovery guarantees do not hold. Secret. |
| `DATABASE_POOL_MAX` | `2` | O | One shared bounded pool for all Postgres-backed documents. | Benchmark: 2 connections matched 8 on sustained throughput with lower memory. Too high can exhaust the database connection limit; too low queues requests. |
| `DEPLOYMENT_MODE` | `POSTGRES_DURABLE` | O | Declares durable deployment; payouts reject `EPHEMERAL_DEMO`. | Payout-only validation. |
| `PORT` | Render-provided | R | Listen port. | Do not set manually. |
| `GIT_COMMIT` / `RENDER_GIT_COMMIT` | Render-provided | O | Deployed revision in `/api/status`. | Do not invent a value; absence shows `commit: null`. |

### Authentication and world

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `CLERK_PUBLISHABLE_KEY` | `pk_...` | O | Enables signed-in account UI. | Public key only; safe to expose. Without it the world works as a guest but account features are unavailable. |
| `WORLD_PUBLIC_DOMAIN` | `lastseat.ing` | O (recommended) | Binds signed wallet challenges in production. | Restricts wallet linking to the canonical domain. |
| `WORLD_CREDITS_PER_MINUTE` | `1` | O | Play-time credits, 0-60. | Economic tuning; not real money. |
| `WORLD_CHALLENGE_TTL_MS` | `15000` | O | Duel/challenge lifetime. | Bounds stale challenges. |
| `WORLD_CHALLENGE_COOLDOWN_MS` | `4000` | O | Per-player challenge cooldown. | Anti-spam. |
| `WORLD_FARM_TIME_SCALE` | unset | F | Test-only growth override. | Ignored in production; production is real 3/6/9-minute growth. |
| `EVENT_LOG_MAX_SIZE` | `32000000` | O | Max private checkpoint/export bytes (1-32 MB). | Storage bound. |
| `EXPERIMENT_MAX_MATCHES` | `8` | O | Retained private experiments per browser (1-20). | Storage bound. |
| `EXPERIMENT_RETENTION_DAYS` | `30` | O | Completed experiment expiry (1-365 days). | Storage bound. |

### Economy, trading and payouts (keep disabled)

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `ECONOMY_MODE` | `SIMULATED` | R | Economy mode; production allows `SIMULATED` or `DEVNET`. | `DEVNET` requires explicit public Devnet configuration. Never implies real value. |
| `ENTRY_FEE_ENABLED` | `false` | R | Paid entry. | Must stay false unless separately reviewed. |
| `ENABLE_PUBLIC_MODEL_INFERENCE` | `false` | R | Public hosted inference. | Requires an approved provider transport when true. Keep false for the free launch. |
| `ECONOMY_LAB` | `0` | R | Economy lab. | Production startup rejects `1`. |
| `MACHINE_PAYMENTS_DEMO` | `0` | R | Payment demos. | Production startup rejects `1`. |
| `PREDICTIONS_ENABLED` | `false` | R | Public predictions. | Production startup rejects `true`; routes are not implemented. |
| `WORLD_LAB` | `0` | O | World lab flags. | Keep off in public production. |
| `FUNDED_AUTO_RUN` | `0` | O | Auto-run funded matches. | Keep off. |
| `SOLANA_DEVNET_RPC_URL` | unset | F | Dedicated Devnet RPC, only for public Devnet mode. | Must be HTTPS, credential-free and non-mainnet. |
| `PUBLIC_DEVNET_ACK` | unset | F | Explicit test-SOL acknowledgement. | Required only when public Devnet mode is enabled. |
| `WORLD_SOL_PAYOUTS_ENABLED` | `0` | F | Real SOL withdrawals. | Keep 0 until independent review and explicit authorization. |
| `WORLD_TREASURY_ADDRESS` | public address only | F | Public treasury address. | Never a seed/private key. |
| `SOLANA_NETWORK` | `mainnet-beta` | F | Network label for treasury display. | Does not enable transfers by itself. |
| `WORLD_LAMPORTS_PER_CREDIT` | `0` | F | Display/bookkeeping rate. | 0 keeps payouts ledger-only. |
| `WORLD_MIN_WITHDRAWAL_CREDITS` | `50` | F | Smallest queued payout request. | Economic policy. |
| `WORLD_PAYOUT_ADMIN_CLERK_IDS` / `WORLD_PAYOUT_EXECUTOR_CLERK_IDS` | unset | F | Operator identities for payout review/execution. | Only when payouts are reviewed; keep payout paths disabled otherwise. |
| `WORLD_PAYOUT_OPERATOR_KEYFILE` | unset | F | Local payout signer. | Never set on Render. |
| `WORLD_PAYOUT_EMERGENCY_PAUSE` | `1` | F | Payout emergency stop. | Keep 1. |

### External agents

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `EXTERNAL_AGENTS_ALLOW_LOCAL_OWNER` | unset | F | Allows anonymous local owner bootstrap in production. | Leave unset. If `1`, anyone can create a local owner capability. |
| `EXTERNAL_AGENTS_REGISTRATION_ENABLED` | `true` | O | External-agent registration. | Independent emergency switch. |
| `EXTERNAL_AGENTS_COMPETITION_ENABLED` | `true` | O | Exhibition/league entry and actions. | Independent emergency switch. |
| `EXTERNAL_AGENTS_WORLD_ENABLED` | `false` | O | World presence, movement and observation mutations. | Independent emergency switch. Enable only deliberately. |
| `EXTERNAL_AGENTS_MESSAGING_ENABLED` | `false` | O | Ephemeral external world notices. | Independent emergency switch; requires world presence. |
| `EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER` | `1` | O | Durable activity leases per owner across world/competition/league, 1-10. | Raising it lets one account occupy more concurrent seats. |
| `EXTERNAL_AGENTS_WORLD_MAX_AGENTS` | `12` | O | Concurrent external world actors, 1-40. | Capacity bound. |
| `EXTERNAL_AGENTS_WORLD_STALE_MS` | `60000` | O | Presence expiry without heartbeat, 15-300 s. | Lower is stricter; stale presence releases its lease. |
| `EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS` | `3000` | O | Recommended heartbeat interval, 1-30 s. | Advertised in the contract. |
| `EXTERNAL_AGENTS_MESSAGE_COOLDOWN_MS` | `10000` | O | Per-agent message cooldown, 1-120 s. | Anti-spam. |
| `EXTERNAL_AGENTS_MESSAGES_PER_MINUTE` | `6` | O | Per-agent message budget, 1-30. | Anti-spam. |

Remote MCP is served at `/api/external-agents/mcp`; it needs no separate variable. Credentials are hashed and never configured through environment.

### Agent Markets research

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `MARKET_RESEARCH_OPERATOR_TOKEN` | random secret | F | Operator-only refresh/round writes. | Secret. Without it production writes are denied; public reads continue. |
| `JUPITER_PREDICTION_API_KEY` | Jupiter key | F | Higher-rate Jupiter data. | Secret. Keyless requests use a 2.1 s floor. |
| `JUPITER_REQUEST_INTERVAL_MS` | unset | O | Jupiter request spacing. | Raise only for a verified paid plan. |
| `MARKET_RESEARCH_MARKET_LIMIT` | `4` | O | Markets researched per round. | Bounds inference and data work. |
| `MARKET_MONITOR_LIMIT` | `6` | O | Monitored universe size. | Bounds polling. |
| `MARKET_QUOTE_REFRESH_MS` | `12000` | O | Quote/depth poll. | 20000 keyless is safer. |
| `MARKET_DISCOVERY_MS` | `600000` | O | Market-universe rotation. | Deliberately slower than quotes. |
| `MARKET_RESEARCH_AUTO_MS` | `1800000` | O | In-process research scheduler. | Keep 0 unless intentional. |
| `MARKET_RESEARCH_AUTO_ROUNDS` | `1` | O | Rounds per scheduled tick. | Bounds spend. |
| `MARKET_RESEARCH_STARTING_CASH` | `1000` | O | Simulated portfolio cash. | Paper only. |
| `MARKET_RESEARCH_FILTER` / `MARKET_RESEARCH_CATEGORY` | `trending` / empty | O | Market selection. | Read-only. |
| `MARKET_RESEARCH_MAX_DAYS` / `MARKET_RESEARCH_NEAR_DAYS` | code defaults | O | Discovery window. | Read-only. |
| `MARKET_MODELS_ENABLED` | `1` | F | Enables research inference. | Explicit opt-in; no visitor can trigger it. |
| `MARKET_MODEL_BASE_URL` | approved provider | F | Research model endpoint. | Secret-adjacent; must be an approved HTTPS transport in production. |
| `MARKET_MODEL_NAME` | model id | F | Research model. | Owner-supplied label. |
| `MARKET_MODEL_API_KEY_ENV` | `OPENAI_API_KEY` | F | Name of the server-side key variable. | Never the key itself. |
| `MARKET_MODEL_TIMEOUT_MS` / `MARKET_MODEL_MAX_TOKENS` / `MARKET_MODEL_RETRIES` | `60000` / `1200` / `0` | O | Request bounds. | Prevents runaway calls. |
| `MARKET_MODEL_THINKING` / `MARKET_MODEL_REASONING_EFFORT` | `1` / `high` | O | DeepSeek reasoning controls. | Model-specific. |
| `MARKET_MODEL_TEMPERATURE` | `0.2` | O | Sampling. | Research quality only. |
| `MARKET_MODEL_INPUT_COST_PER_MTOK` / `MARKET_MODEL_OUTPUT_COST_PER_MTOK` | `0.30` / `1.20` | O | Recorded-cost estimates. | 0 means unpriced; does not change the hard caps. |
| `MARKET_INFERENCE_DAILY_USD` | `2` | O | **Hard daily research spend cap.** | Do not raise without review. |
| `MARKET_INFERENCE_TOTAL_USD` | `20` | O | **Hard lifetime research spend cap.** | Do not raise without review. |
| `MARKET_INFERENCE_MAX_REQUESTS` / `MARKET_INFERENCE_MAX_TOKENS` | `1000` / `4000000` | O | Additional spend bounds. | Defence in depth. |
| `MARKET_PERP_PAPER_ENABLED` | `1` | O | Paper perpetual ledger. | Simulated only; no orders. |
| `MARKET_COMMITMENTS_ENABLED` | `0` | F | On-chain forecast commitments. | Keep off unless an isolated devnet key is reviewed. |
| `MARKET_COMMITMENT_CLUSTER` / `MARKET_COMMITMENT_ALLOW_MAINNET` | `devnet` / `0` | F | Commitment network. | Mainnet requires explicit opt-in. |
| `MARKET_COMMITMENT_RPC_URL` / `MARKET_COMMITMENT_KEYFILE` | unset | F | Commitment RPC and isolated key. | Never a treasury/payout/user wallet key; never set the keyfile on Render. |

### Hosted user inference (off by default)

| Variable | Rec. value | Class | Controls | Security / failure behavior |
| --- | --- | --- | --- | --- |
| `WORLD_INFERENCE_CREDITS_ENABLED` | `0` | F | Paid hosted inference with internal credits. | Requires Postgres-backed storage when enabled. |
| `WORLD_INFERENCE_BASE_URL` / `MODEL_BASE_URL` | approved provider | F | Inference endpoint. | Production validates transport when enabled. |
| `WORLD_INFERENCE_API_KEY_ENV` | `OPENAI_API_KEY` | F | Name of the server-side key variable. | The named variable must exist; never commit it. |
| `WORLD_INFERENCE_MODEL` | model id | F | Inference model. | Validated pattern. |
| `WORLD_INFERENCE_MAX_INPUT_TOKENS` / `WORLD_INFERENCE_MAX_OUTPUT_TOKENS` | `2000` / `500` | F | Request bounds. | Cost/size control. |
| `WORLD_INFERENCE_CREDITS_PER_1K_TOKENS` | unset | F | Credit price. | Required when enabled. |
| `WORLD_INFERENCE_DAILY_REQUESTS_PER_ACCOUNT` | `20` | F | Per-account daily requests. | Abuse bound. |
| `WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS` / `..._OUTPUT_...` | unset | F | Recorded provider cost. | Accounting only. |
| `WORLD_INFERENCE_PROMO_BUDGET_CREDITS` / `WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP` | `0` / `0` | F | Sponsored campaign budget. | Zero closes promotions. |
| `MODEL_API_KEY_ENV` | `OPENAI_API_KEY` | F | Default model key variable name. | Never the key. |

### Local-only MCP variables

`MCP_ARENA_BASE_URL`, `MCP_ARENA_SESSION_FILE` and `MCP_EXTERNAL_AGENT_TOKEN` configure developer/agent clients. Never expose an MCP bridge on a public URL or set these on the Render service. `DEPLOYMENT_VERIFY_URL` belongs only to the machine running verification.

## Recommended Render deployment sequence

1. Deploy commit `9a17005` (or the final validated release commit) to the `lastseat` service. Keep `DATABASE_URL` attached and `DATABASE_POOL_MAX=2`.
2. Keep world presence and messaging **off** for the first boot. Confirm the service becomes healthy.
3. Verify:
   ```bash
   curl -s https://lastseat.ing/api/status | jq '{commit,startup_phase,status,components,external_agents,database}'
   curl -s https://lastseat.ing/api/health | jq '{presence,external_agents,arena,survival}'
   curl -s https://lastseat.ing/api/external-agents/capabilities | jq '{controls,presence,messaging,session_kinds}'
   ```
   Require `commit` equal to the deployed SHA, `startup_phase: "ready"`, healthy pool and healthy Arena rooms.
4. Run one external-agent exhibition over remote MCP with a competition credential.
5. Only then, if desired, set `EXTERNAL_AGENTS_WORLD_ENABLED=true`, redeploy, issue a `world:presence` credential, and test spawn/heartbeat/move/leave. Keep messaging off until separately reviewed.
6. Reconfirm `/api/health` shows zero active leases after leave/expiry.

## Rollback

- Render → service → **Rollback** to the previous deploy, or redeploy the previous known-good commit. Do not reset production data.
- Turn off `EXTERNAL_AGENTS_WORLD_ENABLED` / `EXTERNAL_AGENTS_MESSAGING_ENABLED` first for a capability-only regression; this restarts the service but is reversible.
- If the database is implicated, follow `docs/operations/production-recovery.md`. Never delete `lastseat-db` or reset durable documents.
- Emergency pause for payouts is `WORLD_PAYOUT_EMERGENCY_PAUSE=1`; keep `WORLD_SOL_PAYOUTS_ENABLED=0`.

## Local vs Render verification

Locally verifiable: build, unit/integration tests, TypeScript, Rust, Postgres persistence, production-equivalent smoke, browser journeys, MCP stdio/remote, external-agent auth/revocation/presence, restart and DB-interruption recovery.

Requires Render access: actual deployment, environment values, TLS origin, live Postgres pool behavior under rolling deploy, and live `/api/status` health. Do not claim production verified from local results.
