/**
 * Shared, deterministic financial evidence for Agent Markets.
 *
 * This module never asks a language model to compute a price, a return, a
 * volatility or a probability. It fetches public market data, derives the
 * indicators in code, and returns an explicit provenance/freshness block. A
 * prediction-market probability is deliberately kept separate from the
 * underlying asset price.
 *
 * Read-only: no order is signed, built or submitted anywhere in this file.
 */

import { createHash } from 'node:crypto';
import { estimatedSlippageBps, simulatedFeeUsd } from './paper-trading.js';

export const BINANCE_BASE_URL = 'https://api.binance.com/api/v3';
export const COINBASE_EXCHANGE_BASE_URL = 'https://api.exchange.coinbase.com/products';
export const JUPITER_PRICE_BASE_URL = 'https://api.jup.ag/price/v3';

/** Initial asset coverage. Each entry needs a real Binance spot pair. */
export const FINANCIAL_ASSETS = Object.freeze([
  {
    symbol: 'BTC', name: 'Bitcoin', binanceSymbol: 'BTCUSDT',
    jupiterMint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    aliases: ['bitcoin', 'btc', 'xbt'],
  },
  {
    symbol: 'ETH', name: 'Ethereum', binanceSymbol: 'ETHUSDT',
    jupiterMint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    aliases: ['ethereum', 'ether', 'eth'],
  },
  {
    symbol: 'SOL', name: 'Solana', binanceSymbol: 'SOLUSDT',
    jupiterMint: 'So11111111111111111111111111111111111111112',
    aliases: ['solana', 'sol'],
  },
]);

export const SPOT_MAX_AGE_MS = 5 * 60_000;
export const CANDLE_MAX_AGE_MS = 2 * 60 * 60_000;
export const DEFAULT_PROPOSED_NOTIONAL_USD = 50;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const round = (value, digits = 6) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function safeText(value, max = 2_000) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) : text;
}

export function detectFinancialAsset(...values) {
  const text = ` ${values.filter(value => typeof value === 'string').join(' ').toLowerCase()} `;
  let best = null;
  for (const asset of FINANCIAL_ASSETS) {
    for (const alias of asset.aliases) {
      if (!new RegExp(`(^|[^a-z0-9])${alias}([^a-z0-9]|$)`, 'i').test(text)) continue;
      // Prefer the longest alias match so "sol" inside another word never wins.
      if (!best || alias.length > best.alias.length) best = {asset, alias};
    }
  }
  return best?.asset || null;
}

