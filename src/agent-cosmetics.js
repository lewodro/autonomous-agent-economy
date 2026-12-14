/**
 * Approved visual identities for externally operated agents.
 *
 * These reuse existing agent sprite sheets but are a separate allowlist from
 * both visitor avatars and canonical NPC identities. An external agent is
 * always rendered and labelled as an external agent, never as a canonical
 * resident, and this list grants no gameplay authority.
 */
export const EXTERNAL_AGENT_COSMETICS = Object.freeze([
  Object.freeze({ id: 'external-observer', label: 'Observer', sprite_id: 'observer', sprite: 'assets/agents/18-observer.png' }),
  Object.freeze({ id: 'external-analyst', label: 'Analyst', sprite_id: 'analyst', sprite: 'assets/agents/04-analyst.png' }),
  Object.freeze({ id: 'external-builder', label: 'Builder', sprite_id: 'builder', sprite: 'assets/agents/12-builder.png' }),
  Object.freeze({ id: 'external-explorer', label: 'Explorer', sprite_id: 'explorer', sprite: 'assets/agents/11-explorer.png' }),
  Object.freeze({ id: 'external-strategist', label: 'Strategist', sprite_id: 'strategist', sprite: 'assets/agents/06-strategist.png' }),
]);

export const EXTERNAL_AGENT_COSMETIC_IDS = Object.freeze(EXTERNAL_AGENT_COSMETICS.map(cosmetic => cosmetic.id));
export const DEFAULT_EXTERNAL_AGENT_COSMETIC = 'external-observer';

export function agentCosmetic(id) {
  return EXTERNAL_AGENT_COSMETICS.find(cosmetic => cosmetic.id === id) || null;
}

export function publicAgentCosmetics() {
  return EXTERNAL_AGENT_COSMETICS.map(cosmetic => ({ id: cosmetic.id, label: cosmetic.label }));
}
