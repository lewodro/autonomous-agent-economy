import test from 'node:test';
import assert from 'node:assert/strict';
import { SocialWorld } from '../service/social-world.js';
import { GameplayProgress } from '../service/gameplay-progress.js';
import { WorldEvents, reportPoints } from '../service/world-events.js';
import { AgentRelationships } from '../service/agent-relationships.js';
import { GameplayProfile } from '../service/gameplay-profile.js';
import { createDirtyPersister } from '../service/dirty-persister.js';

test('an ordinary in-flight write is healthy, but a stalled write remains degraded', async () => {
  let now = 0, release;
  const blocked = new Promise(resolve => { release = resolve; });
  const persister = createDirtyPersister({ save: () => blocked, now: () => now, retryMs: 2000 });
  const writing = persister.write();
  assert.equal(persister.status().pending, true);
  assert.equal(persister.status().status, 'ok');
  now = 2000;
  assert.equal(persister.status().status, 'degraded');
  release();
  await writing;
  await persister.close();
  assert.equal(persister.status().status, 'ok');
  assert.equal(persister.status().pending, false);
});

function outageError() {
  return Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
}

class FlakyStore {
  constructor() {
    this.fail = false;
    this.state = null;
    this.saves = 0;
  }
  async load() { return this.state === null ? null : structuredClone(this.state); }
  async save(state) {
    if (this.fail) throw outageError();
    this.saves += 1;
    this.state = structuredClone(state);
  }
}

