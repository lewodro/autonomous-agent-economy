import type { Position, Rect } from './model.js';

/**
 * The Agent Markets research wing is a connected room inside the Blockchain
 * House. It is deliberately a separate page from the five-exhibit hall so the
 * merged house contract, geometry and exterior artwork stay untouched.
 *
 * Each workstation is a real view onto the market-research backend: three
 * model agents, a live market observatory, the measured performance board and
 * the forecast commitment verifier. Nothing in the room signs a transaction.
 */
export interface ResearchWorkstation extends Rect {
  id: 'trader' | 'analyst' | 'quant' | 'observatory' | 'performance' | 'verification';
  label: string;
  short: string;
  accent: 'cyan' | 'amber' | 'violet';
  /** Walkable inspection point in front of the desk. */
  interaction: Position;
  /** Agent standing at the desk, when the station belongs to one. */
  agent?: 'trader' | 'analyst' | 'quant';
}

export const RESEARCH_WING = {
  width: 960, height: 560, tile: 32,
  spawn: { x: 480, y: 498 } as Position,
  exit: { x: 480, y: 540 } as Position,
  exitRadius: 34,
  interactionRadius: 50,
  houseHref: '/blockchain-house',
};

export const RESEARCH_WING_WALLS: Rect[] = [
  { x: 0, y: 0, width: 960, height: 64 },
  { x: 0, y: 528, width: 430, height: 32 },
  { x: 530, y: 528, width: 430, height: 32 },
  { x: 0, y: 64, width: 32, height: 464 },
  { x: 928, y: 64, width: 32, height: 464 },
];

/** Desk footprints use the same rectangles for art and collision. */
export const RESEARCH_WORKSTATIONS: ResearchWorkstation[] = [
  {
    id: 'trader', label: 'TRADER', short: 'Momentum and crowding',
    accent: 'amber',
    x: 92, y: 148, width: 156, height: 54,
    interaction: { x: 170, y: 224 }, agent: 'trader',
  },
  {
    id: 'analyst', label: 'ANALYST', short: 'Base rates and resolution rules',
    accent: 'violet',
    x: 402, y: 148, width: 156, height: 54,
    interaction: { x: 480, y: 224 }, agent: 'analyst',
  },
  {
    id: 'quant', label: 'QUANT', short: 'Reference classes and calibration',
    accent: 'cyan',
    x: 712, y: 148, width: 156, height: 54,
    interaction: { x: 790, y: 224 }, agent: 'quant',
  },
  {
    id: 'observatory', label: 'LIVE MARKET OBSERVATORY', short: 'Jupiter market data and history',
    accent: 'cyan',
    x: 380, y: 292, width: 200, height: 92,
    interaction: { x: 480, y: 404 },
  },
  {
    id: 'performance', label: 'AGENT PERFORMANCE', short: 'Brier, calibration, ROI and drawdown',
    accent: 'amber',
    x: 92, y: 326, width: 190, height: 78,
    interaction: { x: 187, y: 426 },
  },
  {
    id: 'verification', label: 'FORECAST VERIFICATION', short: 'Solana memo commitments and hashes',
    accent: 'violet',
    x: 678, y: 326, width: 190, height: 78,
    interaction: { x: 773, y: 426 },
  },
];

/** Small side consoles keep the room from reading as three desks in a void. */
export const RESEARCH_WING_FURNITURE: Rect[] = [
  { x: 64, y: 96, width: 54, height: 34 },
  { x: 842, y: 96, width: 54, height: 34 },
  { x: 64, y: 470, width: 92, height: 30 },
  { x: 804, y: 470, width: 92, height: 30 },
  { x: 300, y: 470, width: 54, height: 26 },
  { x: 606, y: 470, width: 54, height: 26 },
];

export const RESEARCH_AGENTS = [
  { id: 'trader', name: 'Trader', position: { x: 224, y: 218 } as Position, accent: 'amber' },
  { id: 'analyst', name: 'Analyst', position: { x: 534, y: 218 } as Position, accent: 'violet' },
  { id: 'quant', name: 'Quant', position: { x: 844, y: 218 } as Position, accent: 'cyan' },
] as const;

export function researchStationById(id: string): ResearchWorkstation | undefined {
  return RESEARCH_WORKSTATIONS.find(station => station.id === id);
}

export function nearResearchPoint(point: Position, target: Position, radius: number): boolean {
  return Math.hypot(point.x - target.x, point.y - target.y) <= radius;
}
