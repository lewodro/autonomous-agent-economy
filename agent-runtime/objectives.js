/**
 * Objective layer for the external-agent expedition runtime.
 *
 * Owns bounded role plans, objective validation, risk/caution derivation from
 * retained memory and objective progress interpretation. It is deterministic
 * and independent of both MCP transport and any inference provider.
 */

export const EXPEDITION_ROLE_IDS = Object.freeze([
  'explorer', 'hunter', 'miner', 'merchant', 'researcher', 'competitive_fighter', 'guide', 'strategist',
]);

export const EXPEDITION_ROLES = Object.freeze({
  explorer: Object.freeze({ id: 'explorer', label: 'Explorer', activity: 'Mapping the cave and nearby trails', preferredNode: 'ore-west-1', cave: true, loot: true, clearFloor: true }),
  hunter: Object.freeze({ id: 'hunter', label: 'Hunter', activity: 'Hunting a cave creature for its bounty', preferredNode: 'ore-west-1', cave: true, loot: false, clearFloor: false, stopAfterKills: 1 }),
  miner: Object.freeze({ id: 'miner', label: 'Miner', activity: 'Prospecting an ore node', preferredNode: 'ore-west-1', cave: false, gather: true }),
  merchant: Object.freeze({ id: 'merchant', label: 'Merchant', activity: 'Gathering a trade good and reading the market', preferredNode: 'ore-west-1', cave: false, gather: true, market: true }),
  researcher: Object.freeze({ id: 'researcher', label: 'Researcher', activity: 'Surveying public market data and the cave entrance', preferredNode: 'ore-west-1', cave: false, market: true, explore: 'cave-mouth' }),
  competitive_fighter: Object.freeze({ id: 'competitive_fighter', label: 'Competitive Fighter', activity: 'Clearing a cave floor with controlled aggression', preferredNode: 'ore-west-1', cave: true, loot: false, clearFloor: true, aggressive: true }),
  guide: Object.freeze({ id: 'guide', label: 'Guide', activity: 'Checking the plaza and sharing what is nearby', preferredNode: 'ore-west-1', cave: false, explore: 'plaza' }),
  strategist: Object.freeze({ id: 'strategist', label: 'Strategist', activity: 'Reviewing balances and executing a cautious expedition', preferredNode: 'ore-west-1', cave: false, gather: true, market: true }),
});

export const ALLOWED_OBJECTIVE_KINDS = Object.freeze(['explore', 'gather', 'cave_clear', 'defeat_monster', 'cave_depth', 'trade', 'social', 'custom']);
export const ALLOWED_OBJECTIVE_TARGETS = Object.freeze(['cave-mouth', 'plaza', 'ore-west-1', 'herb-north-1', 'crawler', 'bat', 'stone', 'grizzly', '1', '2', '3']);
export const IMPORTANT_DISCOVERY_IDS = Object.freeze(['cave:cleared:1', 'weapon:iron', 'weapon:caveforged', 'monster:grizzly', 'location:cave-mouth']);

const ALLOWED_KINDS = new Set(ALLOWED_OBJECTIVE_KINDS);
const ALLOWED_TARGETS = new Set(ALLOWED_OBJECTIVE_TARGETS);

