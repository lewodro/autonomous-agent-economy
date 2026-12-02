import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TROPHY_CATALOG, TROPHY_BY_ID, TROPHY_RARITIES, TROPHY_RARITY_LABELS, TROPHY_STORAGE_KEY,
  emptyTrophyState, parseTrophyState, loadTrophyState, saveTrophyState, syncTrophyState,
  recordDuelWin, trophyEarned, trophyClaimable, trophyView, unlockedTrophyCount, trophyById,
  COMING_SOON_CLAIM_PROVIDER,
} from '../web/dist/world/trophies.js';
import { TROPHY_ICON_IDS, verifyTrophyIcons } from '../web/dist/world/trophy-art.js';
import { ITEM_ICON_IDS } from '../web/dist/world/equipment-art.js';
import { DISCOVERY_SITES } from '../web/dist/world/explore.js';
import { FROSTGATE_LANDMARKS } from '../web/dist/world/frostgate.js';
import {
  REGION_REVEALS, REVEAL_STORAGE_KEY, parseRevealedRegions, loadRevealedRegions, markRegionRevealed, hasRevealedRegion,
} from '../web/dist/world/discovery-reveal.js';

function evidence(overrides = {}) {
  return {
    discovered: new Set(), serverSites: new Set(), regionsSeen: new Set(),
    loot: {}, chestsOpened: 0, cavesVisited: 0, duelWins: 0, ...overrides,
  };
}
function memoryStorage(initial) {
  const data = new Map(initial ? Object.entries(initial) : []);
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    raw: key => data.get(key),
  };
}
const duelId = suffix => `duel-${suffix.repeat(36).slice(0, 36)}`;

test('the trophy catalogue is authored, unique and purely cosmetic', () => {
  verifyTrophyIcons();
  assert.equal(TROPHY_CATALOG.length, 13);
  assert.equal(new Set(TROPHY_CATALOG.map(trophy => trophy.id)).size, TROPHY_CATALOG.length);
  for (const trophy of TROPHY_CATALOG) {
    assert.equal(TROPHY_BY_ID.get(trophy.id), trophy);
    assert.equal(trophyById(trophy.id), trophy);
    assert.ok(TROPHY_RARITIES.includes(trophy.rarity), `${trophy.id} has a known rarity`);
    assert.ok(TROPHY_RARITY_LABELS[trophy.rarity].length > 3);
    assert.ok(trophy.name.length >= 5 && trophy.name.length <= 18, `${trophy.id} keeps a compact pixel label`);
    assert.ok(trophy.description.length >= 30, `${trophy.id} explains how it was earned`);
    assert.ok(ITEM_ICON_IDS.includes(trophy.icon) || TROPHY_ICON_IDS.includes(trophy.icon),
      `${trophy.id} reuses an authored 12x12 icon`);
    assert.ok(trophy.authority === 'server' || trophy.authority === 'local');
  }
  assert.deepEqual([...TROPHY_ICON_IDS].sort(), [
    'trophy:brazier', 'trophy:campfire', 'trophy:chest', 'trophy:compass',
    'trophy:crown', 'trophy:gate', 'trophy:mountain', 'trophy:ruin', 'trophy:shrine',
  ]);
});

test('undiscovered trophies stay grey silhouettes with hidden names and rarity', () => {
  const state = emptyTrophyState();
  for (const trophy of TROPHY_CATALOG) {
    const view = trophyView(trophy, state, evidence());
    assert.equal(view.unlocked, false);
    assert.equal(view.claimable, false);
    assert.equal(view.lockedName, '???');
    assert.equal(view.unlockedAt, null);
  }
  assert.equal(unlockedTrophyCount(state, evidence()), 0);
});

