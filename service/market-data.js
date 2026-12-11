/**
 * Read-only Jupiter Prediction Market adapter.
 *
 * Everything here is public market information. The adapter never signs,
 * builds or submits an order, and it never invents a price. When the upstream
 * API is unavailable it returns an explicit unavailable/stale source state so
 * the research engine can refuse to trade on it.
 *
 * Docs: https://developers.jup.ag/docs/prediction.md
 * Base: https://api.jup.ag/prediction/v1
 */

const PREDICTION_BASE_URL = 'https://api.jup.ag/prediction/v1';
const MICRO_USD = 1_000_000;

export class MarketDataError extends Error {
  constructor(message, { code = 'MARKET_DATA_UNAVAILABLE', status = 503, cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'MarketDataError';
    this.code = code;
    this.status = status;
  }
}

/** Jupiter returns micro USD. Prices are tiny but volumes can exceed Number.MAX_SAFE_INTEGER. */
export function microUsd(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value / MICRO_USD : null;
  if (typeof value === 'bigint') return Number(value) / MICRO_USD;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  try {
    const asNumber = Number(value);
    if (Number.isSafeInteger(asNumber)) return asNumber / MICRO_USD;
    return Number(BigInt(value)) / MICRO_USD;
  } catch {
    return null;
  }
}

function probability(value) {
  const usd = microUsd(value);
  if (usd === null) return null;
  return Math.min(1, Math.max(0, usd));
}

function seconds(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (/^\d+$/.test(String(value))) return Number(value);
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

function text(value, max = 600) {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function financialSubjectGroup(subject) {
  if (/\b(bitcoin|btc)\b/i.test(subject)) return 'btc';
  if (/\b(ethereum|eth)\b/i.test(subject)) return 'eth';
  if (/\b(solana|sol)\b/i.test(subject)) return 'sol';
  if (/\bhyperliquid\b/i.test(subject)) return 'hyperliquid';
  if (/\b(nvidia|nvda)\b/i.test(subject)) return 'nvidia';
  if (/\b(apple|aapl|microsoft|msft|google|alphabet|googl|amazon|amzn|tesla|tsla)\b/i.test(subject)) return 'tech';
  if (/\b(fed|inflation|rates|earnings|gdp|unemployment)\b/i.test(subject)) return 'macro';
  return 'other';
}

/** Sum a bid ladder in USD. Entries are [price, contracts]. */
export function orderbookDepth(levels) {
  if (!Array.isArray(levels)) return {levels: 0, contracts: 0, usd: 0};
  let contracts = 0;
  let usd = 0;
  for (const row of levels.slice(0, 40)) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = Number(row[0]);
    const quantity = Number(row[1]);
    if (!Number.isFinite(price) || !Number.isFinite(quantity) || price < 0 || quantity < 0) continue;
    // price is cents in the compact ladder; dollars arrays are used when present.
    contracts += quantity;
    usd += (price / 100) * quantity;
  }
  return {levels: Math.min(levels.length, 40), contracts: round(contracts, 4), usd: round(usd, 2)};
}

function normalizeDepth(orderbook) {
  if (!orderbook || typeof orderbook !== 'object') return null;
  if (orderbook.yes && !Array.isArray(orderbook.yes) && orderbook.no && !Array.isArray(orderbook.no)
      && Number.isFinite(orderbook.totalUsd)) return orderbook;
  // ``*_dollars`` ladders are already USD; the compact ladders are cents.
  const yesDollars = Array.isArray(orderbook.yes_dollars) && orderbook.yes_dollars.length ? orderbook.yes_dollars : null;
  const noDollars = Array.isArray(orderbook.no_dollars) && orderbook.no_dollars.length ? orderbook.no_dollars : null;
  const yesLevels = yesDollars ? yesDollars.map(([price, quantity]) => [Number(price) * 100, Number(quantity)]) : orderbook.yes;
  const noLevels = noDollars ? noDollars.map(([price, quantity]) => [Number(price) * 100, Number(quantity)]) : orderbook.no;
  const yes = orderbookDepth(yesLevels);
  const no = orderbookDepth(noLevels);
  const bid = (dollars, cents) => bestBid(dollars || cents);
  return {
    yes: {levels: yes.levels, contracts: yes.contracts, usd: yes.usd, bestBid: bid(yesDollars, yesLevels)},
    no: {levels: no.levels, contracts: no.contracts, usd: no.usd, bestBid: bid(noDollars, noLevels)},
    totalUsd: round(yes.usd + no.usd, 2),
  };
}

function bestBid(levels) {
  if (!Array.isArray(levels)) return null;
  let best = null;
  for (const row of levels) {
    const price = Number(row?.[0]);
    const quantity = Number(row?.[1]);
    if (!Number.isFinite(price) || !Number.isFinite(quantity) || quantity <= 0) continue;
    if (best === null || price > best) best = price;
  }
  return best === null ? null : round(best > 1 ? best / 100 : best, 4);
}

export function normalizeJupiterMarket(market, event = null, {fetchedAt = Date.now(), orderbook = null, sourceNote = ''} = {}) {
  if (!market || typeof market !== 'object' || typeof market.marketId !== 'string') {
    throw new MarketDataError('Malformed Jupiter market payload', {code: 'MARKET_DATA_MALFORMED'});
  }
  const pricing = market.pricing || {};
  const buyYes = probability(pricing.buyYesPriceUsd);
  const sellYes = probability(pricing.sellYesPriceUsd);
  const buyNo = probability(pricing.buyNoPriceUsd);
  const sellNo = probability(pricing.sellNoPriceUsd);
  const impliedYes = buyYes ?? (buyNo === null ? null : round(1 - buyNo, 6));
  const closeTime = seconds(market.closeTime);
  const openTime = seconds(market.openTime);
  const status = ['open', 'closed', 'cancelled'].includes(market.status) ? market.status : 'unknown';
  const result = ['yes', 'no'].includes(market.result) ? market.result : null;
  const depth = normalizeDepth(orderbook);
  // ``pricing.volume`` is already whole USD (the event-level volumeUsd field is micro).
  const marketVolume = Number(pricing.volume);
  const volumeUsd = Number.isFinite(marketVolume) && marketVolume >= 0
    ? marketVolume
    : (microUsd(event?.volumeUsd) ?? microUsd(event?.volume24hr) ?? 0);
  return {
    marketId: market.marketId,
    eventId: market.eventId || event?.eventId || null,
    provider: typeof market.provider === 'string' ? market.provider : 'polymarket',
    question: text(market.title && event?.metadata?.title && market.title.length < 35
      ? `${event.metadata.title} — ${market.title}` : market.title || event?.metadata?.title || market.marketId, 240),
    eventTitle: text(event?.metadata?.title || '', 240),
    category: text(event?.category || '', 40),
    status,
    result,
    resolved: result !== null,
    openTime,
    closeTime,
    resolveAt: market.resolveAt || null,
    expiry: closeTime ? new Date(closeTime * 1000).toISOString() : null,
    rules: [text(market.rulesPrimary, 900), text(market.rulesSecondary, 600)].filter(Boolean),
    imageUrl: typeof market.imageUrl === 'string' ? market.imageUrl : null,
    outcomes: Array.isArray(market.outcomes) ? market.outcomes.slice(0, 4) : ['Yes', 'No'],
    prices: {
      buyYes: round(buyYes, 6),
      sellYes: round(sellYes, 6),
      buyNo: round(buyNo, 6),
      sellNo: round(sellNo, 6),
    },
    impliedYes,
    impliedNo: impliedYes === null ? null : round(1 - impliedYes, 6),
    volumeUsd: round(volumeUsd, 2),
    liquidity: depth ? {yesUsd: depth.yes.usd, noUsd: depth.no.usd, totalUsd: depth.totalUsd, yesLevels: depth.yes.levels, noLevels: depth.no.levels} : null,
    orderbook: depth,
    source: {
      provider: 'jupiter-prediction',
      endpoint: `${PREDICTION_BASE_URL}/markets/${market.marketId}`,
      kind: 'live',
      fetchedAt: new Date(fetchedAt).toISOString(),
      note: sourceNote,
    },
  };
}

export function normalizeForecast(payload, {fetchedAt = Date.now()} = {}) {
  const rows = Array.isArray(payload?.forecast_history) ? payload.forecast_history : [];
  const history = [];
  for (const row of rows) {
    const at = seconds(row?.end_period_ts);
    const raw = Number(row?.numerical_forecast ?? row?.raw_numerical_forecast);
    if (!at || !Number.isFinite(raw)) continue;
    const value = raw > 1 ? raw / 100 : raw;
    if (value < 0 || value > 1) continue;
    history.push({at: new Date(at * 1000).toISOString(), probabilityYes: round(value, 4)});
  }
  history.sort((a, b) => a.at.localeCompare(b.at));
  const trimmed = history.slice(-120);
  return {
    marketId: typeof rows[0]?.market_ticker === 'string' ? rows[0].market_ticker : null,
    interval: Number.isSafeInteger(rows[0]?.period_interval) ? rows[0].period_interval : null,
    history: trimmed,
    trend: summarizeHistory(trimmed, {now: fetchedAt}),
    source: {provider: 'jupiter-forecast', kind: 'live', fetchedAt: new Date(fetchedAt).toISOString()},
  };
}

/**
 * Derive a small, honest trend summary from the market's own recorded
 * probability series. Every number here is computed from the rows returned by
 * Jupiter; when a window has no samples the field is null rather than zero.
 */
export function summarizeHistory(history, {now = Date.now()} = {}) {
  if (!Array.isArray(history) || !history.length) return null;
  const rows = history
    .map(row => ({t: Date.parse(row?.at), p: Number(row?.probabilityYes)}))
    .filter(row => Number.isFinite(row.t) && Number.isFinite(row.p))
    .sort((a, b) => a.t - b.t);
  if (!rows.length) return null;
  const latest = rows[rows.length - 1];
  const sampleAt = ms => {
    const cutoff = latest.t - ms;
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].t <= cutoff) return rows[i].p;
    return null;
  };
  const change = value => (value === null ? null : round(latest.p - value, 4));
  const windowRows = rows.filter(row => row.t >= latest.t - 24 * 60 * 60_000);
  const values = windowRows.map(row => row.p);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return {
    latest: round(latest.p, 4),
    asOf: new Date(latest.t).toISOString(),
    samples: rows.length,
    windowSamples: values.length,
    min24h: values.length ? round(Math.min(...values), 4) : null,
    max24h: values.length ? round(Math.max(...values), 4) : null,
    change1h: change(sampleAt(60 * 60_000)),
    change6h: change(sampleAt(6 * 60 * 60_000)),
    change24h: change(sampleAt(24 * 60 * 60_000)),
    volatility24h: values.length > 1 ? round(Math.sqrt(variance), 4) : null,
  };
}