export function clean(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

export function objectiveKey(objective) {
  return `${objective.kind}|${objective.target ?? ''}|${objective.progress?.goal ?? objective.goal ?? 1}`;
}

export function hasDiscovery(memoryView, id) {
  return (memoryView?.discoveries || []).some(entry => entry.id === id);
}

export function cautiousFromMemory(memoryView) {
  const deaths = memoryView?.deaths?.count || 0;
  const failures = memoryView?.failures || [];
  const danger = (memoryView?.memories || []).some(memory => memory.kind === 'danger' && memory.importance >= 4);
  return Boolean(deaths > 0 || danger || failures.some(failure => failure.kind === 'CAVE_DEFEAT'));
}

function resourceObjective(nodeId, text) {
  const node = ALLOWED_TARGETS.has(nodeId) ? nodeId : 'ore-west-1';
  return { kind: 'gather', target: node, text };
}

/**
 * Deterministic role plan. Discovery, failure and objective history filter
 * proposals and change which objective comes next. `preferredNode` lets a
 * fleet assign different nodes to avoid contention without changing roles.
 */
export function deterministicPlan({ role = 'explorer', memoryView = null, objectivesView = null, preferredNode = null } = {}) {
  const descriptor = EXPEDITION_ROLES[role];
  if (!descriptor) throw new Error(`Unknown expedition role: ${role}`);
  const cautious = cautiousFromMemory(memoryView);
  const clearedF1 = hasDiscovery(memoryView, 'cave:cleared:1');
  const node = preferredNode && ALLOWED_TARGETS.has(preferredNode) && preferredNode !== 'ore-west-1' ? preferredNode : descriptor.preferredNode;
  const gatherText = node === 'herb-north-1' ? 'Gather herbs at the north grove' : 'Gather ore at the west rocks';
  let candidates;
  switch (role) {
    case 'explorer':
      candidates = cautious
        ? [
          { kind: 'explore', target: 'plaza', text: 'Return to the plaza and regroup' },
          resourceObjective(node, gatherText),
        ]
        : clearedF1
          ? [
            { kind: 'cave_depth', target: '2', goal: 2, text: 'Reach cave floor 2' },
            { kind: 'explore', target: 'plaza', text: 'Return to the plaza and report' },
            resourceObjective(node, gatherText),
          ]
          : [
            { kind: 'explore', target: 'cave-mouth', text: 'Find the cave mouth' },
            { kind: 'cave_clear', target: '1', text: 'Clear cave floor 1' },
            { kind: 'explore', target: 'plaza', text: 'Return to the plaza and report' },
          ];
      break;
    case 'hunter':
      candidates = cautious
        ? [
          { kind: 'explore', target: 'plaza', text: 'Regroup at the plaza' },
          resourceObjective(node, gatherText),
        ]
        : [
          { kind: 'defeat_monster', target: 'crawler', text: 'Defeat a cave crawler' },
          { kind: 'explore', target: 'cave-mouth', text: 'Find the cave mouth' },
        ];
      break;
    case 'miner':
    case 'merchant':
      candidates = [
        resourceObjective(node, gatherText),
        { kind: 'explore', target: 'plaza', text: 'Return to the plaza' },
      ];
      break;
    case 'researcher':
      candidates = [
        { kind: 'explore', target: 'cave-mouth', text: 'Survey the cave mouth' },
        resourceObjective(node, 'Collect a field sample'),
        { kind: 'explore', target: 'plaza', text: 'Review findings at the plaza' },
      ];
      break;
    case 'competitive_fighter':
      candidates = cautious
        ? [{ kind: 'explore', target: 'plaza', text: 'Recover and study the last defeat' }, resourceObjective(node, 'Resupply at the west rocks')]
        : [{ kind: 'cave_clear', target: '1', text: 'Clear cave floor 1' }, { kind: 'defeat_monster', target: 'crawler', text: 'Defeat a cave crawler' }];
      break;
    case 'guide':
      candidates = [
        { kind: 'explore', target: 'plaza', text: 'Check the plaza' },
        { kind: 'explore', target: 'cave-mouth', text: 'Check the cave mouth route' },
      ];
      break;
    case 'strategist':
      candidates = [
        resourceObjective(node, gatherText),
        { kind: 'explore', target: 'cave-mouth', text: 'Scout the cave mouth' },
        { kind: 'explore', target: 'plaza', text: 'Return to the plaza' },
      ];
      break;
    default:
      candidates = [];
  }
  const known = new Set([
    ...(objectivesView?.active || []),
    ...(objectivesView?.history || []),
  ].map(objectiveKey));
  const completedDiscovery = objective => {
    if (objective.kind === 'explore') {
      const id = `location:${String(objective.target).replace(/^location:/, '')}`;
      return hasDiscovery(memoryView, id) || (String(objective.target) === 'cave-mouth' && hasDiscovery(memoryView, 'cave:entrance'));
    }
    if (objective.kind === 'cave_clear') return hasDiscovery(memoryView, `cave:cleared:${objective.target}`);
    if (objective.kind === 'defeat_monster') return hasDiscovery(memoryView, `monster:${objective.target}`);
    if (objective.kind === 'gather') return hasDiscovery(memoryView, `resource:${objective.target}`);
    return false;
  };
  return candidates
    .map(candidate => ({ ...candidate, goal: candidate.goal ?? (candidate.kind === 'cave_depth' ? 2 : 1) }))
    .filter(candidate => !known.has(objectiveKey(candidate)) && !completedDiscovery(candidate));
}

/** Strict validation of optional model-proposed objectives. */
export function validateObjectivePlan(value) {
  if (!value || !Array.isArray(value.objectives) || value.objectives.length > 3) return null;
  const cleaned = [];
  for (const raw of value.objectives) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = String(raw.kind || '');
    if (!ALLOWED_KINDS.has(kind)) return null;
    const target = raw.target === undefined || raw.target === null || raw.target === '' ? null : String(raw.target);
    if (target !== null && !ALLOWED_TARGETS.has(target)) return null;
    const goal = raw.goal === undefined ? (kind === 'cave_depth' ? 2 : 1) : Number(raw.goal);
    if (!Number.isInteger(goal) || goal < 1 || goal > 10) return null;
    const text = clean(raw.text, 160) || `Objective: ${kind}${target ? ` ${target}` : ''}`;
    if (kind === 'gather' && !target) return null;
    if (kind === 'explore' && !target) return null;
    if (kind === 'defeat_monster' && !target) return null;
    cleaned.push({ kind, target, goal, text });
  }
  const keys = new Set(cleaned.map(objectiveKey));
  return keys.size === cleaned.length ? cleaned : null;
}

export function filterNovelObjectives(plan, objectivesView) {
  const known = new Set([...(objectivesView?.active || []), ...(objectivesView?.history || [])].map(objectiveKey));
  return (plan || []).filter(objective => !known.has(objectiveKey(objective)));
}

export function deriveBehavior({ role = 'explorer', memoryView = null, objectivesView = null } = {}) {
  const descriptor = EXPEDITION_ROLES[role];
  if (!descriptor) throw new Error(`Unknown expedition role: ${role}`);
  const cautious = cautiousFromMemory(memoryView);
  const depthObjective = (objectivesView?.active || [])
    .filter(objective => objective.kind === 'cave_depth')
    .map(objective => Number(objective.progress?.goal) || 2)[0];
  const base = descriptor.aggressive ? { retreatHp: 22, defendHp: 34, potionHp: 30 } : { retreatHp: 34, defendHp: 48, potionHp: 40 };
  return {
    role,
    cautious,
    retreatHp: Math.min(70, base.retreatHp + (cautious ? 16 : 0)),
    defendHp: Math.min(85, base.defendHp + (cautious ? 12 : 0)),
    potionHp: Math.min(70, base.potionHp + (cautious ? 10 : 0)),
    deep: !cautious && (role === 'explorer' || role === 'competitive_fighter' || Boolean(depthObjective)),
    targetDepth: cautious ? 1 : Math.max(1, depthObjective || 1),
    cautiousNote: cautious ? 'Earlier defeat or danger memory raises defensive thresholds and keeps the run shallow.' : 'Standard defensive thresholds.',
  };
}
