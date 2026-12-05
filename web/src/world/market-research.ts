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
  probabilityYes: number;
  confidence: number;
  action: 'buy_yes' | 'buy_no' | 'abstain';
  rationale: string;
  evidence?: string[];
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
  model?: {provider?: string; model?: string; latencyMs?: number; attempts?: number | null} | null;
  assessment?: {action?: string; edge?: number | null; reason?: string} | null;
  execution?: {status?: string; reason?: string; side?: 'yes' | 'no' | null; contracts?: number; entryPrice?: number; feeUsd?: number; costUsd?: number} | null;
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
  calibration?: Array<{from: number; to: number; count: number; meanForecast: number | null; observedRate: number | null}>;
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
  positions: Position[];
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
  };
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

function setStatus(message: string, error = false): void {
  const node = $('mr-status');
  node.textContent = message;
  node.classList.toggle('is-error', error);
}

function setBusy(next: boolean): void {
  busy = next;
  const refresh = $<HTMLButtonElement>('mr-refresh');
  const round = $<HTMLButtonElement>('mr-round');
  const canOperate = snapshot?.capabilities.canOperate === true;
  refresh.disabled = busy || !canOperate;
  round.disabled = busy || !canOperate;
  if (!canOperate) {
    const reason = snapshot?.capabilities.modelReason || 'Operator access is required on this deployment.';
    round.title = reason;
    refresh.title = 'Operator access is required on this deployment.';
  }
}

function renderStatus(data: Snapshot): void {
  const kind = sourceKind(data.source);
  const parts = [
    kind === 'live' ? 'MARKET DATA LIVE' : kind === 'stale' ? 'MARKET DATA STALE' : 'MARKET DATA UNAVAILABLE',
    data.marketsFetchedAt ? `snapshot ${shortTime(data.marketsFetchedAt)}` : 'no snapshot yet',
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
      void selectMarket(market.marketId);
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

function renderDecision(decision: Decision, compact = false): HTMLElement {
  const row = el('article', `mr-decision${compact ? ' mr-decision--compact' : ''}`);
  const head = el('div', 'mr-decision-head');
  head.append(el('strong', '', decision.agentName));
  if (decision.baseline) head.append(chip('BASELINE', 'mr-badge--neutral'));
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
  );
  row.append(numbers);
  if (decision.forecast?.rationale) row.append(el('p', 'mr-rationale', decision.forecast.rationale));
  const execution = decision.execution;
  if (execution) {
    const label = execution.status === 'filled'
      ? `PAPER ${execution.side === 'yes' ? 'YES' : 'NO'} · ${money(execution.costUsd)} · ${execution.contracts ?? 0} contracts · fee ${money(execution.feeUsd)}`
      : execution.status === 'abstained'
        ? `ABSTAINED · ${execution.reason || 'no edge'}`
        : `REJECTED · ${execution.reason || 'risk limit'}`;
    row.append(el('p', `mr-execution mr-execution--${execution.status || 'unknown'}`, label));
  }
  if (decision.model) row.append(el('p', 'mr-subtle', `${decision.model.provider || 'model'} · ${decision.model.model || '—'}${decision.model.latencyMs ? ` · ${decision.model.latencyMs} ms` : ''}`));
  if (decision.outcome) row.append(el('p', 'mr-outcome', `resolved ${decision.outcome.result?.toUpperCase()}${decision.outcome.brier == null ? '' : ` · Brier ${decision.outcome.brier}`}`));
  return row;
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
    else head.append(chip(agent.status?.kind === 'model_unavailable' ? 'MODEL OFFLINE' : 'MODEL', agent.status?.kind === 'model_unavailable' ? 'mr-badge--unavailable' : 'mr-badge--live'));
    card.append(head);

    if (agent.status?.message) card.append(el('p', 'mr-agent-status', agent.status.message));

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
    );
    card.append(metrics);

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
  for (const label of ['#', 'AGENT', 'EQUITY', 'ROI', 'BRIER', 'ACC', 'MAX DD', 'N']) headRow.append(el('th', '', label));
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
      el('td', '', pct(row.maxDrawdownPct)),
      el('td', '', String(row.decisions)),
    );
    tbody.append(tr);
  }
  table.append(thead, tbody);
  box.append(table);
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

function render(data: Snapshot): void {
  snapshot = data;
  renderStatus(data);
  renderMarkets(data);
  renderAgents(data);
  renderLeaderboard(data);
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
      void selectMarket(first.marketId);
    }
  }
}

async function loadSnapshot(): Promise<void> {
  const data = await api<Snapshot>('/api/market-research/snapshot');
  render(data);
}

async function runOperator(path: string, button: HTMLButtonElement): Promise<void> {
  if (busy) return;
  setBusy(true);
  button.classList.add('is-loading');
  try {
    await api(path, {method: 'POST', body: JSON.stringify({})});
    await loadSnapshot();
    if (detail) await selectMarket(detail.market.marketId);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The research action failed.', true);
  } finally {
    button.classList.remove('is-loading');
    setBusy(false);
  }
}

function bind(): void {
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
      await loadSnapshot();
    }).catch(error => {
      status.textContent = error instanceof Error ? error.message : 'Feedback could not be recorded.';
    });
  });
}

async function start(): Promise<void> {
  bind();
  try {
    await loadSnapshot();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'The research terminal could not load.', true);
  }
  window.setInterval(() => {
    if (!document.hidden && !busy) void loadSnapshot().catch(() => {});
  }, 15_000);
}

void start();
