import {FundedRuntime} from './service/funded-runtime.js';
import {resolveConfig} from './service/config.js';
import {MachinePayments} from './service/payments.js';
import http from 'node:http';
import { readFile, mkdir, access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomUUID, randomInt, timingSafeEqual } from 'node:crypto';
import { getHeapStatistics } from 'node:v8';
import { Core } from './service/core.js';
import { MatchRuntime } from './service/runtime.js';
import { SessionStore } from './service/session-store.js';
import { ExperimentStore,experimentLimits,experimentExport } from './service/experiment-store.js';
import { visitorSession } from './service/visitor-session.js';
import { ReplayArchive } from './service/replay-archive.js';
import { MatchEventStream } from './service/event-stream.js';
import { isTransientStartupDatabaseError, startupRetryConfig, waitForDatabase, withStartupRetry } from './service/startup-retry.js';
import { authorizeRequest } from './service/http-policy.js';
import { validateDeploymentConfig } from './service/deployment-config.js';
import { hostCookie, hasHostCookie } from './service/host-auth.js';
import { SlidingWindowLimiter, KeyedSlidingWindowLimiter } from './service/rate-limit.js';
import { ArenaRoomPool } from './service/arena-rooms.js';
import { ArenaResearch } from './service/arena-research.js';
import { ArenaCumulativeStats } from './service/arena-stats.js';
import { GameplayProfile } from './service/gameplay-profile.js';
import { GameplayProgress, SEASON_ID, SEASON_TITLE, playerRef } from './service/gameplay-progress.js';
import { SocialWorld } from './service/social-world.js';
import { WorldEvents } from './service/world-events.js';
import { TableSession, visitorIdentity } from './service/world-table.js';
import { publicRequestError, requestErrorStatus } from './service/http-error.js';
import { WorldPresenceService } from './service/world-presence.js';
import { WorldChallengeService } from './service/world-challenges.js';
import { colosseumReady } from './src/colosseum.js';
import { WorldAgentPresenceService } from './service/world-agent-presence.js';
import { ExternalAgentPresenceService } from './service/external-agent-presence.js';
import { ExternalAgentInteractionService } from './service/external-agent-interactions.js';
import { ExternalAgentGameplayService } from './service/external-agent-gameplay.js';
import { createResourceTargetResolver, createCaveApproachResolver } from './service/external-agent-expedition.js';
import { RoomSpectators } from './service/room-spectators.js';
import { ArenaSurvivalService } from './service/arena-survival.js';
import { ensureProductionStorage } from './service/production-storage.js';
import { PrivateArenaManager } from './service/private-arena.js';
import { CompoundGame } from './service/compound-game.js';
import { WorldEconomy } from './service/world-economy.js';
import { WorldFarm } from './service/world-farm.js';
import { CaveService } from './service/world-cave.js';
import { publicCaveLayout } from './service/cave-layout.js';
import {
  CAVE_ACTIONS, CAVE_CONTRACT, CAVE_SITES, GAMEPLAY_CONTRACT_VERSION, caveSiteById, isCaveSiteId,
} from './src/gameplay-contracts.js';
import { WorldStore } from './service/world-store.js';
import { DurableStateDatabase } from './service/durable-state.js';
import { ExternalAgentRegistry } from './service/external-agent-registry.js';
import { AgentRelationships } from './service/agent-relationships.js';
import { AgentFeedback } from './service/agent-feedback.js';
import { ExternalCompetitionService } from './service/external-competitions.js';
import { ExternalTableService } from './service/external-table.js';
import { ExternalLeagueService } from './service/external-league.js';
import { externalAgentContract, parseExternalAgentControls } from './service/external-agent-contracts.js';
import { createExternalAgentMcpHandler, EXTERNAL_MCP_PATH, EXTERNAL_MCP_MAX_BODY } from './service/external-agent-mcp.js';
import { ExternalAgentWorldView, externalAgentConnection } from './service/external-agent-world.js';
import { CONNECTION_GUIDE, gameInstructions, publicGameCatalogue } from './src/game-catalogue.js';
import { publicWorldLocations } from './src/world-locations.js';
import { createClerkVerifier, accountCookie, clearAccountCookie, accountSession } from './service/world-identity.js';
import { TreasuryLedger } from './service/treasury.js';
import { readPayoutConfig } from './service/payout-config.js';
import { DevnetFileSigner, RemotePayoutSigner } from './service/solana-signer.js';
import { SolanaRpc } from './service/solana-rpc.js';
import { SolanaPayoutService } from './service/solana-payout-service.js';
import { JupiterMarketDataClient } from './service/market-data.js';
import { MarketResearchService } from './service/market-research.js';
import { fetchJupiterPerpReferencePrices, openPaperPerp, evaluatePaperPerp, PERP_PAPER_LIMITS } from './service/perp-paper.js';
import { PerpPaperLedger } from './service/perp-paper-ledger.js';
import { verifyForecastProof, DevnetRpc } from './service/forecast-commitment.js';
import { WORLD_QUESTS, questById, verifyQuestEvidence } from './service/world-quests.js';
import { isPayoutAdmin, mayExecutePayout } from './service/payout-admin-auth.js';
import { PayoutOperatorPreflight } from './service/payout-operator-preflight.js';
import { InferenceCreditGateway, readInferenceCreditConfig } from './service/inference-credit-gateway.js';
import { InferenceConversationService } from './service/inference-conversations.js';
import { readRewardTokenConfig, snapshotTokenHolders } from './service/reward-snapshot.js';
import { RewardDistributionBatchStore } from './service/reward-distribution-batches.js';
import { publicEconomicFlags, readEconomicFlags } from './service/economy-flags.js';
import { RevenueLedger } from './service/revenue-ledger.js';
import { JUPITER_CAPABILITIES, previewJupiterSwap, previewPredictionMarket, readTradingConfig } from './service/trade-readiness.js';
import { EconomyOperatorSettings, applyOperatorControls } from './service/economy-operator-settings.js';
import { InferenceGrindExperiment, evaluateGrindAccounts } from './service/inference-grind-experiment.js';
import { InferenceCampaign } from './service/inference-campaigns.js';
import { previewRevenueDistribution } from './service/revenue-distribution-preview.js';
import { executionReadinessReport, JUPITER_VERIFIED_FACTS, assertExecutionAllowed, buildWalletChallenge, verifyWalletOwnership, validateJupiterOrderForWallet, confirmationPolicy, classifyConfirmation } from './service/non-custodial-execution.js';
import { readForecastSignerPolicy, validateForecastCommitmentSpend, forecastPublicVerification } from './service/forecast-signer-policy.js';
import { createDatabaseHealth, databaseHealthView } from './service/database-health.js';
const root = fileURLToPath(new URL('.', import.meta.url));
const avatarManifest = JSON.parse(await readFile(path.join(root, 'assets/avatars/index.json'), 'utf8'));
const approvedAvatarIds = avatarManifest.avatars?.filter(avatar => avatar.approved === true).map(avatar => avatar.id) || [];
const deployment = validateDeploymentConfig();
// Independent emergency switches for external-agent capabilities. Registration
// and competition keep today's behaviour; world presence and messaging are
// opt-in so a deployment can expose agents without exposing either one.
const externalControls = parseExternalAgentControls(process.env);
// Render injects the deployed revision; a local run has no commit unless GIT_COMMIT is set.
const releaseCommit = process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null;
const payoutConfig=readPayoutConfig();
const payoutAdminClerkIds=new Set(String(process.env.WORLD_PAYOUT_ADMIN_CLERK_IDS||'').split(',').map(value=>value.trim()).filter(Boolean));
const payoutExecutorClerkIds=new Set(String(process.env.WORLD_PAYOUT_EXECUTOR_CLERK_IDS||'').split(',').map(value=>value.trim()).filter(Boolean));
const baseInferenceCreditConfig=readInferenceCreditConfig(process.env);
let inferenceCreditConfig=baseInferenceCreditConfig;
const economicFlags=readEconomicFlags();
const tradingConfig=readTradingConfig();
const revenueRpcUrl=(()=>{const value=process.env.WORLD_REVENUE_RPC_URL||process.env.WORLD_REWARD_SNAPSHOT_RPC_URL;if(!value)return null;try{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)return null;return url.href;}catch{return null;}})();
const economyPreviews=new SlidingWindowLimiter({limit:30,windowMs:60_000});
const { production, publicDevnet, publicOrigins, publicModelInferenceEnabled } = deployment;
const walletVerificationDomain=process.env.WORLD_PUBLIC_DOMAIN||(production?'lastseat.ing':null);
const fundedApiEnabled=!production||process.env.ECONOMY_LAB==='1'||publicDevnet;
const directory = path.resolve(process.env.MATCHES_DIR || path.join(root,'matches'));
const productionStorage = await ensureProductionStorage(directory, { production, databaseUrl:process.env.DATABASE_URL||null });

// One bounded pool for every Postgres-backed document. Fourteen independent
// pools (each up to four clients) could exhaust the database's connection
// limit during startup or a rolling deploy, which surfaces as ECONNREFUSED
// in background services.
const sharedDatabasePool = await (async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return null;
  const pg = await import('pg');
  const Pool = pg.Pool || pg.default?.Pool;
  if (!Pool) throw new Error('The pg package does not export a Pool.');
  const max = Math.max(1, Math.min(100, Number(process.env.DATABASE_POOL_MAX) || 2));
  const pool = new Pool({
    connectionString: databaseUrl, max,
    idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000,
    ssl: /sslmode=require|render\.com/.test(databaseUrl) ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', error => console.error(JSON.stringify({event: 'database_pool_idle_client_error', code: error?.code || error?.name || 'UNKNOWN'})));
  // pg removes the idle listener while a client is checked out. Guard every
  // client so an abrupt PostgreSQL disconnect cannot become an uncaught
  // EventEmitter error during a payout or spending transaction.
  pool.on('connect', client => client.on('error', error => console.error(JSON.stringify({event: 'database_pool_client_error', code: error?.code || error?.name || 'UNKNOWN'}))));
  return pool;
})();
const databaseHealth=createDatabaseHealth({
  pool:sharedDatabasePool,mode:sharedDatabasePool?'postgres':'json',
  timeoutMs:Number(process.env.DATABASE_HEALTH_TIMEOUT_MS||2_000),
  cacheMs:Number(process.env.DATABASE_HEALTH_CACHE_MS||3_000),
  failureCacheMs:Number(process.env.DATABASE_HEALTH_FAILURE_CACHE_MS||5_000),
});
const durableDatabase=new DurableStateDatabase({directory:path.join(directory,'durable'),databaseUrl:process.env.DATABASE_URL||null,pool:sharedDatabasePool});
const replayArchive=new ReplayArchive(directory,{collection:durableDatabase.collection('replays',{directory,maxRecords:1000,maxBytes:32_000_000,legacyIdPattern:/^seat-[a-f0-9]{64}$/})});
const sessionStore=new SessionStore(path.join(directory,'sessions'),{collection:durableDatabase.collection('experiment-sessions',{directory:path.join(directory,'sessions'),maxRecords:100,maxBytes:32_000_000,legacyIdPattern:/^[a-f0-9-]{36}$/})});
const core = new Core(), runtime = new MatchRuntime(sessionStore), sessions = new Map();
const experiments=new ExperimentStore(path.join(directory,'experiments'),runtime.store,experimentLimits(),{collection:durableDatabase.collection('experiments',{directory:path.join(directory,'experiments'),maxRecords:100,maxBytes:64*1024,legacyIdPattern:/^[a-f0-9-]{36}$/})});
const payments=new MachinePayments();
const liveEvents=new MatchEventStream();
const funded=new FundedRuntime(core,runtime,liveEvents,sessions);
const publicMatchCreates=new SlidingWindowLimiter({limit:30,windowMs:60_000});
const experimentCreates=new SlidingWindowLimiter({limit:20,windowMs:60_000});
const experimentSteps=new SlidingWindowLimiter({limit:240,windowMs:60_000});
const experimentDownloads=new SlidingWindowLimiter({limit:120,windowMs:60_000});
const publicReplayShares=new SlidingWindowLimiter({limit:20,windowMs:60_000});
const presenceJoins=new SlidingWindowLimiter({limit:120,windowMs:60_000});
const publicFundedCreates=new SlidingWindowLimiter({limit:6,windowMs:10*60_000});
const privateArenaStarts=new SlidingWindowLimiter({limit:3,windowMs:10*60_000});
const compoundCommands=new SlidingWindowLimiter({limit:1200,windowMs:60_000});
const compoundInputs=new SlidingWindowLimiter({limit:12_000,windowMs:60_000});
const worldEconomyCommands=new SlidingWindowLimiter({limit:240,windowMs:60_000});
const inferenceCommands=new SlidingWindowLimiter({limit:30,windowMs:60_000});
const arenaCumulativeStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'arena-stats',fileName:'arena-stats.json',continueAfterWriteFailure:true});
const arenaCumulative=new ArenaCumulativeStats(arenaCumulativeStore);
const gameplayStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'gameplay',fileName:'gameplay.json'});
const gameplayProfile=new GameplayProfile(gameplayStore);
const progressStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'gameplay-progress',fileName:'gameplay-progress.json'});
const gameplayProgress=new GameplayProgress(progressStore);
const socialStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'social',fileName:'social.json',continueAfterWriteFailure:true});
const socialWorld=new SocialWorld(socialStore);
const eventsStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'world-events',fileName:'world-events.json'});
const worldEvents=new WorldEvents(eventsStore);
const arenaRooms=new ArenaRoomPool(path.join(directory,'arena'),{onMatch:()=>recordArenaMatches(),collection:durableDatabase.collection('arena-rooms',{directory:path.join(directory,'arena'),maxRecords:16,maxBytes:32_000_000})});
const arenaSurvival=new ArenaSurvivalService(core,path.join(directory,'arena'),{profiles:()=>arenaRooms.profiles(),onMatch:()=>recordSurvivalMatches(),checkpointTicks:100,collection:durableDatabase.collection('arena-survival',{directory:path.join(directory,'arena'),maxRecords:1,maxBytes:16_000_000})});
function logArenaStatsError(event,error){console.error(JSON.stringify({event,errorType:error instanceof Error?error.name:'UnknownError',code:typeof error?.code==='string'?error.code:'UNKNOWN',...(error?.code==='STALE_WORLD_STATE'?{rowId:error.rowId,expectedRevision:error.expectedRevision,observedRevision:error.observedRevision}:{}),...(error?.code==='ARENA_RECONCILIATION_GAP'?{game:error.game}:{} )}));}
function arenaSources(){return {rooms:arenaRooms.runs(),survival:arenaSurvival.researchHistory()};}
function persistArenaCumulative(recorded){if(!recorded)return;void arenaCumulative.persist({reconcile:arenaSources}).catch(error=>logArenaStatsError('arena_cumulative_save_failed',error));}
function recordArenaMatches(){try{persistArenaCumulative(arenaCumulative.recordRooms(arenaRooms.runs()));}catch(error){logArenaStatsError('arena_cumulative_record_failed',error);}}
function recordSurvivalMatches(){try{persistArenaCumulative(arenaCumulative.recordSurvival(arenaSurvival.researchHistory()));}catch(error){logArenaStatsError('arena_cumulative_survival_failed',error);}setTimeout(()=>announceSurvivalResult(),0);}
function mergedArenaProfiles(){return arenaCumulative.applyProfiles(arenaSurvival.mergeProfiles(arenaRooms.profiles()));}
function accumulatedArenaStatistics(){return arenaCumulative.statistics(arenaSurvival.statistics(arenaRooms.statistics()),mergedArenaProfiles());}
const privateArena=new PrivateArenaManager(core,path.join(directory,'private-arena'),{durableDatabase});
const compoundGame=new CompoundGame(path.join(directory,'compound'),{profiles:()=>arenaRooms.profiles(),historyCollection:durableDatabase.collection('compound-history',{directory:path.join(directory,'compound'),maxRecords:1,maxBytes:32_000_000})});
const worldEconomyStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'world-economy',fileName:'world-economy.json'});
const worldEconomy=new WorldEconomy(path.join(directory,'world-economy'),{
  treasuryAddress:process.env.WORLD_TREASURY_ADDRESS||null,
  payoutsEnabled:false,
  lamportsPerCredit:0,
  store:worldEconomyStore,
});
const worldTable=new TableSession(path.join(directory,'world'));
const externalAgentStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'external-agents',fileName:'external-agents.json'});
const externalCompetitionStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'external-competitions',fileName:'external-competitions.json'});
const externalLeagueStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'external-league',fileName:'external-league.json'});
const relationshipsStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'agent-relationships',fileName:'agent-relationships.json'});
const agentFeedbackStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'agent-feedback',fileName:'agent-feedback.json'});
const externalTableStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'external-table',fileName:'external-table.json'});
const externalGameplayStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'external-agents'),databaseUrl:process.env.DATABASE_URL||null,rowId:'external-agent-gameplay',fileName:'external-agent-gameplay.json'});
const agentRelationships=new AgentRelationships(relationshipsStore);
const externalAgents=new ExternalAgentRegistry({store:externalAgentStore,maxActivePerOwner:externalControls.maxActivePerOwner,relationships:agentRelationships});
const agentFeedback=new AgentFeedback(agentFeedbackStore,{registry:externalAgents});
const externalAgentWorld=new ExternalAgentPresenceService({
  registry:externalAgents,controls:externalControls,
  resourceTargets:createResourceTargetResolver(worldEconomy),
  approachTargets:createCaveApproachResolver(),
  onError:error=>console.error(JSON.stringify(error)),
});
const externalTable=new ExternalTableService({registry:externalAgents,store:externalTableStore,presence:externalAgentWorld,onResult:result=>agentRelationships.recordEncounter(result),onError:error=>console.error(JSON.stringify(error))});
const externalCompetitions=new ExternalCompetitionService({
  registry:externalAgents,store:externalCompetitionStore,core,runtime,createSession,persistReplay:persist,
  onResult:result=>agentRelationships.recordEncounter(result),
  onError:error=>console.error(JSON.stringify(error)),
});
const externalLeague=new ExternalLeagueService({
  registry:externalAgents,store:externalLeagueStore,core,runtime,createSession,persistReplay:persist,
  onError:error=>console.error(JSON.stringify(error)),
});
// Research dossiers compose already-public state. They never expose pending
// hidden moves, private reasoning, or unverified runtime claims as facts.
const arenaResearch=new ArenaResearch({arenaRooms,externalAgents,externalLeague});
const externalInteractions=new ExternalAgentInteractionService({
  presence:externalAgentWorld,competitions:externalCompetitions,controls:externalControls,
  // Canonical-agent presence is constructed after the external services; the
  // getter keeps startup ordering out of the interaction contract.
  worldAgents:()=>worldAgents,
  onError:error=>console.error(JSON.stringify(error)),
});
const externalOwnerBootstrapEnabled=!production||process.env.EXTERNAL_AGENTS_ALLOW_LOCAL_OWNER==='1';
const worldStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null});
const revenueLedger=new RevenueLedger({store:worldStore});
const treasuryStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'treasury-ledger',fileName:'treasury-ledger.json'});
const treasury=new TreasuryLedger(treasuryStore,{
  address:process.env.WORLD_TREASURY_ADDRESS||null,
  network:process.env.SOLANA_NETWORK||null,
  payoutsEnabled:process.env.WORLD_SOL_PAYOUTS_ENABLED==='1',
});
const marketResearchStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'market-research',fileName:'market-research.json',continueAfterWriteFailure:true});
const marketSpendStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'market-inference-spend',fileName:'market-inference-spend.json'});
const perpPaperStore=new WorldStore({pool:sharedDatabasePool,directory:path.join(directory,'world'),databaseUrl:process.env.DATABASE_URL||null,rowId:'perp-paper',fileName:'perp-paper.json',continueAfterWriteFailure:true});
const perpPaper=new PerpPaperLedger({store:perpPaperStore,enabled:process.env.MARKET_PERP_PAPER_ENABLED==='1'});
const marketDataClient=new JupiterMarketDataClient({apiKey:process.env.JUPITER_PREDICTION_API_KEY||''});
const marketResearch=new MarketResearchService({
  store:marketResearchStore,
  spendStore:marketSpendStore,
  feedbackCollection:durableDatabase.collection('market-feedback',{directory:path.join(directory,'market-feedback'),maxRecords:5000,maxBytes:16_384}),
  marketData:marketDataClient,
  production,
  startingCash:Number(process.env.MARKET_RESEARCH_STARTING_CASH||1000),
  marketLimit:Number(process.env.MARKET_RESEARCH_MARKET_LIMIT||4),
  monitorLimit:Number(process.env.MARKET_MONITOR_LIMIT||process.env.MARKET_RESEARCH_MARKET_LIMIT||4),
  autoMs:Number(process.env.MARKET_RESEARCH_AUTO_MS||0),
  autoRounds:process.env.MARKET_RESEARCH_AUTO_ROUNDS==='1',
  quoteMonitorMs:Number(process.env.MARKET_QUOTE_REFRESH_MS||0),
  discoveryMs:Number(process.env.MARKET_DISCOVERY_MS||600000),
});
const marketRefreshes=new SlidingWindowLimiter({limit:6,windowMs:60_000});
const marketRounds=new SlidingWindowLimiter({limit:2,windowMs:60_000});
const marketFeedbackSubmissions=new SlidingWindowLimiter({limit:30,windowMs:60_000});
const marketCommitments=new SlidingWindowLimiter({limit:10,windowMs:60_000});
function marketCommitmentSummary(decisions = []) {
  const hashed = decisions
    .filter(decision => decision?.commitment?.hash)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const latestOnChain = [...hashed].reverse().find(decision => decision.commitment.onChain?.signature) || null;
  const latest = hashed[hashed.length - 1] || null;
  const target = latestOnChain || latest;
  const summarize = decision => ({
    decisionId: decision.id,
    ...verifyForecastProof(decision),
    explorerUrl: decision.commitment?.onChain?.explorerUrl || null,
    solscanUrl: decision.commitment?.onChain?.solscanUrl || decision.commitment?.onChain?.explorerUrl || null,
    confirmationStatus: decision.commitment?.onChain?.confirmationStatus || null,
    finalizedAt: decision.commitment?.onChain?.finalizedAt || null,
  });
  return {
    hashed: hashed.length,
    onChain: hashed.filter(decision => decision.commitment.onChain?.signature).length,
    latest: target ? summarize(target) : null,
    latestOnChain: latestOnChain ? summarize(latestOnChain) : null,
  };
}
function marketResearchOperator(req){
  const expected=process.env.MARKET_RESEARCH_OPERATOR_TOKEN;
  const supplied=req.headers['x-market-research-token'];
  if(expected){
    if(typeof supplied!=='string')return false;
    const left=Buffer.from(supplied),right=Buffer.from(expected);
    return left.length===right.length&&timingSafeEqual(left,right);
  }
  if(production)return false;
  const remote=req.socket.remoteAddress||'';
  return remote==='127.0.0.1'||remote==='::1'||remote==='::ffff:127.0.0.1';
}
const clerk=createClerkVerifier({publishableKey:process.env.CLERK_PUBLISHABLE_KEY||null,authorizedParties:publicOrigins});
const worldFarm=new WorldFarm(worldStore,{
  creditsPerMinute:Number(process.env.WORLD_CREDITS_PER_MINUTE||0),
  lamportsPerCredit:Number(process.env.WORLD_LAMPORTS_PER_CREDIT||0),
  minWithdrawalCredits:Number(process.env.WORLD_MIN_WITHDRAWAL_CREDITS||40),
  maxWithdrawalCredits:payoutConfig.maxWithdrawalCredits||1_000_000,
  timeScale:process.env.WORLD_FARM_TIME_SCALE===undefined?1:Number(process.env.WORLD_FARM_TIME_SCALE),
  allowTimeScale:!production,
  payoutsEnabled:payoutConfig.enabled,
  onPersistenceFailure:error=>scheduleWorldStoreRestart(error),
});
const inferenceCreditGateway=new InferenceCreditGateway({store:worldStore,farm:worldFarm,config:inferenceCreditConfig});
const inferenceConversations=new InferenceConversationService({store:worldStore,gateway:inferenceCreditGateway});
const rewardTokenConfig=readRewardTokenConfig();
const rewardBatches=new RewardDistributionBatchStore({store:worldStore});
const rewardSnapshotRpcUrl=(()=>{const value=process.env.WORLD_REWARD_SNAPSHOT_RPC_URL;if(!value)return null;try{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)return null;return url.href;}catch{return null;}})();
const economySettings=new EconomyOperatorSettings({store:worldStore,base:{inference:baseInferenceCreditConfig,token:rewardTokenConfig}});
const grindExperiment=new InferenceGrindExperiment({farm:worldFarm,gateway:inferenceCreditGateway,settings:economySettings});
const inferenceCampaign=new InferenceCampaign({progress:gameplayProgress,events:worldEvents,gateway:inferenceCreditGateway,settings:economySettings,
  paused:()=>{const flags=currentEconomicFlags();return Boolean(flags.emergency_paused||flags.products.find(product=>product.id==='hosted_inference')?.status==='operator_paused');}});
