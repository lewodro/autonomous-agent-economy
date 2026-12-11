import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACHIEVEMENT_CATALOG,
  DAILY_ACTIVE_CAP_SECONDS,
  DAILY_OBJECTIVES,
  GameplayProgress,
  SEASON_ID,
  WEEKLY_ACTIVE_CAP_SECONDS,
  WEEKLY_OBJECTIVES,
  dayKey,
  playerRef,
  weekKey,
} from '../service/gameplay-progress.js';

class MemoryStore {
  state = null;
  async load() { return this.state === null ? null : structuredClone(this.state); }
  async save(state) { this.state = structuredClone(state); }
}

const ACCOUNT = 'clerk:user-progress-1';

function farmView({ harvested = 0, sold = 0, planted = 0, quests = {}, sites = [], level = 1, name = 'Progress Farmer' } = {}) {
  return { display_name: name, level, stats: { harvested, sold, planted }, quests, discovery: { sites } };
}

function historyFor(matchId, placements) {
  return [{
    match_id: matchId,
    winner_id: 'agent-1',
    agents: Object.entries(placements).map(([id, placement]) => ({ id, metrics: { final_placement: placement } })),
  }];
}

async function service(options = {}) {
  let now = Date.parse('2026-12-10T12:00:00.000Z');
  const store = new MemoryStore();
  const progress = new GameplayProgress(store, { now: () => now, logger: { error() {} }, ...options });
  await progress.restore();
  return {
    store,
    progress,
    account: ACCOUNT,
    now: () => now,
    advance: ms => { now += ms; },
  };
}

const objective = (snapshot, id) => snapshot.objectives.day.items.find(item => item.id === id)
  ?? snapshot.objectives.week.items.find(item => item.id === id);

test('season objectives count farm deltas once and award season points', async () => {
  const { progress, account } = await service();
  await progress.observeFarm(account, farmView());
  let snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.season.id, SEASON_ID);
  assert.equal(snapshot.season.points, 0);
  assert.equal(objective(snapshot, 'daily-harvest').progress, 0);

  await progress.observeFarm(account, farmView({ harvested: 3, sold: 3, sites: ['site-a'], quests: { q1: { status: 'complete' } } }));
  snapshot = progress.publicPlayer(account);
  assert.equal(objective(snapshot, 'daily-harvest').complete, true);
  assert.equal(objective(snapshot, 'daily-sell').complete, true);
  assert.equal(objective(snapshot, 'daily-explore').complete, true);
  assert.equal(objective(snapshot, 'weekly-quest').complete, true);
  assert.equal(snapshot.season.points, 55, 'three daily objectives plus one weekly objective');
  assert.equal(snapshot.activity.totals.harvests, 3);
  assert.equal(snapshot.achievements.unlocked, 2, 'first harvest and first quest are the only thresholds met');

  // A refresh with the same authoritative counters must not repeat progress.
  await progress.observeFarm(account, farmView({ harvested: 3, sold: 3, sites: ['site-a'], quests: { q1: { status: 'complete' } } }));
  snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.season.points, 55);
  assert.equal(objective(snapshot, 'daily-harvest').progress, 3);
});

test('daily and weekly windows reset without losing lifetime season points', async () => {
  const { progress, account, advance } = await service();
  await progress.observeFarm(account, farmView());
  await progress.observeFarm(account, farmView({ harvested: 3 }));
  let snapshot = progress.publicPlayer(account);
  assert.equal(objective(snapshot, 'daily-harvest').complete, true);
  const points = snapshot.season.points;
  assert.ok(points >= 10);

  advance(24 * 60 * 60 * 1_000);
  await progress.observeFarm(account, farmView({ harvested: 3 }));
  snapshot = progress.publicPlayer(account);
  assert.equal(objective(snapshot, 'daily-harvest').complete, false, 'the daily objective reopens');
  assert.equal(objective(snapshot, 'daily-harvest').progress, 0);
  assert.equal(snapshot.season.points, points, 'season points are lifetime');
  assert.equal(snapshot.objectives.day.id, dayKey(Date.parse('2026-12-11T12:00:00.000Z')));

  advance(7 * 24 * 60 * 60 * 1_000);
  await progress.observeFarm(account, farmView({ harvested: 3 }));
  snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.objectives.week.id, weekKey(Date.parse('2026-12-18T12:00:00.000Z')));
  assert.equal(objective(snapshot, 'weekly-harvest').complete, false);
  assert.equal(snapshot.season.points, points);
});