function parseNumber(raw, suffix) {
  const base = Number(String(raw).replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  const factor = suffix === 'k' || suffix === 'thousand' ? 1_000 : suffix === 'm' || suffix === 'million' ? 1_000_000 : 1;
  const value = base * factor;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Extract dollar strikes from a market title plus its rules. Dates and years
 * are not strikes: a bare 4-digit number in 1900–2100 is skipped unless it was
 * explicitly written with a currency symbol or a k/m suffix.
 */
export function extractStrikes(text) {
  const source = safeText(text, 4_000);
  const lower = source.toLowerCase();
  const matches = [...lower.matchAll(/(\$)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million)?/g)];
  const strikes = [];
  for (const match of matches) {
    const [whole, dollar, raw, suffix] = match;
    const index = match.index ?? 0;
    const value = parseNumber(raw, suffix);
    if (value === null) continue;
    const hasUnit = Boolean(dollar || suffix);
    const digits = String(raw).replace(/,/g, '');
    const afterRaw = lower.slice(index + whole.length, index + whole.length + 12);
    // A timeframe such as "1-minute" must not turn into a $1 million strike.
    if (suffix && /^[a-z]/.test(afterRaw)) continue;
    // Bare small numbers are usually durations ("24 hours"), percentages or
    // calendar dates, not strikes. A currency symbol or k/m suffix overrides.
    const before = lower.slice(Math.max(0, index - 30), index);
    const smallPrice = /(?:↓|↑)\s*$/.test(before) || /(?:price|above|below|under|over|hit|reach|touch)\s*$/.test(before);
    if (!hasUnit && ((value < 100 && !smallPrice) || (value >= 1900 && value <= 2100 && /^\d{4}$/.test(digits)))) continue;
    if (!hasUnit && /^\s*(%|hours?|hrs?|days?|weeks?|months?|years?|minutes?|mins?|tweets?|points?|th\b|st\b|nd\b|rd\b)/.test(afterRaw)) continue;
    // A range like "between 80,000 and 90,000" is one strike pair.
    const after = lower.slice(index + whole.length, index + whole.length + 24);
    let direction = 'unspecified';
    if (/(↓|below|under|less than|<|at most|at or below|dip(?:s|ped)? to|drop(?:s|ped)? (?:to|below)|fall(?:s)? (?:to|below)|touch(?:es|ed)? (?:down|below))/.test(before)) direction = 'below';
    else if (/(↑|above|over|greater than|>|at least|at or above|rise(?:s)? to|rally(?:s)? to|hit(?:s)?|reach(?:es|ed)?|touch(?:es|ed)?)/.test(before)) direction = 'above';
    else if (/^(?:\s*(?:or|and))?\s*(?:above|higher|or more)/.test(after)) direction = 'above';
    else if (/^(?:\s*(?:or|and))?\s*(?:below|lower|or less)/.test(after)) direction = 'below';
    strikes.push({value, direction, raw: safeText(whole.trim(), 40), index});
  }
  // Range form: "between X and Y", "X-Y".
  const range = lower.match(/between\s+\$?([\d,.]+)\s*(k|m)?\s*(?:and|to|-|–)\s*\$?([\d,.]+)\s*(k|m)?/);
  if (range) {
    const low = parseNumber(range[1], range[2]);
    const high = parseNumber(range[3], range[4]);
    if (low && high && high > low) {
      return {kind: 'range', low, high, direction: 'range', strikes: [{value: low, direction: 'range_low'}, {value: high, direction: 'range_high'}], raw: safeText(range[0], 80)};
    }
  }
  // De-duplicate without losing the first observed direction.
  const unique = [];
  const seen = new Set();
  for (const strike of strikes) {
    const key = `${strike.value}:${strike.direction}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(strike);
  }
  return {kind: unique.length > 1 ? 'multiple' : unique.length === 1 ? 'single' : 'none', strikes: unique.slice(0, 6)};
}

export function detectPathDependence(text) {
  const lower = safeText(text, 4_000).toLowerCase();
  const action = /\b(hit|touch|reach|dip|rally|trade at|rise to|drop to|fall to|drive up|drive down)\b/.test(lower);
  const atAnyTime = /(at any (?:time|point)|any ?time|intraday|ever (?:hit|reach|touch|trade|dip|rise)|during (?:the )?(?:year|month|week|period))/.test(lower);
  const terminal = new RegExp(`(?:price (?:on|at|by)|close (?:on|at|price)|settle(?:s|d)? (?:on|at)|at (?:the )?close|on\\s+(?:${MONTHS.join('|')})\\s+\\d{1,2}|terminal|end of (?:the )?(?:day|week|month|year))`).test(lower);
  // "What price will Bitcoin hit in 2026?" is path dependent; "Bitcoin price
  // on December 9?" is terminal even though both name a date. An explicit
  // touch/hit/reach action wins over a date, because it asks about the path.
  const path = atAnyTime || action;
  return {pathDependent: path, evidence: {path, terminal: terminal && !action}};
}

export function resolutionTimezone(text) {
  const lower = safeText(text, 4_000).toLowerCase();
  if (/\b(et|est|edt|eastern)\b/.test(lower)) return 'America/New_York';
  if (/\b(pt|pst|pdt|pacific)\b/.test(lower)) return 'America/Los_Angeles';
  if (/\b(ct|cst|cdt|central)\b/.test(lower)) return 'America/Chicago';
  if (/\b(utc|gmt)\b/.test(lower)) return 'UTC';
  return 'UTC';
}

function parseYearWindow(text, now) {
  const lower = safeText(text, 4_000).toLowerCase();
  const year = lower.match(/\b(20\d{2})\b/);
  if (!year) return null;
  const parsed = Number(year[1]);
  if (parsed < new Date(now).getUTCFullYear() - 1 || parsed > new Date(now).getUTCFullYear() + 5) return null;
  return Date.UTC(parsed, 0, 1);
}

export function computeTemporal(market, {now = Date.now(), text = ''} = {}) {
  const closeMs = Number.isFinite(market?.closeTime) ? market.closeTime * 1000 : Number.isFinite(market?.resolveAt) ? Number(market.resolveAt) : null;
  const openMs = Number.isFinite(market?.openTime) ? market.openTime * 1000 : null;
  const windowStart = openMs ?? parseYearWindow(text, now);
  const expiresAt = closeMs ? new Date(closeMs).toISOString() : null;
  const hoursRemaining = closeMs === null ? null : round((closeMs - now) / 3_600_000, 2);
  const daysRemaining = hoursRemaining === null ? null : round(hoursRemaining / 24, 2);
  const expired = closeMs !== null && closeMs <= now;
  const expiryYear = closeMs === null ? null : new Date(closeMs).getUTCFullYear();
  const currentUtc = new Date(now).toISOString();
  return {
    currentUtc,
    openedAt: windowStart ? new Date(windowStart).toISOString() : null,
    windowBasis: openMs ? 'market_open_time' : windowStart ? 'year_in_question' : 'unknown',
    expiresAt,
    expiryYear,
    resolutionTimezone: resolutionTimezone(`${text} ${market?.rules?.join(' ') || ''}`),
    hoursRemaining,
    daysRemaining,
    expired,
    // An explicit sentence the model can quote, because calendar reasoning by
    // small models is otherwise unreliable.
    calendarNote: closeMs === null
      ? `The current UTC timestamp is ${currentUtc}; no expiry timestamp was supplied.`
      : `The current UTC timestamp is ${currentUtc}. This market expires at ${expiresAt} in calendar year ${expiryYear}. There are ${hoursRemaining} hours (${daysRemaining} days) remaining; do not assume a full year is left.`,
    observationWindow: windowStart && closeMs ? {start: new Date(windowStart).toISOString(), end: expiresAt} : null,
  };
}

export function normalCdf(value) {
  if (!Number.isFinite(value)) return null;
  // Abramowitz & Stegun 7.1.26; |error| < 1.5e-7.
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function realizedVolatility(closes, periodsPerYear) {
  if (!Array.isArray(closes) || closes.length < 3) return null;
  const returns = [];
  for (let i = 1; i < closes.length; i++) {
    const previous = Number(closes[i - 1]);
    const current = Number(closes[i]);
    if (!Number.isFinite(previous) || !Number.isFinite(current) || previous <= 0 || current <= 0) continue;
    returns.push(Math.log(current / previous));
  }
  if (returns.length < 2) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  return round(Math.sqrt(variance) * Math.sqrt(periodsPerYear), 6);
}

function changePct(current, previous) {
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  return round(((now - before) / before) * 100, 4);
}

function closeAtOrBefore(candles, timestampMs) {
  if (!Array.isArray(candles)) return null;
  let candidate = null;
  for (const candle of candles) {
    if (candle.t <= timestampMs) candidate = candle;
    else break;
  }
  return candidate;
}

function quantForStrike({spot, strike, volatility, hoursRemaining, pathDependent, alreadyTriggered}) {
  const t = Number(hoursRemaining) / (24 * 365);
  const sigma = Number(volatility);
  if (!Number.isFinite(spot) || spot <= 0 || !Number.isFinite(strike) || strike <= 0 || !Number.isFinite(sigma) || sigma <= 0 || !Number.isFinite(t) || t <= 0) {
    return null;
  }
  const sqrtT = Math.sqrt(t);
  const d = (Math.log(spot / strike) - 0.5 * sigma * sigma * t) / (sigma * sqrtT);
  const above = normalCdf(d);
  const below = 1 - above;
  let probabilityYes;
  let model;
  if (pathDependent) {
    if (alreadyTriggered) probabilityYes = 1;
    else {
      const barrier = 2 * normalCdf(-Math.abs(Math.log(strike / spot)) / (sigma * sqrtT));
      probabilityYes = Math.min(1, Math.max(0, barrier));
    }
    model = 'lognormal-barrier-approx-zero-drift';
  } else {
    probabilityYes = strike >= spot ? above : below;
    model = 'lognormal-terminal-zero-drift';
  }
  return {
    model,
    probabilityYes: round(Math.min(0.999, Math.max(0.001, probabilityYes)), 4),
    sigmaAnnualized: round(sigma, 4),
    yearsToExpiry: round(t, 6),
    zScore: round(Math.log(spot / strike) / (sigma * sqrtT), 4),
    distanceInSigma: round(Math.abs(Math.log(strike / spot)) / (sigma * sqrtT), 4),
    note: 'Deterministic reference model from realized volatility and zero drift; not a promise and not the market price.',
  };
}

export function buildQuantBlock({spot, strikes, volatility, hoursRemaining, pathDependent, alreadyTriggeredByStrike}) {
  if (!Number.isFinite(spot) || spot <= 0) return {available: false, reason: 'no_spot'};
  if (!Number.isFinite(volatility) || volatility <= 0) return {available: false, reason: 'no_realized_volatility'};
  if (!Number.isFinite(hoursRemaining) || hoursRemaining <= 0) return {available: false, reason: 'expired'};
  const byStrike = [];
  for (const strike of strikes || []) {
    const triggered = Boolean(alreadyTriggeredByStrike?.[String(strike.value)]);
    const quant = quantForStrike({spot, strike: strike.value, volatility, hoursRemaining, pathDependent, alreadyTriggered: triggered});
    if (quant) byStrike.push({strike: strike.value, direction: strike.direction, alreadyTriggered: triggered, ...quant});
  }
  return {available: byStrike.length > 0, strikeModels: byStrike};
}

export function estimateExecutionCost({notionalUsd = DEFAULT_PROPOSED_NOTIONAL_USD, price, liquidityUsd}) {
  const notional = Number(notionalUsd);
  const fill = Number(price);
  if (!Number.isFinite(notional) || notional <= 0 || !Number.isFinite(fill) || fill <= 0) return null;
  const feeUsd = simulatedFeeUsd(notional, fill);
  const contracts = notional / fill;
  return {
    notionalUsd: round(notional, 2),
    feeUsd: round(feeUsd, 4),
    totalCostUsd: round(notional + feeUsd, 4),
    effectiveProbabilityCost: round((notional + feeUsd) / contracts, 6),
  };
}

/** Real orderbook evidence for both sides, with executable asks and costs. */
export function buildMicrostructure(market, {notionalUsd = DEFAULT_PROPOSED_NOTIONAL_USD, now = Date.now()} = {}) {
  const prices = market?.prices || {};
  const impliedYes = Number.isFinite(market?.impliedYes) ? market.impliedYes : null;
  const yesBid = Number.isFinite(prices.sellYes) ? prices.sellYes : null;
  const yesAsk = Number.isFinite(prices.buyYes) ? prices.buyYes : null;
  const noBid = Number.isFinite(prices.sellNo) ? prices.sellNo : null;
  const noAsk = Number.isFinite(prices.buyNo) ? prices.buyNo : null;
  const spreadFor = (bid, ask) => {
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || ask <= bid) return {absolute: null, percent: null, bps: null, mid: null};
    const mid = (bid + ask) / 2;
    return {absolute: round(ask - bid, 6), percent: round(((ask - bid) / mid) * 100, 4), bps: round(((ask - bid) / mid) * 10_000, 2), mid: round(mid, 6)};
  };
  const depth = market?.orderbook || null;
  const side = ({bid, ask, depthSide, liquidityUsd}) => {
    const spread = spreadFor(bid, ask);
    if (!Number.isFinite(ask) || ask <= 0) return {bid, ask, spread, executable: false};
    const slippageBps = estimatedSlippageBps({referencePrice: ask, oppositePrice: bid, liquidityUsd, notionalUsd});
    const executionPrice = Math.min(0.995, ask * (1 + slippageBps / 10_000));
    const cost = estimateExecutionCost({notionalUsd, price: executionPrice, liquidityUsd});
    return {
      bid,
      ask,
      executablePrice: round(executionPrice, 6),
      spread,
      slippageBps,
      slippageUsd: round(notionalUsd * slippageBps / 10_000, 4),
      feeUsd: cost?.feeUsd ?? null,
      effectiveProbabilityCost: cost?.effectiveProbabilityCost ?? null,
      depthUsd: depthSide?.usd ?? null,
      depthContracts: depthSide?.contracts ?? null,
      depthLevels: depthSide?.levels ?? null,
      liquidityUsd: round(liquidityUsd, 2),
      executable: true,
    };
  };
  return {
    impliedYes,
    impliedNo: impliedYes === null ? null : round(1 - impliedYes, 6),
    bidAsk: {
      yes: {bid: yesBid, ask: yesAsk, ...spreadFor(yesBid, yesAsk)},
      no: {bid: noBid, ask: noAsk, ...spreadFor(noBid, noAsk)},
    },
    yes: side({bid: yesBid, ask: yesAsk, depthSide: depth?.yes, liquidityUsd: market?.liquidity?.yesUsd ?? market?.liquidity?.totalUsd}),
    no: side({bid: noBid, ask: noAsk, depthSide: depth?.no, liquidityUsd: market?.liquidity?.noUsd ?? market?.liquidity?.totalUsd}),
    volumeUsd: Number.isFinite(market?.volumeUsd) ? market.volumeUsd : null,
    liquidityUsd: Number.isFinite(market?.liquidity?.totalUsd) ? market.liquidity.totalUsd : null,
    proposedNotionalUsd: round(notionalUsd, 2),
    provenance: {
      provider: market?.source?.provider || 'jupiter-prediction',
      endpoint: market?.source?.endpoint || null,
      fetchedAt: market?.source?.fetchedAt || null,
      liquidityFetchedAt: market?.source?.liquidityFetchedAt || null,
      ageMs: market?.source?.fetchedAt ? now - Date.parse(market.source.fetchedAt) : null,
    },
  };
}

/** Net edge in probability units after executable price, spread and costs. */
export function netEdgeAfterCosts({probabilityYes, side, microstructure}) {
  const p = Number(probabilityYes);
  if (!Number.isFinite(p)) return null;
  const quote = side === 'no' ? microstructure?.no : microstructure?.yes;
  if (!quote?.executable) return null;
  const sideProbability = side === 'no' ? 1 - p : p;
  const grossEdge = sideProbability - quote.ask;
  const netEdge = sideProbability - quote.effectiveProbabilityCost;
  return {
    side,
    sideProbability: round(sideProbability, 6),
    grossEdge: round(grossEdge, 6),
    netEdge: round(netEdge, 6),
    executablePrice: quote.ask,
    effectiveProbabilityCost: quote.effectiveProbabilityCost,
    slippageBps: quote.slippageBps,
    feeUsd: quote.feeUsd,
    costsConsumeEdge: grossEdge >= 0 && netEdge < 0,
  };
}

async function boundedJson(response, limit = 512 * 1024) {
  if (!response?.ok) throw new Error(`HTTP ${response?.status ?? 'unknown'}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > limit) throw new Error('response exceeds size limit');
  return JSON.parse(new TextDecoder().decode(bytes));
}

function binanceCandle(row) {
  if (!Array.isArray(row) || row.length < 6) return null;
  const t = Number(row[0]);
  const open = Number(row[1]);
  const high = Number(row[2]);
  const low = Number(row[3]);
  const close = Number(row[4]);
  const volume = Number(row[5]);
  if (![t, open, high, low, close, volume].every(Number.isFinite)) return null;
  return {t, o: open, h: high, l: low, c: close, v: volume};
}

function coinbaseCandle(row) {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [seconds, low, high, open, close, volume] = row.map(Number);
  if (![seconds, low, high, open, close, volume].every(Number.isFinite) || seconds <= 0 || close <= 0) return null;
  return {t: seconds * 1000, o: open, h: high, l: low, c: close, v: volume};
}

async function fetchCoinbase({asset, fetchImpl, now, timeoutMs}) {
  const product = `${asset.symbol}-USD`;
  const base = `${COINBASE_EXCHANGE_BASE_URL}/${product}`;
  const fetcher = async path => boundedJson(await fetchImpl(`${base}${path}`, {
    headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(timeoutMs),
  }));
  const [ticker, stats, hourly, daily] = await Promise.all([
    fetcher('/ticker'), fetcher('/stats'),
    fetcher('/candles?granularity=3600'), fetcher('/candles?granularity=86400'),
  ]);
  const spot = Number(ticker?.price);
  if (!Number.isFinite(spot) || spot <= 0) throw new Error('Coinbase ticker returned no usable spot price');
  const quoteTime = Date.parse(ticker?.time || '');
  const at = now();
  if (!Number.isFinite(quoteTime) || quoteTime > at + 60_000 || at - quoteTime > SPOT_MAX_AGE_MS) {
    throw new Error('Coinbase ticker is stale or has no timestamp');
  }
  const normalize = (rows, limit) => {
    if (!Array.isArray(rows)) throw new Error('Coinbase returned invalid candles');
    return rows.map(coinbaseCandle).filter(Boolean).sort((a, b) => a.t - b.t).slice(-limit);
  };
  const candlesHourly = normalize(hourly, 200);
  const candlesDaily = normalize(daily, 60);
  if (candlesDaily.length < 3 || candlesHourly.length < 2) throw new Error('Coinbase returned too few candles');
  const high24 = Number(stats?.high), low24 = Number(stats?.low), volume24 = Number(stats?.volume);
  return {
    provider: 'coinbase-exchange-spot', endpoint: `${base}/ticker`,
    fetchedAt: new Date(quoteTime).toISOString(), keyless: true, spot: round(spot, 8),
    candles: {hourly: candlesHourly, daily: candlesDaily},
    changes: {
      h1: changePct(spot, closeAtOrBefore(candlesHourly, at - 3_600_000)?.c),
      h24: changePct(spot, closeAtOrBefore(candlesHourly, at - 86_400_000)?.c) ?? changePct(spot, Number(stats?.open)),
      d7: changePct(spot, closeAtOrBefore(candlesDaily, at - 7 * 86_400_000)?.c),
      d30: changePct(spot, closeAtOrBefore(candlesDaily, at - 30 * 86_400_000)?.c),
    },
    volume: {base24h: Number.isFinite(volume24) ? round(volume24, 4) : null, quote24hUsd: null},
    highsLows: {
      h24: {high: Number.isFinite(high24) ? round(high24, 8) : null, low: Number.isFinite(low24) ? round(low24, 8) : null},
      d7: candleHighLow(candlesDaily.slice(-7)), d30: candleHighLow(candlesDaily.slice(-30)),
    },
    volatility: {
      h24Annualized: realizedVolatility(candlesHourly.slice(-25).map(c => c.c), 24 * 365),
      d7Annualized: realizedVolatility(candlesHourly.slice(-24 * 7).map(c => c.c), 24 * 365),
      d30Annualized: realizedVolatility(candlesDaily.slice(-31).map(c => c.c), 365),
      method: 'close-to-close log returns, annualized',
    },
    candleCounts: {hourly: candlesHourly.length, daily: candlesDaily.length},
  };
}

async function fetchBinance({asset, fetchImpl, now, timeoutMs, logger}) {
  const symbol = asset.binanceSymbol;
  const headers = {Accept: 'application/json'};
  const fetcher = async path => {
    const response = await fetchImpl(`${BINANCE_BASE_URL}${path}`, {headers, signal: AbortSignal.timeout(timeoutMs)});
    return boundedJson(response);
  };
  const [ticker, hourly, daily] = await Promise.all([
    fetcher(`/ticker/24hr?symbol=${symbol}`),
    fetcher(`/klines?symbol=${symbol}&interval=1h&limit=200`),
    fetcher(`/klines?symbol=${symbol}&interval=1d&limit=60`),
  ]);
  const spot = Number(ticker?.lastPrice);
  if (!Number.isFinite(spot) || spot <= 0) throw new Error('Binance ticker returned no usable spot price');
  const candlesHourly = hourly.map(binanceCandle).filter(Boolean).slice(-200);
  const candlesDaily = daily.map(binanceCandle).filter(Boolean).slice(-60);
  if (candlesDaily.length < 3) throw new Error('Binance returned too few daily candles');
  const dailyCloses = candlesDaily.map(candle => candle.c);
  const hourlyCloses = candlesHourly.map(candle => candle.c);
  const at = now();
  const high24 = Number(ticker.highPrice);
  const low24 = Number(ticker.lowPrice);
  const volume24 = Number(ticker.volume);
  const quoteVolume24 = Number(ticker.quoteVolume);
  return {
    provider: 'binance-spot',
    endpoint: `${BINANCE_BASE_URL}/ticker/24hr?symbol=${symbol}`,
    fetchedAt: new Date(at).toISOString(),
    keyless: true,
    spot: round(spot, 8),
    candles: {hourly: candlesHourly, daily: candlesDaily},
    changes: {
      h1: changePct(spot, closeAtOrBefore(candlesHourly, at - 3_600_000)?.c),
      h24: changePct(spot, closeAtOrBefore(candlesHourly, at - 86_400_000)?.c) ?? changePct(spot, Number(ticker.openPrice)),
      d7: changePct(spot, closeAtOrBefore(candlesDaily, at - 7 * 86_400_000)?.c),
      d30: changePct(spot, closeAtOrBefore(candlesDaily, at - 30 * 86_400_000)?.c),
    },
    volume: {base24h: Number.isFinite(volume24) ? round(volume24, 4) : null, quote24hUsd: Number.isFinite(quoteVolume24) ? round(quoteVolume24, 2) : null},
    highsLows: {
      h24: {high: Number.isFinite(high24) ? round(high24, 8) : null, low: Number.isFinite(low24) ? round(low24, 8) : null},
      d7: candleHighLow(candlesDaily.slice(-7)),
      d30: candleHighLow(candlesDaily.slice(-30)),
    },
    volatility: {
      h24Annualized: realizedVolatility(hourlyCloses.slice(-25), 24 * 365),
      d7Annualized: realizedVolatility(hourlyCloses.slice(-24 * 7), 24 * 365),
      d30Annualized: realizedVolatility(dailyCloses.slice(-31), 365),
      method: 'close-to-close log returns, annualized',
    },
    candleCounts: {hourly: candlesHourly.length, daily: candlesDaily.length},
  };
}

function candleHighLow(candles) {
  if (!Array.isArray(candles) || !candles.length) return {high: null, low: null};
  return {high: round(Math.max(...candles.map(candle => candle.h)), 8), low: round(Math.min(...candles.map(candle => candle.l)), 8)};
}

async function fetchJupiterFallback({asset, fetchImpl, now, timeoutMs}) {
  const response = await fetchImpl(`${JUPITER_PRICE_BASE_URL}?ids=${asset.jupiterMint}`, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await boundedJson(response, 128 * 1024);
  const quote = data?.[asset.jupiterMint];
  const spot = Number(quote?.usdPrice);
  if (!Number.isFinite(spot) || spot <= 0) throw new Error('Jupiter returned no usable spot price');
  const change24 = Number(quote.priceChange24h);
  return {
    provider: 'jupiter-price-api',
    endpoint: `${JUPITER_PRICE_BASE_URL}?ids=${asset.jupiterMint}`,
    fetchedAt: new Date(now()).toISOString(),
    keyless: true,
    spot: round(spot, 8),
    candles: {hourly: [], daily: []},
    changes: {h1: null, h24: Number.isFinite(change24) ? round(change24, 4) : null, d7: null, d30: null},
    volume: {base24h: null, quote24hUsd: null},
    highsLows: {h24: {high: null, low: null}, d7: {high: null, low: null}, d30: {high: null, low: null}},
    volatility: {h24Annualized: null, d7Annualized: null, d30Annualized: null, method: 'unavailable in fallback feed'},
    candleCounts: {hourly: 0, daily: 0},
    degraded: true,
  };
}

function strikeDistance(spot, strike) {
  const delta = strike.value - spot;
  return {
    value: strike.value,
    direction: strike.direction,
    distanceUsd: round(delta, 8),
    distancePct: round((delta / spot) * 100, 4),
    relative: Math.abs(delta) < 1e-9 ? 'at' : delta > 0 ? 'above_spot' : 'below_spot',
  };
}

function pathTriggered({dailyCandles, hourlyCandles, strikes, windowStart, now}) {
  const triggered = {};
  const rows = [...(dailyCandles || []), ...(hourlyCandles || [])]
    .filter(candle => candle.t >= (windowStart ?? 0) && candle.t <= now)
    .sort((a, b) => a.t - b.t);
  if (!rows.length) return triggered;
  for (const strike of strikes || []) {
    for (const candle of rows) {
      const hit = strike.direction === 'below'
        ? candle.l <= strike.value
        : strike.direction === 'above'
          ? candle.h >= strike.value
          : false;
      if (hit) {
        triggered[String(strike.value)] = new Date(candle.t).toISOString();
        break;
      }
    }
  }
  return triggered;
}

function evidenceHash(evidence) {
  return createHash('sha256').update(stableStringify(evidence)).digest('hex');
}

/** Compact, reproducible snapshot that is safe to store with a decision. */
export function compactEvidence(evidence) {
  if (!evidence) return null;
  return {
    evidenceId: evidence.evidenceId,
    asset: evidence.asset ? {symbol: evidence.asset.symbol, name: evidence.asset.name} : null,
    required: evidence.required,
    available: evidence.available,
    complete: evidence.complete,
    fetchedAt: evidence.fetchedAt,
    reason: evidence.reason || null,
    spot: evidence.spot,
    changes: evidence.changes,
    volume: evidence.volume,
    volatility: evidence.volatility,
    highsLows: evidence.highsLows,
    candles: evidence.candles ? {
      hourly: (evidence.candles.hourly || []).slice(-48),
      daily: (evidence.candles.daily || []).slice(-30),
    } : null,
    strike: evidence.strike,
    quant: evidence.quant,
    temporal: evidence.temporal,
    pathDependent: evidence.pathDependent,
    microstructure: evidence.microstructure,
    source: evidence.source,
    news: evidence.news || null,
    freshness: evidence.freshness,
  };
}

/**
 * Collect one asset's evidence. Binance spot/klines are the primary reference
 * (including for markets that resolve against Binance candles); Jupiter price
 * is a degraded fallback that never invents candles or volatility.
 */
export async function fetchAssetFinancials({asset, now = () => Date.now(), fetchImpl = globalThis.fetch, timeoutMs = 10_000, logger = console} = {}) {
  if (!asset) return {data: null, reason: 'no_asset'};
  try {
    return {data: await fetchBinance({asset, fetchImpl, now, timeoutMs, logger}), reason: null};
  } catch (error) {
    logger?.warn?.(JSON.stringify({event: 'market_evidence_binance_failed', asset: asset.symbol, code: error.code || error.name}));
    try {
      return {data: await fetchCoinbase({asset, fetchImpl, now, timeoutMs}), reason: 'binance_unavailable_coinbase_fallback'};
    } catch (coinbaseError) {
      logger?.warn?.(JSON.stringify({event: 'market_evidence_coinbase_failed', asset: asset.symbol, code: coinbaseError.code || coinbaseError.name}));
      try {
        return {data: await fetchJupiterFallback({asset, fetchImpl, now, timeoutMs}), reason: 'historical_feeds_unavailable_jupiter_fallback'};
      } catch (fallbackError) {
        return {data: null, reason: `financial_data_unavailable:${fallbackError.message || fallbackError.name}`};
      }
    }
  }
}

/**
 * Build one market's evidence from an already-fetched asset snapshot. Kept
 * separate so a round fetches Binance once per asset, not once per market.
 */
export function buildMarketEvidence({
  market,
  asset,
  data = null,
  reason = null,
  news = null,
  now = () => Date.now(),
  proposedNotionalUsd = DEFAULT_PROPOSED_NOTIONAL_USD,
} = {}) {
  const text = [market?.question, market?.eventTitle, market?.rules?.join(' ')].filter(Boolean).join(' ');
  const temporal = computeTemporal(market, {now: now(), text});
  const path = detectPathDependence(text);
  // Contract titles identify the traded threshold. Rules contain calendar
  // dates and candle durations that must not override a title strike.
  const titleStrikes = extractStrikes(market?.question || market?.eventTitle || '');
  const parsed = titleStrikes.kind === 'none' ? extractStrikes(text) : titleStrikes;
  const at = now();
  const fetchedAt = data?.fetchedAt || null;
  const ageMs = fetchedAt ? at - Date.parse(fetchedAt) : null;
  const stale = ageMs === null ? true : ageMs > SPOT_MAX_AGE_MS;
  const strikes = parsed.strikes || [];
  const spot = data?.spot ?? null;
  const distance = Number.isFinite(spot) ? strikes.map(strike => strikeDistance(spot, strike)) : [];
  const primary = distance.length
    ? distance.reduce((best, item) => Math.abs(item.distanceUsd) < Math.abs(best.distanceUsd) ? item : best)
    : null;
  const volatility = data?.volatility?.d30Annualized ?? data?.volatility?.d7Annualized ?? data?.volatility?.h24Annualized ?? null;
  const windowStartMs = temporal.observationWindow?.start ? Date.parse(temporal.observationWindow.start) : null;
  // Coinbase candles support historical analysis but cannot prove a contract
  // whose resolution rules explicitly require Binance candles has triggered.
  const resolutionVenueMatches = data?.provider === 'binance-spot' || !/binance/i.test(market?.rules?.join(' ') || '');
  const triggered = path.pathDependent && resolutionVenueMatches ? pathTriggered({dailyCandles: data?.candles?.daily, hourlyCandles: data?.candles?.hourly, strikes, windowStart: Number.isFinite(windowStartMs) ? windowStartMs : null, now: at}) : {};
  const alreadyTriggeredByStrike = Object.fromEntries(Object.entries(triggered).map(([key, value]) => [key, Boolean(value)]));
  const quant = Number.isFinite(spot) && strikes.length
    ? buildQuantBlock({
      spot,
      strikes: distance.map(item => ({value: item.value, direction: item.direction})),
      volatility,
      hoursRemaining: temporal.hoursRemaining,
      pathDependent: path.pathDependent,
      alreadyTriggeredByStrike,
    })
    : {available: false, reason: 'no_spot_or_strike'};
  const microstructure = buildMicrostructure(market, {notionalUsd: proposedNotionalUsd, now: at});
  const basis = {
    evidenceId: null,
    asset: asset ? {symbol: asset.symbol, name: asset.name, binanceSymbol: asset.binanceSymbol} : null,
    required: Boolean(asset),
    available: Boolean(asset && data && !stale && !temporal.expired),
    complete: Boolean(asset && data && !stale && !temporal.expired && Number.isFinite(spot) && strikes.length > 0 && data?.candles?.daily?.length >= 3),
    fetchedAt,
    reason: asset
      ? temporal.expired ? 'market_expired' : reason || (stale ? 'spot_price_stale' : null)
      : 'not_a_financial_asset_market',
    spot: data ? {
      priceUsd: spot,
      provider: data.provider,
      fetchedAt,
      stale,
      ageMs,
      blockId: null,
    } : null,
    changes: data?.changes || {h1: null, h24: null, d7: null, d30: null},
    volume: data?.volume || null,
    volatility: data?.volatility || null,
    highsLows: data?.highsLows || null,
    candles: data?.candles || {hourly: [], daily: []},
    candleCounts: data?.candleCounts || {hourly: 0, daily: 0},
    strike: {
      parsed: parsed.kind,
      primary,
      thresholds: distance,
      note: primary ? 'Distance is strike minus spot; positive means the strike is above spot.' : 'No dollar strike was detected in the market wording.',
    },
    quant,
    temporal,
    pathDependent: {
      isPathDependent: path.pathDependent,
      evidence: path.evidence,
      alreadyTriggered: Object.keys(triggered).length > 0,
      triggeredAtByStrike: triggered,
      observationWindow: temporal.observationWindow,
      // The threshold check only covers the candles that were actually
      // fetched; a touch before that window cannot be ruled out.
      candleCoverage: {
        dailyDays: data?.candles?.daily?.length || 0,
        hourlyHours: data?.candles?.hourly?.length || 0,
        note: resolutionVenueMatches ? 'Already-triggered is checked only within the fetched candle window.' : 'Historical candles are from a different venue; they cannot prove a Binance-resolved threshold was touched.',
      },
    },
    microstructure,
    news,
    source: data ? {
      provider: data.provider,
      endpoint: data.endpoint,
      fetchedAt,
      kind: stale ? 'stale' : 'live',
      keyless: true,
      degraded: Boolean(data.degraded || (data.provider !== 'binance-spot' && /binance/i.test(market?.rules?.join(' ') || ''))),
      candleProvider: data.provider === 'binance-spot' ? 'binance-klines' : data.provider === 'coinbase-exchange-spot' ? 'coinbase-exchange-candles' : null,
    } : {provider: asset ? 'unavailable' : 'not_required', kind: 'unavailable', fetchedAt: null},
    freshness: {ageMs, stale, maxAgeMs: SPOT_MAX_AGE_MS, candleCounts: data?.candleCounts || {hourly: 0, daily: 0}},
  };
  basis.evidenceId = evidenceHash(basis);
  return basis;
}

/** Convenience wrapper that fetches (or reuses) one asset snapshot first. */
export async function collectAssetEvidence(options = {}) {
  const {asset, now = () => Date.now(), fetchImpl = globalThis.fetch, timeoutMs = 10_000, logger = console} = options;
  const financials = await fetchAssetFinancials({asset, now, fetchImpl, timeoutMs, logger});
  return buildMarketEvidence({...options, data: financials.data, reason: financials.reason});
}

/**
 * Per-round collector. Fetches one snapshot per asset, shares it across all
 * three agents, caches briefly, and never lets a provider failure throw into
 * the research loop.
 */
export class MarketEvidenceCollector {
  constructor({fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 10_000, cacheTtlMs = 60_000, logger = console, registry = FINANCIAL_ASSETS} = {}) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.cacheTtlMs = cacheTtlMs;
    this.logger = logger;
    this.registry = registry;
    this.cache = new Map();
  }

  detect(market) {
    return detectFinancialAsset(market?.question, market?.eventTitle, market?.rules?.join(' '), market?.eventTitle);
  }

  /** Cached raw asset snapshot: one Binance call per asset per round/TTL. */
  async financialsFor(asset) {
    if (!asset) return {data: null, reason: 'no_asset'};
    const key = `asset:${asset.symbol}`;
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.at < this.cacheTtlMs) return cached.value;
    const value = await fetchAssetFinancials({asset, now: this.now, fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs, logger: this.logger});
    this.cache.set(key, {at: this.now(), value});
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value);
    return value;
  }

  async collect({market, news = null, proposedNotionalUsd = DEFAULT_PROPOSED_NOTIONAL_USD} = {}) {
    const asset = this.detect(market);
    const financials = await this.financialsFor(asset);
    return buildMarketEvidence({
      market, asset, data: financials.data, reason: financials.reason, news,
      now: this.now, proposedNotionalUsd,
    });
  }

  async collectForMarkets(markets, {newsFor = null, proposedNotionalUsd = DEFAULT_PROPOSED_NOTIONAL_USD} = {}) {
    const byMarket = new Map();
    const groups = new Map();
    for (const market of markets || []) {
      const asset = this.detect(market);
      const key = asset?.symbol || 'none';
      if (!groups.has(key)) groups.set(key, {asset, markets: []});
      groups.get(key).markets.push(market);
    }
    // Fetch each unique asset once, concurrently; all agents and all markets
    // for that asset share the same factual snapshot.
    await Promise.all([...groups.values()].map(async group => {
      try {
        group.financials = await this.financialsFor(group.asset);
      } catch (error) {
        this.logger?.warn?.(JSON.stringify({event: 'market_evidence_asset_failed', asset: group.asset?.symbol || 'none', code: error.code || error.name}));
        group.financials = {data: null, reason: `financial_data_unavailable:${error.message || error.name}`};
      }
    }));
    for (const group of groups.values()) {
      for (const market of group.markets) {
        const news = newsFor ? newsFor(market) : null;
        try {
          byMarket.set(market.marketId, buildMarketEvidence({
            market, asset: group.asset, data: group.financials?.data || null,
            reason: group.financials?.reason || null, news, now: this.now, proposedNotionalUsd,
          }));
        } catch (error) {
          byMarket.set(market.marketId, {
            evidenceId: null,
            required: Boolean(group.asset),
            available: false,
            complete: false,
            reason: `evidence_collection_failed:${error.message || error.name}`,
          });
        }
      }
    }
    return byMarket;
  }
}
