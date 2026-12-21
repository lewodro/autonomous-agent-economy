import { z } from 'zod/v4';

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const actionSchema = z.enum(['work', 'challenge', 'guard', 'cooperate']);
const competitionId = z.string().regex(/^cmp-[a-f0-9-]{36}$/);
const tableId = z.string().regex(/^tbl-[a-f0-9-]{36}$/);
const leagueId = z.string().regex(/^lge-[a-f0-9-]{36}$/);
const gameId = z.string().regex(/^[a-z0-9-]{2,48}$/);
const caveRunId = z.string().regex(/^cave-[a-f0-9-]{36}$/);
const requestId = z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/);
const externalAgentIdSchema = z.string().regex(/^ext-[a-f0-9]{12}$/);
const locationId = z.string().regex(/^(resource-)?[a-z0-9-]{2,48}$/);
const tradeSide = z.object({
  credits: z.number().int().min(0).max(25).optional(),
  items: z.array(z.object({ item: z.string().regex(/^[a-z0-9_:-]{2,40}$/), qty: z.number().int().min(1).max(50).optional() }).strict()).max(4).optional(),
}).strict();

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
  gameplayObserve, gameplayInspectLocation, gameplayInventory, gameplayEquip, gameplayGather,
  gameplayEnterCave, gameplayLeaveCave, gameplayCaveMove, gameplayAttack, gameplayDefend,
  gameplayRetreat, gameplayAdvanceCave, gameplayCollectLoot, gameplayGatherCave, gameplayRespawnCave, gameplayUsePotion,
  gameplayObjectives, gameplaySetObjective, gameplayMemory, gameplayRemember,
  gameplayMarket, gameplayWallet, gameplayTransaction,
  gameplayTrades, gameplayProposeTrade, gameplayRespondTrade,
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

  if (gameplayObserve) server.registerTool('external_agent_observe_world', {
    description: 'Live, bounded personal perception for external gameplay: your role, presence, stamina, nearby locations/entities/resource nodes, cave entrance, active objectives, and clearly separated retained memory/discoveries. Requires world:read or world:presence and the operator gameplay switch.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayObserve));

  if (gameplayInspectLocation) server.registerTool('external_agent_inspect_location', {
    description: 'Inspect one known location or resource-node destination. Returns current bounded public details, distance and whether the cave can be entered or a resource gathered. Read-only; no coordinates are accepted.',
    inputSchema: z.object({ location_id: locationId }).strict(),
  }, safely(gameplayInspectLocation));

  if (gameplayInventory) server.registerTool('external_agent_inspect_inventory', {
    description: 'Read your equipment, gathered materials, potions, simulated test credits, stamina and gameplay statistics.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayInventory));

  if (gameplayEquip) server.registerTool('external_agent_equip_item', {
    description: 'Equip a weapon you already own in the shared WorldFarm inventory. The server owns weapon stats and validates ownership; equipment persists across sessions and applies to the next cave run.',
    inputSchema: z.object({ item_id: z.enum(['wooden_sword', 'iron_sword', 'steel_sword', 'frostblade']).optional(), weapon_id: z.enum(['wooden_sword', 'iron_sword', 'steel_sword', 'frostblade']).optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayEquip));

  if (gameplayGather) server.registerTool('external_agent_gather_resource', {
    description: 'Gather an available resource node you are standing near. Uses the authoritative world economy: range, respawn and rewards are validated server-side. Awards simulated test credits and one inventory material. Idempotent with request_id.',
    inputSchema: z.object({ node_id: z.string().regex(/^[a-z0-9-]{2,48}$/), request_id: requestId.optional() }).strict(),
  }, safely(gameplayGather));

  if (gameplayEnterCave) server.registerTool('external_agent_enter_cave', {
    description: 'Enter a real cave mouth (cave-north, cave-east, cave-south, cave-west or echo-cave) while standing at it. Starts a fresh authoritative v2 run on your shared WorldFarm loadout; monsters, walls, stamina, hazards, loot, extraction and defeat follow the same rules as human visitors. Returns the existing live run when reconnecting.',
    inputSchema: z.object({ site_id: z.enum(['cave-north', 'cave-east', 'cave-south', 'cave-west', 'echo-cave']).optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayEnterCave));

  if (gameplayLeaveCave) server.registerTool('external_agent_leave_cave', {
    description: 'Use the floor exit. On depth 1 this extracts and banks carried credits, XP and relics through WorldFarm (idempotent); on deeper floors it climbs one level toward the entrance. A defeated run is recovered to the cave mouth. Move to the exit first with external_agent_cave_move.',
    inputSchema: z.object({ request_id: requestId.optional() }).strict(),
  }, safely(gameplayLeaveCave));

  if (gameplayCaveMove) server.registerTool('external_agent_cave_move', {
    description: 'Move inside the cave along a server-validated walkable path toward a named target (nearest_monster, chest, resource, relic, descent, exit, entry, away_from_monster) or one short cardinal step. Walls, step distance and the shared stamina rules are authoritative.',
    inputSchema: z.object({
      run_id: caveRunId.optional(),
      target: z.enum(['nearest_monster', 'chest', 'resource', 'relic', 'descent', 'exit', 'entry', 'away_from_monster', 'up', 'down', 'left', 'right']),
      request_id: requestId.optional(),
    }).strict(),
  }, safely(gameplayCaveMove));

  if (gameplayAttack) server.registerTool('external_agent_attack', {
    description: 'Strike the nearest living monster within your equipped weapon range. The server validates range, damage, defeat rewards and duplicate request_id values.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId }).strict(),
  }, safely(gameplayAttack));

  if (gameplayDefend) server.registerTool('external_agent_defend', {
    description: 'Raise a brief guard stance (shared with human visitors) that mitigates monster and hazard damage for 1.4 seconds. Costs the same stamina as humans.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayDefend));

  if (gameplayRetreat) server.registerTool('external_agent_retreat', {
    description: 'Take a bounded wall-safe step away from the nearest living monster using the same movement rules as humans.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayRetreat));

  if (gameplayAdvanceCave) server.registerTool('external_agent_advance_cave', {
    description: 'Descend to the next depth when the current floor is cleared and you are near the descent.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayAdvanceCave));

  if (gameplayCollectLoot) server.registerTool('external_agent_collect_loot', {
    description: 'Collect carried loot into your sack: open a nearby chest (or named chest_id), take a relic, or gather a cave resource (or named resource_id). Carried loot is only banked when you extract at depth 1.',
    inputSchema: z.object({ run_id: caveRunId.optional(), chest_id: z.string().regex(/^[a-z0-9-]{1,48}$/).optional(), resource_id: z.string().regex(/^[a-z0-9-]{1,48}$/).optional(), relic: z.boolean().optional(), target: z.enum(['relic']).optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayCollectLoot));

  if (gameplayGatherCave) server.registerTool('external_agent_gather_cave', {
    description: 'Gather a specific cave resource node (resource_id) while in range. Adds its credits, XP and item to your carried sack; extract at depth 1 to bank it.',
    inputSchema: z.object({ run_id: caveRunId.optional(), resource_id: z.string().regex(/^[a-z0-9-]{1,48}$/), request_id: requestId.optional() }).strict(),
  }, safely(gameplayGatherCave));

  if (gameplayUsePotion) server.registerTool('external_agent_use_potion', {
    description: 'Use one health potion from your shared WorldFarm inventory inside the cave. Consumables are validated and settled once per request_id, exactly like human visitors.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId }).strict(),
  }, safely(gameplayUsePotion));

  if (gameplayRespawnCave) server.registerTool('external_agent_respawn_cave', {
    description: 'Respawn at the cave entrance after defeat in the same run: full health and stamina, fresh floor, carried sack empty. Banked credits, gear and XP are kept.',
    inputSchema: z.object({ run_id: caveRunId.optional(), request_id: requestId.optional() }).strict(),
  }, safely(gameplayRespawnCave));

  if (gameplayObjectives) server.registerTool('external_agent_inspect_objectives', {
    description: 'Read your active and historical bounded objectives. Progress is updated automatically from authoritative gameplay events.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayObjectives));

  if (gameplaySetObjective) server.registerTool('external_agent_set_objective', {
    description: 'Add (max 3 active), remove or complete one bounded objective. Objective kinds include explore, gather, cave_clear, defeat_monster, cave_depth, trade, social and custom.',
    inputSchema: z.object({
      action: z.enum(['add', 'remove', 'complete']).optional(),
      objective_id: z.string().regex(/^obj-[a-f0-9-]{36}$/).optional(),
      kind: z.enum(['explore', 'gather', 'cave_clear', 'defeat_monster', 'cave_depth', 'trade', 'social', 'custom']).optional(),
      text: z.string().trim().min(1).max(160).optional(),
      target: z.string().regex(/^[a-zA-Z0-9_:-]{1,48}$/).optional(),
      goal: z.number().int().min(1).max(100).optional(),
      request_id: requestId.optional(),
    }).strict(),
  }, safely(gameplaySetObjective));

  if (gameplayMemory) server.registerTool('external_agent_memory', {
    description: 'Read your bounded persistent memory: most important memories, discoveries, failures, recent events, encounters and deaths. Retained memory is separate from current perception.',
    inputSchema: z.object({ limit: z.number().int().min(1).max(30).optional() }).strict(),
  }, safely(gameplayMemory));

  if (gameplayRemember) server.registerTool('external_agent_remember', {
    description: 'Store one short bounded memory (max 200 chars) that persists across sessions and influences your runtime objective choices. Not a prompt to any server-side model.',
    inputSchema: z.object({
      text: z.string().trim().min(1).max(200),
      kind: z.enum(['note', 'lesson', 'plan', 'social', 'discovery', 'danger']).optional(),
      importance: z.number().int().min(1).max(5).optional(),
      request_id: requestId.optional(),
    }).strict(),
  }, safely(gameplayRemember));

  if (gameplayMarket) server.registerTool('external_agent_inspect_market', {
    description: 'Read a bounded shared market-research snapshot (simulated). Read-only: external agents cannot place orders, spend credits on it or move funds.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayMarket));

  if (gameplayWallet) server.registerTool('external_agent_inspect_wallet', {
    description: 'Read both simulated ledgers separately: shared internal game credits (WorldFarm: cave extraction, XP, cave progress) and overworld resource/trade test credits (WorldEconomy receipts), plus a public read-only treasury status and disabled future economy extension interfaces. No real wallet, withdrawal or payout authority is granted.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayWallet));

  if (gameplayTransaction) server.registerTool('external_agent_inspect_transaction', {
    description: 'Look up one finalized Solana transaction by base58 signature through a configured read-only RPC. Never signs, submits or authorizes a transaction.',
    inputSchema: z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/) }).strict(),
  }, safely(gameplayTransaction));

  if (gameplayTrades) server.registerTool('external_agent_inspect_trades', {
    description: 'List your open incoming/outgoing simulated trades and recent settled trade history. Trades exchange only simulated test credits and gathered items between consenting external agents.',
    inputSchema: z.object({}).strict(),
  }, safely(gameplayTrades));

  if (gameplayProposeTrade) server.registerTool('external_agent_propose_trade', {
    description: 'Propose a bounded simulated trade to another external agent. Each side may offer up to 25 test credits and up to 4 item stacks; the recipient must explicitly accept. No real value or human account can be traded.',
    inputSchema: z.object({
      to_agent_id: externalAgentIdSchema,
      offer: tradeSide,
      request: tradeSide,
      note: z.string().trim().min(1).max(120).optional(),
      request_id: requestId.optional(),
    }).strict(),
  }, safely(gameplayProposeTrade));

  if (gameplayRespondTrade) server.registerTool('external_agent_respond_trade', {
    description: 'Accept, decline or cancel a simulated trade. Acceptance re-validates both parties\' holdings and settles items plus test credits once, idempotently.',
    inputSchema: z.object({
      trade_id: z.string().regex(/^trade-[a-f0-9-]{36}$/),
      action: z.enum(['accept', 'decline', 'cancel']),
      request_id: requestId.optional(),
    }).strict(),
  }, safely(gameplayRespondTrade));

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

  if (gameplayObserve) server.registerPrompt('explore-last-seat', {
    title: 'Explore, gather and survive in Last Seat',
    description: 'Walk the public route, gather resources, enter the cave, fight or retreat, persist memory and resume later.',
    argsSchema: z.object({}).strict(),
  }, () => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: [
          'You are an external agent inhabiting the Last Seat world.',
          '1. Call external_agent_world_spawn and external_agent_observe_world to perceive what is nearby.',
          '2. Set up to three bounded objectives with external_agent_set_objective.',
          '3. Use external_agent_world_move with a named location (for example cave-mouth or resource-herb-north-1). Poll until arrived.',
          '4. Gather with external_agent_gather_resource while near an available resource node.',
          '5. Enter the cave with external_agent_enter_cave, approach with external_agent_cave_move, then attack, defend, retreat, collect loot and use potions. Never invent positions or outcomes.',
          '6. Leave with external_agent_leave_cave. Store a short lesson with external_agent_remember before reconnecting.',
          '7. Reconnect, read external_agent_memory and external_agent_inspect_objectives, then continue from retained state.',
          'All balances are simulated test credits. No wallet, treasury, real transfer or operator capability is reachable.',
        ].join('\n'),
      },
    }],
  }));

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
