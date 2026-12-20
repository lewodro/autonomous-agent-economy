import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProvider, MockProvider, OpenAICompatibleProvider, providerSettings, publicProviderDescriptor, validateProviderUrl } from '../agent-runtime/provider.js';
import { ExperienceMemory } from '../agent-runtime/memory.js';
import { actionDiversity, chooseAdaptive, chooseDeterministic, legalChoices } from '../agent-runtime/policy.js';
import { AgentRuntime } from '../agent-runtime/loop.js';
import { formatMarkdown, summarizeEpisodes } from '../agent-runtime/bench.js';

const AGENT = 'ext-aaaaaaaaaaaa';
const PEER = 'agent-1';
const competitionView = (overrides = {}) => ({
  competition_id: 'cmp-11111111-2222-3333-4444-555555555555',
  ended: false, expected_turn: 0, turn: 0,
  you: { id: AGENT, credits: 3, alive: true },
  opponent: { id: PEER, name: 'Founder' },
  observation: { turn: 1, agents: [{ id: AGENT, credits: 3, alive: true }, { id: PEER, credits: 2, alive: true }] },
  supported_actions: [
    { action: 'work', available: true },
    { action: 'guard', available: true },
    { action: 'challenge', available: true, requires_target: true, legal_targets: [PEER] },
    { action: 'cooperate', available: true, requires_target: true, legal_targets: [PEER] },
  ],
  ...overrides,
});

function scriptedMcp(views = [competitionView()]) {
  const calls = [];
  let observes = 0;
  return {
    calls,
    async tool(name, args = {}) {
      calls.push({ name, args });
      if (name === 'external_agent_identity') return { id: AGENT, label: 'AGENT #Runtime Scout', display_name: 'Runtime Scout', personality: 'Methodical', objectives: 'Learn', appearance: { id: 'archivist' }, runtime: { runtime: 'opencode', model: 'local-model' } };
      if (name === 'external_agent_feedback') return { feedback: [{ id: 'fb-11111111-1111-1111-1111-111111111111', text: 'Protect earlier. policy:guard-at-or-below-2' }] };
      if (name === 'external_agent_enter_competition') return { competition_id: views[0].competition_id, view: views[0] };
      if (name === 'external_agent_observe') return views[Math.min(++observes, views.length - 1)];
      if (name === 'external_agent_act') return { ...views.at(-1), ended: true, result: 'win', turn: 1, expected_turn: null };
      if (name === 'external_agent_table_enter') return { table_id: 'tbl-11111111-2222-3333-4444-555555555555' };
      if (name === 'external_agent_table_observe') return { table_id: 'tbl-11111111-2222-3333-4444-555555555555', game: 'rps', expected_turn: 0, opponent: { id: PEER, name: 'Founder' }, opponent_commitment: 'a'.repeat(64), legal_actions: [{ action: 'rock' }, { action: 'paper' }, { action: 'scissors' }] };
      if (name === 'external_agent_table_act') return { table_id: 'tbl-11111111-2222-3333-4444-555555555555', status: 'finished', result: 'win', turn: 1, opponent_move: 'scissors' };
      throw new Error(`Unexpected MCP tool ${name}`);
    },
  };
}

class RecordingProvider {
  constructor(response = '{"action":"work"}') { this.response = response; this.requests = []; this.descriptor = { kind: 'mock', model: 'recording', endpoint_host: 'none', local: true }; }
  async complete(request) {
    this.requests.push(request);
    const text = typeof this.response === 'function' ? this.response(request) : this.response;
    return { text, usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, estimated: true }, model: 'recording', provider: 'mock' };
  }
}

test('provider URLs allow loopback http only and never accept embedded credentials', () => {
  assert.equal(validateProviderUrl('http://127.0.0.1:11434/v1').local, true);
  assert.equal(validateProviderUrl('https://api.example.com/v1').local, false);
  assert.throws(() => validateProviderUrl('http://api.example.com/v1'), /loopback/);
  assert.throws(() => validateProviderUrl('https://user:secret@api.example.com/v1'), /credentials/);
  assert.throws(() => validateProviderUrl('ftp://api.example.com/v1'), /http or https/);
  assert.throws(() => validateProviderUrl('https://api.example.com/v1?key=secret'), /query or fragment/);
});

