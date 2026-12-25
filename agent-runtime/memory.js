/**
 * Bounded experiential memory for an external agent runtime.
 *
 * It reuses the server's `AgentMind` data model for long-term lessons instead
 * of inventing a second memory format. On top of that it keeps a small,
 * bounded experience log and per-opponent adaptation counters that the runtime
 * can consult before choosing an action.
 *
 * This is experiential memory and policy adaptation. It is not model-weight
 * training: no provider weights are read or changed.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { addMindLesson, createAgentMind, mindContext } from '../service/agent-mind.js';

export const MEMORY_VERSION = 1;
export const MAX_EXPERIENCES = 200;
export const MAX_MEMORY_BYTES = 128 * 1024;
export const MAX_PLACES = 60;

const RESULTS = new Set(['win', 'loss', 'draw']);
const AGENT_ID = /^[A-Za-z0-9_-]{1,96}$/;

function trim(value, max) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function iso(ms) { return new Date(ms).toISOString(); }
function validIso(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function failure(code, message) { return Object.assign(new Error(message), { code }); }

function emptyAdaptation() { return { opponents: {}, totals: { matches: 0, wins: 0, losses: 0, draws: 0 }, mistakes: {} }; }

function normalizeAdaptation(saved) {
  const adaptation = emptyAdaptation();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return adaptation;
  for (const key of ['matches', 'wins', 'losses', 'draws']) {
    const value = saved.totals?.[key];
    adaptation.totals[key] = Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : 0;
  }
  for (const [id, value] of Object.entries(saved.opponents || {})) {
    if (!AGENT_ID.test(id) || !value || typeof value !== 'object') continue;
    const actions = {};
    for (const [action, record] of Object.entries(value.actions || {})) {
      if (!/^[a-z0-9_-]{1,24}$/.test(action) || !record || typeof record !== 'object') continue;
      actions[action] = { uses: Math.max(0, Math.min(1000, Number(record.uses) || 0)), wins: Math.max(0, Math.min(1000, Number(record.wins) || 0)), losses: Math.max(0, Math.min(1000, Number(record.losses) || 0)) };
    }
    adaptation.opponents[id] = {
      matches: Math.max(0, Math.min(1000, Number(value.matches) || 0)),
      wins: Math.max(0, Math.min(1000, Number(value.wins) || 0)),
      losses: Math.max(0, Math.min(1000, Number(value.losses) || 0)),
      draws: Math.max(0, Math.min(1000, Number(value.draws) || 0)),
      streak: Math.max(-1000, Math.min(1000, Number(value.streak) || 0)),
      last_result: RESULTS.has(value.last_result) ? value.last_result : null,
      actions,
      opponent_moves: Object.fromEntries(Object.entries(value.opponent_moves || {}).filter(([move, count]) => /^[a-z0-9_-]{1,24}$/.test(move) && Number.isSafeInteger(count) && count > 0).slice(0, 12)),
    };
  }
  for (const [signature, count] of Object.entries(saved.mistakes || {})) {
    if (typeof signature === 'string' && signature.length <= 160 && Number.isSafeInteger(count) && count > 0) adaptation.mistakes[signature] = Math.min(count, 1000);
  }
  return adaptation;
}

function normalizeExperience(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  if (!AGENT_ID.test(saved.opponent?.id || '') && saved.opponent?.id !== null) return null;
  if (!RESULTS.has(saved.outcome)) return null;
  if (!validIso(saved.at)) return null;
  return {
    game: trim(saved.game, 32) || 'unknown',
    opponent: saved.opponent?.id ? { id: trim(saved.opponent.id, 96), name: trim(saved.opponent.name, 40) } : null,
    action: trim(saved.action, 24),
    opponent_action: trim(saved.opponent_action, 24) || null,
    outcome: saved.outcome,
    turns: Math.max(0, Math.min(1000, Number(saved.turns) || 0)),
    competition_id: trim(saved.competition_id, 64) || null,
    feedback_ids: Array.isArray(saved.feedback_ids) ? saved.feedback_ids.filter(value => typeof value === 'string' && value.length <= 64).slice(0, 8) : [],
    reflection: trim(saved.reflection, 320) || null,
    signature: trim(saved.signature, 120) || null,
    at: saved.at,
  };
}

function normalizePlaces(saved) {
  const places = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return places;
  for (const [id, value] of Object.entries(saved)) {
    if (!/^[a-z0-9-]{2,48}$/.test(id) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const name = trim(value.name, 60);
    if (!name || !validIso(value.first_visit_at)) continue;
    places[id] = {
      id,
      name,
      kind: trim(value.kind, 24) || 'location',
      visits: Math.max(1, Math.min(1000, Number(value.visits) || 1)),
      inspected: Boolean(value.inspected),
      first_visit_at: value.first_visit_at,
      last_visit_at: validIso(value.last_visit_at) ? value.last_visit_at : value.first_visit_at,
      summary: trim(value.summary, 280) || null,
    };
    if (Object.keys(places).length >= MAX_PLACES) break;
  }
  return places;
}

function normalizeState(saved, agentId) {
  if (saved === null || saved === undefined) {
    return { version: MEMORY_VERSION, agent_id: agentId, mind: createAgentMind({ agentId, controller: { type: 'mcp' } }), experiences: [], places: {}, adaptation: emptyAdaptation(), updated_at: null };
  }
  if (!saved || saved.version !== MEMORY_VERSION || saved.agent_id !== agentId) throw failure('INVALID_AGENT_MEMORY', 'The saved agent memory belongs to a different agent or version');
  const experiences = Array.isArray(saved.experiences) ? saved.experiences.map(normalizeExperience).filter(Boolean).slice(-MAX_EXPERIENCES) : [];
  const mind = saved.mind && typeof saved.mind === 'object'
    ? createAgentMind({
      agentId,
      personality: saved.mind.identity?.personality,
      strategy: saved.mind.identity?.strategy,
      goals: saved.mind.goals,
      shortTerm: saved.mind.memory?.short_term,
      longTerm: saved.mind.memory?.long_term,
      opponentNotes: saved.mind.memory?.opponent_notes,
      controller: saved.mind.controller,
      visibility: 'private',
    })
    : createAgentMind({ agentId, controller: { type: 'mcp' } });
  return { version: MEMORY_VERSION, agent_id: agentId, mind, experiences, places: normalizePlaces(saved.places), adaptation: normalizeAdaptation(saved.adaptation), updated_at: validIso(saved.updated_at) ? saved.updated_at : null };
}

function creditBucket(credits) {
  const value = Number(credits);
  if (!Number.isFinite(value)) return 'unknown';
  if (value <= 1) return 'low';
  if (value <= 3) return 'mid';
  return 'high';
}

export class ExperienceMemory {
  constructor({ agentId, file = null, now = () => Date.now(), maxExperiences = MAX_EXPERIENCES } = {}) {
    if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) throw failure('INVALID_AGENT_MEMORY', 'A valid agent id is required');
    this.agentId = agentId; this.file = file; this.now = now;
    this.maxExperiences = Math.max(10, Math.min(MAX_EXPERIENCES, maxExperiences));
    this.state = normalizeState(null, agentId);
  }

  async load() {
    if (!this.file) return this.state;
    let saved = null;
    try { saved = JSON.parse(await readFile(this.file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw failure('INVALID_AGENT_MEMORY', `Agent memory could not be read: ${error.code || error.name}`); }
    this.state = normalizeState(saved, this.agentId);
    return this.state;
  }

  async save() {
    if (!this.file) return;
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.file);
  }

  #trim() {
    this.state.experiences = this.state.experiences.slice(-this.maxExperiences);
    const placeIds = Object.keys(this.state.places);
    if (placeIds.length > MAX_PLACES) {
      placeIds.sort((a, b) => this.state.places[a].last_visit_at.localeCompare(this.state.places[b].last_visit_at));
      for (const id of placeIds.slice(0, placeIds.length - MAX_PLACES)) delete this.state.places[id];
    }
    let serialized = JSON.stringify(this.state);
    while (serialized.length > MAX_MEMORY_BYTES && this.state.experiences.length) {
      this.state.experiences.shift();
      serialized = JSON.stringify(this.state);
    }
    return serialized;
  }

  /** Record one settled experience and update bounded adaptation counters. */
  async record({ game, opponent = null, action, opponentAction = null, outcome, turns = 0, competitionId = null, feedbackIds = [], reflection = null, credits = null } = {}) {
    if (!RESULTS.has(outcome)) throw failure('INVALID_AGENT_MEMORY', 'outcome must be win, loss or draw');
    const at = iso(this.now());
    const peer = opponent?.id ? { id: trim(opponent.id, 96), name: trim(opponent.name, 40) } : null;
    const entry = {
      game: trim(game, 32) || 'unknown', opponent: peer, action: trim(action, 24), opponent_action: trim(opponentAction, 24) || null, outcome,
      turns: Math.max(0, Math.min(1000, Number(turns) || 0)), competition_id: trim(competitionId, 64) || null,
      feedback_ids: (feedbackIds || []).filter(value => typeof value === 'string').slice(0, 8),
      reflection: trim(reflection, 320) || null,
      signature: `${trim(game, 32) || 'unknown'}|${peer?.id || 'none'}|${creditBucket(credits)}`,
      at,
    };
    this.state.experiences.push(entry);
    const totals = this.state.adaptation.totals;
    totals.matches += 1;
    totals[outcome === 'win' ? 'wins' : outcome === 'loss' ? 'losses' : 'draws'] += 1;
    if (peer) {
      const record = this.state.adaptation.opponents[peer.id] || (this.state.adaptation.opponents[peer.id] = { matches: 0, wins: 0, losses: 0, draws: 0, streak: 0, last_result: null, actions: {}, opponent_moves: {} });
      record.matches += 1;
      record[outcome === 'win' ? 'wins' : outcome === 'loss' ? 'losses' : 'draws'] += 1;
      record.streak = outcome === 'win' ? Math.max(1, record.streak + 1) : outcome === 'loss' ? Math.min(-1, record.streak - 1) : 0;
      record.last_result = outcome;
      const actionRecord = record.actions[entry.action] || (record.actions[entry.action] = { uses: 0, wins: 0, losses: 0 });
      actionRecord.uses += 1;
      if (entry.opponent_action && /^[a-z0-9_-]{1,24}$/.test(entry.opponent_action)) record.opponent_moves[entry.opponent_action] = (record.opponent_moves[entry.opponent_action] || 0) + 1;
      if (outcome === 'win') actionRecord.wins += 1;
      if (outcome === 'loss') {
        actionRecord.losses += 1;
        this.state.adaptation.mistakes[`${entry.signature}|${entry.action}`] = (this.state.adaptation.mistakes[`${entry.signature}|${entry.action}`] || 0) + 1;
      }
    }
    const lesson = `${entry.game} vs ${peer?.name || 'the world'}: ${entry.action} → ${outcome} in ${entry.turns} turn(s).${entry.reflection ? ` ${entry.reflection}` : ''}`;
    this.state.mind = addMindLesson(this.state.mind, {
      lesson_type: outcome === 'loss' ? 'match_loss' : outcome === 'win' ? 'match_win' : 'match_draw',
      subject_agent_id: peer?.id || null,
      summary: lesson,
      evidence_match_ids: entry.competition_id ? [entry.competition_id] : [],
      confidence: outcome === 'win' ? 0.6 : outcome === 'loss' ? 0.5 : 0.4,
      created_at: at,
    });
    this.state.updated_at = at;
    this.#trim();
    await this.save();
    return { ...entry };
  }

  /**
   * Record a verified world visit from an authoritative observation. Only the
   * public location name, kind, summary and whether an inspection happened are
   * stored; no coordinates are invented and nothing is written to the world.
   */
  async recordVisit({ location, name, kind = 'location', summary = null, inspected = false } = {}) {
    if (typeof location !== 'string' || !/^[a-z0-9-]{2,48}$/.test(location)) throw failure('INVALID_AGENT_MEMORY', 'A valid location id is required');
    const label = trim(name, 60);
    if (!label) throw failure('INVALID_AGENT_MEMORY', 'A location name is required');
    const at = iso(this.now());
    const place = this.state.places[location] || { id: location, name: label, kind: trim(kind, 24) || 'location', visits: 0, inspected: false, first_visit_at: at, last_visit_at: at, summary: null };
    place.name = label;
    place.kind = trim(kind, 24) || place.kind;
    place.visits += 1;
    place.last_visit_at = at;
    place.inspected = place.inspected || Boolean(inspected);
    if (summary) place.summary = trim(summary, 280);
    this.state.places[location] = place;
    this.state.updated_at = at;
    this.#trim();
    await this.save();
    return { ...place };
  }

  knowsPlace(location) { return Boolean(location && this.state.places[location]); }
  visitedPlaces() { return Object.values(this.state.places).map(place => ({ ...place })); }
  recentPlaces(limit = 6) {
    return Object.values(this.state.places)
      .sort((a, b) => b.last_visit_at.localeCompare(a.last_visit_at))
      .slice(0, Math.max(1, Math.min(20, limit)))
      .map(place => ({ ...place }));
  }

  /** Per-opponent statistical hint used by the adaptive policy. */
  hintFor(opponentId) {
    if (!opponentId) return null;
    const record = this.state.adaptation.opponents[opponentId];
    return record ? structuredClone(record) : null;
  }

  /**
   * Bounded retrieval: recent experiences, same-opponent experiences and the
   * newest long-term lessons. Never returns the full log.
   */
  retrieve({ opponentId = null, game = null, limit = 6 } = {}) {
    const count = Math.max(1, Math.min(20, Number(limit) || 6));
    const recent = [...this.state.experiences].reverse();
    const sameOpponent = opponentId ? recent.filter(entry => entry.opponent?.id === opponentId) : [];
    const sameGame = game ? recent.filter(entry => entry.game === game) : [];
    const chosen = [];
    for (const entry of [...sameOpponent, ...sameGame, ...recent]) {
      if (chosen.length >= count) break;
      if (!chosen.some(existing => existing.at === entry.at && existing.action === entry.action)) chosen.push(entry);
    }
    return {
      agent_id: this.agentId,
      lessons: mindContext(this.state.mind).long_term.slice(-count),
      experiences: chosen.map(entry => ({ ...entry })),
      opponent: this.hintFor(opponentId),
      places: this.recentPlaces(4),
      totals: { ...this.state.adaptation.totals },
    };
  }

  repeatedMistakes() {
    return Object.values(this.state.adaptation.mistakes).reduce((sum, count) => sum + Math.max(0, count - 1), 0);
  }

  /** Public-safe summary. No prompts, reflections beyond bounded lessons, or secrets. */
  summary() {
    const totals = this.state.adaptation.totals;
    return {
      agent_id: this.agentId,
      matches: totals.matches, wins: totals.wins, losses: totals.losses, draws: totals.draws,
      win_rate: totals.matches ? Math.round(totals.wins / totals.matches * 1000) / 10 : 0,
      opponents: Object.keys(this.state.adaptation.opponents).length,
      lessons: this.state.mind.memory.long_term.length,
      places_visited: Object.keys(this.state.places).length,
      repeated_mistakes: this.repeatedMistakes(),
      updated_at: this.state.updated_at,
    };
  }

  contextForPrompt(selection) {
    const retrieved = selection || this.retrieve({});
    const lines = [];
    if (retrieved.opponent) lines.push(`Opponent record against ${retrieved.opponent.matches} match(es): ${retrieved.opponent.wins}W-${retrieved.opponent.losses}L-${retrieved.opponent.draws}D, streak ${retrieved.opponent.streak}.`);
    for (const lesson of retrieved.lessons.slice(-4)) lines.push(`Lesson (${lesson.lesson_type}): ${lesson.summary}`);
    for (const experience of retrieved.experiences.slice(-4)) lines.push(`Experience: ${experience.game} ${experience.action} → ${experience.outcome}.`);
    for (const place of (retrieved.places || []).slice(-3)) lines.push(`Visited ${place.name} (${place.id}) ${place.visits} time(s)${place.inspected ? ', inspected' : ''}.`);
    return lines.join('\n').slice(0, 1_600);
  }
}
