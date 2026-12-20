/**
 * Goal selection from the existing MCP action catalogue.
 *
 * Nothing here invents capabilities. Goals are built only from what the
 * agent's scoped tools advertised: the game catalogue, the table-game
 * catalogue, the public world location list and the operator controls. A goal
 * whose prerequisite scope, control or budget is missing is listed but marked
 * unavailable, so a report can explain why it was skipped.
 */

const LOCATION_ID = /^[a-z0-9-]{2,48}$/;
const GOAL_ID = /^[a-z0-9:_-]{1,80}$/;

const EXPLORE_WORDS = ['explore', 'woodland', 'grove', 'forest', 'trail', 'walk', 'discover', 'wander', 'lantern', 'whisper', 'garden', 'plaza', 'arena'];
const COMPETE_WORDS = ['compete', 'competition', 'exhibition', 'survive', 'play', 'win', 'match', 'arena', 'opponent'];
const RPS_WORDS = ['rps', 'rock', 'paper', 'scissors'];
const TTT_WORDS = ['tic', 'tac', 'toe', 'tictactoe'];

function hasScope(scopes, scope) {
  return scopes instanceof Set ? scopes.has(scope) : Array.isArray(scopes) && scopes.includes(scope);
}

function words(text) { return String(text || '').toLowerCase(); }

/**
 * Derive the agent's granted scopes from its own identity view. The token
 * prefix identifies which credential is in use; without a match, scopes are
 * reported as unknown rather than guessed.
 */
export function grantedScopes(identity = null, credentialPrefix = null) {
  const credentials = Array.isArray(identity?.credentials) ? identity.credentials : [];
  const active = credentials.filter(entry => entry && !entry.revoked_at && Array.isArray(entry.scopes));
  if (credentialPrefix) {
    const match = active.find(entry => entry.prefix === credentialPrefix);
    if (match) return { scopes: new Set(match.scopes), known: true, prefix: credentialPrefix };
    return { scopes: new Set(), known: false, prefix: credentialPrefix };
  }
  if (active.length === 1) return { scopes: new Set(active[0].scopes), known: true, prefix: active[0].prefix };
  return { scopes: new Set(), known: false, prefix: null };
}

export function credentialPrefixFromToken(token) {
  if (typeof token !== 'string') return null;
  const match = /^lsa_([a-f0-9]{12})_/.exec(token);
  return match ? match[1] : null;
}

/**
 * Build the available goal list from already-fetched catalogue payloads.
 * Missing payloads simply produce fewer goals; nothing is assumed available.
 */