test('region trophies unlock on arrival but need a server record to be claimable', () => {
  const frostgate = TROPHY_BY_ID.get('region-frostgate');
  const duskfall = TROPHY_BY_ID.get('region-duskfall');
  assert.equal(trophyEarned(frostgate, evidence({ regionsSeen: new Set(['frostgate']) })), true);
  assert.equal(trophyEarned(duskfall, evidence({ regionsSeen: new Set(['duskfall']) })), true);
  assert.equal(trophyClaimable(frostgate, evidence({ regionsSeen: new Set(['frostgate']) })), false,
    'a local reveal alone cannot authorize a claim');
  const frostSite = FROSTGATE_LANDMARKS[0].id;
  assert.equal(trophyEarned(frostgate, evidence({ discovered: new Set([frostSite]) })), true);
  assert.equal(trophyClaimable(frostgate, evidence({ discovered: new Set([frostSite]) })), false,
    'browser-local mountain landmarks are not a server record');
  assert.equal(trophyClaimable(frostgate, evidence({ discovered: new Set(['frostgate-pass']) })), false,
    'a pass in the local journal alone is not a server record');
  assert.equal(trophyClaimable(frostgate, evidence({ discovered: new Set(['frostgate-pass']), serverSites: new Set(['frostgate-pass']) })), true,
    'the server-recorded pass is the claim anchor for Frostgate');
  assert.equal(trophyClaimable(duskfall, evidence({ discovered: new Set(['duskfall-gate']), serverSites: new Set(['duskfall-gate']) })), true);
  assert.equal(trophyClaimable(duskfall, evidence({ discovered: new Set(['duskfall-gate']) })), false);
});

test('exploration groups require the full authored set and server evidence for claims', () => {
  const caves = TROPHY_CATALOG.find(trophy => trophy.id === 'explore-caves');
  const caveIds = DISCOVERY_SITES.filter(site => site.kind === 'cave').map(site => site.id);
  assert.ok(caveIds.length >= 5);
  const partial = new Set(caveIds.slice(0, -1));
  assert.equal(trophyEarned(caves, evidence({ discovered: partial })), false);
  const all = new Set(caveIds);
  assert.equal(trophyEarned(caves, evidence({ discovered: all })), true);
  assert.equal(trophyClaimable(caves, evidence({ discovered: all })), false, 'browser-only finds are not claimable');
  assert.equal(trophyClaimable(caves, evidence({ discovered: all, serverSites: all })), true);
  assert.equal(trophyClaimable(caves, evidence({ discovered: all, serverSites: partial })), false);
});

test('cave relics and duel marks are earned locally and never claim-eligible', () => {
  const blade = TROPHY_BY_ID.get('relic-frostblade');
  const satchel = TROPHY_BY_ID.get('relic-caches');
  const fires = TROPHY_BY_ID.get('relic-three-fires');
  const relic = evidence({ loot: { frostblade: 1 }, chestsOpened: 8, cavesVisited: 3, serverSites: new Set(['frostgate-village']) });
  for (const trophy of [blade, satchel, fires]) {
    assert.equal(trophyEarned(trophy, relic), true);
    assert.equal(trophyClaimable(trophy, relic), false, `${trophy.id} must stay local-only`);
  }
  assert.equal(trophyEarned(blade, evidence({ loot: { frostblade: 0 } })), false);

  const first = recordDuelWin(emptyTrophyState(), duelId('a'));
  assert.equal(first.added, true);
  assert.deepEqual(first.state.duels, [duelId('a')]);
  const duplicate = recordDuelWin(first.state, duelId('a'));
  assert.equal(duplicate.added, false);
  assert.equal(duplicate.state, first.state);
  const veteran = syncTrophyState(
    recordDuelWin(recordDuelWin(first.state, duelId('b')).state, duelId('c')).state,
    evidence({ duelWins: 3 }),
  );
  assert.ok(veteran.newlyUnlocked.some(trophy => trophy.id === 'duel-first-blood'));
  assert.ok(veteran.newlyUnlocked.some(trophy => trophy.id === 'duel-ring-veteran'));
  for (const trophy of veteran.newlyUnlocked) assert.equal(trophyClaimable(trophy, evidence({ duelWins: 3 })), false);
});

