import {
  RESEARCH_AGENTS, RESEARCH_WING, RESEARCH_WING_WALLS, RESEARCH_WING_FURNITURE,
  RESEARCH_WORKSTATIONS, nearResearchPoint, researchStationById,
  type ResearchWorkstation,
} from './research-wing.js';
import { paintResearchAgent, paintResearchWingAmbient, paintResearchWingBase } from './research-wing-art.js';
import type { Position } from './model.js';

type SourceKind = 'live' | 'stale' | 'unavailable';
type Accent = 'cyan' | 'amber' | 'violet';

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
  liquidity?: { yesUsd?: number | null; noUsd?: number | null; totalUsd?: number | null } | null;
  rules?: string[];
  source?: MarketSource;
}

interface Forecast {
  probabilityYes: number;
  confidence: number;
  rationale: string;
  evidence?: string[];
  uncertainties?: string[];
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
  assessment?: {action?: string; edge?: number | null; reason?: string} | null;
  execution?: {status?: string; reason?: string; side?: 'yes' | 'no' | null; contracts?: number; entryPrice?: number; feeUsd?: number; costUsd?: number} | null;
  commitment?: Commitment | null;
  outcome?: {result?: 'yes' | 'no'; brier?: number | null; correctSide?: boolean | null} | null;
}

interface Metrics {
  equity: number;
  cash: number;
  invested: number;
  totalPnl: number;
  roi: number;
  feesPaid: number;
  maxDrawdownPct: number;
  decisions: number;
  abstentions: number;
  opened: number;
  openPositions: number;
  resolvedPositions: number;
  wins: number;
  losses: number;
  accuracy: number | null;
  brier: {score: number | null; count: number};
  resolvedForecasts: number;
  tradeFrequency: number | null;
  abstentionRate: number | null;
  calibration?: Array<{from: number; to: number; count: number; meanForecast: number | null; observedRate: number | null}>;
  equityCurve?: Array<{at: string; equity: number}>;
}

interface PositionRow {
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
  profile: {id: string; slug: string; name: string; strategy: string; baseline?: boolean};
  status?: {kind?: string; message?: string; at?: string};
  lastRunAt?: string | null;
  metrics: Metrics;
  risk?: {exposureUsd: number; maxExposureUsd: number | null; maxPositionUsd: number | null; openPositions: number} | null;
  inference?: {configured: boolean; provider: string | null; model: string | null; latencyMs: number | null; averageLatencyMs: number | null; costUsd: number | null; lastAttemptAt: string | null; lastOutcome: string | null} | null;
  current?: {decisionId: string; marketId: string; question: string; createdAt: string; impliedYes: number | null; probabilityYes: number | null; confidence: number | null; action: string | null; execution: string | null; rationale: string | null} | null;
  lastCommitment?: Commitment | null;
  positions: PositionRow[];
  settled?: Array<{marketId: string; question: string; side: string; result: string; payoutUsd: number; realizedPnl: number; settledAt: string}>;
  recentDecisions: Decision[];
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
  abstentions: number;
  opened: number;
  tradeFrequency: number | null;
  abstentionRate: number | null;
  averageLatencyMs: number | null;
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
    commitments?: {enabled: boolean; configured: boolean; cluster: string; address: string | null; reason: string | null};
  };
}

interface MarketDetail {
  market: Market;
  history: Array<{at: string; probabilityYes: number}>;
  orderbook?: {yes?: {levels?: number; usd?: number}; no?: {levels?: number; usd?: number}; totalUsd?: number} | null;
  historyUnavailable?: string;
}

const canvas = document.getElementById('research-canvas') as HTMLCanvasElement;
const context = canvas.getContext('2d', {alpha: false})!;
const prompt = document.getElementById('research-prompt') as HTMLDivElement;
const title = document.getElementById('rw-title') as HTMLHeadingElement;
const summary = document.getElementById('rw-summary') as HTMLParagraphElement;
const statusNode = document.getElementById('rw-status') as HTMLParagraphElement;
const bodyNode = document.getElementById('rw-body') as HTMLDivElement;
const actions = document.getElementById('rw-actions') as HTMLDivElement;
const hint = document.getElementById('research-hint') as HTMLParagraphElement;
const sourceChip = document.getElementById('rw-source-chip') as HTMLSpanElement;

const {width: WIDTH, height: HEIGHT, spawn, exit, exitRadius, interactionRadius} = RESEARCH_WING;
const PLAYER_RADIUS = 11;
const SPEED = 118;
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');

