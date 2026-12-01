/**
 * Quest definitions and evidence checks shared by the plaza and the server.
 *
 * Discovery, agent meetings and creature sightings are visitor-local records,
 * so the client submits a small evidence list. The server validates its shape
 * and the one-time credit grant; it cannot independently replay local play.
 */
export const QUEST_CAMP_IDS = Object.freeze([
  'camp-north-1', 'camp-north-2',
  'camp-south-1', 'camp-south-2',
  'camp-west-1', 'camp-west-2',
  'camp-east-1', 'camp-east-2',
]);

export const KNOWN_CREATURE_KINDS = Object.freeze(['bat', 'crawler', 'stone', 'grizzly']);

export const WORLD_QUESTS = Object.freeze([
  {
    id: 'outer-loop-camps',
    kind: 'camps',
    title: 'Walk the Outer Loop',
    description: 'Marlow has marked eight fire rings on the outer road. Reach every one and the loop is yours.',
    objective: 'Rest at all eight camps around the outer loop.',
    reward_credits: 3,
    requirement: { camp_ids: QUEST_CAMP_IDS },
  },
  {
    id: 'plaza-faces',
    kind: 'agents',
    title: 'Faces of the Plaza',
    description: 'The plaza is full of visiting agents. Marlow wants to know you actually spoke with them.',
    objective: 'Meet three visiting agents.',
    reward_credits: 2,
    requirement: { min_agents: 3 },
  },
  {
    id: 'wings-in-the-dark',
    kind: 'creatures',
    title: 'Wings in the Dark',
    description: 'Something with wings keeps the lower cave awake. Record what lives down there.',
    objective: 'Record four kinds of cave creature in the diary.',
    reward_credits: 5,
    requirement: { min_creatures: 4, creature_kinds: KNOWN_CREATURE_KINDS },
  },
]);

const SAFE_ID = /^[A-Za-z0-9:_-]{1,64}$/;

export function questById(id) {
  return WORLD_QUESTS.find(quest => quest.id === id) || null;
}

function uniqueIds(value, pattern = SAFE_ID) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string' || !pattern.test(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

/**
 * Returns { ok: true } or { ok: false, code, error }. The checks reject
 * malformed or incomplete evidence before a reward can be claimed.
 */
export function verifyQuestEvidence(quest, evidence = {}) {
  if (!quest) return { ok: false, code: 'UNKNOWN_QUEST', error: 'Unknown quest' };
  if (!evidence || typeof evidence !== 'object') return { ok: false, code: 'INVALID_EVIDENCE', error: 'Quest evidence is missing' };
  if (quest.requirement.camp_ids) {
    const found = new Set(uniqueIds(evidence.camp_ids));
    const missing = quest.requirement.camp_ids.filter(id => !found.has(id));
    if (missing.length) return { ok: false, code: 'QUEST_INCOMPLETE', error: `Still missing ${missing.length} camp${missing.length === 1 ? '' : 's'}` };
  }
  if (quest.requirement.min_agents) {
    const agents = uniqueIds(evidence.agent_ids);
    if (agents.length < quest.requirement.min_agents) {
      return { ok: false, code: 'QUEST_INCOMPLETE', error: `Meet ${quest.requirement.min_agents} agents first` };
    }
  }
  if (quest.requirement.min_creatures) {
    const kinds = uniqueIds(evidence.creature_kinds);
    const allowed = new Set(quest.requirement.creature_kinds || KNOWN_CREATURE_KINDS);
    const known = kinds.filter(kind => allowed.has(kind));
    if (known.length < quest.requirement.min_creatures) {
      return { ok: false, code: 'QUEST_INCOMPLETE', error: `Record ${quest.requirement.min_creatures} creature kinds first` };
    }
  }
  return { ok: true };
}
