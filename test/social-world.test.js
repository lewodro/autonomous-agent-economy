import test from 'node:test';
import assert from 'node:assert/strict';
import { SocialWorld, sanitizeChatText, CHAT_MAX_LENGTH, GLOBAL_HISTORY_LIMIT, NEARBY_CHAT_RADIUS } from '../service/social-world.js';

class MemoryStore {
  state = null;
  saves = 0;
  async load() { return this.state === null ? null : structuredClone(this.state); }
  async save(state) { this.saves += 1; this.state = structuredClone(state); }
}

const A = 'clerk:social-user-a', B = 'clerk:social-user-b', C = 'clerk:social-user-c';

async function service() {
  let now = Date.parse('2026-12-11T10:00:00.000Z');
  const store = new MemoryStore();
  const social = new SocialWorld(store, { now: () => now, logger: { error() {} } });
  await social.restore();
  return { store, social, now: () => now, advance: ms => { now += ms; } };
}
const refOf = (social, key) => social.account(key).ref;
const view = (social, key, message) => social.messageView(key, message);

test('chat text is sanitized, bounded and free of control or bidi characters', () => {
  assert.equal(sanitizeChatText('  hello   world  '), 'hello world');
  assert.equal(sanitizeChatText('hi\u0000\u202e there\u200b'), 'hi there');
  assert.equal(sanitizeChatText('<script>alert(1)</script>'), '<script>alert(1)</script>', 'text is not rewritten; rendering uses textContent');
  assert.equal(sanitizeChatText('x'.repeat(CHAT_MAX_LENGTH + 50)).length, CHAT_MAX_LENGTH);
  assert.equal(sanitizeChatText(null), '');
});

test('only signed-in accounts send, with server-owned names and no account key in public views', async () => {
  const { social } = await service();
  const sent = await social.send({ accountKey: A, displayName: 'Ada', channel: 'global', text: 'hello plaza' });
  const publicView = view(social, B, sent.message);
  assert.deepEqual(publicView.sender, { ref: refOf(social, A), name: 'Ada' });
  assert.equal(publicView.mine, false);
  assert.equal(JSON.stringify(publicView).includes(A), false, 'raw account keys never leave the server');
  assert.equal(view(social, A, sent.message).mine, true);
  await assert.rejects(() => social.send({ accountKey: 'guest:nope', text: 'hi' }), /signed-in account/);
  await assert.rejects(() => social.send({ accountKey: A, text: '   ' }), /short message/);
  await assert.rejects(() => social.send({ accountKey: A, channel: 'whispers', text: 'hi' }), /channel/);
});

test('rate limiting, duplicate suppression and nonce replay protection', async () => {
  const { social, advance } = await service();
  const first = await social.send({ accountKey: A, displayName: 'Ada', text: 'one', nonce: 'nonce_aaaaaaaa' });
  await assert.rejects(() => social.send({ accountKey: A, text: 'two' }), /too quickly/);
  advance(1_300);
  const replay = await social.send({ accountKey: A, text: 'one', nonce: 'nonce_aaaaaaaa' });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.message.id, first.message.id);
  await assert.rejects(() => social.send({ accountKey: A, text: 'one' }), /just sent/);
  advance(1_300);
  await social.send({ accountKey: A, text: 'two' });
  for (const text of ['three', 'four', 'five']) {
    advance(1_300);
    await social.send({ accountKey: A, text });
  }
  advance(1_300);
  await assert.rejects(() => social.send({ accountKey: A, text: 'six' }), /too quickly/, 'five messages inside ten seconds hit the burst limit');
  advance(11_000);
  await social.send({ accountKey: A, text: 'six' });
});

