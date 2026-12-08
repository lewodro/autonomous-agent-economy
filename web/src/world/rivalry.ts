/**
 * Replayable per-NPC Rivalry RPS.
 *
 * Pure game rules first; persistence and rendering stay at the edges. Nothing
 * here touches credits, inventory, equipment, trophies or economic state.
 */
export const RPS_MOVES = ['rock', 'paper', 'scissors'] as const;
export type RpsMove = typeof RPS_MOVES[number];
export type RivalryRoundOutcome = 'win' | 'loss' | 'draw';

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