function requestPath(pathname, params = {}) {
  const url = new URL(`${PREDICTION_BASE_URL}${pathname}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url;
}

/**
 * Cached, rate-limited read client. Keyless access is 0.5 RPS; an API key is
 * optional and stays server-side. Requests are serialized so a burst can never
 * exceed the documented keyless budget.
 */
export class JupiterMarketDataClient {
  constructor({
    apiKey = process.env.JUPITER_PREDICTION_API_KEY || '',
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    cacheTtlMs = 15_000,
    staleTtlMs = 10 * 60_000,
    // Jupiter documents 0.5 RPS keyless and 1 RPS on the free keyed tier. The
    // default is deliberately conservative; a paid key can raise this through
    // JUPITER_REQUEST_INTERVAL_MS after its plan limit is verified.
    minRequestIntervalMs = Number(process.env.JUPITER_REQUEST_INTERVAL_MS) > 0
      ? Number(process.env.JUPITER_REQUEST_INTERVAL_MS)
      : (apiKey ? 1_100 : 2_100),
    timeoutMs = 12_000,
    logger = console,
  } = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('Jupiter market adapter requires fetch');
    this.apiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.cacheTtlMs = Math.max(1_000, cacheTtlMs);
    this.staleTtlMs = Math.max(this.cacheTtlMs, staleTtlMs);
    this.minRequestIntervalMs = Math.max(0, minRequestIntervalMs);
    this.timeoutMs = Math.max(1_000, timeoutMs);
    this.logger = logger;
    this.cache = new Map();
    this.nextRequestAt = 0;
    this.queue = Promise.resolve();
  }

  get keyless() { return !this.apiKey; }

  async _wait() {
    const wait = Math.max(0, this.nextRequestAt - this.now());
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    this.nextRequestAt = this.now() + this.minRequestIntervalMs;
  }

  _cached(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    const age = this.now() - entry.fetchedAt;
    if (age <= this.cacheTtlMs) return {...entry, cacheState: 'fresh', ageMs: age};
    if (age <= this.staleTtlMs) return {...entry, cacheState: 'stale', ageMs: age};
    this.cache.delete(key);
    return null;
  }

  async _fetchJson(pathname, params, cacheKey) {
    const cached = this._cached(cacheKey);
    // Only a fresh entry short-circuits. A stale entry is still attempted so a
    // background refresh can recover it, falling back to stale on failure.
    if (cached && cached.cacheState === 'fresh') return {data: cached.data, source: this._source(cached)};
    const run = async () => {
      await this._wait();
      const url = requestPath(pathname, params);
      let response;
      try {
        response = await this.fetchImpl(url, {
          method: 'GET',
          redirect: 'error',
          headers: {'Accept': 'application/json', ...(this.apiKey ? {'x-api-key': this.apiKey} : {})},
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        return this._staleOrThrow(cacheKey, error);
      }
      if (!response.ok) {
        const error = new MarketDataError(`Jupiter Prediction API returned HTTP ${response.status}`, {
          code: response.status === 429 ? 'MARKET_DATA_RATE_LIMITED' : 'MARKET_DATA_UPSTREAM_ERROR',
          status: response.status === 429 ? 429 : 502,
        });
        if (response.status === 429) {
          const retryAfter = Number(response.headers?.get?.('retry-after'));
          if (Number.isFinite(retryAfter) && retryAfter > 0) this.nextRequestAt = this.now() + retryAfter * 1000;
        }
        return this._staleOrThrow(cacheKey, error);
      }
      let data;
      try {
        data = await response.json();
      } catch (error) {
        return this._staleOrThrow(cacheKey, new MarketDataError('Jupiter Prediction API returned invalid JSON', {code: 'MARKET_DATA_MALFORMED', cause: error}));
      }
      const entry = {data, fetchedAt: this.now()};
      this.cache.set(cacheKey, entry);
      return {data, source: {provider: 'jupiter-prediction', kind: 'live', fetchedAt: new Date(entry.fetchedAt).toISOString(), ageMs: 0, keyless: this.keyless}};
    };
    const task = this.queue.then(run, run);
    this.queue = task.then(() => undefined, () => undefined);
    return task;
  }

  _source(entry) {
    const kind = entry.cacheState === 'stale' ? 'stale' : 'live';
    return {
      provider: 'jupiter-prediction',
      kind,
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      ageMs: entry.ageMs,
      staleAfterMs: this.cacheTtlMs,
      keyless: this.keyless,
      ...(entry.cacheState === 'stale' ? {note: 'Serving the last successful snapshot; upstream refresh failed or is rate limited.'} : {}),
    };
  }

  _staleOrThrow(cacheKey, error) {
    const entry = this.cache.get(cacheKey);
    if (entry) {
      const age = this.now() - entry.fetchedAt;
      if (age <= this.staleTtlMs) {
        this.logger?.warn?.(JSON.stringify({event: 'market_data_stale', code: error.code || error.name, ageMs: age}));
        return {data: entry.data, source: {...this._source({...entry, cacheState: 'stale', ageMs: age}), note: 'Serving the last successful snapshot; upstream refresh failed or is rate limited.', error: error.message}};
      }
    }
    if (error instanceof MarketDataError) throw error;
    throw new MarketDataError('Jupiter Prediction API is unavailable', {code: 'MARKET_DATA_UNAVAILABLE', cause: error});
  }

  async listEvents({filter = 'trending', category = null, start = 0, end = 8, includeMarkets = true} = {}) {
    const result = await this._fetchJson('/events', {
      filter, category, includeMarkets: includeMarkets ? 'true' : undefined, start, end,
    }, `events:${filter}:${category || 'all'}:${start}:${end}:${includeMarkets}`);
    const events = Array.isArray(result.data?.data) ? result.data.data : [];
    return {events, pagination: result.data?.pagination || null, source: result.source};
  }

  async getEvent(eventId) {
    const result = await this._fetchJson(`/events/${encodeURIComponent(eventId)}`, {}, `event:${eventId}`);
    return {event: result.data, source: result.source};
  }

  async getMarket(marketId) {
    if (typeof marketId !== 'string' || !marketId || marketId.length > 128) throw new MarketDataError('Invalid market id', {code: 'INVALID_MARKET_ID', status: 400});
    const result = await this._fetchJson(`/markets/${encodeURIComponent(marketId)}`, {}, `market:${marketId}`);
    const market = normalizeJupiterMarket(result.data, null, {fetchedAt: this.now(), sourceNote: 'Market detail snapshot.'});
    market.source = {...market.source, ...result.source};
    return {market, source: result.source};
  }

  async getOrderbook(marketId) {
    if (typeof marketId !== 'string' || !marketId || marketId.length > 128) throw new MarketDataError('Invalid market id', {code: 'INVALID_MARKET_ID', status: 400});
    const result = await this._fetchJson(`/orderbook/${encodeURIComponent(marketId)}`, {}, `orderbook:${marketId}`);
    const depth = normalizeDepth(result.data);
    return {orderbook: depth, source: result.source};
  }

  async getForecast(marketId) {
    if (typeof marketId !== 'string' || !marketId || marketId.length > 128) throw new MarketDataError('Invalid market id', {code: 'INVALID_MARKET_ID', status: 400});
    const result = await this._fetchJson('/forecast', {marketId}, `forecast:${marketId}`);
    const forecast = normalizeForecast(result.data, {fetchedAt: this.now()});
    if (!forecast.marketId) forecast.marketId = marketId;
    return {...forecast, source: {...forecast.source, ...result.source}};
  }

  /**
   * Select a small, liquid, unresolved set of markets, preferring markets that
   * close soon enough that a resolution can actually be observed. One market
   * per event is preferred so a single election does not fill the whole round.
   */
  async discoverMarkets({
    limit = 4,
    filter = 'trending',
    category = null,
    includeOrderbook = true,
    includeHistory = true,
    minVolumeUsd = 1_000,
    maxPerEvent = 1,
    maxDaysToClose = 5,
    preferClosingWithinDays = 2,
    financialFocus = false,
  } = {}) {
    const pageEnd = Math.max(8, Math.min(50, limit * 8));
    let listing;
    if (financialFocus && !category) {
      const results = [];
      for (const selectedCategory of ['crypto', 'finance', 'tech', 'economics']) {
        try { const result = await this.listEvents({filter, category: selectedCategory, start: 0, end: 25, includeMarkets: true}); if (result.source.kind === 'live') results.push(result); }
        catch (error) { this.logger?.warn?.(JSON.stringify({event: 'market_category_unavailable', category: selectedCategory, code: error.code || error.name})); }
      }
      if (!results.length) throw new MarketDataError('Financial market categories are unavailable');
      listing = {events: [...new Map(results.flatMap(result => result.events).map(event => [event.eventId, event])).values()], source: results[0].source};
    } else listing = await this.listEvents({filter, category, start: 0, end: pageEnd, includeMarkets: true});
    const nowMs = this.now();
    const nowSeconds = Math.floor(nowMs / 1000);
    const horizonDays = Number.isFinite(maxDaysToClose) && maxDaysToClose > 0 ? maxDaysToClose : null;
    const nearbyDays = Number.isFinite(preferClosingWithinDays) && preferClosingWithinDays > 0 ? preferClosingWithinDays : 2;
    const candidates = [];
    for (const event of listing.events) {
      if (!Array.isArray(event.markets)) continue;
      for (const market of event.markets) {
        if (!market || market.status !== 'open' || market.result) continue;
        const close = seconds(market.closeTime);
        if (!close || close <= nowSeconds + (financialFocus ? 15 * 60 : 0)) continue;
        const daysToClose = (close - nowSeconds) / 86_400;
        if (horizonDays && daysToClose > horizonDays) continue;
        const buyYes = probability(market.pricing?.buyYesPriceUsd);
        const buyNo = probability(market.pricing?.buyNoPriceUsd);
        if (buyYes === null && buyNo === null) continue;
        const implied = buyYes ?? (1 - buyNo);
        // Near-certain prices carry little forecasting information and make
        // risk sizing degenerate, so prefer contested but still liquid markets.
        if (implied < 0.08 || implied > 0.92) continue;
        const rawVolume = Number(market.pricing?.volume);
        const volume = Number.isFinite(rawVolume) && rawVolume >= 0 ? rawVolume : (microUsd(event.volumeUsd) ?? microUsd(event.volume24hr) ?? 0);
        if (volume < minVolumeUsd) continue;
        // Closer markets are more useful for a demonstrable research loop, but
        // volume still matters: a dead market resolving tonight is poor evidence.
        const urgency = 1 + 2 * (1 - Math.min(daysToClose / (horizonDays || nearbyDays), 1));
        const near = daysToClose <= nearbyDays ? 1 : 0;
        const subject = `${event.metadata?.title || ''} ${market.title || ''} ${(Array.isArray(event.tags) ? event.tags : []).join(' ')}`.toLowerCase();
        const relevance = financialFocus
          ? /\b(bitcoin|btc|ethereum|eth|solana|sol|hyperliquid|nvidia|nvda)\b/i.test(subject) ? 3
            : /\b(apple|aapl|microsoft|msft|google|alphabet|googl|amazon|amzn|tesla|tsla|fed|inflation|rates|earnings)\b/i.test(subject) ? 2 : 1
          : 0;
        candidates.push({market, event, implied, volume, daysToClose, relevance, score: volume * urgency, near, group: financialSubjectGroup(subject)});
      }
    }
    const perEvent = new Map();
    const ranked = candidates.sort((a, b) => (b.relevance - a.relevance) || (b.near - a.near) || (b.score - a.score));
    const selected = [];
    const firstPerGroup = financialFocus ? ranked.filter((candidate, index) => ranked.findIndex(other => other.group === candidate.group) === index) : [];
    const rankedForSelection = financialFocus ? [...firstPerGroup, ...ranked.filter(candidate => !firstPerGroup.includes(candidate))] : ranked;
    for (const candidate of rankedForSelection) {
      // Monitor only the bounded set the caller asked for. Selecting extra
      // candidates here multiplies orderbook calls and makes every market's
      // quote older than the 15-second executable window.
      if (selected.length >= limit) break;
      const eventKey = candidate.event?.eventId || candidate.market.eventId || candidate.market.marketId;
      const count = perEvent.get(eventKey) || 0;
      if (count >= maxPerEvent) continue;
      perEvent.set(eventKey, count + 1);
      selected.push(candidate);
    }
    const markets = [];
    let historyFetched = 0;
    for (const candidate of selected) {
      let orderbook = null;
      let orderbookSource = null;
      if (includeOrderbook) {
        try {
          const result = await this.getOrderbook(candidate.market.marketId);
          orderbook = result.orderbook;
          orderbookSource = result.source;
        } catch (error) {
          // Liquidity is optional evidence; the market remains observable without it.
          this.logger?.warn?.(JSON.stringify({event: 'market_orderbook_unavailable', code: error.code || error.name}));
        }
      }
      let history = [];
      let trend = null;
      let historySource = null;
      if (includeHistory && !financialFocus) {
        try {
          const result = await this.getForecast(candidate.market.marketId);
          history = result.history || [];
          trend = result.trend || null;
          historySource = result.source;
          historyFetched += 1;
        } catch (error) {
          // A trend is extra context, never a prerequisite for a forecast.
          this.logger?.warn?.(JSON.stringify({event: 'market_history_unavailable', code: error.code || error.name}));
        }
      }
      const normalized = normalizeJupiterMarket(candidate.market, candidate.event, {
        fetchedAt: Date.parse(listing.source?.fetchedAt) || nowMs,
        orderbook,
        sourceNote: orderbook ? 'Live market and orderbook snapshot.' : 'Live market snapshot; orderbook unavailable.',
      });
      normalized.history = history.slice(-40);
      normalized.trend = trend;
      normalized.daysToClose = round(candidate.daysToClose, 3);
      normalized.source = {
        ...normalized.source,
        ...(listing.source || {}),
        ...(orderbookSource ? {liquidityFetchedAt: orderbookSource.fetchedAt} : {}),
        ...(historySource ? {historyFetchedAt: historySource.fetchedAt} : {}),
      };
      markets.push(normalized);
    }
    if (financialFocus) {
      markets.sort((a, b) => {
        const depthA = a.liquidity?.totalUsd || 0, depthB = b.liquidity?.totalUsd || 0;
        const relevanceA = selected.find(item => item.market.marketId === a.marketId)?.relevance || 0;
        const relevanceB = selected.find(item => item.market.marketId === b.marketId)?.relevance || 0;
        return (Number(depthB > 0) - Number(depthA > 0)) || (relevanceB - relevanceA)
          || (depthB - depthA) || (b.volumeUsd - a.volumeUsd);
      });
      const varied = [];
      const groups = new Set();
      for (const candidate of markets) {
        const group = selected.find(item => item.market.marketId === candidate.marketId)?.group || 'other';
        if (groups.has(group)) continue;
        if (!(candidate.liquidity?.totalUsd > 0)) continue;
        groups.add(group);
        varied.push(candidate);
      }
      for (const candidate of markets) {
        if (varied.length >= limit) break;
        if (!varied.includes(candidate)) varied.push(candidate);
      }
      markets.splice(0, markets.length, ...varied.slice(0, limit));
      if (includeHistory) for (const market of markets) {
        try {
          const result = await this.getForecast(market.marketId);
          market.history = (result.history || []).slice(-40);
          market.trend = result.trend;
          market.source.historyFetchedAt = result.source?.fetchedAt;
          historyFetched++;
        } catch (error) {this.logger?.warn?.(JSON.stringify({event: 'market_history_unavailable', marketId: market.marketId, code: error.code || error.name}));}
      }
    }
    return {
      markets,
      pagination: listing.pagination,
      source: {
        ...listing.source,
        selected: markets.length,
        candidates: candidates.length,
        historyFetched,
        horizonDays,
        preferClosingWithinDays: nearbyDays,
        unit: 'USD',
        priceUnit: 'USD per contract',
      },
      fetchedAt: new Date(nowMs).toISOString(),
    };
  }
}
