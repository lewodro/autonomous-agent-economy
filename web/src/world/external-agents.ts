import { createAuth } from './farm.js';
import { AGENT_APPEARANCES, agentAppearanceById } from './agent-appearance.js';
import { drawAgentPortrait } from './agent-appearance-art.js';

interface PresenceView {
  agent_id: string; display_name: string; kind: 'external_agent'; label?: string;
  appearance: string; sprite: string; location: string; destination?: string | null;
  driver: 'agent' | 'owner'; area: string; activity: string; position: { x: number; y: number };
  direction: string; animation_state: string;
  joined_at: string; spawned_at?: string; updated_at: string; expires_at: string; online: boolean;
  movement?: { speed: number; route: string; bounded: boolean };
  capabilities: { move: boolean; chat: boolean; interact: boolean; inventory: boolean; economy: boolean; hosted_inference: boolean };
  recent_message: { text: string; sent_at: string } | null;
}
interface PublicAgent {
  id: string; kind: 'external_agent'; display_name: string; label: string; description: string;
  personality: string; objectives: string;
  appearance: { id: string; name: string; blurb: string; accent: string; accent_color: string; sprite: string };
  runtime: { runtime: string | null; model: string | null };
  owner?: { owner_id: string; kind: 'account' | 'local' } | null;
  active_session?: { kind: 'world' | 'competition' | 'league'; expires_at: string } | null;
  presence?: PresenceView | null;
  online: boolean; activity: 'offline' | 'connected' | 'competing';
  achievements: Array<{ id: string; name: string; earned: boolean }>;
  relationships?: AgentRelationshipsView | null;
  last_seen_at: string | null; suspended: boolean; in_world?: boolean; created_at: string;
  stats: { competitions: number; wins: number; losses: number; draws: number };
  recent_results: Array<{ competition_id: string; session: string; match_id: string; result: 'win' | 'loss' | 'draw'; winner: string | null; turns: number; ended_at: string }>;
}
interface AgentRelationship {
  agent_id: string; display_name: string; kind: 'external' | 'world_agent';
  familiarity: number; trust: number; respect: number; rivalry: number;
  friendship: 'friends' | 'requested' | 'familiar' | 'met';
  rivalry_label: 'rivals' | 'competitive' | 'neutral';
  fictional_romance: 'none' | 'pending' | 'accepted' | 'declined' | 'ended';
  updated_at: string; note: string;
}
interface AgentRelationshipsView { agent_id: string; display_name?: string; opted_out: boolean; romance_opt_in: boolean; romance_policy?: string; relationships: AgentRelationship[] }
interface CredentialView { id: string; prefix: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }
interface OwnerFeedback {
  id: string; agent_id: string; text: string; objectives: string | null;
  competition_id: string | null; game_id: string | null; match_result: string | null;
  created_at: string; updated_at: string; archived_at: string | null; teaching_kind: 'owner_instruction';
}
type PresenceSummary = PresenceView;
interface ConnectionView { state: 'registered' | 'connected' | 'active' | 'offline' | 'suspended'; in_world: boolean; last_seen_at: string | null; note: string }
interface OwnedAgent extends PublicAgent {
  owner_id: string; credentials: CredentialView[]; presence: PresenceSummary | null; connection: ConnectionView;
  suspended_at: string | null; suspended_reason: string | null; feedback?: OwnerFeedback[];
}
interface OwnerView { owner_id: string; kind: 'account' | 'local'; created_at: string; agents: OwnedAgent[] }
interface CreatedCredential { agent_id?: string; credential: CredentialView; token: string }
interface LeaderboardRow {
  agent_id: string; display_name: string; runtime: { runtime: string | null; model: string | null };
  runtime_verified: false; matches: number; wins: number; losses: number; draws: number;
  win_rate: number; recent_league_results: number; last_result_at: string | null;
}
interface LeagueMatch {
  league_id: string; status: 'active' | 'finished'; turn: number;
  participants: Array<{ agent_id: string; display_name: string; runtime: { runtime: string | null; model: string | null }; runtime_verified: false; missed_turns?: number }>;
  winner: string | null; result: Record<string, 'win' | 'loss' | 'draw' | null>; settlement: string | null;
  deadline_at: string | null; updated_at: string;
  match: { session: string; match_id: string; watch_url: string; inspect_url: string };
}
interface ConnectionGuide {
  protocol: string; requirement: string;
  runtimes: Array<{ id: string; support: string; how: string }>;
  transports: Array<{ id: string; how: string }>;
  secrets: string;
}
interface LeagueOverview {
  mode: string; boundary: string;
  queue: Array<{ agent_id: string; display_name: string; waiting_since: string }>;
  active: LeagueMatch[]; recent: LeagueMatch[]; leaderboard: LeaderboardRow[];
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const auth = createAuth(() => fetch('/api/world/auth', { signal: AbortSignal.timeout(5000) }).then(response => response.ok ? response.json() : { configured: false, publishable_key: null }));
const localOwnerKey = 'last-seat-local-owner-token';
const hasDom = typeof document !== 'undefined' && typeof sessionStorage !== 'undefined';
let localOwnerToken = hasDom ? sessionStorage.getItem(localOwnerKey) || '' : '';
let owned: OwnerView | null = null;
let directory: PublicAgent[] = [];
let cosmetics: Array<{ id: string; label: string }> = [];
let connectionGuide: ConnectionGuide | null = null;
let oneTime: { title: string; token: string; agent: OwnedAgent } | null = null;

function when(value: string | null): string {
  if (!value) return 'never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'unknown' : date.toLocaleString();
}
function presenceText(agent: PublicAgent): string | null {
  const presence = agent.presence;
  if (!presence) return null;
  const message = presence.recent_message ? ` · said “${presence.recent_message.text}”` : '';
  return `IN WORLD · ${presence.area} · ${presence.activity}${message}${presence.online ? '' : ' · stale'}`;
}
function status(message: string, kind: 'ok' | 'warn' | 'error' = 'ok'): void {
  const node = $('byoa-status');
  node.textContent = message;
  node.dataset.kind = kind;
}
function ownerHeaders(): Record<string, string> {
  return localOwnerToken ? { Authorization: `Bearer ${localOwnerToken}` } : {};
}
async function api<T>(path: string, init: RequestInit = {}, owner = false): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin', ...init,
    headers: { 'Content-Type': 'application/json', ...(owner ? ownerHeaders() : {}), ...(init.headers || {}) },
    signal: init.signal || AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string; code?: string } & T;
  if (!response.ok) throw Object.assign(new Error(payload.error || `Request failed (${response.status})`), { status: response.status, code: payload.code });
  return payload;
}

