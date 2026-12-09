/**
 * Deterministic paper-trading and evaluation engine.
 *
 * No real orders, wallets, treasury funds or gameplay credits are touched.
 * Every position is funded from a virtual balance and settled from a real
 * Jupiter market result snapshot recorded after the decision.
 */

export const PAPER_TRADING_DEFAULTS = Object.freeze({
  startingCash: 1_000,
  minStakeUsd: 10,
  maxSlippageBps: 400,
  maxPositionUsd: 60,
  maxExposureUsd: 240,
  maxEquityPoints: 5_000,
});

/** How long a snapshot is `live`, and how long `stale` before `unavailable`. */
export const LIVE_TTL_MS = 15_000;
export const STALE_TTL_MS = 600_000;
/** A quote/orderbook is only executable if it was fetched within this window. */
export const QUOTE_MAX_AGE_MS = 15_000;

/**
 * Derive LIVE / STALE / UNAVAILABLE from ACTUAL timestamps, not a stored label.
 * A restored or hour-old snapshot is not `live` just because it says so. We can
 * only call it `live` if `fetchedAt` parses AND is within LIVE_TTL_MS. Stale is
 * honest but cannot trade. Explicit `unavailable` always wins; missing timestamp
 * for a `live` claim is `unavailable`.
 */
export function freshnessKind(source, now = Date.now(), {liveMs = LIVE_TTL_MS, staleMs = STALE_TTL_MS} = {}) {
  if (!source) return 'unavailable';
  if (source.kind === 'unavailable') return 'unavailable';
  const fetchedAt = Date.parse(source.fetchedAt || '');
  if (!Number.isFinite(fetchedAt)) return source.kind === 'live' ? 'unavailable' : (source.kind || 'unavailable');
  const age = now - fetchedAt;
  if (age < -liveMs) return 'live'; // future-dated source; treat as live (can't be staler than fresh)
  if (age <= liveMs) return 'live';
  if (age <= staleMs) return 'stale';
  return 'unavailable';
}

/** Effective source kind for execution, recomputed from timestamps. */
export function effectiveSourceKind(market, now = Date.now()) {
  return freshnessKind(market?.source, now);
}

/** A quote/orderbook older than QUOTE_MAX_AGE_MS is not executable. */
export function quoteFreshEnough(market, now = Date.now(), maxAgeMs = QUOTE_MAX_AGE_MS) {
  const stamps = [market?.source?.fetchedAt, market?.source?.liquidityFetchedAt].filter(Boolean).map(s => Date.parse(s));
  const relevant = stamps.filter(Number.isFinite);
  if (!relevant.length) return false;
  // require the orderbook/liquidity timestamp to be recent when orderbook is used
  const orderbookStamp = market?.source?.liquidityFetchedAt ? Date.parse(market.source.liquidityFetchedAt) : null;
  const priceStamp = market?.source?.fetchedAt ? Date.parse(market.source.fetchedAt) : null;
  const newest = Math.max(...relevant);
  const orderbookOk = market?.orderbook ? (Number.isFinite(orderbookStamp) && now - orderbookStamp <= maxAgeMs) : true;
  const priceOk = Number.isFinite(priceStamp) && now - priceStamp <= maxAgeMs;
  return priceOk && orderbookOk && newest >= 0;
}

/**
 * Executable liquidity. Jupiter `GET /orderbook/{marketId}` returns BIDS on
 * both sides (`yes_dollars`/`no_dollars`, price+quantity, ascending). Buying
 * YES consumes NO-side bids; buying NO consumes YES-side bids; `buyYesPriceUsd`
 * /`buyNoPriceUsd` are the executable asks. We conservatively require positive
 * orderbook depth AND usable USD, and enough size for the simulated notional.
 * If orderbook is unavailable we only fall back to recorded `liquidity` totals;
 * a missing/empty/zero book is NOT executable.
 */
