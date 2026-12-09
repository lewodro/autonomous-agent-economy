/**
 * Bridges browser-local gameplay state (Arena watchlist, NPC rivalry records,
 * preferences) to the signed-in account profile. Guests never leave this
 * browser; a first sign-in merges the local copy once and the server merge is
 * idempotent, so repeating it cannot duplicate competitive records.
 */
import { loadFollowing, saveFollowing } from './following.js';
import { loadRivalryState, saveRivalryState, type RivalryState } from './rivalry.js';

export type ArenaMode = 'survival' | 'rps' | 'tictactoe';
export interface GameplayPreferences {
  arenaMode?: ArenaMode | null;
  followingOnly?: boolean;
  survivalFocus?: string | null;
}
export interface GameplayProfile {
  watchlist: string[];
  rivalries: RivalryState['agents'];
  preferences: GameplayPreferences;
  updated_at?: string | null;
}

const IDENTITY_KEY = 'last-seat-gameplay-identity-v1';
const PREFERENCES_KEY = 'last-seat-gameplay-preferences-v1';
const CACHE_KEY = 'last-seat-gameplay-profile-v1';
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
function read<T>(key: string): T | null {
  try { const raw = storage()?.getItem(key); return raw ? JSON.parse(raw) as T : null; } catch { return null; }
}
function write(key: string, value: unknown): void {
  try { storage()?.setItem(key, JSON.stringify(value)); } catch { /* private browsing keeps the in-memory copy */ }
}
function cleanPreferences(value: unknown): GameplayPreferences {
  if (!value || typeof value !== 'object') return {};
  const source = value as GameplayPreferences;
  const preferences: GameplayPreferences = {};
  if (source.arenaMode === 'survival' || source.arenaMode === 'rps' || source.arenaMode === 'tictactoe') preferences.arenaMode = source.arenaMode;
  if (typeof source.followingOnly === 'boolean') preferences.followingOnly = source.followingOnly;
  if (typeof source.survivalFocus === 'string' && SAFE_AGENT.test(source.survivalFocus)) preferences.survivalFocus = source.survivalFocus;
  return preferences;
}
function cleanProfile(value: unknown): GameplayProfile | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Partial<GameplayProfile>;
  const watchlist = Array.isArray(source.watchlist)
    ? [...new Set(source.watchlist.filter((id): id is string => typeof id === 'string' && SAFE_AGENT.test(id)))].slice(0, 24)
    : [];
  const rivalries = source.rivalries && typeof source.rivalries === 'object' ? source.rivalries : {};
  return { watchlist, rivalries, preferences: cleanPreferences(source.preferences), updated_at: typeof source.updated_at === 'string' ? source.updated_at : null };
}
export function loadPreferences(): GameplayPreferences {
  return cleanPreferences(read<unknown>(PREFERENCES_KEY));
}
export function savePreferences(preferences: GameplayPreferences): GameplayPreferences {
  const value = cleanPreferences(preferences);
  write(PREFERENCES_KEY, value);
  return value;
}
function localProfile(): GameplayProfile {
  const rivalry = loadRivalryState();
  return { watchlist: loadFollowing(), rivalries: rivalry.agents, preferences: loadPreferences(), updated_at: null };
}
function writeLocal(profile: GameplayProfile): void {
  saveFollowing(profile.watchlist);
  saveRivalryState({ version: 1, agents: profile.rivalries });
  savePreferences(profile.preferences);
  write(CACHE_KEY, profile);
}
function meaningful(profile: GameplayProfile): boolean {
  return profile.watchlist.length > 0 || Object.keys(profile.rivalries).length > 0 || Object.keys(profile.preferences).length > 0;
}
function identityMode(): string | null {
  try { return storage()?.getItem(IDENTITY_KEY) ?? null; } catch { return null; }
}
function setIdentityMode(mode: 'guest' | 'account'): void {
  try { storage()?.setItem(IDENTITY_KEY, mode); } catch { /* ignored */ }
}
async function requestProfile(payload?: Record<string, unknown>): Promise<{ signed_in: boolean; profile?: GameplayProfile | null; saved?: boolean } | null> {
  try {
    const response = await fetch('/api/world/gameplay', payload
      ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
      : { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return await response.json() as { signed_in: boolean; profile?: GameplayProfile | null; saved?: boolean };
  } catch {
    return null;
  }
}

let syncTask: Promise<GameplayProfile | null> | null = null;
/** Load the account profile once per page; guests keep their browser-local copy. */
export function syncGameplayProfile(): Promise<GameplayProfile | null> {
  if (syncTask) return syncTask;
  syncTask = (async () => {
    const mode = identityMode();
    const remote = await requestProfile();
    if (!remote) return null;
    if (!remote.signed_in) {
      // A signed-out visitor must not inherit the previous account's cached
      // watchlist or rivalries. Genuine guest data (mode was never account) stays.
      if (mode === 'account') {
        writeLocal({ watchlist: [], rivalries: {}, preferences: loadPreferences(), updated_at: null });
      }
      setIdentityMode('guest');
      return null;
    }
    let profile = cleanProfile(remote.profile);
    const local = localProfile();
    if (mode !== 'account' && meaningful(local)) {
      const merged = await requestProfile({ action: 'migrate', profile: local });
      profile = cleanProfile(merged?.profile) ?? profile;
    }
    setIdentityMode('account');
    if (profile) writeLocal(profile);
    return profile;
  })().finally(() => { syncTask = null; });
  return syncTask;
}

/** Fire-and-forget write for a signed-in account; the local copy already changed. */
export function publishGameplay(payload: Record<string, unknown>): void {
  if (identityMode() !== 'account') return;
  void requestProfile(payload).then(result => {
    const profile = cleanProfile(result?.profile);
    if (profile) writeLocal(profile);
  });
}
export function publishPreference(key: keyof GameplayPreferences, value: GameplayPreferences[keyof GameplayPreferences]): void {
  savePreferences({ ...loadPreferences(), [key]: value });
  publishGameplay({ action: 'preference', key, value });
}
