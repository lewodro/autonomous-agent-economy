import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_ACTIVE_MS, EVENT_WEEK_MS, WorldEvents, eventStatus, reportPoints,
} from '../service/world-events.js';

class MemoryStore {
  state = null;
  saves = 0;
  async load() { return this.state === null ? null : structuredClone(this.state); }
  async save(state) { this.saves += 1; this.state = structuredClone(state); }
}
const A = 'clerk:event-user-a', B = 'clerk:event-user-b';
const REF_A = 'player_aaaaaaaaaaaaaaaa', REF_B = 'player_bbbbbbbbbbbbbbbb';
const START = Date.parse('2026-12-07T00:00:00.000Z'); // Monday, event open

async function service(nowMs = START + 6 * 60 * 60 * 1_000) {
  let now = nowMs;
  const store = new MemoryStore();
  const events = new WorldEvents(store, { now: () => now, logger: { error() {} } });
  await events.restore();
  return { store, events, get now() { return now; }, advance: ms => { now += ms; } };
}
const active = events => events.activeEvent();

test('the calendar always has an active event and a next upcoming event', async () => {
  const { events } = await service();
  const board = events.board();
  assert.equal(board.active.status, 'active');
  assert.equal(board.upcoming.status, 'upcoming');
  assert.equal(board.active.starts_at, '2026-12-07T00:00:00.000Z');
  assert.equal(board.active.ends_at, new Date(START + EVENT_ACTIVE_MS).toISOString());
  assert.ok(board.active.countdown_ms > 0);
  assert.equal(board.active.registered, false);
  assert.match(board.active.id, /^evt-scout-2026-12-07$/);
});

test('the calendar rolls forward across weeks and retains completed history', async () => {
  const { events, advance } = await service();
  const firstId = events.board().active.id;
  advance(EVENT_WEEK_MS * 2);
  await events.tick();
  const board = events.board();
  assert.notEqual(board.active.id, firstId);
  assert.ok(board.completed.some(event => event.id === firstId));
  assert.equal(board.completed.length >= 2, true);
  assert.equal(board.upcoming.status, 'upcoming');
});

test('registration is required, idempotent and closed after the event', async () => {
  const { events, advance } = await service();
  assert.throws(() => events.register('guest:nope', { ref: REF_A, name: 'Ada' }), /Sign in/);
  const endedId = events.board().active.id;
  const first = events.register(A, { ref: REF_A, name: 'Ada' });
  const second = events.register(A, { ref: REF_A, name: 'Ada' });
  assert.equal(first.joined_at, second.joined_at);
  assert.equal(events.board(A).active.registered, true);
  advance(EVENT_ACTIVE_MS);
  assert.throws(() => events.register(A, { ref: REF_A, name: 'Ada', eventId: endedId }), /already finished/);
  assert.ok(events.register(A, { ref: REF_A, name: 'Ada' }).event_id, 'the gap registers for the next event');
});

test('awards require registration and an active event, and never double count a match', async () => {
  const { events } = await service();
  assert.equal(await events.recordScout({ accountKey: A, matchId: 'survival-7-1', score: 40 }), null, 'unregistered play never counts');
  events.register(A, { ref: REF_A, name: 'Ada' });
  const first = await events.recordScout({ accountKey: A, matchId: 'survival-7-1', score: 40, winners: 1, top3: 2 });
  assert.equal(first.duplicate, false);
  assert.equal(first.points, reportPoints({ score: 40, winners: 1, top3: 2 }));
  const repeat = await events.recordScout({ accountKey: A, matchId: 'survival-7-1', score: 60, winners: 3, top3: 3 });
  assert.equal(repeat.duplicate, true);
  const standings = events.board(A).active;
  assert.equal(standings.you.points, 58);
  assert.equal(standings.you.matches, 1);
});

test('two accounts can score the same Survival match independently', async () => {
  const { events } = await service();
  events.register(A, { ref: REF_A, name: 'Ada' });
  events.register(B, { ref: REF_B, name: 'Bo' });
  await events.recordScout({ accountKey: A, matchId: 'survival-8-1', score: 30 });
  await events.recordScout({ accountKey: B, matchId: 'survival-8-1', score: 45 });
  const board = events.board(A).active;
  assert.equal(board.entries.length, 2);
  assert.equal(board.entries[0].name, 'Bo');
  assert.equal(board.entries[0].rank, 1);
  assert.equal(board.you.rank, 2);
});

