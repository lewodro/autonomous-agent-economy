import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldFarm, caveDeathToll } from '../service/world-farm.js';
import { WorldStore } from '../service/world-store.js';
import { WorldEconomy, RESOURCE_NODES } from '../service/world-economy.js';
import { CAVE_CONTRACT } from '../src/gameplay-contracts.js';

const RUN = 'cave-11111111-1111-4111-8111-111111111111';
const identity = { key: 'guest:visitor-a', provider: 'guest' };
const wallet = '11111111111111111111111111111111';

async function withFarm(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-cave-farm-'));
  const store = new WorldStore({ directory });
  await store.open();
  const farm = new WorldFarm(store, { now: () => 10_000 });
  try {
    await farm.restore();
    await run({ farm, store, directory });
  } finally {
    await farm.close(); await store.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}

test('cave extraction banks carried loot once, updates cave progress and survives a reload', async () => {
  await withFarm(async ({ farm, directory }) => {
    const account = farm.account(identity);
    account.credits = 10; account.xp = 105;
    const input = {
      run_id: RUN, request_id: `${RUN}:extract:1`, site_id: 'cave-east', depth: 4,
      credits: 27, xp: 55, items: { ore: 2, crystal: 1, herb: 0, relic: 1 }, relics: ['tideworn_compass'],
      kills: 9, gathered: 3,
    };
    const first = await farm.settleCaveExtraction(identity, input);
    assert.equal(first.settlement.credits, 27);
    assert.equal(first.settlement.xp, 55);
    assert.equal(first.settlement.level_before, 2);
    assert.equal(first.settlement.level_after, 3, '105 XP is level 2; 160 XP is level 3');
    assert.deepEqual(first.settlement.relics, [{ id: 'tideworn_compass', name: 'Tideworn Compass' }]);
    const view = farm.view(identity);
    assert.equal(view.credits, 37);
    assert.equal(view.xp, 160);
    assert.equal(view.cave.deepest_depth, 4);
    assert.equal(view.cave.entrances['cave-east'], 4);
    assert.deepEqual(view.cave.relics, ['tideworn_compass']);
    assert.equal(view.cave.runs_extracted, 1);
    assert.equal(view.stats.cave_runs, 1);
    assert.equal(view.stats.cave_kills, 9);
    assert.equal(view.stats.cave_gathered, 3);
    assert.equal(view.payout_eligible_credits, 0, 'cave credits never become payout-eligible');
    const events = view.ledger.filter(event => event.type === 'cave_extracted');
    assert.equal(events.length, 1);
    assert.equal(events[0].details.run_id, RUN);
    // A replayed request returns the stored settlement and pays nothing twice.
    const replay = await farm.settleCaveExtraction(identity, input);
    assert.deepEqual(replay.settlement, first.settlement);
    assert.equal(farm.view(identity).credits, 37);
    assert.equal(farm.view(identity).ledger.filter(event => event.type === 'cave_extracted').length, 1);
    // Reload from disk: banked credits, XP and cave progress persist.
    const secondStore = new WorldStore({ directory });
    await secondStore.open();
    const reloaded = new WorldFarm(secondStore, { now: () => 20_000 });
    try {
      await reloaded.restore();
      const restored = reloaded.view(identity);
      assert.equal(restored.credits, 37);
      assert.equal(restored.xp, 160);
      assert.equal(restored.cave.deepest_depth, 4);
      assert.equal(restored.cave.entrances['cave-east'], 4);
      assert.deepEqual(restored.cave.relics, ['tideworn_compass']);
      assert.equal(restored.cave.runs_extracted, 1);
    } finally { await reloaded.close(); await secondStore.close(); }
  });
});

test('cave extraction rejects forged or out-of-range loot', async () => {
  await withFarm(async ({ farm }) => {
    const base = { run_id: RUN, site_id: 'cave-north', depth: 1, credits: 1, xp: 1, items: {}, relics: [] };
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, run_id: 'nope' }), { code: 'INVALID_CAVE_RUN' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, site_id: 'moon' }), { code: 'INVALID_CAVE_SITE' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, depth: 0 }), { code: 'INVALID_CAVE_DEPTH' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, depth: CAVE_CONTRACT.max_depth + 1 }), { code: 'INVALID_CAVE_DEPTH' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, credits: CAVE_CONTRACT.run.carry_cap_credits + 1 }), { code: 'INVALID_CAVE_LOOT' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, xp: -1 }), { code: 'INVALID_CAVE_LOOT' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, items: { ore: 1000 } }), { code: 'INVALID_CAVE_LOOT' });
    await assert.rejects(() => farm.settleCaveExtraction(identity, { ...base, relics: ['fake_relic'] }), { code: 'INVALID_CAVE_RELIC' });
    assert.equal(farm.view(identity).credits, 0, 'no partial settlement was persisted');
  });
});

