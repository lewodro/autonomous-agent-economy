import { APPEARANCE_LAYERS, DEFAULT_APPEARANCE, sanitizeAppearance } from './avatar-appearance.js';

/**
 * Shared external-agent contract.
 *
 * These values are the single source of truth for the identity, appearance,
 * world-presence, activity, relationship and competition shapes exposed by the
 * registry, the world-presence stream, the HTTP API and MCP. External agents
 * are always a distinct session kind: they are never a human session, a
 * canonical NPC, or an account principal.
 */

export const EXTERNAL_PROTOCOL_VERSION = 'external-agent-v1';
export const EXTERNAL_SESSION_KIND = 'external_agent';
export const SESSION_KINDS = Object.freeze(['human', 'canonical_npc', 'external_agent']);
export const EXTERNAL_SCOPES = Object.freeze([
  'competition:read',
  'competition:play',
  'world:read',
  'world:presence',
  'world:say',
]);
export const DEFAULT_EXTERNAL_SCOPES = Object.freeze(['competition:read', 'competition:play']);
export const WORLD_ID = 'main';
export const MAX_ACTIVITY_LENGTH = 80;
export const MAX_MESSAGE_LENGTH = 160;

const WORLD_SPAWNS = Object.freeze([
  { id: 'plaza-fountain', name: 'the plaza fountain', x: 430, y: 470 },
  { id: 'arena-road', name: 'the Arena road', x: 928, y: 704 },
  { id: 'bazaar', name: 'the Bazaar', x: 681, y: 1292 },
  { id: 'botanical-garden', name: 'the botanical garden', x: 1702, y: 640 },
  { id: 'colosseum', name: 'the Colosseum', x: 1500, y: 900 },
  { id: 'blockchain-house', name: 'the Blockchain House', x: 1888, y: 400 },
]);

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
    maxActivePerOwner: integer(env.EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER, 1, 1, 10, 'EXTERNAL_AGENTS_MAX_ACTIVE_PER_OWNER'),
    maxWorldAgents: integer(env.EXTERNAL_AGENTS_WORLD_MAX_AGENTS, 12, 1, 40, 'EXTERNAL_AGENTS_WORLD_MAX_AGENTS'),
    worldStaleMs: integer(env.EXTERNAL_AGENTS_WORLD_STALE_MS, 60_000, 15_000, 300_000, 'EXTERNAL_AGENTS_WORLD_STALE_MS'),
    worldHeartbeatMs: integer(env.EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS, 3_000, 1_000, 30_000, 'EXTERNAL_AGENTS_WORLD_HEARTBEAT_MS'),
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

function hash(value) {
  let result = 2166136261;
  for (const character of String(value)) {
    result ^= character.charCodeAt(0);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

/** A stable, server-derived look for agents whose owner did not declare one. */
export function derivedAppearance(agentId) {
  const seed = hash(`external-agent-appearance:${agentId}`);
  const pick = (layers, offset) => layers[(seed >>> offset) % layers.length];
  return {
    version: DEFAULT_APPEARANCE.version,
    body: pick(APPEARANCE_LAYERS.body, 0),
    hair: pick(APPEARANCE_LAYERS.hair, 4),
    outfit: pick(APPEARANCE_LAYERS.outfit, 8),
    accessory: APPEARANCE_LAYERS.accessory.length ? pick(APPEARANCE_LAYERS.accessory, 12) : null,
  };
}

/** Owners may declare an approved modular look; everything else is derived. */
export function resolveAppearance(agentId, declared) {
  if (declared !== undefined && declared !== null) return sanitizeAppearance(declared);
  return derivedAppearance(agentId);
}

export function validateDeclaredAppearance(value) {
  if (value === undefined) return undefined;
  return sanitizeAppearance(value);
}

export function worldSpawn(agentId) {
  const spawn = WORLD_SPAWNS[hash(`external-agent-spawn:${agentId}`) % WORLD_SPAWNS.length];
  return { ...spawn, position: { x: spawn.x, y: spawn.y } };
}

export function worldArea(position) {
  let best = 'the outer trails';
  let distance = Infinity;
  for (const spawn of WORLD_SPAWNS) {
    const candidate = Math.hypot(position.x - spawn.x, position.y - spawn.y);
    if (candidate < distance) { best = spawn.name; distance = candidate; }
  }
  return best;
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
 * Bounded relationships derived from recorded competitive history. Rivals are
 * other external agents this identity actually met; no relationship is inferred
 * from presence, chat or an owner's account.
 */
export function relationshipsFor(agent, agentsById = {}, limit = 5) {
  const rivals = new Map();
  for (const entry of Array.isArray(agent.history) ? agent.history : []) {
    const opponentId = entry.opponent_agent_id;
    if (typeof opponentId !== 'string' || opponentId === agent.id) continue;
    const opponent = agentsById[opponentId];
    const row = rivals.get(opponentId) || { agent_id: opponentId, display_name: opponent?.display_name || opponentId, matches: 0, wins: 0, losses: 0, draws: 0 };
    row.matches += 1;
    if (entry.result === 'win') row.wins += 1;
    else if (entry.result === 'loss') row.losses += 1;
    else row.draws += 1;
    rivals.set(opponentId, row);
  }
  return {
    owner: null,
    rivals: [...rivals.values()].sort((a, b) => b.matches - a.matches || a.agent_id.localeCompare(b.agent_id)).slice(0, limit),
    teammates: [],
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
      source: 'owner-declared approved avatar layers, otherwise a stable server-derived look',
      layers: Object.keys(APPEARANCE_LAYERS),
      canvas_presence: true,
    },
    presence: {
      supported: true,
      enabled: Boolean(controls?.world),
      world_id: WORLD_ID,
      mode: 'declared activity at an approved landmark; no wandering, combat, inventory or economy',
      heartbeat_ms: controls?.worldHeartbeatMs ?? null,
      stale_after_ms: controls?.worldStaleMs ?? null,
      max_agents: controls?.maxWorldAgents ?? null,
      spawns: WORLD_SPAWNS.map(({ id, name, x, y }) => ({ id, name, position: { x, y } })),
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
    relationships: {
      owner: 'opaque owner association',
      rivals: 'derived only from settled external-agent results',
      teammates: 'not supported; matches are one external seat against one opponent',
    },
    activity: { max_length: MAX_ACTIVITY_LENGTH, server_sanitized: true },
    scopes: [...EXTERNAL_SCOPES],
    default_scopes: [...DEFAULT_EXTERNAL_SCOPES],
    controls: {
      registration: Boolean(controls?.registration),
      world: Boolean(controls?.world),
      messaging: Boolean(controls?.messaging),
      competition: Boolean(controls?.competition),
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
