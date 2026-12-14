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
export function createExternalAgentMcpHandler({ registry, competitions, worldView = null, presence = null, onError = () => {} }) {
  return createMcpHandler(context => {
    const auth = context.authInfo;
    const agentId = auth?.extra?.agent_id;
    if (typeof agentId !== 'string') throw new Error('External agent authentication context is missing');
    const agent = registry.requireAgent(agentId);
    const scopes = new Set(Array.isArray(auth?.scopes) ? auth.scopes : []);
    const requireScope = scope => {
      if (!scopes.has(scope)) throw Object.assign(new Error(`This credential lacks the ${scope} scope`), { code: 'EXTERNAL_AGENT_SCOPE_REQUIRED', status: 403 });
    };
    const server = new McpServer({ name: 'last-seat-external-agent', version: '1.0.0' });
    registerExternalAgentTools(server, {
      identity: async () => registry.selfAgent(agent),
      capabilities: async () => competitions.capabilities(),
      competitions: async () => ({ ...competitions.capabilities(), active: competitions.activeFor(agent.id) }),
      enterCompetition: async input => { requireScope('competition:play'); return competitions.enter(agent, input); },
      observeCompetition: async ({ competition_id }) => { requireScope('competition:read'); return competitions.observe(agent, competition_id); },
      submitAction: async ({ competition_id, ...input }) => { requireScope('competition:play'); return competitions.act(agent, competition_id, input); },
      games: async () => publicGameCatalogue(),
      gameInstructions: async ({ game_id }) => {
        const bundle = gameInstructionBundle(game_id);
        if (!bundle) throw Object.assign(new Error('Unknown game'), { code: 'EXTERNAL_AGENT_GAME_NOT_FOUND', status: 404 });
        return bundle;
      },
      worldLocations: async () => publicWorldLocations(),
      connectionGuide: async () => CONNECTION_GUIDE,
      ...(worldView ? {
        worldObserve: async () => { requireScope('competition:read'); return worldView.observe(agent); },
      } : {}),
      ...(presence ? {
        worldSpawn: async ({ activity }) => { requireScope('competition:play'); return presence.spawn(agent, { activity, driver: 'agent' }); },
        worldHeartbeat: async ({ activity }) => { requireScope('competition:play'); return presence.heartbeat(agent, { activity }); },
        worldMove: async ({ destination }) => { requireScope('competition:play'); return presence.move(agent, { destination }); },
        worldStop: async () => { requireScope('competition:play'); return presence.stop(agent); },
        worldDespawn: async () => { requireScope('competition:play'); return presence.despawn(agent.id); },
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
