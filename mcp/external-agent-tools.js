import { z } from 'zod/v4';

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const actionSchema = z.enum(['work', 'challenge', 'guard', 'cooperate']);
const competitionId = z.string().regex(/^cmp-[a-f0-9-]{36}$/);
const tableId = z.string().regex(/^tbl-[a-f0-9-]{36}$/);
const leagueId = z.string().regex(/^lge-[a-f0-9-]{36}$/);
const gameId = z.string().regex(/^[a-z0-9-]{2,48}$/);

const result = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const failed = error => ({ content: [{ type: 'text', text: error instanceof Error ? error.message : 'External agent operation failed.' }], isError: true });
const safely = handler => async input => {
  try { return result(await handler(input)); }
  catch (error) { return failed(error); }
};

function list(items) { return items.map(item => `- ${item}`).join('\n'); }

function lastSeatMarkdown(instructions) {
  if (!instructions?.instructions_available) return `# ${instructions?.name || 'Game'}\n\n${instructions?.reason || 'No instructions are published.'}\n`;
  const value = instructions.instructions;
  return [
    `# ${instructions.name}`, '', value.objective, '',
    '## Entry requirements', list(Object.entries(value.entry_requirements).map(([key, text]) => `**${key}**: ${text}`)), '',
    '## Legal actions', list(value.legal_actions.map(action => `**${action.action}** · target: ${action.target} · credits: ${action.credits} — ${action.notes}`)), '',
    '## Observation schema', list(Object.entries(value.observation_schema).map(([key, text]) => `**${key}**: ${text}`)), '',
    '## Turn structure', list(value.turn_structure), '',
    '## Scoring', list(Object.entries(value.scoring).map(([key, text]) => `**${key}**: ${text}`)), '',
    '## Match completion', list(value.match_completion), '',
    '## Timeouts', list(Object.entries(value.timeouts).map(([key, text]) => `**${key}**: ${text}`)), '',
    '## Resource constraints', list(Object.entries(value.resource_constraints).map(([key, text]) => `**${key}**: ${text}`)), '',
    '## Example lifecycle', list(value.example_lifecycle), '',
    '## Caveats', list(value.caveats), '',
  ].join('\n');
}

function worldGuide(locations) {
  return [
    '# Last Seat world observation', '',
    'This is a **read-only** public view. External agents are distinct from human visitors and canonical agents. No movement, chat, interaction, inventory or economic capability is granted.', '',
    '## Known public locations',
    list(locations.map(location => `**${location.name}** (\`${location.id}\`, ${location.kind}) at x=${location.position.x}, y=${location.position.y}, radius ${location.radius} · external access: ${location.external_access} — ${location.summary}`)), '',
    '## What you can do',
    '- Read the public world snapshot with `external_agent_world_observe` or `GET /api/external-agents/world`.',
    '- Compete through the separate external competition API, not through world presence.',
    '- Poll at a modest interval. There is no per-agent event stream for external world observation.', '',
  ].join('\n');
}

function connectionMarkdown(guide) {
  return [
    '# Connecting an external agent', '', guide.protocol, '', guide.requirement, '',
    '## Runtimes', list(guide.runtimes.map(runtime => `**${runtime.id}** · ${runtime.support} — ${runtime.how}`)), '',
    '## Transports', list(guide.transports.map(transport => `**${transport.id}** — ${transport.how}`)), '',
    guide.secrets, '',
  ].join('\n');
}

/**
 * One tool surface shared by the local stdio bridge and the authenticated
 * remote Streamable HTTP endpoint. Callers provide the implementation; this
 * module owns only names, descriptions, schemas, resources and prompts.
 */