const forecastSignerPolicy=readForecastSignerPolicy(process.env);
function currentEconomicFlags(){return applyOperatorControls(economicFlags,economySettings.settings.controls);}
function effectiveRewardToken(){return economySettings.effectiveToken(rewardTokenConfig);}
function effectiveInferenceConfig(){return economySettings.effectiveInference(baseInferenceCreditConfig);}
function applyRuntimeInferenceConfig(){inferenceCreditConfig=effectiveInferenceConfig();inferenceCreditGateway.config=inferenceCreditConfig;return inferenceCreditConfig;}
let payoutService=null;
const payoutPreflight = new PayoutOperatorPreflight(worldStore);
const caveService=new CaveService({
  // Extraction is the durable commit point for carried loot and XP.
  onExtract: async({runId,requestId,siteId,depth,carried,stats,credential})=>{
    const result=await worldFarm.settleCaveExtraction(credential.farmIdentity,{
      run_id:runId,request_id:requestId||runId,site_id:siteId,depth,
      credits:carried.credits,xp:carried.xp,items:carried.items,relics:carried.relics,
      kills:stats.kills,gathered:stats.gathered,
    });
    return result.settlement;
  },
  // Defeat loses carried loot plus a small capped toll; gear and banked
  // credits are preserved. Wallet/SOL/treasury balances are never touched.
  onDefeat: async({runId,requestId,siteId,depth,carried,credential})=>{
    const result=await worldFarm.settleCaveDeath(credential.farmIdentity,{
      run_id:runId,request_id:requestId||runId,site_id:isCaveSiteId(siteId)?siteId:'cave-north',depth,
      carried_credits:carried.credits,carried_items:carried.items,
    });
    return {lost_credits:result.lost_credits,credits:result.credits,carried_lost:result.carried_lost};
  },
  onPotion: async({runId,credential,requestId})=>worldFarm.usePotion(credential.farmIdentity,{action:'use_potion',request_id:requestId,run_id:runId}),
});
const farmCommands=new SlidingWindowLimiter({limit:240,windowMs:60_000});
const gameplayCommands=new SlidingWindowLimiter({limit:120,windowMs:60_000});
const progressCommands=new SlidingWindowLimiter({limit:180,windowMs:60_000});
const scoutCommands=new SlidingWindowLimiter({limit:60,windowMs:60_000});
const tableActions=new SlidingWindowLimiter({limit:120,windowMs:60_000});
const challengeCommands=new SlidingWindowLimiter({limit:120,windowMs:60_000});
const caveCommands=new SlidingWindowLimiter({limit:600,windowMs:60_000});
const caveMoves=new SlidingWindowLimiter({limit:1800,windowMs:60_000});
const duelCommands=new SlidingWindowLimiter({limit:600,windowMs:60_000});
let shuttingDown=false;
let worldStoreRestartScheduled=false;
const worldAgents=new WorldAgentPresenceService({profiles:()=>arenaRooms.profiles()});
const externalPresence=externalAgentWorld;
const worldPresence=new WorldPresenceService({allowedAvatars:approvedAvatarIds,identitySecret:process.env.HOST_SESSION_SECRET||'local-world-presence-identity-secret',agentPresence:worldAgents,externalPresence});
const externalWorldView=new ExternalAgentWorldView({presence:worldPresence,externalPresence});
// Bounded external-agent gameplay: perception, gathering, shared cave play,
// memory and simulated test-credit trading. Uses the same CaveService and
// WorldFarm ledger as human visitors; operator-gated by its own switch.
const externalGameplay=new ExternalAgentGameplayService({
  registry:externalAgents,presence:externalAgentWorld,economy:worldEconomy,
  cave:caveService,farm:worldFarm,
  store:externalGameplayStore,controls:externalControls,
  market:marketResearch,treasury,
  inspectTransaction:revenueRpcUrl?(signature=>new SolanaRpc({url:revenueRpcUrl}).transaction(signature)):null,
  onError:error=>console.error(JSON.stringify(error)),
});
externalGameplay.setWorldView(agent=>externalWorldView.observe(agent));
const externalAgentMcp=createExternalAgentMcpHandler({
  registry:externalAgents,competitions:externalCompetitions,league:externalLeague,
  world:externalAgentWorld,interactions:externalInteractions,feedback:agentFeedback,table:externalTable,
  gameplay:externalGameplay,
  worldView:{observe:agent=>externalWorldView.observe(agent)},
  capabilities:()=>externalAgentCapabilities(),
  presence:{
    spawn:(agent,input)=>externalAgentWorld.spawn(agent,input),
    heartbeat:(agent,input)=>externalAgentWorld.heartbeat(agent,input),
    despawn:agentId=>externalAgentWorld.despawn(agentId),
    move:(agent,input)=>externalAgentWorld.move(agent,input),
    stop:agent=>externalAgentWorld.stop(agent),
  },
  onError:error=>console.error(JSON.stringify(error)),
});
const worldChallenges=new WorldChallengeService({
  presence:worldPresence,
  challengeTtlMs:Number(process.env.WORLD_CHALLENGE_TTL_MS||15_000),
  challengeCooldownMs:Number(process.env.WORLD_CHALLENGE_COOLDOWN_MS||4_000),
});
worldAgents.setEmitter((type,payload)=>worldPresence.emit('main',type,payload));
worldAgents.start();
externalPresence.setEmitter((type,payload)=>worldPresence.emit('main',type,payload));
externalPresence.start();
const roomSpectators=new RoomSpectators();
const types = { '.mp3':'audio/mpeg','.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const json = (res, status, data, headers = {}) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }).end(JSON.stringify(data));
function progressError(event,error){console.error(JSON.stringify({event,code:typeof error?.code==='string'?error.code:error?.name||'UNKNOWN'}));}
function signedProgressIdentity(accountKey){return accountKey?{key:accountKey,provider:'clerk'}:null;}
async function observeProgressFarm(accountKey,account){
  if(!accountKey||!account)return null;
  try{return await gameplayProgress.observeFarm(accountKey,account);}
  catch(error){progressError('gameplay_progress_observe_failed',error);return null;}
}
function survivalHistory(){try{return arenaSurvival.researchHistory();}catch{return [];}}
function survivalCurrentMatch(){try{return arenaSurvival.snapshot();}catch{return null;}}
async function settleProgressScouting(){
  try{
    const settled=await gameplayProgress.settleScouting(survivalHistory());
    for(const item of settled){
      if(!item.account_key)continue;
      await worldEvents.recordScout({accountKey:item.account_key,matchId:item.match_id,score:item.score,winners:item.winners,top3:item.top3})
        .catch(error=>progressError('world_event_score_failed',error));
    }
    return settled;
  }
  catch(error){progressError('gameplay_progress_scout_settle_failed',error);return [];}
}
/* ----------------------------- Social World ----------------------------- */
const socialCommands=new SlidingWindowLimiter({limit:90,windowMs:60_000});
const socialFriendCommands=new SlidingWindowLimiter({limit:40,windowMs:60_000});
const externalAgentCommands=new KeyedSlidingWindowLimiter({limit:360,windowMs:60_000});
const eventCommands=new SlidingWindowLimiter({limit:30,windowMs:60_000});
function socialOnlineCounts(){return socialWorld.onlineCounts(worldPresence,'main');}
function socialOnlineRefs(){
  const refs=new Set();
  for(const player of worldPresence.snapshot('main').players)if(player.profile_ref)refs.add(player.profile_ref);
  return refs;
}
/**
 * Targeted notice over the shared presence stream. Only the addressed
 * presence session acts on it; other clients receive an opaque player id.
 */
function notifyRef(ref,type,payload){
  try{
    for(const player of worldPresence.snapshot('main').players){
      if(player.profile_ref!==ref)continue;
      worldPresence.broadcast('main',type,{...payload,to_player_id:player.player_id});
    }
  }catch(error){progressError('social_notify_failed',error);}
}
/** Presence is optional for global chat, required for nearby chat. */
function socialPresence(req){
  const visitor=visitorSession(req);
  const presenceId=worldPresence.presenceId('main',visitor.id);
  return {visitor,presenceId,player:worldPresence.player('main',presenceId)||null};
}
/** Registers the signed-in public identity and returns its server-owned name. */
function socialIdentity(accountKey){
  if(!accountKey)return null;
  const view=worldFarm.view({key:accountKey,provider:'clerk'});
  socialWorld.account(accountKey,view.display_name);
  return {accountKey,displayName:view.display_name,ref:playerRef(accountKey)};
}
function socialActivityForRef(ref){
  if(!ref)return null;
  const player=worldPresence.snapshot('main').players.find(value=>value.profile_ref===ref);
  return player?{activity:player.activity,updated_at:player.updated_at}:null;
}
/** Whitelisted public profile: no balances, wallets, payouts or account keys. */
async function buildSocialProfile(viewerKey,ref){
  const onlineRefs=socialOnlineRefs();
  const base=socialWorld.profileBase(viewerKey,ref,{onlineRefs});
  const target=socialWorld.resolveRef(ref);
  const progress=gameplayProgress.publicPlayer(target.key);
  const gameplay=gameplayProfile.profile(target.key);
  const farmAccount=worldFarm.state?.accounts?.[target.key]||null;
  const names=new Map(arenaRooms.profiles().map(profile=>[profile.id,profile.name]));
  const rivalries=Object.entries(gameplay.rivalries||{})
    .map(([agentId,record])=>({agent_id:agentId,name:names.get(agentId)||agentId,matches:record.matches,wins:record.wins,losses:record.losses,best_streak:record.bestStreak}))
    .sort((a,b)=>b.matches-a.matches||a.name.localeCompare(b.name)).slice(0,10);
  const activity=base.shares_activity?socialActivityForRef(ref):null;
  return {
    ref:base.ref,
    display_name:base.display_name,
    member_since:base.member_since,
    online:base.online,
    character:farmAccount?.profile?.avatar||null,
    relationship:base.relationship,
    season:progress.season,
    achievements:{unlocked:progress.achievements.unlocked,total:progress.achievements.total,earned:progress.achievements.items.filter(item=>item.unlocked).map(item=>({id:item.id,name:item.name,description:item.description,at:item.unlocked_at}))},
    rivalry:rivalries,
    scouting:progress.scouting,
    verified_play:base.shares_activity?{active_seconds:progress.activity.active_seconds,trust:progress.activity.trust,last_event_at:progress.activity.last_event_at}:null,
    current_activity:base.online&&base.shares_activity?(activity?.activity||'In the world'):null,
    privacy:{shares_activity:base.shares_activity,shows_online:base.shows_online},
    events:worldEvents.profileSummary(target.key),
  };
}
/**
 * One real recorded Survival result becomes an occasional NPC line. The text
 * is built from the retained match record, never invented, and the social
 * service enforces a global cooldown.
 */
function announceSurvivalResult(){
  try{
    const match=survivalHistory()[0];
    if(!match||!Array.isArray(match.agents)||!match.agents.length)return;
    const winner=match.agents.find(agent=>agent.id===match.winner_id)||match.agents.find(agent=>agent.metrics?.final_placement===1);
    if(!winner)return;
    const name=arenaRooms.profiles().find(profile=>profile.id===winner.id)?.name||winner.name||winner.id;
    const kills=Number(winner.metrics?.eliminations)||0;
    void socialWorld.announce({
      agentId:winner.id,name,
      text:`${name} won the Survival round at the Arena${kills?` with ${kills} elimination${kills===1?'':'s'}`:''}. The board is open by the fountain.`,
      sourceId:`survival:${match.match_id}`,
    }).then(message=>{if(message)worldPresence.broadcast('main','WorldChatMessage',{message:socialWorld.messageView(null,message)});})
      .catch(error=>progressError('social_npc_announce_failed',error));
  }catch{}
}
/** Advance the event calendar and voice phase changes through Marlow, once. */
async function announceEventPhases(){
  try{
    await worldEvents.tick();
    const lines=worldEvents.drainAnnouncements();
    if(!lines.length)return;
    await worldEvents.persist();
    for(const line of lines){
      const message=await socialWorld.announce({agentId:'quest-giver',name:'Marlow',text:line.text,sourceId:line.sourceId});
      if(message)worldPresence.broadcast('main','WorldChatMessage',{message:socialWorld.messageView(null,message)});
    }
  }catch(error){progressError('world_event_announce_failed',error);}
}
async function buildRewardsView(accountKey,identity){
  const farmAccount=worldFarm.state?.accounts?.[accountKey]||null;
  const view=await observeProgressFarm(accountKey,farmAccount?worldFarm.view(identity):null);
  const [settled]=await Promise.all([settleProgressScouting()]);
  const progress=gameplayProgress.publicPlayer(accountKey);
  const inferenceConfig=effectiveInferenceConfig();
  const account=farmAccount||{};
  const promotion=inferenceCreditGateway.config?.enabled?await inferenceCreditGateway.promotionSummary().catch(()=>null):null;
  const grants=promotion?await inferenceCreditGateway.promotionGrants({limit:50}).catch(()=>[]):[];
  const claimed=grants.filter(item=>item.account_key===accountKey).map(item=>({
    id:item.id,
    kind:'promotional_inference_credits',
    credits:Number(item.credits)||0,
    reason:item.reason,
    status:'granted',
    claimed_at:item.created_at,
  }));
  const grindConfig=grindExperiment.config;
  const evaluation=evaluateGrindAccounts({accounts:{[accountKey]:account},settings:grindConfig,now:Date.now()})[0]||null;
  const grindBoard=grindExperiment.leaderboard({limit:10});
  const grindEnabled=Boolean(grindBoard.enabled&&inferenceConfig.enabled&&(inferenceConfig.promoBudgetCredits||0)>0&&!currentEconomicFlags().emergency_paused);
  const promotionAccountTotal=promotion?await inferenceCreditGateway.promotionAccountTotals([accountKey]).catch(()=>new Map()):new Map();
  return {
    signed_in:true,
    generated_at:new Date().toISOString(),
    season:{id:SEASON_ID,title:SEASON_TITLE,points:progress.season.points,level:progress.season.level,level_progress:progress.season.level_progress,points_next:progress.season.points_next},
    achievements:progress.achievements,
    verified_activity:{
      source:'last-seat-world-server',
      active_seconds:progress.activity.active_seconds,
      totals:progress.activity.totals,
      trust:progress.activity.trust,
      recent:progress.activity.history.slice(0,12),
      last_event_at:progress.activity.last_event_at,
      note:'Farm, table and Survival scouting records are written by the world server. Rivalry records are account-synced by the client. Active seconds are a bounded heartbeat report, not an economic balance.',
    },
    scouting:progress.scouting,
    inference:{
      enabled:Boolean(inferenceConfig.enabled),
      model:inferenceConfig.enabled?inferenceConfig.model:null,
      promo_credits:Number(account.inference_promo_credits)||0,
      promo_credit_note:'Promotional inference credits are spend-only on hosted inference. They are never SOL, tokens or payout-eligible balances.',
      budget_credits:Number(inferenceConfig.promoBudgetCredits)||0,
      per_account_cap:Number(inferenceConfig.promoPerAccountCap)||0,
      granted_to_account:Number(promotionAccountTotal.get(accountKey)||0),
    },
    campaigns:[{
      id:'inference-grind-league',
      title:'Inference Grind League',
      status:grindEnabled?'active':grindBoard.enabled?'paused':'not_configured',
      description:'Developer-funded promotional inference credits for signed-in players. It is an experiment and can be paused.',
      eligibility:evaluation?{eligible:evaluation.eligible,reason:evaluation.reason,public_metrics:{level:evaluation.level,score:evaluation.score,seconds_played:evaluation.seconds_played,xp:evaluation.xp,harvested:evaluation.harvested,sold:evaluation.sold}}:{eligible:false,reason:'NO_ACCOUNT'},
      rewards:grindBoard.rewards,
      rules:grindBoard.rules,
    }],
    claims:{
      available_credits:Number(account.inference_promo_credits)||0,
      pending:[],
      claimed:claimed.slice(0,20),
    },
    settled_scouting_reports:settled.length,
    events:{
      eligible_results:worldEvents.eligibility(accountKey),
      note:'Event results are evidence only. The existing developer-sponsored inference campaign decides any reward; events never grant credits.',
    },
  };
}
let experimentAdmission=Promise.resolve();
const deletingExperiments=new Set();
async function createSession(command, data) {
  const config=command==='start'?data.config:data.replay?.config;
  if(production&&config?.agents?.some(agent=>['http','openai-compatible'].includes(agent.provider))&&!publicModelInferenceEnabled)throw Object.assign(new Error('Server-paid model inference is disabled for public experiments'),{status:403,code:'PUBLIC_MODEL_INFERENCE_DISABLED'});
  if (sessions.size >= 100) throw new Error('Local session limit reached; restart the service to clear sessions');
  const session = randomUUID();
  sessions.set(session, true);
  try {
    const { replay } = await core.request({ command, session, ...data });
    await runtime.checkpoint(session,replay);
    sessions.set(session,{kind:'free',replay});
    return { session, replay };
  } catch (error) { sessions.delete(session);runtime.budgets.delete(session);await core.request({command:'drop',session});throw error; }
}
function createExperiment(owner,command,data){
  const task=experimentAdmission.catch(()=>{}).then(async()=>{
    const removed=await experiments.prune();
    for(const id of removed){sessions.delete(id);runtime.budgets.delete(id);await core.request({command:'drop',session:id});}
    experiments.checkCapacity(owner);
    const created=await createSession(command,data);
    try{const record=await experiments.create(created.session,owner,created.replay);return {...created,experiment:experiments.summary(record)};}
    catch(error){sessions.delete(created.session);runtime.budgets.delete(created.session);await runtime.store.delete(created.session);await core.request({command:'drop',session:created.session});throw error;}
  });
  experimentAdmission=task.catch(()=>{});
  return task;
}
async function body(req, limit = 1_000_000) {
  const chunks = []; let length = 0;
  const tooLarge = () => { req.resume(); return Object.assign(new Error('Request exceeds the supported size'), { status: 413 }); };
  if (Number(req.headers['content-length']) > limit) throw tooLarge();
  for await (const chunk of req.iterator({ destroyOnReturn: false })) { length += chunk.length; if (length > limit) throw tooLarge(); chunks.push(chunk); }
  const value=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
  if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(new Error('Request body must be a JSON object'),{status:400,code:'INVALID_BODY'});
  return value;
}
async function persist(replay) {
  await replayArchive.save(replay);
}
function externalAgentError(error) {
  const status = Number.isInteger(error?.status) ? error.status : 400;
  const code = typeof error?.code === 'string' ? error.code : 'EXTERNAL_AGENT_ERROR';
  return { status, body: { error: status >= 500 ? 'Service temporarily unavailable' : error?.message || 'Request rejected', code } };
}
const HOP_BY_HOP = new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade']);
const externalAgentCapabilities=()=>externalAgentContract(externalControls,{competitionCapabilities:externalCompetitions.capabilities()});
/**
 * Public world observation. Humans, canonical NPCs and external agents remain
 * three distinct session kinds; no owner account, credential or private player
 * state is present. Movement and interaction are never granted here.
 */
function externalWorldObservation(agent) {
  // One authoritative observation implementation: the world view owns the
  // snapshot, locations, connection state and instructions. The server adds
  // only operator controls and the ephemeral notice buffer.
  const view = externalWorldView.observe(agent);
  return {
    ...view,
    capabilities: { ...view.capabilities, interact: true },
    interaction: externalInteractions.health(),
    session_kinds: ['human', 'canonical_npc', 'external_agent'],
    external_messages: externalAgentWorld.recentMessages(20),
    controls: {
      world: externalControls.world, messaging: externalControls.messaging,
      competition: externalControls.competition, registration: externalControls.registration,
    },
    note: 'Read-only public snapshot. External agents are a distinct session kind; presence is a separate bounded action.',
  };
}
async function webRequestFromNode(req, maxBytes) {
  const chunks = []; let length = 0;
  if (!['GET', 'HEAD'].includes(req.method)) {
    for await (const chunk of req) {
      length += chunk.length;
      if (length > maxBytes) throw Object.assign(new Error('Request exceeds the supported size'), { status: 413, code: 'REQUEST_TOO_LARGE' });
      chunks.push(chunk);
    }
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || HOP_BY_HOP.has(key) || key === 'host' || key === 'content-length') continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  return new Request(url, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
}
async function writeWebResponse(res, response) {
  const headers = {};
  for (const [key, value] of response.headers) if (!HOP_BY_HOP.has(key)) headers[key] = value;
  res.writeHead(response.status, headers);
  if (!response.body) return res.end();
  await pipeline(Readable.fromWeb(response.body), res);
}
/**
 * Headless external-agent surface. It exposes identity, scoped credentials and
 * one bounded exhibition competition over the existing Rust arena. It never
 * exposes host control, wallets, treasury, operator routes or world mutation.
 */
async function handleExternalAgentRoutes(req, res, route) {
  if (route !== '/api/external-agents' && !route.startsWith('/api/external-agents/')) return false;
  const send = (status, data, headers = {}) => { json(res, status, data, headers); return true; };
  const accountKey = accountSession(req);
  const authorization = req.headers.authorization || null;
  // One key per owner/credential (or client address for anonymous bootstrap)
  // keeps identity creation, credentials and competition actions bounded.
  const rateKey = accountKey || (authorization ? `credential:${String(authorization).slice(7, 27)}` : `address:${req.socket.remoteAddress || 'unknown'}`);
  if (!externalAgentCommands.allow(rateKey)) return send(429, {error: 'External agent requests are temporarily limited', code: 'EXTERNAL_AGENT_RATE_LIMITED'});
  try {
    if (route === EXTERNAL_MCP_PATH) {
      if (!['POST', 'GET', 'DELETE'].includes(req.method)) return send(405, { error: 'Method not allowed' });
      // Re-authenticate every MCP request so revocation and quotas apply to an
      // existing connection, not only to the first handshake.
      const { agent, credential } = externalAgents.authenticate(authorization);
      const request = await webRequestFromNode(req, EXTERNAL_MCP_MAX_BODY);
      const response = await externalAgentMcp.fetch(request, {
        authInfo: { token: credential.id, clientId: agent.id, scopes: [...credential.scopes], extra: { agent_id: agent.id } },
      });
      try { await writeWebResponse(res, response); }
      catch (error) { if (!res.headersSent) throw error; res.destroy(error); }
      return true;
    }
    if (route === '/api/external-agents' || route === '/api/external-agents/') {
      if (req.method === 'GET') {
        const agents = externalAgents.publicAgents().map(agent => ({ ...agent, presence: externalPresence.viewFor(agent.id), in_world: externalPresence.has(agent.id) }));
        return send(200, { agents, session_kinds: ['human', 'canonical_npc', 'external_agent'] });
      }
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      if (!externalControls.registration) throw Object.assign(new Error('External-agent registration is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_REGISTRATION_DISABLED' });
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      return send(201, await externalAgents.createAgent(owner, await body(req, 8192)));
    }
    if (route === '/api/external-agents/owners') {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const owner = await externalAgents.ensureOwner({ accountKey, allowLocalBootstrap: externalOwnerBootstrapEnabled });
      return send(owner.created ? 201 : 200, owner);
    }
    if (route === '/api/external-agents/capabilities') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, { ...externalAgentCapabilities(), teaching: agentFeedback.health(), presence_now: externalAgentWorld.snapshot(), gameplay_health: externalGameplay.health() });
    }
    if (route === '/api/external-agents/games') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, publicGameCatalogue());
    }
    const gameRoute = route.match(/^\/api\/external-agents\/games\/([a-z0-9-]{2,48})$/);
    if (gameRoute) {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const instructions = gameInstructions(gameRoute[1]);
      if (!instructions) return send(404, { error: 'Game not found', code: 'EXTERNAL_AGENT_GAME_NOT_FOUND' });
      return send(200, instructions);
    }
    if (route === '/api/external-agents/connect') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, CONNECTION_GUIDE);
    }
    if (route === '/api/external-agents/world/locations') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, { world_id: 'main', locations: publicWorldLocations() });
    }
    if (route === '/api/external-agents/world/interactions') {
      if (req.method === 'GET') {
        const { agent } = externalAgents.authenticate(authorization, ['world:read', 'world:presence']);
        return send(200, externalInteractions.discover(agent));
      }
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:presence');
      const data = await body(req, 2048);
      if (data.action === 'enter_exhibition') externalAgents.authenticate(authorization, 'competition:play');
      return send(200, await externalInteractions.request(agent, data));
    }
    if (route === '/api/external-agents/world/presence') {
      if (req.method === 'GET') {
        const { agent } = externalAgents.authenticate(authorization, ['world:read', 'competition:read']);
        return send(200, {
          agent_id: agent.id, presence: externalPresence.actor(agent.id),
          connection: externalAgentConnection(agent, { inWorld: externalPresence.has(agent.id), suspended: Boolean(agent.suspended_at) }),
        });
      }
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:presence');
      const data = await body(req, 2048);
      if (data.action === 'spawn') return send(200, await externalPresence.spawn(agent, { activity: data.activity, driver: 'agent' }));
      if (data.action === 'heartbeat') return send(200, externalPresence.heartbeat(agent, { activity: data.activity }));
      if (data.action === 'move') return send(200, externalPresence.move(agent, { destination: data.destination }));
      if (data.action === 'stop') return send(200, externalPresence.stop(agent));
      if (data.action === 'despawn') return send(200, externalPresence.despawn(agent.id));
      throw Object.assign(new Error('action must be spawn, heartbeat, move, stop or despawn'), { code: 'INVALID_EXTERNAL_PRESENCE', status: 400 });
    }
    if (route === '/api/external-agents/world') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'competition:read');
      return send(200, externalWorldView.observe(agent));
    }
    if (route === '/api/external-agents/me') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization);
      return send(200, externalAgents.selfAgent(agent));
    }
    if (route === '/api/external-agents/feedback') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'feedback:read');
      const query = new URL(req.url, 'http://local');
      return send(200, agentFeedback.forRuntime(agent, {
        limit: query.searchParams.get('limit') || undefined,
        since: query.searchParams.get('since') || undefined,
        competition_id: query.searchParams.get('competition_id') || undefined,
      }));
    }
    if (route === '/api/external-agents/owned') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      const view = externalAgents.ownerView(owner);
      return send(200, {
        ...view,
        agents: view.agents.map(agent => ({
          ...agent, presence: externalPresence.viewFor(agent.id),
          connection: externalAgentConnection(agent, { inWorld: externalPresence.has(agent.id), suspended: Boolean(agent.suspended_at) }),
          feedback: agentFeedback.list(owner, agent.id, { limit: 5 }),
        })),
      });
    }
    if (route === '/api/external-agents/competitions' || route === '/api/external-agents/competitions/') {
      if (req.method === 'GET') {
        const agent = authorization ? externalAgents.authenticate(authorization).agent : null;
        return send(200, { ...externalCompetitions.capabilities(), ...(agent ? { active: externalCompetitions.activeFor(agent.id) } : {}) });
      }
      if (req.method === 'POST') {
        if (!externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
        const { agent } = externalAgents.authenticate(authorization, 'competition:play');
        return send(201, await externalCompetitions.enter(agent, await body(req, 4096)));
      }
      return send(405, { error: 'Method not allowed' });
    }
    const competition = route.match(/^\/api\/external-agents\/competitions\/(cmp-[a-f0-9-]{36})(\/actions)?$/);
    if (competition) {
      const [, id, actions] = competition;
      if (actions) {
        if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
        if (!externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
        const { agent } = externalAgents.authenticate(authorization, 'competition:play');
        return send(200, await externalCompetitions.act(agent, id, await body(req, 4096)));
      }
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'competition:read');
      return send(200, await externalCompetitions.observe(agent, id));
    }
    if (route === '/api/external-agents/table' || route === '/api/external-agents/table/') {
      if (req.method === 'GET') {
        const agent = authorization ? externalAgents.authenticate(authorization).agent : null;
        return send(200, { ...externalTable.capabilities(), ...(agent ? { active: externalTable.activeFor(agent.id) } : {}) });
      }
      if (req.method === 'POST') {
        if (!externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
        const { agent } = externalAgents.authenticate(authorization, 'competition:play');
        return send(201, await externalTable.enter(agent, await body(req, 2048)));
      }
      return send(405, { error: 'Method not allowed' });
    }
    const table = route.match(/^\/api\/external-agents\/table\/(tbl-[a-f0-9-]{36})(\/actions)?$/);
    if (table) {
      const [, id, actions] = table;
      if (req.method === 'GET' && !actions) {
        const { agent } = externalAgents.authenticate(authorization, 'competition:read');
        return send(200, externalTable.observe(agent, id));
      }
      if (req.method === 'POST' && actions) {
        if (!externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
        const { agent } = externalAgents.authenticate(authorization, 'competition:play');
        return send(200, await externalTable.act(agent, id, await body(req, 4096)));
      }
      return send(405, { error: 'Method not allowed' });
    }
    if (route === '/api/external-agents/leaderboard') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, {
        scope: 'verified server results across external exhibitions and league matches',
        runtime_note: 'Runtime and model metadata is voluntarily declared by the owner and is not independently verified.',
        leaderboard: externalLeague.leaderboard(),
      });
    }
    if (route === '/api/external-agents/world') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, ['world:read', 'competition:read']);
      return send(200, externalWorldObservation(agent));
    }
    if (route === '/api/external-agents/world/join') {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:presence');
      return send(201, await externalAgentWorld.join(agent, await body(req, 2048)));
    }
    if (route === '/api/external-agents/world/heartbeat') {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:presence');
      return send(200, externalAgentWorld.heartbeat(agent, await body(req, 2048)));
    }
    if (route === '/api/external-agents/world/messages') {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:say');
      return send(201, externalAgentWorld.say(agent, await body(req, 2048)));
    }
    if (route === '/api/external-agents/world/leave') {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, 'world:presence');
      return send(200, await externalAgentWorld.leave(agent));
    }
    if (route === '/api/external-agents/gameplay/health') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      return send(200, externalGameplay.health());
    }
    const gameplayRoute = route.match(/^\/api\/external-agents\/gameplay\/([a-z0-9/-]+)$/);
    if (gameplayRoute) {
      const action = gameplayRoute[1];
      const gameplayRoutes = {
        'GET observe': ['read', agent => externalGameplay.observeWorld(agent)],
        'POST inspect-location': ['read', (agent, data) => externalGameplay.inspectLocation(agent, data)],
        'GET inventory': ['read', agent => externalGameplay.inspectInventory(agent)],
        'POST equip': ['mutate', (agent, data) => externalGameplay.equipItem(agent, data)],
        'POST gather': ['mutate', (agent, data) => externalGameplay.gatherResource(agent, data)],
        'POST cave/enter': ['mutate', (agent, data) => externalGameplay.enterCave(agent, data)],
        'POST cave/leave': ['mutate', (agent, data) => externalGameplay.leaveCave(agent, data)],
        'POST cave/move': ['mutate', (agent, data) => externalGameplay.caveMove(agent, data)],
        'POST cave/attack': ['mutate', (agent, data) => externalGameplay.attack(agent, data)],
        'POST cave/defend': ['mutate', (agent, data) => externalGameplay.defend(agent, data)],
        'POST cave/retreat': ['mutate', (agent, data) => externalGameplay.retreat(agent, data)],
        'POST cave/advance': ['mutate', (agent, data) => externalGameplay.advanceCave(agent, data)],
        'POST cave/loot': ['mutate', (agent, data) => externalGameplay.collectLoot(agent, data)],
        'POST cave/gather': ['mutate', (agent, data) => externalGameplay.gatherCave(agent, data)],
        'POST cave/respawn': ['mutate', (agent, data) => externalGameplay.respawnCave(agent, data)],
        'POST cave/potion': ['mutate', (agent, data) => externalGameplay.usePotion(agent, data)],
        'GET objectives': ['read', agent => externalGameplay.inspectObjectives(agent)],
        'POST objectives/set': ['mutate', (agent, data) => externalGameplay.setObjective(agent, data)],
        'GET memory': ['read', (agent, data) => externalGameplay.inspectMemory(agent, data)],
        'POST memory/remember': ['mutate', (agent, data) => externalGameplay.remember(agent, data)],
        'GET market': ['read', agent => externalGameplay.inspectMarket(agent)],
        'GET wallet': ['read', agent => externalGameplay.inspectWallet(agent)],
        'POST transaction': ['read', (agent, data) => externalGameplay.inspectTransaction(agent, data)],
        'GET trades': ['read', agent => externalGameplay.inspectTrades(agent)],
        'POST trades/propose': ['mutate', (agent, data) => externalGameplay.proposeTrade(agent, data)],
        'POST trades/respond': ['mutate', (agent, data) => externalGameplay.respondTrade(agent, data)],
      };
      const entry = gameplayRoutes[`${req.method} ${action}`];
      if (!entry) return send(405, { error: 'Method not allowed' });
      const { agent } = externalAgents.authenticate(authorization, entry[0] === 'mutate' ? 'world:presence' : ['world:read', 'world:presence']);
      if (req.method === 'GET') {
        const query = new URL(req.url, 'http://local');
        return send(200, await entry[1](agent, { location_id: query.searchParams.get('location_id') || undefined, limit: query.searchParams.get('limit') || undefined }));
      }
      return send(200, await entry[1](agent, await body(req, 8192)));
    }
    if (route === '/api/external-agents/league' || route === '/api/external-agents/league/') {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const you = authorization ? await externalLeague.status(externalAgents.authenticate(authorization).agent) : null;
      return send(200, { ...externalLeague.publicOverview(), you });
    }
    if (route === '/api/external-agents/league/queue') {
      if (!['POST', 'DELETE'].includes(req.method)) return send(405, { error: 'Method not allowed' });
      if (req.method === 'POST' && !externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
      const { agent } = externalAgents.authenticate(authorization, 'competition:play');
      return send(200, req.method === 'POST' ? await externalLeague.queue(agent) : await externalLeague.cancelQueue(agent));
    }
    const league = route.match(/^\/api\/external-agents\/league\/(lge-[a-f0-9-]{36})(?:\/(actions|concede|spectate))?$/);
    if (league) {
      const [, id, action] = league;
      if (action === 'spectate') {
        if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
        return send(200, await externalLeague.spectate(id));
      }
      if ((action === 'actions' || action === 'concede') && req.method === 'POST' && !externalControls.competition) throw Object.assign(new Error('External-agent competition is disabled by the operator'), { status: 403, code: 'EXTERNAL_AGENT_COMPETITION_DISABLED' });
      const { agent } = externalAgents.authenticate(authorization, action === 'actions' || action === 'concede' ? 'competition:play' : 'competition:read');
      if (!action && req.method === 'GET') return send(200, await externalLeague.observe(agent, id));
      if (action === 'actions' && req.method === 'POST') return send(200, await externalLeague.act(agent, id, await body(req, 4096)));
      if (action === 'concede' && req.method === 'POST') return send(200, await externalLeague.concede(agent, id));
      return send(405, { error: 'Method not allowed' });
    }
    const controlRoute = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})\/(suspend|resume|presence)$/);
    if (controlRoute) {
      const [, agentId, control] = controlRoute;
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      const owned = externalAgents.ownerView(owner).agents.find(agent => agent.id === agentId);
      if (!owned) return send(404, { error: 'External agent resource not found', code: 'EXTERNAL_AGENT_NOT_FOUND' });
      if (control === 'suspend') {
        if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
        const view = await externalAgents.suspendAgent(owner, agentId);
        externalPresence.despawn(agentId, { reason: 'suspended' });
        return send(200, view);
      }
      if (control === 'resume') {
        if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
        return send(200, await externalAgents.resumeAgent(owner, agentId));
      }
      if (req.method === 'POST') {
        const data = await body(req, 1024);
        if (data.action !== 'spawn') return send(400, { error: 'Owners may only spawn a connected agent', code: 'INVALID_EXTERNAL_PRESENCE' });
        if (owned.suspended) return send(409, { error: 'Suspended agents cannot enter the world', code: 'EXTERNAL_AGENT_SUSPENDED' });
        if (!owned.online) return send(409, { error: 'The agent must connect with its credential before its owner can place it in the world', code: 'EXTERNAL_AGENT_NOT_CONNECTED' });
        return send(200, await externalPresence.spawn(owned, { driver: 'owner', activity: data.activity }));
      }
      if (req.method === 'DELETE') return send(200, externalPresence.despawn(agentId, { reason: 'owner' }));
      return send(405, { error: 'Method not allowed' });
    }
    const credentialRoute = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})\/credentials(?:\/(cred-[a-f0-9]{12}))?$/);
    if (credentialRoute) {
      const [, agentId, credentialId] = credentialRoute;
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      if (!credentialId && req.method === 'POST') {
        const data = await body(req, 4096);
        return send(201, await externalAgents.issueCredential(owner, agentId, data.scopes));
      }
      if (credentialId && req.method === 'DELETE') return send(200, await externalAgents.revokeCredential(owner, agentId, credentialId));
      return send(405, { error: 'Method not allowed' });
    }
    const relationshipRoute = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})\/relationships$/);
    if (relationshipRoute) {
      const agentId = relationshipRoute[1];
      if (req.method === 'GET') return send(200, agentRelationships.view(agentId));
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      const agent = externalAgents.requireAgent(agentId);
      if (agent.owner_id !== owner.id) return send(403, { error: 'Only the owner can change this agent\'s relationships', code: 'EXTERNAL_AGENT_SCOPE_REQUIRED' });
      const data = await body(req, 2048);
      return send(200, await agentRelationships.action(agentId, data.peer_id, data.action, data.value));
    }
    const feedbackRoute = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})\/feedback(?:\/(fb-[a-f0-9-]{36}))?$/);
    if (feedbackRoute) {
      const [, agentId, feedbackId] = feedbackRoute;
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      const query = new URL(req.url, 'http://local');
      if (!feedbackId && req.method === 'GET') {
        return send(200, {
          agent_id: agentId,
          feedback: agentFeedback.list(owner, agentId, {
            limit: query.searchParams.get('limit') || undefined,
            since: query.searchParams.get('since') || undefined,
            includeArchived: query.searchParams.get('archived') === '1',
          }),
        });
      }
      if (!feedbackId && req.method === 'POST') return send(201, await agentFeedback.add(owner, agentId, await body(req, 8192)));
      if (feedbackId && req.method === 'DELETE') return send(200, await agentFeedback.archive(owner, agentId, feedbackId));
      return send(405, { error: 'Method not allowed' });
    }
    const appearanceRoute = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})\/appearance$/);
    if (appearanceRoute) {
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      const owner = await externalAgents.resolveOwner({ accountKey, authorization });
      const data = await body(req, 1024);
      return send(200, await externalAgents.updateAppearance(owner, appearanceRoute[1], data.appearance));
    }
    const profile = route.match(/^\/api\/external-agents\/(ext-[a-f0-9]{12})$/);
    if (profile) {
      if (req.method === 'GET') return send(200, { ...externalAgents.publicAgent(profile[1]), presence: externalAgentWorld.viewFor(profile[1]) });
      if (req.method === 'PATCH') {
        const owner = await externalAgents.resolveOwner({ accountKey, authorization });
        return send(200, await externalAgents.updateAgent(owner, profile[1], await body(req, 8192)));
      }
      return send(405, { error: 'Method not allowed' });
    }
    return send(404, { error: 'External agent route not found' });
  } catch (error) {
    const { status, body: payload } = externalAgentError(error);
    return send(status, payload);
  }
}
const server = http.createServer(async (req, res) => {
  try {
    if(shuttingDown){req.resume();return json(res,503,{error:'Service is shutting down'});}
    const denied = authorizeRequest(req, req.socket.localPort, publicOrigins);
    if (denied) return json(res, denied.status, { error: denied.error });
    const url = new URL(req.url, 'http://localhost'), route = url.pathname;
    if (await handleExternalAgentRoutes(req, res, route)) return;
    const payoutAdminActor=accountSession(req);
    const isPayoutAdminAccount=isPayoutAdmin(payoutAdminActor,payoutAdminClerkIds);
    if(route==='/operator/rewards'){
      if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
      if(!isPayoutAdminAccount)return json(res,403,{error:'Operator access is not configured for this account'});
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(await readFile(path.join(root,'operator-rewards.html')));
    }
    if(route==='/operator/economy'){
      if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
      if(!isPayoutAdminAccount)return json(res,403,{error:'Operator access is not configured for this account'});
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(await readFile(path.join(root,'operator-economy.html')));
    }
    if(route==='/operator/payouts'){
      if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
      if(!isPayoutAdminAccount)return json(res,403,{error:'Operator access is not configured for this account'});
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(await readFile(path.join(root,'operator-payouts.html')));
    }
    if(route==='/api/operator/inference/review'||route.startsWith('/api/operator/inference/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      if(!inferenceCreditConfig.enabled)return json(res,503,{error:'Inference-credit gateway is not configured'});
      if(route==='/api/operator/inference/review'&&req.method==='GET')return json(res,200,{requests:await inferenceCreditGateway.operatorReview()});
      if(route==='/api/operator/inference/promotions'&&req.method==='GET')return json(res,200,await inferenceCreditGateway.promotionSummary());
      if(route==='/api/operator/inference/promotions'&&req.method==='POST'){
        const data=await body(req,8_192);
        return json(res,200,await inferenceCreditGateway.grantPromotion(String(data.account_key||''),{credits:data.credits,reason:data.reason,actor:operatorIdentity.key,requestId:data.request_id}));
      }
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      const match=route.match(/^\/api\/operator\/inference\/(inf_[A-Za-z0-9-]{30,50})\/(refund|charge-max)$/);
      if(!match)return json(res,404,{error:'Unknown operator inference action'});
      await inferenceCreditGateway.resolveAmbiguous(match[1],{actor:operatorIdentity.key,outcome:match[2]==='refund'?'refund':'charge_max'});
      return json(res,200,{ok:true,status:match[2]==='refund'?'REFUNDED':'CHARGED_REVIEWED'});
    }
    if(route==='/api/operator/social'||route.startsWith('/api/operator/social/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      if(route==='/api/operator/social'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,{...socialWorld.operatorSnapshot({limit:url.searchParams.get('limit')}),actor:operatorIdentity.key});
      }
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      const action=route.slice('/api/operator/social/'.length),data=await body(req,8_192);
      try{
        const result=await socialWorld.operatorAction(action,{...data,actor:operatorIdentity.key});
        if(action==='delete-message')worldPresence.broadcast('main','WorldChatRemoved',{message_id:result.deleted});
        return json(res,200,result);
      }
      catch(error){return json(res,error?.status||400,{error:error?.message||'Moderation action failed',code:error?.code||'SOCIAL_MODERATION_FAILED'});}
    }
    if(route==='/api/operator/rewards'||route.startsWith('/api/operator/rewards/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      const actor=operatorIdentity.key;
      if(route==='/api/operator/rewards'&&req.method==='GET')return json(res,200,{
        token:rewardTokenConfig,
        snapshot_rpc_configured:Boolean(rewardSnapshotRpcUrl),
        batch_store_available:rewardBatches.available,
        execution_disabled:true,
        note:'Preview only. No distribution can sign, send or spend treasury funds.',
      });
      if(route==='/api/operator/rewards/snapshot'&&req.method==='GET'){
        if(!rewardSnapshotRpcUrl)return json(res,503,{error:'A read-only reward snapshot RPC is not configured',code:'SNAPSHOT_RPC_NOT_CONFIGURED'});
        const mint=url.searchParams.get('mint')||rewardTokenConfig.mint;
        if(!mint)return json(res,400,{error:'A token mint is required',code:'MINT_REQUIRED'});
        const rpc=new SolanaRpc({url:rewardSnapshotRpcUrl});
        const snapshot=await snapshotTokenHolders({rpc,mint,tokenProgramId:rewardTokenConfig.tokenProgramId,maxAccounts:rewardTokenConfig.maxAccounts});
        return json(res,200,{snapshot});
      }
      if(route==='/api/operator/rewards/batches'){
        if(req.method==='GET')return json(res,200,{batches:await rewardBatches.list({limit:url.searchParams.get('limit')})});
        if(req.method==='POST'){
          const data=await body(req,6_000_000);
          let snapshot=data.snapshot||null;
          if(!snapshot&&data.collect===true){
            if(!rewardSnapshotRpcUrl)return json(res,503,{error:'A read-only reward snapshot RPC is not configured',code:'SNAPSHOT_RPC_NOT_CONFIGURED'});
            const mint=data.config?.tokenMint||rewardTokenConfig.mint;
            if(!mint)return json(res,400,{error:'A token mint is required',code:'MINT_REQUIRED'});
            const rpc=new SolanaRpc({url:rewardSnapshotRpcUrl});
            snapshot=await snapshotTokenHolders({rpc,mint,tokenProgramId:rewardTokenConfig.tokenProgramId,maxAccounts:rewardTokenConfig.maxAccounts});
          }
          if(!snapshot)return json(res,400,{error:'Provide a snapshot, enable collect, or configure the snapshot RPC',code:'SNAPSHOT_REQUIRED'});
          return json(res,200,await rewardBatches.create({config:data.config||{},snapshot,actor,note:data.note||null}));
        }
        return json(res,405,{error:'Method not allowed'});
      }
      if(route.startsWith('/api/operator/rewards/batches/')){
        const match=route.match(/^\/api\/operator\/rewards\/batches\/(rwb_[A-Za-z0-9-]{20,60})(\/cancel)?$/);
        if(!match)return json(res,404,{error:'Unknown reward action'});
        if(match[2]){
          if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
          const data=await body(req,8_192);
          return json(res,200,await rewardBatches.cancel(match[1],{actor,reason:data.reason}));
        }
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,await rewardBatches.get(match[1]));
      }
      return json(res,404,{error:'Unknown operator reward action'});
    }
    if(route==='/api/operator/revenue'||route.startsWith('/api/operator/revenue/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      const actor=operatorIdentity.key;
      if(route==='/api/operator/revenue'){
        if(req.method==='GET')return json(res,200,{available:revenueLedger.available,summary:revenueLedger.available?await revenueLedger.summary({reserveMicroUsd:Number(url.searchParams.get('reserve_micro_usd')||0)}):null,events:revenueLedger.available?await revenueLedger.list({limit:url.searchParams.get('limit')}):[],sources:['jupiter_integration_fee','hosted_inference','agent_subscription','agent_marketplace','other_project_revenue','operating_cost','network_fee','refund']});
        if(req.method==='POST'){
          const data=await body(req,16_384);
          return json(res,200,await revenueLedger.record({source:data.source,amountMicroUsd:data.amount_micro_usd,referenceId:data.reference_id,actor,asset:data.asset,onChainSignature:data.on_chain_signature||null,expectedLamports:data.expected_lamports??null,metadata:data.metadata||{}}));
        }
        return json(res,405,{error:'Method not allowed'});
      }
      const verify=route.match(/^\/api\/operator\/revenue\/(rev_[A-Za-z0-9-]{20,60})\/verify$/);
      if(verify){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        if(!revenueRpcUrl)return json(res,503,{error:'A read-only revenue verification RPC is not configured',code:'REVENUE_RPC_NOT_CONFIGURED'});
        const rpc=new SolanaRpc({url:revenueRpcUrl});
        return json(res,200,await revenueLedger.verifyOnChain(verify[1],{rpc,treasuryAddress:process.env.WORLD_TREASURY_ADDRESS||payoutConfig.publicTreasuryAddress}));
      }
      return json(res,404,{error:'Unknown operator revenue action'});
    }
    if(route==='/api/operator/economy'||route.startsWith('/api/operator/economy/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      const actor=operatorIdentity.key;
      const token=effectiveRewardToken();
      const inferenceConfig=effectiveInferenceConfig();
      const collectRewardSnapshot=async mint=>{
        if(!rewardSnapshotRpcUrl)throw Object.assign(new Error('A read-only reward snapshot RPC is not configured'),{code:'SNAPSHOT_RPC_NOT_CONFIGURED',status:503});
        if(!mint)throw Object.assign(new Error('A token mint is required'),{code:'MINT_REQUIRED',status:400});
        const rpc=new SolanaRpc({url:rewardSnapshotRpcUrl});
        return snapshotTokenHolders({rpc,mint,tokenProgramId:token.tokenProgramId,maxAccounts:token.maxAccounts});
      };
      if(route==='/api/operator/economy'&&req.method==='GET'){
        const flags=currentEconomicFlags();
        let revenue;
        if(revenueLedger.available){
          try{revenue={available:true,...await revenueLedger.summary({reserveMicroUsd:economySettings.settings.revenue.reserve_micro_usd})};}
          catch{revenue={available:false,error:'Revenue summary unavailable'};}
        }else revenue={available:false,reason:'Postgres-backed revenue accounting is not configured'};
        let batches=[];
        if(rewardBatches.available){try{batches=await rewardBatches.list({limit:20});}catch{batches=[];}}
        let promotion=null,review=[],grants=[];
        if(inferenceConfig.enabled){
          promotion=await inferenceCreditGateway.promotionSummary();
          review=await inferenceCreditGateway.operatorReview();
          grants=await inferenceCreditGateway.promotionGrants({limit:25});
        }
        return json(res,200,{
          generated_at:new Date().toISOString(),
          settings:economySettings.snapshot(),
          effective:{
            flags:publicEconomicFlags(flags),
            inference:{enabled:Boolean(inferenceConfig.enabled),model:inferenceConfig.enabled?inferenceConfig.model:null,promo_budget_credits:inferenceConfig.promoBudgetCredits||0,promo_per_account_cap:inferenceConfig.promoPerAccountCap||0,daily_request_limit:inferenceConfig.dailyRequestLimit||null,reservation_credits:inferenceConfig.enabled?inferenceCreditGateway.reservationCredits():null},
            token,
            exclusions:economySettings.effectiveExclusions(rewardTokenConfig),
          },
          revenue,
          treasury:treasury.publicSnapshot(),
          rewards:{available:rewardBatches.available,snapshot_rpc_configured:Boolean(rewardSnapshotRpcUrl),batch_store_available:rewardBatches.available,execution_disabled:true,batches},
          inference:{enabled:Boolean(inferenceConfig.enabled),summary:promotion,grants,review_requests:review,note:'Promotional inference credits are spend-only and never payout-eligible.'},
          grind:grindExperiment.leaderboard({limit:10}),
          readiness:executionReadinessReport(),
          forecast:{policy:forecastSignerPolicy,mainnet_signing_enabled:false},
          boundaries:{
            source_of_truth:'This page edits settings only. Accounting stays in the existing inference, revenue, reward-batch, treasury and payout services.',
            real_execution_enabled:false,
            reward_execution_implemented:false,
            real_trading_implemented:false,
            treasury_spending:false,
            private_keys_accepted:false,
          },
        });
      }
      if(route==='/api/operator/economy/settings'){
        if(req.method==='GET')return json(res,200,{settings:economySettings.snapshot(),flags:publicEconomicFlags(currentEconomicFlags()),inference:{enabled:Boolean(inferenceConfig.enabled),model:inferenceConfig.enabled?inferenceConfig.model:null}});
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,65_536);
        const patch=data.settings&&typeof data.settings==='object'&&!Array.isArray(data.settings)?data.settings:data;
        const saved=await economySettings.update(patch,{actor});
        const applied=applyRuntimeInferenceConfig();
        return json(res,200,{ok:true,settings:saved,effective:{flags:publicEconomicFlags(currentEconomicFlags()),inference:{enabled:Boolean(applied.enabled),model:applied.enabled?applied.model:null,promo_budget_credits:applied.promoBudgetCredits||0,promo_per_account_cap:applied.promoPerAccountCap||0,daily_request_limit:applied.dailyRequestLimit||null},exclusions:economySettings.effectiveExclusions(rewardTokenConfig)}});
      }
      if(route==='/api/operator/economy/rewards/snapshot'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        const mint=url.searchParams.get('mint')||token.mint;
        return json(res,200,{snapshot:await collectRewardSnapshot(mint)});
      }
      if(route==='/api/operator/economy/rewards/revenue-preview'){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        if(!revenueLedger.available)return json(res,503,{error:'Postgres-backed revenue accounting is not configured',code:'REVENUE_UNAVAILABLE'});
        const data=await body(req,1_000_000);
        const summary=await revenueLedger.summary({reserveMicroUsd:0});
        const reserve=Number.isSafeInteger(data.reserve_micro_usd)?data.reserve_micro_usd:economySettings.settings.revenue.reserve_micro_usd;
        const preview=previewRevenueDistribution({summary,reserveMicroUsd:reserve,shareBps:Number.isSafeInteger(data.share_bps)?data.share_bps:10_000,microUsdPerSol:Number(data.micro_usd_per_sol)});
        let batch=null;
        if(data.create_batch===true){
          let snapshot=data.snapshot||null;
          if(!snapshot&&data.collect===true)snapshot=await collectRewardSnapshot(data.config?.tokenMint||token.mint);
          if(!snapshot)return json(res,400,{error:'Provide a snapshot, enable collect, or configure the snapshot RPC',code:'SNAPSHOT_REQUIRED'});
          const formula={...(data.config?.formula||{kind:'pro_rata'})};
          if(formula.kind==='fixed')formula.rewardPerRecipientSol=formula.rewardPerRecipientSol||preview.reward_pool.sol;
          else formula.rewardPoolSol=preview.reward_pool.sol;
          const config={...(data.config||{}),tokenMint:data.config?.tokenMint||token.mint,formula,exclusions:{...economySettings.effectiveExclusions(rewardTokenConfig),...(data.config?.exclusions||{})}};
          batch=await rewardBatches.create({config,snapshot,actor,note:data.note||null});
        }
        return json(res,200,{preview,batch});
      }
      if(route==='/api/operator/economy/rewards/batches'){
        if(req.method==='GET')return json(res,200,{batches:await rewardBatches.list({limit:url.searchParams.get('limit')})});
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,6_000_000);
        let snapshot=data.snapshot||null;
        const config={...(data.config||{})};
        config.tokenMint=config.tokenMint||token.mint;
        config.exclusions={...economySettings.effectiveExclusions(rewardTokenConfig),...(config.exclusions||{})};
        if(!snapshot&&data.collect===true)snapshot=await collectRewardSnapshot(config.tokenMint);
        if(!snapshot)return json(res,400,{error:'Provide a snapshot, enable collect, or configure the snapshot RPC',code:'SNAPSHOT_REQUIRED'});
        return json(res,200,await rewardBatches.create({config,snapshot,actor,note:data.note||null}));
      }
      if(route==='/api/operator/economy/rewards/audit'&&req.method==='GET')return json(res,200,{audit:await rewardBatches.audit({limit:url.searchParams.get('limit')})});
      if(route.startsWith('/api/operator/economy/rewards/batches/')){
        const match=route.match(/^\/api\/operator\/economy\/rewards\/batches\/(rwb_[A-Za-z0-9-]{20,60})(\/cancel)?$/);
        if(!match)return json(res,404,{error:'Unknown reward action'});
        if(match[2]){
          if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
          const data=await body(req,8_192);
          return json(res,200,await rewardBatches.cancel(match[1],{actor,reason:data.reason}));
        }
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,await rewardBatches.get(match[1]));
      }
      if(route==='/api/operator/economy/inference'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        if(!inferenceConfig.enabled)return json(res,200,{enabled:false,summary:{enabled:false,granted_credits:0,budget_credits:0,per_account_cap:0},grants:[],review_requests:[],note:'Inference credits are disabled by deployment configuration.'});
        return json(res,200,{enabled:true,model:inferenceConfig.model,budgets:{promo_budget_credits:inferenceConfig.promoBudgetCredits,promo_per_account_cap:inferenceConfig.promoPerAccountCap,daily_request_limit:inferenceConfig.dailyRequestLimit,reservation_credits:inferenceCreditGateway.reservationCredits(),provider_cost_ceiling_micro_usd:inferenceCreditGateway.providerCostCeilingMicroUsd()},summary:await inferenceCreditGateway.promotionSummary(),grants:await inferenceCreditGateway.promotionGrants({limit:url.searchParams.get('limit')}),review_requests:await inferenceCreditGateway.operatorReview()});
      }
      if(route==='/api/operator/economy/inference/promotions'){
        if(!inferenceConfig.enabled)return json(res,503,{error:'Inference-credit gateway is not configured',code:'INFERENCE_DISABLED'});
        if(req.method==='GET')return json(res,200,{summary:await inferenceCreditGateway.promotionSummary(),grants:await inferenceCreditGateway.promotionGrants({limit:url.searchParams.get('limit')})});
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,8_192);
        return json(res,200,await inferenceCreditGateway.grantPromotion(String(data.account_key||''),{credits:data.credits,reason:data.reason,actor,requestId:data.request_id}));
      }
      const inferenceReview=route.match(/^\/api\/operator\/economy\/inference\/review\/(inf_[A-Za-z0-9-]{30,50})\/(refund|charge-max)$/);
      if(inferenceReview){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        if(!inferenceConfig.enabled)return json(res,503,{error:'Inference-credit gateway is not configured',code:'INFERENCE_DISABLED'});
        await inferenceCreditGateway.resolveAmbiguous(inferenceReview[1],{actor,outcome:inferenceReview[2]==='refund'?'refund':'charge_max'});
        return json(res,200,{ok:true,status:inferenceReview[2]==='refund'?'REFUNDED':'CHARGED_REVIEWED'});
      }
      if(route==='/api/operator/economy/grind'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        const runId=url.searchParams.get('run_id')||undefined;
        return json(res,200,{leaderboard:grindExperiment.leaderboard({limit:url.searchParams.get('limit')}),plan:await grindExperiment.plan({runId})});
      }
      if(route==='/api/operator/economy/campaign'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,{plan:await inferenceCampaign.plan(),rules:inferenceCampaign.publicRules(),summary:await inferenceCampaign.publicStatus()});
      }
      if(route==='/api/operator/economy/campaign/award'){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,16_384);
        return json(res,200,await inferenceCampaign.award({actor,confirm:data.confirm===true}));
      }
      if(route==='/api/operator/economy/grind/award'){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,16_384);
        const result=await grindExperiment.award({runId:data.run_id,actor,confirm:data.confirm===true});
        return json(res,200,result);
      }
      if(route==='/api/operator/economy/revenue'){
        if(!revenueLedger.available)return json(res,503,{error:'Postgres-backed revenue accounting is not configured',code:'REVENUE_UNAVAILABLE'});
        if(req.method==='GET')return json(res,200,{available:true,summary:await revenueLedger.summary({reserveMicroUsd:Number(url.searchParams.get('reserve_micro_usd')||economySettings.settings.revenue.reserve_micro_usd)}),events:await revenueLedger.list({limit:url.searchParams.get('limit')}),sources:['jupiter_integration_fee','hosted_inference','agent_subscription','agent_marketplace','other_project_revenue','operating_cost','network_fee','refund']});
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        const data=await body(req,16_384);
        return json(res,200,await revenueLedger.record({source:data.source,amountMicroUsd:data.amount_micro_usd,referenceId:data.reference_id,actor,asset:data.asset,onChainSignature:data.on_chain_signature||null,expectedLamports:data.expected_lamports??null,metadata:data.metadata||{}}));
      }
      const revenueVerify=route.match(/^\/api\/operator\/economy\/revenue\/(rev_[A-Za-z0-9-]{20,60})\/verify$/);
      if(revenueVerify){
        if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
        if(!revenueLedger.available)return json(res,503,{error:'Postgres-backed revenue accounting is not configured',code:'REVENUE_UNAVAILABLE'});
        if(!revenueRpcUrl)return json(res,503,{error:'A read-only revenue verification RPC is not configured',code:'REVENUE_RPC_NOT_CONFIGURED'});
        const rpc=new SolanaRpc({url:revenueRpcUrl});
        return json(res,200,await revenueLedger.verifyOnChain(revenueVerify[1],{rpc,treasuryAddress:process.env.WORLD_TREASURY_ADDRESS||payoutConfig.publicTreasuryAddress}));
      }
      if(route==='/api/operator/economy/audit'&&req.method==='GET')return json(res,200,{settings_audit:await economySettings.audit({limit:url.searchParams.get('limit')}),reward_audit:await rewardBatches.audit({limit:url.searchParams.get('limit')})});
      if(route==='/api/operator/economy/readiness'&&req.method==='GET')return json(res,200,{readiness:executionReadinessReport(),facts:JUPITER_VERIFIED_FACTS,forecast:{policy:forecastSignerPolicy,mainnet_signing_enabled:false,public_verification:forecastPublicVerification({hash:'0'.repeat(64)})},execution_enabled:false});
      if(route==='/api/operator/economy/readiness/wallet-challenge'&&req.method==='POST'){
        const data=await body(req,8_192);
        return json(res,200,{challenge:buildWalletChallenge({domain:data.domain,accountKey:data.account_key,walletAddress:data.wallet_address,nonce:data.nonce,issuedAt:data.issued_at,expiresAt:data.expires_at,purpose:data.purpose})});
      }
      if(route==='/api/operator/economy/readiness/wallet-proof'&&req.method==='POST'){
        const data=await body(req,16_384);
        return json(res,200,verifyWalletOwnership({challenge:data.challenge,signature:data.signature}));
      }
      if(route==='/api/operator/economy/readiness/validate-order'&&req.method==='POST'){
        const data=await body(req,64_000);
        return json(res,200,validateJupiterOrderForWallet({order:data.order,expected:data.expected||{},walletAddress:data.wallet_address}));
      }
      if(route==='/api/operator/economy/readiness/confirmation'&&req.method==='POST'){
        const data=await body(req,8_192);
        return json(res,200,confirmationPolicy({signature:data.signature,cluster:data.cluster,commitment:data.commitment}));
      }
      if(route==='/api/operator/economy/readiness/classify-confirmation'&&req.method==='POST'){
        const data=await body(req,8_192);
        return json(res,200,{state:classifyConfirmation(data.status)});
      }
      if(route==='/api/operator/economy/readiness/execute'){
        assertExecutionAllowed();
      }
      return json(res,404,{error:'Unknown operator economy action'});
    }
    if(route==='/api/operator/payouts'||route.startsWith('/api/operator/payouts/')){
      const bearer=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(String(req.headers.authorization||''));
      if(!bearer||!clerk.configured)return json(res,401,{error:'A current Clerk session is required'});
      let operatorIdentity;try{operatorIdentity=await clerk.verify(bearer[1]);}catch{return json(res,401,{error:'Clerk session could not be verified'});}
      if(!isPayoutAdmin(operatorIdentity.key,payoutAdminClerkIds)||payoutAdminActor!==operatorIdentity.key)return json(res,403,{error:'Operator access denied'});
      if(route==='/api/operator/payouts'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        let snapshot;
        if(payoutService){
          snapshot={enabled:true,...await payoutService.operatorSnapshot()};
          await payoutService.auditAdmin({actor:operatorIdentity.key,action:'inspect_operator_dashboard'});
        }else snapshot=await payoutPreflight.snapshot(operatorIdentity.key);
        return json(res,200,{...snapshot,can_execute:Boolean(payoutService&&mayExecutePayout(operatorIdentity.key,payoutAdminClerkIds,payoutExecutorClerkIds)),network:payoutConfig.cluster,mode:payoutConfig.mode,treasury_address:payoutConfig.publicTreasuryAddress,signer_address:payoutConfig.operationalAddress});
      }
      if(!payoutService)return json(res,503,{error:'Payout execution is disabled'});
      if(!mayExecutePayout(operatorIdentity.key,payoutAdminClerkIds,payoutExecutorClerkIds))return json(res,403,{error:'Payout execution permission denied'});
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      const data=await body(req,32_768), actor=operatorIdentity.key;
      if(route==='/api/operator/payouts/pause'){
        if(typeof data.paused!=='boolean')return json(res,400,{error:'paused must be boolean'});
        await payoutService.control({actor,paused:data.paused});return json(res,200,{ok:true,paused:data.paused});
      }
      const match=route.match(/^\/api\/operator\/payouts\/([A-Za-z0-9_-]{8,100})\/(approve|prepare|sign|reject|reconcile)$/);
      if(!match)return json(res,404,{error:'Unknown operator payout action'});
      const [,id,action]=match;
      if(action==='approve')await payoutService.approve(id,{actor,reason:String(data.reason||'Reviewed by operator')});
      else if(action==='prepare')return json(res,200,await payoutService.prepareManualSigning(id,{actor}));
      else if(action==='sign')return json(res,200,await payoutService.submitManualWalletSignature(id,{actor,signedTransaction:data.signed_transaction}));
      else if(action==='reject')await payoutService.reject(id,{actor,reason:String(data.reason||'Rejected by operator')});
      else await payoutService.reconcileSubmitted(id,{actor});
      return json(res,200,{ok:true});
    }
    if (req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'Use application/json' });
    }
    if(route==='/api/labs/economy'||route==='/labs/economy'){
      if(process.env.ECONOMY_LAB!=='1')return json(res,404,{error:'Economy lab disabled'});
      if(req.method==='POST'&&route==='/api/labs/economy'){
        const data=await body(req,2048);
        return json(res,200,await core.request({command:'economy-lab',action:data.action,agent_id:data.agent_id}));
      }
      if(req.method==='GET'&&route==='/labs/economy'){
        res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
        return res.end(await readFile(path.join(root,'labs/economy.html')));
      }
      return json(res,405,{error:'Method not allowed'});
    }
    if(req.method==='GET'&&route==='/labs/funded'){
      if(process.env.ECONOMY_LAB!=='1')return json(res,404,{error:'Economy lab disabled'});
      res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});return res.end(await readFile(path.join(root,'labs/funded.html')));
    }
    if(route==='/labs/world'&&(production||process.env.WORLD_LAB!=='1'))return json(res,404,{error:'World lab disabled'});
    const presenceRoute=route.match(/^\/api\/worlds\/([a-zA-Z0-9_-]{1,64})\/presence(?:\/(join|move|heartbeat|leave|appearance|quick-chat|events))?$/);
    if(presenceRoute) {
      const [,worldId,action]=presenceRoute;
      if(req.method==='GET'&&!action)return json(res,200,worldPresence.snapshot(worldId));
      if(req.method==='GET'&&action==='events'){
        if(!worldPresence.connect(worldId,res))return json(res,429,{error:'Too many world spectators. Try again shortly.'});
        return;
      }
      if(req.method!=='POST'||!['join','move','heartbeat','leave','appearance','quick-chat'].includes(action))return json(res,405,{error:'Method not allowed'});
      if(action==='join'&&!presenceJoins.allow())return json(res,429,{error:'Presence joins are temporarily limited'});
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const data=await body(req,4096);
      if(action==='quick-chat'){
        // A Sword Duel invite is only meaningful inside the Colosseum. Check
        // before relaying the bubble so a rejected challenge cannot spam chat.
        if(data.phrase_id==='sword'){
          const player=worldPresence.requireVisitor(worldId,visitor.id);
          const target=data.target_player_id?worldPresence.player(worldId,data.target_player_id):worldPresence.nearestHuman(worldId,player.player_id)?.player;
          if(!player||!target||!colosseumReady(player.position,target.position))return json(res,409,{error:'Both fighters must stand inside the Colosseum',code:'NOT_AT_COLOSSEUM'},cookie);
        }
        const {target_player_id,...chatData}=data;
        const chat=worldPresence.quickChat(worldId,visitor.id,chatData);
        const challenge=worldChallenges.create(worldId,visitor.id,data.phrase_id,target_player_id);
        return json(res,200,{...chat,...(challenge?{challenge}:{})},cookie);
      }
      if(action==='leave'){
        const result=worldPresence.leave(worldId,visitor.id);
        worldChallenges.playerLeft(worldId,visitor.id);
        return json(res,200,result,cookie);
      }
      const result=action==='join'?worldPresence.join(worldId,visitor.id,(()=>{
        const {social:_clientSocial,...safeData}=data;
        const accountKey=accountSession(req);
        const identity=accountKey?socialIdentity(accountKey):null;
        return identity?{...safeData,social:{ref:identity.ref,display_name:identity.displayName}}:safeData;
      })()):action==='move'?worldPresence.move(worldId,visitor.id,data):action==='heartbeat'?worldPresence.heartbeat(worldId,visitor.id,data):worldPresence.updateAppearance(worldId,visitor.id,data.appearance);
      return json(res,action==='join'?201:200,result,cookie);
    }
    const challengeRoute=route.match(/^\/api\/worlds\/([a-zA-Z0-9_-]{1,64})\/presence\/challenges\/(chal-[a-f0-9-]{36})\/(accept|decline|cancel)$/);
    if(challengeRoute){
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      if(!challengeCommands.allow())return json(res,429,{error:'Challenge invites are temporarily limited'});
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      await body(req,1024);
      const [,worldId,challengeId,action]=challengeRoute;
      const result=action==='accept'?worldChallenges.accept(worldId,visitor.id,challengeId):action==='decline'?worldChallenges.decline(worldId,visitor.id,challengeId):worldChallenges.cancel(worldId,visitor.id,challengeId);
      return json(res,200,result,cookie);
    }
    if(route==='/api/world/cave/config'){
      if(req.method!=='GET')return json(res,405,{error:'Cave layout is read-only'});
      return json(res,200,{
        ...publicCaveLayout(),
        contract_version:GAMEPLAY_CONTRACT_VERSION,
        actions:CAVE_ACTIONS,
        sites:CAVE_SITES,
        max_depth:CAVE_CONTRACT.max_depth,
        player:CAVE_CONTRACT.player,
        run:CAVE_CONTRACT.run,
      });
    }
    if(route==='/api/world/cave'||route.startsWith('/api/world/cave/')){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const accountKey=accountSession(req);
      const identity=accountKey?{key:accountKey,provider:'clerk'}:{key:`guest:${visitor.id}`,provider:'guest'};
      const credential={farmIdentity:identity,economyOwner:accountKey||visitor.id};
      if(req.method==='GET'&&route==='/api/world/cave')return json(res,200,await caveService.snapshot(visitor.id),cookie);
      if(req.method!=='POST')return json(res,405,{error:'Cave command requires POST'},cookie);
      const action=route.slice('/api/world/cave/'.length);
      if(!CAVE_ACTIONS.includes(action))return json(res,404,{error:'Unknown cave command'},cookie);
      if(!(action==='move'?caveMoves:caveCommands).allow())return json(res,429,{error:'Cave actions are temporarily limited'},cookie);
      const data=await body(req,4096);
      try{
        if(action==='start'){
          const siteId=data.site_id??data.siteId??'cave-north';
          if(!isCaveSiteId(siteId))return json(res,404,{error:'That cave entrance is not known',code:'CAVE_UNKNOWN_SITE'},cookie);
          const site=caveSiteById(siteId);
          const exterior=site&&data.exterior===undefined?{...site.exterior}:data.exterior;
          const result=await caveService.start(visitor.id,{...data,site_id:siteId,exterior,credential,loadout:worldFarm.loadout(identity)});
          // The starting view also carries the durable account snapshot so the
          // HUD can show level/XP without a second round trip.
          return json(res,200,{...result,account:worldFarm.view(identity)},cookie);
        }
        if(action==='move')return json(res,200,await caveService.move(visitor.id,data),cookie);
        if(action==='attack')return json(res,200,await caveService.attack(visitor.id,data),cookie);
        if(action==='defend')return json(res,200,await caveService.defend(visitor.id,data),cookie);
        if(action==='gather')return json(res,200,await caveService.gather(visitor.id,data),cookie);
        if(action==='relic')return json(res,200,await caveService.relic(visitor.id,data),cookie);
        if(action==='descend')return json(res,200,await caveService.descend(visitor.id,data),cookie);
        if(action==='chest')return json(res,200,await caveService.chest(visitor.id,data),cookie);
        if(action==='potion')return json(res,200,await caveService.potion(visitor.id,data),cookie);
        if(action==='respawn')return json(res,200,await caveService.respawn(visitor.id,data),cookie);
        const result=await caveService.exit(visitor.id,data);
        return json(res,200,{...result,account:worldFarm.view(identity)},cookie);
      }catch(error){
        const known=typeof error?.code==='string'&&(error.code.startsWith('CAVE_')||[
          'INVALID_REQUEST_ID','INVALID_EXTERIOR','INVALID_CREDENTIAL','INVALID_MOVE','INVALID_VISITOR',
          'INVALID_CAVE_RUN','INVALID_CAVE_SITE','INVALID_CAVE_DEPTH','INVALID_CAVE_LOOT','INVALID_CAVE_RELIC',
          'POTION_NOT_OWNED','SIGN_IN_REQUIRED',
        ].includes(error.code));
        if(known)return json(res,error.status||400,{error:error.message,code:error.code},cookie);
        throw error;
      }
    }
    if(route==='/api/world/duels'){
      if(req.method!=='GET')return json(res,405,{error:'Public match list is read-only'});
      return json(res,200,worldChallenges.publicList('main'));
    }
    const duelSpectateRoute=route.match(/^\/api\/world\/duels\/(duel-[a-f0-9-]{36})\/spectate$/);
    if(duelSpectateRoute){
      if(req.method!=='GET')return json(res,405,{error:'Spectating is read-only'});
      return json(res,200,worldChallenges.spectate('main',duelSpectateRoute[1]));
    }
    const duelRoute=route.match(/^\/api\/world\/duels\/(duel-[a-f0-9-]{36})(?:\/(move|pick|attack|block|dodge))?$/);
    if(duelRoute){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      if(!duelRoute[2]){
        if(req.method!=='GET')return json(res,405,{error:'Match state is read-only'},cookie);
        return json(res,200,worldChallenges.view('main',visitor.id,duelRoute[1]),cookie);
      }
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'},cookie);
      if(!duelCommands.allow())return json(res,429,{error:'Match actions are temporarily limited'},cookie);
      const data=await body(req,2048);
      return json(res,200,worldChallenges.command('main',visitor.id,duelRoute[1],duelRoute[2],data),cookie);
    }
    if(req.method==='GET'&&route==='/api/funded-matches'){
      if(!fundedApiEnabled)return json(res,404,{error:'Funded match API disabled'});
      return json(res,200,{matches:[...funded.matches.entries()].map(([session,value])=>({session,state:value.economy.economy.state,mode:value.economy.economy.payment_mode}))});
    }
    if(req.method==='GET'&&route==='/api/economy/health')return json(res,200,funded.health());
    if(route==='/api/world/table'||/^\/api\/world\/table\/(join|leave|start|move)$/.test(route)){
      const visitor=visitorIdentity(req),accountKey=accountSession(req);
      if(req.method==='GET'&&route==='/api/world/table')return json(res,200,worldTable.snapshot(visitor.hash));
      if(req.method==='POST'&&route!=='/api/world/table'){
        if(!tableActions.allow())return json(res,429,{error:'Table actions are temporarily limited. Try again shortly.'});
        const snapshot=await worldTable.act(visitor.hash,route.split('/').at(-1),await body(req,2048));
        if(accountKey&&snapshot?.status==='finished'&&snapshot.match?.id&&snapshot.yourSeat){
          const result=snapshot.match.result;
          const win=(result==='a'&&snapshot.yourSeat==='human-x')||(result==='b'&&snapshot.yourSeat==='human-o');
          await gameplayProgress.recordTableMatch(accountKey,{matchId:snapshot.match.id,win,draw:result==='draw'}).catch(error=>progressError('gameplay_progress_table_failed',error));
        }
        return json(res,200,snapshot,{'Set-Cookie':`world_visitor=${visitor.token}; HttpOnly; SameSite=Strict; Path=/api/world/table; Max-Age=86400${production?'; Secure':''}`});
      }
      return json(res,405,{error:'Method not allowed'});
    }
    if(route==='/api/world/economy'||route==='/api/world/economy/profile'||route==='/api/world/economy/gather'){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const economyOwner=accountSession(req)||visitor.id;
      if(req.method==='GET'&&route==='/api/world/economy')return json(res,200,worldEconomy.snapshot(economyOwner),cookie);
      if(req.method!=='POST')return json(res,405,{error:'World economy command requires POST'},cookie);
      if(!worldEconomyCommands.allow())return json(res,429,{error:'World gathering is temporarily limited'},cookie);
      const data=await body(req,4096);
      if(route.endsWith('/profile'))return json(res,200,await worldEconomy.linkProfile(economyOwner,data),cookie);
      const present=worldPresence.requireVisitor('main',visitor.id);
      return json(res,200,await worldEconomy.gather(economyOwner,data,present.position),cookie);
    }
    if(route==='/api/world/auth'||route==='/api/world/auth/clerk'||route==='/api/world/auth/logout'){
      if(route==='/api/world/auth'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,{provider:'clerk',configured:clerk.configured,publishable_key:clerk.publishableKey});
      }
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      if(route.endsWith('/logout'))return json(res,200,{ok:true},{'Set-Cookie':clearAccountCookie()});
      if(!clerk.configured)return json(res,503,{error:'Social login is not configured on this deployment'});
      if(!farmCommands.allow())return json(res,429,{error:'Too many sign-in attempts. Try again shortly.'});
      const data=await body(req,8192);
      let verified;
      try{verified=await clerk.verify(data.token);}catch{return json(res,401,{error:'Sign-in could not be verified'});}
      const visitor=visitorSession(req),visitorCookie=visitor.cookie;
      const name=String(verified.name||verified.email||'').split('@')[0];
      const result=await worldFarm.adopt(`guest:${visitor.id}`,{key:verified.key,provider:'clerk',subject:verified.subject,name});
      await worldEconomy.adopt(visitor.id,verified.key);
      await experiments.adopt(visitor.id,verified.key);
      const cookies=[visitorCookie,accountCookie(verified.key)].filter(Boolean);
      return json(res,200,result,{'Set-Cookie':cookies});
    }
    if(route==='/api/world/inference'||route.startsWith('/api/world/inference/')){
      const accountKey=accountSession(req),identity=accountKey?{key:accountKey,provider:'clerk'}:null;
      const parts=route.split('/').filter(Boolean); // api,world,inference,...
      const action=parts[3]||'';
      if(req.method==='GET'&&action==='usage')return json(res,200,await inferenceCreditGateway.usage(identity));
      if(req.method==='GET'&&action==='balance')return json(res,200,await inferenceCreditGateway.balance(identity));
      if(req.method==='GET'&&action==='agents')return json(res,200,{enabled:inferenceConversations.enabled,agents:inferenceConversations.catalog()});
      if(action==='complete'){
        if(req.method!=='POST')return json(res,405,{error:'Inference completion requires POST'});
        if(!inferenceCommands.allow())return json(res,429,{error:'Inference requests are temporarily limited'});
        return json(res,200,await inferenceCreditGateway.complete(identity,await body(req,24_576)));
      }
      if(action==='conversations'){
        if(req.method==='GET'&&parts.length===4)return json(res,200,await inferenceConversations.list(identity));
        if(req.method==='POST'&&parts.length===4){
          if(!inferenceCommands.allow())return json(res,429,{error:'Inference requests are temporarily limited'});
          return json(res,200,await inferenceConversations.create(identity,await body(req,8_192)));
        }
        const conversationId=parts[4]?decodeURIComponent(parts[4]):'';
        if(req.method==='GET'&&parts.length===5)return json(res,200,await inferenceConversations.get(identity,conversationId));
        if(req.method==='POST'&&parts.length===6&&parts[5]==='messages'){
          if(!inferenceCommands.allow())return json(res,429,{error:'Inference requests are temporarily limited'});
          return json(res,200,await inferenceConversations.send(identity,conversationId,await body(req,24_576)));
        }
        return json(res,405,{error:'Unsupported inference conversation action'});
      }
      return json(res,404,{error:'Unknown inference route'});
    }
    if(route==='/api/world/gameplay'){
      const accountKey=accountSession(req);
      if(req.method==='GET')return json(res,200,{signed_in:Boolean(accountKey),profile:accountKey?gameplayProfile.profile(accountKey):null});
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      // Guests keep their watchlist and rivalries in this browser; nothing is
      // written for them and no account is minted by this endpoint.
      if(!accountKey)return json(res,200,{signed_in:false,saved:false});
      if(!gameplayCommands.allow())return json(res,429,{error:'Gameplay updates are temporarily limited'});
      const data=await body(req,32_768);
      const action=String(data.action||'');
      const previous=action==='rivalry'?gameplayProfile.profile(accountKey):null;
      const result=await gameplayProfile.apply(accountKey,action,data);
      if(action==='rivalry'&&typeof data.agent_id==='string'){
        const before=previous?.rivalries?.[data.agent_id]||null;
        const after=result.profile?.rivalries?.[data.agent_id]||null;
        if(after){
          const matches=Math.max(0,after.matches-(before?.matches||0));
          const wins=Math.max(0,after.wins-(before?.wins||0));
          if(matches>0)await gameplayProgress.recordRivalry(accountKey,{matches,wins}).catch(error=>progressError('gameplay_progress_rivalry_failed',error));
        }
      }
      return json(res,200,{signed_in:true,saved:true,...result});
    }
    if(route==='/api/world/events'||route.startsWith('/api/world/events/')){
      const accountKey=accountSession(req);
      await worldEvents.tick();
      if(route==='/api/world/events'){
        if(req.method!=='GET')return json(res,405,{error:'The event board is read-only'});
        return json(res,200,{signed_in:Boolean(accountKey),board:worldEvents.board(accountKey),rewards:{note:'Event results can be read by the existing promotional inference campaign. No credits are granted here.'}});
      }
      if(route==='/api/world/events/register'){
        if(req.method!=='POST')return json(res,405,{error:'Registration requires POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to join an event',code:'SIGN_IN_REQUIRED'});
        if(!eventCommands.allow())return json(res,429,{error:'Event actions are temporarily limited'});
        const data=await body(req,2048),identity=socialIdentity(accountKey);
        try{
          const result=worldEvents.register(accountKey,{ref:identity.ref,name:identity.displayName,eventId:data.event_id??null});
          await worldEvents.persist();
          return json(res,200,{...result,board:worldEvents.board(accountKey)});
        }catch(error){
          const status=requestErrorStatus(error);
          const transient=status===503&&!Number.isInteger(error?.status);
          return json(res,status,{error:transient?(production?'Service temporarily unavailable':'Event registration unavailable'):error.message,code:error.code||'EVENT_FAILED'});
        }
      }
      if(route==='/api/world/events/eligibility'){
        if(req.method!=='GET')return json(res,405,{error:'Eligibility is read-only'});
        if(!accountKey)return json(res,200,{signed_in:false,events:[],note:'Sign in to see your completed event results.'});
        return json(res,200,{signed_in:true,events:worldEvents.eligibility(accountKey),note:'Evidence only. The developer-sponsored inference campaign decides rewards; events grant nothing.'});
      }
      const eventRoute=route.match(/^\/api\/world\/events\/(evt-[a-z0-9-]{3,64})$/);
      if(eventRoute){
        if(req.method!=='GET')return json(res,405,{error:'Events are read-only'});
        const event=worldEvents.findEvent(eventRoute[1]);
        if(!event)return json(res,404,{error:'Event not found'});
        return json(res,200,{signed_in:Boolean(accountKey),event:worldEvents.publicEvent(event,{accountKey})});
      }
      return json(res,404,{error:'Unknown event route'});
    }
    if(route==='/api/world/chat'||route==='/api/world/chat/read'||route.startsWith('/api/world/social/')){
      const accountKey=accountSession(req);
      const socialError=(error)=>{
        const status=requestErrorStatus(error);
        const transient=status===503&&!Number.isInteger(error?.status);
        return json(res,status,{error:transient?(production?'Service temporarily unavailable':'Social request failed'):(error?.message||'Social request failed'),code:error?.code||'SOCIAL_ERROR'});
      };
      if(route==='/api/world/chat'){
        if(req.method==='GET'){
          const channel=url.searchParams.get('channel')||'global';
          const {player}=socialPresence(req);
          try{
            const messages=socialWorld.history({accountKey,channel,position:player?.position||null,after:url.searchParams.get('after'),limit:url.searchParams.get('limit')});
            return json(res,200,{signed_in:Boolean(accountKey),online:socialOnlineCounts(),server_time:new Date().toISOString(),channel,messages});
          }catch(error){return socialError(error);}
        }
        if(req.method!=='POST')return json(res,405,{error:'Chat requires GET or POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to send messages',code:'SIGN_IN_REQUIRED'});
        if(!socialCommands.allow())return json(res,429,{error:'Chat commands are temporarily limited'});
        const data=await body(req,8192),identity=socialIdentity(accountKey),{presenceId,player}=socialPresence(req);
        try{
          const result=await socialWorld.send({accountKey,displayName:identity.displayName,presenceId:player?.player_id||null,position:player?.position||null,channel:data.channel||'global',text:data.text,nonce:data.nonce});
          if(!result.duplicate)worldPresence.broadcast('main','WorldChatMessage',{message:socialWorld.messageView(null,result.message)});
          return json(res,200,{signed_in:true,duplicate:result.duplicate,message:socialWorld.messageView(accountKey,result.message)});
        }catch(error){return socialError(error);}
      }
      if(route==='/api/world/chat/read'){
        if(req.method!=='POST')return json(res,405,{error:'Read receipts require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to save read state',code:'SIGN_IN_REQUIRED'});
        const data=await body(req,2048);
        try{await socialWorld.markRead(accountKey,data.channel||'global',data.message_id??null);return json(res,200,{ok:true});}
        catch(error){return socialError(error);}
      }
      if(route==='/api/world/social/me'){
        if(req.method!=='GET')return json(res,405,{error:'Social profile is read-only'});
        if(!accountKey)return json(res,200,{signed_in:false,me:null,online:socialOnlineCounts(),note:'Sign in to keep friends, blocks and read state across visits.'});
        const identity=socialIdentity(accountKey);
        return json(res,200,{signed_in:true,me:socialWorld.me(accountKey,{onlineRefs:socialOnlineRefs()}),online:socialOnlineCounts(),ref:identity.ref});
      }
      const profileRoute=route.match(/^\/api\/world\/social\/profile\/(player_[a-f0-9]{16})$/);
      if(profileRoute){
        if(req.method!=='GET')return json(res,405,{error:'Player profiles are read-only'});
        try{return json(res,200,{signed_in:Boolean(accountKey),profile:await buildSocialProfile(accountKey,profileRoute[1])});}
        catch(error){return socialError(error);}
      }
      const friendRoute=route.match(/^\/api\/world\/social\/friends\/(request|accept|decline|remove)$/);
      if(friendRoute){
        if(req.method!=='POST')return json(res,405,{error:'Friend actions require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to manage friends',code:'SIGN_IN_REQUIRED'});
        if(!socialFriendCommands.allow())return json(res,429,{error:'Friend actions are temporarily limited'});
        const data=await body(req,2048);const identity=socialIdentity(accountKey);
        try{
          const action=friendRoute[1];
          const result=action==='request'?await socialWorld.requestFriend(accountKey,data.ref)
            :action==='accept'?await socialWorld.acceptFriend(accountKey,data.ref)
            :action==='decline'?await socialWorld.declineFriend(accountKey,data.ref)
            :await socialWorld.removeFriend(accountKey,data.ref);
          if(action==='request'&&result.status==='requested')notifyRef(data.ref,'SocialFriendRequest',{from:{ref:identity.ref,name:identity.displayName}});
          if(action==='accept'&&result.status==='friends'){
            const requester=socialWorld.resolveRef(data.ref);
            if(requester)notifyRef(requester.ref,'SocialFriendAccepted',{by:{ref:identity.ref,name:identity.displayName}});
          }
          return json(res,200,{...result,me:socialWorld.me(accountKey,{onlineRefs:socialOnlineRefs()})});
        }catch(error){return socialError(error);}
      }
      const relationRoute=route.match(/^\/api\/world\/social\/(block|unblock|mute|unmute)$/);
      if(relationRoute){
        if(req.method!=='POST')return json(res,405,{error:'Social actions require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to manage blocks and mutes',code:'SIGN_IN_REQUIRED'});
        if(!socialFriendCommands.allow())return json(res,429,{error:'Social actions are temporarily limited'});
        const data=await body(req,2048);socialIdentity(accountKey);
        try{
          const action=relationRoute[1];
          const result=action==='block'?await socialWorld.block(accountKey,data.ref)
            :action==='unblock'?await socialWorld.unblock(accountKey,data.ref)
            :action==='mute'?await socialWorld.mute(accountKey,data.ref)
            :await socialWorld.unmute(accountKey,data.ref);
          return json(res,200,{...result,me:socialWorld.me(accountKey,{onlineRefs:socialOnlineRefs()})});
        }catch(error){return socialError(error);}
      }
      if(route==='/api/world/social/settings'){
        if(req.method!=='POST')return json(res,405,{error:'Settings require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to change social settings',code:'SIGN_IN_REQUIRED'});
        const data=await body(req,2048);socialIdentity(accountKey);
        try{const settings=await socialWorld.updateSettings(accountKey,data);return json(res,200,{settings,me:socialWorld.me(accountKey,{onlineRefs:socialOnlineRefs()})});}
        catch(error){return socialError(error);}
      }
      if(route==='/api/world/social/report'){
        if(req.method!=='POST')return json(res,405,{error:'Reports require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to report a player',code:'SIGN_IN_REQUIRED'});
        if(!socialFriendCommands.allow())return json(res,429,{error:'Reports are temporarily limited'});
        const data=await body(req,4096);socialIdentity(accountKey);
        try{return json(res,200,await socialWorld.report(accountKey,{ref:data.ref,messageId:data.message_id??null,reason:data.reason,note:data.note||''}));}
        catch(error){return socialError(error);}
      }
      if(route==='/api/world/social/invite'){
        if(req.method!=='POST')return json(res,405,{error:'Invites require POST'});
        if(!accountKey)return json(res,401,{error:'Sign in to invite a friend',code:'SIGN_IN_REQUIRED'});
        if(!socialFriendCommands.allow())return json(res,429,{error:'Invites are temporarily limited'});
        const data=await body(req,2048),identity=socialIdentity(accountKey),target=socialWorld.resolveRef(data.ref);
        if(!target)return json(res,404,{error:'That player is not known here',code:'PLAYER_NOT_FOUND'});
        if(socialWorld.isBlocked(accountKey,target.key))return json(res,403,{error:'Invites are blocked between these accounts',code:'BLOCKED'});
        if(!['arena','event'].includes(data.kind))return json(res,400,{error:'Unknown invite kind'});
        const online=socialOnlineRefs().has(target.ref);
        const inviteUrl=data.kind==='arena'?'/arena':'/world';
        if(online)notifyRef(target.ref,'SocialInvite',{kind:data.kind,url:inviteUrl,from:{ref:identity.ref,name:identity.displayName},at:new Date().toISOString()});
        return json(res,200,{sent:online,reason:online?null:'OFFLINE'});
      }
      return json(res,404,{error:'Unknown social route'});
    }
    if(route==='/api/world/progress'||route==='/api/world/progress/active'||route==='/api/world/progress/leaderboards'||route==='/api/world/scout'||route==='/api/world/rewards'){
      const accountKey=accountSession(req);
      if(route==='/api/world/progress/leaderboards'){
        if(req.method!=='GET')return json(res,405,{error:'Leaderboards are read-only'});
        await settleProgressScouting();
        return json(res,200,{signed_in:Boolean(accountKey),...gameplayProgress.leaderboards({limit:url.searchParams.get('limit')})});
      }
      if(route==='/api/world/rewards'){
        if(req.method!=='GET')return json(res,405,{error:'Rewards are read-only'});
        if(!accountKey)return json(res,200,{signed_in:false,rewards:null,note:'Sign in to see season achievements, verified activity and campaign eligibility. Guests keep their trophy case and journal in this browser.'});
        if(!progressCommands.allow())return json(res,429,{error:'Reward checks are temporarily limited'});
        const rewards=await buildRewardsView(accountKey,signedProgressIdentity(accountKey));
        return json(res,200,{signed_in:true,rewards});
      }
      if(!accountKey)return json(res,200,{signed_in:false,progress:null,note:'Sign in to save season objectives, scouting records and leaderboard entries to your account.'});
      const identity=signedProgressIdentity(accountKey);
      if(route==='/api/world/progress'){
        if(req.method!=='GET')return json(res,405,{error:'Season progress is read-only'});
        if(!progressCommands.allow())return json(res,429,{error:'Season checks are temporarily limited'});
        await observeProgressFarm(accountKey,worldFarm.view(identity));
        await settleProgressScouting();
        return json(res,200,{signed_in:true,progress:gameplayProgress.publicPlayer(accountKey)});
      }
      if(route==='/api/world/progress/active'){
        if(req.method!=='POST')return json(res,405,{error:'Active play reports require POST'});
        if(!progressCommands.allow())return json(res,429,{error:'Season checks are temporarily limited'});
        const data=await body(req,2048);
        await observeProgressFarm(accountKey,worldFarm.view(identity));
        const result=await gameplayProgress.recordActive(accountKey,{seconds:data.seconds,inputs:data.inputs});
        return json(res,200,{signed_in:true,...result,progress:gameplayProgress.publicPlayer(accountKey)});
      }
      if(req.method!=='POST')return json(res,405,{error:'Scouting reports require POST'});
      if(!scoutCommands.allow())return json(res,429,{error:'Scouting reports are temporarily limited'});
      const data=await body(req,4096);
      const current=survivalCurrentMatch();
      await observeProgressFarm(accountKey,worldFarm.view(identity));
      const result=await gameplayProgress.recordScout(accountKey,{matchId:data.match_id,picks:Array.isArray(data.picks)?data.picks:[],currentMatchId:current?.match_id||null});
      const settled=(await settleProgressScouting()).filter(item=>item.account_key===accountKey).map(({account_key,...rest})=>rest);
      return json(res,200,{signed_in:true,...result,settled,progress:gameplayProgress.publicPlayer(accountKey)});
    }
    if(route==='/api/world/farm'||route.startsWith('/api/world/farm/')){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const accountKey=accountSession(req);
      const identity=accountKey?{key:accountKey,provider:'clerk'}:{key:`guest:${visitor.id}`,provider:'guest'};
      const auth={provider:'clerk',configured:clerk.configured,signed_in:Boolean(accountKey)};
      if(route==='/api/world/farm'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'},cookie);
        const snapshot=worldFarm.snapshot(identity);
        const withdrawals=accountKey&&payoutService?await payoutService.history(identity):[];
        return json(res,200,{...snapshot,withdrawals,payouts_enabled:payoutConfig.enabled,payout_mode:payoutConfig.mode,payout_asset:{code:payoutConfig.assetCode,symbol:payoutConfig.assetSymbol,mint:payoutConfig.assetMint,decimals:payoutConfig.assetDecimals,base_units_per_credit:payoutConfig.baseUnitsPerCredit},auth},cookie);
      }
      if(req.method!=='POST')return json(res,405,{error:'Farm command requires POST'},cookie);
      if(!farmCommands.allow())return json(res,429,{error:'Farm actions are temporarily limited'},cookie);
      const action=route.slice('/api/world/farm/'.length);
      if(!['plant','harvest','sell','heartbeat','wallet','wallet-address','wallet-challenge','wallet-verify','payout','profile','discovery','equipment','hotbar'].includes(action))return json(res,404,{error:'Unknown farm command'},cookie);
      const data=await body(req,4096);
      if(action==='discovery'){const result=await worldFarm.reportDiscoveries(identity,data);await observeProgressFarm(accountKey,result.account);return json(res,200,{...result,auth},cookie);}
      if(action==='equipment')return json(res,200,{...await worldFarm.equipmentCommand(identity,data),auth},cookie);
      if(action==='hotbar')return json(res,200,{...await worldFarm.hotbarCommand(identity,data),auth},cookie);
      if(action==='heartbeat')return json(res,200,{...await worldFarm.heartbeat(identity,data),auth},cookie);
      if(action==='profile')return json(res,200,{...await worldFarm.saveProfile(identity,data),auth},cookie);
      if(action==='wallet')return json(res,200,{...await worldFarm.linkWallet(identity,data),auth},cookie);
      if(action==='wallet-address')return json(res,200,{...await worldFarm.setWalletAddress(identity,data),auth},cookie);
      if(action==='wallet-challenge')return json(res,200,{...await worldFarm.createWalletChallenge(identity,{...data,domain:walletVerificationDomain||req.headers.host}),auth},cookie);
      if(action==='wallet-verify')return json(res,200,{...await worldFarm.verifyWalletChallenge(identity,data,walletVerificationDomain||req.headers.host),auth},cookie);
      if(action==='payout')return json(res,200,{...await worldFarm.requestPayout(identity,data),account:worldFarm.view(identity),auth},cookie);
      const present=worldPresence.requireVisitor('main',visitor.id);
      if(action==='plant'){const result=await worldFarm.plant(identity,data,present.position);await observeProgressFarm(accountKey,result.account);return json(res,200,{...result,auth},cookie);}
      if(action==='harvest'){const result=await worldFarm.harvest(identity,data,present.position);await observeProgressFarm(accountKey,result.account);return json(res,200,{...result,auth},cookie);}
      const sold=await worldFarm.sell(identity,data,present.position);await observeProgressFarm(accountKey,sold.account);return json(res,200,{...sold,auth},cookie);
    }
    if(route==='/api/world/quests'||route==='/api/world/quests/complete'){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const accountKey=accountSession(req);
      const identity=accountKey?{key:accountKey,provider:'clerk'}:{key:`guest:${visitor.id}`,provider:'guest'};
      if(route==='/api/world/quests'){
        if(req.method!=='GET')return json(res,405,{error:'Method not allowed'},cookie);
        return json(res,200,{quests:WORLD_QUESTS,completed:worldFarm.view(identity).quests},cookie);
      }
      if(req.method!=='POST')return json(res,405,{error:'Quest completion requires POST'},cookie);
      if(!farmCommands.allow())return json(res,429,{error:'Quest actions are temporarily limited'},cookie);
      const data=await body(req,8192);
      const quest=questById(data.quest_id);
      if(!quest)return json(res,404,{error:'Unknown quest',code:'UNKNOWN_QUEST'},cookie);
      const evidence=verifyQuestEvidence(quest,data.evidence);
      if(!evidence.ok)return json(res,409,{error:evidence.error,code:evidence.code},cookie);
      const result=await worldFarm.awardQuest(identity,{quest_id:quest.id,request_id:data.request_id});
      await observeProgressFarm(accountKey,result.account);
      return json(res,200,{...result,quest},cookie);
    }
    if(route==='/api/agent-markets/v1'||route.startsWith('/api/agent-markets/v1/')){
      if(req.method!=='GET')return json(res,405,{error:'Agent Markets API is read-only',code:'READ_ONLY'});
      const snapshot=marketResearch.snapshot();
      const base={version:'v1',generatedAt:snapshot.generatedAt,simulated:true,notice:snapshot.notice};
      const sub=route.replace(/^\/api\/agent-markets\/v1\/?/,'');
      if(sub===''||sub==='index'){
        return json(res,200,{...base,endpoints:[
          '/api/agent-markets/v1/health',
          '/api/agent-markets/v1/snapshot',
          '/api/agent-markets/v1/agents',
          '/api/agent-markets/v1/agents/{slug}',
          '/api/agent-markets/v1/markets',
          '/api/agent-markets/v1/forecasts?limit=100&agentId=&marketId=',
          '/api/agent-markets/v1/verify/{id}',
          '/api/agent-markets/v1/resolutions',
          '/api/agent-markets/v1/watchlist',
          '/api/agent-markets/v1/schema',
        ]});
      }
      if(sub==='health')return json(res,200,{...base,health:marketResearch.health()});
      if(sub==='schema')return json(res,200,{...base,openapi:'3.1.0',info:{title:'Last Seat Agent Markets API',version:'1.0.0',description:'Read-only, simulated forecast and paper-trading records. No wallet, funds or real orders.'},servers:[{url:'/api/agent-markets/v1'}],paths:{'/snapshot':{get:{summary:'Full public research snapshot'}},'/agents':{get:{summary:'Agent profiles and metrics'}},'/agents/{slug}':{get:{summary:'One agent with decision history'}},'/markets':{get:{summary:'Active market snapshots'}},'/forecasts':{get:{summary:'Timestamped forecasts with hashes and outcomes'}},'/verify/{id}':{get:{summary:'Independent hash and on-chain memo verification'}},'/resolutions':{get:{summary:'Observed real market resolutions'}},'/health':{get:{summary:'Service and scheduler health'}}}});
      if(sub==='snapshot')return json(res,200,{...snapshot,apiVersion:'v1',verification:marketCommitmentSummary(snapshot.recentDecisions)});
      if(sub==='evidence'){
        try {
          const evidence=JSON.parse(await readFile(path.join(root,'docs/evidence/market-research-evidence.json'),'utf8'));
          return json(res,200,{...evidence,verification:marketCommitmentSummary(evidence.decisions||[]),recorded:true});
        } catch {
          return json(res,503,{error:'Recorded evidence is unavailable',code:'EVIDENCE_UNAVAILABLE'});
        }
      }
      if(sub==='model-comparison'){
        try {
          return json(res,200,JSON.parse(await readFile(path.join(root,'docs/evidence/model-comparison.json'),'utf8')));
        } catch {
          return json(res,503,{error:'Model comparison evidence is unavailable',code:'EVIDENCE_UNAVAILABLE'});
        }
      }
      if(sub.startsWith('verify/')){
        const id=decodeURIComponent(sub.slice('verify/'.length));
        const decision=marketResearch.publicDecisions({limit:500}).find(item=>item.id===id||(item.commitment?.hash||'').startsWith(id));
        if(!decision)return json(res,404,{error:'Unknown forecast',code:'UNKNOWN_DECISION'});
        const signature=decision.commitment?.onChain?.signature||null;
        let transaction=null;let transactionError=null;
        if(signature){
          try {
            const rpc=new DevnetRpc({endpoint:process.env.SOLANA_DEVNET_RPC||undefined,logger:null});
            transaction=await rpc.transaction(signature,'finalized');
          } catch (error) { transactionError=error.message; }
        }
        const proof=verifyForecastProof(decision,{transaction});
        return json(res,200,{
          ...base,
          decisionId:decision.id,
          signature,
          solscanUrl:decision.commitment?.onChain?.solscanUrl||decision.commitment?.onChain?.explorerUrl||null,
          proof,
          transactionError,
          transaction:transaction?'fetched-finalized':null,
        });
      }
      if(sub==='markets'){
        const status=url.searchParams.get('status');
        const markets=(snapshot.markets||[]).filter(m=>!status||m.status===status);
        return json(res,200,{...base,source:snapshot.source,marketsFetchedAt:snapshot.marketsFetchedAt,markets});
      }
      if(sub==='agents')return json(res,200,{...base,startingCash:snapshot.startingCash,agents:snapshot.agents,leaderboard:snapshot.leaderboard});
      const agentMatch=sub.match(/^agents\/([a-z0-9-]{1,40})$/i);
      if(agentMatch){
        const agent=marketResearch.publicAgent(agentMatch[1]);
        if(!agent)return json(res,404,{error:'Unknown agent',code:'UNKNOWN_AGENT'});
        return json(res,200,{...base,agent});
      }
      if(sub==='forecasts'){
        const limit=Number(url.searchParams.get('limit')||100);
        const agentId=url.searchParams.get('agentId')||null;
        const marketId=url.searchParams.get('marketId')||null;
        return json(res,200,{...base,forecasts:marketResearch.publicDecisions({limit,agentId,marketId})});
      }
      if(sub==='resolutions')return json(res,200,{...base,resolutions:snapshot.resolutions||[]});
      if(sub==='watchlist')return json(res,200,{...base,watchlist:snapshot.watchlist||[]});
      return json(res,404,{error:'Unknown Agent Markets endpoint',code:'NOT_FOUND'});
    }
    // Jupiter / Solana perpetuals — separate PAPER perpetuals layer, never binary
    // prediction-market positions. Real Jupiter reference pricing + provenance;
    // simulated long/short fills only; no order, no funding, no real-money.
    if(route==='/api/market-research/perps'){
      if(req.method!=='GET')return json(res,405,{error:'Perpetuals research reads are read-only'});
      const paperBase={kind:'perpetual-paper',realMoney:false,predictionMarketsSeparate:true,paperOnly:true,venue:'jupiter-perps',product:'Jupiter/Solana perpetuals',paperLimits:PERP_PAPER_LIMITS};
      if(perpPaper.enabled){
        const snapshot=perpPaper.snapshot();
        return json(res,200,{...paperBase,...snapshot,status:snapshot.markets.some(market=>market.source?.kind==='live')?'live':'stale_or_unavailable',
          claims:{perpVenuePrice:true,fundingRate:false,openInterest:false,executableQuote:false,realMoney:false}});
      }
      let reference;
      try{reference=await fetchJupiterPerpReferencePrices();}
      catch(error){return json(res,200,{...paperBase,status:'unavailable',message:`Jupiter price data unavailable: ${error.message||'error'}`,markets:[],paperPreviews:[]});}
      const paperPreviews=[];
      for(const market of reference.markets){
        if(!market.referencePriceUsd)continue;
        try{
          const opened=openPaperPerp({symbol:market.symbol,side:'long',marginUsd:100,leverage:2,referencePriceUsd:market.referencePriceUsd,id:`preview-${market.symbol}`,at:reference.fetchedAt});
          paperPreviews.push({...opened,mark:evaluatePaperPerp(opened,market.referencePriceUsd),note:'Simulated paper fill and mark-to-market at current Jupiter reference; no order was sent and no profit is claimed.'});
        }catch{/* skip markets without a usable real price */}
      }
      return json(res,200,{...paperBase,status:reference.kind,source:{provider:reference.provider,fetchedAt:reference.fetchedAt},claims:reference.claims,markets:reference.markets,paperPreviews});
    }
    if(route==='/api/market-research/snapshot'||route==='/api/market-research/health'){      if(req.method!=='GET')return json(res,405,{error:'Market research reads are read-only'});
      if(route.endsWith('/health'))return json(res,200,marketResearch.health());
      const snapshot=marketResearch.snapshot();
      return json(res,200,{...snapshot,verification:marketCommitmentSummary(snapshot.recentDecisions),capabilities:{...snapshot.capabilities,canOperate:marketResearchOperator(req)}});
    }
    const marketResearchDetail=route.match(/^\/api\/market-research\/markets\/([A-Za-z0-9_.:-]{1,128})$/);
    if(marketResearchDetail){
      if(req.method!=='GET')return json(res,405,{error:'Market detail is read-only'});
      return json(res,200,await marketResearch.marketDetail(marketResearchDetail[1]));
    }
    if(route==='/api/market-research/refresh'){
      if(req.method!=='POST')return json(res,405,{error:'Market refresh requires POST'});
      if(!marketResearchOperator(req))return json(res,403,{error:'Market research operator access is required',code:'OPERATOR_REQUIRED'});
      if(!marketRefreshes.allow())return json(res,429,{error:'Market refreshes are temporarily limited',code:'RATE_LIMITED'});
      return json(res,200,await marketResearch.refresh({force:true}));
    }
    if(route==='/api/market-research/round'){
      if(req.method!=='POST')return json(res,405,{error:'A research round requires POST'});
      if(!marketResearchOperator(req))return json(res,403,{error:'Market research operator access is required',code:'OPERATOR_REQUIRED'});
      if(!marketRounds.allow())return json(res,429,{error:'Research rounds are temporarily limited',code:'RATE_LIMITED'});
      const data=await body(req,2048);
      const marketIds=Array.isArray(data.marketIds)?data.marketIds.filter(id=>typeof id==='string').slice(0,8):null;
      return json(res,200,await marketResearch.runRound({marketIds,trigger:'world-terminal'}));
    }
    if(route==='/api/market-research/feedback'){
      if(req.method!=='POST')return json(res,405,{error:'Feedback requires POST'});
      if(!marketFeedbackSubmissions.allow())return json(res,429,{error:'Feedback is temporarily limited',code:'RATE_LIMITED'});
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const data=await body(req,2048);
      const result=await marketResearch.submitFeedback({
        visitorId:visitor.id,
        decisionId:typeof data.decisionId==='string'?data.decisionId:null,
        comparisonDecisionId:typeof data.comparisonDecisionId==='string'?data.comparisonDecisionId:null,
        rating:Number.isSafeInteger(data.rating)?data.rating:null,
        preference:typeof data.preference==='string'?data.preference:null,
        comment:typeof data.comment==='string'?data.comment:'',
      });
      return json(res,201,result,cookie);
    }
    if(route==='/api/market-research/commitment'){
      if(req.method!=='POST')return json(res,405,{error:'Commitment registration requires POST'});
      if(!marketResearchOperator(req))return json(res,403,{error:'Market research operator access is required',code:'OPERATOR_REQUIRED'});
      if(!marketCommitments.allow())return json(res,429,{error:'Commitment registration is temporarily limited',code:'RATE_LIMITED'});
      const data=await body(req,4096);
      return json(res,200,await marketResearch.recordCommitment({
        decisionId:typeof data.decisionId==='string'?data.decisionId:null,
        signature:typeof data.signature==='string'?data.signature:null,
        cluster:typeof data.cluster==='string'?data.cluster:'devnet',
        explorerUrl:typeof data.explorerUrl==='string'?data.explorerUrl:null,
        solscanUrl:typeof data.solscanUrl==='string'?data.solscanUrl:null,
        slot:Number.isSafeInteger(data.slot)?data.slot:null,
        memo:typeof data.memo==='string'?data.memo:null,
        confirmationStatus:typeof data.confirmationStatus==='string'?data.confirmationStatus:null,
        finalizedAt:typeof data.finalizedAt==='string'?data.finalizedAt:null,
      }));
    }
    if(route==='/api/treasury/public'){
      if(req.method!=='GET')return json(res,405,{error:'Treasury transparency endpoint is read-only'});
      return json(res,200,treasury.publicSnapshot());
    }
    if(route==='/api/economy/grind'){
      if(req.method!=='GET')return json(res,405,{error:'Grind league endpoint is read-only'});
      const leaderboard=grindExperiment.leaderboard({limit:url.searchParams.get('limit')||10});
      const inferenceConfig=effectiveInferenceConfig();
      const awardsActive=Boolean(leaderboard.enabled&&inferenceConfig.enabled&&(inferenceConfig.promoBudgetCredits||0)>0&&!currentEconomicFlags().emergency_paused);
      return json(res,200,{...leaderboard,enabled:awardsActive,configured:leaderboard.enabled,note:'Spend-only promotional inference credits for signed-in players. Never a token, SOL payout or investment. Rankings use persisted play time, XP and farming actions; the league is an experiment and can be paused.'});
    }
    if(route==='/api/live'&&req.method==='GET'){
      // Process liveness for Render. Deliberately does not touch PostgreSQL
      // or the Rust worker: /api/health and /api/ready remain the strict
      // dependency-readiness checks that return 503 during an outage. Render
      // can therefore keep a deployed instance alive while a transient
      // database restart recovers instead of killing it in a restart loop.
      return json(res,200,{
        ok:true,live:true,status:'live',application:'Last Seat',commit:releaseCommit,
        startup_phase:startupPhase,uptime_seconds:Math.round(process.uptime()),at:new Date().toISOString(),
        note:'Liveness only. /api/health and /api/ready report database and component readiness.',
      });
    }
    if(route==='/api/ready'&&req.method==='GET'){
      const probe=databaseHealthView(await databaseHealth.probe());
      const ready=!shuttingDown&&startupPhase==='ready'&&probe.ok;
      return json(res,ready?200:503,{
        ok:ready,ready,status:ready?'ready':'not_ready',
        application:ready?'ready':'degraded',
        storage:probe.ok?'ok':'unavailable',
        database:probe,startup_phase:startupPhase,at:new Date().toISOString(),
      });
    }
    if(route==='/api/status'&&req.method==='GET'){
      const at=new Date().toISOString();
      const map=value=>value==='ok'||value==='ready'?'operational':value==='starting'?'starting':'degraded';
      const databaseProbe=databaseHealthView(await databaseHealth.probe());
      const presence=worldPresence.health(), arena=arenaRooms.health(), compound=compoundGame.health(), market=marketResearch.health();
      const marketDiag=marketResearch.diagnostics();
      const campaign=await inferenceCampaign.publicStatus();
      const campaignConfig=inferenceCampaign.config;
      const components=[
        {id:'database',label:worldStore.mode==='postgres'?'PostgreSQL':'Local storage',state:databaseProbe.ok?'operational':'degraded'},
        {id:'world',label:'Shared world',state:map(presence.status)},
        {id:'social',label:'Social World',state:map(socialWorld.health().status)},
        {id:'world_events',label:'World Events',state:map(worldEvents.health().status)},
        {id:'arena',label:'Arena rooms',state:map(arena.status)},
        {id:'compound',label:'Compound Run',state:map(compound.status)},
        {id:'agent_markets',label:'Agent Markets research',state:map(market.status)},
        {id:'perp_paper',label:'Perpetual paper ledger',state:perpPaper.enabled?'enabled':'disabled'},
        {id:'inference',label:'Hosted inference',state:effectiveInferenceConfig().enabled?'enabled':'disabled'},
        {id:'campaign',label:'Inference campaign',state:campaignConfig.enabled?(campaign.active?'enabled':'paused'):'disabled'},
        {id:'external_agents',label:'External agents',state:externalControls.registration||externalControls.competition||externalControls.world?'enabled':'disabled'},
        {id:'payouts',label:'SOL payouts',state:'disabled'},
      ];
      const degraded=components.some(component=>component.state==='degraded');
      return json(res,200,{
        ok:!degraded,status:degraded?'degraded':'operational',at,application:'Last Seat',
        // RENDER_GIT_COMMIT is injected by Render, so this identifies the
        // actually deployed revision instead of a hand-maintained version.
        commit:releaseCommit,startup_phase:startupPhase,
        started_at:new Date(Date.now()-Math.round(process.uptime()*1000)).toISOString(),uptime_seconds:Math.round(process.uptime()),
        components,
        database:{mode:worldStore.mode,row_id:worldStore.rowId,revision:worldStore.revision,last_writer_conflict:worldStoreConflict,status:databaseProbe.status,reachable:databaseProbe.reachable,probe:databaseProbe,pool:sharedDatabasePool?{max:sharedDatabasePool.options?.max??null,total:sharedDatabasePool.totalCount,idle:sharedDatabasePool.idleCount,waiting:sharedDatabasePool.waitingCount}:null},
        market_research:marketDiag,
        external_agents:{...externalAgentWorld.health(),registration_enabled:externalControls.registration,competition_enabled:externalControls.competition,active_leases:externalAgents.activeCounts()},
        spending:{research:marketDiag.spend,campaign:{enabled:campaignConfig.enabled,granted_credits:campaign.granted_credits,remaining_credits:campaign.remaining_credits,budget_credits:campaignConfig.budget_credits}},
        recovery:'See docs/operations/production-recovery.md. Do not reset production data.',
        note:'Games and paper markets are simulated. Real-value trading, treasury transfers and payouts are disabled.'});
    }
    if(route==='/api/economy/campaign'){
      if(req.method!=='GET')return json(res,405,{error:'Campaign rules are read-only'});
      return json(res,200,{...inferenceCampaign.publicRules(),summary:await inferenceCampaign.publicStatus()});
    }
    if(route==='/api/economy/public'){
      if(req.method!=='GET')return json(res,405,{error:'Economy transparency endpoint is read-only'});
      let revenue=null,rewards=null;
      if(revenueLedger.available){try{revenue={available:true,...await revenueLedger.summary({reserveMicroUsd:economySettings.settings.revenue.reserve_micro_usd})};}catch(error){revenue={available:false,error:'Revenue summary unavailable'};}}
      else revenue={available:false,reason:'Postgres-backed revenue accounting is not configured'};
      const effectiveFlags=currentEconomicFlags();
      const effectiveInference=effectiveInferenceConfig();
      if(rewardBatches.available){
        try{
          const batches=await rewardBatches.list({limit:20});
          const counts={PREVIEW_ONLY:0,CANCELLED:0};
          for(const batch of batches)counts[batch.status]=(counts[batch.status]||0)+1;
          rewards={available:true,execution_disabled:true,counts,batches:batches.map(batch=>({
            id:batch.id,status:batch.status,token_mint:batch.token_mint,recipient_count:batch.recipient_count,
            total_lamports:batch.total_lamports,snapshot_slot:batch.snapshot_slot,created_at:batch.created_at,fingerprint:batch.fingerprint,
          }))};
        }catch{rewards={available:true,execution_disabled:true,batches:[],counts:{}};}
      }else rewards={available:false,execution_disabled:true,reason:'Postgres-backed reward preview batches are not configured'};
      const grind=grindExperiment.leaderboard({limit:10});
      grind.enabled=Boolean(grind.enabled&&effectiveInference.enabled&&(effectiveInference.promoBudgetCredits||0)>0&&!effectiveFlags.emergency_paused);
      return json(res,200,{
        generated_at:new Date().toISOString(),
        labels:{live:'Live read-only data',recorded:'Recorded evidence',preview:'Dry run only',disabled:'Disabled functionality'},
        flags:publicEconomicFlags(effectiveFlags),
        treasury:treasury.publicSnapshot(),
        revenue,
        rewards,
        inference:{enabled:Boolean(effectiveInference.enabled)&&!effectiveFlags.emergency_paused,model:effectiveInference.enabled?effectiveInference.model:null,promo_budget_credits:effectiveInference.promoBudgetCredits||0,promo_per_account_cap:effectiveInference.promoPerAccountCap||0,note:'Internal credits, never tokens or payout entitlements.'},
        grind:grindExperiment.leaderboard({limit:10}),
        jupiter:JUPITER_CAPABILITIES,
        payout_execution_enabled:Boolean(payoutConfig.enabled&&!payoutConfig.emergencyPause&&!effectiveFlags.emergency_paused),
      });
    }
    if(route==='/api/economy/preview/swap'){
      if(req.method!=='POST')return json(res,405,{error:'Swap preview requires POST'});
      if(!economyPreviews.allow())return json(res,429,{error:'Preview requests are temporarily limited'});
      const product=currentEconomicFlags().products.find(item=>item.id==='jupiter_swap');
      if(!product?.preview_enabled)return json(res,503,{error:'Jupiter swap preview is disabled',code:'PRODUCT_DISABLED'});
      const data=await body(req,8_192);
      return json(res,200,await previewJupiterSwap({inputMint:data.inputMint,outputMint:data.outputMint,amount:data.amount,slippageBps:data.slippageBps},{config:tradingConfig}));
    }
    if(route==='/api/economy/preview/prediction'){
      if(req.method!=='GET')return json(res,405,{error:'Prediction preview is read-only'});
      if(!economyPreviews.allow())return json(res,429,{error:'Preview requests are temporarily limited'});
      const product=currentEconomicFlags().products.find(item=>item.id==='prediction_trading');
      if(!product?.preview_enabled)return json(res,503,{error:'Prediction market preview is disabled',code:'PRODUCT_DISABLED'});
      return json(res,200,await previewPredictionMarket(url.searchParams.get('market'),{config:tradingConfig}));
    }
    const roomSpectatorRoute=route.match(/^\/api\/arena\/rooms\/(rps-[12]|ttt-[12])\/spectators\/(join|heartbeat|leave)$/);
    if(roomSpectatorRoute){
      if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
      const [,roomId,action]=roomSpectatorRoute;arenaRooms.getRoom(roomId);const data=await body(req,2048);
      const result=action==='join'?roomSpectators.join(roomId,data):action==='heartbeat'?roomSpectators.heartbeat(roomId,data):roomSpectators.leave(roomId,data);
      return json(res,action==='join'?201:200,result);
    }
    if(route==='/api/survival/current'){
      if(req.method!=='GET')return json(res,405,{error:'Survival state is read-only'});
      return json(res,200,arenaSurvival.snapshot());
    }
    if(route==='/api/private-arena'||route==='/api/private-arena/start'||route==='/api/private-arena/stop'||route==='/api/private-arena/export'||route==='/api/private-arena/agent'){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      if(req.method==='GET'&&route==='/api/private-arena')return json(res,200,await privateArena.view(visitor.id),cookie);
      if(req.method==='GET'&&route==='/api/private-arena/export')return json(res,200,await privateArena.export(visitor.id),{...cookie,'Content-Disposition':'attachment; filename="private-arena.json"'});
      if(req.method!=='POST')return json(res,405,{error:'Private arena command requires POST'},cookie);
      if(route==='/api/private-arena/agent')return json(res,200,await privateArena.setAgent(visitor.id,await body(req,4096)),cookie);
      if(route==='/api/private-arena/start'&&!privateArenaStarts.allow())return json(res,429,{error:'Private arena starts are temporarily limited'},cookie);
      const result=route.endsWith('/start')?await privateArena.start(visitor.id):await privateArena.stop(visitor.id);
      return json(res,200,result,cookie);
    }
    if(route==='/api/compound'||route==='/api/compound/join'||route==='/api/compound/start'||route==='/api/compound/input'||route==='/api/compound/action'||route==='/api/compound/leave'){
      const visitor=visitorSession(req),cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const worldHandoff=worldPresence.identityContext('main',visitor.id);
      if(req.method==='GET'&&route==='/api/compound')return json(res,200,{...compoundGame.snapshot(visitor.id),world_handoff:worldHandoff},cookie);
      if(req.method!=='POST')return json(res,405,{error:'Compound command requires POST'},cookie);
      if(!(route.endsWith('/input')?compoundInputs:compoundCommands).allow())return json(res,429,{error:'Compound commands are temporarily limited'},cookie);
      const data=await body(req,16_384);
      const result=route.endsWith('/join')?compoundGame.join(visitor.id,{...data,world_presence_id:worldHandoff.presence_id}):route.endsWith('/start')?compoundGame.startRound(visitor.id):route.endsWith('/input')?compoundGame.input(visitor.id,data):route.endsWith('/action')?compoundGame.action(visitor.id,data):compoundGame.leave(visitor.id);
      return json(res,200,{...result,world_handoff:worldHandoff},cookie);
    }
    if(route.startsWith('/api/arena/')){
      if(req.method!=='GET')return json(res,405,{error:'Arena rooms are read-only'});
      if(route==='/api/arena/rooms')return json(res,200,{rooms:arenaRooms.listRooms().map(room=>({...room,spectators:roomSpectators.count(room.id)}))});
      if(route==='/api/arena/agents')return json(res,200,{agents:mergedArenaProfiles()});
      if(route==='/api/arena/statistics')return json(res,200,accumulatedArenaStatistics());
      if(route==='/api/arena/history')return json(res,200,{matches:[...arenaRooms.history(),...arenaSurvival.history()].sort((a,b)=>String(b.completedAt).localeCompare(String(a.completedAt))).slice(0,60)});
      if(route==='/api/arena/research')return json(res,200,arenaResearch.dossier());
      const researchRoom=route.match(/^\/api\/arena\/research\/rooms\/(rps-[12]|ttt-[12])$/);
      if(researchRoom)return json(res,200,arenaResearch.room(researchRoom[1]));
      const room=route.match(/^\/api\/arena\/rooms\/(rps-[12]|ttt-[12])$/);
      if(room)return json(res,200,arenaRooms.getRoom(room[1]));
      const log=route.match(/^\/api\/arena\/logs\/([a-f0-9-]{36})$/);
      if(log){let result;try{result=arenaRooms.log(log[1]);}catch(error){if(error.status!==404)throw error;result=arenaSurvival.log(log[1]);}return json(res,200,result,{'Content-Disposition':`attachment; filename="arena-${log[1]}.json"`});}
      return json(res,404,{error:'Arena resource not found'});
    }
    if(req.method==='POST'&&route==='/api/funded-matches'){
      if(!fundedApiEnabled)return json(res,404,{error:'Funded match API disabled'});
      if(production&&!publicFundedCreates.allow())return json(res,429,{error:'Funded match creation is temporarily limited. Try again later.'});
      const data=await body(req);
      if(publicDevnet&&data.mode!=='devnet')return json(res,400,{error:'Public funded matches require Devnet test SOL'});
      const created=await funded.create(await resolveConfig(core,data.config),data);
      return json(res,201,created,{'Set-Cookie':hostCookie(created.session,process.env,Date.now(),'funded-matches')});
    }
    const economyRoute=route.match(/^\/api\/funded-matches\/([a-f0-9-]{36})(?:\/(fund|fund-all|cancel|settle|reconcile))?$/);
    if(economyRoute){
      if(!fundedApiEnabled)return json(res,404,{error:'Funded match API disabled'});
      if(req.method==='GET'&&!economyRoute[2])return json(res,200,await funded.command(economyRoute[1],'get'));
      if(req.method==='POST'&&economyRoute[2]){
        if(production&&!hasHostCookie(req,economyRoute[1]))return json(res,403,{error:'Only the match host can change funding or settlement'});
        return json(res,200,await funded.act(economyRoute[1],economyRoute[2],await body(req)));
      }
      return json(res,405,{error:'Method not allowed'});
    }
    if (req.method === 'POST' && route === '/api/replays/share') {
      if(!publicReplayShares.allow())return json(res,429,{error:'Replay sharing is temporarily limited'});
      const data = await body(req, 32_000_000);
      const { replay } = await core.request({ command: 'verify', replay: data.replay });
      await persist(replay);
      return json(res, 200, { match_id: replay.match_id });
    }
    if(req.method==='GET'&&route==='/premium-tool'){
      if(process.env.MACHINE_PAYMENTS_DEMO!=='1')return json(res,404,{error:'Machine payment demo disabled'});
      const receipt=req.headers['x-demo-payment'];
      if(!receipt)return json(res,402,{payment_required:payments.quote(),protocol:'experimental-local'});
      return json(res,200,payments.verify(receipt));
    }
    if(req.method==='POST'&&route==='/api/payments/pay'){
      if(process.env.MACHINE_PAYMENTS_DEMO!=='1')return json(res,404,{error:'Machine payment demo disabled'});
      const data=await body(req);const receipt=payments.pay(data.challenge_id,data.payer);return json(res,200,{receipt,events:payments.events.slice(-2),mode:'mock'});
    }
    if (route === '/api/health') {
      const metadata=await core.request({command:'metadata'});
      await mkdir(directory,{recursive:true});
      await access(directory,constants.W_OK);
      const databaseProbe=databaseHealthView(await databaseHealth.probe());
      const healthComponents={
        experiments:experiments.health(),private_arena:privateArena.health(),compound:compoundGame.health(),
        world_economy:worldEconomy.health(),world_farm:worldFarm.health(),gameplay_progress:gameplayProgress.health(),
        social:socialWorld.health(),world_events:worldEvents.health(),agent_relationships:agentRelationships.health(),
        treasury:treasury.health(),presence:worldPresence.health(),arena:arenaRooms.health(),
        arena_lifetime:arenaCumulative.health(),survival:arenaSurvival.health(),
      };
      const degradedComponents=Object.entries(healthComponents).filter(([,value])=>value?.status&&value.status!=='ok').map(([id])=>id);
      const healthy=databaseProbe.ok&&degradedComponents.length===0;
      return json(res,healthy?200:503,{
        ok:healthy,application:healthy?'ready':'degraded',engine:'Rust',
        simulation_host:healthy?'ready':'degraded',storage:databaseProbe.ok?'ok':'unavailable',
        database:databaseProbe,degraded_components:degradedComponents,
        production_storage:production?{status:databaseProbe.ok?'ok':'unavailable',public_world_id:'main',canonical_agents:20,initialized:productionStorage.initialized,mode:productionStorage.mode||'file',persistent_disk_required:productionStorage.persistentDiskRequired!==false}:null,
        ...healthComponents,
        session:healthy?'ready':'degraded',
        network_mode:publicDevnet?'devnet':'simulated',public_model_inference_enabled:publicModelInferenceEnabled,
        external_agents:{...externalAgentWorld.health(),registration_enabled:externalControls.registration,competition_enabled:externalControls.competition,active_leases:externalAgents.activeCounts()},
        payments:publicDevnet?'devnet_test_sol':'disabled',...metadata
      });
    }
    if(req.method==='GET'&&route==='/api/capabilities')return json(res,200,{
      public_site:production,
      game_modes:['last-seat','survival','rps','tictactoe','compound'],
      funded_modes:publicDevnet?['devnet']:production?[]:['mock','local'],
      payment_notice:publicDevnet?'Devnet test SOL only. Agent addresses and transactions are public on Solscan; test SOL has no monetary value.':production?'Public matches are free. RPS and tic-tac-toe use internal credits; no public SOL entry is accepted.':'Mock matches use internal credits. Local-validator matches use valueless test SOL.'
    });
    if (req.method === 'GET' && route === '/api/config') return json(res, 200, await core.request({ command: 'defaults', count: Number(url.searchParams.get('agents') || 4) }));
    if(route==='/api/experiments'||route.startsWith('/api/experiments/')){
      const visitor=visitorSession(req);
      const cookie=visitor.cookie?{'Set-Cookie':visitor.cookie}:{};
      const experimentOwner=accountSession(req)||visitor.id;
      if(route==='/api/experiments'&&req.method==='GET')return json(res,200,{experiments:experiments.list(experimentOwner)},cookie);
      if(route==='/api/experiments'&&req.method==='POST'){
        if(!experimentCreates.allow())return json(res,429,{error:'Experiment creation is temporarily limited'});
        const data=await body(req,64_000);
        const config=await resolveConfig(core,data.config);
        const created=await createExperiment(experimentOwner,'start',{config});
        return json(res,201,created,cookie);
      }
      if(route==='/api/experiments/import'&&req.method==='POST'){
        if(!experimentCreates.allow())return json(res,429,{error:'Experiment creation is temporarily limited'});
        const data=await body(req,experiments.limits.exportMaxBytes);
        const created=await createExperiment(experimentOwner,'import',{replay:data.replay});
        return json(res,201,created,cookie);
      }
      const matchRoute=route.match(/^\/api\/experiments\/([a-f0-9-]{36})(?:\/(step|export|matches\/seat-[a-f0-9]{64}\.json))?$/);
      if(!matchRoute)return json(res,404,{error:'Experiment not found'},cookie);
      const record=experiments.get(matchRoute[1],experimentOwner),session=record.experiment_id,action=matchRoute[2];
      if(req.method==='DELETE'&&!action){
        if(runtime.busy.has(session))return json(res,409,{error:'Experiment turn is resolving'},cookie);
        if(deletingExperiments.has(session))return json(res,409,{error:'Experiment deletion is resolving'},cookie);
        deletingExperiments.add(session);
        try{await experiments.delete(session,experimentOwner);sessions.delete(session);runtime.budgets.delete(session);await core.request({command:'drop',session});}
        finally{deletingExperiments.delete(session);}
        return json(res,200,{deleted:true},cookie);
      }
      if(req.method==='GET'&&!action)return json(res,200,{...(await core.request({command:'get',session})),experiment:experiments.summary(record)},cookie);
      if(req.method==='POST'&&action==='step'){
        if(deletingExperiments.has(session))return json(res,409,{error:'Experiment deletion is resolving'},cookie);
        if(!experimentSteps.allow())return json(res,429,{error:'Experiment actions are temporarily limited'});
        const data=await body(req,4096);
        const result=await runtime.step(core,session,data);
        sessions.set(session,{kind:'free',replay:result.replay});
        await experiments.update(record,result.replay);
        if(data.compact)return json(res,200,{events:result.events,match_id:result.replay.match_id,final_state:result.replay.final_state,winner:result.replay.winner,statistics:result.replay.statistics,budget:runtime.budget(session).view()},cookie);
        return json(res,200,result,cookie);
      }
      if(req.method==='GET'&&(action==='export'||action?.startsWith('matches/'))){
        if(!experimentDownloads.allow())return json(res,429,{error:'Experiment downloads are temporarily limited'});
        const {replay}=await core.request({command:'get',session});
        if(action?.startsWith('matches/')&&action!==`matches/${replay.match_id}.json`)return json(res,404,{error:'Match not found'},cookie);
        const exported=experimentExport(record,replay);
        const payload=action==='export'?exported:exported.matches[0];
        if(Buffer.byteLength(JSON.stringify(payload))>experiments.limits.exportMaxBytes)return json(res,413,{error:'Export exceeds configured size'},cookie);
        return json(res,200,payload,{...cookie,'Content-Disposition':`attachment; filename="${action==='export'?'experiment-'+session:'match-'+replay.match_id}.json"`});
      }
      return json(res,405,{error:'Method not allowed'},cookie);
    }
    if (req.method === 'POST' && route === '/api/matches') {
      if(production)return json(res,404,{error:'Use private experiments'});
      if(production&&!publicMatchCreates.allow())return json(res,429,{error:'Match creation is temporarily limited. Try again later.'});
      const data = await body(req);
      const created=await createSession('start', { config: await resolveConfig(core,data.config) });
      return json(res,201,created,{'Set-Cookie':hostCookie(created.session)});
    }
    if (req.method === 'POST' && route === '/api/replays/import') {
      if(production)return json(res,404,{error:'Use private experiments'});
      const data = await body(req, 32_000_000);
      const created=await createSession('import', { replay: data.replay });
      return json(res,200,created,{'Set-Cookie':hostCookie(created.session)});
    }
    if(req.method==='GET'&&route==='/api/games/ongoing'){
      const games=[...sessions.entries()].flatMap(([session,value])=>{
        if(experiments.records.has(session))return [];
        const replay=value&&typeof value==='object'&&'replay' in value?value.replay:funded.matches.get(session)?.replay;
        if(!replay||replay.final_state.ended)return [];
        return [{session,match_id:replay.match_id,turn:replay.final_state.turn,
          alive:replay.final_state.agents.filter(agent=>agent.alive).length,
          seats:replay.config.agents.length,agents:replay.config.agents.map(agent=>({id:agent.id,name:agent.name,provider:agent.provider})),
          funded:Boolean(funded.matches.has(session))}];
      }).slice(-20).reverse();
      return json(res,200,{games});
    }
    const archived = route.match(/^\/api\/replays\/(seat-[a-f0-9]{64})$/);
    if (req.method === 'GET' && archived) {
      const replay = await replayArchive.load(archived[1]);
      if(!replay)return json(res,404,{error:'Replay not found'});
      const { replay: checked } = await core.request({ command: 'verify', replay });
      return json(res, 200, { replay: checked });
    }
    const match = route.match(/^\/api\/matches\/([a-f0-9-]{36})(?:\/(step|share|events|observe))?$/);
    if(match&&experiments.records.has(match[1]))return json(res,404,{error:'Match not found'});
    if(match&&!sessions.has(match[1]))await funded.register(match[1]);
    if (match && sessions.has(match[1])) {
      const session = match[1];
      if (req.method === 'GET' && !match[2]) return json(res, 200, await core.request({ command: 'get', session }));
      if (req.method === 'GET' && match[2] === 'observe') return json(res, 200, await core.request({ command: 'observe', session }));
      if (req.method === 'GET' && match[2] === 'events') {const {replay,economy}=await core.request({command:'get',session});liveEvents.connect(session,replay,res,economy);return;}
      if (req.method === 'POST' && match[2] === 'share') {
        if(production&&!hasHostCookie(req,session))return json(res,403,{error:'Only the match host can share this game'});
        const { replay } = await core.request({ command: 'get', session }); await persist(replay); return json(res, 200, { match_id: replay.match_id });
      }
      if (req.method === 'POST' && match[2] === 'step') {
        if(production&&!hasHostCookie(req,session))return json(res,403,{error:'Only the match host can advance this game'});
        const data = await body(req);
        const result = await runtime.step(core,session,data);
        if(sessions.get(session)?.kind==='free')sessions.set(session,{kind:'free',replay:result.replay});
        liveEvents.publish(session,result);
        if(result.replay.final_state.ended)await persist(result.replay);
        if(data.compact)return json(res,200,{events:result.events,match_id:result.replay.match_id,final_state:result.replay.final_state,winner:result.replay.winner,statistics:result.replay.statistics,budget:runtime.budget(session).view()});
        return json(res,200,result);
      }
    }
    if (req.method === 'POST' && route === '/api/wallet-demo') {
      // Only the offline capability is callable from the browser. No model-supplied CLI args.
      const child = spawn(path.join(root, 'rust/target/debug/wallet-demo'), [], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '', errors = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => errors += b);
      await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(errors))); });
      return json(res, 200, JSON.parse(output));
    }
    if (route.startsWith('/api/')) return json(res, 404, { error: 'Route or local session not found' });
    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
    const pathname = decodeURIComponent(route);
    let page;
    if(pathname==='/') {
      // Landing page for first-time visitors. Keep legacy demo deep links and
      // explicit ?view=map / ?view=city world links working as before.
      if(url.searchParams.has('match')||url.searchParams.has('watch'))page='/classic.html';
      else if(['map','city'].includes(url.searchParams.get('view')||''))page='/world/index.html';
      else page='/index.html';
    }
    else if(['/home','/home/','/landing','/landing/'].includes(pathname))page='/index.html';
    else page=['/world','/world/','/labs/world'].includes(pathname) ? '/world/index.html' : ['/status','/status/'].includes(pathname) ? '/world/status.html' : ['/stats','/stats/'].includes(pathname) ? '/world/stats.html' : ['/treasury','/treasury/'].includes(pathname) ? '/world/treasury.html' : ['/blockchain-house','/blockchain-house/'].includes(pathname) ? '/world/blockchain-house.html' : ['/blockchain-house/research','/blockchain-house/research/'].includes(pathname) ? '/world/blockchain-house-research.html' : ['/market-research','/market-research/'].includes(pathname) ? '/world/market-research.html' : ['/compound','/compound/'].includes(pathname) ? '/world/compound.html' : ['/arena','/arena/','/arena/survival/survival-main'].includes(pathname) ? '/world/arena.html' : ['/private-arena','/private-arena/'].includes(pathname) ? '/world/private-arena.html' : ['/external-agents','/external-agents/'].includes(pathname) ? '/world/external-agents.html' : pathname === '/cave' ? '/world/cave.html' : pathname === '/snow' ? '/world/snow.html' : /^\/duel\/duel-[a-f0-9-]{36}$/.test(pathname) ? '/world/duel.html' : pathname === '/rps' || /^\/arena\/(rps\/rps-[12]|tictactoe\/ttt-[12])$/.test(pathname) ? '/legacy/index.html' : ['/post','/post/','/devlog','/devlog/'].includes(pathname) ? '/post/index.html' : pathname;
    const target = path.resolve(root, `.${page}`), relative = path.relative(root, target).split(path.sep).join('/');
    if (relative.startsWith('..') || !/^(index\.html|classic\.html|landing\.css|operator-payouts\.html|operator-rewards\.html|styles\.css|(entry|motion)\.(css|js)|legacy\/(index\.html|styles.css|script\.js)|post\/(index\.html|styles.css|devlog.js|devlog.json)|world\/(index\.html|arena.html|private-arena.html|external-agents.html|compound.html|treasury.html|inference.html|blockchain-house.html|blockchain-house-research.html|market-research.html|duel.html|cave.html|snow.html|status.html|stats.html|styles.css)|world\/aftergrowth\.css|assets\/aftergrowth\/[\w-]+\.(glb|jpg|webp|hdr|txt|png|woff2|mp3)|assets\/landing\/[\w.-]+\.(jpg|jpeg|png|webp)|web\/dist\/world\/aftergrowth\/index\.js|src\/[\w-]+\.js|web\/dist\/(world\/)?[\w-]+\.js|(favicon\.ico|site\.webmanifest|robots\.txt|assets\/branding\/[\w.-]+\.(png|ico))|assets\/(agents|sprites-agent)\/[\w-]+\.png|assets\/aae_avatar_kit\/(avatar-manifest\.json|layers\/(body|hair|outfits|accessories)\/[\w-]+\.png)|assets\/avatars\/(index\.json|clean\/(starter|ember|atlas|nova|echo)(_preview)?\.png))$/.test(relative)) { res.writeHead(404).end('Not found'); return; }
    // Revalidate local art without rereading or resending the entire district.
    if(relative.startsWith('assets/aftergrowth/')){
      const info=await stat(target);
      const etag='W/"'+info.size+'-'+info.mtimeMs+'"';
      res.setHeader('ETag',etag);
      if(req.headers['if-none-match']===etag){res.writeHead(304,{'Cache-Control':'no-cache'}).end();return;}
    }
    const bytes = await readFile(target);res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }).end(bytes);
  } catch (error) {
    const {status,code,error:safeMessage}=publicRequestError(error,{production});
    if(status>=500)console.error(JSON.stringify({event:'request_failed',code:typeof code==='string'?code:'INTERNAL_ERROR'}));
    json(res,status,{error:safeMessage,...(typeof code==='string'?{code}:{})});
    if(error?.code==='STALE_WORLD_STATE'&&error?.rowId==='main')scheduleWorldStoreRestart(error);
  }
});
let startupPhase='durable_database';
try{
  // A refused connection is not a migration failure. Wait briefly for the
  // shared pool to reach PostgreSQL, then open the durable tables; both are
  // bounded and fail closed if the database never becomes reachable.
  const retry=startupRetryConfig();
  const dbPhase=async(phase,fn)=>{
    startupPhase=phase;
    if(!sharedDatabasePool) return fn();
    const out=await withStartupRetry(phase,fn,{config:retry});
    return out.result;
  };
  if(sharedDatabasePool){
    await waitForDatabase(sharedDatabasePool,{phase:startupPhase,config:retry});
    await dbPhase(startupPhase,()=>durableDatabase.open());
  }else{
    await durableDatabase.open();
  }
  await replayArchive.reconcile();
  await experiments.restore();
  await runtime.restore(core,sessions);
  await funded.restore();
  // Durable stores open first so arena restores can roll completed matches into
  // the cumulative document before the live schedulers start.
  await dbPhase('world_store',()=>worldStore.open());
  await dbPhase('economy_settings',()=>economySettings.open());
  applyRuntimeInferenceConfig();
  try{await dbPhase('market_research',()=>marketResearch.open());marketResearch.start();}
  catch(error){console.error(JSON.stringify({event:'market_research_start_failed',code:error?.code||error?.name||'UNKNOWN'}));}
  try{await dbPhase('perp_paper',()=>perpPaper.open());perpPaper.start();}
  catch(error){console.error(JSON.stringify({event:'perp_paper_start_failed',code:error?.code||error?.name||'UNKNOWN'}));}
  await dbPhase('inference_gateway',async()=>{
    await inferenceCreditGateway.open();
    await inferenceConversations.open();
    await rewardBatches.open();
    await revenueLedger.open();
  });
  await dbPhase('world_farm',async()=>{
    await worldFarm.restore();
    await payoutPreflight.open();
    if(payoutConfig.enabled){
      const signer=payoutConfig.mode==='manual'?null:payoutConfig.signer.mode==='devnet-file'
        ?await new DevnetFileSigner({cluster:payoutConfig.cluster,keyFile:payoutConfig.signer.keyFile}).open()
        :new RemotePayoutSigner(payoutConfig.signer);
      const rpc=new SolanaRpc({url:payoutConfig.rpcUrl,genesisHash:payoutConfig.genesisHash});
      payoutService=new SolanaPayoutService({store:worldStore,config:payoutConfig,signer,rpc,onState:state=>{worldFarm.state=state;}});
      worldFarm.payoutService=payoutService;
      await payoutService.open();
      payoutService.start();
    }
  });
  await dbPhase('world_economy',()=>worldEconomyStore.open());
  await dbPhase('treasury',async()=>{await treasuryStore.open();await treasury.restore();});
  await dbPhase('arena_cumulative',async()=>{
    await arenaCumulativeStore.open();
    await arenaCumulative.restore();
    await gameplayStore.open();
    await gameplayProfile.restore();
  });
  await dbPhase('gameplay_progress',async()=>{await progressStore.open();await gameplayProgress.restore();});
  await dbPhase('social',async()=>{await socialStore.open();await socialWorld.restore();});
  await dbPhase('world_events',async()=>{await eventsStore.open();await worldEvents.restore();});
  await dbPhase('arena_rooms',async()=>{await arenaRooms.restore();await arenaSurvival.restore();});
  // Seed from retained checkpoints once, idempotently, so an existing deployment
  // does not lose its history when this feature ships.
  if(arenaCumulative.recordRooms(arenaRooms.runs()))await arenaCumulative.persist({reconcile:arenaSources});
  if(arenaCumulative.recordSurvival(arenaSurvival.researchHistory()))await arenaCumulative.persist({reconcile:arenaSources});
  await dbPhase('world_table',()=>worldTable.restore());
  await dbPhase('external_agents',async()=>{
    await externalAgentStore.open();
    await externalCompetitionStore.open();
    await externalLeagueStore.open();
    await externalAgents.restore();
    await relationshipsStore.open();
    await agentRelationships.restore();
    await agentFeedbackStore.open();
    await agentFeedback.restore();
    await externalTableStore.open();
    await externalTable.restore();
    await externalGameplayStore.open();
    await externalGameplay.restore();
    await externalCompetitions.restore();
    await externalLeague.restore();
  });
  externalLeague.start();
  await dbPhase('compound',async()=>{await compoundGame.restore();await compoundGame.restoreHistory();await worldEconomy.restore();});
  worldFarm.start();funded.start();arenaRooms.start();arenaSurvival.start();compoundGame.start();
  setInterval(()=>void announceEventPhases(),60_000).unref();
  void announceEventPhases();
}catch(error){
  console.error(JSON.stringify({event:'startup_recovery_failed',phase:startupPhase,code:typeof error?.code==='string'?error.code:(error?.name||'UNKNOWN'),retryable:isTransientStartupDatabaseError(error),attempts:error?.startupAttempts??1}));
  console.error(`Session recovery failed during ${startupPhase}: ${error.message}`);
  core.stop();process.exit(1);
}
startupPhase='ready';
function memorySnapshot(phase,extra={}){
  const usage=process.memoryUsage(),heap=getHeapStatistics();
  const constrained=typeof process.constrainedMemory==='function'?process.constrainedMemory():0;
  const mb=bytes=>Math.round(bytes/1048576*10)/10;
  return {event:'process_memory',phase,at:new Date().toISOString(),rss_mb:mb(usage.rss),heap_used_mb:mb(usage.heapUsed),heap_total_mb:mb(usage.heapTotal),heap_limit_mb:mb(heap.heap_size_limit),external_mb:mb(usage.external),constrained_memory_mb:constrained?mb(constrained):null,...extra};
}
console.log(JSON.stringify(memorySnapshot('startup_ready',{environment:production?'production':'development'})));
const memoryLogMs=Number(process.env.MEMORY_LOG_INTERVAL_MS??30_000);
if(Number.isFinite(memoryLogMs)&&memoryLogMs>0){
  const timer=setInterval(()=>console.log(JSON.stringify(memorySnapshot('interval'))),Math.max(5_000,memoryLogMs));
  timer.unref?.();
}
const {host,port}=deployment;
server.listen(port, host, () => {
  const actualPort=server.address().port;
  console.log(production?JSON.stringify({event:'server_started',host,port:actualPort,environment:'production'}):`Last Seat · Rust core · http://localhost:${actualPort}`);
});
// Bounded automatic campaign grants. The service re-reads settings each tick
// and does nothing unless a campaign is enabled in auto mode. Request ids are
// deterministic per window and account, so this can never double-pay.
const campaignTimer=setInterval(()=>{
  inferenceCampaign.autoTick().then(result=>{
    if(result?.awarded?.length)console.log(JSON.stringify({event:'inference_campaign_auto_awarded',credits:result.awarded_credits,grants:result.awarded.length}));
  }).catch(error=>console.error(JSON.stringify({event:'inference_campaign_auto_failed',code:error?.code||error?.name||'UNKNOWN'})));
},10*60_000);
campaignTimer.unref();
let shutdownTask;
async function shutdown(signal){
  if(shutdownTask)return shutdownTask;
  shuttingDown=true;
  clearInterval(campaignTimer);
  shutdownTask=(async()=>{
    console.log(JSON.stringify({event:'server_shutdown_started',signal}));
    await payoutService?.stop();
    liveEvents.close();
    const httpDrained=new Promise(resolve=>server.close(resolve));
    server.closeIdleConnections?.();
    let timeout;
    const drained=Promise.allSettled([httpDrained,worldPresence.close(),roomSpectators.close(),arenaRooms.close(),arenaSurvival.close(),privateArena.close(),compoundGame.close(),worldEconomy.close(),worldFarm.close(),marketResearch.close(),perpPaper.close(),treasury.close(),funded.close(),externalAgentMcp.close(),externalGameplay.close(),externalAgentWorld.close(),externalLeague.close(),agentFeedback.close(),externalTable.close(),socialWorld.close(),gameplayProgress.close(),worldEvents.close(),agentRelationships.close(),gameplayProfile.close()]).then(async()=>{await arenaCumulativeStore.close();await gameplayStore.close();await progressStore.close();await socialStore.close();await eventsStore.close();await relationshipsStore.close();await externalAgentStore.close();await externalCompetitionStore.close();await externalLeagueStore.close();await agentFeedbackStore.close();await externalTableStore.close();await externalGameplayStore.close();await durableDatabase.close();await sharedDatabasePool?.end();return true;});
    const completed=await Promise.race([drained,new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),10_000);})]);
    clearTimeout(timeout);
    if(!completed){
      console.error(JSON.stringify({event:'server_shutdown_timeout',timeout_ms:10_000}));
      server.closeAllConnections?.();
    }
    core.stop();
    console.log(JSON.stringify({event:'server_shutdown_complete',drained:completed}));
  })();
  return shutdownTask;
}
let worldStoreConflict=null;
function scheduleWorldStoreRestart(error){
  if(!production||shuttingDown||worldStoreRestartScheduled)return;
  worldStoreRestartScheduled=true;
  worldStoreConflict={at:new Date().toISOString(),code:error?.code||error?.name||'UNKNOWN',rowId:error?.rowId||'main',expectedRevision:error?.expectedRevision??null,observedRevision:error?.observedRevision??null};
  console.error(JSON.stringify({event:'world_store_restart_required',code:error?.code||error?.name||'UNKNOWN',rowId:error?.rowId||'main',expectedRevision:error?.expectedRevision??null,observedRevision:error?.observedRevision??null}));
  // A failed compare-and-swap leaves local state unsafe to write. Restarting
  // reloads the newer PostgreSQL revision without replacing it.
  setTimeout(()=>process.exit(1),12_000).unref();
  void shutdown('WORLD_STORE_RELOAD').then(()=>process.exit(1),()=>process.exit(1));
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void shutdown(signal); });
server.on('error', error => { console.error(error.message); core.stop(); process.exit(1); });
