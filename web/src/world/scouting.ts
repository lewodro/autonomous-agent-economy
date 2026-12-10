/**
 * Arena scouting: a small spectator activity layered on the real Survival
 * snapshot. Nothing is simulated here. A pick is settled only when the
 * authoritative match reports a final placement for that agent.
 */
export interface ScoutPick { agentId: string; name: string }
export interface ScoutResult { agentId: string; placement: number | null; hit: boolean; top3: boolean }
export interface ScoutRecord {
  matchId: string;
  picks: ScoutPick[];
  finished: boolean;
  results: ScoutResult[];
  score: number;
}
export interface ScoutStats { matches: number; picks: number; winners: number; top3: number; best: number }
export interface ScoutState { version: 1; matches: Record<string, ScoutRecord>; stats: ScoutStats }

export const SCOUT_LIMIT = 3;
export const SCOUT_STORAGE_KEY = 'last-seat-survival-scouts-v1';
const MATCH_LIMIT = 20;
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;

export function emptyScoutStats(): ScoutStats { return { matches: 0, picks: 0, winners: 0, top3: 0, best: 0 }; }
export function emptyScoutState(): ScoutState { return { version: 1, matches: {}, stats: emptyScoutStats() }; }

function count(value: unknown): number { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0; }
function parseRecord(value: unknown): ScoutRecord | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Partial<ScoutRecord>;
  if (typeof source.matchId !== 'string' || !SAFE_AGENT.test(source.matchId)) return null;
  const picks = Array.isArray(source.picks)
    ? source.picks.filter((pick): pick is ScoutPick => Boolean(pick && typeof pick.agentId === 'string' && SAFE_AGENT.test(pick.agentId) && typeof pick.name === 'string' && pick.name.length > 0 && pick.name.length <= 48)).slice(0, SCOUT_LIMIT)
    : [];
  const results = Array.isArray(source.results)
    ? source.results.filter((result): result is ScoutResult => Boolean(result && typeof result.agentId === 'string' && SAFE_AGENT.test(result.agentId)))
      .map(result => ({ agentId: result.agentId, placement: Number.isSafeInteger(result.placement) && (result.placement as number) > 0 ? result.placement as number : null, hit: result.hit === true, top3: result.top3 === true }))
    : [];
  return { matchId: source.matchId, picks, finished: source.finished === true, results, score: count(source.score) };
}
export function parseScoutState(value: unknown): ScoutState {
  const state = emptyScoutState();
  if (!value || typeof value !== 'object') return state;
  const input = value as Partial<ScoutState>;
  if (input.version !== 1 || !input.matches || typeof input.matches !== 'object' || Array.isArray(input.matches)) return state;
  const entries = Object.entries(input.matches).map(([key, record]) => [key, parseRecord(record)] as const)
    .filter((entry): entry is readonly [string, ScoutRecord] => Boolean(entry[1]))
    .slice(-MATCH_LIMIT);
  for (const [key, record] of entries) state.matches[key] = record;
  const stats = input.stats as Partial<ScoutStats> | undefined;
  state.stats = { matches: count(stats?.matches), picks: count(stats?.picks), winners: count(stats?.winners), top3: count(stats?.top3), best: count(stats?.best) };
  return state;
}
export type ScoutStorage = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): ScoutStorage | null { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } }
export function loadScoutState(storage: ScoutStorage | null = browserStorage()): ScoutState {
  if (!storage) return emptyScoutState();
  try { const raw = storage.getItem(SCOUT_STORAGE_KEY); return raw ? parseScoutState(JSON.parse(raw)) : emptyScoutState(); } catch { return emptyScoutState(); }
}
export function saveScoutState(state: ScoutState, storage: ScoutStorage | null = browserStorage()): ScoutState {
  const value = parseScoutState(state);
  try { storage?.setItem(SCOUT_STORAGE_KEY, JSON.stringify(value)); } catch { /* private browsing keeps in-memory state */ }
  return value;
}
export function scoutRecord(state: ScoutState, matchId: string): ScoutRecord {
  return state.matches[matchId] ?? { matchId, picks: [], finished: false, results: [], score: 0 };
}
/** Inspector button state. Eliminated agents already have a result, so they cannot be scouted. */
export function scoutButtonState(status: string, record: ScoutRecord, picked: boolean): { label: string; disabled: boolean } {
  const eliminated = status !== 'alive';
  const label = eliminated ? 'ELIMINATED' : record.finished ? 'SCOUTING CLOSED' : picked ? 'REMOVE PICK' : record.picks.length >= SCOUT_LIMIT ? 'PICKS FULL' : 'SCOUT';
  return { label, disabled: eliminated || record.finished || (!picked && record.picks.length >= SCOUT_LIMIT) };
}
/** Toggle one pick for the current match. Finished matches are immutable. */
export function toggleScoutPick(state: ScoutState, matchId: string, pick: ScoutPick): ScoutState {
  if (!SAFE_AGENT.test(matchId) || !SAFE_AGENT.test(pick.agentId) || !pick.name || pick.name.length > 48) return state;
  const record = scoutRecord(state, matchId);
  if (record.finished) return state;
  const existing = record.picks.some(value => value.agentId === pick.agentId);
  const picks = existing ? record.picks.filter(value => value.agentId !== pick.agentId) : [...record.picks, pick].slice(0, SCOUT_LIMIT);
  const matches = { ...state.matches, [matchId]: { ...record, picks } };
  return prune({ ...state, matches });
}
/** Settle once using real final placements; later calls are no-ops. */
export function settleScouts(state: ScoutState, matchId: string, placements: ReadonlyMap<string, number | null>): ScoutState {
  const record = scoutRecord(state, matchId);
  if (record.finished || !record.picks.length) return state;
  const results = record.picks.map(pick => {
    const placement = placements.get(pick.agentId) ?? null;
    return { agentId: pick.agentId, placement, hit: placement === 1, top3: placement !== null && placement <= 3 };
  });
  const score = results.reduce((total, result) => total + (result.placement === null ? 0 : Math.max(0, 21 - result.placement)), 0);
  const winners = results.filter(result => result.hit).length;
  const top3 = results.filter(result => result.top3).length;
  return prune({
    ...state,
    matches: { ...state.matches, [matchId]: { ...record, finished: true, results, score } },
    stats: {
      matches: state.stats.matches + 1,
      picks: state.stats.picks + results.length,
      winners: state.stats.winners + winners,
      top3: state.stats.top3 + top3,
      best: Math.max(state.stats.best, score),
    },
  });
}
function prune(state: ScoutState): ScoutState {
  const entries = Object.entries(state.matches).slice(-MATCH_LIMIT);
  return { ...state, matches: Object.fromEntries(entries) };
}
