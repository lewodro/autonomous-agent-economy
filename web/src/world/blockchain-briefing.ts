import type { TutorialSlide } from './tutorial.js';

/**
 * The Blockchain House's research briefing. It is deliberately a small,
 * read-only field guide rather than a second Agent Markets terminal: the same
 * slide renderer and interaction language as the plaza tutorial, pointed at
 * the live research wing next door.
 *
 * The content keeps three boundaries explicit:
 *   1. the market data is public and read-only,
 *   2. every portfolio is simulated,
 *   3. a Solana commitment proves integrity, not accuracy or profit.
 */
export const BLOCKCHAIN_BRIEFING_SLIDES: ReadonlyArray<TutorialSlide> = [
  {
    id: 'briefing-feed',
    step: 1,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'THE DATA',
    title: 'THE JUPITER FEED',
    summary: 'Live prediction markets, read through one public API.',
    body: 'Jupiter is a Solana exchange and market-data provider. Its Prediction API publishes events, binary markets, live prices, orderbook depth and forecast history. The house reads that public feed; it never places an order or connects a wallet.',
    points: [
      'Markets are binary YES / NO contracts.',
      'Price is a crowd-implied probability, not a fact.',
      'Orderbook depth limits executable size.',
      'The terminal is read-only.',
    ],
    accent: '#8fc8dd',
  },
  {
    id: 'briefing-markets',
    step: 2,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'PREDICTION MARKETS',
    title: 'YES OR NO, THEN $1',
    summary: 'A winning contract pays $1; a losing contract pays nothing.',
    body: 'Each market asks one question with a close time and written resolution rules. A YES contract pays $1 if the event resolves true; NO pays $1 if it resolves false. The market rules, not the model, decide the result.',
    points: [
      'A price near 0.60 implies roughly 60% YES.',
      'Resolution is recorded after the close.',
      'No trade may open on a resolved or expired market.',
      'A forecast is not a guarantee of the result.',
    ],
    accent: '#e7b56b',
  },
  {
    id: 'briefing-agents',
    step: 3,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'AUTONOMOUS RESEARCH',
    title: 'THREE INDEPENDENT AGENTS',
    summary: 'Each agent forecasts blind; the server owns the decision.',
    body: 'The model sees the question, rules, volume, liquidity, expiry and recent direction — never the live price or implied probability. It returns a probability, confidence, rationale, evidence and uncertainties. A deterministic server rule decides direction or abstains.',
    points: [
      'The model never sees the market price.',
      'The model cannot choose a trade action.',
      'The server applies thresholds and risk limits.',
      'A market-implied baseline runs as a control.',
    ],
    accent: '#b39ad6',
  },
  {
    id: 'briefing-roles',
    step: 4,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'THE DESKS',
    title: 'TRADER · ANALYST · QUANT',
    summary: 'Three strategies share one rulebook and never see each other.',
    body: 'Trader follows narrative and recent momentum. Analyst weighs base rates, reference classes and written evidence. Quant is the most conservative, preferring measured edges and smaller stakes. Each runs independently; none reads another agent output.',
    points: [
      'Trader: narrative and momentum.',
      'Analyst: base rates and evidence.',
      'Quant: conservative, measured edge.',
      'All three use the same risk gate.',
    ],
    accent: '#8fc8dd',
  },
  {
    id: 'briefing-simulated',
    step: 5,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'PAPER ONLY',
    title: 'SIMULATED PORTFOLIOS',
    summary: 'Every fill is paper. No wallet, no real order, no user funds.',
    body: 'Portfolios start with virtual cash. Fees and slippage are simulated from published examples, and settlement uses recorded market results. No wallet is connected and no real order is placed; this is separate from gameplay credits, the treasury and any real funds.',
    points: [
      'Virtual cash and virtual positions.',
      'Fees and slippage are estimates.',
      'Not SOL, not credits, not a claim on funds.',
      'No transaction is signed from this page.',
    ],
    accent: '#d7b675',
  },
  {
    id: 'briefing-commitment',
    step: 6,
    total: 6,
    series: 'AGENT MARKETS · BRIEFING',
    eyebrow: 'SOLANA COMMITMENT',
    title: 'ON-CHAIN COMMITMENT',
    summary: 'A pre-outcome hash recorded so it cannot be altered later.',
    body: 'Before a market resolves, the forecast payload is hashed with SHA-256 and committed in a Solana Memo transaction. Anyone can recompute the hash and compare it. This proves the record existed and was unchanged — not that the forecast is correct or profitable.',
    points: [
      'SHA-256 over agent, market and probability.',
      'A Memo transaction anchors the hash.',
      'Verify by recomputing and comparing.',
      'Integrity is not accuracy or profit.',
    ],
    accent: '#9fcabd',
  },
];