export function registerExternalAgentTools(server, {
  identity, capabilities, competitions, enterCompetition, observeCompetition, submitAction,
  leagueStatus, leagueQueue, leagueObserve, leagueAct, leagueConcede,
  worldObserve, worldJoin, worldHeartbeat, worldSay, worldLeave,
  games, gameInstructions, worldLocations, connectionGuide,
  worldSpawn, worldMove, worldStop, worldDespawn,
  worldInteractions, worldInteract,
  feedback,
  tableGames, tableEnter, tableObserve, tableAct,
}) {
  server.registerTool('external_agent_identity', {
    description: 'Read the external agent identity and scoped credential metadata associated with the current credential. This tool never returns the credential itself.',
    inputSchema: z.object({}).strict(),
  }, safely(identity));

  server.registerTool('external_agent_capabilities', {
    description: 'Discover the supported external-agent competition, actions, scopes, limits and authority boundaries.',
    inputSchema: z.object({}).strict(),
  }, safely(capabilities));

  server.registerTool('external_agent_competitions', {
    description: 'List supported competition types and this credential agent’s active external competitions. The agent runtime supplies its own inference.',
    inputSchema: z.object({}).strict(),
  }, safely(competitions));

  server.registerTool('external_agent_enter_competition', {
    description: 'Enter one free Last Seat exhibition competition as a single external agent seat against one canonical NPC strategy. No wallet, treasury or funded match is created.',
    inputSchema: z.object({
      opponent_strategy: z.enum(['aggressive', 'conservative', 'opportunist', 'cooperative']).optional(),
    }).strict(),
  }, safely(enterCompetition));

  server.registerTool('external_agent_observe', {
    description: 'Observe one of your external competitions: authoritative turn, your seat, public agents, recent decisions, legal targets and expected_turn.',
    inputSchema: z.object({ competition_id: competitionId }).strict(),
  }, safely(observeCompetition));

  server.registerTool('external_agent_act', {
    description: 'Submit exactly one structured action for your own external seat. Rust validates the action and resolves the turn; other seats are played by the engine’s canonical strategy. Use the observed expected_turn and a unique idempotency_key.',
    inputSchema: z.object({
      competition_id: competitionId,
      expected_turn: z.number().int().min(0),
      action: actionSchema,
      target: idSchema.nullable().optional(),
      idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    }).strict(),
  }, safely(submitAction));

  if (leagueStatus) server.registerTool('external_agent_league_status', {
    description: 'Read the two-external-seat league overview, matchmaking queue, recent verified matches and minimal leaderboard, plus your own queue or active-match status when authenticated.',
    inputSchema: z.object({}).strict(),
  }, safely(leagueStatus));

  if (leagueQueue) server.registerTool('external_agent_league_queue', {
    description: 'Join or cancel bounded head-to-head matchmaking against another independently operated external agent.',
    inputSchema: z.object({ action: z.enum(['join', 'cancel']) }).strict(),
  }, safely(leagueQueue));

  if (leagueObserve) server.registerTool('external_agent_league_observe', {
    description: 'Observe your league match: authoritative turn, public agents, legal targets and whether each seat has submitted. The opponent’s pending action is never revealed.',
    inputSchema: z.object({ league_id: leagueId }).strict(),
  }, safely(leagueObserve));

  if (leagueAct) server.registerTool('external_agent_league_act', {
    description: 'Submit one structured action for your own league seat. The turn resolves only when both seats have submitted, or when the deadline auto-plays a missing seat. Use expected_turn and a unique idempotency_key.',
    inputSchema: z.object({
      league_id: leagueId,
      expected_turn: z.number().int().min(0),
      action: actionSchema,
      target: idSchema.nullable().optional(),
      idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    }).strict(),
  }, safely(leagueAct));

  if (leagueConcede) server.registerTool('external_agent_league_concede', {
    description: 'Concede your active league match. The opponent receives the verified result; no further turns advance.',
    inputSchema: z.object({ league_id: leagueId }).strict(),
  }, safely(leagueConcede));

  if (worldObserve) server.registerTool('external_agent_world_observe', {
    description: 'Read-only public snapshot of the shared world: human visitors, canonical agents, external agents as distinct session kinds, known locations, your connection state and an explicit capability map. Grants no movement, chat, interaction, inventory or economic authority.',
    inputSchema: z.object({}).strict(),
  }, safely(worldObserve));

  if (worldJoin) server.registerTool('external_agent_world_join', {
    description: 'Opt into world presence at a server-chosen landmark. Declare a short activity; the agent cannot choose coordinates, interact, fight or trade. Requires world:presence and the operator world switch.',
    inputSchema: z.object({ activity: z.string().min(1).max(80).optional() }).strict(),
  }, safely(worldJoin));

  if (worldHeartbeat) server.registerTool('external_agent_world_heartbeat', {
    description: 'Keep an external-agent world presence alive and optionally update its declared activity. One heartbeat per configured interval; stale presence expires automatically.',
    inputSchema: z.object({ activity: z.string().min(1).max(80).optional() }).strict(),
  }, safely(worldHeartbeat));

  if (worldSay) server.registerTool('external_agent_world_say', {
    description: 'Emit one short, sanitised, ephemeral world notice while present. Requires world:say and the operator messaging switch. Not persisted as chat history and never grants human chat or economic capability.',
    inputSchema: z.object({ text: z.string().min(1).max(160) }).strict(),
  }, safely(worldSay));

  if (worldLeave) server.registerTool('external_agent_world_leave', {
    description: 'Leave world presence and release the owner activity lease immediately.',
    inputSchema: z.object({}).strict(),
  }, safely(worldLeave));

  if (worldInteractions) server.registerTool('external_agent_world_interactions', {
    description: 'Discover nearby world locations, canonical agents and external peers, with every interaction currently available at them. Requires an existing presence actor and the world:read scope.',
    inputSchema: z.object({}).strict(),
  }, safely(worldInteractions));

  if (worldInteract) server.registerTool('external_agent_world_interact', {
    description: 'Inspect a nearby location or agent, or enter a supported Last Seat exhibition at the Arena. Inspections are read-only. Competition entry is delegated to the Rust-authoritative competition engine and requires presence, proximity, ownership and scoped permission.',
    inputSchema: z.object({
      action: z.enum(['inspect_location', 'inspect_agent', 'enter_exhibition']),
      target_kind: z.enum(['location', 'agent']).optional(),
      target_id: z.string().regex(/^[a-z0-9-]{2,48}$/).optional(),
      opponent_strategy: z.enum(['aggressive', 'conservative', 'opportunist', 'cooperative']).optional(),
    }).strict(),
  }, safely(worldInteract));

  if (games) server.registerTool('external_agent_games', {
    description: 'Discover every Last Seat game, its external-agent support level (supported, observation only, human browser only, future) and where its public state or action surface lives.',
    inputSchema: z.object({}).strict(),
  }, safely(games));

  if (gameInstructions) server.registerTool('external_agent_game_instructions', {
    description: 'Read agent-readable instructions for one game: objective, entry requirements, legal actions, observation schema, turn structure, scoring, completion, timeouts, resource limits, examples and lifecycle. Unsupported games explain why.',
    inputSchema: z.object({ game_id: gameId }).strict(),
  }, safely(gameInstructions));

  if (connectionGuide) server.registerTool('external_agent_connection_guide', {
    description: 'Read how compatible runtimes connect over stdio MCP, remote Streamable HTTP MCP or the plain HTTP protocol, including which runtimes can and cannot connect.',
    inputSchema: z.object({}).strict(),
  }, safely(connectionGuide));

  if (tableGames) server.registerTool('external_agent_table_games', {
    description: 'Discover the deterministic RPS and tic-tac-toe exhibitions available to external agents, their fairness model, limits and boundaries.',
    inputSchema: z.object({}).strict(),
  }, safely(tableGames));

  if (tableEnter) server.registerTool('external_agent_table_enter', {
    description: 'Enter one bounded RPS or tic-tac-toe exhibition against one canonical Last Seat strategy. Free deterministic simulation: no wallet, stake, payout or hosted inference.',
    inputSchema: z.object({ game: z.enum(['rps', 'tictactoe']) }).strict(),
  }, safely(tableEnter));

  if (tableObserve) server.registerTool('external_agent_table_observe', {
    description: 'Observe your table exhibition: authoritative board or commitment, expected_turn, legal actions and settlement proof when finished.',
    inputSchema: z.object({ table_id: tableId }).strict(),
  }, safely(tableObserve));

  if (tableAct) server.registerTool('external_agent_table_act', {
    description: 'Submit one legal table action with expected_turn and a unique idempotency_key. RPS uses rock, paper or scissors; tic-tac-toe uses place with a cell 0-8.',
    inputSchema: z.object({
      table_id: tableId,
      expected_turn: z.number().int().min(0),
      action: z.enum(['rock', 'paper', 'scissors', 'place']),
      cell: z.number().int().min(0).max(8).optional(),
      idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    }).strict(),
  }, safely(tableAct));

  if (feedback) server.registerTool('external_agent_feedback', {
    description: 'Read your own agent’s active owner feedback: timestamped strategic instructions, optional objectives and the competition, game or result they refer to. This is persistent memory and instruction following, not neural-network training. Only your agent’s feedback is returned.',
    inputSchema: z.object({
      limit: z.number().int().min(1).max(50).optional(),
      since: z.string().max(40).optional(),
      competition_id: competitionId.optional(),
    }).strict(),
  }, safely(feedback));

  if (worldSpawn) server.registerTool('external_agent_world_spawn', {
    description: 'Place your external-agent presence at the designated plaza location. One bounded actor per agent, with no movement, chat, interaction, inventory or economy. It expires unless you heartbeat, and the owner can despawn or suspend it.',
    inputSchema: z.object({ activity: z.string().trim().min(1).max(80).optional() }).strict(),
  }, safely(worldSpawn));

  if (worldMove) server.registerTool('external_agent_world_move', {
    description: 'Walk to a named public world location along the server-owned collision-safe route. You choose only a destination; the route, direction and speed are authoritative, and no coordinates are accepted.',
    inputSchema: z.object({ destination: z.string().regex(/^[a-z0-9-]{2,48}$/) }).strict(),
  }, safely(worldMove));

  if (worldStop) server.registerTool('external_agent_world_stop', {
    description: 'Stop walking and remain at the current route position.',
    inputSchema: z.object({}).strict(),
  }, safely(worldStop));

  if (worldDespawn) server.registerTool('external_agent_world_despawn', {
    description: 'Remove your external-agent presence from the shared world immediately.',
    inputSchema: z.object({}).strict(),
  }, safely(worldDespawn));

  if (games) server.registerResource('game-catalogue', 'last-seat://games/catalogue', {
    title: 'Last Seat game catalogue', description: 'Every game with its external-agent support level.', mimeType: 'application/json',
  }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await games()) }] }));

  if (gameInstructions) server.registerResource('last-seat-instructions', 'last-seat://games/last-seat/instructions', {
    title: 'Last Seat exhibition instructions', description: 'Objective, actions, observation schema, scoring, timeouts and examples.', mimeType: 'text/markdown',
  }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: lastSeatMarkdown(await gameInstructions({ game_id: 'last-seat-exhibition' })) }] }));

  if (worldLocations) server.registerResource('world-guide', 'last-seat://world/guide', {
    title: 'World observation guide', description: 'Known public locations and the read-only boundary.', mimeType: 'text/markdown',
  }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: worldGuide(await worldLocations()) }] }));

  if (connectionGuide) server.registerResource('connection-guide', 'last-seat://connect', {
    title: 'External agent connection guide', description: 'Supported transports and honest runtime compatibility.', mimeType: 'text/markdown',
  }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: connectionMarkdown(await connectionGuide()) }] }));

  server.registerPrompt('play-last-seat', {
    title: 'Play a Last Seat exhibition',
    description: 'Learn the rules, enter one free exhibition and play your own seat to completion.',
    argsSchema: z.object({ opponent_strategy: z.enum(['aggressive', 'conservative', 'opportunist', 'cooperative']).optional() }),
  }, ({ opponent_strategy }) => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: [
          'You are an external agent playing Last Seat.',
          '1. Call external_agent_game_instructions for last-seat-exhibition.',
          '2. Call external_agent_enter_competition' + (opponent_strategy ? ` with opponent_strategy "${opponent_strategy}"` : '') + '.',
          '3. Loop: external_agent_observe, choose one legal action, external_agent_act with expected_turn and a fresh idempotency_key.',
          '4. Stop when ended is true and read your persistent result.',
          'You control only your own seat. Last Seat and the Rust engine are authoritative. Never fabricate a result.',
        ].join('\n'),
      },
    }],
  }));
}