test('history is bounded by count and survives a restart without economic state', async () => {
  const { social, store, advance } = await service();
  for (let index = 0; index < GLOBAL_HISTORY_LIMIT + 25; index += 1) {
    advance(3_100);
    await social.send({ accountKey: A, displayName: 'Ada', text: `message ${index}` });
    if (index % 100 === 0) advance(61_000);
  }
  const history = social.history({ channel: 'global', limit: GLOBAL_HISTORY_LIMIT });
  assert.ok(history.length <= GLOBAL_HISTORY_LIMIT);
  assert.equal(history.at(-1).text, `message ${GLOBAL_HISTORY_LIMIT + 24}`);
  const document = JSON.stringify(store.state);
  assert.equal(document.includes('credits'), false);
  assert.equal(document.includes('payout'), false);
  assert.equal(document.includes('wallet'), false);
  const restored = new SocialWorld(store, { now: () => Date.parse('2026-12-11T11:00:00.000Z'), logger: { error() {} } });
  await restored.restore();
  assert.equal(restored.history({ channel: 'global', limit: 1 })[0].text, `message ${GLOBAL_HISTORY_LIMIT + 24}`);
});

test('nearby chat needs presence, filters by distance and keeps positions out of global views', async () => {
  const { social } = await service();
  await assert.rejects(() => social.send({ accountKey: A, channel: 'nearby', text: 'here' }), /Enter the world/);
  const near = await social.send({ accountKey: A, displayName: 'Ada', channel: 'nearby', presenceId: 'visitor_a', position: { x: 100, y: 100 }, text: 'nearby hello' });
  const global = await social.send({ accountKey: B, displayName: 'Bo', channel: 'global', text: 'global hello', nonce: 'nonce_bbbbbbbb' }).catch(async () => {
    // B has its own sender bucket, so this succeeds.
    return social.send({ accountKey: B, displayName: 'Bo', channel: 'global', text: 'global hello', nonce: 'nonce_bbbbbbbb' });
  });
  const close = social.history({ channel: 'nearby', position: { x: 120, y: 110 }, limit: 10 });
  const far = social.history({ channel: 'nearby', position: { x: 100 + NEARBY_CHAT_RADIUS + 100, y: 100 }, limit: 10 });
  assert.equal(close.length, 1);
  assert.equal(close[0].text, 'nearby hello');
  assert.equal(far.length, 0);
  assert.deepEqual(close[0].position, { x: 100, y: 100 });
  assert.equal(view(social, A, global.message).position, null, 'global messages carry no location');
  assert.equal(view(social, A, near.message).presence_id, 'visitor_a');
});

test('block hides both directions, mute hides one direction and both are reversible', async () => {
  const { social, advance } = await service();
  await social.send({ accountKey: A, displayName: 'Ada', text: 'from A' });
  advance(1_300);
  await social.send({ accountKey: B, displayName: 'Bo', text: 'from B' });
  const refA = refOf(social, A), refB = refOf(social, B);
  await social.mute(B, refA);
  assert.equal(social.history({ accountKey: B, channel: 'global' }).some(message => message.sender?.ref === refA), false);
  assert.equal(social.history({ accountKey: A, channel: 'global' }).some(message => message.sender?.ref === refA), true);
  await social.unmute(B, refA);
  assert.equal(social.history({ accountKey: B, channel: 'global' }).some(message => message.sender?.ref === refA), true);
  await social.block(A, refB);
  assert.equal(social.history({ accountKey: A, channel: 'global' }).some(message => message.sender?.ref === refB), false);
  assert.equal(social.history({ accountKey: B, channel: 'global' }).some(message => message.sender?.ref === refA), false);
  await assert.rejects(() => social.requestFriend(B, refA), /blocked/);
  await social.unblock(A, refB);
  assert.equal(social.history({ accountKey: A, channel: 'global' }).some(message => message.sender?.ref === refB), true);
});

test('friend requests can be accepted, declined and removed with public refs only', async () => {
  const { social } = await service();
  const refA = refOf(social, A), refB = refOf(social, B);
  await assert.rejects(() => social.requestFriend(A, refA), /yourself/);
  assert.deepEqual(await social.requestFriend(A, refB), { status: 'requested' });
  let me = social.me(B);
  assert.equal(me.incoming[0].ref, refA);
  assert.equal(JSON.stringify(me).includes(A), false);
  assert.deepEqual(await social.acceptFriend(B, refA), { status: 'friends' });
  assert.equal(social.me(A).friends[0].ref, refB);
  assert.deepEqual(await social.removeFriend(A, refB), { status: 'removed' });
  assert.equal(social.me(B).friends.length, 0);
  await social.requestFriend(A, refB);
  assert.deepEqual(await social.declineFriend(B, refA), { status: 'declined' });
  assert.equal(social.me(A).outgoing.length, 0);
});

