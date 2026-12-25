/**
 * External-agent expedition runtime orchestration.
 *
 * Three explicit layers:
 * 1. Reflex (reflex.js): deterministic movement, combat, health, gathering
 *    and survival decisions. Always available, never needs inference.
 * 2. Objective (objectives.js): bounded tasks, role plans, resource goals,
 *    recovery and memory-informed caution.
 * 3. Reasoning (reasoning.js): optional small-model strategic planning, only
 *    invoked on bounded events with compact observations, configurable
 *    budgets, cooldowns, global concurrency, timeouts, a circuit breaker and
 *    deterministic fallback.
 *
 * Persistent server-side memory (discoveries, failures, objectives) and the
 * optional local ExperienceMemory inform objective choice and combat caution.
 */

import {
  EXPEDITION_ROLE_IDS, EXPEDITION_ROLES, clean, deriveBehavior, deterministicPlan, validateObjectivePlan,
} from './objectives.js';
import { decideCaveStep, adaptivePollDelay } from './reflex.js';
import {
  InferenceConcurrencyGate, StrategicReasoner, buildStrategicSnapshot, detectStrategicTriggers,
  emptyUsage, inferenceBudgetFromEnv, planObjectivesWithProvider,
} from './reasoning.js';
import { publicProviderDescriptor } from './provider.js';

export {
  EXPEDITION_ROLE_IDS, EXPEDITION_ROLES, deriveBehavior, deterministicPlan, validateObjectivePlan,
  planObjectivesWithProvider, InferenceConcurrencyGate, StrategicReasoner,
  buildStrategicSnapshot, detectStrategicTriggers, inferenceBudgetFromEnv,
};