const base = document.createElement('canvas');
base.width = WIDTH;
base.height = HEIGHT;
paintResearchWingBase(base.getContext('2d')!);

const player: Position = {...spawn};
let facing: 'up' | 'down' | 'left' | 'right' = 'up';
let walkPhase = 0;
let moving = false;
let clickTarget: Position | null = null;
let activeStation: string | null = null;
let snapshot: Snapshot | null = null;
let selectedMarketId: string | null = null;
let detail: MarketDetail | null = null;
let loading = false;
let autoMarket = false;
const held = new Set<string>();

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string> = {}): SVGElementTagNameMap[K] => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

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
function sourceChipFor(source?: MarketSource | null): HTMLSpanElement {
  const kind = sourceKind(source);
  return chip(kind === 'live' ? 'LIVE' : kind === 'stale' ? 'STALE' : 'UNAVAILABLE', `mr-badge--${kind}`);
}
function metricGrid(items: Array<[string, string, string?]>): HTMLDivElement {
  const grid = el('div', 'mr-metric-grid');
  for (const [label, value, extra] of items) {
    const item = el('div', `mr-metric ${extra || ''}`.trim());
    item.append(el('span', '', label), el('strong', '', value));
    grid.append(item);
  }
  return grid;
}
function fieldList(rows: Array<[string, string]>): HTMLDListElement {
  const list = el('dl', 'mr-facts');
  for (const [label, value] of rows) list.append(el('dt', '', label), el('dd', '', value));
  return list;
}
function sectionHeader(text: string, note = ''): HTMLDivElement {
  const head = el('div', 'rw-section-head');
  head.append(el('h3', '', text));
  if (note) head.append(chip(note, 'mr-badge--neutral'));
  return head;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {...init, headers: {'Content-Type': 'application/json', ...(init.headers ?? {})}});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as {error?: string}).error || `HTTP ${response.status}`);
  return data as T;
}

function blocked(x: number, y: number): boolean {
  if (x < 18 || x > WIDTH - 18 || y < 74 || y > HEIGHT - 18) return true;
  return [...RESEARCH_WING_WALLS, ...RESEARCH_WORKSTATIONS, ...RESEARCH_WING_FURNITURE].some(wall =>
    x + PLAYER_RADIUS > wall.x && x - PLAYER_RADIUS < wall.x + wall.width
    && y + PLAYER_RADIUS > wall.y && y - PLAYER_RADIUS < wall.y + wall.height);
}
function move(dx: number, dy: number): void {
  const nextX = player.x + dx;
  if (!blocked(nextX, player.y)) player.x = nextX;
  const nextY = player.y + dy;
  if (!blocked(player.x, nextY)) player.y = nextY;
}
function nearestStation(): ResearchWorkstation | undefined {
  return RESEARCH_WORKSTATIONS
    .filter(station => nearResearchPoint(player, station.interaction, interactionRadius))
    .sort((a, b) => Math.hypot(player.x - a.interaction.x, player.y - a.interaction.y)
      - Math.hypot(player.x - b.interaction.x, player.y - b.interaction.y))[0];
}
function nearExit(): boolean { return nearResearchPoint(player, exit, exitRadius); }

function setStatus(message: string, error = false): void {
  statusNode.textContent = message;
  statusNode.classList.toggle('is-error', error);
  statusNode.classList.toggle('is-ok', !error && /LIVE|loaded|connected/i.test(message));
}
function setSourceChip(source?: MarketSource | null): void {
  const kind = sourceKind(source);
  sourceChip.className = `mr-badge mr-badge--${kind}`;
  sourceChip.textContent = kind === 'live' ? 'LIVE SOURCE' : kind === 'stale' ? 'STALE SOURCE' : 'SOURCE UNAVAILABLE';
}