test('provider settings resolve a local backend without persisting a credential', () => {
  const settings = providerSettings({ AGENT_MODEL_BASE_URL: 'http://127.0.0.1:11434/v1', AGENT_MODEL: 'qwen-local', OPENAI_API_KEY: 'never-read-here' });
  assert.equal(settings.local, true);
  assert.equal(settings.model, 'qwen-local');
  assert.equal(settings.jsonMode, false, 'local backends default to plain JSON prompting');
  assert.equal('OPENAI_API_KEY' in settings, false);
  assert.equal('never-read-here' in settings, false);
});

test('the OpenAI-compatible provider sends a bounded request and reports usage without the key', async () => {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, init });
    return new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: '{"action":"work"}' } }], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }), { status: 200 });
  };
  const settings = providerSettings({ AGENT_MODEL_BASE_URL: 'https://api.example.com/v1', AGENT_MODEL: 'test-model', AGENT_MODEL_API_KEY_ENV: 'TEST_KEY' });
  const provider = new OpenAICompatibleProvider(settings, { fetch, env: { TEST_KEY: 'secret-value' } });
  const result = await provider.complete({ system: 'rules', user: 'observe' });
  assert.equal(result.text, '{"action":"work"}');
  assert.deepEqual(result.usage, { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16, estimated: false });
  assert.equal(requests[0].url, 'https://api.example.com/v1/chat/completions');
  assert.equal(requests[0].init.headers.authorization, 'Bearer secret-value');
  assert.equal(requests[0].init.redirect, 'error');
  const descriptor = JSON.stringify(publicProviderDescriptor(provider));
  assert.equal(descriptor.includes('secret-value'), false);
  assert.equal(descriptor.includes('TEST_KEY'), false);
});

test('a remote provider without a configured credential fails closed', async () => {
  const settings = providerSettings({ AGENT_MODEL_BASE_URL: 'https://api.example.com/v1', AGENT_MODEL_API_KEY_ENV: 'MISSING_KEY' });
  const provider = new OpenAICompatibleProvider(settings, { fetch: async () => { throw new Error('must not be called'); }, env: {} });
  await assert.rejects(() => provider.complete({ system: 's', user: 'u' }), error => error.code === 'PROVIDER_CREDENTIAL_MISSING');
});

test('the mock provider is deterministic, follows the documented directive and writes an honest reflection', async () => {
  const choices = [{ action: 'work' }, { action: 'guard' }, { action: 'challenge', target: PEER }];
  const one = new MockProvider({ seed: 7 }), two = new MockProvider({ seed: 7 });
  const first = await one.complete({ system: 's', user: '{"credits":3}', choices });
  const again = await two.complete({ system: 's', user: '{"credits":3}', choices });
  assert.equal(first.text, again.text, 'same seed and inputs give the same decision');
  const guarded = await new MockProvider({ seed: 7 }).complete({ system: 'policy:guard-at-or-below-2', user: '{"credits":1}', choices });
  assert.equal(JSON.parse(guarded.text).action, 'guard');
  const reflection = await new MockProvider().complete({ purpose: 'reflection', system: 's', user: 'Outcome: loss' });
  assert.match(reflection.text, /guard earlier/);
  assert.equal(reflection.usage.estimated, true);
});

