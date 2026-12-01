import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorldFarm } from '../service/world-farm.js';
import { WorldStore } from '../service/world-store.js';
import { QUEST_CAMP_IDS, WORLD_QUESTS, questById, verifyQuestEvidence } from '../service/world-quests.js';
import { CAMP_SITES } from '../web/dist/world/map.js';

const guest = { key: 'guest:quest-visitor', provider: 'guest' };

async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-quests-'));
  const store = new WorldStore({ directory });
  await store.open();
  const farm = new WorldFarm(store, { random: () => 0.5 });
  await farm.restore();
  return {
    farm,
    close: async () => { await farm.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

test('server camp quest ids match every authored camp', () => {
  assert.deepEqual([...QUEST_CAMP_IDS].sort(), CAMP_SITES.map(site => site.id).sort());
  assert.equal(new Set(QUEST_CAMP_IDS).size, CAMP_SITES.length);
});

test('quest definitions are unique and reward real internal credits', () => {
  assert.equal(new Set(WORLD_QUESTS.map(quest => quest.id)).size, WORLD_QUESTS.length);
  for (const quest of WORLD_QUESTS) {
    assert.ok(quest.title && quest.objective && quest.description);
    assert.ok(Number.isSafeInteger(quest.reward_credits) && quest.reward_credits > 0);
  }
  assert.equal(questById('outer-loop-camps').reward_credits, 3);
  assert.equal(questById('missing-quest'), null);
});

test('camp evidence must include every camp exactly once', () => {
  const quest = questById('outer-loop-camps');
  assert.equal(verifyQuestEvidence(quest, { camp_ids: [...QUEST_CAMP_IDS] }).ok, true);
  assert.equal(verifyQuestEvidence(quest, { camp_ids: QUEST_CAMP_IDS.slice(1) }).code, 'QUEST_INCOMPLETE');
  assert.equal(verifyQuestEvidence(quest, { camp_ids: [...QUEST_CAMP_IDS, QUEST_CAMP_IDS[0]] }).ok, true, 'duplicates collapse safely');
  assert.equal(verifyQuestEvidence(quest, {}).code, 'QUEST_INCOMPLETE');
  assert.equal(verifyQuestEvidence(quest, null).code, 'INVALID_EVIDENCE');
});

test('agent and creature evidence needs distinct safe ids', () => {
  const agents = questById('plaza-faces');
  assert.equal(verifyQuestEvidence(agents, { agent_ids: ['founder', 'trader', 'analyst'] }).ok, true);
  assert.equal(verifyQuestEvidence(agents, { agent_ids: ['founder', 'founder', 'trader'] }).code, 'QUEST_INCOMPLETE');
  assert.equal(verifyQuestEvidence(agents, { agent_ids: ['founder', '../escape', 'trader'] }).code, 'QUEST_INCOMPLETE');
  const creatures = questById('wings-in-the-dark');
  assert.equal(verifyQuestEvidence(creatures, { creature_kinds: ['bat', 'crawler', 'stone', 'grizzly'] }).ok, true);
  assert.equal(verifyQuestEvidence(creatures, { creature_kinds: ['bat', 'bat', 'stone', 'grizzly'] }).code, 'QUEST_INCOMPLETE');
  assert.equal(verifyQuestEvidence(creatures, { creature_kinds: ['bat', 'crawler', 'stone', 'dragon'] }).code, 'QUEST_INCOMPLETE');
});

test('a completed quest pays its credits once and replays idempotently', async () => {
  const { farm, close } = await setup();
  try {
    const evidence = { camp_ids: [...QUEST_CAMP_IDS] };
    const request = { quest_id: 'outer-loop-camps', evidence, request_id: 'quest-camps-0001' };
    const first = await farm.awardQuest(guest, request);
    assert.equal(first.quest.reward_credits, 3);
    assert.equal(first.account.credits, 3);
    assert.deepEqual(first.account.quests['outer-loop-camps'].status, 'complete');
    const replay = await farm.awardQuest(guest, request);
    assert.equal(replay.event_id, first.event_id);
    assert.equal(replay.account.credits, 3, 'a retry never pays twice');
    await assert.rejects(() => farm.awardQuest(guest, { quest_id: 'outer-loop-camps', request_id: 'quest-camps-0002' }), { code: 'QUEST_ALREADY_COMPLETED' });
    assert.equal(farm.state.ledger.filter(event => event.type === 'quest_completed').length, 1);
  } finally { await close(); }
});

test('quest progress survives a farm restart', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'world-quests-persist-'));
  try {
    const firstStore = new WorldStore({ directory });
    await firstStore.open();
    const first = new WorldFarm(firstStore, { random: () => 0.5 });
    await first.restore();
    await first.awardQuest(guest, { quest_id: 'outer-loop-camps', request_id: 'quest-persist-001' });
    await first.close();
    const secondStore = new WorldStore({ directory });
    await secondStore.open();
    const second = new WorldFarm(secondStore, { random: () => 0.5 });
    await second.restore();
    const account = second.snapshot(guest).account;
    assert.equal(account.credits, 3);
    assert.equal(account.quests['outer-loop-camps'].status, 'complete');
    await second.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});