test('active reports reject idle tabs, clamp fast reports and stop at healthy caps', async () => {
  const { progress, account, advance } = await service();
  await progress.observeFarm(account, farmView());
  const first = await progress.recordActive(account, { seconds: 30, inputs: 4 });
  assert.equal(first.accepted_seconds, 30);
  assert.equal(first.day_seconds, 30);

  const fast = await progress.recordActive(account, { seconds: 30, inputs: 4 });
  assert.ok(fast.accepted_seconds <= 1, 'a second report inside the same instant cannot claim another 30 seconds');

  advance(20_000);
  const paced = await progress.recordActive(account, { seconds: 30, inputs: 2 });
  assert.ok(paced.accepted_seconds >= 20 && paced.accepted_seconds <= 30);

  const idle = await progress.recordActive(account, { seconds: 30, inputs: 0 });
  assert.equal(idle.accepted_seconds, 0);
  assert.equal(idle.reason, 'NO_INPUT');

  // Fill the daily cap. The service never grants more than two hours per UTC day.
  for (let index = 0; index < 400; index += 1) {
    advance(31_000);
    await progress.recordActive(account, { seconds: 30, inputs: 1 });
  }
  const snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.activity.active_seconds.today, DAILY_ACTIVE_CAP_SECONDS);
  assert.ok(snapshot.activity.active_seconds.total <= DAILY_ACTIVE_CAP_SECONDS);
  const capped = await progress.recordActive(account, { seconds: 30, inputs: 1 });
  assert.equal(capped.accepted_seconds, 0);
  assert.equal(capped.reason, 'DAILY_CAP');
  assert.equal(snapshot.activity.active_seconds.weekly_cap, WEEKLY_ACTIVE_CAP_SECONDS);
});

test('achievements unlock from authoritative totals and stay unlocked', async () => {
  const { progress, account } = await service();
  await progress.observeFarm(account, farmView());
  await progress.observeFarm(account, farmView({ harvested: 50, sold: 25, sites: Array.from({ length: 20 }, (_, i) => `site-${i}`) }));
  const snapshot = progress.publicPlayer(account);
  const unlocked = new Set(snapshot.achievements.items.filter(item => item.unlocked).map(item => item.id));
  for (const id of ['first-harvest', 'field-hand', 'market-trader', 'pathfinder', 'outer-loop']) assert.ok(unlocked.has(id), id);
  assert.equal(snapshot.achievements.unlocked, unlocked.size);
  assert.ok(snapshot.achievements.items.every(item => item.unlocked === Boolean(item.unlocked_at)));
  assert.ok(ACHIEVEMENT_CATALOG.every(item => snapshot.achievements.items.some(view => view.id === item.id)));
});

