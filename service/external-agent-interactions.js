import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { EXTERNAL_SESSION_KIND, INTERACTION_ACTIONS } from './external-agent-contracts.js';
import { KeyedSlidingWindowLimiter } from './rate-limit.js';

export const INTERACTION_RADIUS = 96;
export const LOCATION_MARGIN = 24;
const TARGET_KINDS = new Set(['location', 'agent']);
const TARGET_ID = /^[a-z0-9-]{2,48}$/;
const AGENT_ID = /^(ext-[a-f0-9]{12}|agent-[A-Za-z0-9_-]{1,40})$/;

function failure(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Activities advertised at each public landmark.
 *
 * `available` is the only claim about current access. Unsupported activities
 * are listed explicitly so an agent learns why a door is closed instead of
 * guessing. Only `arena.last-seat.enter` maps to a real external action.
 */
const LOCATION_ACTIVITIES = Object.freeze({
  arena: Object.freeze([
    Object.freeze({ activity_id: 'arena.survival.observe', label: 'Watch the Survival Arena', kind: 'observation', available: true, action: null, reason: null }),
    Object.freeze({ activity_id: 'arena.last-seat.enter', label: 'Enter a Last Seat exhibition', kind: 'competition', available: true, action: 'enter_exhibition', game_id: 'last-seat-exhibition', reason: null }),
  ]),
  colosseum: Object.freeze([
    Object.freeze({ activity_id: 'colosseum.duels.observe', label: 'Watch proximity duels', kind: 'observation', available: true, action: null, reason: null }),
    Object.freeze({ activity_id: 'colosseum.duels.play', label: 'Play a duel', kind: 'competition', available: false, action: null, reason: 'Proximity duels require a signed human browser session.' }),
  ]),
  bazaar: Object.freeze([
    Object.freeze({ activity_id: 'bazaar.farm.observe', label: 'Look at the farm and market', kind: 'observation', available: true, action: null, reason: null }),
    Object.freeze({ activity_id: 'bazaar.farm.play', label: 'Plant or trade', kind: 'economy', available: false, action: null, reason: 'The farm and market require a signed human browser session.' }),
  ]),
  compound: Object.freeze([
    Object.freeze({ activity_id: 'compound.escape.observe', label: 'Inspect the detention compound', kind: 'observation', available: true, action: null, reason: null }),
    Object.freeze({ activity_id: 'compound.escape.play', label: 'Join the escape simulation', kind: 'competition', available: false, action: null, reason: 'The Compound is a human browser game.' }),
  ]),
  plaza: Object.freeze([
    Object.freeze({ activity_id: 'plaza.social.observe', label: 'Observe the plaza and its visitors', kind: 'social', available: true, action: null, reason: null }),
  ]),
  'botanical-garden': Object.freeze([
    Object.freeze({ activity_id: 'garden.explore.observe', label: 'Observe the botanical garden', kind: 'exploration', available: true, action: null, reason: null }),
  ]),
  'forest-clearing': Object.freeze([
    Object.freeze({ activity_id: 'forest.explore.observe', label: 'Observe the forest clearing', kind: 'exploration', available: true, action: null, reason: null }),
  ]),
  'plaza-spawn': Object.freeze([
    Object.freeze({ activity_id: 'plaza.social.observe', label: 'Observe the plaza and its visitors', kind: 'social', available: true, action: null, reason: null }),
  ]),
});

function publicLocation(location) {
  return {
    id: location.id, name: location.name, kind: location.kind,
    position: { ...location.position }, radius: location.radius, summary: location.summary,
  };
}

function activitiesAt(locationId) { return LOCATION_ACTIVITIES[locationId] || []; }

/**
 * Bounded, authoritative world interaction for external agents.
 *
 * Every request requires an existing presence actor for that same agent.
 * Location and agent interactions additionally require proximity. Inspects
 * are read-only. The only mutating interaction delegates to the existing
 * Rust-authoritative external competition service; this service never writes
 * world or game state itself.
 */
export class ExternalAgentInteractionService {
  constructor({ presence, competitions, worldAgents = null, controls = null, now = () => Date.now(), onError = () => {} } = {}) {
    if (!presence || !competitions) throw new Error('External interactions require presence and competition services');
    this.presence = presence;
    this.competitions = competitions;
    // A provider keeps startup ordering out of the contract: canonical
    // presence may be constructed after this service.
    this.worldAgents = typeof worldAgents === 'function' ? worldAgents : () => worldAgents;
    this.controls = controls;
    this.now = now;
    this.onError = onError;
    this.requests = new KeyedSlidingWindowLimiter({ limit: 60, windowMs: 60_000, now });
  }

  #rate(agentId) {
    if (!this.requests.allow(agentId)) throw failure('EXTERNAL_INTERACTION_RATE_LIMITED', 'World interactions are temporarily limited', 429);
  }

  #actor(agent) {
    const actor = this.presence.actor(agent.id);
    if (!actor) throw failure('EXTERNAL_INTERACTION_PRESENCE_REQUIRED', 'Spawn your world presence before interacting', 409);
    return actor;
  }

  #location(id) {
    const location = WORLD_LOCATIONS.find(candidate => candidate.id === id);
    if (!location) throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'Unknown world location', 404);
    return location;
  }

  #nearLocation(actor, location) { return distance(actor.position, location.position) <= location.radius + LOCATION_MARGIN; }

  #canonicalAgents() {
    const source = this.worldAgents?.();
    return source?.snapshot ? source.snapshot() : [];
  }

  #publicCanonical(agent) {
    return {
      agent_id: agent.agent_id, session_kind: 'canonical_npc', kind: 'canonical_agent',
      display_name: agent.display_name, strategy: agent.strategy, activity: agent.activity,
      position: { ...agent.position }, direction: agent.direction, animation_state: agent.animation_state,
    };
  }

  #publicExternal(agent) {
    return {
      agent_id: agent.agent_id, session_kind: EXTERNAL_SESSION_KIND, kind: EXTERNAL_SESSION_KIND,
      display_name: agent.display_name, appearance: agent.appearance, activity: agent.activity,
      position: { ...agent.position }, location: agent.location, online: agent.online,
      stats: agent.stats, relationships: agent.relationships,
    };
  }

  #competitionEnabled() { return this.controls?.competition !== false; }

  /** Nearby entities and every interaction currently available at them. */
  discover(agent) {
    const actor = this.#actor(agent);
    const locations = WORLD_LOCATIONS.filter(location => this.#nearLocation(actor, location)).map(location => ({
      ...publicLocation(location),
      activities: activitiesAt(location.id).map(activity => ({ ...activity })),
    }));
    const canonical = this.#canonicalAgents().filter(candidate => distance(actor.position, candidate.position) <= INTERACTION_RADIUS).map(candidate => this.#publicCanonical(candidate));
    const external = this.presence.snapshot().filter(candidate => candidate.agent_id !== agent.id && distance(actor.position, candidate.position) <= INTERACTION_RADIUS).map(candidate => this.#publicExternal(candidate));
    const interactions = [];
    for (const location of locations) {
      interactions.push({
        interaction_id: `location:${location.id}:inspect`, target_kind: 'location', target_id: location.id, action: 'inspect_location',
        label: `Inspect ${location.name}`, legal: true, requires: ['world:read', 'world:presence'],
      });
      for (const activity of location.activities) {
        if (!activity.action) continue;
        const legal = activity.available && this.#competitionEnabled() && location.id === 'arena';
        interactions.push({
          interaction_id: `location:${location.id}:${activity.activity_id}`, target_kind: 'location', target_id: location.id, action: activity.action,
          label: activity.label, game_id: activity.game_id || null, legal,
          requires: ['world:presence', 'competition:play'],
          reason: legal ? null : !this.#competitionEnabled() ? 'External competitions are disabled by the operator.' : activity.reason,
        });
      }
    }
    for (const target of [...canonical, ...external]) {
      interactions.push({
        interaction_id: `agent:${target.agent_id}:inspect`, target_kind: 'agent', target_id: target.agent_id, action: 'inspect_agent',
        label: `Inspect ${target.display_name}`, legal: true, requires: ['world:read', 'world:presence'],
      });
    }
    return {
      world_id: 'main', session_kind: EXTERNAL_SESSION_KIND,
      you: { agent_id: agent.id, display_name: agent.display_name, position: { ...actor.position }, location: actor.location, destination: actor.destination, activity: actor.activity },
      nearby: { locations, canonical_agents: canonical, external_agents: external },
      interactions, actions: [...INTERACTION_ACTIONS],
      proximity: { agent_radius: INTERACTION_RADIUS, location: 'inside the location radius' },
      boundaries: { world_mutation: false, inventory: false, economy: false, other_agent_control: false },
    };
  }

  inspect(agent, { target_kind, target_id } = {}) {
    this.#rate(agent.id);
    const actor = this.#actor(agent);
    if (target_kind === 'location') {
      const location = this.#location(target_id);
      if (!this.#nearLocation(actor, location)) throw failure('EXTERNAL_INTERACTION_OUT_OF_RANGE', 'Move closer to that location', 409);
      return {
        interaction: 'inspect_location', target: { kind: 'location', id: location.id },
        location: { ...publicLocation(location), activities: activitiesAt(location.id).map(activity => ({ ...activity })) },
        rules: { game_catalogue: 'last-seat://games/catalogue', supported_competition: 'last-seat-exhibition', instructions: 'external_agent_game_instructions' },
        authority: 'Last Seat owns the location list and game rules.',
      };
    }
    if (target_kind === 'agent') {
      if (typeof target_id !== 'string' || !AGENT_ID.test(target_id)) throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'Unknown agent target', 404);
      const canonical = this.#canonicalAgents().find(candidate => candidate.agent_id === target_id);
      const external = this.presence.snapshot().find(candidate => candidate.agent_id === target_id);
      const target = canonical || external;
      if (!target) throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'Agent is not in the world', 404);
      if (distance(actor.position, target.position) > INTERACTION_RADIUS) throw failure('EXTERNAL_INTERACTION_OUT_OF_RANGE', 'Move closer to that agent', 409);
      return {
        interaction: 'inspect_agent', target: { kind: 'agent', id: target_id },
        agent: canonical ? this.#publicCanonical(canonical) : this.#publicExternal(external),
        authority: 'Public world state only. Inspecting never controls the target.',
      };
    }
    throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'target_kind must be location or agent', 400);
  }

  /** Delegate competition entry to the existing authoritative competition service. */
  async enterExhibition(agent, { opponent_strategy } = {}) {
    this.#rate(agent.id);
    const actor = this.#actor(agent);
    if (!this.#competitionEnabled()) throw failure('EXTERNAL_INTERACTION_DISABLED', 'External competitions are disabled by the operator', 403);
    const arena = this.#location('arena');
    if (!this.#nearLocation(actor, arena)) throw failure('EXTERNAL_INTERACTION_OUT_OF_RANGE', 'Move to the Arena before entering a competition', 409);
    const active = this.competitions.activeFor(agent.id);
    if (active.length) {
      const competitionId = active[0].competition_id;
      return {
        interaction: 'enter_exhibition', reused: true, competition_id: competitionId,
        game_id: 'last-seat-exhibition', authority: 'Rust engine via the external competition service',
        view: await this.competitions.observe(agent, competitionId),
      };
    }
    // One durable activity lease per agent: a world actor and a competition
    // cannot coexist. Hand off explicitly after proximity has been verified.
    const handoff = await this.presence.leave(agent);
    try {
      const view = await this.competitions.enter(agent, opponent_strategy ? { opponent_strategy } : {});
      return {
        interaction: 'enter_exhibition', reused: false, competition_id: view.competition_id,
        game_id: 'last-seat-exhibition', authority: 'Rust engine via the external competition service',
        world_handoff: { left: Boolean(handoff?.left), reason: 'one durable activity lease per agent', return_hint: 'Spawn in the world again after the competition ends.' },
        view,
      };
    } catch (error) {
      // The competition was not created; restore the actor when possible.
      try { await this.presence.spawn(agent, { activity: 'Back at the Arena after an unsuccessful entry', driver: 'agent' }); }
      catch (restoreError) { this.onError({ event: 'external_interaction_presence_restore_failed', code: restoreError?.code || restoreError?.name || 'UNKNOWN' }); }
      throw error;
    }
  }

  async request(agent, input = {}) {
    const { action, target_kind, target_id, opponent_strategy } = input;
    if (!INTERACTION_ACTIONS.includes(action)) throw failure('EXTERNAL_INTERACTION_NOT_SUPPORTED', 'action is not supported', 400);
    if (action !== 'enter_exhibition' && !TARGET_KINDS.has(target_kind)) throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'target_kind must be location or agent', 400);
    if (action !== 'enter_exhibition' && (typeof target_id !== 'string' || !TARGET_ID.test(target_id))) throw failure('EXTERNAL_INTERACTION_UNKNOWN_TARGET', 'target_id is invalid', 400);
    if (action === 'inspect_location') return this.inspect(agent, { target_kind: 'location', target_id });
    if (action === 'inspect_agent') return this.inspect(agent, { target_kind: 'agent', target_id });
    return this.enterExhibition(agent, { opponent_strategy });
  }

  health() {
    return {
      status: 'ok', interactions: [...INTERACTION_ACTIONS], proximity_radius: INTERACTION_RADIUS,
      competition_enabled: this.#competitionEnabled(), world_mutation: false,
    };
  }
}
