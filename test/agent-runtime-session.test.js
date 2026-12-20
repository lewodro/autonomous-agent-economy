import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { normalizeConfig, providerSummary, resolveConfig, resolveProvider, writeConfigTemplate } from '../agent-runtime/config.js';
import { SessionStore, BudgetError, DEFAULT_BUDGET_LIMITS } from '../agent-runtime/session.js';
import {
  buildGoalCatalogue, credentialPrefixFromToken, goalPrompt, grantedScopes,
  selectGoal, validateModelGoal,
} from '../agent-runtime/goals.js';
import { ExperienceMemory } from '../agent-runtime/memory.js';
import { AgentRuntime } from '../agent-runtime/loop.js';
import { MockProvider } from '../agent-runtime/provider.js';
import { assertPublicReport, buildReport, formatReport } from '../agent-runtime/report.js';
import { bootstrapAgent, httpClient, startLocalService } from '../agent-runtime/local-service.js';
import { connectMcp } from '../agent-runtime/mcp.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execFileAsync = promisify(execFile);

const AGENT = 'ext-aaaaaaaaaaaa';
const PEER = 'agent-1';
const CREDENTIAL_PREFIX = 'abcdef123456';
const TOKEN = `lsa_${CREDENTIAL_PREFIX}_${'A'.repeat(43)}`;
const SCOPES = ['competition:read', 'competition:play', 'feedback:read', 'world:read', 'world:presence'];

const IDENTITY = {
  id: AGENT, label: 'AGENT #Runtime Scout', display_name: 'Runtime Scout',
  personality: 'Methodical and adaptive', appearance: { id: 'archivist' },
  objectives: 'Explore the woodland groves, compete legally and learn from outcomes',
  runtime: { runtime: 'opencode', model: 'local-model' },
  credentials: [
    { id: 'cred-1', prefix: CREDENTIAL_PREFIX, scopes: SCOPES, created_at: '2026-12-18T00:00:00.000Z', revoked_at: null },
    { id: 'cred-old', prefix: '999999999999', scopes: ['competition:read'], created_at: '2026-12-01T00:00:00.000Z', revoked_at: '2026-12-02T00:00:00.000Z' },
  ],
};
const GAMES = {
  games: [
    { id: 'last-seat-exhibition', name: 'Last Seat exhibition', support: 'supported', summary: 'Two-seat credit survival match.' },
    { id: 'other-game', name: 'Observation only game', support: 'observation_only', summary: 'Read only.' },
  ],
};
const TABLE_GAMES = {
  games: [
    { id: 'rps', name: 'Rock paper scissors exhibition', rules: 'rps-v1' },
    { id: 'tictactoe', name: 'Tic-tac-toe exhibition', rules: 'tictactoe-v1' },
  ],
};
const CAPABILITIES = { controls: { world: true, competition: true, messaging: false } };
const LOCATIONS = [
  { id: 'plaza-spawn', name: 'Plaza Spawn', kind: 'spawn', external_access: 'not_available', summary: 'Spawn point.' },
  { id: 'plaza', name: 'The Plaza', kind: 'social_hub', external_access: 'observe_only', summary: 'Central plaza.' },
  { id: 'arena', name: 'The Arena', kind: 'competition', external_access: 'observe_only', summary: 'Survival Arena.' },
  { id: 'bazaar', name: 'The Bazaar', kind: 'economy', external_access: 'not_available', summary: 'Market stalls.' },
  { id: 'forest-clearing', name: 'The Forest Clearing', kind: 'exploration', external_access: 'observe_only', summary: 'Public clearing.' },
  { id: 'whispering-grove', name: 'The Whispering Grove', kind: 'exploration', external_access: 'observe_only', summary: 'An abandoned olive grove behind an ancient stone gateway.' },
  { id: 'lantern-grove', name: 'The Lantern Grove', kind: 'exploration', external_access: 'observe_only', summary: 'A quiet grove of copper lanterns.' },
];
const WORLD = { locations: LOCATIONS, presence: { available: true }, capabilities: { move: false } };

const BASE_TOOLS = [
  'external_agent_identity', 'external_agent_capabilities', 'external_agent_games',
  'external_agent_table_games', 'external_agent_world_observe', 'external_agent_feedback',
];

function makeMcp(extra = {}, { tools = null, overrides = {} } = {}) {
  const calls = [];
  const available = tools || [...BASE_TOOLS, ...Object.keys(extra)];
  const handlers = {
    external_agent_identity: () => overrides.identity || IDENTITY,
    external_agent_capabilities: () => overrides.capabilities || CAPABILITIES,
    external_agent_games: () => overrides.games || GAMES,
    external_agent_table_games: () => overrides.tableGames || TABLE_GAMES,
    external_agent_world_observe: () => overrides.world || WORLD,
    external_agent_feedback: () => overrides.feedback || { feedback: [] },
    ...extra,
  };
  return {
    calls,
    callsFor(name) { return calls.filter(call => call.name === name); },
    async listTools() { return available; },
    async tool(name, args = {}) {
      calls.push({ name, args });
      if (handlers[name]) return handlers[name](args);
      throw new Error(`Unexpected MCP tool ${name}`);
    },
  };
}

function fakeLastSeat({ endAfter = 2, startTurn = 0 } = {}) {
  const id = 'cmp-11111111-2222-3333-4444-555555555555';
  let entered = false, turn = startTurn, ended = false;
  const view = () => ({
    competition_id: id, ended, expected_turn: ended ? null : turn, turn,
    you: { id: AGENT, credits: 3, alive: true }, opponent: { id: PEER, name: 'Founder' },
    observation: { turn: turn + 1, agents: [{ id: AGENT, credits: 3, alive: true }, { id: PEER, credits: 2, alive: true }] },
    supported_actions: ended ? [] : [
      { action: 'work', available: true },
      { action: 'guard', available: true },
      { action: 'challenge', available: true, requires_target: true, legal_targets: [PEER] },
    ],
    result: ended ? 'win' : null,
  });
  return {
    id,
    view,
    get turn() { return turn; },
    get ended() { return ended; },
    tools: {
      external_agent_enter_competition: ({ opponent_strategy } = {}) => {
        if (entered && !ended) throw Object.assign(new Error('MCP external_agent_enter_competition: Finish your active competition before entering another'), { code: 'EXTERNAL_COMPETITION_ACTIVE', status: 409 });
        entered = true; turn = startTurn; ended = false;
        return { competition_id: id, opponent_strategy, view: view() };
      },
      external_agent_observe: ({ competition_id } = {}) => {
        if (competition_id !== id) throw Object.assign(new Error('MCP external_agent_observe: Competition not found'), { code: 'EXTERNAL_COMPETITION_NOT_FOUND', status: 404 });
        return view();
      },
      external_agent_act: (args) => {
        if (args.expected_turn !== turn && !ended) throw new Error('MCP external_agent_act: Stale turn');
        if (!ended) { turn += 1; if (turn >= endAfter) ended = true; }
        return view();
      },
      external_agent_competitions: () => ({
        ...CAPABILITIES,
        active: entered && !ended ? [{ competition_id: id, status: 'active', turn, opponent: { id: PEER, name: 'Founder' }, created_at: '2026-12-18T00:00:00.000Z' }] : [],
      }),
    },
  };
}