test('cave defeat takes a bounded toll and loses carried loot without touching gear, XP or eligible credits', async () => {
  await withFarm(async ({ farm }) => {
    const account = farm.account(identity);
    Object.assign(account, { credits: 55, payout_eligible_credits: 20, xp: 140 });
    account.inventory.iron_sword = 1; account.inventory.health_potion = 2; account.equipped.weapon = 'iron_sword';
    const input = {
      run_id: RUN, request_id: `${RUN}:death:1`, site_id: 'cave-west', depth: 3,
      carried_credits: 31, carried_items: { ore: 2, crystal: 0, herb: 1, relic: 0 },
    };
    const first = await farm.settleCaveDeath(identity, input);
    // Spendable = 55 - 20 = 35; toll = 10% of spendable, rounded down = 3.
    assert.equal(first.lost_credits, 3);
    assert.equal(first.credits, 52);
    assert.deepEqual(first.carried_lost, { credits: 31, items: { ore: 2, crystal: 0, herb: 1, relic: 0 } });
    const view = farm.view(identity);
    assert.equal(view.credits, 52, 'the balance is not zeroed');
    assert.equal(view.payout_eligible_credits, 20, 'payout-eligible credits are preserved');
    assert.equal(view.xp, 140, 'experience is preserved');
    assert.equal(view.equipment.equipped.weapon, 'iron_sword', 'gear is preserved');
    assert.equal(view.equipment.owned.iron_sword, 1);
    assert.equal(view.inventory.health_potion, 2);
    assert.equal(view.cave.deaths, 1);
    assert.equal(view.stats.cave_deaths, 1);
    const events = view.ledger.filter(event => event.type === 'cave_defeat');
    assert.equal(events.length, 1);
    assert.equal(events[0].details.credits_lost, 3);
    assert.equal(events[0].details.carried_lost_credits, 31);
    assert.equal(events[0].details.preserved_equipment, true);
    // Replay never charges twice.
    const replay = await farm.settleCaveDeath(identity, input);
    assert.equal(replay.lost_credits, 3);
    assert.equal(farm.view(identity).credits, 52);
    assert.equal(farm.view(identity).ledger.filter(event => event.type === 'cave_defeat').length, 1);
  });
});

test('death toll is capped, ignores payout-eligible credits and handles empty wallets', () => {
  assert.equal(CAVE_CONTRACT.run.death_toll_cap, 10);
  assert.equal(caveDeathToll(0, 0), 0);
  assert.equal(caveDeathToll(19, 0), 1);
  assert.equal(caveDeathToll(55, 20), 3);
  assert.equal(caveDeathToll(1000, 0), 10);
  assert.equal(caveDeathToll(1000, 1000), 0, 'payout-eligible credits are never tolled');
  assert.equal(caveDeathToll(25, 20), 0);
  assert.equal(caveDeathToll(-5, 0), 0);
});