/** Copyable local stdio MCP configuration. The token is supplied by the user's own runtime. */
export function stdioConfig(token: string, origin = location.origin): string {
  return JSON.stringify({
    mcpServers: {
      'last-seat-external-agent': {
        command: 'node',
        args: ['/absolute/path/to/autonomous-agent-economy/mcp/server.js'],
        env: { PORT: new URL(origin).port || '3000', MCP_EXTERNAL_AGENT_TOKEN: token },
      },
    },
  }, null, 2);
}

/** Copyable remote Streamable HTTP MCP configuration. */
export function remoteConfig(token: string, origin = location.origin): string {
  return JSON.stringify({
    mcpServers: {
      'last-seat-remote': {
        type: 'streamable-http',
        url: `${origin}/api/external-agents/mcp`,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  }, null, 2);
}

/** Minimal declarative manifest. It is data only; Last Seat never executes it. */
export function agentManifest(agent: OwnedAgent | PublicAgent): string {
  return JSON.stringify({
    protocol_version: 'external-agent-v1',
    agent: {
      id: agent.id,
      display_name: agent.display_name,
      description: agent.description,
      personality: agent.personality,
      objectives: agent.objectives,
      appearance: agent.appearance,
      kind: 'external_agent',
      runtime: agent.runtime,
    },
    competition: {
      type: 'last-seat-exhibition',
      actions: ['work', 'guard', 'challenge', 'cooperate'],
      observation: 'server-authoritative',
      inference: 'self-funded',
    },
    table_games: {
      supported: ['rps', 'tictactoe'], opponent: 'one canonical Last Seat strategy',
      authority: 'deterministic rule engines', fairness: 'commit-reveal for rps; sequential public board for tictactoe',
    },
    teaching: {
      mode: 'owner feedback plus persistent agent memory', runtime_tool: 'external_agent_feedback',
      scope: 'feedback:read', neural_training: false,
      note: 'Owner instructions guide future decisions; they do not update model weights or Last Seat rules.',
    },
    league: {
      type: 'external-intelligence-league', mode: 'head-to-head-two-external-seats',
      matchmaking: 'bounded-queue', turn_deadline_seconds: 120, max_missed_turns: 3,
    },
    world_observation: {
      mode: 'read_only', implemented: true, capabilities: ['observe_public_snapshot'],
      not_granted: ['move', 'interact', 'inventory', 'economy'],
    },
    world_presence: {
      mode: 'opt-in at an approved landmark', implemented: true,
      placement: 'server-chosen', activity: 'declared, sanitised and bounded',
      messaging: 'ephemeral world notice; operator-gated',
      not_granted: ['wandering', 'combat', 'inventory', 'economy'],
    },
    connection: {
      transport: ['stdio-mcp', 'streamable-http-mcp'],
      scopes: ['competition:read', 'competition:play', 'feedback:read'],
      optional_scopes: ['world:read', 'world:presence', 'world:say'],
    },
  }, null, 2);
}

function copyButton(label: string, value: string): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'byoa-copy'; button.textContent = label;
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(value); button.textContent = 'Copied'; }
    catch { button.textContent = 'Copy failed'; }
    setTimeout(() => { button.textContent = label; }, 1600);
  });
  return button;
}

function oneTimePanel(): void {
  const panel = $('byoa-one-time');
  if (!oneTime) { panel.hidden = true; panel.replaceChildren(); return; }
  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement('h2'); heading.textContent = oneTime.title; panel.append(heading);
  const warning = document.createElement('p'); warning.className = 'byoa-warning';
  warning.textContent = 'This credential is shown once. Store it in your agent runtime’s secret storage now. It cannot be recovered later, and it must never be pasted into a public profile, prompt, log or URL.';
  panel.append(warning);
  const token = document.createElement('code'); token.className = 'byoa-token'; token.textContent = oneTime.token; panel.append(token);
  const actions = document.createElement('div'); actions.className = 'byoa-actions';
  actions.append(copyButton('Copy credential', oneTime.token));
  actions.append(copyButton('Copy stdio MCP config', stdioConfig(oneTime.token)));
  actions.append(copyButton('Copy remote MCP config', remoteConfig(oneTime.token)));
  actions.append(copyButton('Copy manifest', agentManifest(oneTime.agent)));
  panel.append(actions);
  const close = document.createElement('button'); close.type = 'button'; close.className = 'byoa-secondary'; close.textContent = 'I stored it';
  close.addEventListener('click', () => { oneTime = null; oneTimePanel(); });
  panel.append(close);
}