test('standings are ordered by points then real call tiebreakers and expose no account keys', async () => {
  const { events } = await service();
  events.register(A, { ref: REF_A, name: 'Ada' });
  events.register(B, { ref: REF_B, name: 'Bo' });
  await events.recordScout({ accountKey: A, matchId: 'survival-9-1', score: 30, winners: 0, top3: 1 });
  await events.recordScout({ accountKey: B, matchId: 'survival-9-2', score: 30, winners: 1, top3: 0 });
  const board = events.board();
  assert.equal(board.active.entries[0].name, 'Bo', 'a winner call breaks the points tie');
  const payload = JSON.stringify(board);
  assert.equal(payload.includes(A), false);
  assert.equal(payload.includes(B), false);
  assert.equal(payload.includes('account_key'), false);
});

test('the event document persists across a restart with awards and registrations', async () => {
  const { events, store } = await service();
  events.register(A, { ref: REF_A, name: 'Ada' });
  await events.recordScout({ accountKey: A, matchId: 'survival-10-1', score: 33, winners: 1, top3: 1 });
  await events.persist();
  const document = JSON.stringify(store.state);
  assert.equal(document.includes('credits'), false);
  assert.equal(document.includes('wallet'), false);
  assert.equal(document.includes('payout'), false);
  const restored = new WorldEvents(store, { now: () => START + 7 * 60 * 60 * 1_000, logger: { error() {} } });
  await restored.restore();
  const board = restored.board(A).active;
  assert.equal(board.registered, true);
  assert.equal(board.you.points, 47);
  assert.equal((await restored.recordScout({ accountKey: A, matchId: 'survival-10-1', score: 33 })).duplicate, true, 'dedupe survives a restart');
});

test('completed events expose read-only reward evidence and a profile summary', async () => {
  const { events, advance } = await service();
  const id = events.board().active.id;
  events.register(A, { ref: REF_A, name: 'Ada' });
  await events.recordScout({ accountKey: A, matchId: 'survival-11-1', score: 50, winners: 2, top3: 2 });
  advance(EVENT_ACTIVE_MS + 60_000);
  await events.tick();
  const board = events.board(A);
  assert.equal(board.active, null, 'the weekly gap has no active event');
  assert.equal(board.upcoming.id !== id, true);
  const finished = board.completed.find(event => event.id === id);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.you.rank, 1);
  const evidence = events.eligibility(A);
  assert.equal(evidence[0].event_id, id);
  assert.equal(evidence[0].points, 78);
  assert.match(evidence[0].note, /decides rewards/);
  assert.deepEqual(events.profileSummary(A), { events: 1, best_rank: 1, points: 78 });
  assert.deepEqual(events.profileSummary(B), { events: 0, best_rank: null, points: 0 });
});

test('phase announcements fire once and name the real leader', async () => {
  const { events, advance } = await service();
  const opened = events.drainAnnouncements();
  assert.equal(opened.length, 1);
  assert.match(opened[0].text, /is open/);
  assert.deepEqual(events.drainAnnouncements(), []);
  events.register(A, { ref: REF_A, name: 'Ada' });
  await events.recordScout({ accountKey: A, matchId: 'survival-12-1', score: 60, winners: 3, top3: 3 });
  advance(EVENT_ACTIVE_MS + 60_000);
  await events.tick();
  const closed = events.drainAnnouncements();
  assert.equal(closed.length, 1);
  assert.match(closed[0].text, /Ada led with 102 points/);
  assert.deepEqual(events.drainAnnouncements(), []);
});

test('status and points are pure, bounded functions', () => {
  const event = { starts_at: '2026-12-07T00:00:00.000Z', ends_at: '2026-12-12T00:00:00.000Z' };
  assert.equal(eventStatus(event, Date.parse('2026-12-06T00:00:00.000Z')), 'upcoming');
  assert.equal(eventStatus(event, Date.parse('2026-12-08T00:00:00.000Z')), 'active');
  assert.equal(eventStatus(event, Date.parse('2026-12-13T00:00:00.000Z')), 'completed');
  assert.equal(reportPoints({ score: -5, winners: -2, top3: 99 }), 0 + 0 + 4 * 3);
  assert.equal(reportPoints({}), 0);
});
