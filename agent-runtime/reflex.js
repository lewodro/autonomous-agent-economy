/**
 * Reflex layer: deterministic, zero-inference movement, combat, health,
 * gathering and survival decisions.
 *
 * These pure decisions are executed by the runtime against authoritative MCP
 * responses. They never call a model and remain safe when inference is
 * unavailable, rate-limited or over budget.
 */

export const REFLEX_POLICY_VERSION = 1;

/** Polling interval grows gradually so long walks do not flood observation. */
export function adaptivePollDelay(attempt, baseMs = 220, maxMs = 800) {
  return Math.min(maxMs, baseMs + Math.max(0, attempt) * 70);
}

export function caveNearestMonster(state) {
  const living = (state?.monsters || []).filter(monster => monster.alive);
  return living.reduce((best, monster) => {
    const distance = Math.hypot(monster.x - state.player.x, monster.y - state.player.y);
    return !best || distance < best.distance ? { monster, distance } : best;
  }, null);
}

/**
 * Choose the next cave action from authoritative state alone.
 * Returns a bounded directive consumed by the runtime executor.
 */
export function decideCaveStep({ state, behavior = {}, goalDepth = 1, loot = true, stopAfterKills = null, clearedFloors = [] } = {}) {
  if (!state || state.status === 'dead' || state.player_defeated) return { type: 'dead' };
  const level = state.level;
  const living = (state.monsters || []).filter(monster => monster.alive);
  const chestsLeft = (state.chests || []).some(chest => !chest.opened);
  const cleared = Boolean(state.cleared);
  const hp = state.player?.hp ?? 0;
  const potions = state.potion?.available ?? 0;
  const weapon = state.weapon || { range: 62 };
  const depth = Math.max(1, goalDepth);

  // Loot a known chest on deeper/extra floors before further fighting.
  if (chestsLeft && (level >= 2 || level > depth)) {
    return { type: 'loot_chest', level, finishIfBeyondGoal: level > depth };
  }

  if (cleared || living.length === 0) {
    if (level < depth && state.can_descend) return { type: 'descend', level, reason: 'deeper' };
    if (loot && level === 1 && state.can_descend && behavior.deep) return { type: 'descend', level, reason: 'loot' };
    if (chestsLeft) return { type: 'move_chest', level };
    if (cleared && !clearedFloors.includes(level)) return { type: 'floor_cleared', level };
    return { type: 'cease', reason: 'floor_done' };
  }

  if (stopAfterKills !== null && state.kills >= stopAfterKills) return { type: 'cease', reason: 'kill_quota' };

  if (hp <= (behavior.potionHp ?? 40) && potions > 0) return { type: 'use_potion' };
  if (hp <= (behavior.retreatHp ?? 34)) return { type: 'retreat' };
  if (hp <= (behavior.defendHp ?? 48)) return { type: 'defend' };

  const nearest = caveNearestMonster(state);
  if (!nearest) return { type: 'cease', reason: 'no_monster' };
  if (nearest.distance > weapon.range - 4) return { type: 'move_monster', nearest };
  return { type: 'attack', nearest };
}

/** Safe guard + retreat pair used once per cave demonstration. */
export function demoDefenseSequence() {
  return ['defend', 'retreat'];
}
