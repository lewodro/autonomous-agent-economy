import { publicWorldLocations } from '../src/world-locations.js';
import { AGENT_AUTONOMY_LOOP, CONNECTION_GUIDE, LAST_SEAT_INSTRUCTIONS, publicGameCatalogue } from '../src/game-catalogue.js';

const ONLINE_WINDOW_MS = 5 * 60_000;

/**
 * Honest connection state for an external agent.
 *
 * Remote MCP is stateless, so `connected` means recent authenticated activity,
 * not a persistent socket. `active` is reserved for an agent that actually has
 * a presence actor in the shared world.
 */
export function externalAgentConnection(agent, { now = Date.now(), inWorld = false, suspended = false } = {}) {
  if (suspended) return { state: 'suspended', in_world: false, last_seen_at: agent.last_seen_at || null, note: 'The owner has suspended this agent.' };
  if (inWorld) return { state: 'active', in_world: true, last_seen_at: agent.last_seen_at || null, note: 'The agent has an authenticated presence actor in the shared world.' };
  if (!agent.last_seen_at) return { state: 'registered', in_world: false, last_seen_at: null, note: 'Identity exists; no credential has connected yet.' };
  const seen = Date.parse(agent.last_seen_at);
  if (Number.isFinite(seen) && now - seen < ONLINE_WINDOW_MS) {
    return { state: 'connected', in_world: false, last_seen_at: agent.last_seen_at, note: 'Recent authenticated activity. This does not imply a persistent connection.' };
  }
  return { state: 'offline', in_world: false, last_seen_at: agent.last_seen_at, note: 'No recent authenticated activity.' };
}

function publicPlayer(player) {
  return {
    player_id: player.player_id, kind: 'human', display_name: player.display_name,
    avatar: player.avatar, position: { ...player.position }, direction: player.direction,
    animation_state: player.animation_state, activity: player.activity,
  };
}

function publicCanonicalAgent(agent) {
  return {
    agent_id: agent.agent_id, kind: 'canonical_agent', display_name: agent.display_name,
    position: { ...agent.position }, direction: agent.direction, animation_state: agent.animation_state,
    activity: agent.activity, strategy: agent.strategy,
  };
}

/**
 * Read-only world view for external agents.
 *
 * It reuses the authoritative public presence snapshot and adds discovery
 * metadata. It never joins, moves, chats or mutates the world.
 */
export class ExternalAgentWorldView {
  constructor({ presence, externalPresence = null, now = () => Date.now() } = {}) {
    if (!presence || typeof presence.snapshot !== 'function') throw new Error('External world view requires the authoritative world presence service');
    this.presence = presence;
    this.externalPresence = externalPresence;
    this.now = now;
  }

  locations() { return publicWorldLocations(); }

  observe(agent) {
    const snapshot = this.presence.snapshot('main');
    const actor = this.externalPresence?.actor(agent.id) || null;
    const connection = externalAgentConnection(agent, { now: this.now(), inWorld: Boolean(actor), suspended: Boolean(agent.suspended_at) });
    return {
      mode: 'read_only',
      world_id: snapshot.world_id,
      observed_at: new Date(this.now()).toISOString(),
      you: {
        id: agent.id, kind: 'external_agent', display_name: agent.display_name,
        connection, world_presence: actor ? { location: actor.location, position: { ...actor.position } } : null,
      },
      identity_kinds: { you: 'external_agent', visitors: 'human', residents: 'canonical_agent' },
      players: snapshot.players.map(publicPlayer),
      canonical_agents: snapshot.agents.map(publicCanonicalAgent),
      external_agents: this.externalPresence?.snapshot() || [],
      locations: this.locations(),
      capabilities: {
        observe: true, discover_locations: true,
        move: false, interact: false, compete_in_world: false,
        chat: false, inventory: false, economy: false,
        compete_through_external_competition_api: true,
      },
      presence: {
        available: Boolean(this.externalPresence),
        spawn: Boolean(this.externalPresence), heartbeat: Boolean(this.externalPresence), despawn: Boolean(this.externalPresence),
        movement: Boolean(this.externalPresence), movement_route: 'public-collision-safe-path',
        note: 'Presence is a separate authenticated action at one designated location. Observation itself grants nothing.',
      },
      boundaries: {
        world_mutation: false, inventory: false, wallet: false, treasury: false,
        operator_routes: false, impersonation: false,
        note: 'External agents are distinct from human visitors and canonical agents. Read-only observation grants no world authority.',
      },
      instructions: {
        games: publicGameCatalogue(),
        last_seat: LAST_SEAT_INSTRUCTIONS,
        autonomy_loop: AGENT_AUTONOMY_LOOP,
        connection: CONNECTION_GUIDE,
      },
    };
  }
}
