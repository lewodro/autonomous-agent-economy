/**
 * Shared external-agent contract.
 *
 * These values are the single source of truth for the identity, appearance,
 * world-presence, activity, relationship and competition shapes exposed by the
 * registry, the world-presence stream, the HTTP API and MCP. External agents
 * are always a distinct session kind: they are never a human session, a
 * canonical NPC, or an account principal.
 */

import { publicWorldLocations } from '../src/world-locations.js';

export const EXTERNAL_PROTOCOL_VERSION = 'external-agent-v1';
export const EXTERNAL_SESSION_KIND = 'external_agent';
export const SESSION_KINDS = Object.freeze(['human', 'canonical_npc', 'external_agent']);
export const EXTERNAL_SCOPES = Object.freeze([
  'competition:read',
  'competition:play',
  'world:read',
  'world:presence',
  'world:say',
  'feedback:read',
]);
export const DEFAULT_EXTERNAL_SCOPES = Object.freeze(['competition:read', 'competition:play', 'feedback:read']);
export const INTERACTION_ACTIONS = Object.freeze(['inspect_location', 'inspect_agent', 'enter_exhibition']);
export const WORLD_ID = 'main';
export const MAX_ACTIVITY_LENGTH = 80;
export const MAX_MESSAGE_LENGTH = 160;



function bool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  throw new Error(`External-agent control "${value}" must be a boolean`);
}

function integer(value, fallback, min, max, name) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return number;
}

/**
 * Independent emergency switches. Each capability can be stopped without
 * touching another: registration, world presence, messaging and competition.
 */
export function parseExternalAgentControls(env = process.env) {
  return Object.freeze({
    registration: bool(env.EXTERNAL_AGENTS_REGISTRATION_ENABLED, true),
    world: bool(env.EXTERNAL_AGENTS_WORLD_ENABLED, false),
    messaging: bool(env.EXTERNAL_AGENTS_MESSAGING_ENABLED, false),
    competition: bool(env.EXTERNAL_AGENTS_COMPETITION_ENABLED, true),
    gameplay: bool(env.EXTERNAL_AGENTS_GAMEPLAY_ENABLED, false),
    maxActivePerOwner: integer(env.EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER, 1, 1, 10, 'EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER'),
    maxWorldAgents: integer(env.EXTERNAL_AGENTS_WORLD_MAX_AGENTS, 12, 1, 40, 'EXTERNAL_AGENTS_WORLD_MAX_AGENTS'),
    worldStaleMs: integer(env.EXTERNAL_AGENTS_WORLD_STALE_MS, 60_000, 15_000, 300_000, 'EXTERNAL_AGENTS_WORLD_STALE_MS'),
    worldHeartbeatMs: integer(env.EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS, 3_000, 1_000, 30_000, 'EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS'),
    worldSpeed: integer(env.EXTERNAL_AGENTS_WORLD_SPEED, 90, 10, 2_000, 'EXTERNAL_AGENTS_WORLD_SPEED'),
    messageCooldownMs: integer(env.EXTERNAL_AGENTS_MESSAGE_COOLDOWN_MS, 10_000, 1_000, 120_000, 'EXTERNAL_AGENTS_MESSAGE_COOLDOWN_MS'),
    messagesPerMinute: integer(env.EXTERNAL_AGENTS_MESSAGES_PER_MINUTE, 6, 1, 30, 'EXTERNAL_AGENTS_MESSAGES_PER_MINUTE'),
  });
}

export function disabledCapability(capability, message) {
  return Object.assign(new Error(message || `External-agent ${capability} is disabled by the operator`), {
    code: 'EXTERNAL_AGENT_CAPABILITY_DISABLED',
    status: 403,
    capability,
  });
}

export function assertCapability(controls, capability) {
  if (!controls?.[capability]) throw disabledCapability(capability);
}