test('syncing adds a trophy once and never removes earned progress', () => {
  const state = emptyTrophyState();
  const first = syncTrophyState(state, evidence({ regionsSeen: new Set(['frostgate']) }), 1000);
  assert.equal(first.newlyUnlocked.length, 1);
  assert.equal(first.newlyUnlocked[0].id, 'region-frostgate');
  assert.equal(first.state.unlocked['region-frostgate'], 1000);
  const again = syncTrophyState(first.state, evidence({ regionsSeen: new Set(['frostgate']) }), 2000);
  assert.equal(again.newlyUnlocked.length, 0);
  assert.equal(again.state, first.state);
  const empty = syncTrophyState(first.state, evidence(), 3000);
  assert.equal(empty.state.unlocked['region-frostgate'], 1000, 'earned trophies survive later empty evidence');
});

test('stored trophy progress rejects unknown ids, bad stamps and invalid duels', () => {
  const parsed = parseTrophyState({
    version: 1,
    unlocked: { 'region-frostgate': 10, 'not-a-trophy': 20, 'relic-crystal': -3, 'duel-first-blood': 'soon' },
    duels: [duelId('a'), duelId('a'), 'not-a-duel', 42],
  });
  assert.deepEqual(Object.keys(parsed.unlocked), ['region-frostgate']);
  assert.deepEqual(parsed.duels, [duelId('a')]);
  assert.deepEqual(parseTrophyState(null), emptyTrophyState());
  assert.deepEqual(parseTrophyState({ unlocked: [] }), emptyTrophyState());

  const storage = memoryStorage();
  assert.deepEqual(loadTrophyState(storage), emptyTrophyState());
  const saved = saveTrophyState({ version: 1, unlocked: { 'region-duskfall': 500 }, duels: [duelId('b')] }, storage);
  assert.deepEqual(loadTrophyState(storage), saved);
  assert.ok(storage.raw(TROPHY_STORAGE_KEY).includes('region-duskfall'));
  assert.deepEqual(loadTrophyState(memoryStorage({ [TROPHY_STORAGE_KEY]: '{broken' })), emptyTrophyState());
});

test('the claim seam is provider-independent and inert today', async () => {
  const serverTrophy = TROPHY_BY_ID.get('region-duskfall');
  const caveTrophy = TROPHY_BY_ID.get('relic-crystal');
  const serverEvidence = evidence({ discovered: new Set(['duskfall-gate']), serverSites: new Set(['duskfall-gate']) });
  assert.equal(COMING_SOON_CLAIM_PROVIDER.id, 'coming-soon');
  assert.equal(COMING_SOON_CLAIM_PROVIDER.canClaim(serverTrophy, serverEvidence), true);
  assert.equal(COMING_SOON_CLAIM_PROVIDER.canClaim(caveTrophy, evidence({ loot: { crystal: 5 } })), false);
  const outcome = await COMING_SOON_CLAIM_PROVIDER.claim(serverTrophy);
  assert.equal(outcome.status, 'unavailable');
  assert.match(outcome.message, /not enabled yet/i);
});

test('region reveal progress is validated and every theme is complete', () => {
  assert.deepEqual(parseRevealedRegions(['frostgate', 'frostgate', 'duskfall', 'nope', 5]), ['frostgate', 'duskfall']);
  assert.deepEqual(parseRevealedRegions('frostgate'), []);
  const storage = memoryStorage();
  assert.equal(hasRevealedRegion('frostgate', storage), false);
  markRegionRevealed('frostgate', storage);
  markRegionRevealed('frostgate', storage);
  assert.deepEqual(loadRevealedRegions(storage), new Set(['frostgate']));
  assert.ok(storage.raw(REVEAL_STORAGE_KEY).includes('frostgate'));

  for (const [id, theme] of Object.entries(REGION_REVEALS)) {
    assert.equal(theme.id, id);
    assert.ok(TROPHY_ICON_IDS.includes(theme.icon), `${id} reveal uses an authored pixel sigil`);
    assert.ok(theme.title.length >= 6 && theme.subtitle.length > 10 && theme.note.length > 30);
    assert.match(theme.accent, /^#[0-9a-f]{6}$/i);
    assert.ok(TROPHY_BY_ID.has(`region-${id}`), `${id} reveal maps to a region trophy`);
  }
});