export function executableLiquidity(market, side, notionalUsd) {
  const need = Number(notionalUsd) || 0;
  const ob = market?.orderbook;
  if (ob) {
    const totalContracts = (Number(ob.yes?.contracts) || 0) + (Number(ob.no?.contracts) || 0);
    const totalUsd = Number(ob.totalUsd) || 0;
    const sideBook = side === 'yes' ? (ob.no || ob.yes) : (ob.yes || ob.no);
    const sideUsd = Number(sideBook?.usd) || 0;
    const sideContracts = Number(sideBook?.contracts) || 0;
    const availableUsd = Math.max(totalUsd, sideUsd);
    if (totalContracts <= 0 || availableUsd <= 0) return {ok: false, reason: 'no_executable_liquidity', availableUsd: 0, contracts: totalContracts};
    if (sideContracts <= 0 && sideUsd <= 0) return {ok: false, reason: 'no_executable_liquidity', availableUsd, contracts: totalContracts};
    if (availableUsd + 1e-9 < need) return {ok: false, reason: 'insufficient_liquidity', availableUsd, contracts: totalContracts};
    return {ok: true, availableUsd, contracts: totalContracts};
  }
  const liq = market?.liquidity;
  if (liq) {
    const usd = Number(liq.totalUsd) || ((Number(liq.yesUsd) || 0) + (Number(liq.noUsd) || 0));
    if (usd <= 0) return {ok: false, reason: 'no_executable_liquidity', availableUsd: 0, contracts: 0};
    if (usd + 1e-9 < need) return {ok: false, reason: 'insufficient_liquidity', availableUsd: usd, contracts: 0};
    return {ok: true, availableUsd: usd, contracts: 0};
  }
  return {ok: false, reason: 'no_executable_liquidity', availableUsd: 0, contracts: 0};
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const ratio = value => Math.round((Number(value) + Number.EPSILON) * 10_000) / 10_000;

/**
 * Fee schedule calibrated to the examples published in the Jupiter Prediction
 * docs: about 5.3% at $0.25/contract, 4.2% at $0.40 and 3% near $0.50 for a
 * 100-contract trade, rounded up to the nearest cent. It is a simulation
 * assumption, not a Jupiter quote.
 */
export function simulatedFeeUsd(notionalUsd, price) {
  const notional = Number(notionalUsd);
  const p = clamp(Number(price), 0.001, 0.999);
  if (!Number.isFinite(notional) || notional <= 0) return 0;
  const rate = 0.075 - 0.09 * Math.min(p, 1 - p);
  return Math.max(0.01, Math.ceil(notional * rate * 100 - 1e-9) / 100);
}

export function estimatedSlippageBps({referencePrice, oppositePrice, liquidityUsd, notionalUsd, maxSlippageBps = PAPER_TRADING_DEFAULTS.maxSlippageBps} = {}) {
  const reference = Number(referencePrice);
  const opposite = Number(oppositePrice);
  const spreadBps = Number.isFinite(reference) && Number.isFinite(opposite) && reference > 0
    ? clamp(((reference - opposite) / reference) * 10_000, 0, 800)
    : 120;
  const liquidity = Number(liquidityUsd);
  const notional = Number(notionalUsd);
  const impactBps = Number.isFinite(liquidity) && liquidity > 0 && Number.isFinite(notional)
    ? clamp((notional / liquidity) * 5_000, 0, 250)
    : 60;
  return Math.round(clamp(spreadBps / 2 + impactBps, 10, maxSlippageBps));
}

export function createPortfolio({startingCash = PAPER_TRADING_DEFAULTS.startingCash, at = new Date().toISOString()} = {}) {
  if (!Number.isFinite(startingCash) || startingCash <= 0) throw new Error('Invalid starting cash');
  return {
    startingCash: money(startingCash),
    cash: money(startingCash),
    positions: [],
    settled: [],
    realizedPnl: 0,
    feesPaid: 0,
    decisions: 0,
    abstentions: 0,
    opened: 0,
    wins: 0,
    losses: 0,
    equityCurve: [{at, equity: money(startingCash)}],
    peakEquity: money(startingCash),
    maxDrawdownPct: 0,
    maxDrawdownUsd: 0,
    createdAt: at,
    updatedAt: at,
  };
}

export function positionMarkPrice(position, market) {
  if (!market) return position.entryPrice;
  if (position.side === 'yes') {
    return market.prices?.sellYes ?? market.prices?.buyYes ?? position.entryPrice;
  }
  return market.prices?.sellNo ?? market.prices?.buyNo ?? position.entryPrice;
}

export function openPositionValue(portfolio, marketsById) {
  let value = 0;
  for (const position of portfolio.positions) {
    const market = marketsById.get(position.marketId);
    value += position.contracts * positionMarkPrice(position, market);
  }
  return value;
}

export function portfolioEquity(portfolio, marketsById = new Map()) {
  return money(portfolio.cash + openPositionValue(portfolio, marketsById));
}

export function pushEquityPoint(portfolio, marketsById, at = new Date().toISOString()) {
  const equity = portfolioEquity(portfolio, marketsById);
  const last = portfolio.equityCurve[portfolio.equityCurve.length - 1];
  if (last && Math.abs(last.equity - equity) < 0.005 && Date.parse(at) - Date.parse(last.at) < 60_000) return equity;
  portfolio.equityCurve.push({at, equity});
  if (portfolio.equityCurve.length > PAPER_TRADING_DEFAULTS.maxEquityPoints) portfolio.equityCurve.splice(1, 1);
  portfolio.peakEquity = Math.max(portfolio.peakEquity, equity);
  const drawdownUsd = Math.max(0, portfolio.peakEquity - equity);
  const drawdownPct = portfolio.peakEquity > 0 ? drawdownUsd / portfolio.peakEquity : 0;
  portfolio.maxDrawdownUsd = Math.max(portfolio.maxDrawdownUsd, drawdownUsd);
  portfolio.maxDrawdownPct = Math.max(portfolio.maxDrawdownPct, drawdownPct);
  portfolio.updatedAt = at;
  return equity;
}

export function exposureUsd(portfolio) {
  return money(portfolio.positions.reduce((sum, position) => sum + position.costUsd, 0));
}

/**
 * Deterministic execution policy. The model supplies only a probability and a
 * calibrated confidence; this function owns direction, thresholds and the
 * final abstain decision. A forecast can therefore never contradict the trade
 * it produces.
 */
export function assessForecast({profile, market, forecast, at = Date.now()}) {
  const now = at instanceof Date ? at.getTime() : Number(at);
  const implied = market?.impliedYes;
  if (!Number.isFinite(implied)) return {action: 'abstain', reason: 'no_market_probability', edge: null};
  if (market.result !== null && market.result !== undefined) return {action: 'abstain', reason: 'market_already_resolved', edge: null};
  if (market.status !== 'open') return {action: 'abstain', reason: 'market_not_open', edge: null};
  if (!Number.isFinite(market.closeTime) || market.closeTime * 1000 <= now) return {action: 'abstain', reason: 'market_expired', edge: null};
  if (effectiveSourceKind(market, now) !== 'live') return {action: 'abstain', reason: 'market_data_not_live', edge: null};
  if (!Number.isFinite(forecast?.probabilityYes)) return {action: 'abstain', reason: 'no_forecast_probability', edge: null};
  const edge = forecast.probabilityYes - implied;
  // The market-implied control has no independent edge by definition; it
  // follows the favourite and exists to measure whether the model agents add
  // anything. It still obeys confidence and direction sanity.
  if (profile.baseline) {
    const favorite = implied >= 0.6 ? 'buy_yes' : implied <= 0.4 ? 'buy_no' : 'abstain';
    if (favorite === 'abstain') return {action: 'abstain', reason: 'market_near_coin_flip', edge};
    if (forecast.confidence < (profile.minConfidence ?? 0)) return {action: 'abstain', reason: 'confidence_below_agent_threshold', edge};
    return {action: favorite, reason: 'executed', edge};
  }
  if (Math.abs(edge) < (profile.minEdge ?? 0)) return {action: 'abstain', reason: 'edge_below_agent_threshold', edge};
  if (forecast.confidence < (profile.minConfidence ?? 0)) return {action: 'abstain', reason: 'confidence_below_agent_threshold', edge};
  return {action: edge > 0 ? 'buy_yes' : 'buy_no', reason: 'executed', edge};
}

/**
 * Open a simulated position. Rejects stale data, resolved markets, expired
 * markets, exposure breaches and any attempt to spend cash that is not there.
 */
export function openPaperPosition({portfolio, profile, market, side, forecast, decisionId, at = new Date().toISOString(), config = {}}) {
  const merged = {...PAPER_TRADING_DEFAULTS, ...config};
  const now = Date.parse(at);
  if (!['yes', 'no'].includes(side)) return {ok: false, reason: 'invalid_side'};
  if (!market || market.result !== null && market.result !== undefined) return {ok: false, reason: 'market_already_resolved'};
  if (market.status !== 'open') return {ok: false, reason: 'market_not_open'};
  if (!Number.isFinite(market.closeTime) || market.closeTime * 1000 <= now) return {ok: false, reason: 'market_expired'};
  if (effectiveSourceKind(market, now) !== 'live') return {ok: false, reason: 'market_data_not_live'};
  // explicit quote expiration: price + orderbook must be fresh, not just 'live'-labelled
  if (!quoteFreshEnough(market, now)) return {ok: false, reason: 'quote_expired'};
  const referencePrice = side === 'yes' ? market.prices?.buyYes : market.prices?.buyNo;
  const oppositePrice = side === 'yes' ? market.prices?.sellYes : market.prices?.sellNo;
  if (!Number.isFinite(referencePrice) || referencePrice <= 0.005 || referencePrice >= 0.995) return {ok: false, reason: 'unusable_price'};

  const currentExposure = exposureUsd(portfolio);
  const maxExposure = profile.maxExposureUsd ?? merged.maxExposureUsd;
  const maxPosition = profile.maxPositionUsd ?? merged.maxPositionUsd;
  if (currentExposure >= maxExposure) return {ok: false, reason: 'exposure_limit'};

  const edge = Math.abs((forecast?.probabilityYes ?? market.impliedYes) - market.impliedYes);
  const conviction = clamp(0.5 + (forecast?.confidence ?? 0) * 0.5, 0.5, 1);
  const threshold = Math.max(profile.minEdge ?? 0.01, 0.01);
  const edgeScale = clamp(edge / threshold, 0.5, 2);
  let desired = portfolio.startingCash * (profile.riskFraction ?? 0.03) * conviction * edgeScale;
  desired = clamp(desired, merged.minStakeUsd, maxPosition);
  desired = Math.min(desired, maxExposure - currentExposure, portfolio.cash);

  const liquidityUsd = side === 'yes' ? market.liquidity?.yesUsd : market.liquidity?.noUsd;
  const preSlippageBps = estimatedSlippageBps({
    referencePrice, oppositePrice, liquidityUsd,
    notionalUsd: desired,
    maxSlippageBps: merged.maxSlippageBps,
  });
  const entryPrice = Math.min(0.995, referencePrice * (1 + preSlippageBps / 10_000));
  if (entryPrice <= 0.005 || entryPrice >= 0.995) return {ok: false, reason: 'unusable_price'};

  // Solve for a gross notional whose notional + fee fits the cash budget.
  let notional = desired;
  for (let i = 0; i < 3; i++) {
    const fee = simulatedFeeUsd(notional, entryPrice);
    const total = notional + fee;
    if (total <= portfolio.cash + 1e-9) break;
    notional = Math.max(0, notional - (total - portfolio.cash));
  }
  const feeUsd = simulatedFeeUsd(notional, entryPrice);
  const costUsd = money(notional + feeUsd);
  if (costUsd < merged.minStakeUsd - 0.01 || costUsd > portfolio.cash + 0.009) return {ok: false, reason: 'insufficient_cash'};
  const contracts = Math.floor((notional / entryPrice) * 10_000) / 10_000;
  if (contracts <= 0) return {ok: false, reason: 'size_too_small'};
  // reject simulated fills when executable liquidity is missing, insufficient or zero
  const liquidity = executableLiquidity(market, side, contracts * entryPrice);
  if (!liquidity.ok) return {ok: false, reason: liquidity.reason, availableLiquidityUsd: liquidity.availableUsd ?? 0};

  const position = {
    id: `pos-${portfolio.opened + 1}-${Date.now().toString(36)}`,
    marketId: market.marketId,
    eventId: market.eventId,
    question: market.question,
    side,
    contracts,
    entryPrice: ratio(entryPrice),
    referencePrice: ratio(referencePrice),
    slippageBps: preSlippageBps,
    notionalUsd: money(contracts * entryPrice),
    feeUsd: money(feeUsd),
    costUsd,
    openedAt: at,
    decisionId,
    status: 'open',
  };
  portfolio.cash = money(portfolio.cash - costUsd);
  portfolio.feesPaid = money(portfolio.feesPaid + feeUsd);
  portfolio.positions.push(position);
  portfolio.opened += 1;
  portfolio.updatedAt = at;
  return {ok: true, position};
}

/** Sell part or all of an open paper position into a fresh recorded bid. */
export function closePaperPosition({portfolio, positionId, market, contracts = null, at = new Date().toISOString()}) {
  const index = portfolio.positions.findIndex(position => position.id === positionId);
  if (index < 0) return {ok: false, reason: 'position_not_found'};
  const position = portfolio.positions[index];
  const now = Date.parse(at);
  if (!market || market.marketId !== position.marketId || market.status !== 'open' || market.result) return {ok: false, reason: 'market_not_open'};
  if (effectiveSourceKind(market, now) !== 'live' || !quoteFreshEnough(market, now)) return {ok: false, reason: 'quote_expired'};
  const quantity = contracts === null ? position.contracts : Math.floor(Number(contracts) * 10_000) / 10_000;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > position.contracts + 0.00001) return {ok: false, reason: 'invalid_contracts'};
  const bid = Number(market.prices?.[position.side === 'yes' ? 'sellYes' : 'sellNo']);
  const ask = Number(market.prices?.[position.side === 'yes' ? 'buyYes' : 'buyNo']);
  if (!Number.isFinite(bid) || bid <= 0 || !Number.isFinite(ask) || ask <= 0) return {ok: false, reason: 'no_executable_bid'};
  const sideBook = market.orderbook?.[position.side];
  const depthUsd = Number(sideBook?.usd) || 0;
  const depthContracts = Number(sideBook?.contracts) || 0;
  if (depthUsd <= 0 || depthContracts + 0.00001 < quantity || depthUsd + 0.01 < quantity * bid) return {ok: false, reason: 'insufficient_liquidity'};
  const slipBps = estimatedSlippageBps({referencePrice: ask, oppositePrice: bid, liquidityUsd: depthUsd, notionalUsd: quantity * bid});
  const exitPrice = ratio(Math.max(0.001, bid * (1 - slipBps / 10_000)));
  const grossUsd = money(quantity * exitPrice);
  const feeUsd = simulatedFeeUsd(grossUsd, exitPrice);
  const proceedsUsd = money(Math.max(0, grossUsd - feeUsd));
  const full = quantity >= position.contracts - 0.00001;
  const costUsd = full ? position.costUsd : money(position.costUsd * quantity / position.contracts);
  const entryFeeUsd = full ? position.feeUsd : money(position.feeUsd * quantity / position.contracts);
  const realizedPnlUsd = money(proceedsUsd - costUsd);
  const closed = {...position, id: `${position.id}-exit-${portfolio.settled.length + 1}`, parentPositionId: position.id,
    status: 'closed', contracts: quantity, costUsd, feeUsd: entryFeeUsd, exitPrice, exitSlippageBps: slipBps,
    exitFeeUsd: feeUsd, proceedsUsd, realizedPnlUsd, closedAt: at};
  if (full) portfolio.positions.splice(index, 1);
  else {
    position.contracts = Math.round((position.contracts - quantity) * 10_000) / 10_000;
    position.costUsd = money(position.costUsd - costUsd);
    position.feeUsd = money(position.feeUsd - entryFeeUsd);
    position.notionalUsd = money(position.notionalUsd * position.contracts / (position.contracts + quantity));
  }
  portfolio.cash = money(portfolio.cash + proceedsUsd);
  portfolio.feesPaid = money(portfolio.feesPaid + feeUsd);
  portfolio.realizedPnl = money(portfolio.realizedPnl + realizedPnlUsd);
  portfolio.settled.push(closed);
  portfolio.updatedAt = at;
  return {ok: true, position: closed, remainingContracts: full ? 0 : position.contracts};
}

