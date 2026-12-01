import { QUEST_IDS } from './quests.js';

/**
 * The visitor diary records what this browser has actually met. Discoveries
 * live in explore.ts, creatures in bestiary.ts, and agents plus quest progress
 * here, so the diary can present one consistent local history.
 */
export interface DiaryQuestRecord {
  status: 'active' | 'complete';
  accepted_at: number;
  completed_at?: number;
}
export interface DiaryState {
  version: 1;
  agents: string[];
  quests: Record<string, DiaryQuestRecord>;
}
export const DIARY_STORAGE_KEY = 'agent-world-diary-v1';
const SAFE_AGENT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;
const QUEST_SET = new Set(QUEST_IDS);

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
export function emptyDiary(): DiaryState {
  return { version: 1, agents: [], quests: {} };
}
export function parseDiary(value: unknown): DiaryState {
  const result = emptyDiary();
  if (!value || typeof value !== 'object') return result;
  const input = value as Partial<DiaryState>;
  if (Array.isArray(input.agents)) {
    const seen = new Set<string>();
    for (const item of input.agents) {
      if (typeof item !== 'string' || !SAFE_AGENT.test(item) || seen.has(item)) continue;
      seen.add(item);
      result.agents.push(item);
      if (result.agents.length >= 100) break;
    }
  }
  if (input.quests && typeof input.quests === 'object') {
    for (const [id, record] of Object.entries(input.quests)) {
      if (!QUEST_SET.has(id) || !record || typeof record !== 'object') continue;
      const status = record.status === 'complete' ? 'complete' : record.status === 'active' ? 'active' : null;
      if (!status) continue;
      const accepted = Number(record.accepted_at);
      result.quests[id] = {
        status,
        accepted_at: Number.isFinite(accepted) ? accepted : 0,
        ...(status === 'complete' && Number.isFinite(Number(record.completed_at)) ? { completed_at: Number(record.completed_at) } : {}),
      };
    }
  }
  return result;
}
export function loadDiary(storage: StorageLike | null = browserStorage()): DiaryState {
  if (!storage) return emptyDiary();
  try {
    const raw = storage.getItem(DIARY_STORAGE_KEY);
    return raw ? parseDiary(JSON.parse(raw)) : emptyDiary();
  } catch {
    return emptyDiary();
  }
}
export function saveDiary(state: DiaryState, storage: StorageLike | null = browserStorage()): DiaryState {
  const value = parseDiary(state);
  try {
    storage?.setItem(DIARY_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private browsing can reject writes; the in-memory diary still works.
  }
  return value;
}
/** Returns true only when this agent was not already recorded. */
export function addMetAgent(state: DiaryState, agentId: string, now = Date.now()): { state: DiaryState; added: boolean } {
  if (!SAFE_AGENT.test(agentId) || state.agents.includes(agentId) || state.agents.length >= 100) return { state, added: false };
  return { state: { ...state, agents: [...state.agents, agentId] }, added: true };
}
export function setQuestStatus(state: DiaryState, questId: string, status: 'active' | 'complete', now = Date.now()): DiaryState {
  if (!QUEST_SET.has(questId)) return state;
  const current = state.quests[questId];
  if (current?.status === 'complete') return state;
  const acceptedAt = current?.accepted_at || now;
  return {
    ...state,
    quests: {
      ...state.quests,
      [questId]: { status, accepted_at: acceptedAt, ...(status === 'complete' ? { completed_at: now } : {}) },
    },
  };
}
export function mergeServerQuests(state: DiaryState, completed: Record<string, unknown> | undefined, now = Date.now()): DiaryState {
  let next = state;
  for (const id of Object.keys(completed || {})) {
    if (!QUEST_SET.has(id)) continue;
    next = setQuestStatus(next, id, 'complete', now);
  }
  return next;
}
