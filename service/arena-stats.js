const VERSION = 2;
const LEGACY_VERSION = 1;
const GAME_KEYS = Object.freeze(['rps', 'tictactoe', 'survival']);
const SURVIVAL_CURSOR_LIMIT = 128;
const ROOM_CURSOR_LIMIT = 512;
const FORM_LIMIT = 12;
const RIVAL_LIMIT = 24;
const DUEL_RESULTS = Object.freeze(['w', 'l', 'd']);
/** Kept in sync with the Survival research rollup in service/arena-survival.js. */
const SURVIVAL_METRICS = Object.freeze([
  'damage_dealt', 'damage_taken', 'attacks_landed', 'target_changes',
  'retreat_count', 'time_alive', 'eliminations', 'times_cornered', 'escapes',
]);

const count = value => (Number.isFinite(value) ? value : 0);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isDuelResult = value => value === null || DUEL_RESULTS.includes(value);
const isFormResult = value => DUEL_RESULTS.includes(value);
const safeKey = value => typeof value === 'string' && value.length > 0 && value.length <= 128
  && value !== '__proto__' && value !== 'constructor' && value !== 'prototype';
const emptyGame = () => ({ matches: 0, draws: 0, decisions: 0 });
const emptyArena = () => ({ matches: 0, wins: 0, losses: 0, draws: 0 });
const emptyDuel = () => ({ streak: 0, best_streak: 0, last_result: null, form: [] });
const emptyRival = () => ({ matches: 0, wins: 0, losses: 0, draws: 0, last_at: null });
const emptyMetrics = () => Object.fromEntries(SURVIVAL_METRICS.map(key => [key, 0]));
const emptySurvival = () => ({
  matches: 0, wins: 0, losses: 0, placement_total: 0,
  latest_final_placement: null, latest_research: null, latest_match_id: null, latest_completed_at: null,
  metrics: emptyMetrics(),
});
const emptyAgent = id => ({
  id, name: null, sprite: null, strategy: null,
  arena: emptyArena(), duel: emptyDuel(), rivals: {}, survival: emptySurvival(),
});
const totalMatches = state => GAME_KEYS.reduce((total, game) => total + state.games[game].matches, 0);
/** Rivalry history stays bounded so the durable document cannot grow with every opponent. */
function trimRivals(agent) {
  const entries = Object.entries(agent.rivals || {});
  if (entries.length <= RIVAL_LIMIT) return;
  entries.sort((a, b) => String(b[1].last_at || '').localeCompare(String(a[1].last_at || '')) || b[1].matches - a[1].matches);
  agent.rivals = Object.fromEntries(entries.slice(0, RIVAL_LIMIT));
}

function emptyState() {
  return {
    version: VERSION,
    updated_at: null,
    games: { rps: emptyGame(), tictactoe: emptyGame(), survival: emptyGame() },
    agents: {},
    cursors: { rooms: {}, survival: [] },
  };
}

