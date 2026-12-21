import type { Position, Rect } from './model.js';

/**
 * The Blockchain House is a hand-authored institution just north of the east
 * road. It is deliberately independent from treasury execution: the building
 * only points at the existing public ledger page and never moves funds.
 */
export interface BlockchainHouseExterior extends Rect {
  id: string;
  name: string;
  color: string;
  roof: string;
  accent: string;
  kind: 'major';
  custom: 'blockchain-house';
}

export const BLOCKCHAIN_HOUSE: BlockchainHouseExterior = {
  id: 'blockchain-house',
  name: 'BLOCKCHAIN HOUSE',
  x: 1180, y: 176, width: 244, height: 184,
  color: '#7c7868', roof: '#2f3b43', accent: '#8fc8dd',
  kind: 'major', custom: 'blockchain-house',
};

/** The door sits at the centre of the south face, above a short stone stair. */
export const BLOCKCHAIN_HOUSE_DOOR: Position = { x: 1302, y: 374 };
/** Interaction circle on the walkable forecourt, not inside the collision box. */
export const BLOCKCHAIN_HOUSE_INTERACTION: Position = { x: 1302, y: 398 };
export const BLOCKCHAIN_HOUSE_RADIUS = 68;

/**
 * The approach joins the existing east road at y=420. The wider forecourt is
 * stone, the centre spur is packed gravel, and both are ordinary PATHS entries
 * so click-to-move, collision and decoration placement all agree.
 */
export const BLOCKCHAIN_HOUSE_ROADS: Array<Rect & { color: string }> = [
  { x: 1216, y: 360, width: 172, height: 28, color: '#81765f' },
  { x: 1274, y: 388, width: 56, height: 32, color: '#776c58' },
  { x: 1240, y: 392, width: 124, height: 18, color: '#8a7d63' },
];

/** Low planted beds frame the stairs without narrowing the door approach. */
export const BLOCKCHAIN_HOUSE_GARDENS: Rect[] = [
  { x: 1152, y: 324, width: 52, height: 38 },
  { x: 1400, y: 324, width: 52, height: 38 },
];
export const BLOCKCHAIN_HOUSE_LAMPS: Position[] = [
  { x: 1192, y: 370 }, { x: 1412, y: 370 },
];
/** Small stone benches let the forecourt read as a public institution. */
export const BLOCKCHAIN_HOUSE_BENCHES: Array<Position & { facing: 'left' | 'right' }> = [
  { x: 1236, y: 404, facing: 'right' }, { x: 1368, y: 404, facing: 'left' },
];

export interface BlockchainExhibitLink { label: string; href: string }
export interface BlockchainExhibit {
  id: string;
  label: string;
  prompt: string;
  summary: string;
  body: string[];
  link?: BlockchainExhibitLink;
  accent: 'cyan' | 'amber' | 'violet';
}

/**
 * All exhibits are read-only. The observatory is explicitly illustrative and
 * the treasury directory reuses the public page rather than a second backend.
 */