function renderDecision(decision: Decision, compact = false): HTMLElement {
  const row = el('article', `mr-decision${compact ? ' mr-decision--compact' : ''}`);
  const head = el('div', 'mr-decision-head');
  head.append(el('strong', '', decision.agentName));
  if (decision.baseline) head.append(chip('BASELINE', 'mr-badge--neutral'));
  head.append(el('span', 'mr-subtle', shortTime(decision.createdAt)));
  const outcome = decision.outcome?.result ? chip(decision.outcome.result.toUpperCase(), `mr-badge--${decision.outcome.result}`) : null;
  if (outcome) head.append(outcome);
  row.append(head);
  row.append(el('p', 'mr-decision-question', decision.question));
  const numbers = el('div', 'mr-decision-numbers');
  numbers.append(
    el('span', '', `forecast ${pct(decision.forecast?.probabilityYes)}`),
    el('span', '', `market ${pct(decision.market?.impliedYes)}`),
    el('span', '', `edge ${decision.assessment?.edge == null ? '—' : signedPct(decision.assessment.edge)}`),
    el('span', '', `confidence ${pct(decision.forecast?.confidence, 0)}`),
  );
  row.append(numbers);
  if (decision.forecast?.rationale) row.append(el('p', 'mr-rationale', decision.forecast.rationale));
  if (decision.forecast?.evidence?.length) {
    const evidence = el('ul', 'rw-evidence');
    for (const item of decision.forecast.evidence.slice(0, 3)) evidence.append(el('li', '', item));
    row.append(evidence);
  }
  const execution = decision.execution;
  if (execution) {
    const label = execution.status === 'filled'
      ? `PAPER ${execution.side === 'yes' ? 'YES' : 'NO'} · ${money(execution.costUsd)} · ${execution.contracts ?? 0} contracts · fee ${money(execution.feeUsd)}`
      : execution.status === 'abstained'
        ? `ABSTAINED · ${execution.reason || 'no edge'}`
        : `REJECTED · ${execution.reason || 'risk limit'}`;
    row.append(el('p', `mr-execution mr-execution--${execution.status || 'unknown'}`, label));
  }
  if (decision.model) {
    row.append(el('p', 'mr-subtle', `${decision.model.provider || 'model'} · ${decision.model.model || '—'}${decision.model.latencyMs ? ` · ${decision.model.latencyMs} ms` : ''}${decision.model.costUsd != null ? ` · $${decision.model.costUsd.toFixed(4)}` : ''}`));
  }
  if (decision.commitment) row.append(renderCommitmentLine(decision.commitment));
  return row;
}

function renderCommitmentLine(commitment: Commitment): HTMLDivElement {
  const line = el('div', 'rw-commit-line');
  const status = commitment.status || 'unknown';
  const onchain = status === 'committed' || status === 'submitted';
  const offchainLabel = status === 'failed' ? 'SUBMIT FAILED' : 'HASH ONLY';
  line.append(chip(onchain ? `ON-CHAIN · ${(commitment.cluster || 'devnet').toUpperCase()}` : `OFF-CHAIN · ${offchainLabel}`, onchain ? 'mr-badge--live' : 'mr-badge--neutral'));
  if (commitment.hash) line.append(el('code', 'rw-hash', truncate(commitment.hash, 18)));
  if (commitment.explorerUrl) {
    const link = el('a', 'rw-solscan', 'SOLSCAN ↗');
    link.href = commitment.explorerUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    line.append(link);
  }
  if (commitment.note) line.append(el('span', 'mr-subtle', commitment.note));
  return line;
}

function agentFor(station: ResearchWorkstation): Agent | undefined {
  return snapshot?.agents.find(agent => agent.profile.slug === station.agent);
}

