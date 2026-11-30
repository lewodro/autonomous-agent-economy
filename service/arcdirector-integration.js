import { adapterFactories } from './adapters.js';
import { fallback, settings as modelSettings, validateDecision } from './model-adapter.js';
import { sharedRuntime } from './arcdirector-runtime.js';
import { WORLD_AGENT_ROUTE } from './world-agent-presence.js';

/**
 * Experimental Last Seat <-> ArcDirector wiring. Nothing is registered unless the
 * server process sets ENABLE_ARCDIRECTOR=1. The ArcDirector core returns an Arc;
 * Last Seat converts it into a bounded action request and applies it itself.
 */

const ARENA_VERBS = new Set(['work', 'guard', 'challenge', 'cooperate']);
const WORLD_VERBS = new Set(['observe', 'navigate', 'explore', 'inspect', 'gather', 'inspect_inventory', 'interact', 'wait']);
const WORLD_GOALS = [
  'Explore nearby landmarks and report what you see.',
  'Gather resources and improve your equipment.',
  'Observe other agents and look for an interaction.',
];
const PERSONALITIES = ['curious and careful', 'bold and efficient', 'social and watchful'];
// Each experimental agent gets a small, distinct action allowlist. The model cannot
// request an action outside it; the server still validates whatever it chooses.
const WORLD_VERB_SETS = [
  ['observe', 'navigate', 'explore', 'wait'],
  ['inspect', 'gather', 'inspect_inventory', 'navigate', 'wait'],
  ['observe', 'interact', 'wait'],
];

function livingTargets(observation, selfId) {
  const agents = Array.isArray(observation?.agents) ? observation.agents : [];
  return agents.filter((agent) => agent?.id !== selfId && agent?.alive !== false).map((agent) => agent.id).slice(0, 12);
}

class ArcDirectorArenaAdapter {
  constructor(profile, budget) {
    this.profile = profile;
    this.budget = budget;
    this.options = modelSettings(profile);
  }

  async decide(observation) {
    const profile = this.profile;
    const cost = 2_048;
    try {
      this.budget.reserve(profile.id, { ...this.options, max_requests: this.options.max_requests }, cost);
      if (this.budget.persist) await this.budget.persist();
    } catch {
      return fallback(profile, 'ArcDirector inference budget exhausted; local fallback.');
    }
    try {
      const steps = await sharedRuntime().think({ id: profile.id, mode: 'arena', profile, observation });
      const step = steps.find((candidate) => ARENA_VERBS.has(candidate.verb));
      if (!step) return fallback(profile, 'ArcDirector produced no executable Last Seat action; local fallback.');
      let action = step.verb;
      let target = typeof step.args?.target === 'string' ? step.args.target.slice(0, 40) : null;
      if (action === 'challenge' || action === 'cooperate') {
        const living = livingTargets(observation, profile.id);
        if (!living.includes(target)) target = living[0] || null;
        if (!target) action = 'guard';
      } else {
        target = null;
      }
      return validateDecision({ action, target }, profile);
    } catch {
      return fallback(profile, 'ArcDirector request failed; deterministic local fallback.');
    }
  }
}