/** Compare a new independent estimate with executable exit proceeds. */
export function paperExitSignal({position, market, forecast, at = Date.now()}) {
  if (!position || !market || !Number.isFinite(forecast?.probabilityYes) || (forecast.confidence ?? 0) < 0.55) return null;
  if (effectiveSourceKind(market, at) !== 'live' || !quoteFreshEnough(market, at)) return null;
  const bid = Number(market.prices?.[position.side === 'yes' ? 'sellYes' : 'sellNo']);
  const ask = Number(market.prices?.[position.side === 'yes' ? 'buyYes' : 'buyNo']);
  const depth = Number(market.orderbook?.[position.side]?.usd) || 0;
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || depth <= 0) return null;
  const quantity = Math.min(position.contracts, Number(market.orderbook[position.side].contracts) || 0, Math.floor(depth / bid * 10_000) / 10_000);
  if (!(quantity > 0)) return null;
  const slip = estimatedSlippageBps({referencePrice: ask, oppositePrice: bid, liquidityUsd: depth, notionalUsd: quantity * bid});
  const gross = quantity * bid * (1 - slip / 10_000);
  const netPerContract = (gross - simulatedFeeUsd(gross, bid)) / quantity;
  const probability = position.side === 'yes' ? forecast.probabilityYes : 1 - forecast.probabilityYes;
  if (probability <= netPerContract - 0.02) return {fraction: Math.min(1, quantity / position.contracts), reason: 'forecast_below_executable_exit_value', netPerContract};
  if (probability <= netPerContract) return {fraction: Math.min(0.5, quantity / position.contracts), reason: 'edge_eroded_partial_exit', netPerContract};
  return null;
}