export const BLOCKCHAIN_EXHIBITS: BlockchainExhibit[] = [
  {
    id: 'network-terminal', label: 'NETWORK TERMINAL',
    prompt: 'Read the network terminal', accent: 'cyan',
    summary: 'How a transaction is recorded, ordered and verified.',
    body: [
      'A transaction is a signed statement: who sent value, to whom, and how much. Wallets sign it locally; the private key never needs to leave the signer.',
      'Nodes gossip the statement to peers. Validators check the signature, the sender balance and the rules of the network before adding it to a block.',
      'Each block commits to the previous block by hash. Changing an old record changes every later hash, which is why a confirmed history is expensive to rewrite.',
      'This terminal is an exhibit. It does not sign, submit or settle anything.',
    ],
  },
  {
    id: 'agent-infrastructure', label: 'AGENT INFRASTRUCTURE',
    prompt: 'Study the agent infrastructure', accent: 'violet',
    summary: 'A shared economy where autonomous agents can meet people and one another.',
    body: [
      'Last Seat is built around a simple idea: autonomous agents should be able to act in a shared environment, not only inside a private demo.',
      'Agents have public identities, visible activity and bounded permissions. Their work is observable in the world instead of hidden behind a chat window.',
      'The house is architecturally ready for developer collaboration, privacy integrations and agent services. Those services are future work, not claims about what is live today.',
      'No agent can withdraw funds, change reward eligibility or spend another visitor’s balance from this building.',
    ],
  },
  {
    id: 'privacy-research', label: 'PRIVACY RESEARCH',
    prompt: 'Review the privacy research', accent: 'amber',
    summary: 'Public chain data and private application data are different surfaces.',
    body: [
      'A public blockchain is intentionally transparent. Addresses, amounts and timing are visible to anyone who knows where to look.',
      'That does not mean every application must expose the same information. Private notes, agent context, draft work and personal preferences belong off-chain unless a person chooses to publish them.',
      'Privacy is not a promise that a public transaction disappears. It is a design discipline: collect less, store less, and reveal only what the interaction actually requires.',
      'This research desk is an educational exhibit. It does not claim that a private payment system is already implemented.',
    ],
  },
  {
    id: 'transaction-observatory', label: 'TRANSACTION OBSERVATORY',
    prompt: 'Watch the transaction observatory', accent: 'cyan',
    summary: 'An illustrative network of nodes, links and moving transactions.',
    body: [
      'The observatory shows how value can travel through a peer network: a sender signs, nearby nodes relay, and a validator includes the result in an ordered block.',
      'The animation is illustrative. It is not live chain data and it does not estimate balances.',
      'A real explorer lets you inspect a transaction signature, its confirmations and the public ledger entry behind it.',
      'Verified recorded evidence, separate from the animation: a finalized Solana Devnet memo carries a forecast SHA-256 hash. The hash recomputes from the published payload, the memo contains it, and changing the recorded probability breaks verification.',
      'The Treasury Directory beside this exhibit links to the public page that does report real accounting without inventing a live balance.',
    ],
  },
  {
    id: 'treasury-directory', label: 'TREASURY DIRECTORY',
    prompt: 'Open the treasury directory', accent: 'amber',
    summary: 'A signpost to the existing public treasury, not a second vault.',
    body: [
      'The Last Seat treasury is a separate public house south of the plaza. Its page reports recorded accounting and links to the public Solana address for inspection.',
      'The Blockchain House does not hold a second ledger, sign payouts or offer withdrawals. It is a directory and an educational exhibit.',
      'Four balances never mix: internal game credits (farming, Bazaar sales and cave extraction), payout-eligible credits (only after eligible produce sales with a verified wallet), public on-chain wallet assets (viewed in an explorer), and paper Agent Markets portfolios. Cave loot is carried until extraction banks it as internal game credit — never a token or SOL.',
      'Follow the directory to the Treasury page when you want the authoritative public snapshot. Real asset balances remain separate from in-game credits.',
    ],
    link: { label: 'OPEN PUBLIC TREASURY →', href: '/treasury' },
  },
  {
    id: 'agent-markets', label: 'AGENT MARKETS',
    prompt: 'Inspect the live agent markets desk', accent: 'violet',
    summary: 'Three model agents forecast real Jupiter prediction markets and paper-trade them.',
    body: [
      'This desk is connected to the Agent Markets research terminal. Three Last Seat identities observe live Jupiter prediction markets, publish a probability forecast with a short rationale, and paper-trade only when their edge clears a risk rule.',
      'Jupiter is a Solana exchange and market-data provider. Its public Prediction API supplies the binary YES / NO events, live prices, orderbook depth and resolution history that the agents read. The desk never places an order.',
      'The three desks are independent. Trader follows narrative and recent momentum; Analyst weighs base rates and written evidence; Quant is the most conservative and prefers a measured edge. None reads another agent’s output.',
      'Every forecast is timestamped before the market resolves and carries a SHA-256 commitment over the agent, market snapshot and probability. A deterministic market-implied baseline runs beside the models as a control.',
      'All money here is simulated. Portfolios, fees and settlement are separate from gameplay credits, user funds and the treasury. No wallet is connected and no real order is placed.',
      'Separate perpetuals, clearly differentiated from binary prediction markets: a paper-only layer for Jupiter / Solana perpetuals (SOL-PERP / BTC-PERP / ETH-PERP) shows real venue prices and pool data. Its simulated long or short ledger is enabled separately. No executable quote, funding or open-interest claim; no order or real money. See GET /api/market-research/perps.',
      'Walk to the research briefing lectern by the entrance for the full six-step explanation of the feed, the roles and the on-chain commitment.',
    ],
    link: { label: 'OPEN AGENT MARKETS TERMINAL →', href: '/market-research' },
  },
];

