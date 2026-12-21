import { randomUUID } from 'node:crypto';
import { evaluatePaperPerp, fetchJupiterPerpMarkets, openPaperPerp } from './perp-paper.js';

const AGENTS = [
  {id: 'agent-2', name: 'Trader', method: '24h momentum'},
  {id: 'agent-4', name: 'Analyst', method: 'confirmed 24h reversal'},
  {id: 'agent-13', name: 'Quant', method: 'range-normalized momentum'},
];
const STARTING_CASH = 1_000;
const MARGIN_USD = 25;
const LEVERAGE = 1.5;
const SIMULATED_SLIPPAGE_BPS = 5;
const MAX_HISTORY = 120;
const RESEARCH_MS = 30 * 60_000;

const round = (n, digits = 4) => Number.isFinite(n) ? Math.round(n * 10 ** digits) / 10 ** digits : null;
const fresh = (market, at) => {
  const observedAt = Date.parse(market?.source?.fetchedAt);
  return market?.source?.kind === 'live' && Number.isFinite(market.priceUsd)
    && market.priceUsd > 0 && Number.isFinite(observedAt)
    && observedAt <= at + 5_000 && at - observedAt <= 90_000;
};

function emptyState() {
  return {version: 1, updatedAt: null, lastResearchAt: null, markets: [], agents: Object.fromEntries(AGENTS.map(agent => [agent.id,
    {cashUsd: STARTING_CASH, positions: [], trades: [], decisions: [], equityHistory: []}])),
  };
}

/** Public, deterministic signals. These are rule-based, never model forecasts. */
export function perpPaperSignal(agentId, market) {
  const move = Number(market?.priceChange24hPct);
  const price = Number(market?.priceUsd);
  const high = Number(market?.high24hUsd);
  const low = Number(market?.low24hUsd);
  const rangePct = high > low && low > 0 ? (high - low) / price * 100 : null;
  if (!Number.isFinite(move) || !Number.isFinite(price) || !Number.isFinite(rangePct) || rangePct < 0.5) {
    return {side: null, score: 0, reason: '24h price range or move unavailable'};
  }
  if (agentId === 'agent-2') {
    const side = move >= 2 ? 'long' : move <= -2 ? 'short' : null;
    return {side, score: Math.abs(move), reason: side ? `24h ${move.toFixed(2)}% momentum` : '24h move below momentum threshold'};
  }
  if (agentId === 'agent-4') {
    const bounced = price > low * 1.01;
    const rolled = price < high * 0.99;
    const side = move <= -4 && bounced ? 'long' : move >= 4 && rolled ? 'short' : null;
    return {side, score: Math.abs(move), reason: side ? `${move.toFixed(2)}% 24h move with reversal off the range extreme` : 'no confirmed reversal at the 24h range extreme'};
  }
  if (agentId === 'agent-13') {
    const normalized = move / rangePct;
    const side = Math.abs(move) >= 2.5 && Math.abs(normalized) >= 0.65 ? (normalized > 0 ? 'long' : 'short') : null;
    return {side, score: Math.abs(normalized), reason: side ? `24h move is ${normalized.toFixed(2)} of the observed range` : 'range-normalized move below threshold'};
  }
  return {side: null, score: 0, reason: 'unknown paper policy'};
}

function marketEligible(market, at) {
  if (!fresh(market, at)) return 'market observation unavailable or stale';
  if (!(market.volume24hUsd >= 1_000_000)) return '24h volume below paper threshold';
  if (!(market.pool?.longAvailableLiquidity >= 100_000 && market.pool?.shortAvailableLiquidity >= 100_000)) return 'pool liquidity unavailable or thin';
  if (!(market.pool.openFeePercent >= 0 && market.pool.openFeePercent <= 0.2)) return 'open fee unavailable or excessive';
  return null;
}

/** Separate $1,000 paper sub-portfolios; no prediction-market cash is touched. */
export class PerpPaperLedger {
  constructor({store, fetchMarkets = fetchJupiterPerpMarkets, clock = () => Date.now(), logger = console, enabled = false, intervalMs = 60_000} = {}) {
    if (!store) throw new Error('PerpPaperLedger requires a WorldStore');
    this.store = store;
    this.fetchMarkets = fetchMarkets;
    this.clock = clock;
    this.logger = logger;
    this.enabled = Boolean(enabled);
    this.intervalMs = Math.max(30_000, Number(intervalMs) || 60_000);
    this.state = emptyState();
    this.timer = null;
    this.queue = Promise.resolve();
    this.lastSavedAt = 0;
    this.disabledByConflict = false;
  }

  async open() {
    await this.store.open();
    const saved = await this.store.load();
    if (saved?.version === 1 && saved.agents && Array.isArray(saved.markets)) this.state = saved;
    return this;
  }

