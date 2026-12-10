type SourceKind = 'live' | 'stale' | 'unavailable';

interface MarketSource {
  provider?: string;
  kind?: SourceKind;
  fetchedAt?: string | null;
  note?: string;
  message?: string;
  ageMs?: number;
}

interface MarketPrices {
  buyYes?: number | null;
  sellYes?: number | null;
  buyNo?: number | null;
  sellNo?: number | null;
}

interface MarketLiquidity {
  yesUsd?: number | null;
  noUsd?: number | null;
  totalUsd?: number | null;
}

interface Market {
  marketId: string;
  eventId?: string | null;
  question: string;
  eventTitle?: string;
  category?: string;
  status?: string;
  result?: 'yes' | 'no' | null;
  closeTime?: number | null;
  expiry?: string | null;
  prices?: MarketPrices;
  impliedYes?: number | null;
  impliedNo?: number | null;
  volumeUsd?: number | null;
  liquidity?: MarketLiquidity | null;
  trend?: {
    latest?: number | null; asOf?: string | null; samples?: number;
    min24h?: number | null; max24h?: number | null;
    change1h?: number | null; change6h?: number | null; change24h?: number | null;
    volatility24h?: number | null;
  } | null;
  daysToClose?: number | null;
  rules?: string[];
  source?: MarketSource;
}

interface Forecast {
  probabilityYes: number | null;
  confidence: number;
  rationale: string;
  evidence?: string[];
  bullishFactors?: string[];
  bearishFactors?: string[];
  uncertainties?: string[];
  invalidationConditions?: string[];
}

interface Commitment {
  status?: string;
  hash?: string | null;
  signature?: string | null;
  cluster?: string | null;
  explorerUrl?: string | null;
  committedAt?: string | null;
  confirmedAt?: string | null;
  signer?: string | null;
  note?: string | null;
  errorCode?: string | null;
  payload?: {marketSnapshotId?: string; modelId?: string; probabilityYes?: number; createdAt?: string} | null;
  canonical?: string | null;
  verifies?: boolean | null;
}

interface EvidenceNewsItem {
  title: string;
  url?: string | null;
  source?: string | null;
  publishedAt?: string | null;
  label?: string;
  summary?: string;
  untrusted?: boolean;
}

interface DecisionEvidence {
  evidenceId?: string | null;
  asset?: {symbol: string; name: string} | null;
  required?: boolean;
  available?: boolean;
  complete?: boolean;
  reason?: string | null;
  fetchedAt?: string | null;
  spot?: {priceUsd?: number | null; provider?: string; fetchedAt?: string | null; stale?: boolean; ageMs?: number | null} | null;
  changes?: {h1?: number | null; h24?: number | null; d7?: number | null; d30?: number | null} | null;
  volume?: {base24h?: number | null; quote24hUsd?: number | null} | null;
  volatility?: {h24Annualized?: number | null; d7Annualized?: number | null; d30Annualized?: number | null} | null;
  highsLows?: {h24?: {high?: number | null; low?: number | null}; d7?: {high?: number | null; low?: number | null}; d30?: {high?: number | null; low?: number | null}} | null;
  candles?: {hourly?: Array<{t: number; c: number}>; daily?: Array<{t: number; c: number}>} | null;
  strike?: {primary?: {value: number; distanceUsd: number; distancePct: number; relative: string} | null; parsed?: string} | null;
  quant?: {strikeModels?: Array<{strike: number; probabilityYes: number; model: string}>} | null;
  temporal?: {currentUtc?: string; expiresAt?: string | null; hoursRemaining?: number | null; daysRemaining?: number | null; expired?: boolean; resolutionTimezone?: string} | null;
  pathDependent?: {isPathDependent?: boolean; alreadyTriggered?: boolean} | null;
  microstructure?: {
    impliedYes?: number | null;
    yes?: {bid?: number | null; ask?: number | null; spread?: {bps?: number | null; percent?: number | null}; slippageBps?: number | null; depthUsd?: number | null};
    no?: {bid?: number | null; ask?: number | null; spread?: {bps?: number | null; percent?: number | null}; slippageBps?: number | null; depthUsd?: number | null};
  } | null;
  source?: {provider?: string; kind?: string; fetchedAt?: string | null; candleProvider?: string | null} | null;
  freshness?: {stale?: boolean; ageMs?: number | null} | null;
  news?: {kind?: string; fetchedAt?: string | null; notice?: string; items?: EvidenceNewsItem[]} | null;
}

interface Decision {
  id: string;
  agentId: string;
  agentName: string;
  baseline?: boolean;
  marketId: string;
  question: string;
  createdAt: string;
  market?: {impliedYes?: number | null; closeTime?: number | null; expiry?: string | null; source?: MarketSource | null};
  forecast?: Forecast | null;
  model?: {provider?: string; model?: string; latencyMs?: number; costUsd?: number | null; attempts?: number | null} | null;
  assessment?: {action?: string; edge?: number | null; rawEdge?: number | null; netEdge?: number | null; reason?: string} | null;
  evidenceId?: string | null;
  evidenceGate?: boolean;
  evidence?: DecisionEvidence | null;
  execution?: {status?: string; reason?: string; side?: 'yes' | 'no' | null; contracts?: number; entryPrice?: number; feeUsd?: number; costUsd?: number} | null;
  commitment?: Commitment | null;
  outcome?: {result?: 'yes' | 'no'; brier?: number | null; correctSide?: boolean | null} | null;
}

interface Metrics {
  equity: number;
  cash: number;
  openValue: number;
  invested: number;
  totalPnl: number;
  roi: number;
  feesPaid: number;
  maxDrawdownPct: number;
  decisions: number;
  openPositions: number;
  resolvedPositions: number;
  wins: number;
  losses: number;
  accuracy: number | null;
  brier: {score: number | null; count: number};
  resolvedForecasts?: number;
  tradeFrequency?: number | null;
  abstentionRate?: number | null;
  calibration?: Array<{from: number; to: number; count: number; meanForecast: number | null; observedRate: number | null}>;
  equityCurve?: Array<{at: string; equity: number}>;
}

interface Position {
  id: string;
  marketId: string;
  question: string;
  side: 'yes' | 'no';
  contracts: number;
  entryPrice: number;
  costUsd: number;
  openedAt: string;
  mark?: number;
}

interface Agent {
  id: string;
  profile: {id: string; slug: string; name: string; strategy: string; temperament?: string; baseline?: boolean};
  status?: {kind?: string; message?: string; at?: string};
  lastRunAt?: string | null;
  metrics: Metrics;
  risk?: {exposureUsd: number; maxExposureUsd: number | null; maxPositionUsd: number | null; openPositions: number} | null;
  inference?: {configured: boolean; provider: string | null; model: string | null; latencyMs: number | null; averageLatencyMs: number | null; costUsd: number | null; lastAttemptAt: string | null; lastOutcome: string | null} | null;
  current?: {decisionId: string; marketId: string; question: string; createdAt: string; impliedYes: number | null; probabilityYes: number | null; confidence: number | null; action: string | null; execution: string | null; rationale: string | null} | null;
  lastCommitment?: Commitment | null;
  positions: Position[];
  settled?: Array<{marketId: string; question: string; side: string; result: string; payoutUsd: number; realizedPnl: number; settledAt: string}>;
  recentDecisions: Decision[];
  runs?: Array<{at: string; marketId: string; ok: boolean; code?: string | null; meta?: {provider?: string; model?: string} | null}>;
}

interface LeaderboardRow {
  rank: number;
  agentId: string;
  name: string;
  baseline?: boolean;
  equity: number;
  roi: number;
  brier: {score: number | null; count: number};
  accuracy: number | null;
  maxDrawdownPct: number;
  decisions: number;
  abstentions?: number;
  opened?: number;
  tradeFrequency?: number | null;
  abstentionRate?: number | null;
  averageLatencyMs?: number | null;
}

interface CommitmentRow {
  decisionId: string;
  agentId: string;
  agentName: string;
  marketId: string;
  question: string;
  probabilityYes: number | null;
  createdAt: string;
  commitment: Commitment;
}

interface VerificationSummary {
  hashed: number;
  onChain: number;
  latest?: VerificationProof | null;
  latestOnChain?: VerificationProof | null;
}

