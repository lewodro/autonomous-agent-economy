/**
 * Replayable per-NPC Rivalry RPS.
 *
 * Pure game rules first; persistence and rendering stay at the edges. Nothing
 * here touches credits, inventory, equipment, trophies or economic state.
 */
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