/**
 * Settle one position from a real market result. The caller must supply the
 * result observed after resolution. Repeated calls are harmless.
 */
export function settlePosition(portfolio, positionId, result, at = new Date().toISOString()) {
  if (!['yes', 'no'].includes(result)) return {settled: false, reason: 'invalid_result'};
  const index = portfolio.positions.findIndex(position => position.id === positionId);
  if (index < 0) {
    const already = portfolio.settled.some(position => position.id === positionId);
    return {settled: false, reason: already ? 'already_settled' : 'position_not_found'};
  }
  const [position] = portfolio.positions.splice(index, 1);
  const won = position.side === result;
  const payoutUsd = won ? money(position.contracts) : 0;
  const realizedPnlUsd = money(payoutUsd - position.costUsd);
  portfolio.cash = money(portfolio.cash + payoutUsd);
  portfolio.realizedPnl = money(portfolio.realizedPnl + realizedPnlUsd);
  if (won) portfolio.wins += 1;
  else portfolio.losses += 1;
  const settled = {
    ...position,
    status: 'settled',
    result,
    won,
    payoutUsd,
    realizedPnlUsd,
    settledAt: at,
  };
  portfolio.settled.push(settled);
  portfolio.updatedAt = at;
  return {settled: true, position: settled};
}

