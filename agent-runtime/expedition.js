/**
 * Deterministic expedition runtime for external agents.
 *
 * Movement, cave pathing, combat, retreat, defence, looting and gathering are
 * driven by bounded heuristics. A language model is optional and, when
 * enabled, is consulted at most once to choose bounded objectives from a
 * fixed catalogue. If inference fails or returns invalid output the runtime
 * falls back to the deterministic plan and continues safely.
 *
 * Persistent server-side memory (discoveries, failures, objectives) and the
 * optional local ExperienceMemory inform objective choice and combat caution,
 * so two roles or two histories behave measurably differently.
 */

import { publicProviderDescriptor } from './provider.js';

export const CAVE_SITE = 'cave-south';

export const EXPEDITION_ROLE_IDS = Object.freeze([
  'explorer', 'hunter', 'miner', 'merchant', 'researcher', 'competitive_fighter', 'guide', 'strategist',
]);

export const EXPEDITION_ROLES = Object.freeze({
  explorer: Object.freeze({ id: 'explorer', label: 'Explorer', activity: 'Mapping the cave and nearby trails', preferredNode: 'ore-west-1', cave: true, loot: true, clearFloor: true }),
  hunter: Object.freeze({ id: 'hunter', label: 'Hunter', activity: 'Hunting a cave creature for its bounty', preferredNode: 'ore-west-1', cave: true, loot: false, clearFloor: false, stopAfterKills: 1 }),
  miner: Object.freeze({ id: 'miner', label: 'Miner', activity: 'Prospecting an ore node', preferredNode: 'ore-west-1', cave: false, gather: true }),
  merchant: Object.freeze({ id: 'merchant', label: 'Merchant', activity: 'Gathering a trade good and reading the market', preferredNode: 'ore-west-1', cave: false, gather: true, market: true }),
  researcher: Object.freeze({ id: 'researcher', label: 'Researcher', activity: 'Surveying public market data and the cave entrance', preferredNode: 'ore-west-1', cave: false, market: true, explore: CAVE_SITE }),
  competitive_fighter: Object.freeze({ id: 'competitive_fighter', label: 'Competitive Fighter', activity: 'Clearing a cave floor with controlled aggression', preferredNode: 'ore-west-1', cave: true, loot: false, clearFloor: true, aggressive: true }),
  guide: Object.freeze({ id: 'guide', label: 'Guide', activity: 'Checking the plaza and sharing what is nearby', preferredNode: 'ore-west-1', cave: false, explore: 'plaza' }),
  strategist: Object.freeze({ id: 'strategist', label: 'Strategist', activity: 'Reviewing balances and executing a cautious expedition', preferredNode: 'ore-west-1', cave: false, gather: true, market: true }),
});

const ALLOWED_KINDS = new Set(['explore', 'gather', 'cave_clear', 'defeat_monster', 'cave_depth', 'trade', 'social', 'custom']);
const ALLOWED_TARGETS = new Set([CAVE_SITE, 'plaza', 'ore-west-1', 'herb-north-1', 'crawler', 'bat', 'stone', 'grizzly', '1', '2', '3']);
const OBJECTIVE_ID = /^obj-[a-f0-9-]{36}$/;

function emptyUsage() { return { provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, invalid_outputs: 0, fallbacks: 0 }; }
function clean(value, limit) { return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : ''; }

function objectiveKey(objective) {
  return `${objective.kind}|${objective.target ?? ''}|${objective.progress?.goal ?? objective.goal ?? 1}`;
}

function hasDiscovery(memoryView, id) {
  return (memoryView?.discoveries || []).some(entry => entry.id === id);
}

function cautiousFromMemory(memoryView) {
  const deaths = memoryView?.deaths?.count || 0;
  const failures = memoryView?.failures || [];
  const danger = (memoryView?.memories || []).some(memory => memory.kind === 'danger' && memory.importance >= 4);
  return Boolean(deaths > 0 || danger || failures.some(failure => failure.kind === 'CAVE_DEFEAT'));
}

/**
 * Deterministic role plan. Discovery, failure and objective history filter
 * proposals and change which objective comes next.
 */
