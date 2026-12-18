import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry } from '../service/external-agent-registry.js';
import { AgentFeedback, FEEDBACK_VERSION, MAX_FEEDBACK_TEXT } from '../service/agent-feedback.js';

const COMPETITION = 'cmp-11111111-2222-3333-4444-555555555555';

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-feedback-'));
  const registryStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  const feedbackStore = new WorldStore({ directory, rowId: 'agent-feedback', fileName: 'agent-feedback.json' });
  await registryStore.open();
  await feedbackStore.open();
  let clock = Date.parse('2026-12-16T10:00:00.000Z');
  const now = () => clock;
  const advance = ms => { clock += ms; };
  const registry = new ExternalAgentRegistry({ store: registryStore, now });
  await registry.restore();
  const feedback = new AgentFeedback(feedbackStore, { registry, now, logger: { error() {} } });
  await feedback.restore();
  return { directory, registryStore, feedbackStore, registry, feedback, advance };
}

async function ownerWithAgent(registry, name) {
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: name, runtime: { runtime: 'opencode', model: 'local-model' } });
  return { owner, resolved, created };
}

test('an owner can teach its agent and the feedback persists across a restart', async () => {
  const { directory, registryStore, feedbackStore, registry, feedback, advance } = await fixture();
  try {
    const { owner, resolved, created } = await ownerWithAgent(registry, 'Learner');
    const saved = await feedback.add(resolved, created.agent.id, {
      text: 'Guard when credits are low, then challenge a guarded opponent.',
      objectives: 'Survive longer', competition_id: COMPETITION, game_id: 'last-seat-exhibition', match_result: 'loss',
    });
    assert.match(saved.id, /^fb-[a-f0-9-]{36}$/);
    assert.equal(saved.teaching_kind, 'owner_instruction');
    assert.equal(saved.competition_id, COMPETITION);
    assert.equal(saved.match_result, 'loss');
    assert.equal('owner_id' in saved, false, 'the owner view never repeats the internal owner key');

    advance(60_000);
    await feedback.add(resolved, created.agent.id, { text: 'Prefer cooperation with the founder.' });
    const listed = feedback.list(resolved, created.agent.id);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].text, 'Prefer cooperation with the founder.', 'newest first');

    await registryStore.close();
    await feedbackStore.close();
    const reopenedRegistryStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
    const reopenedFeedbackStore = new WorldStore({ directory, rowId: 'agent-feedback', fileName: 'agent-feedback.json' });
    await reopenedRegistryStore.open();
    await reopenedFeedbackStore.open();
    const reopenedRegistry = new ExternalAgentRegistry({ store: reopenedRegistryStore });
    await reopenedRegistry.restore();
    const reopened = new AgentFeedback(reopenedFeedbackStore, { registry: reopenedRegistry });
    await reopened.restore();
    const reopenedOwner = await reopenedRegistry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
    assert.equal(reopened.list(reopenedOwner, created.agent.id).length, 2, 'feedback survives a restart');
    assert.deepEqual(reopened.health().entries, 2);
    await reopenedRegistryStore.close();
    await reopenedFeedbackStore.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('one owner can never read, add or archive feedback for another owner’s agent', async () => {
  const { directory, registryStore, feedbackStore, registry, feedback } = await fixture();
  try {
    const first = await ownerWithAgent(registry, 'First');
    const second = await ownerWithAgent(registry, 'Second');
    const entry = await feedback.add(first.resolved, first.created.agent.id, { text: 'Private instruction for the first agent.' });
    const denied = error => error.code === 'FEEDBACK_OWNERSHIP_REQUIRED' && error.status === 403;
    assert.throws(() => feedback.list(second.resolved, first.created.agent.id), denied);
    await assert.rejects(() => feedback.add(second.resolved, first.created.agent.id, { text: 'Hijacked.' }), denied);
    await assert.rejects(() => feedback.archive(second.resolved, first.created.agent.id, entry.id), denied);
    assert.equal(feedback.forRuntime(second.created.agent).feedback.length, 0, 'the runtime of another agent sees nothing');
    assert.equal(feedback.forRuntime(first.created.agent).feedback.length, 1);
    assert.equal(JSON.stringify(feedback.forRuntime(first.created.agent)).includes(second.created.agent.id), false);
  } finally { await registryStore.close(); await feedbackStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the runtime view is scoped, filterable and never exposes owner or account data', async () => {
  const { directory, registryStore, feedbackStore, registry, feedback, advance } = await fixture();
  try {
    const { resolved, created } = await ownerWithAgent(registry, 'Scout');
    const first = await feedback.add(resolved, created.agent.id, { text: 'Open with work.', competition_id: COMPETITION, match_result: 'win' });
    advance(1_000);
    await feedback.add(resolved, created.agent.id, { text: 'Then guard.', game_id: 'last-seat-exhibition' });
    advance(1_000);
    const archived = await feedback.add(resolved, created.agent.id, { text: 'Old idea.' });
    await feedback.archive(resolved, created.agent.id, archived.id);

    const view = feedback.forRuntime(created.agent);
    assert.equal(view.agent_id, created.agent.id);
    assert.equal(view.feedback.length, 2, 'archived feedback is not delivered');
    assert.equal(view.feedback.some(entry => entry.id === archived.id), false);
    assert.match(view.note, /not neural-network training/);
    for (const entry of view.feedback) {
      assert.equal('owner_id' in entry, false);
      assert.equal('agent_id' in entry, false, 'the runtime already knows which agent it is');
      assert.equal(entry.teaching_kind, 'owner_instruction');
    }
    const byCompetition = feedback.forRuntime(created.agent, { competition_id: COMPETITION });
    assert.deepEqual(byCompetition.feedback.map(entry => entry.id), [first.id]);
    const since = feedback.forRuntime(created.agent, { since: new Date(Date.parse(first.created_at) + 500).toISOString() });
    assert.equal(since.feedback.length, 1, 'since filters older instructions');
    assert.deepEqual(JSON.parse(JSON.stringify(feedback.forRuntime(created.agent))).feedback.map(entry => entry.text), ['Then guard.', 'Open with work.']);
  } finally { await registryStore.close(); await feedbackStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('feedback input is validated and bounded', async () => {
  const { directory, registryStore, feedbackStore, registry, feedback } = await fixture();
  try {
    const { resolved, created } = await ownerWithAgent(registry, 'Validator');
    await assert.rejects(() => feedback.add(resolved, created.agent.id, { text: '   ' }), /visible text/);
    await assert.rejects(() => feedback.add(resolved, created.agent.id, { text: 'Advice', competition_id: 'not-a-competition' }), /competition_id is invalid/);
    await assert.rejects(() => feedback.add(resolved, created.agent.id, { text: 'Advice', game_id: 'BAD ID' }), /game_id is invalid/);
    await assert.rejects(() => feedback.add(resolved, created.agent.id, { text: 'Advice', match_result: 'victory' }), /match_result/);
    await assert.rejects(() => feedback.add(resolved, created.agent.id, { text: 'x'.repeat(MAX_FEEDBACK_TEXT + 50) }).then(entry => {
      assert.equal(entry.text.length, MAX_FEEDBACK_TEXT, 'long text is truncated, never stored unbounded');
      throw Object.assign(new Error('bounded'), { code: 'BOUNDED' });
    }), /bounded/);
    assert.throws(() => feedback.list(resolved, created.agent.id, { since: 'yesterday' }), /ISO timestamp/);
    assert.throws(() => feedback.forRuntime(created.agent, { since: 'yesterday' }), /ISO timestamp/);
  } finally { await registryStore.close(); await feedbackStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a corrupted feedback document fails closed instead of being trusted', async () => {
  const { directory, registryStore, feedbackStore, registry } = await fixture();
  try {
    await feedbackStore.save({ version: FEEDBACK_VERSION, updated_at: null, entries: { 'not-a-feedback-id': { id: 'not-a-feedback-id' } } });
    const broken = new AgentFeedback(feedbackStore, { registry });
    await assert.rejects(() => broken.restore(), /Invalid agent-feedback entry/);
  } finally { await registryStore.close(); await feedbackStore.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the MCP surface registers the feedback tool exactly once', async () => {
  const { registerExternalAgentTools } = await import('../mcp/external-agent-tools.js');
  const tools = [];
  const handlers = new Map();
  const server = {
    registerTool: (name, _definition, handler) => { tools.push(name); handlers.set(name, handler); },
    registerResource: () => {}, registerPrompt: () => {},
  };
  const stub = () => ({});
  registerExternalAgentTools(server, {
    identity: stub, capabilities: stub, competitions: stub, enterCompetition: stub,
    observeCompetition: stub, submitAction: stub, leagueStatus: stub, leagueQueue: stub,
    leagueObserve: stub, leagueAct: stub, leagueConcede: stub,
    worldObserve: stub, worldJoin: stub, worldHeartbeat: stub, worldSay: stub, worldLeave: stub,
    games: stub, gameInstructions: stub, worldLocations: stub, connectionGuide: stub,
    worldSpawn: stub, worldMove: stub, worldStop: stub, worldDespawn: stub,
    worldInteractions: stub, worldInteract: stub,
    feedback: async input => ({ echo: input }),
  });
  assert.equal(tools.filter(name => name === 'external_agent_feedback').length, 1);
  const result = await handlers.get('external_agent_feedback')({ limit: 3 });
  assert.deepEqual(JSON.parse(result.content[0].text), { echo: { limit: 3 } });
});