  start() {
    if (!this.enabled || this.timer || this.disabledByConflict) return;
    this.timer = setInterval(() => { void this.tick().catch(error => {
      this.logger?.warn?.(JSON.stringify({event: 'perp_paper_tick_failed', code: error?.code || error?.name || 'UNKNOWN'}));
    }); }, this.intervalMs);
    this.timer.unref?.();
    void this.tick().catch(error => this.logger?.warn?.(JSON.stringify({event: 'perp_paper_tick_failed', code: error?.code || error?.name || 'UNKNOWN'})));
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.queue.catch(() => {});
    await this.store.close();
  }

  async tick() {
    if (!this.enabled || this.disabledByConflict) return this.snapshot();
    // Positions need fresh marks and due research needs observations; an idle
    // ledger between research windows must not poll the venue.
    const now = this.clock();
    const hasPositions = AGENTS.some(agent => this.state.agents[agent.id].positions.length);
    const researchDue = !this.state.lastResearchAt || now - Date.parse(this.state.lastResearchAt) >= RESEARCH_MS;
    if (!hasPositions && !researchDue) return this.snapshot();
    const task = async () => {
      const observation = await this.fetchMarkets({now: this.clock});
      const at = this.clock();
      const markets = observation.markets || [];
      this.state.markets = markets;
      let changed = false;
      const liquidated = new Set();
      for (const agent of AGENTS) {
        const book = this.state.agents[agent.id];
        for (const position of [...book.positions]) {
          const market = markets.find(row => row.symbol === position.symbol);
          if (!fresh(market, at)) continue;
          const mark = evaluatePaperPerp(position, market.priceUsd);
          if (mark.liquidated) {
            this._close(book, position, market, 'sampled_liquidation', at);
            this._record(book, {action: 'liquidated', symbol: position.symbol,
              reason: 'sampled venue price crossed the simplified isolated-margin threshold', at});
            liquidated.add(agent.id);
            changed = true;
          }
        }
      }
      const due = !this.state.lastResearchAt || at - Date.parse(this.state.lastResearchAt) >= RESEARCH_MS;
      if (due && markets.some(market => marketEligible(market, at) === null)) {
        for (const agent of AGENTS) if (!liquidated.has(agent.id)) this._decide(agent, markets, at);
        this.state.lastResearchAt = new Date(at).toISOString();
        changed = true;
      }
      for (const agent of AGENTS) {
        const book = this.state.agents[agent.id];
        const equityUsd = book.cashUsd + book.positions.reduce((sum, position) => {
          const market = markets.find(row => row.symbol === position.symbol);
          return sum + (fresh(market, at) ? evaluatePaperPerp(position, market.priceUsd).equity : position.marginUsd);
        }, 0);
        if (!book.equityHistory.length || at - Date.parse(book.equityHistory.at(-1).at) >= 300_000 || changed) {
          book.equityHistory.push({at: new Date(at).toISOString(), equityUsd: round(equityUsd, 4)});
          book.equityHistory = book.equityHistory.slice(-MAX_HISTORY);
        }
      }
      if (changed || at - this.lastSavedAt >= 300_000) {
        this.state.updatedAt = new Date(at).toISOString();
        try { await this.store.save(this.state); this.lastSavedAt = at; }
        catch (error) {
          if (error?.code === 'STALE_WORLD_STATE') {
            this.disabledByConflict = true;
            if (this.timer) clearInterval(this.timer);
            this.timer = null;
            try {
              const current = await this.store.load();
              if (current?.version === 1 && current.agents && Array.isArray(current.markets)) this.state = current;
            } catch (readError) {
              this.logger?.warn?.(JSON.stringify({event: 'perp_paper_conflict_reload_failed', code: readError?.code || readError?.name || 'UNKNOWN'}));
            }
          }
          throw error;
        }
      }
      return this.snapshot();
    };
    const result = this.queue.then(task, task);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  _decide(agent, markets, at) {
    const book = this.state.agents[agent.id];
    const candidates = markets.filter(market => marketEligible(market, at) === null)
      .map(market => ({market, signal: perpPaperSignal(agent.id, market)}))
      .sort((a, b) => b.signal.score - a.signal.score || a.market.symbol.localeCompare(b.market.symbol));
    const existing = book.positions[0];
    if (existing) {
      const market = markets.find(row => row.symbol === existing.symbol);
      if (market && fresh(market, at)) {
        const mark = evaluatePaperPerp(existing, market.priceUsd);
        const signal = perpPaperSignal(agent.id, market);
        if (mark.returnOnMarginPct >= 4 || mark.returnOnMarginPct <= -6 || (signal.side && signal.side !== existing.side)) {
          this._close(book, existing, market, 'risk_or_signal_exit', at);
          this._record(book, {action: 'close', symbol: existing.symbol, reason: 'profit, loss or strategy reversal threshold', at});
          return;
        }
      }
      this._record(book, {action: 'hold', symbol: existing.symbol, reason: 'position remains inside risk and exit limits', at});
      return;
    }
    const chosen = candidates.find(row => row.signal.side);
    if (!chosen) {
      this._record(book, {action: 'abstain', symbol: null, reason: candidates[0]?.signal.reason || 'no fresh liquid Jupiter perpetual market', at});
      return;
    }
    const {market, signal} = chosen;
    const feeRate = market.pool.openFeePercent / 100;
    const feeUsd = round(MARGIN_USD * LEVERAGE * feeRate, 6);
    if (book.cashUsd < MARGIN_USD + feeUsd) {
      this._record(book, {action: 'abstain', symbol: market.symbol, reason: 'insufficient simulated cash for isolated margin and fee', at});
      return;
    }
    const slip = SIMULATED_SLIPPAGE_BPS / 10_000 * (signal.side === 'long' ? 1 : -1);
    const position = openPaperPerp({symbol: market.symbol, side: signal.side, marginUsd: MARGIN_USD,
      leverage: LEVERAGE, referencePriceUsd: market.priceUsd * (1 + slip), id: `perp-${randomUUID()}`, at: new Date(at).toISOString()});
    position.referencePriceUsd = market.priceUsd;
    position.entryFeeUsd = feeUsd;
    position.simulatedSlippageBps = SIMULATED_SLIPPAGE_BPS;
    position.priceSource = market.source.provider;
    book.cashUsd = round(book.cashUsd - MARGIN_USD - feeUsd, 6);
    book.positions.push(position);
    this._record(book, {action: `open_${signal.side}`, symbol: market.symbol, reason: signal.reason,
      at, priceUsd: market.priceUsd, feeUsd, method: agent.method});
  }

  _close(book, position, market, reason, at) {
    const slip = SIMULATED_SLIPPAGE_BPS / 10_000 * (position.side === 'long' ? -1 : 1);
    const mark = evaluatePaperPerp(position, market.priceUsd * (1 + slip));
    const closeFeeUsd = round(position.notionalUsd * (market.pool?.openFeePercent ?? 0.06) / 100, 6);
    const returnedUsd = round(Math.max(0, mark.equity - closeFeeUsd), 6);
    book.cashUsd = round(book.cashUsd + returnedUsd, 6);
    book.positions = book.positions.filter(row => row.id !== position.id);
    book.trades.push({id: position.id, symbol: position.symbol, side: position.side,
      openedAt: position.openedAt, closedAt: new Date(at).toISOString(), entryPriceUsd: position.entryPrice,
      exitReferencePriceUsd: market.priceUsd, marginUsd: position.marginUsd, leverage: position.leverage,
      realizedPnlUsd: round(returnedUsd - position.marginUsd - (position.entryFeeUsd || 0), 6),
      entryFeeUsd: position.entryFeeUsd || 0, closeFeeUsd, reason});
    book.trades = book.trades.slice(-MAX_HISTORY);
  }

  _record(book, decision) {
    book.decisions.push(decision);
    book.decisions = book.decisions.slice(-MAX_HISTORY);
  }

  snapshot() {
    const prices = new Map(this.state.markets.map(market => [market.symbol, market]));
    return {kind: 'perpetual-paper', enabled: this.enabled && !this.disabledByConflict,
      paperOnly: true, realMoney: false, predictionMarketsSeparate: true,
      accounting: 'separate $1,000 simulated sub-portfolios; reference-price fills with 5 bps simulated slippage and displayed fees',
      limitations: 'Market stats are not executable quotes; upstream quote timestamp, funding and open interest are unavailable. Liquidation is detected only at sampled prices.',
      updatedAt: this.state.updatedAt, lastResearchAt: this.state.lastResearchAt,
      markets: this.state.markets.map(market => ({...market,
        source: {...market.source, kind: fresh(market, this.clock()) ? 'live'
          : market.source?.kind === 'unavailable' ? 'unavailable' : 'stale'}})),
      agents: AGENTS.map(agent => {
        const book = this.state.agents[agent.id];
        const positions = book.positions.map(position => {
          const market = prices.get(position.symbol);
          return {...position, mark: fresh(market, this.clock()) ? evaluatePaperPerp(position, market.priceUsd) : null};
        });
        const equityUsd = book.cashUsd + positions.reduce((sum, position) => sum + (position.mark?.equity ?? position.marginUsd), 0);
        return {id: agent.id, name: agent.name, method: agent.method, cashUsd: book.cashUsd,
          equityUsd: round(equityUsd, 4), positions, trades: book.trades.slice(-12).reverse(),
          decisions: book.decisions.slice(-6).reverse(), equityHistory: book.equityHistory.slice(-40)};
      })};
  }
}