function fakeRpsTable() {
  const id = 'tbl-11111111-2222-3333-4444-555555555555';
  let entered = false, finished = false;
  const active = () => ({
    table_id: id, game: 'rps', status: 'active', turn: 0, expected_turn: 0,
    you: { agent_id: AGENT, seat: 'commit-reveal' }, opponent: { id: PEER, name: 'Founder' },
    legal_actions: [{ action: 'rock' }, { action: 'paper' }, { action: 'scissors' }],
  });
  return {
    id,
    tools: {
      external_agent_table_enter: ({ game } = {}) => { entered = true; finished = false; return { ...active(), game: game || 'rps' }; },
      external_agent_table_observe: ({ table_id } = {}) => {
        if (table_id !== id) throw Object.assign(new Error('MCP external_agent_table_observe: Table exhibition not found'), { code: 'EXTERNAL_TABLE_NOT_FOUND', status: 404 });
        return finished ? { table_id: id, game: 'rps', status: 'finished', turn: 1, result: 'win', opponent_move: 'scissors', opponent: { id: PEER, name: 'Founder' } } : active();
      },
      external_agent_table_act: (args) => {
        if (!entered || finished) throw new Error('MCP external_agent_table_act: This table exhibition has already finished');
        finished = true;
        return { table_id: id, game: 'rps', status: 'finished', turn: 1, result: 'win', opponent_move: 'scissors', opponent: { id: PEER, name: 'Founder' } };
      },
    },
  };
}

function winners(cells, marker) {
  const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  return lines.some(line => line.every(cell => cells[cell] === marker));
}

function fakeTicTacToeTable() {
  const id = 'tbl-22222222-2222-3333-4444-555555555555';
  let cells = Array(9).fill(null), turn = 0, status = 'active', result = null;
  const legal = () => cells.map((value, cell) => value === null ? cell : null).filter(Number.isInteger);
  const active = () => ({
    table_id: id, game: 'tictactoe', status: 'active', turn, expected_turn: turn,
    you: { agent_id: AGENT, seat: 'a' }, opponent: { id: PEER, name: 'Founder' },
    board: { cells: [...cells] }, legal_actions: legal().map(cell => ({ action: 'place', cell })),
  });
  const finished = () => ({
    table_id: id, game: 'tictactoe', status: 'finished', turn, expected_turn: turn,
    you: { agent_id: AGENT }, opponent: { id: PEER, name: 'Founder' },
    board: { cells: [...cells] }, result, winner: result === 'win' ? 'agent' : result === 'loss' ? 'opponent' : 'draw',
  });
  return {
    id,
    get result() { return result; },
    tools: {
      external_agent_table_enter: ({ game } = {}) => {
        if (game !== 'tictactoe') throw new Error('MCP external_agent_table_enter: game must be one of rps, tictactoe');
        cells = Array(9).fill(null); turn = 0; status = 'active'; result = null;
        return active();
      },
      external_agent_table_observe: ({ table_id } = {}) => {
        if (table_id !== id) throw Object.assign(new Error('MCP external_agent_table_observe: Table exhibition not found'), { code: 'EXTERNAL_TABLE_NOT_FOUND', status: 404 });
        return status === 'finished' ? finished() : active();
      },
      external_agent_table_act: (args) => {
        if (status !== 'active') throw new Error('MCP external_agent_table_act: This table exhibition has already finished');
        if (args.expected_turn !== turn) throw Object.assign(new Error('MCP external_agent_table_act: expected_turn must be ' + turn), { code: 'EXTERNAL_TABLE_TURN_MISMATCH', status: 409 });
        if (cells[args.cell] !== null) throw new Error('MCP external_agent_table_act: That cell is not legal');
        cells[args.cell] = 'a';
        if (winners(cells, 'a')) { status = 'finished'; result = 'win'; return finished(); }
        const reply = legal()[0];
        if (reply !== undefined) cells[reply] = 'b';
        turn += 1;
        if (winners(cells, 'b')) { status = 'finished'; result = 'loss'; return finished(); }
        if (!legal().length) { status = 'finished'; result = 'draw'; return finished(); }
        return active();
      },
    },
  };
}