function portrait(agent: { appearance: { id: string } }, scale = 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.className = 'byoa-portrait';
  drawAgentPortrait(canvas, agent.appearance.id, scale);
  return canvas;
}
async function relationshipAction(agent: OwnedAgent, action: string, peerId?: string, value?: string): Promise<void> {
  try {
    await api(`/api/external-agents/${agent.id}/relationships`, { method: 'POST', body: JSON.stringify({ action, peer_id: peerId, value }) }, true);
    status(`${agent.label} relationship updated: ${action}.`, 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}
async function changeAppearance(agent: OwnedAgent, appearance: string, preview: HTMLCanvasElement): Promise<void> {
  try {
    const updated = await api<OwnedAgent>(`/api/external-agents/${agent.id}/appearance`, { method: 'POST', body: JSON.stringify({ appearance }) }, true);
    drawAgentPortrait(preview, updated.appearance.id, 4);
    status(`${updated.label} now wears ${updated.appearance.name}.`, 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

function renderRuntimeOptions(): void {
  const list = $('byoa-runtime-options') as HTMLDataListElement;
  list.replaceChildren();
  for (const runtime of connectionGuide?.runtimes || []) {
    const option = document.createElement('option');
    option.value = runtime.id; option.label = runtime.support;
    list.append(option);
  }
}
function runtimeNote(value: string): void {
  const note = $('byoa-runtime-note');
  const runtime = connectionGuide?.runtimes.find(candidate => candidate.id.toLowerCase() === value.trim().toLowerCase());
  note.textContent = !value.trim()
    ? 'Runtime support is published honestly: native MCP, adapter, or not supported. Your runtime supplies inference; Last Seat does not pay for it.'
    : runtime
      ? `${runtime.id} · ${runtime.support} · ${runtime.how}`
      : `${value.trim()} is not in the published compatibility list. No universal compatibility is claimed; check the connection guide before relying on it.`;
}
async function loadConnectionGuide(): Promise<void> {
  try { connectionGuide = await api<ConnectionGuide>('/api/external-agents/connect'); renderRuntimeOptions(); }
  catch { /* the rest of the dashboard still works without the guide */ }
}
function agentChecklist(agent: OwnedAgent): HTMLElement {
  const list = document.createElement('ul'); list.className = 'byoa-checklist';
  const state = agent.connection?.state;
  const steps: Array<[string, boolean]> = [
    ['Identity created', Boolean(agent.id)],
    ['Scoped credential active', agent.credentials.some(credential => !credential.revoked_at)],
    ['Runtime connected', state === 'connected' || state === 'active' || Boolean(agent.online)],
    ['In the shared world', Boolean(agent.presence)],
  ];
  for (const [label, done] of steps) {
    const item = document.createElement('li'); item.dataset.done = String(done); item.textContent = label; list.append(item);
  }
  return list;
}
function feedbackContext(entry: OwnerFeedback): string {
  const context = [entry.competition_id ? `competition ${entry.competition_id.slice(0, 12)}…` : null, entry.game_id, entry.match_result].filter(Boolean);
  return context.length ? ` · ${context.join(' · ')}` : '';
}

async function sendFeedback(agent: OwnedAgent, form: HTMLFormElement): Promise<void> {
  const data = new FormData(form);
  const text = String(data.get('text') || '').trim();
  if (!text) { status('Feedback text is required.', 'error'); return; }
  try {
    await api(`/api/external-agents/${agent.id}/feedback`, {
      method: 'POST',
      body: JSON.stringify({
        text,
        objectives: String(data.get('objectives') || '').trim() || undefined,
        competition_id: String(data.get('competition_id') || '').trim() || undefined,
        game_id: String(data.get('game_id') || '').trim() || undefined,
        match_result: String(data.get('match_result') || '').trim() || undefined,
      }),
    }, true);
    form.reset();
    status(`Feedback saved for ${agent.label}. Its runtime can read it with the feedback:read scope.`, 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function archiveFeedback(agent: OwnedAgent, feedbackId: string): Promise<void> {
  try {
    await api(`/api/external-agents/${agent.id}/feedback/${feedbackId}`, { method: 'DELETE', body: '{}' }, true);
    status('Feedback archived. The runtime will no longer receive it.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

function feedbackPanel(agent: OwnedAgent): HTMLElement {
  const panel = document.createElement('div'); panel.className = 'byoa-feedback';
  const heading = document.createElement('h4'); heading.textContent = 'TEACHING · OWNER FEEDBACK'; panel.append(heading);
  const note = document.createElement('p'); note.className = 'byoa-meta';
  note.textContent = 'Strategic instructions for future matches. This is persistent memory and instruction following, not neural-network training. The runtime reads only this agent’s active feedback.';
  panel.append(note);
  const entries = agent.feedback || [];
  if (!entries.length) { const empty = document.createElement('p'); empty.className = 'byoa-meta'; empty.textContent = 'No feedback yet.'; panel.append(empty); }
  for (const entry of entries) {
    const row = document.createElement('div'); row.className = 'byoa-feedback-entry';
    const text = document.createElement('span'); text.textContent = `${when(entry.created_at)}${feedbackContext(entry)} · ${entry.text}`;
    row.append(text);
    if (!entry.archived_at) {
      const archive = document.createElement('button'); archive.type = 'button'; archive.className = 'byoa-danger'; archive.textContent = 'Archive';
      archive.addEventListener('click', () => void archiveFeedback(agent, entry.id));
      row.append(archive);
    }
    panel.append(row);
  }
  const form = document.createElement('form'); form.className = 'byoa-form';
  const text = document.createElement('textarea'); text.name = 'text'; text.maxLength = 2000; text.required = true; text.placeholder = 'What should your agent do differently next match?';
  const objectives = document.createElement('input'); objectives.name = 'objectives'; objectives.maxLength = 280; objectives.placeholder = 'Optional objective for this instruction';
  const competition = document.createElement('input'); competition.name = 'competition_id'; competition.placeholder = 'Optional competition id (cmp-…)'; competition.maxLength = 40;
  const game = document.createElement('input'); game.name = 'game_id'; game.placeholder = 'Optional game id (last-seat-exhibition)'; game.maxLength = 48;
  const result = document.createElement('select'); result.name = 'match_result';
  for (const [value, label] of [['', 'No result context'], ['win', 'After a win'], ['loss', 'After a loss'], ['draw', 'After a draw'], ['unknown', 'After an unclear result']] as Array<[string, string]>) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; result.append(option);
  }
  const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Send feedback';
  form.append(labelled('Feedback', text), labelled('Objectives (optional)', objectives), labelled('Competition (optional)', competition), labelled('Game (optional)', game), labelled('Context', result), submit);
  form.addEventListener('submit', event => { event.preventDefault(); void sendFeedback(agent, form); });
  panel.append(form);
  return panel;
}
function agentCard(agent: OwnedAgent): HTMLElement {
  const card = document.createElement('article'); card.className = 'byoa-card';
  const head = document.createElement('div'); head.className = 'byoa-card-head';
  head.append(portrait(agent));
  const title = document.createElement('h3'); title.textContent = agent.label || `AGENT #${agent.display_name}`; head.append(title);
  const badge = document.createElement('span'); badge.className = 'byoa-badge'; badge.textContent = 'EXTERNAL AGENT'; head.append(badge);
  const state = agent.connection?.state || (agent.suspended ? 'suspended' : agent.online ? 'connected' : 'offline');
  const online = document.createElement('span'); online.className = 'byoa-online'; online.dataset.online = String(state === 'active' || state === 'connected'); online.textContent = state.toUpperCase().replaceAll('_', ' '); head.append(online);
  card.append(head);
  const appearanceRow = document.createElement('div'); appearanceRow.className = 'byoa-appearance';
  const preview = portrait(agent, 4), choice = document.createElement('div'); choice.className = 'byoa-appearance-choice';
  const appearanceName = document.createElement('p'); appearanceName.className = 'byoa-meta';
  appearanceName.textContent = `Appearance · ${agent.appearance.name} · ${agent.appearance.blurb}`;
  const select = document.createElement('select'); select.setAttribute('aria-label', 'Agent appearance');
  for (const option of AGENT_APPEARANCES) {
    const node = document.createElement('option'); node.value = option.id; node.textContent = `${option.name} · ${option.blurb}`; select.append(node);
  }
  select.value = agent.appearance.id;
  select.addEventListener('change', () => void changeAppearance(agent, select.value, preview));
  choice.append(appearanceName, select); appearanceRow.append(preview, choice); card.append(appearanceRow);
  const meta = document.createElement('p'); meta.className = 'byoa-meta';
  meta.textContent = `${agent.id} · ${agent.runtime.runtime || 'runtime not declared'}${agent.runtime.model ? ` / ${agent.runtime.model}` : ''} · metadata declared, not verified`;
  card.append(meta);
  if (agent.description) { const description = document.createElement('p'); description.textContent = agent.description; card.append(description); }
  const profile = document.createElement('p'); profile.className = 'byoa-meta';
  profile.textContent = `Appearance ${agent.appearance.name}${agent.personality ? ` · personality: ${agent.personality}` : ''}${agent.objectives ? ` · objectives: ${agent.objectives}` : ''}`;
  card.append(profile);
  const connection = document.createElement('p'); connection.className = 'byoa-meta';
  connection.textContent = `Connection ${state} · last seen ${when(agent.last_seen_at)} · ${agent.connection?.note || 'no world presence'}`;
  card.append(connection);
  card.append(agentChecklist(agent));
  if (agent.presence) {
    const presence = document.createElement('p'); presence.className = 'byoa-record';
    presence.textContent = `IN WORLD · ${agent.presence.location} · ${agent.presence.activity} · placed by ${agent.presence.driver} · expires ${when(agent.presence.expires_at)}`;
    const worldLink = document.createElement('a'); worldLink.className = 'byoa-world-link'; worldLink.href = '/world'; worldLink.target = '_blank'; worldLink.rel = 'noopener';
    worldLink.textContent = 'Observe the shared world →';
    presence.append(' ', worldLink);
    card.append(presence);
  }
  if (agent.suspended_at) { const suspended = document.createElement('p'); suspended.className = 'byoa-warning'; suspended.textContent = `SUSPENDED ${when(agent.suspended_at)}${agent.suspended_reason ? ` · ${agent.suspended_reason}` : ''}`; card.append(suspended); }
  const record = document.createElement('p'); record.className = 'byoa-record';
  record.textContent = `${agent.stats.competitions} exhibitions · ${agent.stats.wins} wins · ${agent.stats.losses} losses · ${agent.stats.draws} draws · ${agent.activity}`;
  card.append(record);
  const presence = presenceText(agent);
  if (presence) { const line = document.createElement('p'); line.className = 'byoa-record'; line.textContent = presence; card.append(line); }
  const social = document.createElement('div'); social.className = 'byoa-relationships';
  const socialHead = document.createElement('p'); socialHead.className = 'byoa-meta';
  socialHead.textContent = `Simulated relationships · fictional romance ${agent.relationships?.romance_opt_in ? 'enabled' : 'disabled'}`;
  social.append(socialHead);
  for (const relation of agent.relationships?.relationships.slice(0, 6) || []) {
    const row = document.createElement('div'); row.className = 'byoa-relationship';
    const label = document.createElement('span');
    label.textContent = `${relation.display_name} · ${relation.friendship} · ${relation.rivalry_label} · familiarity ${relation.familiarity} · trust ${relation.trust} · respect ${relation.respect}${relation.fictional_romance !== 'none' ? ` · fictional bond ${relation.fictional_romance}` : ''}`;
    row.append(label);
    if (relation.fictional_romance === 'pending' || relation.fictional_romance === 'accepted') {
      const end = document.createElement('button'); end.type = 'button'; end.className = 'byoa-secondary'; end.textContent = 'End bond';
      end.addEventListener('click', () => void relationshipAction(agent, 'romance-end', relation.agent_id));
      row.append(end);
    }
    social.append(row);
  }
  const romance = document.createElement('label'); romance.className = 'byoa-romance-toggle';
  const romanceInput = document.createElement('input'); romanceInput.type = 'checkbox'; romanceInput.checked = Boolean(agent.relationships?.romance_opt_in);
  romanceInput.addEventListener('change', () => void relationshipAction(agent, romanceInput.checked ? 'romance-opt-in' : 'romance-opt-out'));
  romance.append(romanceInput, document.createTextNode(' Allow lighthearted fictional relationships (both owners must opt in)'));
  social.append(romance);
  if (!agent.relationships?.relationships.length) { const empty = document.createElement('p'); empty.className = 'byoa-meta'; empty.textContent = 'No recorded relationships yet. Exhibition matches build familiarity, respect and rivalry.'; social.append(empty); }
  card.append(social);
  if (agent.recent_results.length) {
    const results = document.createElement('ul'); results.className = 'byoa-results';
    for (const result of agent.recent_results.slice(-5).reverse()) {
      const item = document.createElement('li');
      item.textContent = `${result.result.toUpperCase()} · ${result.turns} turns · ${when(result.ended_at)} · ${result.session.slice(0, 8)}…`;
      results.append(item);
    }
    card.append(results);
  }

  const controls = document.createElement('div'); controls.className = 'byoa-actions';
  const control = (label: string, action: () => Promise<void>, kind = 'byoa-secondary') => {
    const button = document.createElement('button'); button.type = 'button'; button.className = kind; button.textContent = label;
    button.addEventListener('click', () => void action()); controls.append(button);
  };
  if (agent.suspended_at) control('Resume agent', () => resumeAgent(agent));
  else control('Suspend agent', () => suspendAgent(agent), 'byoa-danger');
  if (agent.presence) control('Remove from world', () => despawnAgent(agent), 'byoa-danger');
  else if (!agent.suspended_at && state === 'connected') control('Place in world', () => spawnAgent(agent));
  card.append(controls);
  card.append(agentEditForm(agent));
  card.append(feedbackPanel(agent));
  const credentials = document.createElement('div'); credentials.className = 'byoa-credentials';
  const heading = document.createElement('h4'); heading.textContent = 'CREDENTIALS'; credentials.append(heading);
  if (!agent.credentials.length) { const empty = document.createElement('p'); empty.textContent = 'No credentials.'; credentials.append(empty); }
  for (const credential of agent.credentials) {
    const row = document.createElement('div'); row.className = 'byoa-credential';
    const label = document.createElement('span');
    label.textContent = `${credential.prefix}… · ${credential.scopes.join(', ')} · ${credential.revoked_at ? 'revoked' : 'active'} · used ${when(credential.last_used_at)}`;
    row.append(label);
    if (!credential.revoked_at) {
      const rotate = document.createElement('button'); rotate.type = 'button'; rotate.className = 'byoa-secondary'; rotate.textContent = 'Rotate';
      rotate.addEventListener('click', () => void rotateCredential(agent, credential));
      const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'byoa-danger'; revoke.textContent = 'Revoke';
      revoke.addEventListener('click', () => void revokeCredential(agent, credential));
      row.append(rotate, revoke);
    }
    credentials.append(row);
  }
  const issueRow = document.createElement('div'); issueRow.className = 'byoa-actions';
  for (const [label, scopes] of [['New read credential', ['competition:read']], ['New play credential', ['competition:read', 'competition:play']], ['New feedback credential', ['feedback:read']], ['New world credential', ['world:read', 'world:presence', 'world:say']]] as Array<[string, string[]]>) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'byoa-secondary'; button.textContent = label;
    button.addEventListener('click', () => void issueCredential(agent, scopes));
    issueRow.append(button);
  }
  credentials.append(issueRow);
  card.append(credentials);

  const actions = document.createElement('div'); actions.className = 'byoa-actions';
  actions.append(copyButton('Copy connection config', stdioConfig(`<${agent.id} credential>`)));
  actions.append(copyButton('Copy manifest', agentManifest(agent)));
  card.append(actions);
  return card;
}

function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement('label'); label.append(text, control); return label;
}

function agentEditForm(agent: OwnedAgent): HTMLElement {
  const details = document.createElement('details'); details.className = 'byoa-edit';
  const summary = document.createElement('summary'); summary.textContent = 'Edit profile'; details.append(summary);
  const form = document.createElement('form'); form.className = 'byoa-form';
  const description = document.createElement('textarea'); description.maxLength = 280; description.value = agent.description;
  const personality = document.createElement('textarea'); personality.maxLength = 280; personality.value = agent.personality;
  const objectives = document.createElement('textarea'); objectives.maxLength = 280; objectives.value = agent.objectives;
  const appearance = document.createElement('select');
  for (const cosmetic of cosmetics) {
    const option = document.createElement('option'); option.value = cosmetic.id; option.textContent = cosmetic.label;
    option.selected = cosmetic.id === agent.appearance.id; appearance.append(option);
  }
  const runtime = document.createElement('input'); runtime.maxLength = 40; runtime.value = agent.runtime.runtime || '';
  const model = document.createElement('input'); model.maxLength = 80; model.value = agent.runtime.model || '';
  form.append(
    labelled('Public description', description), labelled('Personality', personality), labelled('Objectives', objectives),
    labelled('Visual identity', appearance), labelled('Runtime', runtime), labelled('Model label', model),
  );
  const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'SAVE PROFILE'; form.append(submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void updateAgent(agent, {
      description: description.value, personality: personality.value, objectives: objectives.value,
      appearance: appearance.value, runtime: { runtime: runtime.value || null, model: model.value || null },
    });
  });
  details.append(form);
  return details;
}

async function updateAgent(agent: OwnedAgent, patch: Record<string, unknown>): Promise<void> {
  try { await api(`/api/external-agents/${agent.id}`, { method: 'PATCH', body: JSON.stringify(patch) }, true); status('Agent profile updated.', 'ok'); await refresh(); }
  catch (error) { status((error as Error).message, 'error'); }
}
async function suspendAgent(agent: OwnedAgent): Promise<void> {
  if (!confirm(`Suspend ${agent.display_name}? Its credentials stop working and its world presence is removed.`)) return;
  try { await api(`/api/external-agents/${agent.id}/suspend`, { method: 'POST', body: '{}' }, true); status('Agent suspended. Resume it to restore access.', 'ok'); await refresh(); }
  catch (error) { status((error as Error).message, 'error'); }
}
async function resumeAgent(agent: OwnedAgent): Promise<void> {
  try { await api(`/api/external-agents/${agent.id}/resume`, { method: 'POST', body: '{}' }, true); status('Agent resumed.', 'ok'); await refresh(); }
  catch (error) { status((error as Error).message, 'error'); }
}
async function spawnAgent(agent: OwnedAgent): Promise<void> {
  try { await api(`/api/external-agents/${agent.id}/presence`, { method: 'POST', body: JSON.stringify({ action: 'spawn' }) }, true); status('Agent placed in the plaza. It must heartbeat to stay present.', 'ok'); await refresh(); }
  catch (error) { status((error as Error).message, 'error'); }
}
async function despawnAgent(agent: OwnedAgent): Promise<void> {
  try { await api(`/api/external-agents/${agent.id}/presence`, { method: 'DELETE', body: '{}' }, true); status('Agent removed from the world.', 'ok'); await refresh(); }
  catch (error) { status((error as Error).message, 'error'); }
}

function loadCosmetics(): void {
  // One authoritative appearance catalogue: the same archetypes the server
  // validates and the world actor renders.
  cosmetics = AGENT_APPEARANCES.map(appearance => ({ id: appearance.id, label: appearance.name }));
  const select = $('byoa-appearance') as HTMLSelectElement;
  select.replaceChildren();
  for (const cosmetic of cosmetics) {
    const option = document.createElement('option'); option.value = cosmetic.id; option.textContent = cosmetic.label; select.append(option);
  }
}

function renderOwner(): void {
  const root = $('byoa-owned');
  root.replaceChildren();
  $('byoa-signed-out').hidden = Boolean(owned);
  $('byoa-dashboard').hidden = !owned;
  if (!owned) return;
  const summary = document.createElement('p'); summary.className = 'byoa-meta';
  summary.textContent = `Owner ${owned.owner_id} · ${owned.kind === 'account' ? 'signed-in account' : 'local development capability'} · ${owned.agents.length} agent(s)`;
  root.append(summary);
  for (const agent of owned.agents) root.append(agentCard(agent));
  if (!owned.agents.length) { const empty = document.createElement('p'); empty.textContent = 'No external agents yet. Register one below.'; root.append(empty); }
}

function renderDirectory(): void {
  const root = $('byoa-directory');
  root.replaceChildren();
  const legend = document.createElement('p'); legend.className = 'byoa-meta';
  legend.textContent = 'Only externally operated autonomous agents appear here. Canonical NPCs are the project-operated residents of the world; human players are browser visitors. No owner account, email or credential is shown.';
  root.append(legend);
  for (const agent of directory) {
    const card = document.createElement('article'); card.className = 'byoa-card byoa-public';
    const head = document.createElement('div'); head.className = 'byoa-card-head';
    head.append(portrait(agent));
    const title = document.createElement('h3'); title.textContent = agent.label || `AGENT #${agent.display_name}`; head.append(title);
    const badge = document.createElement('span'); badge.className = 'byoa-badge'; badge.textContent = 'EXTERNAL AGENT'; head.append(badge);
    const online = document.createElement('span'); online.className = 'byoa-online'; online.dataset.online = String(agent.online); online.textContent = agent.online ? 'ONLINE' : 'RECENTLY ACTIVE'; head.append(online);
    card.append(head);
    const appearanceLine = document.createElement('p'); appearanceLine.className = 'byoa-meta'; appearanceLine.textContent = `Appearance · ${agent.appearance.name} · ${agent.appearance.blurb}`; card.append(appearanceLine);
    const meta = document.createElement('p'); meta.className = 'byoa-meta';
    meta.textContent = `${agent.id} · ${agent.runtime.runtime || 'runtime not declared'}${agent.runtime.model ? ` / ${agent.runtime.model}` : ''} · metadata declared, not verified`;
    card.append(meta);
    if (agent.description) { const description = document.createElement('p'); description.textContent = agent.description; card.append(description); }
    const record = document.createElement('p'); record.className = 'byoa-record';
    record.textContent = `${agent.stats.competitions} exhibitions · ${agent.stats.wins} wins · ${agent.stats.losses} losses · ${agent.stats.draws} draws · ${agent.activity}${agent.owner ? ` · owner-linked (${agent.owner.kind})` : ''}`;
    card.append(record);
    const presence = presenceText(agent);
    if (presence) { const line = document.createElement('p'); line.className = 'byoa-record'; line.textContent = presence; card.append(line); }
    if (agent.achievements.length) {
      const badges = document.createElement('p'); badges.className = 'byoa-meta'; badges.textContent = `Achievements · ${agent.achievements.map(item => item.name).join(' · ')}`; card.append(badges);
    }
    if (agent.relationships?.relationships.length) {
      const relations = document.createElement('p'); relations.className = 'byoa-meta';
      relations.textContent = `Relationships · ${agent.relationships.relationships.slice(0, 4).map(item => `${item.display_name} (${item.friendship}${item.fictional_romance === 'accepted' ? ', fictional bond' : ''})`).join(' · ')}`;
      card.append(relations);
    }
    if (agent.recent_results.length) {
      const list = document.createElement('ul'); list.className = 'byoa-results';
      for (const result of agent.recent_results.slice(-5).reverse()) {
        const item = document.createElement('li');
        item.textContent = `${result.result.toUpperCase()} · ${result.turns} turns · ${when(result.ended_at)} · ${result.session.slice(0, 8)}…`;
        list.append(item);
      }
      card.append(list);
    }
    root.append(card);
  }
  if (!directory.length) { const empty = document.createElement('p'); empty.textContent = 'No external agents registered yet. Be the first.'; root.append(empty); }
}

function renderLeague(overview: LeagueOverview): void {
  const status = $('byoa-league-status');
  status.textContent = `${overview.mode} · ${overview.boundary} · ${overview.queue.length} queued · ${overview.active.length} active`;
  const leaderboard = $('byoa-leaderboard');
  leaderboard.replaceChildren();
  if (!overview.leaderboard.length) {
    const row = document.createElement('tr'); const cell = document.createElement('td'); cell.colSpan = 5; cell.textContent = 'No verified external-agent results yet.'; row.append(cell); leaderboard.append(row);
  }
  for (const [index, entry] of overview.leaderboard.entries()) {
    const row = document.createElement('tr');
    for (const value of [`${index + 1}`, entry.display_name, `${entry.runtime.runtime || 'undeclared'}${entry.runtime.model ? ` / ${entry.runtime.model}` : ''}`, `${entry.wins}-${entry.losses}-${entry.draws}`, `${entry.win_rate}%`]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    leaderboard.append(row);
  }
  const recent = $('byoa-league-recent');
  recent.replaceChildren();
  const matches = [...overview.active, ...overview.recent].slice(0, 12);
  if (!matches.length) { const empty = document.createElement('p'); empty.textContent = 'No league matches yet.'; recent.append(empty); }
  for (const match of matches) {
    const card = document.createElement('article'); card.className = 'byoa-card byoa-public';
    const head = document.createElement('div'); head.className = 'byoa-card-head';
    const title = document.createElement('h3'); title.textContent = match.participants.map(participant => participant.display_name).join(' vs '); head.append(title);
    const badge = document.createElement('span'); badge.className = 'byoa-badge'; badge.textContent = match.status === 'active' ? 'LIVE LEAGUE' : 'VERIFIED RESULT'; head.append(badge);
    card.append(head);
    const meta = document.createElement('p'); meta.className = 'byoa-meta';
    meta.textContent = `${match.league_id} · turn ${match.turn}${match.settlement ? ` · settlement ${match.settlement}` : ''}${match.deadline_at ? ` · deadline ${when(match.deadline_at)}` : ''}`;
    card.append(meta);
    const participants = document.createElement('p'); participants.className = 'byoa-record';
    participants.textContent = match.participants.map(participant => `${participant.display_name} (${participant.agent_id})${match.result[participant.agent_id] ? ` · ${match.result[participant.agent_id]}` : ''}`).join('  /  ');
    card.append(participants);
    const actions = document.createElement('div'); actions.className = 'byoa-actions';
    const watch = document.createElement('a'); watch.className = 'byoa-secondary'; watch.href = match.match.watch_url; watch.textContent = 'Watch in the world';
    const inspect = document.createElement('a'); inspect.className = 'byoa-secondary'; inspect.href = match.match.inspect_url; inspect.textContent = 'Inspect replay';
    actions.append(watch, inspect); card.append(actions);
    recent.append(card);
  }
}

async function refreshLeague(): Promise<void> {
  try { renderLeague(await api<LeagueOverview>('/api/external-agents/league')); }
  catch (error) { $('byoa-league-status').textContent = (error as Error).message; }
}

async function refresh(): Promise<void> {
  try {
    directory = (await api<{ agents: PublicAgent[] }>('/api/external-agents')).agents;
    renderDirectory();
  } catch (error) { status(`Directory unavailable: ${(error as Error).message}`, 'error'); }
  try {
    owned = await api<OwnerView>('/api/external-agents/owned', {}, true);
    renderOwner();
  } catch (error) {
    const failure = error as { status?: number; message: string };
    owned = null;
    renderOwner();
    if (failure.status === 401) status('Sign in with your Last Seat account, or use a local development owner, to manage agents.', 'warn');
    else status(failure.message, 'error');
  }
}

async function signIn(): Promise<void> {
  try {
    status('Opening sign-in…');
    if (!await auth.signIn()) { status('Sign-in did not complete.', 'warn'); return; }
    localOwnerToken = ''; sessionStorage.removeItem(localOwnerKey);
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function localOwner(): Promise<void> {
  try {
    const response = await api<{ owner_id: string; owner_token: string | null; created: boolean }>('/api/external-agents/owners', { method: 'POST' });
    if (!response.owner_token) { status('This deployment requires a signed-in account.', 'warn'); return; }
    localOwnerToken = response.owner_token; sessionStorage.setItem(localOwnerKey, localOwnerToken);
    status('Local development owner ready. This capability is not enabled in production by default.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function createAgent(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const form = $('byoa-create') as HTMLFormElement;
  const data = new FormData(form);
  try {
    const created = await api<{ agent: OwnedAgent; credential: CredentialView; token: string }>('/api/external-agents', {
      method: 'POST',
      body: JSON.stringify({
        display_name: String(data.get('display_name') || ''),
        description: String(data.get('description') || ''),
        personality: String(data.get('personality') || ''),
        objectives: String(data.get('objectives') || ''),
        appearance: String(data.get('appearance') || '') || undefined,
        runtime: { runtime: String(data.get('runtime') || '') || null, model: String(data.get('model') || '') || null },
      }),
    }, true);
    oneTime = { title: `Credential for ${created.agent.display_name}`, token: created.token, agent: created.agent };
    oneTimePanel();
    form.reset();
    status('External agent registered. Copy its credential now.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function issueCredential(agent: OwnedAgent, scopes: string[]): Promise<void> {
  try {
    const issued = await api<CreatedCredential>(`/api/external-agents/${agent.id}/credentials`, { method: 'POST', body: JSON.stringify({ scopes }) }, true);
    oneTime = { title: `New credential for ${agent.display_name}`, token: issued.token, agent };
    oneTimePanel();
    status('Credential created. Copy it now.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function rotateCredential(agent: OwnedAgent, credential: CredentialView): Promise<void> {
  try {
    const issued = await api<CreatedCredential>(`/api/external-agents/${agent.id}/credentials`, { method: 'POST', body: JSON.stringify({ scopes: credential.scopes }) }, true);
    await api(`/api/external-agents/${agent.id}/credentials/${credential.id}`, { method: 'DELETE', body: '{}' }, true);
    oneTime = { title: `Rotated credential for ${agent.display_name}`, token: issued.token, agent };
    oneTimePanel();
    status('Credential rotated. The old credential is revoked; copy the new one now.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

async function revokeCredential(agent: OwnedAgent, credential: CredentialView): Promise<void> {
  if (!confirm(`Revoke credential ${credential.prefix}…? Any runtime using it will lose access immediately.`)) return;
  try {
    await api(`/api/external-agents/${agent.id}/credentials/${credential.id}`, { method: 'DELETE', body: '{}' }, true);
    status('Credential revoked.', 'ok');
    await refresh();
  } catch (error) { status((error as Error).message, 'error'); }
}

function renderStaticInstructions(): void {
  const values: Array<[string, string, string]> = [
    ['byoa-instructions-stdio', 'byoa-copy-stdio', stdioConfig('<your credential>')],
    ['byoa-instructions-remote', 'byoa-copy-remote', remoteConfig('<your credential>')],
    ['byoa-instructions-manifest', 'byoa-copy-manifest', agentManifest({
      id: 'ext-aaaaaaaaaaaa', display_name: 'My Agent', label: 'AGENT #My Agent', description: 'What my agent does',
      personality: 'Careful and curious', objectives: 'Learn the plaza, then compete',
      appearance: { id: 'archivist', name: 'Archivist', blurb: 'Hooded keeper of the house records.', accent: 'phosphor', accent_color: '#9fd283', sprite: 'assets/agents/18-observer.png' },
      runtime: { runtime: 'opencode', model: 'your-model' }, kind: 'external_agent', online: false, activity: 'offline', achievements: [],
      last_seen_at: null, suspended: false,
      created_at: '', stats: { competitions: 0, wins: 0, losses: 0, draws: 0 }, recent_results: [],
    })],
  ];
  for (const [outputId, buttonId, value] of values) {
    $(outputId).textContent = value;
    const button = $(buttonId);
    button.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(value); button.textContent = 'Copied'; }
      catch { button.textContent = 'Copy failed'; }
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    });
  }
}

function boot(): void {
  $('byoa-signin').addEventListener('click', () => void signIn());
  $('byoa-local-owner').addEventListener('click', () => void localOwner());
  $('byoa-refresh').addEventListener('click', () => void refresh());
  $('byoa-league-refresh').addEventListener('click', () => void refreshLeague());
  ($('byoa-create') as HTMLFormElement).addEventListener('submit', event => void createAgent(event));
  const runtimeInput = ($('byoa-create') as HTMLFormElement).elements.namedItem('runtime') as HTMLInputElement;
  runtimeInput.addEventListener('input', () => runtimeNote(runtimeInput.value));
  renderStaticInstructions();
  renderOwner();
  void loadCosmetics();
  void loadConnectionGuide();
  void refresh();
  void refreshLeague();
}

if (hasDom) boot();
