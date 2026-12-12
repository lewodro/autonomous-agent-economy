import { z } from 'zod/v4';

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const actionSchema = z.enum(['work', 'challenge', 'guard', 'cooperate']);
const competitionId = z.string().regex(/^cmp-[a-f0-9-]{36}$/);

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
export function registerExternalAgentTools(server, { identity, capabilities, competitions, enterCompetition, observeCompetition, submitAction }) {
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
}
