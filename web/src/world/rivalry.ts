/**
 * Replayable per-NPC Rivalry RPS.
 *
 * Pure game rules first; persistence and rendering stay at the edges. Nothing
 * here touches credits, inventory, equipment, trophies or economic state.
 */
import { speechStyle, type SpeechStyle } from './speech.js';
export const RPS_MOVES = ['rock', 'paper', 'scissors'] as const;
export type RpsMove = typeof RPS_MOVES[number];
export type RivalryRoundOutcome = 'win' | 'loss' | 'draw';
export type RivalryMatchOutcome = 'win' | 'loss';

export const RPS_MOVE_META: Readonly<Record<RpsMove, { label: string; icon: string; beats: RpsMove }>> = Object.freeze({
  rock: { label: 'Rock', icon: '🪨', beats: 'scissors' },
  paper: { label: 'Paper', icon: '📜', beats: 'rock' },
  scissors: { label: 'Scissors', icon: '✂️', beats: 'paper' },
});

/** `rock` beats `scissors`, `paper` beats `rock`, `scissors` beats `paper`. */
export function rivalryRoundOutcome(player: RpsMove, npc: RpsMove): RivalryRoundOutcome {
  if (player === npc) return 'draw';
  return RPS_MOVE_META[player].beats === npc ? 'win' : 'loss';
}

export interface RivalryRound { player: RpsMove; npc: RpsMove; outcome: RivalryRoundOutcome }
export interface RivalryMatchState {
  rounds: RivalryRound[];
  playerWins: number;
  npcWins: number;
  roundDraws: number;
  done: boolean;
  outcome: RivalryMatchOutcome | null;
}

export type RivalryStyle = SpeechStyle;
export function rivalryStyle(strategy = ''): RivalryStyle { return speechStyle(strategy); }

export const RIVALRY_STYLE_COPY: Readonly<Record<RivalryStyle, { label: string; hint: string }>> = Object.freeze({
  founder: { label: 'Builder', hint: 'Builds around paper and the way the conversation is shaping up.' },
  trader: { label: 'Trader', hint: 'Takes advantage quickly; scissors are the preferred opening.' },
  gambler: { label: 'Gambler', hint: 'Keeps you honest with unpredictable picks.' },
  analyst: { label: 'Analyst', hint: 'Studies your last move and answers it.' },
  defender: { label: 'Defender', hint: 'Holds rock and makes you work for an opening.' },
  strategist: { label: 'Strategist', hint: 'Rotates choices and looks for patterns.' },
  wildcard: { label: 'Wildcard', hint: 'Changes pace instead of settling into a habit.' },
});

function randomMove(random: () => number): RpsMove {
  const roll = Math.floor(random() * RPS_MOVES.length);
  return RPS_MOVES[Math.max(0, Math.min(RPS_MOVES.length - 1, roll))] ?? 'rock';
}

function winningMoveAgainst(target: RpsMove): RpsMove {
  return RPS_MOVES.find(move => RPS_MOVE_META[move].beats === target) ?? 'rock';
}

/** Strategy-flavored NPC choice. `random` is injectable for deterministic tests. */
export function chooseRivalryMove(
  style: RivalryStyle,
  playerHistory: readonly RpsMove[] = [],
  round = 0,
  random: () => number = Math.random,
): RpsMove {
  if (style === 'defender') return 'rock';
  if (style === 'founder') return 'paper';
  if (style === 'trader') return 'scissors';
  if (style === 'strategist') return RPS_MOVES[Math.abs(Math.trunc(round)) % RPS_MOVES.length] ?? 'rock';
  if (style === 'analyst') {
    const last = playerHistory.at(-1);
    return last ? winningMoveAgainst(last) : randomMove(random);
  }
  return randomMove(random);
}

export function emptyRivalryMatch(): RivalryMatchState {
  return { rounds: [], playerWins: 0, npcWins: 0, roundDraws: 0, done: false, outcome: null };
}

/* ------------------------------------------------------- persistent rivalries */
export const RIVALRY_STORAGE_KEY = 'last-seat-npc-rivalry-v1';
const MAX_RIVALRIES = 100;
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;

export interface NpcRivalryRecord {
  matches: number;
  wins: number;
  losses: number;
  currentStreak: number;
  bestStreak: number;
  lastPlayedAt: number | null;
}
export interface RivalryState { version: 1; agents: Record<string, NpcRivalryRecord> }
export type RivalryStorage = Pick<Storage, 'getItem' | 'setItem'>;

