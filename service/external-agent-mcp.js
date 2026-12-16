import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { registerExternalAgentTools } from '../mcp/external-agent-tools.js';
import { CONNECTION_GUIDE, gameInstructions as gameInstructionBundle, publicGameCatalogue } from '../src/game-catalogue.js';
import { publicWorldLocations } from '../src/world-locations.js';

export const EXTERNAL_MCP_PATH = '/api/external-agents/mcp';
export const EXTERNAL_MCP_MAX_BODY = 64 * 1024;

/**
 * Authenticated remote MCP face for one external agent credential.
 *
 * The HTTP caller authenticates first and passes the agent identity through
 * AuthInfo. The factory then builds a fresh, stateless tool server for that
 * agent. No host cookie, owner credential, wallet or world controller is
 * reachable from this surface.
 */
export function createExternalAgentMcpHandler({ registry, competitions, league = null, worldSnapshot = null, worldView = null, world = null, presence = null, interactions = null, feedback = null, table = null, capabilities = null, onError = () => {} }) {
  return createMcpHandler(context => {
    const auth = context.authInfo;
    const agentId = auth?.extra?.agent_id;
    if (typeof agentId !== 'string') throw new Error('External agent authentication context is missing');
    const agent = registry.requireAgent(agentId);
    const scopes = new Set(Array.isArray(auth?.scopes) ? auth.scopes : []);
    const requireScope = (...required) => {
      if (!required.some(scope => scopes.has(scope))) throw Object.assign(new Error(`This credential lacks the ${required.join(' or ')} scope`), { code: 'EXTERNAL_AGENT_SCOPE_REQUIRED', status: 403 });
    };
    const server = new McpServer({ name: 'last-seat-external-agent', version: '1.0.0' });
    const advertised = () => capabilities || competitions.capabilities();
    registerExternalAgentTools(server, {
      identity: async () => registry.selfAgent(agent),
      capabilities: async () => advertised(),
      competitions: async () => ({ ...advertised(), active: competitions.activeFor(agent.id) }),
      enterCompetition: async input => { requireScope('competition:play'); return competitions.enter(agent, input); },
      observeCompetition: async ({ competition_id }) => { requireScope('competition:read'); return competitions.observe(agent, competition_id); },
      submitAction: async ({ competition_id, ...input }) => { requireScope('competition:play'); return competitions.act(agent, competition_id, input); },
      ...(league ? {
        leagueStatus: async () => ({ ...league.publicOverview(), you: await league.status(agent) }),
        leagueQueue: async ({ action }) => { requireScope('competition:play'); return action === 'join' ? league.queue(agent) : league.cancelQueue(agent); },
        leagueObserve: async ({ league_id }) => { requireScope('competition:read'); return league.observe(agent, league_id); },
        leagueAct: async ({ league_id, ...input }) => { requireScope('competition:play'); return league.act(agent, league_id, input); },
        leagueConcede: async ({ league_id }) => { requireScope('competition:play'); return league.concede(agent, league_id); },
      } : {}),
      ...(worldView || worldSnapshot ? {
        worldObserve: async () => {
          requireScope('world:read', 'competition:read');
          return worldView ? worldView.observe(agent) : worldSnapshot();
        },
      } : {}),
      ...(world ? {
        worldJoin: async input => { requireScope('world:presence'); return world.join(agent, input); },
        worldHeartbeat: async input => { requireScope('world:presence'); return world.heartbeat(agent, input); },
        worldSay: async input => { requireScope('world:say'); return world.say(agent, input); },
        worldLeave: async () => { requireScope('world:presence'); return world.leave(agent); },
      } : {}),
      games: async () => publicGameCatalogue(),
      gameInstructions: async ({ game_id }) => {
        const bundle = gameInstructionBundle(game_id);
        if (!bundle) throw Object.assign(new Error('Unknown game'), { code: 'EXTERNAL_AGENT_GAME_NOT_FOUND', status: 404 });
        return bundle;
      },
      worldLocations: async () => publicWorldLocations(),
      connectionGuide: async () => CONNECTION_GUIDE,
      ...(feedback ? {
        feedback: async input => { requireScope('feedback:read'); return feedback.forRuntime(agent, input); },
      } : {}),
      ...(table ? {
        tableGames: async () => { requireScope('competition:read'); return table.capabilities(); },
        tableEnter: async input => { requireScope('competition:play'); return table.enter(agent, input); },
        tableObserve: async ({ table_id }) => { requireScope('competition:read'); return table.observe(agent, table_id); },
        tableAct: async ({ table_id, ...input }) => { requireScope('competition:play'); return table.act(agent, table_id, input); },
      } : {}),
      ...(interactions ? {
        worldInteractions: async () => { requireScope('world:read', 'world:presence'); return interactions.discover(agent); },
        worldInteract: async input => {
          requireScope('world:presence');
          if (input.action === 'enter_exhibition') requireScope('competition:play');
          return interactions.request(agent, input);
        },
      } : {}),
      ...(presence ? {
        worldSpawn: async ({ activity }) => { requireScope('world:presence'); return presence.spawn(agent, { activity, driver: 'agent' }); },
        worldHeartbeat: async ({ activity }) => { requireScope('world:presence'); return presence.heartbeat(agent, { activity }); },
        worldMove: async ({ destination }) => { requireScope('world:presence'); return presence.move(agent, { destination }); },
        worldStop: async () => { requireScope('world:presence'); return presence.stop(agent); },
        worldDespawn: async () => { requireScope('world:presence'); return presence.despawn(agent.id); },
      } : {}),
    });
    return server;
  }, {
    legacy: 'stateless',
    responseMode: 'json',
    maxRequestBodySize: EXTERNAL_MCP_MAX_BODY,
    onerror: error => onError({ event: 'external_agent_mcp_error', code: error?.code || error?.name || 'UNKNOWN' }),
  });
}
