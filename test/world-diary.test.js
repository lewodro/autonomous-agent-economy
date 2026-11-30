import test from 'node:test';
import assert from 'node:assert/strict';
import { CAVE_CREATURES, loadBestiary, parseBestiary, recordCreature, saveBestiary } from '../web/dist/world/bestiary.js';
import { DIARY_STORAGE_KEY, addMetAgent, loadDiary, mergeServerQuests, parseDiary, saveDiary, setQuestStatus } from '../web/dist/world/diary.js';
import { QUESTS, questEvidence, questProgress } from '../web/dist/world/quests.js';
import { WORLD_QUESTS } from '../service/world-quests.js';
import { CAMP_SITES, LANDMARKS, QUEST_GIVER, collides } from '../web/dist/world/map.js';
import { TUTORIAL_SLIDES, TUTORIAL_PAGES, tutorialStepLabel } from '../web/dist/world/tutorial.js';

function fakeStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

test('the tutorial sign keeps illustrated steps separate from quests', () => {
  assert.equal(TUTORIAL_SLIDES.length, 9);
  assert.deepEqual(TUTORIAL_SLIDES.map(slide => slide.step), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(TUTORIAL_SLIDES.map(slide => slide.id), ['welcome', 'plaza', 'movement', 'agents', 'arena', 'bazaar', 'wilds', 'diary', 'wallet']);
  assert.equal(new Set(TUTORIAL_SLIDES.map(slide => slide.id)).size, 9);
  assert.equal(tutorialStepLabel(0), 'STEP 1 OF 9');
  assert.equal(tutorialStepLabel(8), 'STEP 9 OF 9');
  assert.equal(TUTORIAL_PAGES.length, TUTORIAL_SLIDES.length);
  assert.ok(TUTORIAL_SLIDES[0].title.includes('LAST SEAT'));
  assert.ok(TUTORIAL_SLIDES.find(slide => slide.id === 'agents')?.title.includes('AGENTS'));
  assert.ok(TUTORIAL_SLIDES.find(slide => slide.id === 'wallet')?.title.includes('SOL'));
  for (const slide of TUTORIAL_SLIDES) {
    assert.ok(slide.points.length >= 2, `${slide.id} has supporting points`);
    assert.ok(slide.summary.length > 16 && slide.body.length > 60, `${slide.id} is explained`);
    assert.match(slide.accent, /^#[0-9a-f]{6}$/);
  }
  const sign = LANDMARKS.find(landmark => landmark.id === 'tutorial-sign');
  assert.ok(sign && sign.type === 'zone');
});

test('client and server quest definitions stay aligned', () => {
  assert.deepEqual(QUESTS.map(quest => quest.id), WORLD_QUESTS.map(quest => quest.id));
  assert.deepEqual(QUESTS.map(quest => quest.reward_credits), WORLD_QUESTS.map(quest => quest.reward_credits));
  assert.deepEqual([...QUESTS[0].requirement.camp_ids].sort(), CAMP_SITES.map(site => site.id).sort());
  assert.deepEqual(QUESTS[2].requirement.creature_kinds, CAVE_CREATURES.map(creature => creature.kind));
});

test('the quest giver stands on walkable plaza ground and is interactable', () => {
  assert.equal(collides(QUEST_GIVER.position), false);
  const landmark = LANDMARKS.find(landmark => landmark.id === QUEST_GIVER.id);
  assert.ok(landmark);
  assert.equal(landmark.type, 'quest');
  assert.equal(landmark.prompt, 'Talk to Marlow');
});

test('quest progress follows the local diary without inventing evidence', () => {
  const camps = QUESTS.find(quest => quest.kind === 'camps');
  const empty = { discovered: new Set(), metAgents: [], creatures: [] };
  assert.equal(questProgress(camps, empty).ready, false);
  assert.equal(questProgress(camps, empty).label, '0 / 8 camps');
  assert.equal(questEvidence(camps, empty).camp_ids.length, 0);
  const full = { discovered: new Set(CAMP_SITES.map(site => site.id)), metAgents: [], creatures: [] };
  assert.equal(questProgress(camps, full).ready, true);
  assert.equal(questEvidence(camps, full).camp_ids.length, 8);
  const agents = QUESTS.find(quest => quest.kind === 'agents');
  assert.equal(questProgress(agents, { ...empty, metAgents: ['founder', 'trader', 'founder'] }).ready, false);
  assert.equal(questProgress(agents, { ...empty, metAgents: ['founder', 'trader', 'analyst'] }).ready, true);
  const creatures = QUESTS.find(quest => quest.kind === 'creatures');
  assert.equal(questProgress(creatures, { ...empty, creatures: ['bat', 'bat', 'stone', 'dragon'] }).ready, false);
  assert.equal(questProgress(creatures, { ...empty, creatures: ['bat', 'crawler', 'stone', 'grizzly'] }).ready, true);
});

test('bestiary only keeps authored kinds and records a sighting once', () => {
  const storage = fakeStorage();
  assert.deepEqual(parseBestiary(['bat', 'dragon', 'bat', 'crawler', 4]), ['bat', 'crawler']);
  assert.equal(recordCreature('bat', storage), true);
  assert.equal(recordCreature('bat', storage), false, 'repeat sightings do not duplicate the entry');
  assert.equal(recordCreature('dragon', storage), false);
  assert.equal(recordCreature('crawler', storage), true);
  assert.deepEqual(loadBestiary(storage), ['bat', 'crawler']);
  saveBestiary(['stone', 'bat'], storage);
  assert.deepEqual(loadBestiary(storage), ['stone', 'bat']);
});

test('diary stores met agents, quest status and server completions', () => {
  const storage = fakeStorage();
  let diary = loadDiary(storage);
  const first = addMetAgent(diary, 'founder', 10);
  assert.equal(first.added, true);
  diary = saveDiary(first.state, storage);
  assert.equal(addMetAgent(diary, 'founder', 11).added, false);
  assert.equal(loadDiary(storage).agents.length, 1);
  assert.equal(DIARY_STORAGE_KEY, 'agent-world-diary-v1');
  diary = setQuestStatus(diary, 'outer-loop-camps', 'active', 20);
  assert.equal(diary.quests['outer-loop-camps'].status, 'active');
  assert.equal(setQuestStatus(diary, 'outer-loop-camps', 'complete', 30).quests['outer-loop-camps'].completed_at, 30);
  const completed = mergeServerQuests(diary, { 'plaza-faces': {}, 'unknown-quest': {} }, 40);
  assert.equal(completed.quests['plaza-faces'].status, 'complete');
  assert.equal(completed.quests['unknown-quest'], undefined);
  assert.equal(mergeServerQuests(completed, {}, 50), completed, 'an unchanged server list keeps the same diary');
});

test('edited or stale diary storage is ignored', () => {
  const parsed = parseDiary({ agents: ['founder', '../escape', 'founder', 'trader'], quests: { 'outer-loop-camps': { status: 'imaginary' }, 'bad-id': { status: 'active' } } });
  assert.deepEqual(parsed.agents, ['founder', 'trader']);
  assert.deepEqual(parsed.quests, {});
});
