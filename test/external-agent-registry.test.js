import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { ExternalAgentRegistry, validateAgentProfile } from '../service/external-agent-registry.js';

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'external-agent-registry-'));
  const store = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
  await store.open();
  const registry = new ExternalAgentRegistry({ store });
  await registry.restore();
  return { directory, store, registry };
}

async function ownerWithAgent(registry, name = 'Scout One') {
  const owner = await registry.ensureOwner({ allowLocalBootstrap: true });
  const resolved = await registry.resolveOwner({ authorization: `Bearer ${owner.owner_token}` });
  const created = await registry.createAgent(resolved, { display_name: name, description: 'A test external agent', runtime: { runtime: 'opencode', model: 'local-model' } });
  return { owner, resolved, created };
}

test('owner bootstrap creates a scoped external identity without storing raw credentials', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const { owner, created } = await ownerWithAgent(registry);
    assert.match(owner.owner_token, /^lsown_/);
    assert.match(created.agent.id, /^ext-[a-f0-9]{12}$/);
    assert.match(created.token, /^lsa_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$/);
    assert.equal(created.agent.kind, 'external_agent');
    assert.equal(created.agent.owner_id, owner.owner_id);
    assert.equal(created.agent.credentials.length, 1);
    assert.deepEqual(created.agent.credentials[0].scopes, ['competition:read', 'competition:play']);

    const authenticated = registry.authenticate(`Bearer ${created.token}`, 'competition:play');
    assert.equal(authenticated.agent.id, created.agent.id);

    const self = registry.selfAgent(authenticated.agent);
    assert.equal(self.credentials.length, 1);
    const publicView = registry.publicAgent(created.agent.id);
    const serialized = JSON.stringify(publicView);
    assert.equal('owner_id' in publicView, false);
    assert.equal('credentials' in publicView, false);
    assert.equal(serialized.includes(created.token), false);
    assert.equal(serialized.includes(authenticated.credential.hash), false);
    assert.equal(serialized.includes(owner.owner_token), false);

    const saved = await readFile(path.join(directory, 'registry.json'), 'utf8');
    assert.equal(saved.includes(created.token), false);
    assert.equal(saved.includes(owner.owner_token), false);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('owners cannot manage another owner’s agent and credentials enforce scopes', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const first = await ownerWithAgent(registry, 'First Agent');
    const second = await ownerWithAgent(registry, 'Second Agent');
    await assert.rejects(() => registry.issueCredential(second.resolved, first.created.agent.id), /not found/i);
    await assert.rejects(() => registry.revokeCredential(second.resolved, first.created.agent.id, first.created.agent.credentials[0].id), /not found/i);

    const readOnly = await registry.issueCredential(first.resolved, first.created.agent.id, ['competition:read']);
    assert.equal(registry.authenticate(`Bearer ${readOnly.token}`, 'competition:read').agent.id, first.created.agent.id);
    assert.throws(() => registry.authenticate(`Bearer ${readOnly.token}`, 'competition:play'), error => error.status === 403 && error.code === 'EXTERNAL_AGENT_SCOPE_REQUIRED');
    assert.throws(() => registry.authenticate(`Bearer ${first.created.token.slice(0, -1)}x`), error => error.status === 401);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('revocation is immediate and survives a registry restart', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const { resolved, created } = await ownerWithAgent(registry);
    const credential = created.agent.credentials[0];
    await registry.revokeCredential(resolved, created.agent.id, credential.id);
    assert.throws(() => registry.authenticate(`Bearer ${created.token}`), error => error.status === 401 && /revoked/.test(error.message));

    const restored = new ExternalAgentRegistry({ store });
    await restored.restore();
    assert.throws(() => restored.authenticate(`Bearer ${created.token}`), /revoked/);
    assert.equal(restored.publicAgent(created.agent.id).id, created.agent.id);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('profile validation rejects canonical impersonation and untrusted metadata', () => {
  assert.throws(() => validateAgentProfile({ display_name: 'Founder' }), /canonical identity/);
  assert.throws(() => validateAgentProfile({ display_name: 'X' }), /display_name/);
  assert.throws(() => validateAgentProfile({ display_name: 'Valid Name', description: 'x'.repeat(281) }), /description/);
  assert.throws(() => validateAgentProfile({ display_name: 'Valid Name', runtime: { runtime: 'bad\nlabel' } }), /runtime/);
  assert.deepEqual(validateAgentProfile({ display_name: 'Valid Name', runtime: { runtime: 'opencode', model: 'local' } }), {
    display_name: 'Valid Name', description: '', personality: '', objectives: '', appearance: 'external-observer',
    runtime: { runtime: 'opencode', model: 'local' },
  });
  assert.throws(() => validateAgentProfile({ display_name: 'Valid Name', appearance: 'canonical-founder' }), /approved agent cosmetic/);
  assert.throws(() => validateAgentProfile({ display_name: 'Valid Name', personality: 'x'.repeat(281) }), /personality/);
});

test('recorded results are idempotent and update bounded public statistics', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const { created } = await ownerWithAgent(registry);
    const entry = { competition_id: 'cmp-00000000-0000-0000-0000-000000000000', session: 'session', match_id: 'match', result: 'win', winner: created.agent.id, turns: 4, ended_at: new Date().toISOString() };
    await registry.recordResult(created.agent.id, entry);
    await registry.recordResult(created.agent.id, entry);
    const profile = registry.publicAgent(created.agent.id);
    assert.deepEqual(profile.stats, { competitions: 1, wins: 1, losses: 0, draws: 0 });
    assert.equal(profile.recent_results.length, 1);
    assert.equal(registry.hasResult(created.agent.id, entry.competition_id), true);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a corrupt registry checkpoint is rejected instead of silently reset', async () => {
  const { directory, store, registry } = await fixture();
  try {
    await ownerWithAgent(registry);
    await store.close();
    const file = path.join(directory, 'registry.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    saved.credentials[Object.keys(saved.credentials)[0]].hash = 'not-a-hash';
    await writeFile(file, JSON.stringify(saved));
    const brokenStore = new WorldStore({ directory, rowId: 'external-agents', fileName: 'registry.json' });
    await brokenStore.open();
    await assert.rejects(() => new ExternalAgentRegistry({ store: brokenStore }).restore(), /Invalid external-agent credential record/);
    await brokenStore.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('owner edits appearance, personality and objectives, and suspension is reversible', async () => {
  const { directory, store, registry } = await fixture();
  try {
    const { resolved, created } = await ownerWithAgent(registry, 'Editable Scout');
    const updated = await registry.updateAgent(resolved, created.agent.id, {
      appearance: 'external-analyst', personality: 'Patient and precise', objectives: 'Learn the plaza',
      description: 'Updated description', runtime: { runtime: 'hermes', model: 'local-model-2' },
    });
    assert.equal(updated.appearance, 'external-analyst');
    assert.equal(updated.personality, 'Patient and precise');
    assert.equal(updated.objectives, 'Learn the plaza');
    assert.equal(updated.runtime.runtime, 'hermes');
    await assert.rejects(() => registry.updateAgent(resolved, created.agent.id, { display_name: 'Renamed' }), /cannot be updated/);
    await assert.rejects(() => registry.updateAgent(resolved, created.agent.id, {}), /changed nothing/);

    const suspended = await registry.suspendAgent(resolved, created.agent.id, { reason: 'owner pause' });
    assert.ok(suspended.suspended_at);
    assert.throws(() => registry.authenticate(`Bearer ${created.token}`), error => error.status === 403 && error.code === 'EXTERNAL_AGENT_SUSPENDED');
    assert.equal(registry.publicAgent(created.agent.id).suspended, true);

    const resumed = await registry.resumeAgent(resolved, created.agent.id);
    assert.equal(resumed.suspended_at, null);
    assert.equal(registry.authenticate(`Bearer ${created.token}`).agent.id, created.agent.id);
    await assert.rejects(() => registry.suspendAgent({ id: 'own-000000000000' }, created.agent.id), /Owner authentication required/);
  } finally { await store.close(); await rm(directory, { recursive: true, force: true }); }
});