function showAgent(station: ResearchWorkstation): void {
  const agent = agentFor(station);
  if (!snapshot || !agent) {
    bodyNode.replaceChildren(el('p', 'mr-empty', 'The agent has not been recorded yet. Run a research round from the full terminal.'));
    return;
  }
  bodyNode.replaceChildren();
  const head = el('div', 'rw-agent-head');
  head.append(chip(agent.profile.baseline ? 'CONTROL' : 'MODEL AGENT', agent.profile.baseline ? 'mr-badge--neutral' : 'mr-badge--live'));
  if (agent.status?.kind === 'model_degraded') head.append(chip('MODEL DEGRADED', 'mr-badge--unavailable'));
  else if (agent.status?.kind === 'model_unavailable') head.append(chip(agent.current ? 'MODEL DEGRADED' : 'MODEL OFFLINE', 'mr-badge--unavailable'));
  else if (agent.status?.kind === 'stale_data') head.append(chip('STALE DATA', 'mr-badge--stale'));
  head.append(chip(station.short.toUpperCase(), 'mr-badge--neutral'));
  bodyNode.append(head);

  bodyNode.append(metricGrid([
    ['EQUITY', money(agent.metrics.equity)],
    ['ROI', signedPct(agent.metrics.roi), agent.metrics.roi >= 0 ? 'is-positive' : 'is-negative'],
    ['BRIER', agent.metrics.brier.score == null ? '—' : agent.metrics.brier.score.toFixed(3)],
    ['ACCURACY', pct(agent.metrics.accuracy)],
    ['OPEN', String(agent.metrics.openPositions)],
    ['DECISIONS', String(agent.metrics.decisions)],
    ['TRADE FREQ', pct(agent.metrics.tradeFrequency)],
    ['MAX DD', pct(agent.metrics.maxDrawdownPct)],
  ]));

  if (agent.current) {
    const current = el('div', 'rw-current');
    current.append(sectionHeader('LATEST FORECAST', 'BLIND'));
    current.append(el('p', 'rw-current-question', currentQuestion(agent)));
    const nums = el('div', 'mr-decision-numbers');
    nums.append(
      el('span', '', `forecast ${pct(agent.current.probabilityYes)}`),
      el('span', '', `market ${pct(agent.current.impliedYes)}`),
      el('span', '', `confidence ${pct(agent.current.confidence, 0)}`),
      el('span', '', `action ${(agent.current.action || '—').replace('_', ' ').toUpperCase()}`),
    );
    current.append(nums);
    if (agent.current.rationale) current.append(el('p', 'mr-rationale', agent.current.rationale));
    bodyNode.append(current);
  }

  if (agent.inference) {
    bodyNode.append(sectionHeader('INFERENCE'));
    bodyNode.append(fieldList([
      ['Provider', agent.inference.provider || 'not configured'],
      ['Model', agent.inference.model || '—'],
      ['Last latency', agent.inference.latencyMs == null ? '—' : `${agent.inference.latencyMs} ms`],
      ['Average latency', agent.inference.averageLatencyMs == null ? '—' : `${agent.inference.averageLatencyMs} ms`],
      ['Recorded cost', agent.inference.costUsd == null ? '—' : `$${agent.inference.costUsd.toFixed(4)}`],
      ['Last outcome', agent.inference.lastOutcome || '—'],
    ]));
  }

  if (agent.risk) {
    bodyNode.append(sectionHeader('RISK ENVELOPE', 'DETERMINISTIC'));
    bodyNode.append(fieldList([
      ['Exposure', `${money(agent.risk.exposureUsd)} / ${money(agent.risk.maxExposureUsd)}`],
      ['Position cap', money(agent.risk.maxPositionUsd)],
      ['Open positions', String(agent.risk.openPositions)],
    ]));
  }

  if (agent.positions.length) {
    const positions = el('div', 'rw-positions');
    positions.append(sectionHeader('OPEN PAPER POSITIONS'));
    for (const position of agent.positions.slice(0, 4)) {
      positions.append(el('p', '', `${position.side.toUpperCase()} · ${truncate(position.question, 58)} · ${money(position.costUsd)} at ${money(position.entryPrice)}`));
    }
    bodyNode.append(positions);
  }

  if (agent.recentDecisions.length) {
    const recent = el('div', 'rw-recent');
    recent.append(sectionHeader('RECENT DECISIONS'));
    for (const decision of agent.recentDecisions.slice(0, 3)) recent.append(renderDecision(decision, true));
    bodyNode.append(recent);
  }
}

function currentQuestion(agent: Agent): string {
  return agent.current?.question || agent.recentDecisions[0]?.question || 'No market recorded yet.';
}

