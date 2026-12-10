/**
 * Jupiter / Solana perpetuals — minimal PAPER perpetuals layer.
 *
 * This is intentionally separate from `paper-trading.js`, which tracks binary
 * YES/NO prediction-market positions. A perpetual position here is a leveraged
 * long or short on an asset price (SOL / BTC / ETH) referenced from Jupiter's
 * Solana price feed. The optional ledger uses Jupiter Perps market and pool
 * observations for simulated fills. There is no order signing, funding, or
 * real-money execution. Liquidation is a sampled isolated-margin approximation.
 */

export const JUPITER_PRICE_BASE_URL = 'https://api.jup.ag/price/v3';
export const JUPITER_PERPS_BASE_URL = 'https://perps-api.jup.ag/v1';

export const JUPITER_PERP_MARKETS = Object.freeze([
  // Solana native + wrapped BTC/ETH price mints verified against Jupiter Price v3.
  {symbol: 'SOL', name: 'Solana', venueSymbol: 'SOL-PERP', priceMint: 'So11111111111111111111111111111111111111112'},
  {symbol: 'BTC', name: 'Bitcoin', venueSymbol: 'BTC-PERP', priceMint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh'},
  {symbol: 'ETH', name: 'Ethereum', venueSymbol: 'ETH-PERP', priceMint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'},
]);

export const PERP_PAPER_LIMITS = Object.freeze({
  maxLeverage: 5,
  minMarginUsd: 1,
  maxMarginUsd: 1_000,
  maxNotionalUsd: 5_000,
});

const round = (value, digits = 6) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** Fetch genuine Jupiter reference prices for the perp-paper markets. Read-only. */
export async function fetchJupiterPerpReferencePrices({fetchImpl = globalThis.fetch, markets = JUPITER_PERP_MARKETS, now = () => Date.now()} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Jupiter price adapter requires fetch');
  const ids = markets.map(market => market.priceMint).join(',');
  const endpoint = `${JUPITER_PRICE_BASE_URL}?ids=${ids}`;
  const response = await fetchImpl(endpoint, {signal: AbortSignal.timeout(12_000)});
  if (!response.ok) throw new Error(`Jupiter Price API returned HTTP ${response.status}`);
  const data = await response.json();
  const fetchedAt = new Date(now()).toISOString();
  const rows = markets.map(market => {
    const quote = data?.[market.priceMint];
    const price = Number(quote?.usdPrice);
    const available = Number.isFinite(price) && price > 0;
    return {
      kind: 'perpetual-paper',
      venue: 'jupiter-perps',
      symbol: market.symbol,
      name: market.name,
      venueSymbol: market.venueSymbol,
      referencePriceUsd: available ? round(price) : null,
      source: {
        provider: 'jupiter-price-api',
        endpoint,
        kind: available ? 'live' : 'unavailable',
        fetchedAt,
        priceMint: market.priceMint,
        blockId: Number.isFinite(Number(quote?.blockId)) ? Number(quote.blockId) : null,
        liquidityUsd: Number.isFinite(Number(quote?.liquidity)) ? round(Number(quote.liquidity), 2) : null,
        priceChange24hPct: Number.isFinite(Number(quote?.priceChange24h)) ? round(Number(quote.priceChange24h), 4) : null,
      },
    };
  });
  const live = rows.filter(row => row.source.kind === 'live').length;
  return {
    kind: live ? 'live' : 'unavailable',
    provider: 'jupiter-price-api',
    fetchedAt,
    markets: rows,
    // Be explicit about what this feed is NOT claiming.
    claims: {perpMarkPrice: false, fundingRate: false, openInterest: false, realMoney: false},
  };
}

/**
 * Open a simplified isolated-margin paper perpetual. Pure; no persistence,
 * signing or order placement. `side` is 'long' or 'short'. `leverage` in [1, max].
 */
export function openPaperPerp({
  symbol, side = 'long', marginUsd, leverage = 1, referencePriceUsd,
  id = `perp-${Date.now()}`, at = new Date().toISOString(),
} = {}) {
  const known = JUPITER_PERP_MARKETS.find(market => market.symbol === String(symbol || '').toUpperCase());
  if (!known) throw Object.assign(new Error(`Unknown perpetual market: ${symbol}`), {code: 'UNKNOWN_PERP_MARKET'});
  if (side !== 'long' && side !== 'short') throw Object.assign(new Error("side must be 'long' or 'short'"), {code: 'INVALID_SIDE'});
  const margin = Number(marginUsd);
  if (!Number.isFinite(margin) || margin < PERP_PAPER_LIMITS.minMarginUsd || margin > PERP_PAPER_LIMITS.maxMarginUsd) {
    throw Object.assign(new Error('marginUsd out of bounds'), {code: 'INVALID_MARGIN'});
  }
  const lev = Number(leverage);
  if (!Number.isFinite(lev) || lev < 1 || lev > PERP_PAPER_LIMITS.maxLeverage) {
    throw Object.assign(new Error(`leverage must be between 1 and ${PERP_PAPER_LIMITS.maxLeverage}`), {code: 'INVALID_LEVERAGE'});
  }
  const entryPrice = Number(referencePriceUsd);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) throw Object.assign(new Error('a real positive reference price is required'), {code: 'NO_REFERENCE_PRICE'});
  const notionalUsd = round(margin * lev, 2);
  if (notionalUsd > PERP_PAPER_LIMITS.maxNotionalUsd) throw Object.assign(new Error('notional exceeds paper cap'), {code: 'NOTIONAL_CAP'});
  const direction = side === 'long' ? 1 : -1;
  // Simplified isolated liquidation estimate (no fees/maintenance/funding).
  const liquidationRaw = side === 'long' ? entryPrice * (1 - 1 / lev) : entryPrice * (1 + 1 / lev);
  return {
    kind: 'perpetual',
    product: 'Jupiter/Solana perpetuals',
    venue: 'jupiter-perps',
    paperOnly: true,
    realMoney: false,
    id: String(id).slice(0, 80),
    symbol: known.symbol,
    venueSymbol: known.venueSymbol,
    side,
    marginUsd: round(margin, 2),
    leverage: lev,
    notionalUsd,
    entryPrice: round(entryPrice),
    openedAt: at,
    simplifiedLiquidationPrice: round(Math.max(0, liquidationRaw)),
    direction,
  };
}

/** Simplified mark-to-market for a paper perp. Loss is capped at margin. */
export function evaluatePaperPerp(position, currentPrice) {
  if (!position || position.kind !== 'perpetual' || !position.paperOnly) throw new Error('not a paper perpetual');
  const price = Number(currentPrice);
  if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error('a real positive current price is required'), {code: 'NO_CURRENT_PRICE'});
  const entry = Number(position.entryPrice);
  const notional = Number(position.notionalUsd);
  const margin = Number(position.marginUsd);
  const direction = position.side === 'long' ? 1 : -1;
  const rawPnl = notional * direction * (price - entry) / entry;
  const pnlUsd = Math.max(rawPnl, -margin); // simplified; no intra-period liquidation tracking
  const equity = Math.max(0, margin + pnlUsd);
  return {
    symbol: position.symbol,
    side: position.side,
    kind: 'perpetual',
    paperOnly: true,
    currentPrice: round(price),
    pnlUsd: round(pnlUsd, 4),
    equity: round(equity, 4),
    returnOnMarginPct: round((pnlUsd / margin) * 100, 4),
    liquidated: rawPnl <= -margin,
  };
}