async function waitFor(predicate, { timeoutMs = 2_000, intervalMs = 10, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test('social chat retries a failed write, reports degraded health and never confirms an unpersisted nonce', async () => {
  const store = new FlakyStore();
  let now = Date.parse('2026-12-10T10:00:00.000Z');
  const account = 'clerk:retry-social';
  const social = new SocialWorld(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await social.restore();
  await social.send({ accountKey: account, displayName: 'Ada', text: 'before outage', nonce: 'nonce_aaaaaaaa' });

  store.fail = true;
  now += 1_500;
  const during = { accountKey: account, displayName: 'Ada', text: 'during outage', nonce: 'nonce_bbbbbbbb' };
  await assert.rejects(social.send(during), { code: 'ECONNREFUSED' });
  assert.equal(social.health().status, 'degraded');
  assert.equal(social.health().persistence_pending, true);
  assert.equal(social.health().persistence_error, 'ECONNREFUSED');
  // The duplicate branch answers from in-memory state, so it must flush first.
  await assert.rejects(social.send(during), { code: 'ECONNREFUSED' });

  store.fail = false;
  await waitFor(() => social.health().status === 'ok', { label: 'social retry' });
  assert.equal(social.health().persistence_pending, undefined);

  const fresh = new SocialWorld(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await fresh.restore();
  const texts = fresh.history({ accountKey: account }).map(message => message.text);
  assert.deepEqual(texts, ['before outage', 'during outage']);
  const retried = await social.send(during);
  assert.equal(retried.duplicate, true);
  assert.equal(social.history({ accountKey: account }).filter(message => message.text === 'during outage').length, 1);
  await social.close();
  await fresh.close();
});

test('gameplay progress retries a failed farm observation and deduplicates table settlements after an outage', async () => {
  const store = new FlakyStore();
  const now = Date.parse('2026-12-10T12:00:00.000Z');
  const account = 'clerk:retry-progress';
  const progress = new GameplayProgress(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await progress.restore();
  const farmView = (harvested, sold, planted) => ({
    display_name: 'Progress Farmer', level: 1, stats: { harvested, sold, planted }, quests: {}, discovery: { sites: [] },
  });
  await progress.observeFarm(account, farmView(0, 0, 0));

  store.fail = true;
  await assert.rejects(progress.observeFarm(account, farmView(2, 1, 1)), { code: 'ECONNREFUSED' });
  assert.equal(progress.health().status, 'degraded');
  await assert.rejects(progress.recordTableMatch(account, { matchId: 'table-match-1', win: true }), { code: 'ECONNREFUSED' });
  await assert.rejects(progress.recordTableMatch(account, { matchId: 'table-match-1', win: true }), { code: 'ECONNREFUSED' });

  store.fail = false;
  await waitFor(() => progress.health().status === 'ok', { label: 'progress retry' });
  const fresh = new GameplayProgress(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await fresh.restore();
  assert.equal(fresh.publicPlayer(account).activity.totals.harvests, 2);
  assert.equal(fresh.publicPlayer(account).activity.totals.sales, 1);
  assert.equal(fresh.publicPlayer(account).activity.totals.ttt_matches, 1);
  const duplicate = await fresh.recordTableMatch(account, { matchId: 'table-match-1', win: true });
  assert.equal(duplicate.duplicate, true);
  assert.equal(fresh.publicPlayer(account).activity.totals.ttt_matches, 1);
  await progress.close();
  await fresh.close();
});

test('world events retries a failed scout award and keeps duplicate retries fail-closed until persisted', async () => {
  const store = new FlakyStore();
  const now = Date.parse('2026-12-07T06:00:00.000Z');
  const account = 'clerk:retry-events';
  const ref = 'player_cccccccccccccccc';
  const events = new WorldEvents(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await events.restore();
  events.register(account, { ref, name: 'Ada' });
  await events.persist();

  const report = { accountKey: account, matchId: 'survival-9-1', score: 40, winners: 1, top3: 2 };
  store.fail = true;
  await assert.rejects(events.recordScout(report), { code: 'ECONNREFUSED' });
  assert.equal(events.health().status, 'degraded');
  await assert.rejects(events.recordScout(report), { code: 'ECONNREFUSED' });

  store.fail = false;
  await waitFor(() => events.health().status === 'ok', { label: 'events retry' });
  const fresh = new WorldEvents(store, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await fresh.restore();
  const you = fresh.board(account).active.you;
  assert.equal(you.matches, 1);
  assert.equal(you.points, reportPoints(report));
  const duplicate = await events.recordScout(report);
  assert.equal(duplicate.duplicate, true);
  await events.close();
  await fresh.close();
});

test('agent relationships and gameplay profiles retry failed writes after a database outage', async () => {
  const relationshipStore = new FlakyStore();
  const profileStore = new FlakyStore();
  const now = Date.parse('2026-12-13T10:00:00.000Z');
  const relationships = new AgentRelationships(relationshipStore, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  const profiles = new GameplayProfile(profileStore, { now: () => new Date(now).toISOString(), persistRetryMs: 25, logger: { error() {} } });
  await relationships.restore();
  await profiles.restore();

  relationshipStore.fail = true;
  profileStore.fail = true;
  await assert.rejects(
    relationships.recordEncounter({ agentId: 'ext-aaaaaaaaaaaa', peer: { id: 'agent-1', name: 'Founder' }, result: 'win' }),
    { code: 'ECONNREFUSED' },
  );
  await assert.rejects(
    profiles.apply('clerk:retry-profile', 'watchlist', { agents: ['agent-1'] }),
    { code: 'ECONNREFUSED' },
  );
  assert.equal(relationships.health().status, 'degraded');
  assert.equal(profiles.health().status, 'degraded');

  relationshipStore.fail = false;
  profileStore.fail = false;
  await waitFor(() => relationships.health().status === 'ok' && profiles.health().status === 'ok', { label: 'retry' });

  const freshRelationships = new AgentRelationships(relationshipStore, { now: () => now, persistRetryMs: 25, logger: { error() {} } });
  await freshRelationships.restore();
  assert.equal(freshRelationships.view('ext-aaaaaaaaaaaa').relationships.find(item => item.agent_id === 'agent-1')?.familiarity, 1);
  const freshProfiles = new GameplayProfile(profileStore, { now: () => new Date(now).toISOString(), persistRetryMs: 25, logger: { error() {} } });
  await freshProfiles.restore();
  assert.deepEqual(freshProfiles.profile('clerk:retry-profile').watchlist, ['agent-1']);
  await relationships.close();
  await profiles.close();
  await freshRelationships.close();
  await freshProfiles.close();
});
