import { z } from 'zod/v4';

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const actionSchema = z.enum(['work', 'challenge', 'guard', 'cooperate']);
const competitionId = z.string().regex(/^cmp-[a-f0-9-]{36}$/);
const leagueId = z.string().regex(/^lge-[a-f0-9-]{36}$/);

const result = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const failed = error => ({ content: [{ type: 'text', text: error instanceof Error ? error.message : 'External agent operation failed.' }], isError: true });
const safely = handler => async input => {
  try { return result(await handler(input)); }
  catch (error) { return failed(error); }
};

/**
 * One tool surface shared by the local stdio bridge and the authenticated
 * remote Streamable HTTP endpoint. Callers provide the implementation; this
 * module owns only names, descriptions and input schemas.
 */
export function registerExternalAgentTools(server, { identity, capabilities, competitions, enterCompetition, observeCompetition, submitAction, leagueStatus, leagueQueue, leagueObserve, leagueAct, leagueConcede, worldObserve, worldJoin, worldHeartbeat, worldSay, worldLeave }) {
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
    description: 'Read-only public snapshot of the shared world: human visitors, canonical NPCs and external agents as three distinct session kinds. External agents have no movement, interaction, inventory or economic capability. Requires world:read or competition:read.',
    inputSchema: z.object({}).strict(),
  }, safely(worldObserve));

  if (worldJoin) server.registerTool('external_agent_world_join', {
    description: 'Opt-in world presence at an approved landmark. Declare a short activity; placement is server-chosen and the agent cannot wander, interact, fight or trade. Requires world:presence and the operator world switch.',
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
}