interface VerificationProof {
  decisionId?: string;
  ok?: boolean;
  reason?: string | null;
  storedHash?: string;
  recomputedHash?: string;
  hashMatches?: boolean;
  memoMatches?: boolean | null;
  signature?: string | null;
  cluster?: string | null;
  explorerUrl?: string | null;
  solscanUrl?: string | null;
  confirmationStatus?: string | null;
  finalizedAt?: string | null;
}

type ViewMode = 'live' | 'evidence';

interface Evidence {
  generatedAt: string;
  simulated?: boolean;
  disclaimer?: string;
  source?: MarketSource;
  markets: Market[];
  decisions: Decision[];
  leaderboard: LeaderboardRow[];
  resolutions?: Snapshot['resolutions'];
  rounds?: Snapshot['rounds'];
  feedback?: Snapshot['feedback'];
  verification?: VerificationSummary;
  model?: {name?: string; provider?: string};
}

interface Snapshot {
  simulated: boolean;
  notice: string;
  generatedAt: string;
  startingCash: number;
  source: MarketSource;
  marketsFetchedAt?: string | null;
  markets: Market[];
  agents: Agent[];
  leaderboard: LeaderboardRow[];
  recentDecisions: Decision[];
  rounds?: Array<Record<string, unknown>>;
  scheduler?: {nextTickAt?: string | null; running?: boolean};
  resolutions: Array<{marketId: string; question: string; result: 'yes' | 'no'; observedAt: string; resolveAt?: string | null}>;
  commitments?: CommitmentRow[];
  experiment?: {
    forecastMode: string;
    execution: string;
    baseline: string;
    replay: {available: boolean; note: string};
  };
  feedback: {count: number; averageRating: number | null; comparisons: {a: number; b: number; tie: number}};
  capabilities: {
    modelsConfigured: boolean;
    modelProvider?: string | null;
    modelName?: string | null;
    modelReason?: string | null;
    canOperate?: boolean;
    decisionsRecorded?: number;
    decisionCapacity?: number;
    autoRefreshMs?: number;
    commitments?: {enabled: boolean; configured: boolean; cluster: string; address: string | null; reason: string | null};
  };
  verification?: VerificationSummary | null;
  recorded?: boolean;
}

interface MarketDetail {
  market: Market;
  history: Array<{at: string; probabilityYes: number}>;
  trend?: Market['trend'];
  orderbook?: {yes?: {levels?: number; usd?: number}; no?: {levels?: number; usd?: number}; totalUsd?: number} | null;
  sources?: Record<string, MarketSource | null>;
  unavailable?: string;
  historyUnavailable?: string;
  orderbookUnavailable?: string;
}

interface PerpSnapshot {
  enabled?: boolean;
  status?: string;
  lastResearchAt?: string | null;
  limitations?: string;
  markets?: Array<{symbol: string; priceUsd?: number | null; referencePriceUsd?: number | null;
    priceChange24hPct?: number | null; volume24hUsd?: number | null; source?: {kind?: string; fetchedAt?: string | null}}>;
  agents?: Array<{name: string; method: string; equityUsd: number; cashUsd: number;
    positions: Array<{symbol: string; side: string; leverage: number; marginUsd: number;
      entryPrice: number; mark?: {currentPrice: number; pnlUsd: number} | null}>;
    trades: Array<{symbol: string; side: string; realizedPnlUsd: number; reason: string; closedAt: string}>;
    decisions: Array<{action: string; reason: string; at: string}>}>;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `$${Number(value).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

function pct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${(Number(value) * 100).toFixed(digits)}%`;
}

function signedPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const number = Number(value) * 100;
  return `${number >= 0 ? '+' : ''}${number.toFixed(digits)}%`;
}

function shortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString([], {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
}

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function statusChip(agent: Agent): HTMLSpanElement {
  const kind = agent.status?.kind;
  if (kind === 'model_unavailable' && !agent.current) return chip('MODEL OFFLINE', 'mr-badge--unavailable');
  if (kind === 'model_unavailable' || kind === 'model_degraded') return chip('MODEL DEGRADED', 'mr-badge--unavailable');
  if (kind === 'stale_data') return chip('STALE DATA', 'mr-badge--stale');
  return chip('MODEL', 'mr-badge--live');
}

function truncate(value: string | null | undefined, max: number): string {
  if (!value) return '';
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function sourceKind(source?: MarketSource | null): SourceKind {
  return source?.kind === 'live' ? 'live' : source?.kind === 'stale' ? 'stale' : 'unavailable';
}

function chip(text: string, extra = ''): HTMLSpanElement {
  return el('span', `mr-badge ${extra}`.trim(), text);
}

function sourceChip(source?: MarketSource | null): HTMLSpanElement {
  const kind = sourceKind(source);
  return chip(kind === 'live' ? 'LIVE' : kind === 'stale' ? 'STALE' : 'UNAVAILABLE', `mr-badge--${kind}`);
}

function resultChip(result: 'yes' | 'no' | null | undefined): HTMLSpanElement | null {
  if (result !== 'yes' && result !== 'no') return null;
  return chip(result.toUpperCase(), `mr-badge--${result}`);
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {'Content-Type': 'application/json', ...(init.headers ?? {})},
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as {error?: string}).error || `HTTP ${response.status}`);
  return data as T;
}

let snapshot: Snapshot | null = null;
let selectedMarketId: string | null = null;
let detail: MarketDetail | null = null;
let busy = false;
let autoSelected = false;
let mode: ViewMode = 'live';
let evidenceData: Evidence | null = null;

function setStatus(message: string, error = false): void {
  const node = $('mr-status');
  node.textContent = message;
  node.classList.toggle('is-error', error);
}

function setBusy(next: boolean): void {
  busy = next;
  const refresh = $<HTMLButtonElement>('mr-refresh');
  const round = $<HTMLButtonElement>('mr-round');
  const canOperate = mode === 'live' && snapshot?.capabilities.canOperate === true;
  refresh.disabled = busy || !canOperate;
  round.disabled = busy || !canOperate;
  if (!canOperate) {
    const reason = mode === 'evidence'
      ? 'Recorded evidence is read-only. Switch to the live terminal to run research actions.'
      : (snapshot?.capabilities.modelReason || 'Operator access is required on this deployment.');
    round.title = reason;
    refresh.title = reason;
  }
}

function renderMode(data: Snapshot): void {
  const banner = $('mr-mode-banner');
  banner.className = `mr-mode-banner mr-mode-banner--${mode}`;
  if (mode === 'evidence') {
    banner.textContent = 'RECORDED EVIDENCE · These forecasts were made at the timestamps shown. This is not live market data and no new decision is being made.';
  } else {
    const kind = sourceKind(data.source);
    banner.textContent = kind === 'live'
      ? 'LIVE TERMINAL · Prices are read from Jupiter now. Portfolios, fees and fills are simulated only.'
      : kind === 'stale'
        ? 'STALE SNAPSHOT · Showing the last successful market data. No new position can be opened on stale data.'
        : 'MARKET DATA UNAVAILABLE · No current Jupiter snapshot is shown. Recorded evidence remains available from the button above.';
  }
  $('mr-live-view').classList.toggle('is-active', mode === 'live');
  $('mr-evidence-view').classList.toggle('is-active', mode === 'evidence');
  const form = document.getElementById('mr-feedback-form') as HTMLFormElement | null;
  if (form) form.hidden = mode === 'evidence';
}

