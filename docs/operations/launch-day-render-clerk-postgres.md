# Launch day: Render, Clerk and PostgreSQL

This is the operator sequence to put the integrated Last Seat build on `lastseat.ing` with working Google accounts, guest play and durable storage. Payouts, mainnet wagering and real-money features stay disabled.

## 1. Render web service and database

The live service was observed returning `503 Service Suspended` with `x-render-routing: suspend-by-user`. That is a Render service state, not an application error.

1. Open Render → **lastseat** → Settings/Events. **Un-suspend or resume** the service (or re-create it from `render.yaml` if the old service cannot be resumed). Confirm **lastseat-db** is available in the same region.
2. The blueprint uses `plan: free` (0.1 CPU / 512 MB) for the web service and a free database entry. For an X launch with concurrent visitors, switch the **web service** to a paid always-on instance so it does not sleep and has more than 0.1 CPU. Keep one instance; do not scale horizontally. Keep the database on the measured small plan with `DATABASE_POOL_MAX=2` (10-minute soak peaked ~63.5 MB anonymous memory).
3. Connect the repository to the service and confirm the deploy branch/commit once the integration PR is merged to `main`. The Docker build runs `npm run build` and includes `mcp/`, `post/` and the landing assets.
4. Confirm these environment variables on the **web** service (dashboard values override `render.yaml`):

   ```text
   NODE_ENV=production
   DATABASE_URL=<Render Postgres internal URL>
   DATABASE_POOL_MAX=2
   DEPLOYMENT_MODE=POSTGRES_DURABLE
   MATCHES_DIR=/data/matches
   PUBLIC_ORIGIN=https://lastseat.ing
   WORLD_PUBLIC_DOMAIN=lastseat.ing
   HOST_SESSION_SECRET=<random, stable, 32+ chars>
   CLERK_PUBLISHABLE_KEY=pk_live_...        # required for Google sign-in
   WORLD_SOL_PAYOUTS_ENABLED=0
   WORLD_LAMPORTS_PER_CREDIT=0
   ENTRY_FEE_ENABLED=false
   ENABLE_PUBLIC_MODEL_INFERENCE=false
   EXTERNAL_AGENTS_REGISTRATION_ENABLED=true
   EXTERNAL_AGENTS_COMPETITION_ENABLED=true
   EXTERNAL_AGENTS_WORLD_ENABLED=true       # only if agents should walk the public world
   EXTERNAL_AGENTS_GAMEPLAY_ENABLED=true    # only if agents should gather / enter caves / trade
   EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER=1
   EXTERNAL_AGENTS_WORLD_MAX_AGENTS=12
   # keep existing model/market/treasury secrets as configured
   ```

   `EXTERNAL_AGENTS_GAMEPLAY_ENABLED` defaults to `false` and is not in `render.yaml`; add it in the dashboard to let external agents play caves. Leave world speed at the default 90 in production (the 2000 value is a local sandbox setting). Keep `WORLD_SOL_PAYOUTS_ENABLED=0`, `MARKET_COMMITMENTS_ENABLED=0`, `MARKET_PERP_PAPER_ENABLED=1` only for paper perps, and the research caps `$2/day` / `$20` total. Never enable real payouts or mainnet commitments for launch.
5. If you use Clerk production with a custom domain, complete the DNS records Clerk shows for `lastseat.ing` (CNAME/verification records alongside the existing Cloudflare/proxied Render records). Do not delete the Render/Cloudflare records that point `lastseat.ing` at the service.
6. Deploy and watch the Render logs for `server_started` and `startup_phase: ready`.

## 2. Clerk and Google sign-in

Last Seat verifies Clerk session JWTs directly against Clerk's public JWKS. It does not call Clerk's Backend API, so `CLERK_SECRET_KEY` is not read by this code. See [`docs/google-auth-production.md`](../google-auth-production.md) for the full guide.