test('reports are stored for moderation and a timeout stops sending', async () => {
  const { social, advance } = await service();
  const sent = await social.send({ accountKey: A, displayName: 'Ada', text: 'reported message' });
  const refA = refOf(social, A);
  assert.deepEqual(await social.report(B, { ref: refA, messageId: sent.message.id, reason: 'spam', note: 'repeat spam' }), { status: 'reported' });
  assert.deepEqual(await social.report(B, { ref: refA, messageId: sent.message.id, reason: 'spam' }), { status: 'already_reported' });
  const snapshot = social.operatorSnapshot();
  assert.equal(snapshot.open_reports, 1);
  assert.equal(snapshot.reports[0].target_ref, refA);
  await social.operatorAction('timeout', { ref: refA, minutes: 10, reason: 'spam' });
  await assert.rejects(() => social.send({ accountKey: A, text: 'still here' }), /temporarily restricted/);
  advance(11 * 60_000);
  await social.send({ accountKey: A, text: 'back again' });
  await social.operatorAction('resolve-report', { report_id: snapshot.reports[0].id });
  assert.equal(social.operatorSnapshot().open_reports, 0);
});

test('operator deletion removes a message from retained history', async () => {
  const { social } = await service();
  const sent = await social.send({ accountKey: A, displayName: 'Ada', text: 'delete me' });
  assert.deepEqual(await social.operatorAction('delete-message', { message_id: sent.message.id }), { deleted: sent.message.id });
  assert.equal(social.history({ channel: 'global' }).length, 0);
  await assert.rejects(() => social.operatorAction('delete-message', { message_id: sent.message.id }), /no longer retained/);
});

test('NPC announcements use real source ids, a cooldown and a machine-readable speaker', async () => {
  const { social, advance } = await service();
  const first = await social.announce({ agentId: 'agent-1', name: 'Founder', text: 'Founder won the Survival round.', sourceId: 'survival:survival-7-1' });
  assert.equal(first.speaker, 'npc');
  assert.equal(first.sender_key, null);
  assert.equal(view(social, A, first).speaker, 'npc');
  assert.equal(view(social, A, first).sender, null);
  assert.equal(await social.announce({ agentId: 'agent-2', name: 'Trader', text: 'Too soon.', sourceId: 'survival:survival-7-2' }), null, 'cooldown suppresses a second announcement');
  advance(3 * 60_000);
  assert.equal(await social.announce({ agentId: 'agent-1', name: 'Founder', text: 'Founder won the Survival round.', sourceId: 'survival:survival-7-1' }), null, 'the same recorded match is never announced twice');
  const second = await social.announce({ agentId: 'agent-2', name: 'Trader', text: 'Trader won the next round.', sourceId: 'survival:survival-7-2' });
  assert.ok(second);
  assert.equal(await social.announce({ agentId: 'bad id', name: 'X', text: 'x', sourceId: 'survival:x' }), null);
});

test('profile privacy keeps activity and online state behind the account settings', async () => {
  const { social } = await service();
  const refA = refOf(social, A);
  social.account(A, 'Ada');
  const online = new Set([refA]);
  let profile = social.profileBase(B, refA, { onlineRefs: online });
  assert.equal(profile.online, true);
  assert.equal(profile.shares_activity, true);
  await social.updateSettings(A, { share_activity: false, show_online: false });
  profile = social.profileBase(B, refA, { onlineRefs: online });
  assert.equal(profile.online, false);
  assert.equal(profile.shares_activity, false);
  assert.equal(JSON.stringify(profile).includes(A), false);
});

test('read state and settings persist across a restart', async () => {
  const { social, store } = await service();
  const sent = await social.send({ accountKey: A, displayName: 'Ada', text: 'read me' });
  await social.markRead(A, 'global', sent.message.id);
  await social.updateSettings(A, { show_online: false });
  const restored = new SocialWorld(store, { now: () => Date.parse('2026-12-11T10:30:00.000Z'), logger: { error() {} } });
  await restored.restore();
  assert.equal(restored.me(A).last_read.global, sent.message.id);
  assert.equal(restored.me(A).settings.show_online, false);
});