function renderGuide(data: Snapshot): void {
  const box = $('mr-demo-guide');
  box.replaceChildren();
  const head = el('div', 'mr-demo-head');
  head.append(el('span', 'mr-demo-kicker', mode === 'evidence' ? 'RECORDED EVIDENCE · NOT LIVE' : 'FIRST VISIT · 60 SECOND GUIDE'));
  head.append(el('h2', '', mode === 'evidence' ? 'What you are looking at' : 'How this research floor works'));
  box.append(head);

  const steps = mode === 'evidence' ? [
    ['1 · The market', 'Prices and probabilities below were captured from Jupiter at the recorded time. They are a replay, not a live quote.'],
    ['2 · The agents', 'Three Last Seat identities and one market-implied control made the forecasts shown, with model identity and latency recorded.'],
    ['3 · The decisions', 'Every estimate, edge decision and simulated position is historical. Abstentions and model failures are kept, not hidden.'],
    ['4 · Verification', 'Each decision carries a SHA-256 hash. The panel below recomputes it and shows whether a Devnet memo was actually confirmed.'],
  ] : [
    ['1 · The market', 'Real Jupiter prices and orderbook depth appear on the left. "LIVE" means fetched in the last refresh; "STALE" means no new snapshot.'],
    ['2 · The agents', 'Trader, Analyst and Quant observe the same market independently. The baseline simply follows the market-implied probability.'],
    ['3 · The decision', 'A model estimate only becomes a simulated position when it clears its edge, confidence and risk limits. No wallet or real order is involved.'],
    ['4 · The evidence', 'Use "RECORDED EVIDENCE" to inspect a committed run, or run a research round if you have operator access. Forecast hashes are auditable.'],
  ];
  const list = el('div', 'mr-demo-steps');
  for (const [title, body] of steps) {
    const item = el('div', 'mr-demo-step');
    item.append(el('strong', '', title), el('p', '', body));
    list.append(item);
  }
  box.append(list);

  const verification = data.verification;
  const proof = el('div', 'mr-demo-verification');
  proof.append(el('strong', '', 'FORECAST VERIFICATION'));
  if (!verification) {
    proof.append(el('p', '', 'No forecast commitment information is available yet.'));
  } else {
    proof.append(el('p', '', `${verification.hashed} hashed forecast${verification.hashed === 1 ? '' : 's'} · ${verification.onChain} with a Devnet memo signature.`));
    const latest = verification.latestOnChain || verification.latest;
    if (latest) {
      const status = latest.reason === 'NOT_COMMITTED_ON_CHAIN'
        ? 'Hash recomputes correctly; no on-chain memo has been confirmed.'
        : latest.hashMatches
          ? `Hash recomputes correctly. Status: ${latest.reason || latest.confirmationStatus || 'verified'}.`
          : 'Stored hash does not match its payload.';
      proof.append(el('p', '', status));
      proof.append(el('code', '', String(latest.storedHash || '').slice(0, 24)));
      const solscan = latest.solscanUrl || latest.explorerUrl;
      if (latest.signature && solscan) {
        const link = el('a', '', 'VIEW ON SOLSCAN');
        link.href = solscan;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        proof.append(link);
      }
    }
  }
  box.append(proof);
  box.append(el('p', 'mr-demo-note', 'Live data, recorded evidence, historical replay and simulated trading are different things. The banner above always tells you which one you are reading.'));
}

function renderStatus(data: Snapshot): void {
  const kind = sourceKind(data.source);
  const latestEvidence = data.recentDecisions.find(decision => decision.evidence?.fetchedAt)?.evidence?.fetchedAt;
  const latestForecast = data.recentDecisions.find(decision => !decision.baseline)?.createdAt;
  const parts = [
    kind === 'live' ? 'MARKET DATA LIVE' : kind === 'stale' ? 'MARKET DATA STALE' : 'MARKET DATA UNAVAILABLE',
    data.source?.fetchedAt ? `quotes ${shortTime(data.source.fetchedAt)}` : 'no quotes yet',
    latestEvidence ? `evidence ${shortTime(latestEvidence)}` : 'no evidence yet',
    latestForecast ? `forecast ${shortTime(latestForecast)}` : 'no forecast yet',
    `${data.markets.length} market${data.markets.length === 1 ? '' : 's'}`,
    `${data.recentDecisions.length} recent decision${data.recentDecisions.length === 1 ? '' : 's'}`,
    `${data.feedback.count} feedback record${data.feedback.count === 1 ? '' : 's'}`,
  ];
  setStatus(parts.join(' · '), kind === 'unavailable');
  $('mr-notice').textContent = [data.notice, data.source?.message, data.capabilities.modelReason].filter(Boolean).join(' ');
  $('mr-market-count').textContent = String(data.markets.length);
  $('mr-model-chip').textContent = data.capabilities.modelsConfigured
    ? `${data.capabilities.modelProvider || 'model'} · ${data.capabilities.modelName || 'configured'}`
    : 'MODELS NOT CONFIGURED';
  $('mr-feed-count').textContent = String(data.recentDecisions.length);
  $('mr-feedback-count').textContent = data.feedback.count
    ? `${data.feedback.count} · avg ${data.feedback.averageRating ?? '—'}`
    : '0';
  renderHero(data);
}

/**
 * Five honest at-a-glance numbers. Aggregates are summed across the recorded
 * paper portfolios; nothing is projected, annualised or presented as live
 * trading performance.
 */
function renderHero(data: Snapshot): void {
  const completed = data.rounds?.find(round => Number(round.modelDecisions) > 0);
  const nextAt = data.scheduler?.nextTickAt ? Date.parse(data.scheduler.nextTickAt) : NaN;
  const next = data.scheduler?.running && Number.isFinite(nextAt)
    ? `next round in ${Math.max(0, Math.ceil((nextAt - Date.now()) / 60_000))} min` : 'next round: manual';
  $('mr-activity').textContent = `${data.markets.length} current market${data.markets.length === 1 ? '' : 's'} · ${completed && typeof completed.at === 'string' ? `last hosted round ${shortTime(completed.at)}` : 'no completed hosted round'} · ${next}`;
  const kind = sourceKind(data.source);
  $('mr-hero-source').textContent = kind === 'live' ? 'LIVE' : kind === 'stale' ? 'STALE' : 'UNAVAILABLE';
  $('mr-hero-fresh').textContent = data.source?.fetchedAt ? `Quotes ${shortTime(data.source.fetchedAt)}` : 'No quotes yet';
  $('mr-hero-fresh').className = kind === 'unavailable' ? 'is-negative' : kind === 'stale' ? 'is-warn' : 'is-positive';

  const totalEquity = data.agents.reduce((sum, agent) => sum + (Number.isFinite(agent.metrics.equity) ? agent.metrics.equity : 0), 0);
  const totalStart = data.agents.reduce((sum, agent) => sum + (Number.isFinite(agent.metrics.equity - agent.metrics.totalPnl) ? agent.metrics.equity - agent.metrics.totalPnl : 0), 0);
  const roi = totalStart > 0 ? (totalEquity - totalStart) / totalStart : null;
  $('mr-hero-equity').textContent = data.agents.length ? money(totalEquity) : '—';
  $('mr-hero-roi').textContent = data.agents.length
    ? `${signedPct(roi)} simulated · ${data.agents.length} portfolios`
    : 'Simulated portfolios';
  $('mr-hero-roi').className = roi == null ? '' : roi >= 0 ? 'is-positive' : 'is-negative';

  const modelAgents = data.agents.filter(agent => !agent.profile.baseline);
  const scored = modelAgents.filter(agent => (agent.metrics.brier.score != null) && (agent.metrics.brier.count > 0));
  const count = scored.reduce((sum, agent) => sum + agent.metrics.brier.count, 0);
  const weighted = count
    ? scored.reduce((sum, agent) => sum + (agent.metrics.brier.score as number) * agent.metrics.brier.count, 0) / count
    : null;
  $('mr-hero-brier').textContent = weighted == null ? '—' : weighted.toFixed(3);
  $('mr-hero-resolved').textContent = count ? `${count} resolved forecast${count === 1 ? '' : 's'}` : 'No resolved forecasts';

  const rows = data.commitments ?? [];
  const onchain = rows.filter(row => row.commitment.status === 'committed' || row.commitment.status === 'submitted').length;
  $('mr-hero-commit').textContent = rows.length ? `${onchain} / ${rows.length}` : '—';
  const health = data.capabilities.commitments;
  $('mr-hero-commit-state').textContent = health?.configured
    ? `On-chain ready · ${health.cluster}`
    : health?.enabled
      ? 'Enabled but key not ready · hashes only'
      : 'Hash-only fallback · commitments off';

  const experiment = data.experiment;
  $('mr-protocol').textContent = [
    experiment ? experiment.forecastMode.replace(/-/g, ' ').toUpperCase() : 'BLIND FORECAST',
    experiment ? experiment.execution.replace(/-/g, ' ').toUpperCase() : 'DETERMINISTIC EXECUTION',
    'BASELINE CONTROL',
    experiment?.replay.available ? 'REPLAY AVAILABLE' : 'REPLAY NOT YET AVAILABLE',
    'NO WALLET PATH',
  ].join(' · ');
}