/** Official Jupiter Perps market and pool observations; no transactions. */
export async function fetchJupiterPerpMarkets({fetchImpl = globalThis.fetch, markets = JUPITER_PERP_MARKETS, now = () => Date.now()} = {}) {
  const fetchedAt = new Date(now()).toISOString();
  const rows = await Promise.all(markets.map(async market => {
    const read = async (path, limit = 32_768) => {
      const response = await fetchImpl(`${JUPITER_PERPS_BASE_URL}${path}?mint=${market.priceMint}`, {
        headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error(`Jupiter Perps returned HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > limit) throw new Error('Jupiter Perps response exceeded limit');
      return JSON.parse(new TextDecoder().decode(bytes));
    };
    try {
      const [stats, pool] = await Promise.all([read('/market-stats'), read('/pool-info')]);
      const price = Number(stats?.price);
      const volume = Number(stats?.volume);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(volume) || volume < 0) throw new Error('Invalid Jupiter Perps market stats');
      const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
      return {
        symbol: market.symbol, venueSymbol: market.venueSymbol, priceUsd: round(price),
        priceChange24hPct: number(stats.priceChange24H),
        high24hUsd: number(stats.priceHigh24H), low24hUsd: number(stats.priceLow24H),
        volume24hUsd: round(volume, 2),
        pool: {
          longAvailableLiquidity: number(pool.longAvailableLiquidity),
          shortAvailableLiquidity: number(pool.shortAvailableLiquidity),
          longBorrowRatePercent: number(pool.longBorrowRatePercent),
          shortBorrowRatePercent: number(pool.shortBorrowRatePercent),
          openFeePercent: number(pool.openFeePercent),
        },
        source: {kind: 'live', provider: 'jupiter-perps-api', fetchedAt,
          marketStatsUrl: `${JUPITER_PERPS_BASE_URL}/market-stats?mint=${market.priceMint}`,
          poolInfoUrl: `${JUPITER_PERPS_BASE_URL}/pool-info?mint=${market.priceMint}`,
          upstreamQuoteTimestamp: null},
      };
    } catch (error) {
      return {symbol: market.symbol, venueSymbol: market.venueSymbol, priceUsd: null,
        source: {kind: 'unavailable', provider: 'jupiter-perps-api', fetchedAt, errorCode: error?.code || error?.name || 'UNAVAILABLE'}};
    }
  }));
  return {kind: rows.some(row => row.source.kind === 'live') ? 'live' : 'unavailable', fetchedAt, markets: rows,
    claims: {perpVenuePrice: true, fundingRate: false, openInterest: false, executableQuote: false, realMoney: false}};
}