function normalize(saved) {
  const state = emptyState();
  if (saved === null || saved === undefined) return state;
  if (typeof saved !== 'object' || Array.isArray(saved) || ![LEGACY_VERSION, VERSION].includes(saved.version)) {
    throw new Error('Invalid Arena cumulative statistics document');
  }
  const legacy = saved.version === LEGACY_VERSION;
  for (const game of GAME_KEYS) {
    const source = saved.games?.[game];
    if (!source || !['matches', 'draws', 'decisions'].every(field => isCount(source[field]))) {
      throw new Error(`Invalid Arena cumulative ${game} totals`);
    }
    if (source.draws > source.matches) throw new Error(`Invalid Arena cumulative ${game} draw total`);
  }
  if (!saved.agents || typeof saved.agents !== 'object' || Array.isArray(saved.agents)
      || !saved.cursors || typeof saved.cursors !== 'object' || Array.isArray(saved.cursors)
      || !saved.cursors.rooms || typeof saved.cursors.rooms !== 'object' || Array.isArray(saved.cursors.rooms)
      || !Array.isArray(saved.cursors.survival)
      || Object.keys(saved.cursors.rooms).length > ROOM_CURSOR_LIMIT
      || saved.cursors.survival.length > SURVIVAL_CURSOR_LIMIT) {
    throw new Error('Invalid Arena cumulative statistics indexes');
  }
  if (typeof saved.updated_at === 'string') state.updated_at = saved.updated_at;
  for (const game of GAME_KEYS) {
    const source = saved.games?.[game];
    if (!source) continue;
    state.games[game] = { matches: count(source.matches), draws: count(source.draws), decisions: count(source.decisions) };
  }
  for (const [id, source] of Object.entries(saved.agents || {})) {
    if (!safeKey(id) || !source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid Arena cumulative agent record');
    const agent = emptyAgent(id);
    for (const field of ['name', 'sprite', 'strategy']) if (typeof source[field] === 'string') agent[field] = source[field];
    for (const field of Object.keys(agent.arena)) {
      if (!isCount(source.arena?.[field])) throw new Error('Invalid Arena cumulative agent record');
      agent.arena[field] = source.arena[field];
    }
    if (agent.arena.wins + agent.arena.losses + agent.arena.draws !== agent.arena.matches) throw new Error('Arena cumulative agent record does not reconcile');
    if (!legacy) {
      const duel = source.duel;
      if (!duel || typeof duel !== 'object' || Array.isArray(duel)
          || !isCount(duel.streak) || !isCount(duel.best_streak)
          || duel.best_streak < duel.streak || !isDuelResult(duel.last_result)
          || !Array.isArray(duel.form) || duel.form.length > FORM_LIMIT
          || !duel.form.every(isFormResult)) {
        throw new Error('Invalid Arena cumulative duel record');
      }
      agent.duel = { streak: duel.streak, best_streak: duel.best_streak, last_result: duel.last_result, form: [...duel.form] };
      const rivals = source.rivals;
      if (!rivals || typeof rivals !== 'object' || Array.isArray(rivals) || Object.keys(rivals).length > RIVAL_LIMIT) {
        throw new Error('Invalid Arena cumulative rivalry index');
      }
      for (const [opponent, record] of Object.entries(rivals)) {
        if (!safeKey(opponent) || !record || typeof record !== 'object' || Array.isArray(record)
            || !['matches', 'wins', 'losses', 'draws'].every(field => isCount(record[field]))
            || (record.last_at !== null && typeof record.last_at !== 'string')) {
          throw new Error('Invalid Arena cumulative rivalry record');
        }
        if (record.wins + record.losses + record.draws !== record.matches) throw new Error('Arena cumulative rivalry record does not reconcile');
        agent.rivals[opponent] = { matches: record.matches, wins: record.wins, losses: record.losses, draws: record.draws, last_at: record.last_at };
      }
    }
    for (const field of ['matches', 'wins', 'losses', 'placement_total']) {
      if (!isCount(source.survival?.[field])) throw new Error('Invalid Arena cumulative Survival record');
      agent.survival[field] = source.survival[field];
    }
    if (agent.survival.wins + agent.survival.losses !== agent.survival.matches) throw new Error('Arena cumulative Survival record does not reconcile');
    for (const field of ['latest_final_placement', 'latest_research', 'latest_match_id', 'latest_completed_at']) {
      if (source.survival?.[field] !== undefined) agent.survival[field] = source.survival[field];
    }
    for (const metric of SURVIVAL_METRICS) {
      if (!isCount(source.survival?.metrics?.[metric])) throw new Error('Invalid Arena cumulative Survival metrics');
      agent.survival.metrics[metric] = source.survival.metrics[metric];
    }
    state.agents[id] = agent;
  }
  for (const [runId, matchId] of Object.entries(saved.cursors?.rooms || {})) {
    if (typeof matchId === 'string') state.cursors.rooms[runId] = matchId;
  }
  state.cursors.survival = Array.isArray(saved.cursors?.survival)
    ? saved.cursors.survival.filter(value => typeof value === 'string').slice(-SURVIVAL_CURSOR_LIMIT)
    : [];
  return state;
}

function completionTime(run, match) {
  return run.state.events?.find(event => event.type === 'GAME_FINISHED' && event.data?.matchId === match.id)?.time || null;
}

/**
 * Durable, monotonic arena rollups. Retained room checkpoints and Survival
 * history are intentionally bounded and live on an ephemeral disk in production,
 * so counts derived from them reset on deploys. This document is stored through
 * WorldStore (Postgres when DATABASE_URL is present) and only ever grows.
 *
 * Every recording pass is idempotent: room runs continue from their last
 * recorded match id and Survival matches are deduplicated by match id.
 */
export class ArenaCumulativeStats {
  constructor(store, { logger = console, now = () => new Date().toISOString() } = {}) {
    this.store = store;
    this.logger = logger;
    this.now = now;
    this.state = emptyState();
    this.persistedMatches = 0;
    this.pendingWrites = 0;
    this.lastSuccessfulWriteAt = null;
    this.lastWriteFailureAt = null;
    this.lastWriteFailed = false;
    this.persistQueue = Promise.resolve();
    this.reconciliationBlocked = false;
  }

  async restore() {
    const saved = await this.store.load();
    this.state = normalize(saved);
    this.persistedMatches = totalMatches(this.state);
    return this.state;
  }

  persist({reconcile} = {}) {
    this.pendingWrites++;
    const task = this.persistQueue.then(async () => {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (this.reconciliationBlocked) await this.reconcileConflict(reconcile);
            const matches = totalMatches(this.state);
            await this.store.save(this.state);
            this.persistedMatches = Math.max(this.persistedMatches, matches);
            this.lastSuccessfulWriteAt = this.now();
            this.lastWriteFailed = false;
            this.reconciliationBlocked = false;
            return;
          } catch (error) {
            if (error.code !== 'STALE_WORLD_STATE' || !reconcile || attempt === 2) throw error;
            this.reconciliationBlocked = true;
          }
        }
      } catch (error) {
        this.lastWriteFailureAt = this.now();
        this.lastWriteFailed = true;
        throw error;
      } finally { this.pendingWrites--; }
    });
    this.persistQueue = task.catch(() => {});
    return task;
  }

  async reconcileConflict(reconcile) {
    if (!reconcile) throw Object.assign(new Error('Arena reconciliation requires retained match sources'), {code: 'ARENA_RECONCILIATION_REQUIRED'});
    const previous = this.state;
    const latest = normalize(await this.store.load());
    this.state = latest;
    try {
      const {rooms, survival} = reconcile();
      this.recordRooms(rooms);
      this.recordSurvival(survival);
      const roomEvidence = new Map((rooms || []).map(run => [run.runId, new Set((run.state?.matches || []).map(match => match.id))]));
      const survivalEvidence = new Set((survival || []).map(item => item.match_id));
      for (const [runId, matchId] of Object.entries(previous.cursors.rooms)) {
        if (this.state.cursors.rooms[runId] !== matchId && !roomEvidence.get(runId)?.has(matchId)) {
          throw Object.assign(new Error('Retained Arena sources do not cover a local room cursor'), {code: 'ARENA_RECONCILIATION_GAP', game: 'rooms'});
        }
      }
      for (const matchId of previous.cursors.survival) {
        if (!this.state.cursors.survival.includes(matchId) && !survivalEvidence.has(matchId)) {
          throw Object.assign(new Error('Retained Arena sources do not cover a local Survival result'), {code: 'ARENA_RECONCILIATION_GAP', game: 'survival'});
        }
      }
      // If bounded source history cannot account for the in-memory totals,
      // fail closed. Replacing the row would silently discard settled results.
      for (const game of GAME_KEYS) {
        if (this.state.games[game].matches < previous.games[game].matches) {
          throw Object.assign(new Error('Retained Arena sources cannot reconcile all unsettled writes'), {code: 'ARENA_RECONCILIATION_GAP', game});
        }
      }
    } catch (error) {
      this.state = previous;
      throw error;
    }
  }

  health() {
    const inMemoryMatches = totalMatches(this.state);
    return {
      status: this.lastWriteFailed ? 'degraded' : 'ok',
      durable_matches: this.persistedMatches,
      in_memory_matches: inMemoryMatches,
      reconciliation_lag_matches: Math.max(0, inMemoryMatches - this.persistedMatches),
      reconciliation_pending: inMemoryMatches > this.persistedMatches,
      pending_writes: this.pendingWrites,
      last_successful_write_at: this.lastSuccessfulWriteAt,
      last_write_failure_at: this.lastWriteFailureAt,
    };
  }

  snapshot() { return structuredClone(this.state); }

  hasMatches() {
    return GAME_KEYS.some(game => this.state.games[game].matches > 0);
  }

  agent(id) {
    if (!safeKey(id)) throw new Error('Invalid Arena agent id');
    if (!Object.prototype.hasOwnProperty.call(this.state.agents, id)) this.state.agents[id] = emptyAgent(id);
    return this.state.agents[id];
  }

  touch(completedAt) {
    if (typeof completedAt !== 'string' || !completedAt) return;
    if (!this.state.updated_at || completedAt > this.state.updated_at) this.state.updated_at = completedAt;
  }

  /** Records every newly settled RPS/Tic-Tac-Toe match from retained runs. */
  recordRooms(runs = []) {
    const additions = [];
    const cursors = { ...this.state.cursors.rooms };
    for (const run of runs) {
      if (!run?.runId || !run.state) continue;
      const matches = (run.state.matches || []).filter(match => match.status === 'settled');
      let start = 0;
      const cursor = cursors[run.runId];
      if (cursor) {
        const index = matches.findIndex(match => match.id === cursor);
        if (index >= 0) start = index + 1;
      }
      for (const match of matches.slice(start)) {
        additions.push({ run, match, time: completionTime(run, match) || '' });
      }
      if (matches.length) cursors[run.runId] = matches.at(-1).id;
    }
    // Streaks and rivalries are order-sensitive. Apply newly settled matches in
    // completion order even when several retained runs arrive in one pass.
    additions.sort((a, b) => a.time.localeCompare(b.time));
    for (const { run, match } of additions) this.recordVersus(run, match);
    this.state.cursors.rooms = cursors;
    // Cursors are only dropped by the bounded retention window. Deleting a
    // cursor merely because this call did not include its run would let a
    // later pass recount an entire retained run.
    const retained = Object.entries(this.state.cursors.rooms);
    if (retained.length > ROOM_CURSOR_LIMIT) this.state.cursors.rooms = Object.fromEntries(retained.slice(-ROOM_CURSOR_LIMIT));
    return additions.length;
  }

  recordVersus(run, match) {
    const game = run.game === 'tictactoe' ? 'tictactoe' : 'rps';
    const summary = this.state.games[game];
    summary.matches++;
    if (match.result === 'draw') summary.draws++;
    summary.decisions += game === 'tictactoe' ? (match.moves?.length || 0) : Object.keys(match.reveals || {}).length;
    const players = Array.isArray(match.players) ? match.players : [];
    const winnerId = match.result === 'a' || match.result === 'b' ? players[match.result === 'a' ? 0 : 1] : null;
    const resultFor = id => (match.result === 'draw' ? 'd' : winnerId === id ? 'w' : 'l');
    const completedAt = completionTime(run, match);
    for (const id of players) {
      if (!safeKey(id)) continue;
      const agent = this.agent(id);
      const source = run.state.agents?.find(candidate => candidate.id === id);
      if (source) {
        if (typeof source.name === 'string') agent.name = source.name;
        if (typeof source.sprite === 'string') agent.sprite = source.sprite;
        if (typeof source.strategy === 'string') agent.strategy = source.strategy;
      }
      agent.arena.matches++;
      if (match.result === 'draw') agent.arena.draws++;
      else if (winnerId === id) agent.arena.wins++;
      else agent.arena.losses++;
      const result = resultFor(id);
      agent.duel.last_result = result;
      agent.duel.form = [...agent.duel.form, result].slice(-FORM_LIMIT);
      agent.duel.streak = result === 'w' ? agent.duel.streak + 1 : 0;
      if (agent.duel.streak > agent.duel.best_streak) agent.duel.best_streak = agent.duel.streak;
    }
    if (players.length === 2 && players[0] !== players[1] && safeKey(players[0]) && safeKey(players[1])) {
      const [a, b] = players;
      for (const [owner, opponent] of [[a, b], [b, a]]) {
        const agent = this.agent(owner);
        const rival = Object.prototype.hasOwnProperty.call(agent.rivals, opponent) ? agent.rivals[opponent] : (agent.rivals[opponent] = emptyRival());
        rival.matches++;
        const result = resultFor(owner);
        if (result === 'd') rival.draws++;
        else if (result === 'w') rival.wins++;
        else rival.losses++;
        if (completedAt) rival.last_at = completedAt;
        trimRivals(agent);
      }
    }
    this.touch(completedAt);
  }

  /** Records every Survival result that was not already counted. */
  recordSurvival(items = []) {
    const seen = new Set(this.state.cursors.survival);
    let recorded = 0;
    for (const item of items) {
      if (!item || typeof item.match_id !== 'string' || seen.has(item.match_id)) continue;
      seen.add(item.match_id);
      const summary = this.state.games.survival;
      summary.matches++;
      const completedAt = typeof item.completed_at === 'string' ? item.completed_at : null;
      let decisions = 0;
      for (const result of item.agents || []) {
        if (!result?.id) continue;
        const agent = this.agent(result.id);
        if (typeof result.name === 'string') agent.name = result.name;
        if (typeof result.sprite === 'string') agent.sprite = result.sprite;
        if (typeof result.strategy === 'string') agent.strategy = result.strategy;
        const won = result.won === true || item.winner_id === result.id;
        agent.survival.matches++;
        if (won) agent.survival.wins++;
        else agent.survival.losses++;
        const metrics = result.metrics || {};
        for (const metric of SURVIVAL_METRICS) {
          const value = count(metrics[metric]);
          agent.survival.metrics[metric] += value;
          if (metric === 'attacks_landed' || metric === 'target_changes') decisions += value;
        }
        const placement = metrics.final_placement;
        agent.survival.placement_total += Number.isFinite(placement) ? placement : 20;
        if (Number.isFinite(placement)) agent.survival.latest_final_placement = placement;
        if (completedAt && (!agent.survival.latest_completed_at || completedAt >= agent.survival.latest_completed_at)) {
          agent.survival.latest_completed_at = completedAt;
          agent.survival.latest_match_id = item.match_id;
          agent.survival.latest_research = typeof result.research === 'string' ? result.research : null;
        }
      }
      summary.decisions += decisions;
      this.touch(completedAt);
      recorded++;
    }
    this.state.cursors.survival = [...seen].slice(-SURVIVAL_CURSOR_LIMIT);
    return recorded;
  }

  survivalView(agent) {
    return {
      matches: agent.survival.matches,
      wins: agent.survival.wins,
      losses: agent.survival.losses,
      ...agent.survival.metrics,
      average_placement: agent.survival.matches
        ? Math.round(agent.survival.placement_total / agent.survival.matches * 10) / 10
        : null,
      latest_placement: agent.survival.latest_final_placement,
      latest_research: agent.survival.latest_research,
    };
  }

  /** One agent's real head-to-head duel record, strongest rivalries first. */
  rivalriesFor(agentId) {
    const agent = Object.prototype.hasOwnProperty.call(this.state.agents, agentId) ? this.state.agents[agentId] : undefined;
    if (!agent) return [];
    return Object.entries(agent.rivals)
      .map(([opponentId, record]) => {
        const opponent = this.state.agents[opponentId];
        return {
          opponent: { id: opponentId, name: opponent?.name || opponentId },
          matches: record.matches,
          wins: record.wins,
          losses: record.losses,
          draws: record.draws,
          last_at: record.last_at,
        };
      })
      .sort((a, b) => b.matches - a.matches || String(b.last_at || '').localeCompare(String(a.last_at || '')))
      .slice(0, 8);
  }

  /** Deduplicated public rivalries, with the lower agent id always as `a`. */
  topRivalries(limit = 12) {
    const seen = new Set();
    const rows = [];
    for (const agent of Object.values(this.state.agents)) {
      for (const [opponentId, record] of Object.entries(agent.rivals)) {
        if (!safeKey(opponentId) || opponentId === agent.id) continue;
        const key = [agent.id, opponentId].sort().join('\u0000');
        if (seen.has(key)) continue;
        seen.add(key);
        const opponent = this.state.agents[opponentId];
        const agentFirst = agent.id < opponentId;
        const a = agentFirst ? { id: agent.id, name: agent.name || agent.id } : { id: opponentId, name: opponent?.name || opponentId };
        const b = agentFirst ? { id: opponentId, name: opponent?.name || opponentId } : { id: agent.id, name: agent.name || agent.id };
        rows.push({
          a,
          b,
          matches: record.matches,
          a_wins: agentFirst ? record.wins : record.losses,
          b_wins: agentFirst ? record.losses : record.wins,
          draws: record.draws,
          last_at: record.last_at,
        });
      }
    }
    return rows
      .sort((x, y) => y.matches - x.matches || String(y.last_at || '').localeCompare(String(x.last_at || '')))
      .slice(0, limit);
  }

  /** Overlays durable totals onto live profiles while preserving presence and memory. */
  applyProfiles(profiles = []) {
    return profiles.map(profile => {
      const agent = Object.prototype.hasOwnProperty.call(this.state.agents, profile.id) ? this.state.agents[profile.id] : undefined;
      if (!agent) return profile;
      const matches = agent.arena.matches + agent.survival.matches;
      if (!matches) return profile;
      return {
        ...profile,
        matches,
        wins: agent.arena.wins + agent.survival.wins,
        losses: agent.arena.losses + agent.survival.losses,
        draws: agent.arena.draws,
        scope: 'cumulative all-time arena results',
        streak: { current: agent.duel.streak, best: agent.duel.best_streak, last: agent.duel.last_result, form: [...agent.duel.form] },
        rivalries: this.rivalriesFor(agent.id),
        survival: agent.survival.matches ? this.survivalView(agent) : profile.survival,
      };
    });
  }

  /**
   * Returns cumulative totals when any match has been recorded, otherwise the
   * existing retained-run statistics so a fresh deployment still renders.
   */
  statistics(base, profiles = base?.agents || []) {
    if (!this.hasMatches()) return { ...base, cumulative: false, rivalries: [] };
    const identities = new Map((profiles || []).map(profile => [profile.id, profile]));
    const agents = Object.values(this.state.agents)
      .filter(agent => agent.arena.matches + agent.survival.matches > 0)
      .map(agent => {
        const identity = identities.get(agent.id) || {
          id: agent.id, name: agent.name || agent.id, sprite: agent.sprite || '', strategy: agent.strategy || 'analyst',
          recentWinner: false, roomId: null, arenaStatus: 'queued', memory: [], latestMatch: null,
        };
        const merged = this.applyProfiles([identity])[0];
        return { ...merged, win_rate: merged.matches ? Math.round(merged.wins / merged.matches * 1000) / 10 : 0 };
      })
      .sort((a, b) => b.wins - a.wins || b.matches - a.matches || String(a.name).localeCompare(String(b.name)));
    const games = structuredClone(this.state.games);
    return {
      ...base,
      scope: 'cumulative all-time arena results',
      cumulative: true,
      updated_at: this.state.updated_at,
      totals: {
        matches: games.rps.matches + games.tictactoe.matches + games.survival.matches,
        decisions: games.rps.decisions + games.tictactoe.decisions + games.survival.decisions,
        draws: games.rps.draws + games.tictactoe.draws,
      },
      games,
      agents,
      rivalries: this.topRivalries(),
    };
  }
}