export class ExpeditionRuntime {
  constructor({
    mcp, provider = null, memory = null, mode = 'memory', now = () => Date.now(),
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), logger = null,
    idPrefix = null, maxActions = 120, inferenceBudget = null, concurrencyGate = null,
    batch = false,
  } = {}) {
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
    this.batch = Boolean(batch);
    this.metrics = { tool_calls: 0, retries: 0, batch_requests: 0, batch_fallbacks: 0, compact_observations: 0, triggers_fired: 0 };
    this.inferenceBudget = inferenceBudget || inferenceBudgetFromEnv(process.env);
    this.gate = concurrencyGate || new InferenceConcurrencyGate({
      maxConcurrent: this.inferenceBudget.globalConcurrency,
      maxQueue: this.inferenceBudget.maxQueue,
      queueTimeoutMs: this.inferenceBudget.queueTimeoutMs,
      now,
    });
    this.reasoner = new StrategicReasoner({
      provider, budget: this.inferenceBudget, gate: this.gate, usage: this.usage, now, logger,
    });
    this.lastSnapshot = null;
  }

  #id(label) { return `${this.idPrefix}-${label}-${++this.seq}`.slice(0, 96); }

  async tool(name, args = {}) {
    this.actions.push(name);
    this.metrics.tool_calls += 1;
    // Reflex pacing: wait out authoritative stamina, cooldown or transient
    // rate windows and retry the same idempotent request. Queue saturation
    // fails fast after the bounded retry budget instead of looping forever.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await this.mcp.tool(name, args);
      } catch (error) {
        const message = String(error?.message || '');
        if (attempt < 3 && /Not enough stamina/.test(message)) {
          this.metrics.retries += 1;
          await this.sleep(1_200);
          continue;
        }
        const cooldown = message.match(/Wait (\d+)ms before/);
        if (attempt < 3 && cooldown) {
          this.metrics.retries += 1;
          await this.sleep(Math.min(2_500, Number(cooldown[1]) + 120));
          continue;
        }
        if (attempt < 3 && /temporarily limited|rate limit|too many requests/i.test(message)) {
          this.metrics.retries += 1;
          await this.sleep(500 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
    throw new Error(`MCP ${name} exceeded its retry budget`);
  }

  log(message) { if (this.logger) this.logger(message); }

  /** Full perception by default; compact polling view when requested. */
  async observe(compact = false) {
    if (compact) this.metrics.compact_observations += 1;
    return this.tool('external_agent_observe_world', compact ? { detail: 'compact' } : {});
  }

  async inspectObjectives() { return this.tool('external_agent_inspect_objectives'); }

  async readMemory(limit = 15) { return this.tool('external_agent_memory', { limit }); }

  async waitForLocation(destination, { timeoutMs = 40_000, basePollMs = 220, maxPollMs = 800 } = {}) {
    const started = this.now();
    let observation = null;
    for (let attempt = 0; this.now() - started < timeoutMs; attempt++) {
      observation = await this.observe(true);
      const presence = observation?.you?.presence;
      if (presence && presence.location === destination && (presence.destination === null || presence.destination === undefined)) {
        return { arrived: true, observation };
      }
      if (!presence) throw new Error('Presence expired before arrival');
      await this.sleep(adaptivePollDelay(attempt, basePollMs, maxPollMs));
    }
    return { arrived: false, observation };
  }

  async moveTo(destination, options = {}) {
    const moved = await this.tool('external_agent_world_move', { destination });
    if (moved?.arrived) {
      const observation = await this.observe(true);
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

  /** Safe action batching; falls back to sequential calls when unavailable. */
  async batchActions(actions) {
    if (!this.batch || !actions.length) return null;
    try {
      const result = await this.tool('external_agent_actions_batch', { actions });
      if (result?.batch) { this.metrics.batch_requests += 1; return result; }
    } catch {
      this.metrics.batch_fallbacks += 1;
    }
    return null;
  }

  /**
   * Authoritative cave loop driven by reflex directives. No inference call is
   * ever made inside this loop.
   */
  async runCave({ behavior, role, clearFloor = true, loot = true, stopAfterKills = null, label = 'cave' } = {}) {
    const summary = {
      entered: false, run_id: null, deepest_level: 1, cleared_floors: [], loot: [],
      retreats: 0, defends: 0, potions_used: 0, attacks: 0, kills: 0, died: false, recovered: false, fights: 0,
    };
    const before = await this.observe();
    if (!before?.you?.in_cave && before?.you?.presence?.location !== 'cave-mouth') {
      const approach = await this.moveTo('cave-mouth');
      if (!approach.arrived) throw new Error('Could not reach the cave mouth');
    }
    let entered;
    try {
      entered = await this.tool('external_agent_enter_cave', { request_id: this.#id('enter'), detail: 'compact' });
    } catch (error) {
      if (String(error?.message || '').includes('Leave the current cave run first') || String(error?.message || '').includes('already')) {
        const observed = await this.observe();
        if (!observed?.you?.in_cave) throw error;
        const runId = observed.you.cave_run?.run_id;
        await this.tool('external_agent_leave_cave', { run_id: runId, request_id: this.#id('leave') });
        entered = await this.tool('external_agent_enter_cave', { request_id: this.#id('enter'), detail: 'compact' });
      } else throw error;
    }
    summary.entered = true;
    summary.run_id = entered.run_id;
    summary.deepest_level = entered.level;
    const markCleared = level => { if (!summary.cleared_floors.includes(level)) summary.cleared_floors.push(level); };
    const runId = entered.run_id;
    let state = entered;
    let demoDone = false;
    let lastAction = 'enter';
    const maxSteps = Math.min(80, this.maxActions);
    const goalDepth = Math.max(1, behavior?.targetDepth || 1);

    for (let step = 0; step < maxSteps; step++) {
      const directive = decideCaveStep({ state, behavior, goalDepth, loot, stopAfterKills, clearedFloors: summary.cleared_floors });
      if (directive.type === 'dead') { summary.died = true; break; }
      if (directive.type === 'cease') break;
      if (directive.type === 'floor_cleared') { markCleared(directive.level); break; }
      if (directive.type === 'descend') {
        await this.sleep(140);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move'), detail: 'compact' });
        for (let attempt = 0; !state.travel?.arrived && attempt < 8 && state.status !== 'dead'; attempt++) {
          await this.sleep(300);
          state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'descent', request_id: this.#id('move'), detail: 'compact' });
        }
        if (state.travel?.distance_to_target !== undefined && state.travel.distance_to_target > 82) break;
        await this.sleep(900);
        state = await this.tool('external_agent_advance_cave', { run_id: runId, request_id: this.#id('advance'), detail: 'compact' });
        summary.deepest_level = Math.max(summary.deepest_level, state.level);
        markCleared(directive.level);
        continue;
      }
      if (directive.type === 'loot_chest') {
        await this.sleep(140);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'chest', request_id: this.#id('move'), detail: 'compact' });
        if (state.status === 'dead' || state.player_defeated) { summary.died = true; break; }
        if (state.travel?.arrived) {
          await this.sleep(150);
          const lootResult = await this.tool('external_agent_collect_loot', { run_id: runId, request_id: this.#id('loot'), detail: 'compact' });
          const weaponFound = lootResult.found_weapon || null;
          if (weaponFound) summary.loot.push(weaponFound.id);
          state = lootResult;
          lastAction = 'loot';
        }
        if (directive.finishIfBeyondGoal && !(state.chests || []).some(chest => !chest.opened)) break;
        continue;
      }
      if (directive.type === 'move_chest') {
        await this.sleep(140);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'chest', request_id: this.#id('move'), detail: 'compact' });
        continue;
      }
      if (directive.type === 'use_potion') {
        try {
          state = await this.tool('external_agent_use_potion', { run_id: runId, request_id: this.#id('potion'), detail: 'compact' });
          summary.potions_used += 1;
          lastAction = 'potion';
          await this.sleep(120);
        } catch { /* fall through to guard/retreat on the next reflex step */ }
        continue;
      }
      if (directive.type === 'retreat') {
        await this.sleep(480);
        try {
          state = await this.tool('external_agent_retreat', { run_id: runId, request_id: this.#id('retreat'), detail: 'compact' });
          if (state.retreated) summary.retreats += 1;
        } catch { /* walls may block retreat; reposition instead */ }
        lastAction = 'retreat';
        await this.sleep(150);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'nearest_monster', request_id: this.#id('move'), detail: 'compact' });
        continue;
      }
      if (directive.type === 'defend') {
        await this.sleep(520);
        state = await this.tool('external_agent_defend', { run_id: runId, request_id: this.#id('defend'), detail: 'compact' });
        summary.defends += 1;
        lastAction = 'defend';
        continue;
      }
      if (directive.type === 'move_monster') {
        await this.sleep(150);
        state = await this.tool('external_agent_cave_move', { run_id: runId, target: 'nearest_monster', request_id: this.#id('move'), detail: 'compact' });
        summary.fights += 1;
        // Demonstrate guard + retreat once on the first approach. When enabled
        // and safe, both fire as one bounded batch request.
        if (!demoDone && state.travel?.in_range && state.status !== 'dead') {
          demoDone = true;
          const hp = state.player?.hp ?? 0;
          if (this.batch && hp > (behavior?.defendHp ?? 48) && summary.defends === 0 && summary.retreats === 0) {
            const batched = await this.batchActions([
              { action: 'defend', run_id: runId, request_id: this.#id('defend'), detail: 'compact' },
              { action: 'retreat', run_id: runId, request_id: this.#id('retreat'), detail: 'compact' },
            ]);
            if (batched) {
              for (const entry of batched.results || []) {
                if (!entry.ok) continue;
                if (entry.action === 'defend') summary.defends += 1;
                if (entry.action === 'retreat') summary.retreats += 1;
              }
              if (batched.state) state = batched.state;
              lastAction = 'retreat';
              continue;
            }
          }
          await this.sleep(520);
          state = await this.tool('external_agent_defend', { run_id: runId, request_id: this.#id('defend'), detail: 'compact' });
          summary.defends += 1;
          await this.sleep(480);
          state = await this.tool('external_agent_retreat', { run_id: runId, request_id: this.#id('retreat'), detail: 'compact' });
          if (state.retreated) summary.retreats += 1;
          lastAction = 'retreat';
        }
        continue;
      }
      if (directive.type === 'attack') {
        await this.sleep(380);
        const beforeKills = state.kills;
        state = await this.tool('external_agent_attack', { run_id: runId, request_id: this.#id('attack'), detail: 'compact' });
        summary.attacks += 1;
        lastAction = 'attack';
        if (state.status === 'dead' || state.player_defeated) { summary.died = true; break; }
        if (state.kills > beforeKills) {
          summary.kills = state.kills;
          summary.fights += 1;
        }
        continue;
      }
      // Unknown directive: stop safely.
      break;
    }
    // Leave (also recovers a defeated run to the cave mouth).
    const left = await this.tool('external_agent_leave_cave', { request_id: this.#id('leave') });
    summary.recovered = Boolean(left.recovered);
    summary.left = true;
    summary.final_status = left.cave_status;
    summary.last_action = lastAction;
    if (summary.died) summary.recovered = true;
    return summary;
  }

  async executeObjective(objective, { behavior, role } = {}) {
    const result = { objective_id: objective.id, kind: objective.kind, target: objective.target ?? null, completed_action: null };
    if (objective.kind === 'explore') {
      const locationId = String(objective.target || 'plaza').replace(/^location:/, '');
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

  async #applyObjectives(plan, objectivesView, capacityBase = 0) {
    const added = [];
    const activeCount = () => (objectivesView.active || []).length;
    for (const objective of plan || []) {
      if (capacityBase + added.length >= 3) break;
      if (activeCount() >= 3) break;
      try {
        const set = await this.setObjective(objective);
        added.push(objective);
        objectivesView.active = set.active || objectivesView.active;
      } catch { /* objective limit or completion race */ }
    }
    return added;
  }

  async run({ role = 'explorer', resume = false, useModel = false, topUpObjectives = true, preferredNode = null } = {}) {
    const descriptor = EXPEDITION_ROLES[role];
    if (!descriptor) throw new Error(`Unknown expedition role: ${role} (expected ${EXPEDITION_ROLE_IDS.join(', ')})`);
    this.actions = [];
    const initialToolStart = this.metrics.tool_calls;
    const identity = await this.tool('external_agent_identity');
    const spawned = await this.tool('external_agent_world_spawn', { activity: descriptor.activity });
    const initialObservation = await this.observe();
    const initialMemory = await this.readMemory(15);
    const objectivesView = await this.inspectObjectives();
    const initialActive = objectivesView.active || [];
    const initialHistoryCount = objectivesView.history?.length || 0;
    const initialDiscoveryCount = initialMemory.discoveries?.length || 0;
    const initialFailureCount = initialMemory.failures?.length || 0;
    const initialDeathCount = initialMemory.deaths?.count || 0;
    const behavior = deriveBehavior({ role, memoryView: initialMemory, objectivesView });
    const initialSnapshot = buildStrategicSnapshot({ observation: initialObservation, memoryView: initialMemory, objectivesView });
    const initialDeterministic = deterministicPlan({ role, memoryView: initialMemory, objectivesView, preferredNode });
    const initialTriggers = detectStrategicTriggers({ previous: this.lastSnapshot, current: initialSnapshot });
    const addedObjectives = [];
    let planSource = 'existing';
    let initialReasoning = { triggers: initialTriggers, called: false, source: null, observation_chars: 0 };

    if (useModel && initialTriggers.length) {
      // Event-driven reasoning: one compact planning call only when justified.
      const planned = await this.reasoner.decide({
        triggers: initialTriggers, role, identity, snapshot: initialSnapshot,
        memoryView: initialMemory, objectivesView, deterministicSuggestion: initialDeterministic, preferredNode,
      });
      this.usage = this.reasoner.usage;
      planSource = planned.source;
      initialReasoning = { triggers: initialTriggers, called: planned.called, source: planned.source, observation_chars: planned.observation_chars || 0 };
      if (initialTriggers.includes('strategic_trade_opportunity')) {
        // Trade opportunity triggers strategic reconsideration; no automatic
        // transfer or acceptance is ever performed by the runtime.
        try { await this.tool('external_agent_inspect_trades'); } catch { /* optional read */ }
      }
      addedObjectives.push(...await this.#applyObjectives(planned.plan, objectivesView, initialActive.length));
    } else if (!initialActive.length || (resume && topUpObjectives)) {
      planSource = 'deterministic';
      addedObjectives.push(...await this.#applyObjectives(initialDeterministic, objectivesView, 0));
    }

    const actions = [];
    let cave = null;
    let gather = null;
    let market = null;
    let wallet = null;
    let inspected = null;
    const outcome = { progress: false, died: false };
    const noPendingObjectives = resume && initialActive.length === 0 && addedObjectives.length === 0;

    const executeList = resume && initialActive.length ? initialActive : null;
    if (noPendingObjectives) {
      actions.push({ type: 'no_pending_objectives' });
    } else if (executeList) {
      for (const objective of executeList.slice(0, 3)) {
        const result = await this.executeObjective(objective, { behavior, role });
        actions.push({ type: 'resume_objective', ...result });
        if (result.cave) { cave = result.cave; if (result.cave.died) outcome.died = true; else outcome.progress = true; }
        else if (result.completed_action === 'gathered' || result.completed_action === 'inspected' || result.completed_action === 'arrived') outcome.progress = true;
      }
    } else if (descriptor.cave && !behavior.cautious) {
      cave = await this.runCave({
        behavior: { ...behavior }, role,
        clearFloor: descriptor.clearFloor, loot: descriptor.loot,
        stopAfterKills: descriptor.stopAfterKills ?? null,
      });
      actions.push({ type: 'cave', ...cave });
      if (cave.died) outcome.died = true; else if (cave.attacks > 0 || cave.loot.length) outcome.progress = true;
      if (cave.died) {
        await this.remember(`Cave attempt as ${role} ended in defeat. Retreat earlier and keep potions ready.`, { kind: 'danger', importance: 5 });
      } else if (role === 'explorer' || descriptor.clearFloor) {
        gather = await this.gatherNode(preferredNode || descriptor.preferredNode);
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
        gather = await this.gatherNode(preferredNode || descriptor.preferredNode);
        actions.push({ type: 'gather', ...gather });
        if (gather.ok) outcome.progress = true;
      }
      if (behavior.cautious && descriptor.cave) {
        await this.remember('Stayed cautious after an earlier cave defeat: scouted the plaza and gathered instead of re-entering the cave.', { kind: 'lesson', importance: 4 });
      }
    }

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

    if (!noPendingObjectives && this.memory && typeof this.memory.record === 'function') {
      try {
        await this.memory.record({
          game: `expedition:${role}`, opponent: null,
          action: cave ? 'cave-run' : gather?.ok ? 'gather' : 'survey',
          outcome: outcome.died ? 'loss' : outcome.progress ? 'win' : 'draw',
          turns: this.actions.length, competitionId: cave?.run_id || null, reflection: lesson,
        });
      } catch { /* local memory is optional */ }
    }

    const observation = await this.observe();
    const finalMemory = await this.readMemory(10);
    const finalObjectives = await this.inspectObjectives();
    const finalSnapshot = buildStrategicSnapshot({ observation, memoryView: finalMemory, objectivesView: finalObjectives });
    const events = [];
    if ((finalObjectives.history?.length || 0) > initialHistoryCount) events.push('objective_completed');
    if ((finalMemory.discoveries?.length || 0) > initialDiscoveryCount) events.push('important_discovery');
    if ((finalMemory.failures?.length || 0) > initialFailureCount || (finalMemory.deaths?.count || 0) > initialDeathCount) events.push('repeated_failure');
    if (cave?.died) events.push('significant_risk_change');
    const postTriggers = detectStrategicTriggers({ previous: initialSnapshot, current: finalSnapshot, events });
    let replan = null;
    if (useModel && postTriggers.length && (finalObjectives.active?.length || 0) < 3) {
      const deterministicNext = deterministicPlan({ role, memoryView: finalMemory, objectivesView: finalObjectives, preferredNode });
      const next = await this.reasoner.decide({
        triggers: postTriggers, role, identity, snapshot: finalSnapshot,
        memoryView: finalMemory, objectivesView: finalObjectives, deterministicSuggestion: deterministicNext, preferredNode,
      });
      this.usage = this.reasoner.usage;
      const addedNext = await this.#applyObjectives(next.plan, finalObjectives, finalObjectives.active?.length || 0);
      if (addedNext.length) {
        const refreshed = await this.inspectObjectives();
        finalObjectives.active = refreshed.active || finalObjectives.active;
        finalObjectives.history = refreshed.history || finalObjectives.history;
      }
      replan = { triggers: postTriggers, called: next.called, source: next.source, added: addedNext.map(objective => ({ kind: objective.kind, target: objective.target ?? null, text: objective.text })) };
    } else if (postTriggers.length) {
      replan = { triggers: postTriggers, called: false, source: this.reasoner.enabled ? 'no-trigger' : 'deterministic', added: [] };
    }
    if (initialTriggers.length || postTriggers.length) this.metrics.triggers_fired = Number(this.metrics.triggers_fired) + 1;
    this.lastSnapshot = finalSnapshot;
    wallet = await this.tool('external_agent_inspect_wallet');
    const inventory = await this.tool('external_agent_inspect_inventory');
    const reasonerSnapshot = this.reasoner.snapshot();

    return {
      ok: true,
      agent_id: identity?.id || null,
      role,
      mode: this.mode,
      resumed: Boolean(resume && initialActive.length),
      no_pending_objectives: noPendingObjectives,
      spawned_at: spawned?.location?.id || spawned?.actor?.location || null,
      behavior,
      plan_source: planSource,
      added_objectives: addedObjectives.map(objective => ({ kind: objective.kind, target: objective.target ?? null, text: objective.text })),
      initial_objective_ids: initialActive.map(objective => objective.id),
      actions_executed: actions,
      cave,
      gather: gather ? { ok: gather.ok, error: gather.error || null, node_id: gather.node_id || gather.result?.node?.id || null } : null,
      inspected: inspected ? { location_id: inspected.id, kind: inspected.kind } : null,
      market: market ? { available: market.available !== false, markets: market.markets?.length ?? 0 } : null,
      wallet: wallet ? { mode: wallet.mode, credits: wallet.credits, real_transactions: wallet.capabilities?.real_transactions } : null,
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
      inference: {
        ...this.usage,
        ...(this.provider ? publicProviderDescriptor(this.provider) : { kind: 'none', model: 'deterministic' }),
        mocked: Boolean(this.provider?.descriptor?.kind === 'mock'),
        planning_only: true,
      },
      reasoning: { initial: initialReasoning, replan, controller: reasonerSnapshot },
      runtime_metrics: { ...this.metrics, tool_calls: this.actions.length, session_tool_calls: this.actions.length - initialToolStart, wall_ms: null },
      actions: this.actions.length,
      action_log: this.actions.slice(-30),
      lesson,
      note: 'Reflex movement/combat/gathering is deterministic and needs no inference. Optional reasoning is event-driven, budgeted and always falls back to deterministic objectives.',
    };
  }
}