function sparkline(history: Array<{at: string; probabilityYes: number}>): SVGSVGElement | null {
  if (!history.length) return null;
  const width = 520, height = 120, pad = 8;
  const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Jupiter historical YES probability', class: 'mr-sparkline'});
  svg.append(svgEl('line', {x1: String(pad), y1: String(height / 2), x2: String(width - pad), y2: String(height / 2), class: 'mr-spark-grid'}));
  const points = history.map((point, index) => {
    const x = pad + (index / Math.max(1, history.length - 1)) * (width - pad * 2);
    const y = height - pad - Math.min(1, Math.max(0, point.probabilityYes)) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  svg.append(svgEl('polyline', {points: points.join(' '), class: 'mr-spark-line'}));
  const last = history[history.length - 1];
  if (last) {
    const text = svgEl('text', {x: String(width - pad), y: String(pad + 8), class: 'mr-spark-label', 'text-anchor': 'end'});
    text.textContent = `${pct(last.probabilityYes)} YES`;
    svg.append(text);
  }
  return svg;
}

function renderObservatory(): void {
  if (!snapshot) return;
  bodyNode.replaceChildren();
  bodyNode.append(sectionHeader('LIVE JUPITER MARKETS', `${snapshot.markets.length} OPEN`));
  bodyNode.append(el('p', 'mr-help', 'The observatory shows read-only Jupiter market data. Prices are real; every position and fee elsewhere in the wing is simulated.'));
  const list = el('div', 'rw-market-list');
  for (const market of snapshot.markets.slice(0, 8)) {
    const row = el('button', `rw-market-row${market.marketId === selectedMarketId ? ' is-selected' : ''}`);
    row.type = 'button';
    const top = el('div', 'rw-market-top');
    top.append(el('strong', '', truncate(market.question, 72)), sourceChipFor(market.source));
    const meta = el('div', 'mr-market-row-meta');
    meta.append(
      el('span', '', `YES ${pct(market.impliedYes)}`),
      el('span', '', `VOL ${money(market.volumeUsd)}`),
      el('span', '', market.expiry ? `CLOSES ${shortTime(market.expiry)}` : 'CLOSE —'),
    );
    row.append(top, meta);
    row.addEventListener('click', () => {
      selectedMarketId = market.marketId;
      detail = null;
      renderObservatory();
      void selectMarket(market.marketId);
    });
    list.append(row);
  }
  bodyNode.append(list);

  const detailBox = el('div', 'rw-market-detail');
  if (detail) {
    const market = detail.market;
    detailBox.append(sectionHeader(market.question, 'MARKET DETAIL'));
    detailBox.append(fieldList([
      ['Status', (market.status || 'unknown').toUpperCase()],
      ['YES price', pct(market.impliedYes)],
      ['NO price', pct(market.impliedNo)],
      ['Volume', money(market.volumeUsd)],
      ['Liquidity', market.liquidity?.totalUsd == null ? '—' : money(market.liquidity.totalUsd)],
      ['Closes', shortTime(market.expiry)],
    ]));
    const chart = sparkline(detail.history);
    if (chart) detailBox.append(chart);
    else detailBox.append(el('p', 'mr-empty', detail.historyUnavailable || 'No historical series was returned for this market.'));
    if (market.rules?.length) {
      const rules = el('div', 'mr-rules');
      rules.append(el('h4', '', 'RESOLUTION RULES'));
      for (const rule of market.rules.slice(0, 3)) rules.append(el('p', '', rule));
      detailBox.append(rules);
    }
  } else if (selectedMarketId) {
    detailBox.append(el('p', 'mr-empty', 'Reading market detail…'));
  } else {
    detailBox.append(el('p', 'mr-empty', 'Select a market to inspect its real prices, rules and history.'));
  }
  bodyNode.append(detailBox);
}

function renderPerformance(): void {
  if (!snapshot) return;
  bodyNode.replaceChildren();
  bodyNode.append(sectionHeader('MEASURED PERFORMANCE', 'LOWER BRIER IS BETTER'));
  if (!snapshot.leaderboard.length) {
    bodyNode.append(el('p', 'mr-empty', 'No measured results yet. Run a research round from the full terminal.'));
    return;
  }
  const table = el('table', 'mr-table rw-perf-table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const label of ['#', 'AGENT', 'EQUITY', 'ROI', 'BRIER', 'ACC', 'TRADE', 'N']) headRow.append(el('th', '', label));
  thead.append(headRow);
  const tbody = el('tbody');
  for (const row of snapshot.leaderboard) {
    const tr = el('tr', row.baseline ? 'mr-row-baseline' : '');
    tr.append(
      el('td', '', String(row.rank)),
      el('td', '', row.baseline ? `${row.name} · control` : row.name),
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
  bodyNode.append(table);

  if (snapshot.experiment) {
    bodyNode.append(sectionHeader('EXPERIMENT PROTOCOL'));
    bodyNode.append(fieldList([
      ['Forecast mode', snapshot.experiment.forecastMode],
      ['Execution', snapshot.experiment.execution],
      ['Baseline', snapshot.experiment.baseline],
      ['Replay', snapshot.experiment.replay.available ? 'available' : 'not available'],
    ]));
    bodyNode.append(el('p', 'mr-help', snapshot.experiment.replay.note));
  }

  for (const agent of snapshot.agents) {
    const bins = agent.metrics.calibration ?? [];
    if (!bins.some(bin => bin.count > 0)) continue;
    const panel = el('div', 'rw-calibration');
    panel.append(sectionHeader(`${agent.profile.name} · CALIBRATION`, `${agent.metrics.resolvedForecasts} RESOLVED`));
    panel.append(calibrationChart(bins));
    bodyNode.append(panel);
  }
}

function calibrationChart(bins: Array<{from: number; to: number; count: number; meanForecast: number | null; observedRate: number | null}>): SVGSVGElement {
  const width = 480, height = 150, pad = 22;
  const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Forecast calibration chart', class: 'rw-calibration-chart'});
  svg.append(svgEl('line', {x1: String(pad), y1: String(height - pad), x2: String(width - pad), y2: String(height - pad), class: 'mr-spark-grid'}));
  svg.append(svgEl('line', {x1: String(pad), y1: String(pad), x2: String(pad + 2), y2: String(height - pad), class: 'mr-spark-grid'}));
  const diagonal = svgEl('line', {x1: String(pad), y1: String(height - pad), x2: String(width - pad), y2: String(pad), class: 'mr-spark-grid'});
  svg.append(diagonal);
  for (const bin of bins) {
    if (!bin.count || bin.meanForecast == null || bin.observedRate == null) continue;
    const x = pad + bin.meanForecast * (width - pad * 2);
    const y = height - pad - bin.observedRate * (height - pad * 2);
    const circle = svgEl('circle', {cx: String(x), cy: String(y), r: String(Math.min(9, 3 + Math.sqrt(bin.count) * 2)), class: 'rw-cal-dot'});
    svg.append(circle);
  }
  return svg;
}

function renderVerification(): void {
  if (!snapshot) return;
  bodyNode.replaceChildren();
  const health = snapshot.capabilities.commitments;
  bodyNode.append(sectionHeader('FORECAST COMMITMENTS', health?.configured ? 'ON-CHAIN READY' : 'HASH ONLY'));
  bodyNode.append(el('p', 'mr-help', 'Every model forecast is canonicalized, hashed with SHA-256 and, when a dedicated devnet key is configured, written to Solana as a Memo transaction. The baseline control is never presented as on-chain model output.'));
  bodyNode.append(fieldList([
    ['Commitment service', health?.enabled ? 'enabled' : 'disabled'],
    ['Transport ready', health?.configured ? 'yes' : 'no'],
    ['Cluster', health?.cluster || '—'],
    ['Signer', health?.address || 'not configured'],
    ['Reason', health?.reason || '—'],
  ]));
  const rows = snapshot.commitments ?? [];
  if (!rows.length) {
    bodyNode.append(el('p', 'mr-empty', 'No forecast commitments recorded yet. Run a research round to create one; without a funded devnet key the hash is still recorded off-chain.'));
    return;
  }
  for (const row of rows.slice(0, 10)) {
    const item = el('div', 'rw-commitment');
    const head = el('div', 'rw-commitment-head');
    head.append(el('strong', '', `${row.agentName} · ${pct(row.probabilityYes)} YES`));
    head.append(el('span', 'mr-subtle', shortTime(row.createdAt)));
    item.append(head);
    item.append(el('p', 'mr-decision-question', truncate(row.question, 90)));
    item.append(renderCommitmentLine(row.commitment));
    const payload = row.commitment.payload;
    if (payload) {
      item.append(fieldList([
        ['Snapshot', truncate(payload.marketSnapshotId || '—', 22)],
        ['Model', payload.modelId || '—'],
        ['Verifies', row.commitment.verifies === true ? 'yes · hash matches payload' : row.commitment.verifies === false ? 'no · mismatch' : 'not checked'],
      ]));
    }
    bodyNode.append(item);
  }
}

function showStation(id: string): void {
  const station = researchStationById(id);
  if (!station) return;
  activeStation = id;
  title.textContent = station.label;
  summary.textContent = station.short;
  actions.replaceChildren();
  const terminal = el('a', 'button primary');
  terminal.href = '/market-research';
  terminal.target = '_blank';
  terminal.rel = 'noopener noreferrer';
  terminal.textContent = 'OPEN FULL TERMINAL ↗';
  actions.append(terminal);
  if (!snapshot) {
    bodyNode.replaceChildren(el('p', 'mr-empty', 'The research ledger is still loading.'));
    return;
  }
  if (station.agent) showAgent(station);
  else if (station.id === 'observatory') renderObservatory();
  else if (station.id === 'performance') renderPerformance();
  else renderVerification();
}

function showDirectory(): void {
  activeStation = null;
  title.textContent = 'RESEARCH WING';
  summary.textContent = snapshot
    ? 'Six stations view one live research ledger. Walk close to a station and press E, Enter or INSPECT.'
    : 'Six stations view one live research ledger. The terminal is still loading.';
  bodyNode.replaceChildren();
  actions.replaceChildren();
  if (snapshot) {
    bodyNode.append(metricGrid([
      ['MARKETS', String(snapshot.markets.length)],
      ['AGENTS', String(snapshot.agents.length)],
      ['DECISIONS', String(snapshot.recentDecisions.length ? snapshot.capabilities.decisionsRecorded ?? snapshot.recentDecisions.length : 0)],
      ['FEEDBACK', String(snapshot.feedback.count)],
      ['COMMITMENTS', String(snapshot.commitments?.length ?? 0)],
      ['MODE', 'PAPER ONLY'],
    ]));
    bodyNode.append(el('p', 'mr-help', snapshot.notice));
  }
}

function interact(): void {
  const station = nearestStation();
  if (station) { showStation(station.id); return; }
  if (nearExit()) { location.assign(RESEARCH_WING.houseHref); return; }
  showDirectory();
}

function updatePrompt(): void {
  const station = nearestStation();
  if (station) {
    prompt.hidden = false;
    prompt.textContent = `E · ${station.label}`;
  } else if (nearExit()) {
    prompt.hidden = false;
    prompt.textContent = 'E · RETURN TO BLOCKCHAIN HOUSE';
  } else {
    prompt.hidden = true;
  }
}

function draw(): void {
  const time = performance.now();
  const reduced = reducedQuery.matches;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.imageSmoothingEnabled = false;
  context.drawImage(base, 0, 0);
  paintResearchWingAmbient(context, time, reduced);
  const station = nearestStation();
  if (station) {
    const pulse = reduced ? 0 : Math.round(Math.sin(time / 260) * 2);
    context.strokeStyle = station.accent === 'cyan' ? '#8fc8dd' : station.accent === 'violet' ? '#b39ad6' : '#e7b56b';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(station.interaction.x, station.interaction.y + 4, 22 + pulse, 9 + pulse, 0, 0, Math.PI * 2);
    context.stroke();
  }
  if (nearExit()) {
    const pulse = reduced ? 0 : Math.round(Math.sin(time / 420) * 2);
    context.strokeStyle = '#8fc8dd88';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(exit.x, exit.y - 4, 28 + pulse, 10 + pulse, 0, 0, Math.PI * 2);
    context.stroke();
  }
  // Agents are drawn after the room but before the visitor so the player can
  // walk in front of them.
  for (const agent of RESEARCH_AGENTS) {
    paintResearchAgent(context, agent.id, agent.position, time, reduced);
  }
  drawVisitor();
  updatePrompt();
}

function drawVisitor(): void {
  const c = context;
  const bob = moving && !reducedQuery.matches ? Math.round(Math.sin(walkPhase / 90) * 1.5) : 0;
  const x = Math.round(player.x), y = Math.round(player.y);
  c.fillStyle = 'rgba(8,16,14,.4)';
  c.beginPath(); c.ellipse(x, y + 7, 13, 5, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#3d3227'; c.fillRect(x - 7, y + 1, 5, 6); c.fillRect(x + 2, y + 1, 5, 6);
  c.fillStyle = '#2f5d4a'; c.fillRect(x - 9, y - 16 + bob, 18, 18);
  c.fillStyle = '#3f7358'; c.fillRect(x - 7, y - 14 + bob, 14, 12);
  c.fillStyle = '#d8bd73'; c.fillRect(x - 9, y - 6 + bob, 18, 2);
  c.fillStyle = '#e6b78d'; c.fillRect(x - 5, y - 24 + bob, 10, 9);
  c.fillStyle = '#6b4a2f'; c.fillRect(x - 6, y - 26 + bob, 12, 5);
  c.fillStyle = '#2a211a';
  if (facing === 'left') c.fillRect(x - 4, y - 21 + bob, 2, 2);
  else if (facing === 'right') c.fillRect(x + 2, y - 21 + bob, 2, 2);
  else { c.fillRect(x - 3, y - 21 + bob, 2, 2); c.fillRect(x + 2, y - 21 + bob, 2, 2); }
  c.fillStyle = '#8fc8dd'; c.fillRect(x + (facing === 'left' ? -12 : 9), y - 12 + bob, 4, 5);
  c.fillStyle = '#d8f2fb'; c.fillRect(x + (facing === 'left' ? -11 : 10), y - 11 + bob, 2, 2);
}

let previous = performance.now();
function frame(now: number): void {
  const delta = Math.min(48, now - previous);
  previous = now;
  let dx = 0, dy = 0;
  if (held.has('w') || held.has('arrowup')) dy -= 1;
  if (held.has('s') || held.has('arrowdown')) dy += 1;
  if (held.has('a') || held.has('arrowleft')) dx -= 1;
  if (held.has('d') || held.has('arrowright')) dx += 1;
  if (dx || dy) {
    clickTarget = null;
    if (dx < 0) facing = 'left'; else if (dx > 0) facing = 'right'; else if (dy < 0) facing = 'up'; else facing = 'down';
    const length = Math.hypot(dx, dy);
    move(dx / length * SPEED * delta / 1000, dy / length * SPEED * delta / 1000);
    walkPhase += delta;
    moving = true;
  } else if (clickTarget) {
    const tx = clickTarget.x - player.x, ty = clickTarget.y - player.y;
    const distance = Math.hypot(tx, ty);
    if (distance < 5) { clickTarget = null; moving = false; }
    else {
      if (Math.abs(tx) > Math.abs(ty)) facing = tx < 0 ? 'left' : 'right';
      else facing = ty < 0 ? 'up' : 'down';
      const step = SPEED * delta / 1000;
      const before = {...player};
      move(tx / distance * step, ty / distance * step);
      if (Math.abs(player.x - before.x) < 0.01 && Math.abs(player.y - before.y) < 0.01) clickTarget = null;
      walkPhase += delta;
      moving = true;
    }
  } else moving = false;
  draw();
  requestAnimationFrame(frame);
}

async function selectMarket(marketId: string): Promise<void> {
  try {
    detail = await api<MarketDetail>(`/api/market-research/markets/${encodeURIComponent(marketId)}`);
  } catch {
    detail = null;
  }
  if (activeStation === 'observatory') renderObservatory();
}

async function load(): Promise<void> {
  if (loading) return;
  loading = true;
  setStatus('Reading the research ledger…');
  try {
    const data = await api<Snapshot>('/api/market-research/snapshot');
    snapshot = data;
    setSourceChip(data.source);
    setStatus(`${sourceKind(data.source) === 'live' ? 'LIVE' : sourceKind(data.source).toUpperCase()} · ${data.markets.length} markets · ${data.agents.length} research minds · portfolios simulated`, sourceKind(data.source) === 'unavailable');
    if (activeStation) showStation(activeStation);
    else {
      // Deep links let the terminal and demo point straight at one station
      // without faking the walk. The world view stays the default.
      const linkedStation = new URLSearchParams(location.search).get('station');
      if (linkedStation && researchStationById(linkedStation)) showStation(linkedStation);
      else showDirectory();
    }
    if (!autoMarket && data.markets.length) {
      autoMarket = true;
      const first = data.markets[0];
      if (first) {
        selectedMarketId = first.marketId;
        void selectMarket(first.marketId);
      }
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The research ledger could not load.', true);
    showDirectory();
  } finally {
    loading = false;
  }
}

window.addEventListener('keydown', event => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement).tagName)) return;
  const key = event.key.toLowerCase();
  if (key === 'e' || key === 'enter' || key === ' ') {
    event.preventDefault();
    if (!event.repeat) interact();
    return;
  }
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
    event.preventDefault();
    held.add(key);
  }
});
window.addEventListener('keyup', event => { held.delete(event.key.toLowerCase()); });
window.addEventListener('blur', () => held.clear());

canvas.addEventListener('pointerdown', event => {
  canvas.focus();
  const rect = canvas.getBoundingClientRect();
  clickTarget = {
    x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * HEIGHT,
  };
});

document.querySelectorAll<HTMLButtonElement>('[data-move]').forEach(control => {
  const key = control.dataset.move === 'up' ? 'w' : control.dataset.move === 'down' ? 's'
    : control.dataset.move === 'left' ? 'a' : 'd';
  control.addEventListener('pointerdown', event => { event.preventDefault(); held.add(key); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    control.addEventListener(type, () => held.delete(key));
});
document.querySelector<HTMLButtonElement>('[data-interact]')?.addEventListener('click', event => {
  event.preventDefault();
  interact();
});

hint.textContent = reducedQuery.matches
  ? 'WASD / arrows move · E inspect · motion reduced'
  : 'WASD / arrows move · E inspect · or tap the floor to walk';
showDirectory();
draw();
requestAnimationFrame(frame);
void load();
window.setInterval(() => {
  if (!document.hidden && !loading) void load();
}, 20_000);