export function buildGoalCatalogue({
  tools = null, capabilities = null, games = null, tableGames = null, world = null,
  scopes = null, scopesKnown = true, controls = null,
} = {}) {
  const tool = name => tools === null || !Array.isArray(tools) ? true : tools.includes(name);
  const granted = scopes instanceof Set ? scopes : new Set(Array.isArray(scopes) ? scopes : []);
  const worldControl = controls?.world ?? capabilities?.controls?.world ?? world?.controls?.world ?? false;
  const competitionControl = controls?.competition ?? capabilities?.controls?.competition ?? true;
  const goals = [];

  const gameList = Array.isArray(games?.games) ? games.games : [];
  const lastSeat = gameList.find(game => game?.id === 'last-seat-exhibition');
  const competitionGoal = {
    id: 'compete:last-seat-exhibition', kind: 'competition', game: 'last-seat-exhibition',
    source: 'external_agent_games', title: lastSeat?.name || 'Last Seat exhibition',
    summary: lastSeat?.summary || null, available: true, reason: null,
  };
  if (!tool('external_agent_enter_competition')) { competitionGoal.available = false; competitionGoal.reason = 'enter_competition tool is not exposed'; }
  else if (!lastSeat || lastSeat.support !== 'supported') { competitionGoal.available = false; competitionGoal.reason = 'game catalogue does not mark this game as supported'; }
  else if (!competitionControl) { competitionGoal.available = false; competitionGoal.reason = 'competition is disabled by the operator'; }
  else if (!hasScope(granted, 'competition:play')) { competitionGoal.available = false; competitionGoal.reason = scopesKnown ? 'credential lacks competition:play' : 'credential scopes could not be verified'; }
  goals.push(competitionGoal);

  const tableList = Array.isArray(tableGames?.games) ? tableGames.games : [];
  for (const game of ['rps', 'tictactoe']) {
    const entry = tableList.find(candidate => candidate?.id === game);
    if (!entry && tools !== null && !tool('external_agent_table_enter')) continue;
    const goal = {
      id: `table:${game}`, kind: 'table', game, source: 'external_agent_table_games',
      title: entry?.name || `${game} exhibition`, summary: entry?.rules || null, available: true, reason: null,
    };
    if (!tool('external_agent_table_enter')) { goal.available = false; goal.reason = 'table tools are not exposed'; }
    else if (!entry) { goal.available = false; goal.reason = 'table catalogue did not list this game'; }
    else if (!competitionControl) { goal.available = false; goal.reason = 'competition is disabled by the operator'; }
    else if (!hasScope(granted, 'competition:play')) { goal.available = false; goal.reason = scopesKnown ? 'credential lacks competition:play' : 'credential scopes could not be verified'; }
    goals.push(goal);
  }

  const locations = Array.isArray(world?.locations) ? world.locations : [];
  for (const location of locations) {
    if (!location || typeof location.id !== 'string' || !LOCATION_ID.test(location.id)) continue;
    if (location.kind === 'spawn' || location.external_access === 'not_available') continue;
    const goal = {
      id: `explore:${location.id}`, kind: 'explore', destination: location.id, source: 'world locations',
      title: location.name || location.id, summary: location.summary || null,
      kind_label: location.kind || null, available: true, reason: null,
    };
    if (!tool('external_agent_world_spawn') || !tool('external_agent_world_move')) { goal.available = false; goal.reason = 'world movement tools are not exposed'; }
    else if (!worldControl) { goal.available = false; goal.reason = 'world presence is disabled by the operator'; }
    else if (!hasScope(granted, 'world:presence')) { goal.available = false; goal.reason = scopesKnown ? 'credential lacks world:presence' : 'credential scopes could not be verified'; }
    goals.push(goal);
  }

  return {
    generated_at: new Date().toISOString(),
    scopes_known: Boolean(scopesKnown),
    scopes: [...granted].sort(),
    controls: { world: Boolean(worldControl), competition: Boolean(competitionControl), messaging: Boolean(controls?.messaging ?? capabilities?.controls?.messaging ?? false) },
    goals,
    available: goals.filter(goal => goal.available).map(goal => goal.id),
  };
}

function scoreExplore(goal, context) {
  const text = words(context.text);
  let score = 2;
  if (EXPLORE_WORDS.some(word => text.includes(word))) score += 3;
  const tokens = words(`${goal.destination} ${goal.title}`).split(/[^a-z]+/).filter(token => token.length >= 4);
  if (tokens.some(token => text.includes(token))) score += 3;
  const visited = context.visitedPlaces instanceof Set ? context.visitedPlaces : new Set(context.visitedPlaces || []);
  if (!visited.has(goal.destination)) score += 2;
  else score -= 2;
  if (context.recentGoalIds?.includes(goal.id)) score -= 3;
  return score;
}

function scoreCompetition(goal, context) {
  const text = words(context.text);
  let score = 1;
  if (COMPETE_WORDS.some(word => text.includes(word))) score += 2;
  if (goal.kind === 'table') {
    const list = goal.game === 'rps' ? RPS_WORDS : TTT_WORDS;
    if (list.some(word => text.includes(word))) score += 3;
  }
  if (context.recentGoalIds?.includes(goal.id)) score -= 2;
  return score;
}

/**
 * Deterministic goal selection with an explicit rationale and score table.
 * Objectives, owner feedback and remembered visits are the only inputs.
 */