export function deterministicPlan({ role = 'explorer', memoryView = null, objectivesView = null } = {}) {
  const descriptor = EXPEDITION_ROLES[role];
  if (!descriptor) throw new Error(`Unknown expedition role: ${role}`);
  const cautious = cautiousFromMemory(memoryView);
  const clearedF1 = hasDiscovery(memoryView, 'cave:cleared:1');
  let candidates;
  switch (role) {
    case 'explorer':
      candidates = cautious
        ? [
          { kind: 'explore', target: 'plaza', text: 'Return to the plaza and regroup' },
          { kind: 'gather', target: 'ore-west-1', text: 'Gather ore at the west rocks' },
        ]
        : clearedF1
          ? [
            { kind: 'cave_depth', target: '2', goal: 2, text: 'Reach cave floor 2' },
            { kind: 'explore', target: 'plaza', text: 'Return to the plaza and report' },
            { kind: 'gather', target: 'ore-west-1', text: 'Gather ore at the west rocks' },
          ]
          : [
            { kind: 'explore', target: CAVE_SITE, text: 'Find the cave mouth' },
            { kind: 'cave_clear', target: '1', text: 'Clear cave floor 1' },
            { kind: 'explore', target: 'plaza', text: 'Return to the plaza and report' },
          ];
      break;
    case 'hunter':
      candidates = cautious
        ? [
          { kind: 'explore', target: 'plaza', text: 'Regroup at the plaza' },
          { kind: 'gather', target: 'ore-west-1', text: 'Gather ore and regroup' },
        ]
        : [
          { kind: 'defeat_monster', target: 'crawler', text: 'Defeat a cave crawler' },
          { kind: 'explore', target: CAVE_SITE, text: 'Find the cave mouth' },
        ];
      break;
    case 'miner':
    case 'merchant':
      candidates = [
        { kind: 'gather', target: descriptor.preferredNode, text: 'Gather ore at the west rocks' },
        { kind: 'explore', target: 'plaza', text: 'Return to the plaza' },
      ];
      break;
    case 'researcher':
      candidates = [
        { kind: 'explore', target: CAVE_SITE, text: 'Survey the cave mouth' },
        { kind: 'gather', target: 'ore-west-1', text: 'Collect a field sample' },
        { kind: 'explore', target: 'plaza', text: 'Review findings at the plaza' },
      ];
      break;
    case 'competitive_fighter':
      candidates = cautious
        ? [{ kind: 'explore', target: 'plaza', text: 'Recover and study the last defeat' }, { kind: 'gather', target: 'ore-west-1', text: 'Resupply at the west rocks' }]
        : [{ kind: 'cave_clear', target: '1', text: 'Clear cave floor 1' }, { kind: 'defeat_monster', target: 'crawler', text: 'Defeat a cave crawler' }];
      break;
    case 'guide':
      candidates = [
        { kind: 'explore', target: 'plaza', text: 'Check the plaza' },
        { kind: 'explore', target: CAVE_SITE, text: 'Check the cave mouth route' },
      ];
      break;
    case 'strategist':
      candidates = [
        { kind: 'gather', target: 'ore-west-1', text: 'Gather ore at the west rocks' },
        { kind: 'explore', target: CAVE_SITE, text: 'Scout the cave mouth' },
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
      return hasDiscovery(memoryView, id) || (String(objective.target) === CAVE_SITE && hasDiscovery(memoryView, 'cave:entrance'));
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

function extractJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { /* look for an object */ }
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

/**
 * Consult the provider once for a bounded objective plan. Any outage, timeout,
 * invalid JSON or disallowed objective falls back to the deterministic plan.
 */
export async function planObjectivesWithProvider({ provider, role, identity = null, memoryView = null, objectivesView = null, usage = emptyUsage() } = {}) {
  const deterministic = deterministicPlan({ role, memoryView, objectivesView });
  if (!provider || typeof provider.complete !== 'function') return { plan: deterministic, source: 'deterministic', model_output: null, usage };
  const fallback = (reason, invalid = false) => {
    if (invalid) usage.invalid_outputs += 1;
    usage.fallbacks += 1;
    return { plan: deterministic, source: `fallback-${reason}`, model_output: null, usage };
  };
  usage.provider_calls += 1;
  try {
    const memoryLines = [
      ...(memoryView?.memories || []).slice(0, 5).map(memory => `- [${memory.kind}/${memory.importance}] ${memory.text}`),
      ...(memoryView?.failures || []).slice(0, 2).map(failure => `- failure ${failure.kind}: ${failure.detail || ''}`),
      ...(memoryView?.discoveries || []).slice(0, 5).map(discovery => `- discovered ${discovery.name}`),
    ].join('\n');
    const result = await provider.complete({
      purpose: 'objective_planning',
      system: [
        `You plan at most 3 objectives for ${identity?.label || 'an external agent'} in Last Seat.`,
        `Role: ${role}. Choose only from allowed kinds: ${[...ALLOWED_KINDS].join(', ')}.`,
        `Allowed targets: ${[...ALLOWED_TARGETS].join(', ')} or null.`,
        'Return only compact JSON: {"objectives":[{"kind":"...","target":"...","goal":1,"text":"..."}]}.',
        'Use only observed memory; do not invent locations, items or outcomes. Do not repeat completed objectives.',
      ].join('\n'),
      user: `ROLE: ${role}\nMEMORY:\n${memoryLines || '(none)'}\nACTIVE_OBJECTIVES: ${JSON.stringify(objectivesView?.active || [])}\nDETERMINISTIC_SUGGESTION: ${JSON.stringify(deterministic)}`,
      maxTokens: 220,
    });
    const tokens = result?.usage || {};
    usage.prompt_tokens += Number(tokens.prompt_tokens) || 0;
    usage.completion_tokens += Number(tokens.completion_tokens) || 0;
    usage.total_tokens += Number(tokens.total_tokens) || 0;
    const parsed = extractJson(result?.text);
    const validated = validateObjectivePlan(parsed);
    if (!validated) return fallback('invalid-model-output', true);
    const known = new Set([...(objectivesView?.active || []), ...(objectivesView?.history || [])].map(objectiveKey));
    const novel = validated.filter(objective => !known.has(objectiveKey(objective)));
    return { plan: novel, source: 'model', model_output: parsed, usage };
  } catch (error) {
    return fallback('provider-outage');
  }
}

export function deriveBehavior({ role = 'explorer', memoryView = null, objectivesView = null } = {}) {
  const descriptor = EXPEDITION_ROLES[role];
  const cautious = cautiousFromMemory(memoryView);
  const depthObjective = (objectivesView?.active || [])
    .filter(objective => objective.kind === 'cave_depth')
    .map(objective => Number(objective.progress?.goal) || 2)[0];
  const base = descriptor.aggressive ? { retreatHp: 24, defendHp: 48, potionHp: 34 } : { retreatHp: 34, defendHp: 62, potionHp: 45 };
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

export class ExpeditionRuntime {
  constructor({ mcp, provider = null, memory = null, mode = 'memory', now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), logger = null, idPrefix = null, maxActions = 120 } = {}) {
    if (!mcp || typeof mcp.tool !== 'function') throw new Error('ExpeditionRuntime requires an MCP tool client');
    this.mcp = mcp;
    this.provider = provider;
    this.memory = memory;
    this.mode = mode;
    this.now = now;
    this.sleep = sleep;
    this.logger = logger;
    this.idPrefix = idPrefix || `exp-${Math.abs(now()).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.maxActions = Math.max(20, Math.min(200, maxActions));
    this.usage = emptyUsage();
    this.actions = [];
    this.seq = 0;
  }

  #id(label) { return `${this.idPrefix}-${label}-${++this.seq}`.slice(0, 96); }

  async tool(name, args = {}) {
    this.actions.push(name);
    // Routine pacing: wait out authoritative stamina or cooldown windows and
    // retry the same idempotent request instead of failing the expedition.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await this.mcp.tool(name, args);
      } catch (error) {
        const message = String(error?.message || '');
        if (attempt < 3 && /Not enough stamina/.test(message)) {
          await this.sleep(1_200);
          continue;
        }
        const cooldown = message.match(/Wait (\d+)ms before/);
        if (attempt < 3 && cooldown) {
          await this.sleep(Math.min(2_500, Number(cooldown[1]) + 120));
          continue;
        }
        throw error;
      }
    }
    throw new Error(`MCP ${name} exceeded its retry budget`);
  }

  log(message) { if (this.logger) this.logger(message); }

  async observe() { return this.tool('external_agent_observe_world'); }

  async inspectObjectives() { return this.tool('external_agent_inspect_objectives'); }

  async readMemory(limit = 15) { return this.tool('external_agent_memory', { limit }); }

  async waitForLocation(destination, { timeoutMs = 40_000, pollMs = 260 } = {}) {
    const started = this.now();
    let observation = null;
    while (this.now() - started < timeoutMs) {
      observation = await this.observe();
      const presence = observation?.you?.presence;
      if (presence && presence.location === destination && (presence.destination === null || presence.destination === undefined)) {
        return { arrived: true, observation };
      }
      if (!presence) throw new Error('Presence expired before arrival');
      await this.sleep(pollMs);
    }
    return { arrived: false, observation };
  }

  async moveTo(destination, options = {}) {
    const moved = await this.tool('external_agent_world_move', { destination });
    if (moved?.arrived) {
      const observation = await this.observe();
      return { arrived: true, observation, moved: true };
    }
    const waited = await this.waitForLocation(destination, options);
    return { ...waited, moved: true };
  }

  async setObjective(objective) {
    const requestId = this.#id('obj');
    return this.tool('external_agent_set_objective', {
      action: 'add', kind: objective.kind, target: objective.target ?? undefined,
      goal: objective.goal ?? undefined, text: objective.text, request_id: requestId,
    });
  }

  async remember(text, { kind = 'lesson', importance = 3 } = {}) {
    const cleanText = clean(text, 200);
    if (!cleanText) return null;
    return this.tool('external_agent_remember', { text: cleanText, kind, importance, request_id: this.#id('mem') });
  }

  async inspectLocation(locationId) {
    return this.tool('external_agent_inspect_location', { location_id: locationId });
  }

  async gatherNode(nodeId, { preMove = true } = {}) {
    if (preMove) {
      const moved = await this.moveTo(`resource-${nodeId}`);
      if (!moved.arrived) return { ok: false, error: 'DID_NOT_ARRIVE', node_id: nodeId };
    }
    await this.sleep(550);
    try {
      const result = await this.tool('external_agent_gather_resource', { node_id: nodeId, request_id: this.#id('gather') });
      this.log(`gathered ${result.material?.id || 'resource'} at ${nodeId}; credits ${result.credits}`);
      return { ok: true, result, node_id: nodeId };
    } catch (error) {
      return { ok: false, error: clean(error.message, 160), node_id: nodeId };
    }
  }

  /**
   * Run the authoritative cave loop with deterministic decisions.
   * Returns a bounded summary; it never calls an inference provider.
   */
  async runCave({ behavior, role, clearFloor = true, loot = true, stopAfterKills = null, label = 'cave' } = {}) {
    const summary = {
      entered: false, run_id: null, site_id: CAVE_SITE, deepest_level: 1, cleared_floors: [], loot: [],
      retreats: 0, defends: 0, potions_used: 0, attacks: 0, kills: 0, died: false, recovered: false,
      extracted: false, banked: null, climbs: 0, fights: 0,
    };
    const before = await this.observe();
    if (!before?.you?.in_cave) {
      const nearestCave = (before?.nearby?.caves || [])[0];
      const caveSite = nearestCave?.site_id || CAVE_SITE;
      summary.site_id = caveSite;
      if (before?.you?.presence?.location !== caveSite) {
        const approach = await this.moveTo(caveSite);
        if (!approach.arrived) throw new Error(`Could not reach the cave mouth ${caveSite}`);
      }
    }
    let entered;
    try {
      entered = await this.tool('external_agent_enter_cave', { site_id: summary.site_id, request_id: this.#id('enter') });
    } catch (error) {
      if (String(error?.message || '').includes('Leave the current cave run first') || String(error?.message || '').includes('already')) {
        const observed = await this.observe();
        if (!observed?.you?.in_cave) throw error;
        const runId = observed.you.cave_run?.run_id;
        await this.tool('external_agent_leave_cave', { request_id: this.#id('leave') });
        entered = await this.tool('external_agent_enter_cave', { site_id: summary.site_id, request_id: this.#id('enter') });
      } else throw error;
    }
    summary.entered = true;
    summary.run_id = entered.run_id;
    summary.site_id = entered.site_id || summary.site_id;
    summary.deepest_level = entered.depth ?? entered.level ?? 1;
    const markCleared = level => { if (!summary.cleared_floors.includes(level)) summary.cleared_floors.push(level); };
    const runId = entered.run_id;
    let state = entered;
    let demoDone = false;
    let lastAction = 'enter';
    const maxSteps = Math.min(80, this.maxActions);
    for (let step = 0; step < maxSteps; step++) {
      if (state.status === 'dead' || state.player_defeated) { summary.died = true; break; }
      const level = state.depth ?? state.level ?? 1;
      const cleared = Boolean(state.cleared);
      const living = (state.monsters || []).filter(monster => monster.alive);
      const chestsLeft = (state.chests || []).some(chest => !chest.opened);
      const hp = state.player?.hp ?? 0;
      const potions = state.potion?.available ?? 0;
      const weapon = state.weapon || { range: 62 };
      const goalDepth = Math.max(1, behavior?.targetDepth || 1);

      if (cleared && level > summary.deepest_level) summary.deepest_level = level;

      // Keep the shared guard up whenever monsters are alive and health is no
      // longer comfortable. It mitigates both combat and traversal damage.
      if (living.length > 0 && hp <= (behavior?.defendHp ?? 62) && !state.guarding) {
        await this.sleep(180);
        state = await this.tool('external_agent_defend', { run_id: runId, request_id: this.#id('defend') });
        summary.defends += 1;
        lastAction = 'defend';
        continue;
      }

      // Loot any chest on the current floor before continuing deeper.
      if (chestsLeft && (level >= 2 || level > goalDepth)) {
        await this.sleep(140);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'chest', request_id: this.#id('move') });
        if (state.status === 'dead' || state.player_defeated) { summary.died = true; break; }
        if (state.travel?.arrived) {
          await this.sleep(150);
          const lootResult = await this.tool('external_agent_collect_loot', { run_id: runId, request_id: this.#id('loot') });
          const weaponFound = lootResult.found_weapon || null;
          if (weaponFound) summary.loot.push(weaponFound.id);
          state = lootResult;
          lastAction = 'loot';
        }
        if (level > goalDepth && !(state.chests || []).some(chest => !chest.opened)) break;
        continue;
      }

      if (cleared || living.length === 0) {
        if (level < goalDepth && state.can_descend) {
          await this.sleep(140);
          state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move') });
          for (let attempt = 0; !state.travel?.arrived && attempt < 8 && state.status !== 'dead'; attempt++) {
            await this.sleep(300);
            state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move') });
          }
          if (state.travel?.distance_to_target !== undefined && state.travel.distance_to_target > 82) break;
          await this.sleep(900);
          state = await this.tool('external_agent_advance_cave', { run_id: runId, request_id: this.#id('advance') });
          summary.deepest_level = Math.max(summary.deepest_level, state.depth ?? state.level ?? level);
          markCleared(level);
          continue;
        }
        if (loot && level === 1 && state.can_descend && behavior?.deep) {
          // Briefly descend to the next depth to collect its weapon chest.
          await this.sleep(140);
          state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move') });
          for (let attempt = 0; !state.travel?.arrived && attempt < 8 && state.status !== 'dead'; attempt++) {
            await this.sleep(300);
            state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move') });
          }
          if (state.travel?.distance_to_target !== undefined && state.travel.distance_to_target > 82) break;
          await this.sleep(900);
          state = await this.tool('external_agent_advance_cave', { run_id: runId, request_id: this.#id('advance') });
          summary.deepest_level = Math.max(summary.deepest_level, state.depth ?? state.level ?? level);
          markCleared(level);
          continue;
        }
        if (chestsLeft) {
          await this.sleep(140);
          state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'chest', request_id: this.#id('move') });
          continue;
        }
        if (state.cleared && !summary.cleared_floors.includes(level)) markCleared(level);
        break;
      }

      // Hunter objective: stop after the requested kills.
      if (stopAfterKills !== null && state.kills >= stopAfterKills) break;

      // Defensive policy: potion, then retreat, then guard.
      if (hp <= (behavior?.potionHp ?? 40) && potions > 0) {
        try {
          state = await this.tool('external_agent_use_potion', { run_id: runId, request_id: this.#id('potion') });
          summary.potions_used += 1;
          lastAction = 'potion';
          await this.sleep(120);
          continue;
        } catch { /* fall through to guard/retreat */ }
      }
      if (hp <= (behavior?.retreatHp ?? 34) && !state.guarding && state.player?.stamina < 12) {
        await this.sleep(480);
        try {
          state = await this.tool('external_agent_retreat', { run_id: runId, request_id: this.#id('retreat') });
          if (state.retreated) summary.retreats += 1;
          lastAction = 'retreat';
        } catch { /* walls may block retreat; guard instead */ }
        continue;
      }

      const nearest = living.reduce((best, monster) => {
        const distance = Math.hypot(monster.x - state.player.x, monster.y - state.player.y);
        return !best || distance < best.distance ? { monster, distance } : best;
      }, null);
      if (!nearest) continue;
      if (nearest.distance > weapon.range - 4) {
        await this.sleep(150);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'nearest_monster', request_id: this.#id('move') });
        summary.fights += 1;
        // Demonstrate guard + retreat once on the first approach.
        if (!demoDone && state.travel?.in_range && state.status !== 'dead') {
          demoDone = true;
          await this.sleep(320);
          state = await this.tool('external_agent_defend', { run_id: runId, request_id: this.#id('defend') });
          summary.defends += 1;
          await this.sleep(280);
          state = await this.tool('external_agent_retreat', { run_id: runId, request_id: this.#id('retreat') });
          if (state.retreated) summary.retreats += 1;
          lastAction = 'retreat';
        }
        continue;
      }
      await this.sleep(380);
      const beforeKills = state.kills;
      state = await this.tool('external_agent_attack', { run_id: runId, request_id: this.#id('attack') });
      summary.attacks += 1;
      lastAction = 'attack';
      if (state.status === 'dead' || state.player_defeated) { summary.died = true; break; }
      if (state.kills > beforeKills) {
        summary.kills = state.kills;
        summary.fights += 1;
        if (stopAfterKills !== null && state.kills >= stopAfterKills) break;
      }
      if (state.cleared && (state.depth ?? state.level ?? 1) >= goalDepth) {
        // Finish looting before returning to the entrance.
        if (!(state.chests || []).some(chest => !chest.opened)) {
          markCleared(state.depth ?? state.level ?? 1);
          if (!loot || !(state.can_descend && behavior?.deep)) break;
        }
      }
    }

    // Walk back to each floor's exit and extract at depth 1. If the run was
    // defeated, leaving recovers at the cave mouth instead.
    let left = null;
    let exitState = state;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (exitState.status === 'dead' || exitState.player_defeated || summary.died) break;
      const atDepth = exitState.depth ?? exitState.level ?? 1;
      // Move to the current floor exit first (the server validates proximity).
      for (let moveTry = 0; moveTry < 10; moveTry++) {
        const threats = (exitState.monsters || []).some(monster => monster.alive);
        if (threats && (exitState.player?.hp ?? 0) <= (behavior?.defendHp ?? 62) && !exitState.guarding) {
          await this.sleep(160);
          exitState = await this.tool('external_agent_defend', { run_id: runId, request_id: this.#id('defend') });
          summary.defends += 1;
          if (exitState.status === 'dead' || exitState.player_defeated) { summary.died = true; break; }
        }
        await this.sleep(120);
        exitState = await this.tool('external_agent_cave_move', { run_id: runId, target: 'exit', request_id: this.#id('move') });
        if (exitState.status === 'dead' || exitState.player_defeated) { summary.died = true; break; }
        if (exitState.travel?.distance_to_target !== undefined && exitState.travel.distance_to_target <= 80) break;
      }
      if (summary.died || exitState.status === 'dead') break;
      const result = await this.tool('external_agent_leave_cave', { request_id: this.#id('leave') });
      if (result.left) { left = result; break; }
      if (result.ascended) {
        summary.climbs += 1;
        exitState = { ...result, travel: undefined };
        continue;
      }
      left = result;
      break;
    }
    if (!left) left = await this.tool('external_agent_leave_cave', { request_id: this.#id('leave') });
    summary.recovered = Boolean(left.recovered);
    summary.extracted = Boolean(left.extracted);
    summary.banked = left.settlement ? {
      credits: Number(left.settlement.credits || 0), xp: Number(left.settlement.xp || 0),
      depth: Number(left.settlement.depth || 1), relics: (left.settlement.relics || []).map(relic => relic.id || relic),
    } : null;
    summary.left = true;
    summary.final_status = left.cave_status || null;
    summary.last_action = lastAction;
    if (summary.died) summary.recovered = true;
    return summary;
  }

  async executeObjective(objective, { behavior, role } = {}) {
    const result = { objective_id: objective.id, kind: objective.kind, target: objective.target ?? null, completed_action: null };
    if (objective.kind === 'explore') {
      let locationId = String(objective.target || 'plaza').replace(/^location:/, '');
      if (locationId.startsWith('resource-')) {
        const moved = await this.moveTo(locationId);
        result.completed_action = moved.arrived ? 'arrived' : 'not_arrived';
        return result;
      }
      const moved = await this.moveTo(locationId);
      if (!moved.arrived) { result.completed_action = 'not_arrived'; return result; }
      await this.inspectLocation(locationId);
      result.completed_action = 'inspected';
      return result;
    }
    if (objective.kind === 'gather') {
      let nodeId = String(objective.target || '');
      if (!/^(herb|ore)-/.test(nodeId)) nodeId = EXPEDITION_ROLES[role]?.preferredNode || 'ore-west-1';
      const gathered = await this.gatherNode(nodeId);
      result.completed_action = gathered.ok ? 'gathered' : 'failed';
      result.node_id = nodeId;
      return result;
    }
    if (['cave_clear', 'defeat_monster', 'cave_depth'].includes(objective.kind)) {
      const caveBehavior = { ...behavior };
      if (objective.kind === 'cave_depth') caveBehavior.targetDepth = Math.max(1, Math.min(3, Number(objective.progress?.goal || objective.target) || 2));
      const cave = await this.runCave({
        behavior: caveBehavior, role,
        clearFloor: objective.kind !== 'cave_depth' ? objective.kind === 'cave_clear' : true,
        loot: objective.kind !== 'defeat_monster',
        stopAfterKills: objective.kind === 'defeat_monster' ? 1 : null,
        label: objective.kind,
      });
      result.completed_action = cave.died ? 'died_and_recovered' : 'cave_run';
      result.cave = cave;
      return result;
    }
    result.completed_action = 'skipped';
    return result;
  }

  async run({ role = 'explorer', resume = false, useModel = false, topUpObjectives = true } = {}) {
    const descriptor = EXPEDITION_ROLES[role];
    if (!descriptor) throw new Error(`Unknown expedition role: ${role} (expected ${EXPEDITION_ROLE_IDS.join(', ')})`);
    this.actions = [];
    const identity = await this.tool('external_agent_identity');
    const spawned = await this.tool('external_agent_world_spawn', { activity: descriptor.activity });
    let observation = await this.observe();
    const memoryView = await this.readMemory(15);
    const objectivesView = await this.inspectObjectives();
    const initialActive = objectivesView.active || [];
    const behavior = deriveBehavior({ role, memoryView, objectivesView });
    const addedObjectives = [];
    let planSource = 'existing';

    // Optional single inference call for objective planning; never per action.
    if (useModel) {
      const planned = await planObjectivesWithProvider({
        provider: this.provider, role, identity, memoryView, objectivesView, usage: this.usage,
      });
      this.usage = planned.usage;
      planSource = planned.source;
      const activeCount = () => initialActive.length + addedObjectives.length;
      for (const objective of planned.plan) {
        if (activeCount() >= 3) break;
        try {
          const set = await this.setObjective(objective);
          addedObjectives.push(objective);
          objectivesView.active = set.active || objectivesView.active;
        } catch { /* bound or validation fallback */ }
      }
    } else if (!initialActive.length || (resume && topUpObjectives)) {
      const planned = deterministicPlan({ role, memoryView, objectivesView });
      planSource = 'deterministic';
      const activeCount = () => (objectivesView.active || []).length;
      for (const objective of planned) {
        if (activeCount() >= 3) break;
        try {
          const set = await this.setObjective(objective);
          addedObjectives.push(objective);
          objectivesView.active = set.active || objectivesView.active;
        } catch { /* objective limit or completion race */ }
      }
    }

    const actions = [];
    let cave = null;
    let gather = null;
    let market = null;
    let wallet = null;
    let inspected = null;
    let outcome = { progress: false, died: false };

    const executeList = resume && initialActive.length ? initialActive : null;
    if (executeList) {
      // Reconnect/resume: continue the objectives that were active before connecting.
      for (const objective of executeList.slice(0, 3)) {
        const result = await this.executeObjective(objective, { behavior, role });
        actions.push({ type: 'resume_objective', ...result });
        if (result.cave) { cave = result.cave; if (result.cave.died) outcome.died = true; else outcome.progress = true; }
        else if (result.completed_action === 'gathered' || result.completed_action === 'inspected' || result.completed_action === 'arrived') outcome.progress = true;
      }
    } else {
      // Role routine. Danger memory makes a cautious agent avoid repeating the
      // cave immediately, changing observable behavior for the same role.
      if (descriptor.cave && !behavior.cautious) {
        const caveBehavior = { ...behavior };
        cave = await this.runCave({
          behavior: caveBehavior, role,
          clearFloor: descriptor.clearFloor,
          loot: descriptor.loot,
          stopAfterKills: descriptor.stopAfterKills ?? null,
        });
        actions.push({ type: 'cave', ...cave });
        if (cave.died) outcome.died = true; else if (cave.attacks > 0 || cave.loot.length) outcome.progress = true;
        if (cave.died) {
          await this.remember(`Cave attempt as ${role} ended in defeat. Retreat earlier and keep potions ready.`, { kind: 'danger', importance: 5 });
        } else if (role === 'explorer' || descriptor.clearFloor) {
          gather = await this.gatherNode(descriptor.preferredNode);
          actions.push({ type: 'gather', ...gather });
          if (gather.ok) outcome.progress = true;
        }
      } else {
        const exploreTarget = descriptor.explore || (behavior.cautious && descriptor.cave ? 'plaza' : null);
        if (exploreTarget) {
          const moved = await this.moveTo(exploreTarget);
          if (moved.arrived) {
            inspected = await this.inspectLocation(exploreTarget);
            outcome.progress = true;
            actions.push({ type: 'explore', location: exploreTarget, inspected: true });
          }
        }
        if (descriptor.market) {
          market = await this.tool('external_agent_inspect_market');
          actions.push({ type: 'market', available: market?.available !== false, markets: market?.markets?.length ?? 0 });
        }
        if (descriptor.gather || (behavior.cautious && descriptor.cave)) {
          gather = await this.gatherNode(descriptor.preferredNode);
          actions.push({ type: 'gather', ...gather });
          if (gather.ok) outcome.progress = true;
        }
        if (behavior.cautious && descriptor.cave) {
          await this.remember(`Stayed cautious after an earlier cave defeat: scouted the plaza and gathered instead of re-entering the cave.`, { kind: 'lesson', importance: 4 });
        }
      }
    }

    // Persist a bounded lesson and return to the plaza when a cave run was involved.
    let lesson = null;
    if (cave) {
      lesson = cave.died
        ? `Defeated in the cave as ${role}; guard earlier and retreat above ${behavior.retreatHp} HP next time.`
        : `As ${role}, cleared ${cave.cleared_floors.join(',') || 'no'} floor(s)${cave.loot.length ? `, looted ${cave.loot.join(',')}` : ''}, retreated ${cave.retreats}x and defeated ${cave.kills} creature(s).`;
      await this.remember(lesson, { kind: cave.died ? 'danger' : 'lesson', importance: cave.died ? 5 : 4 });
    } else if (gather?.ok) {
      lesson = `${role} gathered ${gather.result?.material?.id || 'a resource'} at ${gather.result?.node?.id || role} for ${gather.result?.credits ?? 0} test credits.`;
      await this.remember(lesson, { kind: 'discovery', importance: 3 });
    } else if (market) {
      lesson = `${role} reviewed ${market?.markets?.length ?? 0} simulated markets; no real order was placed.`;
      await this.remember(lesson, { kind: 'note', importance: 2 });
    }

    if (cave) {
      const returned = await this.moveTo('plaza');
      actions.push({ type: 'return', arrived: returned.arrived });
    }

    if (this.memory && typeof this.memory.record === 'function') {
      try {
        await this.memory.record({
          game: `expedition:${role}`,
          opponent: null,
          action: cave ? 'cave-run' : gather?.ok ? 'gather' : 'survey',
          outcome: outcome.died ? 'loss' : outcome.progress ? 'win' : 'draw',
          turns: this.actions.length,
          competitionId: cave?.run_id || null,
          reflection: lesson,
        });
      } catch { /* local memory is optional */ }
    }

    observation = await this.observe();
    const finalMemory = await this.readMemory(10);
    const finalObjectives = await this.inspectObjectives();
    wallet = await this.tool('external_agent_inspect_wallet');
    const inventory = await this.tool('external_agent_inspect_inventory');
    const lessonRecorded = this.actions.length;

    return {
      ok: true,
      agent_id: identity?.id || null,
      role,
      mode: this.mode,
      resumed: Boolean(resume && initialActive.length),
      spawned_at: spawned?.location?.id || spawned?.actor?.location || null,
      behavior,
      plan_source: planSource,
      added_objectives: addedObjectives.map(objective => ({ kind: objective.kind, target: objective.target ?? null, text: objective.text })),
      initial_objective_ids: initialActive.map(objective => objective.id),
      actions_executed: actions,
      cave, gather: gather ? { ok: gather.ok, error: gather.error || null, node_id: gather.node_id || gather.result?.node?.id || null } : null,
      inspected: inspected ? { location_id: inspected.id, kind: inspected.kind } : null,
      market: market ? { available: market.available !== false, markets: market.markets?.length ?? 0 } : null,
      wallet: wallet ? { mode: wallet.mode, credits: wallet.credits, game_credits: wallet.game_credits?.credits ?? wallet.credits, test_credits: wallet.test_credits ?? null, real_transactions: wallet.capabilities?.real_transactions } : null,
      inventory: inventory ? { equipped_weapon: inventory.equipped_weapon?.id, potions: inventory.potions, materials: inventory.materials } : null,
      memory: {
        count: finalMemory.memories?.length ?? 0,
        top: (finalMemory.memories || []).slice(0, 3).map(entry => ({ kind: entry.kind, importance: entry.importance, text: entry.text })),
        discoveries: (finalMemory.discoveries || []).slice(0, 5).map(entry => entry.id),
        failures: finalMemory.failures?.length ?? 0,
        deaths: finalMemory.deaths?.count ?? 0,
      },
      objectives: {
        active: (finalObjectives.active || []).map(objective => ({ id: objective.id, kind: objective.kind, text: objective.text, progress: objective.progress })),
        recent_history: (finalObjectives.history || []).slice(0, 4).map(objective => ({ kind: objective.kind, text: objective.text, status: objective.status })),
      },
      presence: observation?.you?.presence ? { location: observation.you.presence.location, position: observation.you.presence.position } : null,
      inference: { ...this.usage, ...(this.provider ? publicProviderDescriptor(this.provider) : { kind: 'none', model: 'deterministic' }), planning_only: true },
      actions: this.actions.length,
      action_log: this.actions.slice(-30),
      lesson,
      note: 'Movement, combat, retreat, loot and gathering are deterministic heuristics. Inference is optional and used at most once for objective planning.',
    };
  }
}

