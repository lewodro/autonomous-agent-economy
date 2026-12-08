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