/** Dev-only controller: three real world verbs, executed by authoritative services. */
export class ArcDirectorWorldController {
  constructor({ worldAgents, worldEconomy, agentIds = ['agent-1', 'agent-2', 'agent-3'], intervalMs = 4_000, runtime = sharedRuntime() } = {}) {
    if (!worldAgents || !worldEconomy) throw new Error('World controller requires authoritative world services');
    this.worldAgents = worldAgents;
    this.worldEconomy = worldEconomy;
    this.agentIds = agentIds.filter((id) => /^agent-(?:[1-9]|1\d|20)$/.test(id)).slice(0, 3);
    this.intervalMs = Math.min(60_000, Math.max(1_000, Number(intervalMs) || 4_000));
    this.runtime = runtime;
    this.timer = null;
    this.lastResult = new Map();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick().catch(() => {}); }, this.intervalMs);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  nearestWaypoint(position) {
    let best = 0;
    let distance = Infinity;
    WORLD_AGENT_ROUTE.forEach((point, index) => {
      const candidate = Math.hypot(point.x - position.x, point.y - position.y);
      if (candidate < distance) { distance = candidate; best = index; }
    });
    return best;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.tickInner();
    } finally {
      this.busy = false;
    }
  }

  async tickInner() {
    const agents = this.worldAgents.snapshot();
    const nodes = this.worldEconomy.nodes().filter((node) => node.available).slice(0, 8);
    for (const [index, id] of this.agentIds.entries()) {
      const agent = agents.find((candidate) => candidate.agent_id === id);
      if (!agent) continue;
      const observation = {
        turn: Math.floor(Date.now() / 1000),
        agents: agents.map((candidate) => ({
          id: candidate.agent_id,
          name: candidate.display_name,
          alive: true,
          credits: 0,
          x: candidate.position?.x ?? 0,
          y: candidate.position?.y ?? 0,
        })),
        nodes: nodes.map((node) => ({
          id: node.id, label: `${node.kind} (${node.zone})`,
          position: node.position, available: true,
        })),
      };
      const profile = {
        id,
        strategy: PERSONALITIES[index] || 'balanced',
        personality: PERSONALITIES[index] || 'balanced',
        prompt: WORLD_GOALS[index] || WORLD_GOALS[0],
      };
      const steps = await this.runtime.think({
        id, mode: 'world', profile, observation,
        verbs: WORLD_VERB_SETS[index % WORLD_VERB_SETS.length],
        about: `Mode: world. Your standing goal: ${profile.prompt} Pick one verb from your kit that serves that goal now.`,
      });
      const step = steps.find((candidate) => WORLD_VERBS.has(candidate.verb));
      if (!step) continue;
      this.lastResult.set(id, await this.apply(id, agent, step, nodes));
    }
  }

  async apply(id, agent, step, nodes) {
    const position = agent.position || { x: 0, y: 0 };
    const nearby = nodes.map((node) => ({ node, distance: Math.hypot(node.position.x - position.x, node.position.y - position.y) }))
      .sort((a, b) => a.distance - b.distance);
    const others = this.worldAgents.snapshot().filter((candidate) => candidate.agent_id !== id).slice(0, 1);
    let result = { verb: step.verb, status: 'ignored' };
    if (step.verb === 'observe') {
      this.worldAgents.setIntent(id, { activity: `Observing ${nearby.length} nearby landmarks` });
      result = { verb: step.verb, status: 'ok' };
    } else if (step.verb === 'navigate' || step.verb === 'explore') {
      const named = typeof step.args?.landmark === 'string'
        ? nodes.find((node) => node.id === step.args.landmark || node.zone === step.args.landmark) : null;
      const target = named?.position || nearby[0]?.node?.position;
      const waypoint = target
        ? this.nearestWaypoint(target)
        : (this.nearestWaypoint(position) + 7) % WORLD_AGENT_ROUTE.length;
      this.worldAgents.setIntent(id, { waypoint, activity: `Heading to ${named?.zone || 'a nearby landmark'}` });
      result = { verb: step.verb, status: 'ok', waypoint };
    } else if (step.verb === 'inspect') {
      const node = nearby[0]?.node;
      this.worldAgents.setIntent(id, { activity: node ? `Inspecting ${node.zone}` : 'Inspecting the area' });
      result = { verb: step.verb, status: node ? 'ok' : 'no-target' };
    } else if (step.verb === 'gather') {
      const chosen = typeof step.args?.node_id === 'string'
        ? nodes.find((node) => node.id === step.args.node_id) : nearby[0]?.node;
      if (chosen && Math.hypot(chosen.position.x - position.x, chosen.position.y - position.y) <= 72) {
        const outcome = await this.worldEconomy.gather(`agent:${id}`, { node_id: chosen.id }, position);
        result = { verb: step.verb, status: 'ok', node_id: chosen.id, credits: outcome.profile?.credits };
      } else {
        this.worldAgents.setIntent(id, { activity: chosen ? `Approaching ${chosen.zone}` : 'Looking for resources' });
        if (chosen) this.worldAgents.setIntent(id, { waypoint: this.nearestWaypoint(chosen.position) });
        result = { verb: step.verb, status: 'out-of-range' };
      }
    } else if (step.verb === 'inspect_inventory') {
      this.worldAgents.setIntent(id, { activity: 'Checking carried supplies' });
      result = { verb: step.verb, status: 'ok' };
    } else if (step.verb === 'interact') {
      const other = others[0];
      if (other) {
        this.worldAgents.setIntent(id, { activity: `Greeting ${other.display_name}` });
        result = { verb: step.verb, status: 'ok', target: other.agent_id };
      } else {
        result = { verb: step.verb, status: 'no-target' };
      }
    } else if (step.verb === 'wait') {
      this.worldAgents.setIntent(id, { activity: 'Reconsidering the plan', pauseMs: 2_000 });
      result = { verb: step.verb, status: 'ok' };
    }
    this.runtime.record({ mode: 'world', agent_id: id, kind: 'action_result', ...result });
    return result;
  }

  status() {
    return Object.fromEntries([...this.lastResult].map(([id, result]) => [id, result]));
  }
}

export function registerArcDirectorProvider() {
  if (!adapterFactories.has('arcdirector')) {
    adapterFactories.set('arcdirector', (profile, budget) => new ArcDirectorArenaAdapter(profile, budget));
  }
  return adapterFactories;
}