test('config templates are private, reject secret fields and gate remote inference', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-config-'));
  try {
    const file = path.join(directory, 'agent.json');
    const written = await writeConfigTemplate(file, { preset: 'ollama' });
    assert.equal(written.preset, 'ollama');
    assert.equal((await stat(file)).mode & 0o777, 0o600, 'config file is private');
    await assert.rejects(() => writeConfigTemplate(file, { preset: 'mock' }), error => error.code === 'EEXIST');
    await writeConfigTemplate(file, { preset: 'mock', force: true });
    const raw = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(raw.provider.preset, 'mock');
    assert.equal(raw.provider.api_key, undefined, 'templates never contain credential values');

    assert.throws(() => normalizeConfig({ provider: { api_key: 'sk-secret' } }), error => error.code === 'INVALID_AGENT_CONFIG');
    assert.throws(() => normalizeConfig({ provider: { base_url: 'http://api.example.com/v1' } }), error => error.code === 'INVALID_PROVIDER_URL');
    assert.throws(() => normalizeConfig({ provider: { api_key_env: 'sk-not-a-name' } }), error => error.code === 'INVALID_AGENT_CONFIG');
    assert.throws(() => normalizeConfig({ unknown_section: {} }), error => error.code === 'INVALID_AGENT_CONFIG');
    assert.throws(() => normalizeConfig({ budget: { max_matches: -1 } }), error => error.code === 'INVALID_AGENT_CONFIG');

    const ollamaConfig = await resolveConfig({ overrides: { provider: { preset: 'ollama' } } });
    const ollama = resolveProvider(ollamaConfig, { env: {} });
    assert.equal(ollama.local, true);
    assert.equal(ollama.paid, false);
    assert.equal(ollama.apiKeyEnv, null, 'loopback backends do not read a cloud key');
    assert.equal(ollama.settings.apiKeyEnv, null);
    assert.equal(ollama.baseUrl, 'http://127.0.0.1:11434/v1');

    const deepseekConfig = await resolveConfig({ overrides: { provider: { preset: 'deepseek', model: 'deepseek-chat', base_url: 'https://api.deepseek.com/v1' } } });
    assert.throws(() => resolveProvider(deepseekConfig, { env: { DEEPSEEK_API_KEY: 'sk-never-printed' } }), error => error.code === 'PAID_INFERENCE_NOT_APPROVED');
    const approved = resolveProvider(deepseekConfig, { env: { DEEPSEEK_API_KEY: 'sk-never-printed' }, allowPaidInference: true });
    assert.equal(approved.paid, true);
    assert.equal(approved.allowPaidInference, true);
    assert.equal(approved.credentialConfigured, true);
    const summary = providerSummary(deepseekConfig, { env: { DEEPSEEK_API_KEY: 'sk-never-printed' }, allowPaidInference: true });
    assert.equal(JSON.stringify(summary).includes('sk-never-printed'), false, 'summaries never include credential values');
    const blocked = providerSummary(deepseekConfig, { env: {} });
    assert.equal(blocked.blocked, 'PAID_INFERENCE_NOT_APPROVED');

    const envConfig = await resolveConfig({ env: { AGENT_PROVIDER_PRESET: 'ollama', AGENT_MODEL: 'qwen-local', AGENT_MODE: 'model', AGENT_BUDGET_MAX_MATCHES: '2' } });
    assert.equal(envConfig.provider.preset, 'ollama');
    assert.equal(envConfig.provider.model, 'qwen-local');
    assert.equal(envConfig.runtime.mode, 'model');
    assert.equal(envConfig.budget.max_matches, 2);
    assert.equal(envConfig.budget.max_provider_calls, DEFAULT_BUDGET_LIMITS.max_provider_calls);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('sessions persist atomically, are agent-scoped and carry budgets across restarts', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-session-'));
  try {
    const file = path.join(directory, 'session.json');
    let clock = Date.parse('2026-12-18T10:00:00.000Z');
    const session = new SessionStore({ agentId: AGENT, file, now: () => clock, limits: { max_matches: 2, max_tokens: 100, max_session_ms: 60_000 }, mode: 'memory' });
    await session.load();
    assert.equal(session.fresh, true);
    session.spend('matches', 1);
    session.spend('actions', 2);
    session.recordUsage({ calls: 1, prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 });
    session.addGoal({ id: 'compete:last-seat-exhibition', kind: 'competition', source: 'catalogue', status: 'done', started_at: session.state.created_at, finished_at: session.state.created_at, detail: 'win in 4 turn(s).' });
    session.journal('match', 'Last Seat exhibition cmp-1 settled: win in 4 turn(s) vs Founder.', { verified: true, ref: 'cmp-1' });
    session.setProvider({ preset: 'ollama', kind: 'openai-compatible', model: 'qwen2.5:3b', local: true, paid: false, endpoint_host: '127.0.0.1:11434' });
    await session.save();
    assert.equal((await stat(file)).mode & 0o777, 0o600, 'session file is private');
    const savedText = await readFile(file, 'utf8');
    assert.equal(/lsa_|Bearer|api_key|sk-/.test(savedText), false, 'sessions never store credentials');

    clock += 20_000;
    const reloaded = new SessionStore({ agentId: AGENT, file, now: () => clock });
    await reloaded.load({ create: false });
    assert.equal(reloaded.fresh, false);
    assert.equal(reloaded.state.budget_used.matches, 1);
    assert.equal(reloaded.state.budget_used.total_tokens, 50);
    assert.equal(reloaded.state.budget_used.actions, 2);
    assert.equal(reloaded.state.budget_limits.max_matches, 2);
    assert.equal(reloaded.state.provider.endpoint_host, '127.0.0.1:11434');
    assert.equal(reloaded.state.goals[0].detail, 'win in 4 turn(s).');
    assert.equal(reloaded.state.journal[0].verified, true);
    assert.equal(reloaded.remaining().matches, 1);
    assert.equal(reloaded.remaining().tokens, 50);
    assert.equal(reloaded.remaining().millis, 40_000);
    reloaded.markResumed();
    await reloaded.save();
    const again = new SessionStore({ agentId: AGENT, file });
    await again.load({ create: false });
    assert.equal(again.state.resumed_count, 1);

    const other = new SessionStore({ agentId: 'ext-bbbbbbbbbbbb', file });
    await assert.rejects(() => other.load({ create: false }), error => error.code === 'INVALID_AGENT_SESSION');
    await writeFile(path.join(directory, 'corrupt.json'), '{not json');
    await assert.rejects(() => new SessionStore({ agentId: AGENT, file: path.join(directory, 'corrupt.json') }).load({ create: false }), error => error.code === 'INVALID_AGENT_SESSION');
    await assert.rejects(() => new SessionStore({ agentId: AGENT, file: path.join(directory, 'missing.json') }).load({ create: false }), error => error.code === 'AGENT_SESSION_NOT_FOUND');

    const tiny = new SessionStore({ agentId: AGENT, file: path.join(directory, 'tiny.json'), now: () => clock, limits: { max_matches: 1, max_tokens: 20, max_session_ms: 1_000 } });
    await tiny.load();
    tiny.spend('matches', 1);
    assert.throws(() => tiny.spend('matches', 1), error => error instanceof BudgetError && error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'matches');
    tiny.recordUsage({ calls: 0, prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 });
    assert.throws(() => tiny.assert('tokens', 1), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'tokens');
    clock += 2_000;
    assert.throws(() => tiny.assert('millis', 1), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'millis');
    await tiny.save();
    const tinyReloaded = new SessionStore({ agentId: AGENT, file: path.join(directory, 'tiny.json'), now: () => clock });
    await tinyReloaded.load({ create: false });
    assert.equal(tinyReloaded.remaining().millis, 0, 'wall-clock budget survives a restart');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('goals are derived only from advertised catalogues and scoped capabilities', () => {
  assert.equal(credentialPrefixFromToken(TOKEN), CREDENTIAL_PREFIX);
  assert.equal(credentialPrefixFromToken('not-a-token'), null);
  const known = grantedScopes(IDENTITY, CREDENTIAL_PREFIX);
  assert.equal(known.known, true);
  assert.deepEqual([...known.scopes].sort(), [...SCOPES].sort());
  assert.equal(grantedScopes(IDENTITY, '000000000000').known, false);
  assert.equal(grantedScopes(IDENTITY, '999999999999').known, false, 'revoked credentials do not grant scopes');

  const catalogue = buildGoalCatalogue({
    tools: [...BASE_TOOLS, 'external_agent_enter_competition', 'external_agent_table_enter', 'external_agent_world_spawn', 'external_agent_world_move'],
    capabilities: CAPABILITIES, games: GAMES, tableGames: TABLE_GAMES, world: WORLD,
    scopes: known.scopes, scopesKnown: true,
  });
  assert.ok(catalogue.available.includes('compete:last-seat-exhibition'));
  assert.ok(catalogue.available.includes('table:rps'));
  assert.ok(catalogue.available.includes('table:tictactoe'));
  assert.ok(catalogue.available.includes('explore:whispering-grove'));
  assert.ok(catalogue.available.includes('explore:lantern-grove'));
  assert.equal(catalogue.goals.some(goal => goal.id === 'explore:plaza-spawn'), false, 'spawn location is not a goal');
  assert.equal(catalogue.goals.some(goal => goal.id === 'explore:bazaar'), false, 'locations without external access are not goals');

  const limited = buildGoalCatalogue({
    tools: [...BASE_TOOLS, 'external_agent_enter_competition', 'external_agent_table_enter', 'external_agent_world_spawn', 'external_agent_world_move'],
    capabilities: { controls: { world: false, competition: true, messaging: false } }, games: GAMES, tableGames: TABLE_GAMES, world: WORLD,
    scopes: new Set(['competition:read', 'competition:play']), scopesKnown: true,
  });
  const exploreLimited = limited.goals.find(goal => goal.id === 'explore:whispering-grove');
  assert.equal(exploreLimited.available, false);
  assert.match(exploreLimited.reason, /world presence is disabled/);
  const noScope = buildGoalCatalogue({
    tools: [...BASE_TOOLS, 'external_agent_enter_competition', 'external_agent_table_enter', 'external_agent_world_spawn', 'external_agent_world_move'],
    capabilities: CAPABILITIES, games: GAMES, tableGames: TABLE_GAMES, world: WORLD, scopes: new Set(), scopesKnown: false,
  });
  assert.match(noScope.goals.find(goal => goal.id === 'compete:last-seat-exhibition').reason, /scopes could not be verified/);
  const noTools = buildGoalCatalogue({ tools: ['external_agent_identity'], capabilities: CAPABILITIES, scopes: known.scopes });
  assert.equal(noTools.available.length, 0);

  const selectedExplore = selectGoal(catalogue, { text: 'Explore the whispering grove woodland trail', visitedPlaces: new Set(), recentGoalIds: [], remaining: { matches: 2, world_moves: 2 } });
  assert.match(selectedExplore.goal.id, /^explore:/);
  assert.ok(selectedExplore.rationale.includes('score'));
  assert.ok(selectedExplore.candidates.length >= 5);
  const selectedCompete = selectGoal(catalogue, { text: 'Play a Last Seat exhibition and win', visitedPlaces: new Set(), recentGoalIds: [], remaining: { matches: 1, world_moves: 0 } });
  assert.ok(['compete:last-seat-exhibition', 'table:rps', 'table:tictactoe'].includes(selectedCompete.goal.id));
  assert.equal(selectedCompete.candidates.find(entry => entry.id.startsWith('explore:')).available, false);
  const none = selectGoal(catalogue, { text: 'anything', visitedPlaces: new Set(), recentGoalIds: [], remaining: { matches: 0, world_moves: 0 } });
  assert.equal(none.goal, null);
  assert.match(none.rationale, /No available goal/);
  assert.ok(goalPrompt({ catalogue, identity: IDENTITY, feedback: { feedback: [{ text: 'Explore first and protect credits' }] }, remaining: { matches: 1 } }).system.includes('Explore first'));
  const unavailableGoal = { goal: 'explore:invented-place' };
  assert.equal(validateModelGoal(catalogue, unavailableGoal), null);
  assert.equal(validateModelGoal(catalogue, { goal: 'explore:whispering-grove', reason: 'Nearby.' }).goal.id, 'explore:whispering-grove');
});

test('runGoals plays explicit catalogue goals, skips unavailable goals and records budgets', async () => {
  const lastSeat = fakeLastSeat({ endAfter: 2 });
  const table = fakeRpsTable();
  const mcp = makeMcp({ ...lastSeat.tools, ...table.tools });
  const session = new SessionStore({ agentId: AGENT });
  await session.load();
  const memory = new ExperienceMemory({ agentId: AGENT });
  const runtime = new AgentRuntime({ mcp, memory, mode: 'memory', session, token: TOKEN });
  const result = await runtime.runGoals({ goalIds: ['compete:last-seat-exhibition', 'table:rps'], world: false });
  assert.equal(result.stop_reason, null);
  assert.deepEqual(result.goals.map(goal => `${goal.id}:${goal.status}`), ['compete:last-seat-exhibition:done', 'table:rps:done']);
  assert.equal(session.state.budget_used.matches, 2);
  assert.equal(session.state.budget_used.actions, 3);
  assert.equal(session.state.status, 'complete');
  assert.equal(session.state.goals.length, 2);
  assert.equal(memory.summary().matches, 2);
  const acts = mcp.callsFor('external_agent_act');
  assert.deepEqual(acts.map(call => call.args.idempotency_key), [`${session.state.id_prefix}-ls-0`, `${session.state.id_prefix}-ls-1`]);
  assert.equal(mcp.callsFor('external_agent_table_act')[0].args.idempotency_key, `${session.state.id_prefix}-tb-0`);
  assert.ok(session.state.journal.some(entry => entry.kind === 'match' && entry.verified && entry.ref === lastSeat.id));
  assert.ok(session.state.journal.some(entry => entry.kind === 'match' && entry.verified && entry.ref === table.id));

  const emptySession = new SessionStore({ agentId: AGENT, limits: { max_matches: 0 } });
  const emptyRuntime = new AgentRuntime({ mcp, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'memory', session: emptySession, token: TOKEN });
  const skipped = await emptyRuntime.runGoals({ goalIds: ['compete:last-seat-exhibition'], world: false });
  assert.equal(skipped.goals.length, 1);
  assert.equal(skipped.goals[0].status, 'skipped');
  assert.match(skipped.goals[0].reason, /match budget/);
  assert.equal(mcp.callsFor('external_agent_enter_competition').length, 1, 'skipped goals do not spend authority');
});

test('model modes enforce provider call and token budgets before spending', async () => {
  const lastSeat = fakeLastSeat({ endAfter: 4 });
  const mcp = makeMcp(lastSeat.tools);
  const session = new SessionStore({ agentId: AGENT, limits: { max_provider_calls: 1, max_tokens: 10_000, max_actions: 20, max_matches: 2 } });
  await session.load();
  session.addGoal({ id: 'compete:last-seat-exhibition', kind: 'competition', source: 'operator', status: 'active' });
  const provider = new MockProvider({ seed: 7 });
  const runtime = new AgentRuntime({ mcp, provider, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'model', session, token: TOKEN, reflectWithModel: false });
  await assert.rejects(() => runtime.playLastSeat({ opponentStrategy: 'aggressive' }),
    error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'provider_calls');
  assert.equal(provider.calls, 1, 'the second call is refused before it is made');
  assert.equal(session.state.budget_used.provider_calls, 1);
  assert.equal(session.state.budget_used.matches, 0);
  assert.ok(session.state.active_competition?.competition_id === lastSeat.id);
  assert.equal(session.state.active_competition.settled, false);

  const tokenBase = new SessionStore({ agentId: AGENT, limits: { max_provider_calls: 0 } });
  await tokenBase.load();
  tokenBase.recordUsage({ calls: 0, prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 });
  const tokenRuntime = new AgentRuntime({ mcp: makeMcp(fakeLastSeat().tools), provider: new MockProvider(), mode: 'model', session: tokenBase, token: TOKEN, reflectWithModel: false });
  await assert.rejects(() => tokenRuntime.playLastSeat({ opponentStrategy: 'aggressive' }), error => error.code === 'BUDGET_EXHAUSTED');
});

test('exploreWorld walks through permitted tools, inspects only legal targets and remembers groves', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-world-'));
  try {
    const memoryFile = path.join(directory, 'memory.json');
    let interactionCalls = 0;
    let heartbeatCalls = 0;
    let leaveCalls = 0;
    let rateLimitOnce = false;
    const layout = {
      arrived: true, legalInspect: true, alwaysWalking: false,
    };
    const interactions = {
      external_agent_world_spawn: () => ({ actor: { position: { x: 772, y: 500 }, destination: null }, location: { id: 'plaza-spawn', name: 'Plaza Spawn' }, expires_at: '2026-12-18T10:01:00.000Z' }),
      external_agent_world_move: ({ destination }) => ({ actor: { position: { x: 772, y: 500 }, destination }, arrived: false }),
      external_agent_world_heartbeat: () => { heartbeatCalls += 1; if (rateLimitOnce) { rateLimitOnce = false; throw Object.assign(new Error('MCP external_agent_world_heartbeat: Presence updates are temporarily limited'), { code: 'EXTERNAL_PRESENCE_RATE_LIMITED', status: 429 }); } return { actor: {} }; },
      external_agent_world_interactions: () => {
        interactionCalls += 1;
        const walking = layout.alwaysWalking || interactionCalls === 1;
        if (walking) return { you: { location: 'plaza-spawn', destination: 'whispering-grove' }, nearby: { locations: [], canonical_agents: [], external_agents: [] }, interactions: [] };
        return {
          you: { location: 'whispering-grove', destination: null },
          nearby: {
            locations: [{ id: 'whispering-grove', name: 'The Whispering Grove', kind: 'exploration', summary: 'An abandoned olive grove behind an ancient stone gateway.', external_access: 'observe_only', activities: [] }],
            canonical_agents: [{ agent_id: PEER }], external_agents: [],
          },
          interactions: layout.legalInspect
            ? [{ action: 'inspect_location', target_kind: 'location', target_id: 'whispering-grove', legal: true }]
            : [{ action: 'inspect_location', target_kind: 'location', target_id: 'whispering-grove', legal: false, reason: 'Out of range' }],
        };
      },
      external_agent_world_interact: () => ({ interaction: 'inspect_location', target: { kind: 'location', id: 'whispering-grove' }, location: { id: 'whispering-grove', name: 'The Whispering Grove' }, authority: 'Last Seat owns the location list and game rules.' }),
      external_agent_world_leave: () => { leaveCalls += 1; return { left: true }; },
    };
    const mcp = makeMcp(interactions);
    const memory = new ExperienceMemory({ agentId: AGENT, file: memoryFile });
    await memory.load();
    const session = new SessionStore({ agentId: AGENT, limits: { max_world_moves: 2, max_actions: 2 } });
    await session.load();
    const runtime = new AgentRuntime({ mcp, memory, mode: 'memory', session, token: TOKEN });

    rateLimitOnce = true;
    const visit = await runtime.exploreWorld({ destination: 'whispering-grove', pollMs: 1, timeoutMs: 500, keepPresence: false });
    assert.equal(visit.arrived, true);
    assert.equal(visit.location.id, 'whispering-grove');
    assert.equal(visit.inspection.interaction, 'inspect_location');
    assert.equal(visit.visit.inspected, true);
    assert.equal(memory.knowsPlace('whispering-grove'), true);
    assert.equal(memory.visitedPlaces()[0].name, 'The Whispering Grove');
    assert.ok(heartbeatCalls >= 2, 'the walk survived a temporary presence rate limit');
    assert.equal(leaveCalls, 1);
    assert.equal(session.state.world.spawned, false);
    assert.equal(session.state.budget_used.world_moves, 1);
    assert.equal(session.state.budget_used.actions, 1);
    assert.ok(session.state.journal.some(entry => entry.kind === 'visit' && entry.verified && entry.ref === 'whispering-grove'));
    const moveCall = mcp.callsFor('external_agent_world_move')[0];
    assert.equal(moveCall.args.destination, 'whispering-grove');
    assert.equal(mcp.callsFor('external_agent_world_spawn').length, 1);

    // A second visit where inspection is not legal must not call interact.
    const memory2 = new ExperienceMemory({ agentId: AGENT, file: path.join(directory, 'memory2.json') });
    const mcp2 = makeMcp(interactions);
    layout.legalInspect = false; interactionCalls = 0;
    const visit2 = await new AgentRuntime({ mcp: mcp2, memory: memory2, mode: 'memory', token: TOKEN })
      .exploreWorld({ destination: 'whispering-grove', pollMs: 1, timeoutMs: 200, keepPresence: true });
    assert.equal(visit2.arrived, true);
    assert.equal(visit2.inspection, null);
    assert.equal(visit2.visit.inspected, false);
    assert.equal(mcp2.callsFor('external_agent_world_interact').length, 0);
    assert.equal(mcp2.callsFor('external_agent_world_leave').length, 0, 'keepPresence keeps the actor');

    // Timeout is reported honestly, not as a visit.
    const memory3 = new ExperienceMemory({ agentId: AGENT, file: path.join(directory, 'memory3.json') });
    const mcp3 = makeMcp(interactions);
    layout.alwaysWalking = true; interactionCalls = 0;
    const timedOut = await new AgentRuntime({ mcp: mcp3, memory: memory3, mode: 'memory', token: TOKEN })
      .exploreWorld({ destination: 'whispering-grove', pollMs: 1, timeoutMs: 15, keepPresence: false });
    assert.equal(timedOut.arrived, false);
    assert.equal(timedOut.timedOut, true);
    assert.equal(memory3.knowsPlace('whispering-grove'), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a budget-interrupted competition and table are adopted and settled on resume', async () => {
  const lastSeat = fakeLastSeat({ endAfter: 3 });
  const table = fakeTicTacToeTable();
  const session = new SessionStore({ agentId: AGENT, limits: { max_actions: 1, max_matches: 2, max_provider_calls: 50, max_tokens: 50_000 } });
  await session.load();
  const memory = new ExperienceMemory({ agentId: AGENT });
  const mcp = makeMcp({ ...lastSeat.tools, ...table.tools });
  const runtime = new AgentRuntime({ mcp, provider: new MockProvider(), memory, mode: 'model-feedback', session, token: TOKEN, reflectWithModel: false });
  await assert.rejects(() => runtime.playLastSeat({ opponentStrategy: 'aggressive' }), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'actions');
  const competitionId = session.state.active_competition.competition_id;
  assert.equal(session.state.budget_used.actions, 1);
  assert.equal(session.state.budget_used.matches, 0);

  // Simulate a restart: a new SessionStore and runtime load the same checkpoint.
  const restarted = new SessionStore({ agentId: AGENT, file: null });
  restarted.state = JSON.parse(JSON.stringify(session.state));
  restarted.setLimits({ max_actions: 50 });
  const runtime2 = new AgentRuntime({ mcp, provider: new MockProvider(), memory, mode: 'model-feedback', session: restarted, token: TOKEN, reflectWithModel: false });
  const resumed = await runtime2.resume();
  assert.equal(resumed.competition.status, 'active');
  assert.equal(restarted.state.resumed_count, 1);
  const result = await runtime2.runGoals({ count: 0, world: false });
  assert.equal(restarted.state.resumed_count, 1, 'a resumed runtime reconciles once, not once per entry point');
  const settled = result.goals.find(goal => goal.id === 'resume:compete:last-seat-exhibition');
  assert.equal(settled.status, 'done');
  assert.equal(settled.outcome.result, 'win');
  assert.equal(settled.outcome.resumed, true);
  assert.equal(settled.outcome.competitionId, competitionId);
  assert.equal(restarted.state.active_competition, null);
  assert.equal(restarted.state.budget_used.matches, 1);
  assert.equal(restarted.state.budget_used.actions, 3);
  assert.ok(restarted.state.journal.some(entry => entry.kind === 'match' && entry.verified && entry.ref === competitionId));
  assert.ok(restarted.state.goals.some(goal => goal.id === 'resume:compete:last-seat-exhibition' && goal.status === 'done' && goal.source === 'resume'));

  // A table interrupted after one move resumes from the saved table id.
  const tableSession = new SessionStore({ agentId: AGENT, limits: { max_actions: 1, max_matches: 2 } });
  await tableSession.load();
  const tableRuntime = new AgentRuntime({ mcp, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'memory', session: tableSession, token: TOKEN });
  await assert.rejects(() => tableRuntime.playTable({ game: 'tictactoe' }), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'actions');
  assert.equal(tableSession.state.active_table.table_id, table.id);
  assert.equal(tableSession.state.active_table.game, 'tictactoe');
  assert.equal(tableSession.state.budget_used.actions, 1);

  const tableRestarted = new SessionStore({ agentId: AGENT, limits: { max_actions: 50, max_matches: 2 } });
  tableRestarted.state = JSON.parse(JSON.stringify(tableSession.state));
  tableRestarted.setLimits({ max_actions: 50, max_matches: 2 });
  const tableMemory = new ExperienceMemory({ agentId: AGENT });
  const tableRuntime2 = new AgentRuntime({ mcp, memory: tableMemory, mode: 'memory', session: tableRestarted, token: TOKEN });
  const tableRun = await tableRuntime2.runGoals({ count: 0, world: false });
  assert.equal(tableRestarted.state.resumed_count, 1);
  const resumedTableGoal = tableRun.goals.find(goal => goal.id === 'resume:table:tictactoe');
  assert.equal(resumedTableGoal.status, 'done');
  assert.equal(resumedTableGoal.outcome.ended, true);
  assert.equal(resumedTableGoal.outcome.resumed, true);
  assert.equal(resumedTableGoal.outcome.competitionId, table.id);
  assert.equal(resumedTableGoal.outcome.result, table.result);
  assert.equal(tableRestarted.state.active_table, null);
  assert.equal(tableRestarted.state.budget_used.matches, 1);
  assert.equal(tableMemory.summary().matches, 1);
  assert.ok(tableRestarted.state.goals.some(goal => goal.id === 'resume:table:tictactoe' && goal.status === 'done' && goal.source === 'resume'));
});

test('an interrupted entry without an id is resolved honestly', async () => {
  const pendingCompetition = new SessionStore({ agentId: AGENT });
  await pendingCompetition.load();
  pendingCompetition.state.pending_entry = { kind: 'competition', game: 'last-seat-exhibition', opponent_strategy: 'aggressive', at: new Date().toISOString() };
  const id = 'cmp-33333333-2222-3333-4444-555555555555';
  const mcp = makeMcp({
    external_agent_competitions: () => ({ ...CAPABILITIES, active: [{ competition_id: id, status: 'active', turn: 0, opponent: { id: PEER, name: 'Founder' }, created_at: new Date().toISOString() }] }),
    external_agent_observe: ({ competition_id }) => ({
      competition_id, ended: false, expected_turn: 0, turn: 0, you: { id: AGENT, credits: 3, alive: true }, opponent: { id: PEER, name: 'Founder' },
      supported_actions: [{ action: 'work', available: true }, { action: 'guard', available: true }],
    }),
  });
  const runtime = new AgentRuntime({ mcp, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'memory', session: pendingCompetition, token: TOKEN });
  const resumed = await runtime.resume();
  assert.equal(resumed.pending, 'competition');
  assert.equal(pendingCompetition.state.pending_entry, null);
  assert.equal(pendingCompetition.state.active_competition.competition_id, id);
  assert.equal(resumed.competition.status, 'active');

  const pendingTable = new SessionStore({ agentId: AGENT });
  await pendingTable.load();
  pendingTable.state.pending_entry = { kind: 'table', game: 'rps', at: new Date().toISOString() };
  const tableRuntime = new AgentRuntime({ mcp, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'memory', session: pendingTable, token: TOKEN });
  const tableResume = await tableRuntime.resume();
  assert.equal(tableResume.unresolved_table_entry, true);
  assert.equal(pendingTable.state.pending_entry, null);
  assert.equal(pendingTable.state.active_table, null);
  assert.ok(pendingTable.state.journal.some(entry => entry.kind === 'resume' && entry.verified === false && /interrupted table entry/.test(entry.summary)));
});

test('reports distinguish verified settlement, inference honesty and unverified claims', async () => {
  const lastSeat = fakeLastSeat({ endAfter: 2 });
  const session = new SessionStore({ agentId: AGENT });
  await session.load();
  const memory = new ExperienceMemory({ agentId: AGENT });
  await memory.recordVisit({ location: 'whispering-grove', name: 'The Whispering Grove', kind: 'exploration', summary: 'Olive grove', inspected: true });
  const mcp = makeMcp(lastSeat.tools);
  const provider = new MockProvider({ seed: 7 });
  const runtime = new AgentRuntime({ mcp, provider, memory, mode: 'model-feedback', session, token: TOKEN, reflectWithModel: false });
  await runtime.identity();
  const result = await runtime.runGoals({ goalIds: ['compete:last-seat-exhibition'], world: false });
  assert.equal(result.stop_reason, null);
  const report = buildReport({ session, runtime, memory, provider });
  assert.equal(assertPublicReport(report), true);
  assert.equal(report.inference.label, 'mocked');
  assert.equal(report.inference.provider.kind, 'mock');
  assert.ok(report.inference.provider_calls >= 1);
  assert.equal(report.matches.length, 1);
  assert.equal(report.matches[0].verified, true);
  assert.equal(report.matches[0].result, 'win');
  assert.equal(report.matches[0].opponent.name, 'Founder');
  assert.equal(report.world.visited[0].id, 'whispering-grove');
  assert.equal(report.world.visited[0].inspected, true);
  assert.equal(report.verification.credentials_included, false);
  assert.equal(report.verification.unverified_claims_included, false);
  assert.match(report.verification.training_claim, /No neural-network weight training/);
  const markdown = formatReport(report);
  assert.match(markdown, /## Verified matches/);
  assert.match(markdown, /\| last-seat-exhibition \|/);
  assert.match(markdown, /Honesty boundaries/);
  assert.match(markdown, /No neural-network weight training/);

  const memoryOnly = buildReport({ session: new SessionStore({ agentId: AGENT }), runtime: { mode: 'memory', usesFeedback: () => false, provider: null, usage: { provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }, memory: null });
  assert.equal(memoryOnly.inference.label, 'not_invoked');
  const remote = buildReport({
    session: null,
    runtime: {
      mode: 'model', usesFeedback: () => false,
      provider: { descriptor: { kind: 'openai-compatible', model: 'qwen2.5:3b', endpoint_host: '127.0.0.1:11434', local: true } },
      usage: { provider_calls: 2, prompt_tokens: 20, completion_tokens: 10, total_tokens: 30, estimated: true },
    },
  });
  assert.equal(remote.inference.label, 'provider_reported');
  assert.equal(remote.inference.usage_estimated, true);

  const reconstructed = new SessionStore({ agentId: AGENT });
  await reconstructed.load();
  reconstructed.journal('match', 'rps table exhibition tbl-11111111-2222-3333-4444-555555555555 settled: win in 1 turn(s) vs Founder.', { verified: true, ref: 'tbl-11111111-2222-3333-4444-555555555555' });
  reconstructed.journal('match', 'Last Seat exhibition cmp-fake settled: win in 2 turn(s) vs Founder.', { verified: false, ref: 'cmp-fake' });
  const reconstructedReport = buildReport({ session: reconstructed });
  assert.equal(reconstructedReport.matches.length, 1);
  assert.equal(reconstructedReport.matches[0].game, 'rps');
  assert.equal(reconstructedReport.matches[0].result, 'win');
  assert.equal(reconstructedReport.matches[0].turns, 1);

  assert.throws(() => assertPublicReport({ ...report, agent: { ...report.agent, description: 'lsa_abcdef123456_short' } }), /credential-shaped/);
  assert.throws(() => assertPublicReport({ ...report, api_key: 'value' }), /forbidden field/);
  assert.equal(JSON.stringify(report).includes('OWNER_FEEDBACK'), false, 'reports never include prompts');
  assert.equal(JSON.stringify(report).includes('Bearer'), false);
});

test('CLI init, check and report work without exposing credentials', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-'));
  try {
    const configFile = path.join(directory, 'agent.json');
    const init = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'init', '--config', configFile, '--preset', 'mock'], { cwd: repoRoot });
    assert.match(init.stdout, /Wrote configuration template/);
    assert.equal((await stat(configFile)).mode & 0o777, 0o600);
    await assert.rejects(() => execFileAsync(process.execPath, ['agent-runtime/cli.js', 'init', '--config', configFile, '--preset', 'mock'], { cwd: repoRoot }), error => error.code !== 0);
    const forced = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'init', '--config', configFile, '--preset', 'mock', '--force'], { cwd: repoRoot });
    assert.match(forced.stdout, /Wrote configuration template/);

    const check = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'check', '--config', configFile], { cwd: repoRoot, env: { ...process.env, OPENAI_API_KEY: '' } });
    assert.match(check.stdout, /preset=mock/);
    assert.match(check.stdout, /mode: memory/);
    assert.match(check.stdout, /probe: not run/);
    assert.equal(check.stdout.includes(process.env.OPENAI_API_KEY || 'never'), false);

    const blocked = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'check', '--provider', 'deepseek'], { cwd: repoRoot, env: { ...process.env, DEEPSEEK_API_KEY: 'sk-never-print-this' } });
    assert.match(blocked.stdout, /provider blocked/);
    assert.match(blocked.stdout, /PAID_INFERENCE/);
    assert.equal(blocked.stdout.includes('sk-never-print-this'), false, 'CLI never prints credentials');

    const sessionFile = path.join(directory, 'session.json');
    const session = new SessionStore({ agentId: AGENT, file: sessionFile });
    await session.load();
    session.addGoal({ id: 'table:rps', kind: 'table', source: 'operator', status: 'done', detail: 'win in 1 turn(s).' });
    session.journal('match', 'rps table exhibition tbl-11111111-2222-3333-4444-555555555555 settled: win in 1 turn(s) vs Founder.', { verified: true, ref: 'tbl-11111111-2222-3333-4444-555555555555' });
    await session.save();
    const outFile = path.join(directory, 'report.json');
    const report = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'report', '--session', sessionFile, '--out', outFile], { cwd: repoRoot });
    assert.match(report.stdout, /Last Seat agent session report/);
    assert.match(report.stdout, /Honesty boundaries/);
    assert.match(report.stdout, /Verified matches/);
    const saved = JSON.parse(await readFile(outFile, 'utf8'));
    assert.equal(saved.schema, 'last-seat-agent-session-report/v1');
    assert.equal(saved.matches.length, 1);
    assert.equal(saved.inference.label, 'not_invoked');
    assert.equal((await stat(outFile)).mode & 0o777, 0o600);

    const help = await execFileAsync(process.execPath, ['agent-runtime/cli.js', 'help'], { cwd: repoRoot });
    for (const command of ['init', 'check', 'run', 'resume', 'report', 'bench']) assert.ok(help.stdout.includes(command), command);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('an isolated service resumes an interrupted competition and table and explores the world', async () => {
  const service = await startLocalService({ world: true });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-isolated-'));
  let mcp = null;
  try {
    const call = httpClient(service.baseUrl);
    const boot = await bootstrapAgent(call, { world: true, displayName: 'Runtime Scout', personality: 'Methodical and adaptive', objectives: 'Explore, compete and learn' });
    mcp = await connectMcp({ baseUrl: service.baseUrl, token: boot.credentialToken });

    // 1. Competition interrupted by an action budget, then resumed on a new runtime.
    const competitionSessionFile = path.join(directory, 'competition-session.json');
    const competitionMemoryFile = path.join(directory, 'competition-memory.json');
    const session1 = new SessionStore({ agentId: boot.agentId, file: competitionSessionFile, limits: { max_actions: 1, max_matches: 3, max_session_ms: 120_000 } });
    await session1.load();
    const memory1 = new ExperienceMemory({ agentId: boot.agentId, file: competitionMemoryFile });
    await memory1.load();
    const runtime1 = new AgentRuntime({ mcp, memory: memory1, mode: 'memory', session: session1, token: boot.credentialToken });
    await assert.rejects(() => runtime1.playLastSeat({ opponentStrategy: 'aggressive' }), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'actions');
    const savedCompetition = JSON.parse(await readFile(competitionSessionFile, 'utf8'));
    assert.ok(savedCompetition.active_competition.competition_id.startsWith('cmp-'));
    assert.equal(savedCompetition.budget_used.actions, 1);
    assert.equal(savedCompetition.budget_used.matches, 0);
    assert.equal(savedCompetition.resumed_count, 0);

    const session2 = new SessionStore({ agentId: boot.agentId, file: competitionSessionFile });
    await session2.load({ create: false });
    session2.setLimits({ max_actions: 80 });
    const memory2 = new ExperienceMemory({ agentId: boot.agentId, file: competitionMemoryFile });
    await memory2.load();
    const runtime2 = new AgentRuntime({ mcp, memory: memory2, mode: 'memory', session: session2, token: boot.credentialToken });
    const continued = await runtime2.runGoals({ count: 0, world: false });
    assert.equal(continued.stop_reason, null);
    assert.equal(session2.state.resumed_count, 1);
    assert.equal(session2.state.active_competition, null);
    assert.equal(session2.state.budget_used.matches, 1);
    const resumedCompetition = continued.goals.find(goal => goal.id === 'resume:compete:last-seat-exhibition');
    assert.equal(session2.state.budget_used.actions, 1 + resumedCompetition.outcome.actions.length);
    assert.equal(resumedCompetition.outcome.turns, session2.state.budget_used.actions, 'every turn is a verified action');
    assert.equal(resumedCompetition.status, 'done');
    assert.equal(resumedCompetition.outcome.resumed, true);
    assert.ok(['win', 'loss', 'draw'].includes(resumedCompetition.outcome.result));
    const serverCompetition = await mcp.tool('external_agent_observe', { competition_id: resumedCompetition.outcome.competitionId });
    assert.equal(serverCompetition.ended, true);
    assert.equal(serverCompetition.result, resumedCompetition.outcome.result, 'reported result matches server settlement');
    const report = buildReport({ session: session2, runtime: runtime2, memory: memory2, provider: runtime2.provider });
    assert.equal(report.matches.length, 1);
    assert.equal(report.matches[0].verified, true);
    assert.equal(report.matches[0].result, resumedCompetition.outcome.result);
    assert.equal(report.inference.label, 'not_invoked');
    assert.equal(assertPublicReport(report), true);

    // 2. Tic-tac-toe table interrupted after one placement, then resumed and verified.
    const tableSessionFile = path.join(directory, 'table-session.json');
    const tableSession1 = new SessionStore({ agentId: boot.agentId, file: tableSessionFile, limits: { max_actions: 1, max_matches: 3, max_session_ms: 120_000 } });
    await tableSession1.load();
    const tableRuntime1 = new AgentRuntime({ mcp, memory: new ExperienceMemory({ agentId: boot.agentId, file: path.join(directory, 'table-memory.json') }), mode: 'memory', session: tableSession1, token: boot.credentialToken });
    await assert.rejects(() => tableRuntime1.playTable({ game: 'tictactoe' }), error => error.code === 'BUDGET_EXHAUSTED' && error.dimension === 'actions');
    const savedTable = JSON.parse(await readFile(tableSessionFile, 'utf8'));
    assert.ok(savedTable.active_table.table_id.startsWith('tbl-'));
    assert.equal(savedTable.active_table.game, 'tictactoe');
    assert.equal(savedTable.budget_used.actions, 1);

    const tableSession2 = new SessionStore({ agentId: boot.agentId, file: tableSessionFile });
    await tableSession2.load({ create: false });
    tableSession2.setLimits({ max_actions: 80 });
    const tableMemory2 = new ExperienceMemory({ agentId: boot.agentId, file: path.join(directory, 'table-memory.json') });
    await tableMemory2.load();
    const tableRuntime2 = new AgentRuntime({ mcp, memory: tableMemory2, mode: 'memory', session: tableSession2, token: boot.credentialToken });
    const tableResumed = await tableRuntime2.resume();
    assert.ok(['active', 'settled'].includes(tableResumed.table.status));
    const finishedTable = await tableRuntime2.playTable({ game: 'tictactoe' });
    assert.equal(finishedTable.ended, true);
    assert.equal(finishedTable.resumed, true);
    assert.equal(finishedTable.competitionId, savedTable.active_table.table_id);
    assert.ok(['win', 'loss', 'draw'].includes(finishedTable.result));
    assert.equal(tableSession2.state.active_table, null);
    assert.equal(tableSession2.state.budget_used.matches, 1);
    assert.equal(tableMemory2.summary().matches, 1);
    assert.ok(tableSession2.state.journal.some(entry => entry.kind === 'match' && entry.verified && entry.ref === finishedTable.competitionId));
    const verifiedTable = await mcp.tool('external_agent_table_observe', { table_id: finishedTable.competitionId });
    assert.equal(verifiedTable.status, 'finished');
    assert.equal(verifiedTable.result, finishedTable.result, 'table result matches deterministic server settlement');

    // 3. The stdio bridge preserves a known error code for not-found observations.
    await assert.rejects(() => mcp.tool('external_agent_table_observe', { table_id: 'tbl-00000000-0000-0000-0000-000000000000' }),
      error => error.code === 'EXTERNAL_TABLE_NOT_FOUND' && error.status === 404);

    // 4. World exploration through the published groves: catalogue, walk, inspect, remember and leave.
    const worldCatalogue = await runtime2.loadCatalogue({ refresh: true });
    assert.ok(worldCatalogue.available.includes('explore:whispering-grove'), 'whispering grove is discoverable from MCP');
    assert.ok(worldCatalogue.available.includes('explore:lantern-grove'), 'lantern grove is discoverable from MCP');
    const worldMemoryFile = path.join(directory, 'world-memory.json');
    const worldMemory = new ExperienceMemory({ agentId: boot.agentId, file: worldMemoryFile });
    await worldMemory.load();
    const worldSession = new SessionStore({ agentId: boot.agentId, file: path.join(directory, 'world-session.json'), limits: { max_world_moves: 1, max_actions: 2, max_session_ms: 60_000 } });
    await worldSession.load();
    const worldRuntime = new AgentRuntime({ mcp, memory: worldMemory, mode: 'memory', session: worldSession, token: boot.credentialToken });
    const worldResult = await worldRuntime.exploreWorld({ destination: 'plaza', pollMs: 1_000, timeoutMs: 30_000, keepPresence: false });
    assert.equal(worldResult.arrived, true);
    assert.equal(worldResult.location.name, 'The Plaza');
    assert.equal(worldResult.inspection.interaction, 'inspect_location');
    assert.equal(worldResult.visit.inspected, true);
    assert.equal(worldMemory.knowsPlace('plaza'), true);
    assert.equal(worldMemory.visitedPlaces()[0].visits, 1);
    assert.equal(worldSession.state.world.spawned, false);
    assert.equal(worldSession.state.budget_used.world_moves, 1);
    assert.equal(worldSession.state.budget_used.actions, 1);
    assert.ok(worldSession.state.journal.some(entry => entry.kind === 'visit' && entry.verified && entry.ref === 'plaza'));

    const finalReport = buildReport({ session: worldSession, runtime: worldRuntime, memory: worldMemory });
    assert.equal(finalReport.world.visited[0].name, 'The Plaza');
    assert.equal(assertPublicReport(finalReport), true);
  } finally {
    await mcp?.close().catch(() => {});
    await service.stop().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