test('experiential memory adapts per opponent, counts repeated mistakes and persists', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-memory-'));
  const file = path.join(directory, 'memory.json');
  try {
    let clock = Date.parse('2026-12-18T10:00:00.000Z');
    const memory = new ExperienceMemory({ agentId: AGENT, file, now: () => clock });
    await memory.record({ game: 'last-seat-exhibition', opponent: { id: PEER, name: 'Founder' }, action: 'challenge', outcome: 'loss', turns: 5, competitionId: 'cmp-11111111-2222-3333-4444-555555555555', credits: 2 });
    clock += 1_000;
    await memory.record({ game: 'last-seat-exhibition', opponent: { id: PEER, name: 'Founder' }, action: 'challenge', outcome: 'loss', turns: 4, competitionId: 'cmp-22222222-2222-3333-4444-555555555555', credits: 2 });
    clock += 1_000;
    await memory.record({ game: 'last-seat-exhibition', opponent: { id: PEER, name: 'Founder' }, action: 'guard', outcome: 'win', turns: 6, competitionId: 'cmp-33333333-2222-3333-4444-555555555555', credits: 1 });
    const hint = memory.hintFor(PEER);
    assert.equal(hint.matches, 3);
    assert.equal(hint.losses, 2);
    assert.equal(hint.actions.challenge.losses, 2);
    assert.equal(memory.repeatedMistakes(), 1, 'the second identical losing choice is a repeated mistake');
    assert.equal(memory.summary().win_rate, 33.3);
    const retrieved = memory.retrieve({ opponentId: PEER, limit: 2 });
    assert.ok(retrieved.experiences.length <= 2);
    assert.ok(retrieved.lessons.length >= 1);
    assert.match(memory.contextForPrompt(retrieved), /Opponent record/);

    const reloaded = new ExperienceMemory({ agentId: AGENT, file, now: () => clock });
    await reloaded.load();
    assert.equal(reloaded.hintFor(PEER).matches, 3, 'adaptation survives a restart');
    assert.equal(reloaded.summary().repeated_mistakes, 1);
    await assert.rejects(() => new ExperienceMemory({ agentId: 'ext-bbbbbbbbbbbb', file }).load(), /different agent/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('memory retrieval and the prompt context are bounded', async () => {
  const memory = new ExperienceMemory({ agentId: AGENT });
  for (let index = 0; index < 60; index++) {
    await memory.record({ game: 'rps', opponent: { id: PEER, name: 'Founder' }, action: ['rock', 'paper', 'scissors'][index % 3], outcome: index % 2 ? 'win' : 'loss', turns: 1 });
  }
  const retrieved = memory.retrieve({ opponentId: PEER, limit: 5 });
  assert.equal(retrieved.experiences.length, 5);
  assert.ok(retrieved.lessons.length <= 5);
  assert.ok(memory.contextForPrompt(retrieved).length <= 1_600);
  assert.ok(memory.state.experiences.length <= 200);
});

test('policies only return legal structured choices and diversity is measured honestly', () => {
  const choices = legalChoices(competitionView());
  assert.ok(choices.some(choice => choice.action === 'challenge' && choice.target === PEER));
  const deterministic = chooseDeterministic(competitionView());
  assert.ok(choices.some(choice => choice.action === deterministic.action));
  const memory = {
    hintFor: () => ({ matches: 3, wins: 0, losses: 3, draws: 0, streak: -3, actions: { challenge: { uses: 3, wins: 0, losses: 3 } }, opponent_moves: {} }),
  };
  const adaptive = chooseAdaptive(competitionView({ you: { id: AGENT, credits: 2, alive: true } }), { memory, feedback: { feedback: [{ id: 'fb-1', text: 'policy:guard-at-or-below-2' }] } });
  assert.equal(adaptive.action, 'guard', 'owner feedback raises the guard threshold');
  const diversity = actionDiversity(['work', 'work', 'guard', 'challenge']);
  assert.deepEqual({ total: diversity.total, distinct: diversity.distinct }, { total: 4, distinct: 3 });
  assert.ok(diversity.normalized > 0 && diversity.normalized <= 1);
  assert.equal(actionDiversity(['work']).normalized, 0);
});

test('the loop plays a full match in every mode and records the outcome', async () => {
  for (const mode of ['deterministic', 'memory', 'model', 'model-feedback']) {
    const mcp = scriptedMcp();
    const provider = mode.startsWith('model') ? new MockProvider({ seed: 7 }) : null;
    const memory = mode === 'deterministic' ? null : new ExperienceMemory({ agentId: AGENT });
    const runtime = new AgentRuntime({ mcp, provider, memory, mode, reflectWithModel: false });
    const episode = await runtime.playLastSeat({ opponentStrategy: 'aggressive' });
    assert.equal(episode.ended, true, mode);
    assert.equal(episode.result, 'win', mode);
    assert.ok(episode.actions.length >= 1, mode);
    if (memory) assert.equal(memory.summary().matches, 1, mode);
    if (mode.startsWith('model')) assert.equal(runtime.usage.provider_calls, 1, mode);
    const acted = mcp.calls.find(call => call.name === 'external_agent_act');
    assert.ok(acted.args.action, 'the submitted action is structured');
  }
});

test('model-feedback includes owner feedback and memory, while model mode excludes them', async () => {
  const memory = new ExperienceMemory({ agentId: AGENT });
  await memory.record({ game: 'last-seat-exhibition', opponent: { id: PEER, name: 'Founder' }, action: 'work', outcome: 'loss', turns: 3 });
  const plain = new RecordingProvider();
  const plainRuntime = new AgentRuntime({ mcp: scriptedMcp(), provider: plain, memory, mode: 'model', reflectWithModel: false });
  await plainRuntime.playLastSeat({ opponentStrategy: 'aggressive' });
  assert.equal(plain.requests.length, 1);
  assert.equal(plain.requests[0].system.includes('OWNER_FEEDBACK'), false);
  assert.equal(plain.requests[0].system.includes('EXPERIENTIAL_MEMORY'), false);

  const taught = new RecordingProvider();
  const taughtRuntime = new AgentRuntime({ mcp: scriptedMcp(), provider: taught, memory, mode: 'model-feedback', reflectWithModel: false });
  await taughtRuntime.playLastSeat({ opponentStrategy: 'aggressive' });
  assert.match(taught.requests[0].system, /OWNER_FEEDBACK/);
  assert.match(taught.requests[0].system, /guard-at-or-below-2/);
  assert.match(taught.requests[0].system, /EXPERIENTIAL_MEMORY/);
});

test('invalid model output is rejected and falls back to a legal action', async () => {
  const provider = new RecordingProvider('this is not JSON');
  const runtime = new AgentRuntime({ mcp: scriptedMcp(), provider, memory: new ExperienceMemory({ agentId: AGENT }), mode: 'model', reflectWithModel: false });
  const episode = await runtime.playLastSeat({ opponentStrategy: 'aggressive' });
  assert.equal(episode.ended, true);
  assert.equal(runtime.usage.invalid_outputs, 1);
  assert.equal(runtime.usage.fallbacks, 1);
});

test('a table exhibition is played through the same loop', async () => {
  const mcp = scriptedMcp();
  const runtime = new AgentRuntime({ mcp, provider: new MockProvider(), memory: new ExperienceMemory({ agentId: AGENT }), mode: 'model', reflectWithModel: false });
  const episode = await runtime.playTable({ game: 'rps' });
  assert.equal(episode.result, 'win');
  assert.equal(runtime.usage.provider_calls, 1);
  const memory = runtime.memory.summary();
  assert.equal(memory.matches, 1);
});

test('benchmark metrics aggregate only what the episodes contain', () => {
  const episodes = [
    { result: 'loss', actions: ['challenge'], turns: 5, inference: { calls: 1, tokens: 20 }, repeated_mistakes: 0, opponent_strategy: 'aggressive' },
    { result: 'loss', actions: ['challenge'], turns: 4, inference: { calls: 2, tokens: 30 }, repeated_mistakes: 1, opponent_strategy: 'aggressive' },
    { result: 'win', actions: ['guard'], turns: 4, inference: { calls: 2, tokens: 25 }, repeated_mistakes: 1, opponent_strategy: 'conservative' },
    { result: 'win', actions: ['work'], turns: 3, inference: { calls: 1, tokens: 15 }, repeated_mistakes: 2, opponent_strategy: 'aggressive' },
  ];
  const summary = summarizeEpisodes(episodes);
  assert.equal(summary.matches, 4);
  assert.equal(summary.win_rate, 50);
  assert.equal(summary.action_diversity.distinct, 3);
  assert.equal(summary.repeated_mistakes, 2);
  assert.deepEqual(summary.inference, { calls: 6, tokens: 90 });
  assert.deepEqual(summary.adaptation, { first_half_win_rate: 0, second_half_win_rate: 100, delta: 100 });
  assert.deepEqual(summary.by_opponent.aggressive, { matches: 3, wins: 1, losses: 2, draws: 0 });
  const markdown = formatMarkdown({ modes: { memory: summary } });
  assert.match(markdown, /\| memory \| 4 \| 50 \| 50 \| 2-2-0/);
});