function emptyRivalryRecord(): NpcRivalryRecord {
  return { matches: 0, wins: 0, losses: 0, currentStreak: 0, bestStreak: 0, lastPlayedAt: null };
}
function count(value: unknown): number { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0; }
function parseRecord(value: unknown): NpcRivalryRecord {
  if (!value || typeof value !== 'object') return emptyRivalryRecord();
  const source = value as Partial<NpcRivalryRecord>;
  const wins = count(source.wins);
  const losses = count(source.losses);
  const currentStreak = Math.min(wins, count(source.currentStreak));
  const bestStreak = Math.max(currentStreak, Math.min(wins, count(source.bestStreak)));
  const lastPlayedAt = typeof source.lastPlayedAt === 'number' && Number.isFinite(source.lastPlayedAt) && source.lastPlayedAt > 0
    ? Math.floor(source.lastPlayedAt)
    : null;
  return { matches: wins + losses, wins, losses, currentStreak, bestStreak, lastPlayedAt };
}
export function emptyRivalryState(): RivalryState { return { version: 1, agents: Object.create(null) as Record<string, NpcRivalryRecord> }; }
export function parseRivalryState(value: unknown): RivalryState {
  const result = emptyRivalryState();
  if (!value || typeof value !== 'object') return result;
  const input = value as Partial<RivalryState>;
  if (input.version !== 1) return result;
  if (!input.agents || typeof input.agents !== 'object' || Array.isArray(input.agents)) return result;
  for (const [id, source] of Object.entries(input.agents)) {
    if (!SAFE_AGENT.test(id) || Object.prototype.hasOwnProperty.call(result.agents, id)) continue;
    result.agents[id] = parseRecord(source);
    if (Object.keys(result.agents).length >= MAX_RIVALRIES) break;
  }
  return result;
}
function browserStorage(): RivalryStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export function loadRivalryState(storage: RivalryStorage | null = browserStorage()): RivalryState {
  if (!storage) return emptyRivalryState();
  try {
    const raw = storage.getItem(RIVALRY_STORAGE_KEY);
    return raw ? parseRivalryState(JSON.parse(raw)) : emptyRivalryState();
  } catch { return emptyRivalryState(); }
}
export function saveRivalryState(state: RivalryState, storage: RivalryStorage | null = browserStorage()): RivalryState {
  const value = parseRivalryState(state);
  try { storage?.setItem(RIVALRY_STORAGE_KEY, JSON.stringify(value)); } catch { /* private browsing keeps in-memory state */ }
  return value;
}
export function rivalryRecordFor(state: RivalryState, npcId: string): NpcRivalryRecord {
  return { ...(Object.prototype.hasOwnProperty.call(state.agents, npcId) ? state.agents[npcId]! : emptyRivalryRecord()) };
}
export function recordRivalryMatch(
  state: RivalryState,
  npcId: string,
  outcome: RivalryMatchOutcome,
  now = Date.now(),
): RivalryState {
  if (!SAFE_AGENT.test(npcId)) return state;
  const previous = rivalryRecordFor(state, npcId);
  const won = outcome === 'win';
  const currentStreak = won ? previous.currentStreak + 1 : 0;
  const next: NpcRivalryRecord = {
    matches: previous.matches + 1,
    wins: previous.wins + (won ? 1 : 0),
    losses: previous.losses + (won ? 0 : 1),
    currentStreak,
    bestStreak: Math.max(previous.bestStreak, currentStreak),
    lastPlayedAt: Number.isFinite(now) ? Math.floor(now) : previous.lastPlayedAt,
  };
  const agents = { ...state.agents, [npcId]: next };
  if (!Object.prototype.hasOwnProperty.call(state.agents, npcId) && Object.keys(agents).length > MAX_RIVALRIES) return state;
  return { version: 1, agents };
}

/** Play one round. First to two round wins takes the match; draws are recorded. */
export function advanceRivalryMatch(
  state: RivalryMatchState,
  playerMove: RpsMove,
  npcMove: RpsMove,
): RivalryMatchState {
  if (state.done) return state;
  const outcome = rivalryRoundOutcome(playerMove, npcMove);
  const rounds = [...state.rounds, { player: playerMove, npc: npcMove, outcome }];
  const playerWins = state.playerWins + (outcome === 'win' ? 1 : 0);
  const npcWins = state.npcWins + (outcome === 'loss' ? 1 : 0);
  const roundDraws = state.roundDraws + (outcome === 'draw' ? 1 : 0);
  const done = playerWins >= 2 || npcWins >= 2;
  return {
    rounds,
    playerWins,
    npcWins,
    roundDraws,
    done,
    outcome: done ? (playerWins > npcWins ? 'win' : 'loss') : null,
  };
}
