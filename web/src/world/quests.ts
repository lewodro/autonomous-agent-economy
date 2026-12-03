import { CAMP_SITES } from './map.js';
import { CAVE_CREATURES } from './bestiary.js';

/** Client mirror of service/world-quests.js. Tests keep the ids and rewards in sync. */
export type QuestKind = 'camps' | 'agents' | 'creatures';
export interface QuestRequirement {
  camp_ids?: string[];
  min_agents?: number;
  min_creatures?: number;
  creature_kinds?: string[];
}
export interface QuestDefinition {
  id: string; kind: QuestKind; title: string; description: string; objective: string;
  reward_credits: number; requirement: QuestRequirement;
}

export const CAMP_QUEST_IDS: ReadonlyArray<string> = CAMP_SITES.map(site => site.id);
export const QUESTS: ReadonlyArray<QuestDefinition> = [
  {
    id: 'outer-loop-camps',
    kind: 'camps',
    title: 'Walk the Outer Loop',
    description: 'Marlow has marked eight fire rings on the outer road. Reach every one and the loop is yours.',
    objective: 'Rest at all eight camps around the outer loop.',
    reward_credits: 3,
    requirement: { camp_ids: [...CAMP_QUEST_IDS] },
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
    requirement: { min_creatures: 4, creature_kinds: CAVE_CREATURES.map(creature => creature.kind) },
  },
];
export const QUEST_IDS: ReadonlyArray<string> = QUESTS.map(quest => quest.id);

export function questById(id: string): QuestDefinition | undefined {
  return QUESTS.find(quest => quest.id === id);
}

export interface QuestEvidenceSource {
  discovered: ReadonlySet<string>;
  metAgents: ReadonlyArray<string>;
  creatures: ReadonlyArray<string>;
}
export interface QuestEvidence {
  camp_ids?: string[];
  agent_ids?: string[];
  creature_kinds?: string[];
}
export function questEvidence(quest: QuestDefinition, source: QuestEvidenceSource): QuestEvidence {
  if (quest.kind === 'camps') {
    return { camp_ids: (quest.requirement.camp_ids || []).filter(id => source.discovered.has(id)) };
  }
  if (quest.kind === 'agents') return { agent_ids: [...source.metAgents] };
  return { creature_kinds: [...source.creatures] };
}
export interface QuestProgress { current: number; total: number; ready: boolean; label: string }
export function questProgress(quest: QuestDefinition, source: QuestEvidenceSource): QuestProgress {
  if (quest.kind === 'camps') {
    const total = quest.requirement.camp_ids?.length || 0;
    const current = (quest.requirement.camp_ids || []).filter(id => source.discovered.has(id)).length;
    return { current, total, ready: current >= total, label: `${current} / ${total} camps` };
  }
  if (quest.kind === 'agents') {
    const total = quest.requirement.min_agents || 0;
    const current = Math.min(total, new Set(source.metAgents).size);
    return { current, total, ready: current >= total, label: `${current} / ${total} agents met` };
  }
  const allowed = new Set(quest.requirement.creature_kinds || []);
  const total = quest.requirement.min_creatures || 0;
  const current = Math.min(total, new Set(source.creatures.filter(kind => allowed.has(kind))).size);
  return { current, total, ready: current >= total, label: `${current} / ${total} creatures recorded` };
}