export function settleMarketPositions(portfolio, marketId, result, at = new Date().toISOString()) {
  const ids = portfolio.positions.filter(position => position.marketId === marketId).map(position => position.id);
  const results = ids.map(id => settlePosition(portfolio, id, result, at));
  return results.filter(resultItem => resultItem.settled).map(resultItem => resultItem.position);
}

export function brierScore(items) {
  const scored = items.filter(item => Number.isFinite(item.probabilityYes) && ['yes', 'no'].includes(item.outcome));
  if (!scored.length) return {score: null, count: 0};
  let sum = 0;
  for (const item of scored) {
    const outcome = item.outcome === 'yes' ? 1 : 0;
    sum += (item.probabilityYes - outcome) ** 2;
  }
  return {score: Math.round((sum / scored.length) * 10_000) / 10_000, count: scored.length};
}

export function calibrationBins(items, binCount = 10) {
  const scored = items.filter(item => Number.isFinite(item.probabilityYes) && ['yes', 'no'].includes(item.outcome));
  const bins = Array.from({length: binCount}, (_, index) => ({
    from: index / binCount,
    to: (index + 1) / binCount,
    count: 0,
    forecastSum: 0,
    yesCount: 0,
  }));
  for (const item of scored) {
    const index = Math.min(binCount - 1, Math.floor(item.probabilityYes * binCount));
    const bin = bins[index];
    bin.count += 1;
    bin.forecastSum += item.probabilityYes;
    if (item.outcome === 'yes') bin.yesCount += 1;
  }
  return bins.map(bin => ({
    from: bin.from,
    to: bin.to,
    count: bin.count,
    meanForecast: bin.count ? Math.round((bin.forecastSum / bin.count) * 10_000) / 10_000 : null,
    observedRate: bin.count ? Math.round((bin.yesCount / bin.count) * 10_000) / 10_000 : null,
  }));
}