1. Clerk Dashboard → select the Last Seat application → **Create production instance** if one does not exist.
2. **Configure → Domains**: add `lastseat.ing` and complete the DNS records Clerk shows.
3. **Configure → API keys**: copy the production publishable key `/` `pk_live_...` into Render as `CLERK_PUBLISHABLE_KEY`. Never put a secret key in browser code.
4. **SSO connections → Add connection → Google** for all users; enable sign-up and sign-in. Enable **Use custom credentials**.
5. Copy Clerk's exact **Authorized Redirect URI**. In Google Cloud create/select the Last Seat project, configure the OAuth consent screen with authorized domain `lastseat.ing`, create a **Web application** OAuth client with authorized JavaScript origin `https://lastseat.ing` and that exact redirect URI, then paste the Client ID/Secret into Clerk's custom Google credentials.
6. Move the Google OAuth app from **Testing** to **In production** (and add test users first while testing). Check Clerk Application Logs for `oauth_callback.failed` if sign-in fails.
7. After deploy, open a private window at `https://lastseat.ing/`:
   - the new entry card shows **Continue with Google** enabled and **Continue as guest**;
   - Continue with Google → Clerk → return to `/world` with the account signed in;
   - Continue as guest → `/world` without a second blocking dialog;
   - a guest who later opens **Character / Account → Sign in and link this account** keeps their progress.

If `CLERK_PUBLISHABLE_KEY` is missing or invalid, the landing shows Google disabled with a clear note; guest play still works fully.

## 3. PostgreSQL

1. Render → **lastseat-db** must be available and healthy. Copy its **internal** connection URL into `DATABASE_URL` on the web service (not a public/external URL).
2. Keep `DATABASE_POOL_MAX=2`. The app creates/updates its `world_state` and `durable_state` tables at startup; there is no separate migration step.
3. Confirm backups are enabled for the database and keep the connection URL/credentials out of Git and logs.
4. Local/ops verification after deploy:

   ```sh
   npm run db:diagnose          # with the production DATABASE_URL in a safe shell
   curl -fsS https://lastseat.ing/api/ready
   curl -fsS https://lastseat.ing/api/health
   curl -fsS https://lastseat.ing/api/status
   npm run accept:live         # read-only live acceptance checks
   npm run accept:live -- --expect-commit "$(git rev-parse HEAD)"  # also fail on a stale build
   ```

   `/api/ready` must be 200, `/api/health` must be 200 with `production_storage.mode: postgres`, and `/api/status` must report the deployed commit and `startup_phase: ready`. `test:postgres` (`42/42`) and `smoke:production-equivalent` cover durable persistence, restart recovery and the signed-in beta journey locally.
5. `render.yaml` does not define a persistent disk for `/data/matches`; durable world/account state is in PostgreSQL, while replay files are ephemeral by design in this blueprint. Do not enable a disk unless you are deliberately changing that tradeoff.

## 4. Launch smoke checklist

- [ ] `https://lastseat.ing/` shows the new Aftergrowth landing, not the old pixel arena.
- [ ] OG preview (X/Discord) shows the new 3D card; `/devlog/` loads 120 milestones with current copy.
- [ ] Continue as guest enters `/world` on desktop and mobile; 3D loads where WebGL is available and the overhead map fallback otherwise.
- [ ] Continue with Google creates/signs in a Clerk account and preserves progress across refresh.
- [ ] `/api/ready`, `/api/health`, `/api/status` are healthy and show the expected commit; `/api/world/auth` shows `configured: true`.
- [ ] Cave entry/exit, farm, Arena and external-agent MCP quickstart work on the deployed origin.
- [ ] Keep payouts, real trading, mainnet wagering and hosted public inference off; check `/api/status` and logs after the first traffic spike.


## 5. If Render restarts with "Reached heap limit" (Node OOM)

Symptom in Render logs:

```
FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory
```

The 512 MB web instance gives Node only ~270 MB of heap. When production state (accounts, arena checkpoints, replays, market history) is loaded into memory at startup, that ceiling can be crossed even though the platform has no code error.

1. **Move the web service to the 2 GB RAM plan ($25/month, 1 CPU / 2 GB).** The $7 tier is still 512 MB and has the same ~270 MB heap ceiling. On the 2 GB plan set `NODE_OPTIONS=--max-old-space-size=1536` in Render if you want an explicit ceiling; Node will otherwise pick a larger default from the container memory.
2. After deploy, check logs for the new `process_memory` line emitted at startup and every 30 seconds (`MEMORY_LOG_INTERVAL_MS` overrides the interval). It reports `rss_mb`, `heap_used_mb`, `heap_total_mb`, `heap_limit_mb` and `constrained_memory_mb`, so you can confirm the plan and see whether memory settles or keeps climbing.
3. If memory still climbs after 30–60 seconds on the 2 GB plan, inspect persisted state sizes with the read-only report (Render Shell or an operator terminal with `DATABASE_URL`):

   ```sh
   npm run db:storage-report
   ```

   It prints the largest `world_state` rows and `durable_state` namespaces by stored and uncompressed JSON size. The largest document is usually `world_state/world-farm` or `arena-rooms`; prune historical rows through a reviewed maintenance script rather than deleting live accounts. Do not paste `DATABASE_URL` into logs or tickets.