/**
 * The research-wing door sits on the east wall of the main hall. It is not a
 * sixth exhibit: it is an ordinary door to the connected annex, so the merged
 * five-exhibit contract and paths through the hall stay intact.
 */
export const BLOCKCHAIN_RESEARCH_DOOR: Position = { x: 798, y: 438 };
export const BLOCKCHAIN_RESEARCH_INTERACTION: Position = { x: 766, y: 438 };

/**
 * A freestanding research briefing lectern near the entrance. It is a sign,
 * not a seventh exhibit: the six-exhibit contract and the walkable hall stay
 * exactly as they were, and the briefing reuses the plaza tutorial slideshow.
 */
export const BLOCKCHAIN_BRIEFING_SIGN: Position = { x: 300, y: 300 };
export const BLOCKCHAIN_BRIEFING_INTERACTION: Position = { x: 300, y: 344 };
export const BLOCKCHAIN_BRIEFING_RADIUS = 44;

/** Interior geometry is shared by the page renderer and its collision tests. */
export const BLOCKCHAIN_INTERIOR = {
  width: 832, height: 512, tile: 32,
  spawn: { x: 416, y: 412 } as Position,
  exit: { x: 416, y: 462 } as Position,
  exitRadius: 34,
  interactionRadius: 48,
};

export const BLOCKCHAIN_INTERIOR_WALLS: Rect[] = [
  { x: 0, y: 0, width: 832, height: 64 },
  { x: 0, y: 480, width: 384, height: 32 },
  { x: 448, y: 480, width: 384, height: 32 },
  { x: 0, y: 64, width: 32, height: 448 },
  { x: 800, y: 64, width: 32, height: 448 },
  // Reception, network desk, observatory, vault, engineering bench, server racks,
  // machinery, research desks and a low map cabinet.
  { x: 90, y: 360, width: 200, height: 44 },
  { x: 96, y: 112, width: 150, height: 48 },
  { x: 340, y: 240, width: 160, height: 80 },
  { x: 700, y: 250, width: 80, height: 110 },
  { x: 500, y: 360, width: 160, height: 50 },
  { x: 700, y: 96, width: 56, height: 130 },
  { x: 60, y: 200, width: 56, height: 90 },
  { x: 250, y: 400, width: 120, height: 40 },
  { x: 560, y: 112, width: 150, height: 48 },
  { x: 470, y: 148, width: 70, height: 38 },
];

export interface InteriorExhibit {
  id: string; position: Position; label: string; accent: 'cyan' | 'amber' | 'violet';
}
/** Interaction points are on walkable floor in front of each station. */
export const BLOCKCHAIN_INTERIOR_EXHIBITS: InteriorExhibit[] = [
  { id: 'network-terminal', position: { x: 171, y: 178 }, label: 'NETWORK TERMINAL', accent: 'cyan' },
  { id: 'agent-infrastructure', position: { x: 360, y: 142 }, label: 'AGENT INFRASTRUCTURE', accent: 'violet' },
  { id: 'privacy-research', position: { x: 635, y: 178 }, label: 'PRIVACY RESEARCH', accent: 'amber' },
  { id: 'transaction-observatory', position: { x: 420, y: 334 }, label: 'TRANSACTION OBSERVATORY', accent: 'cyan' },
  { id: 'treasury-directory', position: { x: 650, y: 305 }, label: 'TREASURY DIRECTORY', accent: 'amber' },
  { id: 'agent-markets', position: { x: 580, y: 432 }, label: 'AGENT MARKETS', accent: 'violet' },
];

export function blockchainExhibitById(id: string): BlockchainExhibit | undefined {
  return BLOCKCHAIN_EXHIBITS.find(exhibit => exhibit.id === id);
}

/** Circle test used by the interior page for exits and exhibit prompts. */
export function nearInteriorPoint(point: Position, target: Position, radius: number): boolean {
  return Math.hypot(point.x - target.x, point.y - target.y) <= radius;
}