test('legacy forfeitCredits now routes through the balanced death settlement', async () => {
  await withFarm(async ({ farm }) => {
    const account = farm.account(identity);
    account.credits = 19;
    const first = await farm.forfeitCredits(identity, { reason: 'cave_defeat', request_id: RUN });
    assert.equal(first.reason, 'cave_defeat');
    assert.equal(first.lost_credits, 1);
    assert.equal(first.credits, 18);
    assert.equal(farm.view(identity).ledger.filter(event => event.type === 'cave_defeat').length, 1);
    const second = await farm.forfeitCredits(identity, { reason: 'cave_defeat', request_id: RUN });
    assert.equal(second.lost_credits, 1, 'replays return the stored settlement');
    assert.equal(farm.view(identity).credits, 18);
    assert.equal(farm.view(identity).ledger.filter(event => event.type === 'cave_defeat').length, 1);
    await assert.rejects(() => farm.forfeitCredits(identity, { reason: 'payout', request_id: RUN }), { code: 'INVALID_REASON' });
  });
});

test('saved farm checkpoints without cave progress load with compatible defaults', async () => {
  await withFarm(async ({ farm, store, directory }) => {
    farm.account(identity);
    farm.state.accounts[identity.key].credits = 42;
    await farm.persist();
    // Simulate an older checkpoint written before cave progress existed.
    if (store.mode === 'json') {
      const file = path.join(directory, 'world-farm.json');
      const saved = JSON.parse(await readFile(file, 'utf8'));
      delete saved.accounts[identity.key].cave;
      delete saved.accounts[identity.key].stats.cave_runs;
      await writeFile(file, JSON.stringify(saved));
    } else {
      delete farm.state.accounts[identity.key].cave;
      delete farm.state.accounts[identity.key].stats.cave_runs;
    }
    const reloaded = new WorldFarm(store, { now: () => 20_000 });
    await reloaded.restore();
    const view = reloaded.view(identity);
    assert.equal(view.credits, 42);
    assert.deepEqual(view.cave, { deepest_depth: 0, entrances: {}, relics: [], runs_extracted: 0, deaths: 0 });
    assert.equal(view.stats.cave_runs, 0);
  });
});

test('legacy economy cave receipts stay internal and never touch wallet or treasury state', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-cave-economy-'));
  const economy = new WorldEconomy(directory, { now: () => 10_000, treasuryAddress: wallet, payoutsEnabled: true, lamportsPerCredit: 25 });
  try {
    await economy.restore();
    const node = RESOURCE_NODES[0];
    await economy.gather('visitor-a', { node_id: node.id }, node.position);
    const before = economy.snapshot('visitor-a');
    assert.ok(before.profile.credits > 0);
    assert.equal(before.treasury.payouts_enabled, true);
    const reward = await economy.awardCave('visitor-a', { run_id: RUN, monster_id: 'warden', amount: 10 });
    assert.equal(reward.reward.source_action, 'cave:monster');
    assert.equal(reward.credits, before.profile.credits + 10);
    const duplicate = await economy.awardCave('visitor-a', { run_id: RUN, monster_id: 'warden', amount: 10 });
    assert.equal(duplicate.already_awarded, true);
    assert.equal(economy.snapshot('visitor-a').profile.credits, before.profile.credits + 10);
    await assert.rejects(() => economy.awardCave('visitor-a', { run_id: RUN, monster_id: 'warden', amount: 999 }), { code: 'INVALID_CAVE_REWARD' });
    const defeat = await economy.forfeitCredits('visitor-a', { run_id: RUN });
    assert.equal(defeat.lost_credits, before.profile.credits + 10);
    assert.equal(economy.snapshot('visitor-a').profile.credits, 0);
    const receipt = economy.snapshot('visitor-a').receipts.find(item => item.source_action === 'cave_defeat');
    assert.equal(receipt.status, 'test_debited');
    assert.equal('wallet_address' in receipt, false);
    assert.equal('amount_lamports' in receipt, false);
    assert.equal('treasury_address' in receipt, false);
    const repeated = await economy.forfeitCredits('visitor-a', { run_id: RUN });
    assert.equal(repeated.already_settled, true);
    assert.equal(economy.snapshot('visitor-a').treasury.public_address, wallet, 'treasury configuration is untouched');
  } finally {
    await economy.close(); await rm(directory, { recursive: true, force: true });
  }
});