function renderRecordedDetail(marketId: string): void {
  const box = $('mr-market-detail');
  const market = evidenceData?.markets.find(item => item.marketId === marketId);
  if (!market) {
    box.replaceChildren(el('p', 'mr-empty', 'This market is not part of the recorded evidence.'));
    return;
  }
  const wrapper = el('div', 'mr-recorded-detail');
  wrapper.append(el('p', 'mr-warning', 'RECORDED SNAPSHOT · Not a live Jupiter quote. Prices below were captured at the timestamp shown.'));
  const head = el('div', 'mr-detail-head');
  const title = el('div');
  title.append(el('h3', '', market.question));
  if (market.eventTitle) title.append(el('p', 'mr-subtle', market.eventTitle));
  head.append(title, sourceChip({...(market.source || {}), kind: 'stale', note: 'Recorded market snapshot'}));
  wrapper.append(head);
  const prices = el('div', 'mr-price-grid');
  const yes = el('div', 'mr-price-card mr-price-card--yes');
  yes.append(el('span', 'mr-price-label', 'RECORDED YES'), el('strong', '', pct(market.impliedYes)));
  const no = el('div', 'mr-price-card mr-price-card--no');
  no.append(el('span', 'mr-price-label', 'RECORDED NO'), el('strong', '', pct(market.impliedNo)));
  prices.append(yes, no);
  wrapper.append(prices);
  wrapper.append(el('p', 'mr-subtle', `Captured ${shortTime(market.source?.fetchedAt || evidenceData?.source?.fetchedAt)} · volume ${money(market.volumeUsd)}`));
  const related = (evidenceData?.decisions || []).filter(decision => decision.marketId === marketId).slice(0, 8);
  if (related.length) {
    const forecasts = el('div', 'mr-detail-forecasts');
    forecasts.append(el('h4', '', 'RECORDED AGENT FORECASTS'));
    for (const decision of related) forecasts.append(renderDecision(decision, true));
    wrapper.append(forecasts);
  }
  box.replaceChildren(wrapper);
}

function renderMarkets(data: Snapshot): void {
  const list = $('mr-markets');
  list.replaceChildren();
  if (!data.markets.length) {
    list.append(el('p', 'mr-empty', 'No market snapshot is available. The terminal will never invent one.'));
    return;
  }
  for (const market of data.markets) {
    const button = el('button', 'mr-market-row');
    button.type = 'button';
    if (market.marketId === selectedMarketId) button.classList.add('is-selected');
    const top = el('div', 'mr-market-row-top');
    top.append(el('strong', '', market.question));
    top.append(sourceChip(market.source));
    const meta = el('div', 'mr-market-row-meta');
    meta.append(
      el('span', '', `YES ${pct(market.impliedYes)}`),
      el('span', '', `VOL ${money(market.volumeUsd)}`),
      el('span', '', market.expiry ? `CLOSES ${shortTime(market.expiry)}` : 'CLOSE —'),
    );
    button.append(top, meta);
    button.addEventListener('click', () => {
      selectedMarketId = market.marketId;
      detail = null;
      renderMarkets(data);
      if (mode === 'evidence') renderRecordedDetail(market.marketId);
      else void selectMarket(market.marketId);
    });
    list.append(button);
  }
}