test('scouting accepts picks only while the match is open and settles from server history', async () => {
  const { progress, account } = await service();
  await progress.observeFarm(account, farmView());
  const open = await progress.recordScout(account, {
    matchId: 'survival-7-1',
    currentMatchId: 'survival-7-1',
    picks: [{ agent_id: 'agent-1', name: 'Founder' }, { agent_id: 'agent-2', name: 'Trader' }],
  });
  assert.equal(open.closed, false);
  assert.equal(progress.publicPlayer(account).scouting.pending.length, 1);

  const closedBeforeResult = await progress.recordScout(account, {
    matchId: 'survival-6-1',
    currentMatchId: 'survival-7-1',
    picks: [{ agent_id: 'agent-1', name: 'Founder' }],
  });
  assert.equal(closedBeforeResult.closed, true);
  assert.equal(closedBeforeResult.reason, 'SCOUTING_CLOSED');

  const settled = await progress.settleScouting(historyFor('survival-7-1', { 'agent-1': 1, 'agent-2': 4 }));
  assert.equal(settled.length, 1);
  assert.equal(settled[0].winners, 1);
  assert.equal(settled[0].score, 20 + 17);
  const snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.scouting.matches, 1);
  assert.equal(snapshot.scouting.picks, 2);
  assert.equal(snapshot.scouting.winners, 1);
  assert.equal(snapshot.scouting.top3, 1);
  assert.equal(snapshot.scouting.best, 37);
  assert.equal(snapshot.scouting.pending.length, 0);

  const after = await progress.recordScout(account, { matchId: 'survival-7-1', currentMatchId: 'survival-8-1', picks: [] });
  assert.equal(after.closed, true, 'a finished report never reopens');
});

test('table matches are de-duplicated and rivalry records are labelled account-synced', async () => {
  const { progress, account } = await service();
  await progress.observeFarm(account, farmView());
  const first = await progress.recordTableMatch(account, { matchId: 'match-abc', win: true });
  assert.equal(first.duplicate, false);
  const duplicate = await progress.recordTableMatch(account, { matchId: 'match-abc', win: true });
  assert.equal(duplicate.duplicate, true);
  await progress.recordRivalry(account, { matches: 2, wins: 1 });
  const snapshot = progress.publicPlayer(account);
  assert.equal(snapshot.activity.totals.ttt_matches, 1);
  assert.equal(snapshot.activity.totals.ttt_wins, 1);
  assert.equal(snapshot.activity.totals.rps_matches, 2);
  assert.equal(snapshot.activity.totals.rps_wins, 1);
  assert.equal(snapshot.activity.trust.rivalry, 'account_sync');
  assert.equal(snapshot.activity.trust.farm, 'server');
  assert.ok(snapshot.activity.history.some(event => event.type === 'table_match' && event.trust === 'server'));
  assert.ok(snapshot.activity.history.some(event => event.type === 'rivalry_match' && event.trust === 'account'));
});

test('leaderboards expose hashed references and only the requested boards', async () => {
  const { progress, account } = await service();
  await progress.observeFarm(account, farmView({ harvested: 10, sold: 4 }));
  await progress.recordTableMatch(account, { matchId: 'match-rank', win: true });
  const boards = progress.leaderboards({ limit: 5 });
  assert.equal(boards.season.id, SEASON_ID);
  const payload = JSON.stringify(boards);
  assert.equal(payload.includes(account), false, 'raw account keys never reach a public board');
  assert.ok(payload.includes(playerRef(account)));
  assert.equal(boards.boards.season[0].ref, playerRef(account));
  assert.equal(boards.boards.arena[0].ttt_wins, 1);
});

test('progress persists across a restart and contains no economic state', async () => {
  const { progress, account, store } = await service();
  await progress.observeFarm(account, farmView());
  await progress.observeFarm(account, farmView({ harvested: 5, sold: 2 }));
  await progress.recordActive(account, { seconds: 20, inputs: 2 });
  await progress.persist();
  assert.equal(JSON.stringify(store.state).includes('credits'), false);
  assert.equal(JSON.stringify(store.state).includes('payout'), false);
  assert.equal(JSON.stringify(store.state).includes('inventory'), false);

  const restored = new GameplayProgress(store, { now: () => Date.parse('2026-12-10T12:05:00.000Z'), logger: { error() {} } });
  await restored.restore();
  const snapshot = restored.publicPlayer(account);
  assert.equal(snapshot.activity.totals.harvests, 5);
  assert.equal(snapshot.season.points, 10, 'the three-crop daily harvest objective completed');
  assert.ok(DAILY_OBJECTIVES.length >= 5);
  assert.ok(WEEKLY_OBJECTIVES.length >= 7);
});