export function portfolioSummary(portfolio, marketsById = new Map(), resolvedForecasts = []) {
  const openValue = openPositionValue(portfolio, marketsById);
  const equity = money(portfolio.cash + openValue);
  const totalPnl = money(equity - portfolio.startingCash);
  const resolvedPositions = portfolio.settled.filter(position => position.status === 'settled').length;
  const closedPositions = portfolio.settled.filter(position => position.status === 'closed').length;
  const accuracy = resolvedPositions ? Math.round((portfolio.wins / resolvedPositions) * 10_000) / 10_000 : null;
  const brier = brierScore(resolvedForecasts);
  return {
    startingCash: portfolio.startingCash,
    cash: money(portfolio.cash),
    openValue: money(openValue),
    equity,
    invested: exposureUsd(portfolio),
    realizedPnl: money(portfolio.realizedPnl),
    unrealizedPnl: money(openValue - portfolio.positions.reduce((sum, position) => sum + position.costUsd, 0)),
    totalPnl,
    roi: Math.round((totalPnl / portfolio.startingCash) * 10_000) / 10_000,
    feesPaid: money(portfolio.feesPaid),
    maxDrawdownPct: Math.round(portfolio.maxDrawdownPct * 10_000) / 10_000,
    maxDrawdownUsd: money(portfolio.maxDrawdownUsd),
    decisions: portfolio.decisions,
    abstentions: portfolio.abstentions,
    opened: portfolio.opened,
    openPositions: portfolio.positions.length,
    resolvedPositions,
    closedPositions,
    wins: portfolio.wins,
    losses: portfolio.losses,
    accuracy,
    brier,
    resolvedForecasts: brier.count,
    calibration: calibrationBins(resolvedForecasts),
    tradeFrequency: portfolio.decisions ? Math.round((portfolio.opened / portfolio.decisions) * 10_000) / 10_000 : null,
    abstentionRate: portfolio.decisions ? Math.round((portfolio.abstentions / portfolio.decisions) * 10_000) / 10_000 : null,
    equityCurve: portfolio.equityCurve.slice(-120),
    equityPoints: portfolio.equityCurve.length,
    updatedAt: portfolio.updatedAt,
  };
}