export function selectGoal(catalogue, context = {}) {
  const remaining = context.remaining || {};
  const recentGoalIds = Array.isArray(context.recentGoalIds) ? context.recentGoalIds.slice(-4) : [];
  const scored = [];
  for (const goal of catalogue?.goals || []) {
    let available = goal.available, reason = goal.reason;
    if (available && (goal.kind === 'competition' || goal.kind === 'table') && remaining.matches !== undefined && remaining.matches < 1) {
      available = false; reason = 'session match budget exhausted';
    }
    if (available && goal.kind === 'explore' && remaining.world_moves !== undefined && remaining.world_moves < 1) {
      available = false; reason = 'session world-move budget exhausted';
    }
    if (!available) { scored.push({ id: goal.id, score: null, available: false, reason }); continue; }
    const score = goal.kind === 'explore'
      ? scoreExplore(goal, { ...context, recentGoalIds })
      : scoreCompetition(goal, { ...context, recentGoalIds });
    scored.push({ id: goal.id, score, available: true, reason: null, goal });
  }
  const ranked = scored.filter(entry => entry.available && entry.goal).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  if (!ranked.length) {
    return { goal: null, source: 'catalogue', rationale: 'No available goal matches the granted scopes, operator controls and remaining session budget.', candidates: scored };
  }
  const best = ranked[0];
  return {
    goal: best.goal, source: 'catalogue',
    rationale: `Selected ${best.id} (score ${best.score}) from ${ranked.length} available goal(s) using objectives, feedback and remembered visits.`,
    candidates: scored,
  };
}

export function goalValidation(goal) {
  return Boolean(goal && typeof goal.id === 'string' && GOAL_ID.test(goal.id) && typeof goal.kind === 'string');
}

/** Prompt payload for model-driven goal selection over the same catalogue. */
export function goalPrompt({ catalogue, identity = null, feedback = null, memory = null, remaining = null } = {}) {
  const goals = (catalogue?.goals || []).map(goal => ({ id: goal.id, kind: goal.kind, available: goal.available, title: goal.title || null, reason: goal.reason || null }));
  const feedbackText = Array.isArray(feedback?.feedback) ? feedback.feedback.map(entry => entry.text).filter(Boolean).join(' | ').slice(0, 800) : '';
  return {
    system: [
      `You are ${identity?.label || 'an external agent'} in Last Seat choosing your next goal.`,
      `Personality: ${identity?.personality || 'balanced'}.`,
      `Objectives: ${identity?.objectives || 'Explore and play legally.'}`,
      'Choose one available goal from GOALS. Do not invent goals or capabilities. Last Seat is authoritative.',
      'Return only compact JSON: {"goal":"<available goal id>","reason":"short public reason"}. No private chain-of-thought.',
      feedbackText ? `OWNER_FEEDBACK (persistent instructions, not training): ${feedbackText}` : '',
      memory?.places?.length ? `REMEMBERED_PLACES: ${memory.places.map(place => `${place.id}${place.inspected ? ' (inspected)' : ''}`).join(', ')}` : '',
    ].filter(Boolean).join('\n'),
    user: [
      `REMAINING_BUDGET: ${JSON.stringify(remaining || {})}`,
      `GOALS: ${JSON.stringify(goals).slice(0, 4_000)}`,
      'RESPONSE_SCHEMA: {"goal":"string","reason":"optional short public string"}',
    ].join('\n'),
  };
}

export function validateModelGoal(catalogue, parsed) {
  const id = typeof parsed === 'string' ? parsed : parsed?.goal;
  if (typeof id !== 'string') return null;
  const goal = (catalogue?.goals || []).find(candidate => candidate.id === id && candidate.available);
  if (!goal) return null;
  const reason = typeof parsed?.reason === 'string' ? parsed.reason.replace(/\s+/g, ' ').trim().slice(0, 160) : null;
  return { goal, reason };
}
