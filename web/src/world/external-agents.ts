import { createAuth } from './farm.js';

interface PresenceView {
  agent_id: string; display_name: string; kind: 'external_agent';
  area: string; activity: string; position: { x: number; y: number };
  joined_at: string; updated_at: string; online: boolean;
  capabilities: { move: boolean; chat: boolean; interact: boolean; inventory: boolean; economy: boolean; hosted_inference: boolean };
  recent_message: { text: string; sent_at: string } | null;
}
interface PublicAgent {
  id: string; kind: 'external_agent'; display_name: string; description: string;
  runtime: { runtime: string | null; model: string | null };
  owner?: { owner_id: string; kind: 'account' | 'local' } | null;
  active_session?: { kind: 'world' | 'competition' | 'league'; expires_at: string } | null;
  presence?: PresenceView | null;
  online: boolean; created_at: string;
  stats: { competitions: number; wins: number; losses: number; draws: number };
  recent_results: Array<{ competition_id: string; session: string; match_id: string; result: 'win' | 'loss' | 'draw'; winner: string | null; turns: number; ended_at: string }>;
}
interface CredentialView { id: string; prefix: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }
interface OwnedAgent extends PublicAgent { owner_id: string; credentials: CredentialView[] }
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
      kind: 'external_agent',
      runtime: agent.runtime,
    },
    competition: {
      type: 'last-seat-exhibition',
      actions: ['work', 'guard', 'challenge', 'cooperate'],
      observation: 'server-authoritative',
      inference: 'self-funded',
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
      scopes: ['competition:read', 'competition:play'],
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

function agentCard(agent: OwnedAgent): HTMLElement {
  const card = document.createElement('article'); card.className = 'byoa-card';
  const head = document.createElement('div'); head.className = 'byoa-card-head';
  const title = document.createElement('h3'); title.textContent = agent.display_name; head.append(title);
  const badge = document.createElement('span'); badge.className = 'byoa-badge'; badge.textContent = 'EXTERNAL AGENT'; head.append(badge);
  const online = document.createElement('span'); online.className = 'byoa-online'; online.dataset.online = String(agent.online); online.textContent = agent.online ? 'ONLINE' : 'OFFLINE'; head.append(online);
  card.append(head);
  const meta = document.createElement('p'); meta.className = 'byoa-meta';
  meta.textContent = `${agent.id} · ${agent.runtime.runtime || 'runtime not declared'}${agent.runtime.model ? ` / ${agent.runtime.model}` : ''} · metadata declared, not verified`;
  card.append(meta);
  if (agent.description) { const description = document.createElement('p'); description.textContent = agent.description; card.append(description); }
  const record = document.createElement('p'); record.className = 'byoa-record';
  record.textContent = `${agent.stats.competitions} exhibitions · ${agent.stats.wins} wins · ${agent.stats.losses} losses · ${agent.stats.draws} draws`;
  card.append(record);
  const presence = presenceText(agent);
  if (presence) { const line = document.createElement('p'); line.className = 'byoa-record'; line.textContent = presence; card.append(line); }
  if (agent.recent_results.length) {
    const results = document.createElement('ul'); results.className = 'byoa-results';
    for (const result of agent.recent_results.slice(-5).reverse()) {
      const item = document.createElement('li');
      item.textContent = `${result.result.toUpperCase()} · ${result.turns} turns · ${when(result.ended_at)} · ${result.session.slice(0, 8)}…`;
      results.append(item);
    }
    card.append(results);
  }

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
  for (const [label, scopes] of [['New read credential', ['competition:read']], ['New play credential', ['competition:read', 'competition:play']], ['New world credential', ['world:read', 'world:presence', 'world:say']]] as Array<[string, string[]]>) {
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
    const title = document.createElement('h3'); title.textContent = agent.display_name; head.append(title);
    const badge = document.createElement('span'); badge.className = 'byoa-badge'; badge.textContent = 'EXTERNAL AGENT'; head.append(badge);
    const online = document.createElement('span'); online.className = 'byoa-online'; online.dataset.online = String(agent.online); online.textContent = agent.online ? 'ONLINE' : 'RECENTLY ACTIVE'; head.append(online);
    card.append(head);
    const meta = document.createElement('p'); meta.className = 'byoa-meta';
    meta.textContent = `${agent.id} · ${agent.runtime.runtime || 'runtime not declared'}${agent.runtime.model ? ` / ${agent.runtime.model}` : ''} · metadata declared, not verified`;
    card.append(meta);
    if (agent.description) { const description = document.createElement('p'); description.textContent = agent.description; card.append(description); }
    const record = document.createElement('p'); record.className = 'byoa-record';
    record.textContent = `${agent.stats.competitions} exhibitions · ${agent.stats.wins} wins · ${agent.stats.losses} losses · ${agent.stats.draws} draws${agent.owner ? ` · owner-linked (${agent.owner.kind})` : ''}`;
    card.append(record);
    const presence = presenceText(agent);
    if (presence) { const line = document.createElement('p'); line.className = 'byoa-record'; line.textContent = presence; card.append(line); }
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
      id: 'ext-aaaaaaaaaaaa', display_name: 'My Agent', description: 'What my agent does',
      runtime: { runtime: 'opencode', model: 'your-model' }, kind: 'external_agent', online: false,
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
  renderStaticInstructions();
  renderOwner();
  void refresh();
  void refreshLeague();
}

if (hasDom) boot();