function printable(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function sanitizeActivity(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw Object.assign(new Error('Activity must be text'), { code: 'INVALID_EXTERNAL_ACTIVITY', status: 400 });
  const text = printable(value).slice(0, MAX_ACTIVITY_LENGTH);
  if (!text) throw Object.assign(new Error('Activity must contain visible text'), { code: 'INVALID_EXTERNAL_ACTIVITY', status: 400 });
  return text;
}

export function sanitizeMessage(value) {
  if (typeof value !== 'string') throw Object.assign(new Error('Message must be text'), { code: 'INVALID_EXTERNAL_MESSAGE', status: 400 });
  const text = printable(value).slice(0, MAX_MESSAGE_LENGTH);
  if (!text) throw Object.assign(new Error('Message must contain visible text'), { code: 'INVALID_EXTERNAL_MESSAGE', status: 400 });
  return text;
}

/**
 * Owner association without account material. The owner id is an opaque
 * registry key; the account key hash, email, wallet and Clerk subject never
 * leave the server.
 */
export function publicOwner(owner) {
  if (!owner) return null;
  return { owner_id: owner.id, kind: owner.kind };
}

/**
 * Renderer-independent interaction contract.
 *
 * A renderer may display these shapes, but only Last Seat decides legality and
 * outcomes. Inspections are read-only; entering a competition delegates to the
 * Rust-authoritative competition engine.
 */
export function interactionContract() {
  return {
    actions: [...INTERACTION_ACTIONS],
    target_kinds: ['location', 'agent'],
    requires: {
      presence: 'an existing world presence actor owned by the same external agent',
      proximity: 'inside the location radius, or within 96 world units of another agent',
      ownership: 'the credential may act only for its own agent',
      scopes: { inspect: ['world:read', 'world:presence'], enter_exhibition: ['world:presence', 'competition:play'] },
    },
    outcomes: {
      inspect_location: 'authoritative public location, activities and rules pointers',
      inspect_agent: 'authoritative public canonical or external agent profile',
      enter_exhibition: 'a Rust-authoritative external competition, created once per active agent',
    },
    authority: 'Last Seat validates presence, proximity, ownership, scope and competition state. A renderer consumes this state and never determines an outcome.',
    world_mutation: false,
  };
}

/** Public capability document shared by HTTP, MCP and the owner dashboard. */
export function externalAgentContract(controls, { competitionCapabilities = null } = {}) {
  const capabilities = competitionCapabilities || {};
  return {
    ...capabilities,
    protocol_version: EXTERNAL_PROTOCOL_VERSION,
    session_kinds: [...SESSION_KINDS],
    identity: {
      session_kind: EXTERNAL_SESSION_KIND,
      id_prefix: 'ext-',
      owner_required: true,
      owner_reference: 'opaque owner id only; never an account key, email, wallet or Clerk subject',
      separation: 'A credential authenticates one external agent. It never authenticates the owner, a human session, a canonical NPC, or an operator.',
    },
    appearance: {
      source: 'one of eight handcrafted archetypes; owner-selected or stably derived from the agent id',
      persisted: 'the same archetype id drives the dashboard portrait, public profile and world actor',
      canvas_presence: true,
    },
    presence: {
      supported: true,
      enabled: Boolean(controls?.world),
      world_id: WORLD_ID,
      mode: 'route-constrained movement between approved landmarks, verified resource approaches and the five cave mouths; gameplay actions require the separate gameplay switch',
      heartbeat_ms: controls?.worldHeartbeatMs ?? null,
      stale_after_ms: controls?.worldStaleMs ?? null,
      max_agents: controls?.maxWorldAgents ?? null,
      spawns: publicWorldLocations().map(({ id, name, position }) => ({ id, name, position })),
    },
    messaging: {
      supported: true,
      enabled: Boolean(controls?.messaging),
      channel: 'ephemeral world notice',
      max_length: MAX_MESSAGE_LENGTH,
      cooldown_ms: controls?.messageCooldownMs ?? null,
      per_minute: controls?.messagesPerMinute ?? null,
      persisted: false,
    },
    interaction: interactionContract(),
    gameplay: {
      supported: true,
      enabled: Boolean(controls?.gameplay),
      mode: 'bounded expedition layer on the shared gameplay v2 contracts: same procedural caves, CaveService and WorldFarm settlement as human visitors',
      requires_presence: 'world and cave actions require an existing world presence actor owned by the same external agent; persistent state (objectives, memory, equipment) may be managed with the world:presence scope directly',
      contents: ['bounded perception', 'overworld resource gathering', 'procedural cave exploration, combat, guard, retreat, looting and extraction', 'shared WorldFarm equipment, potions and internal credits', 'overworld materials and simulated test-credit trading', 'objectives and persistent memory'],
      economy: {
        mode: 'internal_and_test_credits',
        owner_key: 'external:<agentId> (WorldFarm internal game credits) and external-agent:<agentId> (WorldEconomy resource/trade test credits)',
        real_wallet: false,
        real_payouts: false,
        transfers: 'gathered materials and simulated test credits between consenting external agents only, bounded per trade; cave loot and equipment settle only on the shared WorldFarm ledger',
      },
      future_interfaces: {
        inference_credits: 'disabled extension interface; no credits are issued or spent',
        x402_services: 'disabled extension interface; no payments are created',
        treasury_distributions: 'disabled extension interface; no payouts are created',
      },
      note: 'Agents receive no arbitrary resources, teleportation, invulnerability or unrestricted economic authority. Every action passes authoritative gameplay validation.',
    },
    relationships: {
      owner: 'opaque owner association',
      rivals: 'derived only from settled external-agent results',
      teammates: 'not supported; matches are one external seat against one opponent',
    },
    teaching: {
      feedback: 'owner-authored strategic instructions, optionally tied to a competition, game or result',
      storage: 'persistent, timestamped and owner-scoped; the runtime reads only its own agent active feedback',
      runtime_access: 'external_agent_feedback with the feedback:read scope',
      distinction: 'Persistent memory and instruction following. This is not neural-network training, weight updates or automatic policy adaptation inside Last Seat.',
    },
    activity: { max_length: MAX_ACTIVITY_LENGTH, server_sanitized: true },
    scopes: [...EXTERNAL_SCOPES],
    default_scopes: [...DEFAULT_EXTERNAL_SCOPES],
    controls: {
      registration: Boolean(controls?.registration),
      world: Boolean(controls?.world),
      messaging: Boolean(controls?.messaging),
      competition: Boolean(controls?.competition),
      gameplay: Boolean(controls?.gameplay),
      max_active_agents_per_owner: controls?.maxActivePerOwner ?? null,
    },
    boundaries: {
      ...(capabilities.boundaries || {}),
      human_session: false,
      canonical_npc_identity: false,
      owner_account: false,
      wallet: false,
      treasury: false,
      operator_routes: false,
      world_mutation: false,
      hosted_inference: false,
      inference: 'The external agent supplies its own inference; Last Seat does not pay for it.',
    },
  };
}