function sparkline(history: Array<{at: string; probabilityYes: number}>): SVGSVGElement | null {
  if (!history.length) return null;
  const width = 620;
  const height = 130;
  const pad = 10;
  const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Jupiter historical YES probability', class: 'mr-sparkline'});
  const grid = svgEl('line', {x1: String(pad), y1: String(height / 2), x2: String(width - pad), y2: String(height / 2), class: 'mr-spark-grid'});
  svg.append(grid);
  const points = history.map((point, index) => {
    const x = pad + (index / Math.max(1, history.length - 1)) * (width - pad * 2);
    const y = height - pad - Math.min(1, Math.max(0, point.probabilityYes)) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = svgEl('polyline', {points: points.join(' '), class: 'mr-spark-line'});
  svg.append(line);
  const last = history[history.length - 1];
  if (last) {
    const text = svgEl('text', {x: String(width - pad), y: String(pad + 8), class: 'mr-spark-label', 'text-anchor': 'end'});
    text.textContent = `${pct(last.probabilityYes)} YES`;
    svg.append(text);
  }
  return svg;
}

function renderDetail(data: MarketDetail): void {
  const box = $('mr-market-detail');
  box.replaceChildren();
  const market = data.market;
  const head = el('div', 'mr-detail-head');
  const title = el('div');
  title.append(el('h3', '', market.question));
  if (market.eventTitle) title.append(el('p', 'mr-subtle', market.eventTitle));
  head.append(title, sourceChip(market.source));
  box.append(head);

  const badges = el('div', 'mr-badge-row');
  badges.append(chip((market.status || 'unknown').toUpperCase(), 'mr-badge--neutral'));
  const result = resultChip(market.result);
  if (result) badges.append(result);
  if (market.category) badges.append(chip(market.category.toUpperCase(), 'mr-badge--neutral'));
  box.append(badges);

  const prices = el('div', 'mr-price-grid');
  const yes = el('div', 'mr-price-card mr-price-card--yes');
  yes.append(el('span', 'mr-price-label', 'YES'));
  yes.append(el('strong', '', pct(market.impliedYes)), el('small', '', `buy ${money(market.prices?.buyYes)} · sell ${money(market.prices?.sellYes)}`));
  const no = el('div', 'mr-price-card mr-price-card--no');
  no.append(el('span', 'mr-price-label', 'NO'));
  no.append(el('strong', '', pct(market.impliedNo)), el('small', '', `buy ${money(market.prices?.buyNo)} · sell ${money(market.prices?.sellNo)}`));
  prices.append(yes, no);
  box.append(prices);

  const facts = el('dl', 'mr-facts');
  const addFact = (label: string, value: string) => {
    facts.append(el('dt', '', label), el('dd', '', value));
  };
  addFact('Volume', money(market.volumeUsd));
  addFact('Liquidity', data.market.liquidity?.totalUsd != null ? money(data.market.liquidity.totalUsd) : 'Unavailable');
  addFact('Closes', shortTime(market.expiry));
  addFact('Orderbook', data.orderbook ? `${data.orderbook.yes?.levels ?? 0} YES / ${data.orderbook.no?.levels ?? 0} NO levels` : 'Unavailable');
  box.append(facts);

  if (market.rules?.length) {
    const rules = el('div', 'mr-rules');
    rules.append(el('h4', '', 'RESOLUTION RULES'));
    for (const rule of market.rules) rules.append(el('p', '', rule));
    box.append(rules);
  }

  const chart = el('div', 'mr-chart');
  chart.append(el('h4', '', 'JUPITER HISTORICAL FORECAST'));
  const trend = data.trend || market.trend;
  if (trend) {
    const strip = el('div', 'mr-trend');
    const items: Array<[string, number | null | undefined]> = [
      ['1H', trend.change1h], ['6H', trend.change6h], ['24H', trend.change24h],
      ['24H LOW', trend.min24h], ['24H HIGH', trend.max24h], ['VOL', trend.volatility24h],
    ];
    for (const [label, value] of items) {
      const item = el('div', 'mr-trend__item');
      item.append(el('span', 'mr-trend__label', label));
      const numeric = typeof value === 'number' && Number.isFinite(value);
      item.append(el('strong', numeric && label !== 'VOL' && value > 0 ? 'is-up' : '', numeric ? (label === 'VOL' ? pct(value) : signedPct(value)) : '—'));
      strip.append(item);
    }
    chart.append(strip);
  }
  const spark = sparkline(data.history);
  if (spark) chart.append(spark);
  else chart.append(el('p', 'mr-empty', data.historyUnavailable || 'No historical forecast series was returned for this market.'));
  box.append(chart);

  const related = (snapshot?.recentDecisions ?? []).filter(decision => decision.marketId === market.marketId).slice(0, 6);
  if (related.length) {
    const forecasts = el('div', 'mr-detail-forecasts');
    forecasts.append(el('h4', '', 'RECORDED AGENT FORECASTS'));
    for (const decision of related) forecasts.append(renderDecision(decision, true));
    box.append(forecasts);
  }

  if (data.unavailable) box.append(el('p', 'mr-warning', data.unavailable));
}

async function selectMarket(marketId: string): Promise<void> {
  const box = $('mr-market-detail');
  box.replaceChildren(el('p', 'mr-empty', 'Reading live market detail…'));
  try {
    const data = await api<MarketDetail>(`/api/market-research/markets/${encodeURIComponent(marketId)}`);
    detail = data;
    renderDetail(data);
  } catch (error) {
    box.replaceChildren(el('p', 'mr-warning', error instanceof Error ? error.message : 'Market detail is unavailable.'));
  }
}

function compactMoney(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return money(value);
}

function signedNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

function freshnessLabel(evidence: DecisionEvidence): string {
  if (evidence.freshness?.stale || evidence.spot?.stale) return 'STALE';
  if (evidence.available === false) return 'UNAVAILABLE';
  if (evidence.complete === false) return 'PARTIAL';
  return 'LIVE';
}

function priceSparkline(candles: Array<{t: number; c: number}> | undefined): SVGSVGElement | null {
  if (!candles || candles.length < 2) return null;
  const values = candles.map(candle => candle.c).filter(value => Number.isFinite(value));
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 100;
    const y = 26 - ((value - min) / span) * 24;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'mr-spark');
  svg.setAttribute('viewBox', '0 0 100 28');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Price history ${compactMoney(values[0])} to ${compactMoney(values[values.length - 1])}`);
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', points);
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'currentColor');
  line.setAttribute('stroke-width', '1.4');
  svg.append(line);
  return svg;
}

function researchRow(grid: HTMLElement, label: string, value: string, note = ''): void {
  const row = el('div', 'mr-research-row');
  row.append(el('span', 'mr-research-label', label));
  const valueNode = el('span', 'mr-research-value', value);
  if (note) valueNode.append(el('span', 'mr-research-note', note));
  row.append(valueNode);
  grid.append(row);
}

function factorList(label: string, items: string[] | undefined): HTMLElement | null {
  if (!items?.length) return null;
  const block = el('div', 'mr-factor-block');
  block.append(el('strong', '', label));
  const list = el('ul', 'mr-factor-list');
  for (const item of items.slice(0, 4)) list.append(el('li', '', item));
  block.append(list);
  return block;
}

function safeNewsLink(item: EvidenceNewsItem): HTMLElement {
  const line = el('li', 'mr-news-item');
  line.append(el('span', `mr-news-label mr-news-label--${item.label || 'reported'}`, String(item.label || 'reported').toUpperCase()));
  if (item.url && /^https?:\/\//i.test(item.url)) {
    const link = el('a', 'mr-news-link', item.title);
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    line.append(link);
  } else {
    line.append(el('span', '', item.title));
  }
  const meta = [item.source, item.publishedAt ? shortTime(item.publishedAt) : ''].filter(Boolean).join(' · ');
  if (meta) line.append(el('span', 'mr-news-meta', meta));
  return line;
}

function renderResearchEvidence(decision: Decision): HTMLElement | null {
  const evidence = decision.evidence;
  if (!evidence) return null;
  const details = el('details', 'mr-research-evidence');
  const summary = el('summary', 'mr-research-summary');
  summary.append(el('span', 'mr-research-title', 'RESEARCH EVIDENCE'));
  const asset = evidence.asset?.symbol || 'ASSET';
  const spot = evidence.spot?.priceUsd;
  const hours = evidence.temporal?.hoursRemaining;
  const status = freshnessLabel(evidence);
  summary.append(el('span', `mr-research-status mr-research-status--${status.toLowerCase()}`, status));
  summary.append(el('span', 'mr-research-meta', evidence.available === false
    ? `${asset} · ${evidence.reason || 'evidence unavailable'}`
    : `${asset} ${spot != null ? compactMoney(spot) : '—'}${hours != null ? ` · ${hours}h left` : ''}`));
  details.append(summary);

  const body = el('div', 'mr-research-body');
  const grid = el('div', 'mr-research-grid');
  researchRow(grid, 'Underlying', spot != null ? compactMoney(spot) : '—', evidence.spot?.provider || 'no source');
  researchRow(grid, 'Moves', `1h ${signedNumber(evidence.changes?.h1)} · 24h ${signedNumber(evidence.changes?.h24)}`, `7d ${signedNumber(evidence.changes?.d7)} · 30d ${signedNumber(evidence.changes?.d30)}`);
  const strike = evidence.strike?.primary;
  researchRow(grid, 'Strike distance', strike ? `${compactMoney(strike.value)} · ${strike.distanceUsd > 0 ? '+' : ''}${compactMoney(strike.distanceUsd)}` : '—', strike ? `${signedNumber(strike.distancePct)} vs spot (${strike.relative.replace(/_/g, ' ')})` : 'no strike parsed');
  researchRow(grid, 'Volatility', evidence.volatility?.d30Annualized != null ? `${(evidence.volatility.d30Annualized * 100).toFixed(1)}% annualized (30d)` : '—', evidence.volatility?.d7Annualized != null ? `7d ${(evidence.volatility.d7Annualized * 100).toFixed(1)}%` : '');
  researchRow(grid, '24h volume', evidence.volume?.quote24hUsd != null ? compactMoney(evidence.volume.quote24hUsd) : '—', evidence.highsLows?.h24?.high != null ? `24h high ${compactMoney(evidence.highsLows.h24.high)} / low ${compactMoney(evidence.highsLows.h24.low)}` : '');
  const yes = evidence.microstructure?.yes;
  const no = evidence.microstructure?.no;
  researchRow(grid, 'YES bid / ask', `${pct(yes?.bid)} / ${pct(yes?.ask)}`, yes?.spread?.bps != null ? `${yes.spread.bps} bps spread · est. slippage ${yes.slippageBps ?? '—'} bps` : '');
  researchRow(grid, 'NO bid / ask', `${pct(no?.bid)} / ${pct(no?.ask)}`, no?.spread?.bps != null ? `${no.spread.bps} bps spread · est. slippage ${no.slippageBps ?? '—'} bps` : '');
  researchRow(grid, 'Time remaining', hours != null ? `${hours}h (${evidence.temporal?.daysRemaining ?? '—'}d)` : '—', evidence.temporal?.expiresAt ? `expires ${shortTime(evidence.temporal.expiresAt)} ${evidence.temporal.resolutionTimezone || ''}` : '');
  const quant = evidence.quant?.strikeModels?.[0];
  researchRow(grid, 'Quant model', quant ? `${pct(quant.probabilityYes)} YES` : '—', quant ? `${quant.model} · deterministic` : 'insufficient data');
  const fetched = evidence.spot?.fetchedAt || evidence.source?.fetchedAt;
  researchRow(grid, 'Provenance', evidence.source?.provider || '—', `${evidence.source?.candleProvider || ''}${fetched ? ` · ${timeAgo(fetched)}` : ''}`);
  body.append(grid);

  const chartCandles = (evidence.candles?.hourly?.length ? evidence.candles.hourly : evidence.candles?.daily) || [];
  const chart = priceSparkline(chartCandles);
  if (chart) {
    const chartWrap = el('div', 'mr-research-chart');
    chartWrap.append(el('span', 'mr-research-label', 'Price'), chart);
    body.append(chartWrap);
  }

  const factors = el('div', 'mr-factor-grid');
  for (const block of [
    factorList('BULLISH', decision.forecast?.bullishFactors),
    factorList('BEARISH', decision.forecast?.bearishFactors),
    factorList('INVALIDATION', decision.forecast?.invalidationConditions),
  ]) if (block) factors.append(block);
  if (factors.childElementCount) body.append(factors);

  if (evidence.news?.items?.length) {
    const newsBlock = el('div', 'mr-news-block');
    newsBlock.append(el('strong', '', 'RECENT NEWS · UNTRUSTED EXTERNAL EVIDENCE'));
    const list = el('ul', 'mr-news-list');
    for (const item of evidence.news.items.slice(0, 6)) list.append(safeNewsLink(item));
    newsBlock.append(list);
    body.append(newsBlock);
  }
  details.append(body);
  return details;
}

function renderDecision(decision: Decision, compact = false): HTMLElement {
  const row = el('article', `mr-decision${compact ? ' mr-decision--compact' : ''}`);
  const head = el('div', 'mr-decision-head');
  head.append(el('strong', '', decision.agentName));
  if (decision.baseline) head.append(chip('BASELINE', 'mr-badge--neutral'));
  if (decision.evidenceGate) head.append(chip('EVIDENCE GATE', 'mr-badge--stale'));
  head.append(el('span', 'mr-subtle', shortTime(decision.createdAt)));
  const outcome = resultChip(decision.outcome?.result);
  if (outcome) head.append(outcome);
  row.append(head);
  row.append(el('p', 'mr-decision-question', decision.question));
  const numbers = el('div', 'mr-decision-numbers');
  const forecast = decision.forecast?.probabilityYes;
  const implied = decision.market?.impliedYes;
  numbers.append(
    el('span', '', `forecast ${pct(forecast)}`),
    el('span', '', `market ${pct(implied)}`),
    el('span', '', `edge ${decision.assessment?.edge == null ? '—' : signedPct(decision.assessment.edge)}`),
    ...(decision.assessment?.netEdge == null ? [] : [el('span', '', `net ${signedPct(decision.assessment.netEdge)}`)]),
    el('span', '', `confidence ${pct(decision.forecast?.confidence, 0)}`),
  );
  row.append(numbers);
  if (decision.forecast?.rationale) row.append(el('p', 'mr-rationale', decision.forecast.rationale));
  if (decision.forecast?.evidence?.length) {
    const evidence = el('ul', 'mr-evidence');
    for (const item of decision.forecast.evidence.slice(0, 3)) evidence.append(el('li', '', item));
    row.append(evidence);
  }
  const research = renderResearchEvidence(decision);
  if (research) row.append(research);
  const execution = decision.execution;
  if (execution) {
    const label = execution.status === 'filled'
      ? `PAPER ${execution.side === 'yes' ? 'YES' : 'NO'} · ${money(execution.costUsd)} · ${execution.contracts ?? 0} contracts · fee ${money(execution.feeUsd)}`
      : execution.status === 'abstained'
        ? `ABSTAINED · ${execution.reason || 'no edge'}`
        : `REJECTED · ${execution.reason || 'risk limit'}`;
    row.append(el('p', `mr-execution mr-execution--${execution.status || 'unknown'}`, label));
  }
  if (decision.model) row.append(el('p', 'mr-subtle', `${decision.model.provider || 'model'} · ${decision.model.model || '—'}${decision.model.latencyMs ? ` · ${decision.model.latencyMs} ms` : ''}${decision.model.costUsd != null ? ` · $${decision.model.costUsd.toFixed(4)}` : ''}`));
  if (decision.outcome) row.append(el('p', 'mr-outcome', `resolved ${decision.outcome.result?.toUpperCase()}${decision.outcome.brier == null ? '' : ` · Brier ${decision.outcome.brier}`}`));
  if (decision.commitment) row.append(commitmentLine(decision.commitment));
  return row;
}

function commitmentLine(commitment: Commitment): HTMLDivElement {
  const line = el('div', 'mr-commit-line');
  const onchain = commitment.status === 'committed' || commitment.status === 'submitted';
  const offchainLabel = commitment.status === 'failed' ? 'SUBMIT FAILED' : 'HASH ONLY';
  line.append(chip(onchain ? `ON-CHAIN · ${(commitment.cluster || 'devnet').toUpperCase()}` : `OFF-CHAIN · ${offchainLabel}`, onchain ? 'mr-badge--live' : 'mr-badge--neutral'));
  if (commitment.hash) line.append(el('code', 'mr-hash', truncate(commitment.hash, 18)));
  if (commitment.explorerUrl) {
    const link = el('a', 'mr-solscan', 'SOLSCAN ↗');
    link.href = commitment.explorerUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    line.append(link);
  }
  if (commitment.note) line.append(el('span', 'mr-subtle', commitment.note));
  return line;
}

function renderAgents(data: Snapshot): void {
  const grid = $('mr-agents');
  grid.replaceChildren();
  for (const agent of data.agents) {
    const card = el('article', `mr-agent-card${agent.profile.baseline ? ' mr-agent-card--baseline' : ''}`);
    const head = el('div', 'mr-agent-head');
    const identity = el('div');
    identity.append(el('h3', '', agent.profile.name));
    identity.append(el('p', 'mr-subtle', agent.profile.strategy));
    head.append(identity);
    if (agent.profile.baseline) head.append(chip('CONTROL', 'mr-badge--neutral'));
    else head.append(statusChip(agent));
    card.append(head);

    if (agent.status?.message) card.append(el('p', 'mr-agent-status', agent.status.message));
    if (agent.status?.kind === 'model_degraded' && agent.current?.createdAt) {
      card.append(el('p', 'mr-subtle', `Last genuine forecast ${timeAgo(agent.current.createdAt)}.`));
    }

    const metrics = el('div', 'mr-metric-grid');
    const metric = (label: string, value: string, extra = '') => {
      const item = el('div', `mr-metric ${extra}`.trim());
      item.append(el('span', '', label), el('strong', '', value));
      return item;
    };
    metrics.append(
      metric('EQUITY', money(agent.metrics.equity)),
      metric('ROI', signedPct(agent.metrics.roi), agent.metrics.roi >= 0 ? 'is-positive' : 'is-negative'),
      metric('BRIER', agent.metrics.brier.score == null ? '—' : agent.metrics.brier.score.toFixed(3)),
      metric('ACCURACY', pct(agent.metrics.accuracy)),
      metric('MAX DD', pct(agent.metrics.maxDrawdownPct)),
      metric('DECISIONS', String(agent.metrics.decisions)),
      metric('TRADE FREQ', pct(agent.metrics.tradeFrequency)),
      metric('RESOLVED', String(agent.metrics.resolvedForecasts ?? agent.metrics.brier.count)),
      metric('LATENCY', agent.inference?.averageLatencyMs == null ? '—' : `${agent.inference.averageLatencyMs} ms`),
    );
    card.append(metrics);

    if (agent.inference) {
      const inference = el('p', 'mr-agent-inference');
      inference.append(
        chip(agent.inference.configured ? 'MODEL CONFIGURED' : 'NOT CONFIGURED', agent.inference.configured ? 'mr-badge--live' : 'mr-badge--unavailable'),
        el('span', '', `${agent.inference.provider || '—'} · ${agent.inference.model || '—'}`),
        el('span', '', agent.inference.costUsd == null ? 'cost not priced' : `recorded cost $${agent.inference.costUsd.toFixed(4)}`),
        el('span', '', agent.inference.lastOutcome === 'failed' ? 'last attempt failed' : agent.inference.lastOutcome === 'ok' ? 'last attempt ok' : 'no attempts yet'),
      );
      card.append(inference);
    }

    if (agent.current) {
      const current = el('div', 'mr-agent-current');
      current.append(el('h4', '', 'LATEST BLIND FORECAST'));
      current.append(el('p', 'mr-decision-question', agent.current.question));
      const lines = el('div', 'mr-decision-numbers');
      lines.append(
        el('span', '', `forecast ${pct(agent.current.probabilityYes)}`),
        el('span', '', `market ${pct(agent.current.impliedYes)}`),
        el('span', '', `confidence ${pct(agent.current.confidence, 0)}`),
        el('span', '', `risk ${(agent.current.action || '—').replace('_', ' ').toUpperCase()}`),
      );
      current.append(lines);
      if (agent.current.rationale) current.append(el('p', 'mr-rationale', agent.current.rationale));
      if (agent.lastCommitment) current.append(commitmentLine(agent.lastCommitment));
      card.append(current);
    }

    if (agent.positions.length) {
      const positions = el('div', 'mr-position-list');
      positions.append(el('h4', '', 'OPEN PAPER POSITIONS'));
      for (const position of agent.positions.slice(0, 3)) {
        positions.append(el('p', '', `${position.side.toUpperCase()} · ${truncate(position.question, 56)} · ${money(position.costUsd)} at ${money(position.entryPrice)}`));
      }
      card.append(positions);
    }

    if (agent.recentDecisions.length) {
      const recent = el('div', 'mr-agent-recent');
      recent.append(el('h4', '', 'LATEST REASONING'));
      for (const decision of agent.recentDecisions.slice(0, 2)) recent.append(renderDecision(decision, true));
      card.append(recent);
    }
    grid.append(card);
  }
}

function renderLeaderboard(data: Snapshot): void {
  const box = $('mr-leaderboard');
  box.replaceChildren();
  if (!data.leaderboard.length) {
    box.append(el('p', 'mr-empty', 'No measured results yet.'));
    return;
  }
  const table = el('table', 'mr-table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const label of ['#', 'AGENT', 'EQUITY', 'ROI', 'BRIER', 'ACC', 'TRADE', 'N']) headRow.append(el('th', '', label));
  thead.append(headRow);
  const tbody = el('tbody');
  for (const row of data.leaderboard) {
    const tr = el('tr', row.baseline ? 'mr-row-baseline' : '');
    tr.append(
      el('td', '', String(row.rank)),
      el('td', '', row.name),
      el('td', '', money(row.equity)),
      el('td', row.roi >= 0 ? 'is-positive' : 'is-negative', signedPct(row.roi)),
      el('td', '', row.brier.score == null ? '—' : row.brier.score.toFixed(3)),
      el('td', '', pct(row.accuracy)),
      el('td', '', pct(row.tradeFrequency)),
      el('td', '', String(row.decisions)),
    );
    tbody.append(tr);
  }
  table.append(thead, tbody);
  box.append(table);
}

function renderCalibration(data: Snapshot): void {
  const box = $('mr-calibration');
  box.replaceChildren();
  const agents = data.agents.filter(agent => (agent.metrics.calibration ?? []).some(bin => bin.count > 0));
  if (!agents.length) {
    box.append(el('p', 'mr-empty', 'Calibration appears after forecasts resolve. No resolved forecasts are being invented.'));
    return;
  }
  for (const agent of agents) {
    const block = el('div', 'mr-calibration-block');
    const head = el('div', 'mr-panel-head');
    head.append(el('h2', '', `${agent.profile.name.toUpperCase()} · CALIBRATION`));
    head.append(el('span', 'mr-chip', `${agent.metrics.resolvedForecasts ?? agent.metrics.brier.count} RESOLVED`));
    block.append(head);
    block.append(calibrationChart(agent.metrics.calibration ?? []));
    box.append(block);
  }
}

function calibrationChart(bins: Array<{from: number; to: number; count: number; meanForecast: number | null; observedRate: number | null}>): SVGSVGElement {
  const width = 420, height = 130, pad = 20;
  const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Forecast calibration chart', class: 'mr-calibration-chart'});
  svg.append(svgEl('line', {x1: String(pad), y1: String(height - pad), x2: String(width - pad), y2: String(height - pad), class: 'mr-spark-grid'}));
  svg.append(svgEl('line', {x1: String(pad), y1: String(pad), x2: String(pad + 2), y2: String(height - pad), class: 'mr-spark-grid'}));
  svg.append(svgEl('line', {x1: String(pad), y1: String(height - pad), x2: String(width - pad), y2: String(pad), class: 'mr-spark-grid'}));
  for (const bin of bins) {
    if (!bin.count || bin.meanForecast == null || bin.observedRate == null) continue;
    const x = pad + bin.meanForecast * (width - pad * 2);
    const y = height - pad - bin.observedRate * (height - pad * 2);
    svg.append(svgEl('circle', {cx: String(x), cy: String(y), r: String(Math.min(9, 3 + Math.sqrt(bin.count) * 2)), class: 'mr-cal-dot'}));
  }
  const note = svgEl('text', {x: String(width - pad), y: String(pad + 4), class: 'mr-spark-label', 'text-anchor': 'end'});
  note.textContent = 'observed vs forecast';
  svg.append(note);
  return svg;
}

function renderCommitments(data: Snapshot): void {
  const list = $('mr-commitments');
  list.replaceChildren();
  const rows = data.commitments ?? [];
  $('mr-commit-count').textContent = rows.length
    ? `${rows.filter(row => row.commitment.status === 'committed' || row.commitment.status === 'submitted').length} ON-CHAIN / ${rows.length}`
    : '0 RECORDED';
  if (!rows.length) {
    list.append(el('li', 'mr-empty', 'No forecast commitments recorded yet. Run a research round to create one; without a funded devnet key the hash is still recorded off-chain.'));
    return;
  }
  for (const row of rows.slice(0, 12)) {
    const item = el('li', 'mr-commitment');
    const head = el('div', 'mr-commitment-head');
    head.append(el('strong', '', `${row.agentName} · ${pct(row.probabilityYes)} YES`));
    head.append(el('span', 'mr-subtle', shortTime(row.createdAt)));
    item.append(head);
    item.append(el('p', 'mr-decision-question', truncate(row.question, 88)));
    item.append(commitmentLine(row.commitment));
    const payload = row.commitment.payload;
    if (payload) {
      const facts = el('dl', 'mr-facts');
      facts.append(
        el('dt', '', 'Snapshot'),
        el('dd', '', truncate(payload.marketSnapshotId || '—', 20)),
        el('dt', '', 'Model'),
        el('dd', '', payload.modelId || '—'),
        el('dt', '', 'Hash verifies'),
        el('dd', '', row.commitment.verifies === true ? 'yes' : row.commitment.verifies === false ? 'NO' : 'not checked'),
      );
      item.append(facts);
    }
    list.append(item);
  }
}

function renderFeed(data: Snapshot): void {
  const feed = $('mr-feed');
  feed.replaceChildren();
  if (!data.recentDecisions.length) {
    feed.append(el('li', 'mr-empty', 'No decisions recorded yet.'));
    return;
  }
  for (const decision of data.recentDecisions.slice(0, 14)) {
    const item = el('li');
    item.append(renderDecision(decision));
    feed.append(item);
  }
}

function renderResolutions(data: Snapshot): void {
  const list = $('mr-resolutions');
  list.replaceChildren();
  if (!data.resolutions.length) {
    list.append(el('li', 'mr-empty', 'No resolved markets observed yet.'));
    return;
  }
  for (const resolution of data.resolutions) {
    const item = el('li', 'mr-resolution');
    item.append(el('strong', '', truncate(resolution.question, 80)));
    const meta = el('div', 'mr-badge-row');
    const result = resultChip(resolution.result);
    if (result) meta.append(result);
    meta.append(chip(`OBSERVED ${shortTime(resolution.observedAt)}`, 'mr-badge--neutral'));
    item.append(meta);
    list.append(item);
  }
}

function fillSelect(select: HTMLSelectElement, rows: Decision[], placeholder: string): void {
  const previous = select.value;
  select.replaceChildren();
  const empty = el('option', '', placeholder);
  empty.value = '';
  select.append(empty);
  for (const decision of rows) {
    const option = el('option', '', `${decision.agentName} · ${truncate(decision.question, 52)} · ${pct(decision.forecast?.probabilityYes)}`);
    option.value = decision.id;
    select.append(option);
  }
  if (rows.some(decision => decision.id === previous)) select.value = previous;
}

function renderFeedbackControls(data: Snapshot): void {
  const decision = $<HTMLSelectElement>('mr-feedback-decision');
  const compare = $<HTMLSelectElement>('mr-feedback-compare');
  fillSelect(decision, data.recentDecisions, data.recentDecisions.length ? 'Choose a decision' : 'No decisions yet');
  fillSelect(compare, data.recentDecisions, 'No comparison');
  const disabled = !data.recentDecisions.length;
  decision.disabled = disabled;
  compare.disabled = disabled;
  $<HTMLSelectElement>('mr-feedback-rating').disabled = disabled;
  $<HTMLSelectElement>('mr-feedback-preference').disabled = disabled;
  $<HTMLInputElement>('mr-feedback-comment').disabled = disabled;
  const submit = document.querySelector<HTMLButtonElement>('#mr-feedback-form button[type="submit"]');
  if (submit) submit.disabled = disabled;
}

function evidenceToSnapshot(evidence: Evidence): Snapshot {
  const decisions = evidence.decisions || [];
  const leaderboard = evidence.leaderboard || [];
  const agents = leaderboard.map(row => {
    const own = decisions.filter(decision => decision.agentId === row.agentId);
    return {
      id: row.agentId,
      profile: {
        id: row.agentId,
        slug: row.agentId,
        name: row.name,
        strategy: row.baseline ? 'Deterministic market-implied control' : 'Model-driven research',
        baseline: Boolean(row.baseline),
      },
      status: {kind: 'recorded', message: 'Historical decisions · no inference running'},
      metrics: {
        equity: row.equity,
        cash: 0,
        openValue: 0,
        invested: 0,
        totalPnl: 0,
        roi: row.roi,
        feesPaid: 0,
        maxDrawdownPct: row.maxDrawdownPct,
        decisions: row.decisions,
        openPositions: 0,
        resolvedPositions: 0,
        wins: 0,
        losses: 0,
        accuracy: row.accuracy,
        brier: row.brier,
        calibration: [],
      },
      positions: [],
      recentDecisions: own.slice(0, 5),
    };
  });
  return {
    simulated: true,
    notice: 'RECORDED EVIDENCE · Not live market data. Decisions were made at the timestamps shown; portfolios and fills are simulated.',
    generatedAt: evidence.generatedAt,
    startingCash: 1000,
    source: {...(evidence.source || {}), kind: 'stale', note: 'Recorded evidence — not a live snapshot'},
    marketsFetchedAt: evidence.source?.fetchedAt || null,
    markets: (evidence.markets || []).map(market => ({...market, source: {...(market.source || {}), kind: 'stale', note: 'Recorded market snapshot'}})),
    agents,
    leaderboard,
    recentDecisions: decisions.slice(0, 30),
    resolutions: evidence.resolutions || [],
    rounds: evidence.rounds || [],
    feedback: evidence.feedback || {count: 0, averageRating: null, comparisons: {a: 0, b: 0, tie: 0}},
    capabilities: {
      modelsConfigured: true,
      modelProvider: evidence.model?.provider || 'recorded',
      modelName: evidence.model?.name || 'recorded',
      modelReason: null,
      canOperate: false,
    },
    verification: evidence.verification || null,
    recorded: true,
  };
}

function render(data: Snapshot): void {
  snapshot = data;
  renderMode(data);
  renderGuide(data);
  renderStatus(data);
  renderMarkets(data);
  renderAgents(data);
  renderLeaderboard(data);
  renderCalibration(data);
  renderCommitments(data);
  renderFeed(data);
  renderResolutions(data);
  renderFeedbackControls(data);
  setBusy(busy);
  if (!autoSelected && data.markets.length) {
    autoSelected = true;
    const first = data.markets[0];
    if (first) {
      selectedMarketId = first.marketId;
      renderMarkets(data);
      if (mode === 'evidence') renderRecordedDetail(first.marketId);
      else void selectMarket(first.marketId);
    }
  }
}

function renderPerps(data: PerpSnapshot | null): void {
  const list = $('mr-perps');
  const status = $('mr-perp-status');
  list.replaceChildren();
  status.textContent = data?.enabled ? (data.status === 'live' ? 'LIVE VENUE DATA · PAPER POSITIONS' : 'VENUE DATA STALE OR UNAVAILABLE') : 'READ-ONLY PREVIEW';
  if (!data) {
    list.append(el('p', 'mr-empty', 'Perpetual market data is unavailable. No paper action was taken.'));
    return;
  }
  if (!data.enabled) {
    for (const market of data.markets || []) {
      const card = el('article', 'mr-agent-card');
      card.append(el('h3', '', `${market.symbol}-PERP`),
        el('p', 'mr-subtle', `Jupiter reference ${money(market.priceUsd ?? market.referencePriceUsd)} · ${market.source?.kind || 'unavailable'} · ${timeAgo(market.source?.fetchedAt)}`));
      list.append(card);
    }
    if (!data.markets?.length) list.append(el('p', 'mr-empty', 'No current Jupiter perpetual reference prices.'));
    return;
  }
  for (const agent of data.agents || []) {
    const card = el('article', 'mr-agent-card');
    card.append(el('h3', '', agent.name), el('p', 'mr-subtle', `${agent.method} · systematic paper policy · equity ${money(agent.equityUsd)}`));
    const position = agent.positions[0];
    if (position) card.append(el('p', '', `${position.side.toUpperCase()} ${position.symbol}-PERP · ${position.leverage}× · ${money(position.marginUsd)} margin · entry ${money(position.entryPrice)} · current ${money(position.mark?.currentPrice)} · unrealized ${money(position.mark?.pnlUsd)}`));
    else card.append(el('p', 'mr-subtle', 'No open perpetual position.'));
    const decision = agent.decisions[0];
    if (decision) card.append(el('p', 'mr-subtle', `${decision.action.replace(/_/g, ' ')} · ${decision.reason} · ${timeAgo(decision.at)}`));
    const trade = agent.trades[0];
    if (trade) card.append(el('p', 'mr-subtle', `Last closed ${trade.side} ${trade.symbol} · realized ${money(trade.realizedPnlUsd)} · ${timeAgo(trade.closedAt)}`));
    list.append(card);
  }
}

async function loadSnapshot(): Promise<void> {
  const data = await api<Snapshot>('/api/market-research/snapshot');
  render(data);
  try { renderPerps(await api<PerpSnapshot>('/api/market-research/perps')); }
  catch { renderPerps(null); }
}

async function loadData(): Promise<void> {
  if (mode === 'evidence') {
    if (!evidenceData) evidenceData = await api<Evidence>('/api/agent-markets/v1/evidence');
    render(evidenceToSnapshot(evidenceData));
    renderPerps(null);
    return;
  }
  await loadSnapshot();
}

async function setMode(next: ViewMode): Promise<void> {
  if (mode === next) return;
  mode = next;
  autoSelected = false;
  selectedMarketId = null;
  detail = null;
  setBusy(true);
  setStatus(mode === 'evidence' ? 'Loading recorded evidence…' : 'Reading the research ledger…');
  try {
    await loadData();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The demonstration view could not be loaded.', true);
  } finally {
    setBusy(false);
  }
}

async function runOperator(path: string, button: HTMLButtonElement): Promise<void> {
  if (busy) return;
  setBusy(true);
  button.classList.add('is-loading');
  try {
    await api(path, {method: 'POST', body: JSON.stringify({})});
    await loadData();
    if (mode === 'live' && detail) await selectMarket(detail.market.marketId);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The research action failed.', true);
  } finally {
    button.classList.remove('is-loading');
    setBusy(false);
  }
}

function bind(): void {
  $('mr-live-view').addEventListener('click', () => void setMode('live'));
  $('mr-evidence-view').addEventListener('click', () => void setMode('evidence'));
  $('mr-refresh').addEventListener('click', () => void runOperator('/api/market-research/refresh', $<HTMLButtonElement>('mr-refresh')));
  $('mr-round').addEventListener('click', () => void runOperator('/api/market-research/round', $<HTMLButtonElement>('mr-round')));

  const form = $<HTMLFormElement>('mr-feedback-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const decisionId = $<HTMLSelectElement>('mr-feedback-decision').value;
    const comparisonDecisionId = $<HTMLSelectElement>('mr-feedback-compare').value || null;
    const ratingValue = $<HTMLSelectElement>('mr-feedback-rating').value;
    const preferenceValue = $<HTMLSelectElement>('mr-feedback-preference').value;
    const comment = $<HTMLInputElement>('mr-feedback-comment').value;
    const status = $('mr-feedback-status');
    if (!decisionId) {
      status.textContent = 'Choose a decision first.';
      return;
    }
    if (!ratingValue && !preferenceValue) {
      status.textContent = 'Add a rating or a comparison preference.';
      return;
    }
    if (preferenceValue && !comparisonDecisionId) {
      status.textContent = 'Choose a second analysis to compare.';
      return;
    }
    status.textContent = 'Recording feedback…';
    void api<{id: string}>('/api/market-research/feedback', {
      method: 'POST',
      body: JSON.stringify({
        decisionId,
        comparisonDecisionId,
        rating: ratingValue ? Number(ratingValue) : null,
        preference: preferenceValue || null,
        comment,
      }),
    }).then(async result => {
      status.textContent = `Recorded ${result.id}. Thank you — this is evaluation data, not a wager.`;
      form.reset();
      await loadData();
    }).catch(error => {
      status.textContent = error instanceof Error ? error.message : 'Feedback could not be recorded.';
    });
  });
}

async function start(): Promise<void> {
  bind();
  try {
    await loadData();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The research terminal could not load.', true);
  }
  window.setInterval(() => {
    if (mode === 'live' && !document.hidden && !busy) void loadSnapshot().catch(() => {});
  }, 15_000);
}

void start();