4. If you must test on the 512 MB instance first, `NODE_OPTIONS=--max-old-space-size=384` may let it boot, but total container memory stays 512 MB and it can still be killed under load; treat it as a temporary diagnostic, not the launch configuration.

To keep the web service reachable while you change plans, stop the crash loop first (Render restarts the instance on every OOM). Nothing in Cloudflare needs changing for an origin heap crash — DNS is a DNS-only CNAME to `lastseat.onrender.com` and Render returns the 502/503 itself.


## 6. Database outages and Render health checks

Render can fail a deploy even when the app started correctly. The usual cause is:

```
database_pool_client_error ... code: Error
database_pool_idle_client_error ...
arena_room_failed ... StorageError ECONNREFUSED
startup_database_recovered ... server_started
server_shutdown_started signal: SIGTERM
```

That sequence means PostgreSQL went unavailable right after boot: `/api/health` (the old Render health-check path) returned 503, so Render killed the otherwise-running instance with SIGTERM and rolled/restarted it. The current `render.yaml` uses:

```text
healthCheckPath: /api/live
```

`/api/live` only proves the Node process is alive (200 while the process is running). `/api/health` and `/api/ready` remain the strict readiness checks and still return **503** when PostgreSQL or a component is unavailable; `/api/status` returns **200 degraded** with details. That lets a deployed instance survive a transient database restart and recover automatically instead of being killed in a loop.

**Existing Render services do not always pick up a Blueprint health-check change automatically.** In Render → **lastseat → Settings → Health Check Path**, set it to **`/api/live`** and save (then redeploy). Keep `/api/health` and `/api/ready` for monitoring and `npm run accept:live`.

### If PostgreSQL is actually restarting or refusing connections

1. Render → **lastseat-db → Events / Logs** — check for OOM / restart / suspended / expired database. The 256 MB / 0.1 CPU database plan can be restarted or OOM under memory pressure; upgrade/recover the database before retrying.
2. Confirm the web service's `DATABASE_URL` is the **internal** connection URL of that database and that the database is in the same region.
3. Keep `DATABASE_POOL_MAX=2`. Do not raise it on the small plan.
4. For a slow database restart, give startup more time:

   ```text
   STARTUP_DB_RETRY_ATTEMPTS=12
   STARTUP_DB_RETRY_BUDGET_MS=120000
   ```

   Startup retries only transient connection errors, logs `startup_database_retry` / `startup_database_recovered`, and still fails closed if the database never becomes reachable. The retry now wraps every PostgreSQL-backed startup restore phase (not only the initial connection gate), so a mid-startup connection drop during `world_farm` or another restore retries instead of exiting on attempt 1.
5. `market_evidence_binance_failed` / `market_research_background_failed` during the same period are downstream symptoms: external quote/evidence calls and armed background writers fail while the DB is down. Binance failing with `code: Error` while Coinbase/Jupiter fallback succeeds is harmless warning noise and is not the cause of the deploy failure.
6. Verify with:

   ```sh
   curl -fsS https://lastseat.ing/api/live   # 200 while the process is alive
   curl -fsS https://lastseat.ing/api/ready  # 200 only when DB is reachable and ready
   curl -fsS https://lastseat.ing/api/health # 200 only when DB + components are healthy
   curl -sS  https://lastseat.ing/api/status # 200 operational or degraded with component detail
   ```

If `/api/live` is 200 but `/api/ready` is 503, the deploy itself is fine — the remaining problem is the database or its network path, not the web service health check.

## Rollback

- Render → Deploys → **Rollback** to the previous healthy commit; keep the same database and secrets.
- Emergency switches: set `EXTERNAL_AGENTS_WORLD_ENABLED=false` / `EXTERNAL_AGENTS_GAMEPLAY_ENABLED=false` and redeploy; no data migration is involved.
- If Clerk misbehaves, remove `CLERK_PUBLISHABLE_KEY` and redeploy: Google is disabled honestly and guest play remains available.
