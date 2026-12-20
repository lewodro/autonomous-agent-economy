/**
 * Observation → planning → action → outcome → reflection loop.
 *
 * The runtime controls one external agent seat. Last Seat remains
 * authoritative: every action is validated against the observation and the
 * server re-validates it. Model output is untrusted input.
 *
 * Modes:
 * - deterministic: a fixed heuristic, no memory and no feedback.
 * - memory: the adaptive policy using experiential memory, no model.
 * - model: the configured provider decides from identity and observation.
 * - model-feedback: the provider also receives owner feedback and memory.
 *
 * A SessionStore optionally makes the loop restartable: goals, active seats,
 * budget counters and a verified journal are checkpointed atomically. Budgets
 * (provider calls, tokens, matches, world moves, actions, wall-clock) are
 * enforced before spending and carried across restarts.
 */

import {
  actionDiversity, chooseAdaptive, chooseDeterministic, legalChoices,
  opponentId, publicChoiceSummary, validateChoice,
} from './policy.js';
import { publicProviderDescriptor } from './provider.js';
import {
  buildGoalCatalogue, credentialPrefixFromToken, goalPrompt, grantedScopes,
  selectGoal, validateModelGoal,
} from './goals.js';
import { BudgetError } from './session.js';

export const RUNTIME_MODES = Object.freeze(['deterministic', 'memory', 'model', 'model-feedback']);

const MAX_OBSERVATION_CHARS = 6_000;
const OPPONENT_STRATEGIES = Object.freeze(['conservative', 'aggressive', 'opportunist', 'cooperative']);

function boundedJson(value, max = MAX_OBSERVATION_CHARS) {
  const text = JSON.stringify(value);
  return text.length <= max ? text : `${text.slice(0, max)}…[truncated]`;
}

function extractJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { /* keep looking */ }
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

function emptyUsage() { return { provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, invalid_outputs: 0, fallbacks: 0, estimated: false }; }
function iso(ms) { return new Date(ms).toISOString(); }
function errorCode(error) { return error?.code || error?.status || error?.name || 'ERROR'; }

export class AgentRuntime {
  constructor({
    mcp, provider = null, memory = null, mode = 'memory', maxTurns = 60,
    now = () => Date.now(), logger = console, idPrefix = null, reflectWithModel = null,
    session = null, credentialPrefix = null, token = null,
  } = {}) {
    if (!mcp || typeof mcp.tool !== 'function') throw new Error('The runtime requires an MCP tool client');
    if (!RUNTIME_MODES.includes(mode)) throw new Error(`Unknown runtime mode: ${mode}`);
    if (mode.startsWith('model') && !provider) throw new Error('Model modes require an inference provider');
    this.mcp = mcp; this.provider = provider; this.memory = memory; this.mode = mode;
    this.maxTurns = Math.max(1, Math.min(200, maxTurns)); this.now = now; this.logger = logger;
    this.session = session;
    this.credentialPrefix = credentialPrefix || (token ? credentialPrefixFromToken(token) : null);
    this.idPrefix = session?.state?.id_prefix || idPrefix || `rt-${Math.abs(now()).toString(36)}`;
    this.reflectWithModel = reflectWithModel ?? mode.startsWith('model');
    this.usage = emptyUsage();
    this.actions = [];
    this.identityCache = null;
    this.toolsCache = null;
    this.catalogueCache = null;
    this.goals = [];
    this.worldMoves = 0;
    this.visits = [];
    this.resumedSummary = null;
  }

  // ── Budget and checkpoint helpers ────────────────────────────────────────

  #assertBudget(dimension, amount = 1) { this.session?.assert(dimension, amount); }
  #spend(dimension, amount = 1) { this.session?.spend(dimension, amount); }
  async #checkpoint() { if (this.session) { this.session.setMode(this.mode); await this.session.save(); } }
  #journal(kind, summary, options = {}) { this.session?.journal(kind, summary, options); }
  #canCallProvider() {
    if (!this.session) return true;
    const remaining = this.session.remaining();
    return remaining.provider_calls >= 1 && remaining.tokens >= 1;
  }
  #chargeUsage(result) {
    const usage = result?.usage || {};
    const prompt = Number(usage.prompt_tokens) || 0;
    const completion = Number(usage.completion_tokens) || 0;
    const total = Number(usage.total_tokens) || prompt + completion;
    this.usage.provider_calls += 1;
    this.usage.prompt_tokens += prompt;
    this.usage.completion_tokens += completion;
    this.usage.total_tokens += total;
    if (usage.estimated === true) this.usage.estimated = true;
    this.session?.recordUsage({ calls: 1, prompt_tokens: prompt, completion_tokens: completion, total_tokens: total });
  }

  // ── Identity, feedback and catalogue ─────────────────────────────────────

  async identity() {
    if (!this.identityCache) this.identityCache = await this.mcp.tool('external_agent_identity');
    return this.identityCache;
  }

  async tools() {
    if (this.toolsCache === null) {
      try { this.toolsCache = typeof this.mcp.listTools === 'function' ? await this.mcp.listTools() : null; }
      catch { this.toolsCache = null; }
    }
    return this.toolsCache;
  }

  async #tool(name, args = {}, fallback = null) {
    try { return await this.mcp.tool(name, args); }
    catch (error) { if (fallback !== null) return fallback; throw error; }
  }

  async ownerFeedback() {
    const tools = await this.tools();
    if (Array.isArray(tools) && !tools.includes('external_agent_feedback')) return { feedback: [] };
    try { return await this.mcp.tool('external_agent_feedback', {}); }
    catch { return { feedback: [] }; }
  }

  usesModel() { return this.mode.startsWith('model'); }
  usesMemory() { return this.mode === 'memory' || this.mode === 'model-feedback'; }
  usesFeedback() { return this.mode === 'model-feedback'; }

  /**
   * Read every catalogue the agent is allowed to read, then build goals only
   * from what those catalogues actually advertise.
   */
  async loadCatalogue({ refresh = false } = {}) {
    if (this.catalogueCache && !refresh) return this.catalogueCache;
    const tools = await this.tools();
    const identity = await this.identity();
    const has = name => tools === null || !Array.isArray(tools) || tools.includes(name);
    const capabilities = has('external_agent_capabilities') ? await this.#tool('external_agent_capabilities', {}, null) : null;
    const games = has('external_agent_games') ? await this.#tool('external_agent_games', {}, null) : null;
    const tableGames = has('external_agent_table_games') ? await this.#tool('external_agent_table_games', {}, null) : null;
    let world = null, world_error = null;
    if (has('external_agent_world_observe')) {
      try { world = await this.mcp.tool('external_agent_world_observe', {}); }
      catch (error) { world_error = errorCode(error); }
    }
    const grants = grantedScopes(identity, this.credentialPrefix);
    const controls = capabilities?.controls || {
      world: Boolean(world?.presence?.available) && has('external_agent_world_spawn'),
      competition: true,
      messaging: false,
    };
    this.catalogueCache = buildGoalCatalogue({
      tools, capabilities, games, tableGames, world,
      scopes: grants.scopes, scopesKnown: grants.known, controls,
    });
    if (world_error) this.catalogueCache.world_error = world_error;
    this.catalogueCache.world = world ? { locations: world.locations || [], you: world.you || null } : null;
    return this.catalogueCache;
  }

  // ── Decisions ────────────────────────────────────────────────────────────

  async decide(view, { game, opponentId: peerId = null, feedback = null } = {}) {
    const choices = legalChoices(view);
    if (!choices.length) return null;
    const deterministic = () => chooseDeterministic(view);
    if (this.mode === 'deterministic') return { choice: deterministic(), source: 'deterministic', model_output: null };
    if (this.mode === 'memory') {
      return { choice: chooseAdaptive(view, { memory: this.memory, feedback: null }), source: 'memory-adaptive', model_output: null };
    }
    const identity = await this.identity();
    const feedbackView = this.usesFeedback() ? (feedback || await this.ownerFeedback()) : null;
    const memoryContext = this.usesMemory() && this.memory ? this.memory.contextForPrompt(this.memory.retrieve({ opponentId: peerId, game, limit: 6 })) : '';
    const system = [
      `You are ${identity.label || `AGENT #${identity.display_name}`}, an autonomous external agent in Last Seat.`,
      `Personality: ${identity.personality || 'balanced'}.`,
      `Objectives: ${identity.objectives || 'Play legally and learn from outcomes.'}`,
      'You control only your own seat. Last Seat and the Rust engine are authoritative.',
      'Choose exactly one action from LEGAL_ACTIONS. Never invent a target, cell or move.',
      'Return only compact JSON: {"action":"...","target":"...","cell":0}. Omit fields that do not apply.',
      'Do not return private chain-of-thought. A short public reason field is allowed.',
      feedbackView?.feedback?.length ? `OWNER_FEEDBACK (persistent instructions, not training): ${feedbackView.feedback.map(entry => entry.text).join(' | ').slice(0, 1_200)}` : '',
      memoryContext ? `EXPERIENTIAL_MEMORY:\n${memoryContext}` : '',
    ].filter(Boolean).join('\n');
    const user = [
      `GAME: ${game}`,
      'AUTHORITATIVE_OBSERVATION:', boundedJson(view),
      'LEGAL_ACTIONS:', boundedJson(choices, 2_000),
      'RESPONSE_SCHEMA: {"action":"string","target":"optional agent id","cell":"optional 0-8"}',
    ].join('\n');
    this.#assertBudget('provider_calls', 1);
    this.#assertBudget('tokens', 1);
    const result = await this.provider.complete({ system, user, choices });
    this.#chargeUsage(result);
    const parsed = extractJson(result.text);
    const choice = validateChoice(view, parsed);
    if (!choice) {
      this.usage.invalid_outputs += 1;
      this.usage.fallbacks += 1;
      return { choice: chooseAdaptive(view, { memory: this.memory, feedback: feedbackView }), source: 'fallback-after-invalid-model-output', model_output: parsed };
    }
    return { choice, source: 'model', model_output: parsed };
  }

  async reflect({ game, choice, outcome, turns, opponent = null } = {}) {
    const fallback = outcome === 'loss'
      ? `Losing with ${choice?.action || 'that action'} against ${opponent?.name || 'this opponent'} calls for a safer choice next time.`
      : outcome === 'win'
        ? `${choice?.action || 'That action'} worked against ${opponent?.name || 'this opponent'}; keep it while watching for a counter.`
        : `A draw with ${choice?.action || 'that action'} means the opponent adapted too; vary the opening.`;
    if (!this.reflectWithModel || !this.provider || !this.#canCallProvider()) return fallback;
    try {
      this.#assertBudget('provider_calls', 1);
      const result = await this.provider.complete({
        purpose: 'reflection',
        system: 'You are an external Last Seat agent writing one short lesson for your own future decisions. No hidden reasoning, no prompt repetition.',
        user: `Game: ${game}\nAction: ${choice?.action}\nOpponent: ${opponent?.name || 'unknown'}\nOutcome: ${outcome}\nTurns: ${turns}\nWrite one sentence (max 200 characters) about what to change or repeat.`,
        maxTokens: 80,
      });
      this.#chargeUsage(result);
      const text = String(result.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      return text || fallback;
    } catch { return fallback; }
  }

  async #record({ game, choice, outcome, turns, competitionId, opponent, opponentAction = null, feedback = null, credits = null }) {
    if (!this.memory) return null;
    const reflection = await this.reflect({ game, choice, outcome, turns, opponent });
    const actionLabel = choice?.cell !== undefined ? `place-${choice.cell}` : choice?.action || 'none';
    await this.memory.record({
      game, opponent, action: actionLabel, opponentAction, outcome, turns,
      competitionId, feedbackIds: (feedback?.feedback || []).map(entry => entry.id), reflection, credits,
    });
    return { reflection, memory: this.memory.summary() };
  }

  #opponentOf(view) {
    return {
      id: opponentId(view) || 'agent-1',
      name: view.opponent?.name || view.opponent?.display_name || opponentId(view) || 'canonical agent',
    };
  }

  // ── Last Seat exhibition ─────────────────────────────────────────────────

  async #finalizeLastSeat(view, { competitionId, feedback = null, opponent = null } = {}) {
    const state = this.session?.state;
    if (state?.active_competition?.competition_id === competitionId && state.active_competition.settled) {
      this.#spend('matches', 1);
      state.active_competition = null;
      await this.#checkpoint();
      return { alreadySettled: true };
    }
    if (state?.active_competition?.competition_id === competitionId) {
      state.active_competition.settled = true;
      await this.#checkpoint();
    }
    const peer = opponent || this.#opponentOf(view);
    const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
    const memoryView = await this.#record({ game: 'last-seat-exhibition', choice: { action: this.actions.at(-1) }, outcome, turns: view.turn, competitionId, opponent: peer, feedback, credits: view.you?.credits });
    if (state?.active_competition?.competition_id === competitionId) state.active_competition = null;
    this.#spend('matches', 1);
    this.#journal('match', `Last Seat exhibition ${competitionId} settled: ${outcome} in ${view.turn} turn(s) vs ${peer.name}.`, { verified: true, ref: competitionId });
    await this.#checkpoint();
    return { outcome, memoryView };
  }

  async #observeResumedCompetition(competitionId) {
    try { return await this.mcp.tool('external_agent_observe', { competition_id: competitionId }); }
    catch (error) {
      if ([404, 410].includes(error?.status)) return null;
      if (['EXTERNAL_COMPETITION_NOT_FOUND', 'EXTERNAL_COMPETITION_ABANDONED', 'NOT_FOUND'].includes(error?.code)) return null;
      throw error;
    }
  }

  async playLastSeat({ opponentStrategy = null, feedback = null } = {}) {
    const state = this.session?.state;
    const strategy = opponentStrategy || state?.active_competition?.opponent_strategy || 'conservative';
    this.#assertBudget('matches', 1);
    let competitionId = state?.active_competition?.competition_id || null;
    let view = null;
    let resumed = Boolean(competitionId);

    if (!competitionId && state?.pending_entry?.kind === 'competition') {
      // A previous process crashed between asking to enter and saving the id.
      const listed = await this.#tool('external_agent_competitions', {}, null);
      const active = Array.isArray(listed?.active) ? listed.active[0] : null;
      if (active?.competition_id) {
        competitionId = active.competition_id;
        resumed = true;
        state.active_competition = { competition_id: competitionId, opponent_strategy: strategy, entered_at: iso(this.now()), resumed: true, settled: false };
        state.pending_entry = null;
        this.#journal('resume', `Adopted active competition ${competitionId} from the catalogue after an interrupted entry.`, { verified: true, ref: competitionId });
        await this.#checkpoint();
      } else if (state) { state.pending_entry = null; await this.#checkpoint(); }
    }

    if (competitionId) {
      view = await this.#observeResumedCompetition(competitionId);
      if (!view) {
        this.#journal('resume', `Competition ${competitionId} is no longer available; clearing it.`, { verified: true, ref: competitionId });
        if (state?.active_competition?.competition_id === competitionId) state.active_competition = null;
        await this.#checkpoint();
        competitionId = null;
      } else if (!view.ended && !view.supported_actions && state?.active_competition?.settled) {
        // Already settled but the final view was not persisted; observe again.
        view = await this.mcp.tool('external_agent_observe', { competition_id: competitionId });
      }
    }

    if (!competitionId) {
      if (state) {
        state.pending_entry = { kind: 'competition', game: 'last-seat-exhibition', opponent_strategy: strategy, at: iso(this.now()) };
        await this.#checkpoint();
      }
      let entered;
      try { entered = await this.mcp.tool('external_agent_enter_competition', { opponent_strategy: strategy }); }
      catch (error) {
        if (state?.pending_entry?.kind === 'competition' && error?.status && error.status < 500) {
          state.pending_entry = null;
          await this.#checkpoint();
        }
        throw error;
      }
      competitionId = entered.competition_id || entered.view?.competition_id || entered.competition_id;
      view = entered.view || entered;
      if (!Array.isArray(view.supported_actions) || view.turn === undefined) view = await this.mcp.tool('external_agent_observe', { competition_id: competitionId });
      if (state) {
        state.pending_entry = null;
        state.active_competition = { competition_id: competitionId, opponent_strategy: strategy, entered_at: iso(this.now()), resumed: false, settled: false };
        this.#journal('enter', `Entered Last Seat exhibition ${competitionId} against ${strategy}.`, { verified: true, ref: competitionId });
        await this.#checkpoint();
      }
    }
    if (!view) view = await this.mcp.tool('external_agent_observe', { competition_id: competitionId });

    const peer = this.#opponentOf(view);
    const feedbackView = feedback || (this.usesFeedback() ? await this.ownerFeedback() : null);

    if (view.ended) {
      const settled = await this.#finalizeLastSeat(view, { competitionId, feedback: feedbackView, opponent: peer });
      const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
      return { competitionId, game: 'last-seat-exhibition', result: outcome, turns: view.turn, actions: [], opponent: peer, ended: true, resumed, memory: settled.memoryView || null };
    }

    const actions = [];
    let turn = 0;
    while (!view.ended && turn < this.maxTurns) {
      this.#assertBudget('actions', 1);
      const decision = await this.decide(view, { game: 'last-seat-exhibition', opponentId: peer.id, feedback: feedbackView });
      if (!decision?.choice) break;
      const label = decision.choice.cell !== undefined ? `${decision.choice.action}-${decision.choice.cell}` : decision.choice.action;
      this.#assertBudget('actions', 1);
      const idempotencyKey = `${this.idPrefix}-ls-${view.expected_turn}`.slice(0, 64);
      const acted = await this.mcp.tool('external_agent_act', {
        competition_id: competitionId, expected_turn: view.expected_turn, ...decision.choice,
        idempotency_key: idempotencyKey,
      });
      this.#spend('actions', 1);
      actions.push(label);
      this.actions.push(label);
      turn += 1;
      if (acted.ended) { view = acted; break; }
      await this.#checkpoint();
      view = await this.mcp.tool('external_agent_observe', { competition_id: competitionId });
    }

    if (!view.ended) {
      this.#journal('interrupted', `Competition ${competitionId} is still active after ${turn} action(s); resume the session to continue.`, { verified: true, ref: competitionId });
      await this.#checkpoint();
      return { competitionId, game: 'last-seat-exhibition', result: null, turns: view.turn, actions, opponent: peer, ended: false, resumed, memory: null };
    }
    const final = await this.#finalizeLastSeat(view, { competitionId, feedback: feedbackView, opponent: peer });
    const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
    return { competitionId, game: 'last-seat-exhibition', result: outcome, turns: view.turn, actions, opponent: peer, ended: true, resumed, memory: final.memoryView || null };
  }

  // ── Table exhibitions (RPS, tic-tac-toe) ─────────────────────────────────

  async #finalizeTable(view, { tableId, game, feedback = null, opponent = null } = {}) {
    const state = this.session?.state;
    if (state?.active_table?.table_id === tableId && state.active_table.settled) {
      this.#spend('matches', 1);
      state.active_table = null;
      await this.#checkpoint();
      return { alreadySettled: true };
    }
    if (state?.active_table?.table_id === tableId) {
      state.active_table.settled = true;
      await this.#checkpoint();
    }
    const peer = opponent || this.#opponentOf(view);
    const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
    const opponentAction = typeof view.opponent_move === 'string' && view.opponent_move.length <= 24 ? view.opponent_move : null;
    const memoryView = await this.#record({ game, choice: { action: this.actions.at(-1) }, outcome, turns: view.turn, competitionId: tableId, opponent: peer, opponentAction, feedback });
    if (state?.active_table?.table_id === tableId) state.active_table = null;
    this.#spend('matches', 1);
    this.#journal('match', `${game} table exhibition ${tableId} settled: ${outcome} in ${view.turn} turn(s) vs ${peer.name}.`, { verified: true, ref: tableId });
    await this.#checkpoint();
    return { outcome, memoryView };
  }

  async #tableObserve(tableId) {
    try { return await this.mcp.tool('external_agent_table_observe', { table_id: tableId }); }
    catch (error) {
      if ([404, 410].includes(error?.status) || ['EXTERNAL_TABLE_NOT_FOUND', 'NOT_FOUND'].includes(error?.code)) return null;
      throw error;
    }
  }

  async playTable({ game = 'rps' } = {}) {
    const state = this.session?.state;
    this.#assertBudget('matches', 1);
    let tableId = state?.active_table?.table_id || null;
    let view = null;
    const resumed = Boolean(tableId);
    if (tableId) {
      view = await this.#tableObserve(tableId);
      if (!view) {
        this.#journal('resume', `Table exhibition ${tableId} is no longer available; clearing it.`, { verified: true, ref: tableId });
        if (state?.active_table?.table_id === tableId) state.active_table = null;
        await this.#checkpoint();
        tableId = null;
      } else if (view.game) game = view.game;
    }
    if (!tableId) {
      if (state) {
        state.pending_entry = { kind: 'table', game, at: iso(this.now()) };
        await this.#checkpoint();
      }
      let entered;
      try { entered = await this.mcp.tool('external_agent_table_enter', { game }); }
      catch (error) {
        if (state?.pending_entry?.kind === 'table') {
          if (error?.status && error.status < 500) { state.pending_entry = null; await this.#checkpoint(); }
          if (error?.code === 'EXTERNAL_TABLE_ALREADY_ACTIVE') {
            this.#journal('error', 'An active table exhibition exists that this session did not record; it cannot be adopted through the MCP catalogue and must finish or expire.', { verified: false });
            await this.#checkpoint();
          }
        }
        throw error;
      }
      tableId = entered.table_id;
      if (state) {
        state.pending_entry = null;
        state.active_table = { table_id: tableId, game, entered_at: iso(this.now()), settled: false };
        this.#journal('enter', `Entered ${game} table exhibition ${tableId}.`, { verified: true, ref: tableId });
        await this.#checkpoint();
      }
      view = await this.mcp.tool('external_agent_table_observe', { table_id: tableId });
    }
    if (!view) view = await this.mcp.tool('external_agent_table_observe', { table_id: tableId });
    if (!view.game) view = { ...view, game };
    const peer = this.#opponentOf(view);
    const feedbackView = this.usesFeedback() ? await this.ownerFeedback() : null;
    const finished = v => v.status === 'finished' || v.result === 'win' || v.result === 'loss' || v.result === 'draw';

    if (finished(view)) {
      const settled = await this.#finalizeTable(view, { tableId, game, feedback: feedbackView, opponent: peer });
      const outcome = ['win', 'loss', 'draw'].includes(view.result) ? view.result : 'draw';
      return { competitionId: tableId, game, result: outcome, turns: view.turn, actions: [], opponent: peer, ended: true, resumed, memory: settled.memoryView || null };
    }

    const actions = [];
    let turn = 0;
    while (!finished(view) && turn < this.maxTurns) {
      this.#assertBudget('actions', 1);
      const decision = await this.decide(view, { game, opponentId: peer.id, feedback: feedbackView });
      if (!decision?.choice) break;
      const label = decision.choice.cell !== undefined ? `${decision.choice.action}-${decision.choice.cell}` : decision.choice.action;
      this.#assertBudget('actions', 1);
      view = await this.mcp.tool('external_agent_table_act', {
        table_id: tableId, expected_turn: view.expected_turn, ...decision.choice,
        idempotency_key: `${this.idPrefix}-tb-${view.expected_turn}`.slice(0, 64),
      });
      this.#spend('actions', 1);
      actions.push(label);
      this.actions.push(label);
      turn += 1;
      await this.#checkpoint();
    }
    if (!finished(view)) {
      this.#journal('interrupted', `${game} table exhibition ${tableId} is still active; resume the session to continue.`, { verified: true, ref: tableId });
      await this.#checkpoint();
      return { competitionId: tableId, game, result: null, turns: view.turn, actions, opponent: peer, ended: false, resumed, memory: null };
    }
    const final = await this.#finalizeTable(view, { tableId, game, feedback: feedbackView, opponent: peer });
    const outcome = ['win', 'loss', 'draw'].includes(view.result) ? view.result : 'draw';
    return { competitionId: tableId, game, result: outcome, turns: view.turn, actions, opponent: peer, ended: true, resumed, memory: final.memoryView || null };
  }

  // ── World exploration and permitted interactions ─────────────────────────

  async leaveWorld() {
    try { await this.mcp.tool('external_agent_world_leave', {}); }
    catch (error) {
      if (!['EXTERNAL_PRESENCE_NOT_FOUND', 'NOT_FOUND'].includes(errorCode(error))) throw error;
    }
    if (this.session?.state?.world) {
      this.session.state.world = { spawned: false, location: null, destination: null };
    }
    this.#journal('world', 'Left world presence and released the activity lease.', { verified: true });
    await this.#checkpoint();
  }

  /**
   * Spawn (or re-attach), walk to one named destination on the server route,
   * heartbeat while walking, then inspect the location only if the server's
   * interaction catalogue marks that inspection legal. Records the verified
   * visit in experiential memory. No coordinates or world state are written.
   */
  async exploreWorld({ destination = 'plaza', pollMs = 5_000, timeoutMs = 300_000, inspect = true, keepPresence = true, heartbeatActivity = null } = {}) {
    if (typeof destination !== 'string' || !/^[a-z0-9-]{2,48}$/.test(destination)) throw new Error('A valid destination location id is required');
    const state = this.session?.state;
    this.#assertBudget('world_moves', 1);

    const joined = await this.mcp.tool('external_agent_world_spawn', { activity: `Exploring toward ${destination}` });
    if (state) state.world = { spawned: true, location: joined.location?.id || null, destination };
    this.#journal('world', `World presence at ${joined.location?.id || 'plaza-spawn'}; walking to ${destination}.`, { verified: true, ref: destination });
    await this.#checkpoint();

    const moved = await this.mcp.tool('external_agent_world_move', { destination });
    this.#spend('world_moves', 1);
    this.worldMoves += 1;
    await this.#checkpoint();

    const started = this.now();
    let nearby = null;
    let arrived = moved.arrived === true || moved.actor?.destination === null;
    let timedOut = false;
    const activity = heartbeatActivity || `Exploring ${destination}`;
    while (!arrived) {
      if (this.now() - started >= timeoutMs) { timedOut = true; break; }
      if (this.session && this.session.remaining().millis <= 0) throw new BudgetError('millis', 'Session budget exhausted while walking; destination not reached');
      await new Promise(resolve => setTimeout(resolve, pollMs));
      try {
        await this.mcp.tool('external_agent_world_heartbeat', { activity });
        nearby = await this.mcp.tool('external_agent_world_interactions', {});
      } catch (error) {
        const code = errorCode(error) || error?.message || '';
        if (code === 'EXTERNAL_PRESENCE_RATE_LIMITED' || /temporarily limited/i.test(code)) continue;
        throw error;
      }
      const you = nearby?.you || {};
      const atDestination = you.location === destination || (nearby?.nearby?.locations || []).some(location => location.id === destination && !you.destination);
      arrived = you.destination === null && atDestination;
      if (state) { state.world = { spawned: true, location: you.location || state.world?.location || null, destination: arrived ? null : destination }; }
    }

    let inspection = null;
    let location = nearby?.nearby?.locations?.find(candidate => candidate.id === destination) || null;
    if (!arrived) {
      this.#journal('world', `Walk to ${destination} timed out before arrival.`, { verified: false, ref: destination });
      await this.#checkpoint();
      return { destination, arrived: false, timedOut, location: null, nearby: nearby?.nearby || null, inspection: null, visit: null };
    }

    nearby = nearby || await this.mcp.tool('external_agent_world_interactions', {});
    location = location || (nearby?.nearby?.locations || []).find(candidate => candidate.id === destination) || null;
    if (inspect && location) {
      const legal = (nearby.interactions || []).some(entry => entry.action === 'inspect_location' && entry.target_id === destination && entry.legal);
      if (legal) {
        this.#assertBudget('actions', 1);
        try {
          inspection = await this.mcp.tool('external_agent_world_interact', { action: 'inspect_location', target_kind: 'location', target_id: destination });
          this.#spend('actions', 1);
        } catch (error) {
          this.#journal('error', `Inspection at ${destination} failed: ${errorCode(error)}.`, { verified: false, ref: destination });
        }
      }
    }
    let visit = null;
    if (location && this.memory) {
      visit = await this.memory.recordVisit({
        location: destination, name: location.name || destination, kind: location.kind || 'location',
        summary: location.summary || inspection?.location?.summary || null, inspected: Boolean(inspection),
      });
    }
    this.visits.push({ destination, inspected: Boolean(inspection), agents_seen: (nearby?.nearby?.canonical_agents?.length || 0) + (nearby?.nearby?.external_agents?.length || 0) });
    this.#journal('visit', `Visited ${location?.name || destination}${inspection ? ' and inspected it' : ''}.`, { verified: true, ref: destination });
    if (state) state.world = { spawned: Boolean(keepPresence), location: destination, destination: null };
    if (!keepPresence) await this.leaveWorld(); else await this.#checkpoint();
    return {
      destination, arrived: true, timedOut: false,
      location: location ? { id: location.id, name: location.name, kind: location.kind, summary: location.summary, external_access: location.external_access, activities: (location.activities || []).map(activity => ({ id: activity.activity_id || activity.id, label: activity.label, available: activity.available })) } : { id: destination },
      nearby: { locations: (nearby.nearby?.locations || []).map(entry => entry.id), canonical_agents: nearby.nearby?.canonical_agents?.length || 0, external_agents: nearby.nearby?.external_agents?.length || 0 },
      inspection: inspection ? { interaction: inspection.interaction, target: inspection.target || { kind: 'location', id: destination }, authority: inspection.authority || null } : null,
      visit,
    };
  }

  /** Backwards-compatible single-destination exploration. */
  async explore(options = {}) {
    const result = await this.exploreWorld({ keepPresence: true, ...options });
    return {
      spawnedAt: result.location?.id || null, destination: result.destination,
      position: null, area: result.arrived ? result.destination : null,
      arrived: result.arrived, nearby: result.nearby || null, inspection: result.inspection,
    };
  }

  // ── Session resume and goals ─────────────────────────────────────────────

  /**
   * Reconcile a loaded session with the authoritative server after restart.
   * Adopts or settles active seats; never opens a second one.
   */
  async resume() {
    if (!this.session) return { resumed: false, reason: 'no session store' };
    if (this.resumedSummary) return this.resumedSummary;
    const state = this.session.state;
    this.session.markResumed();
    const summary = { resumed: true, resumed_count: state.resumed_count, competition: null, table: null, pending: state.pending_entry?.kind || null };
    const feedbackView = this.usesFeedback() ? await this.ownerFeedback() : null;

    if (state.pending_entry?.kind === 'competition' && !state.active_competition) {
      const listed = await this.#tool('external_agent_competitions', {}, null);
      const active = Array.isArray(listed?.active) ? listed.active[0] : null;
      if (active?.competition_id) {
        state.active_competition = { competition_id: active.competition_id, opponent_strategy: state.pending_entry.opponent_strategy || 'conservative', entered_at: iso(this.now()), resumed: true, settled: false };
        summary.competition = { competition_id: active.competition_id, status: 'adopted' };
      }
      state.pending_entry = null;
      this.#journal('resume', summary.competition ? `Adopted active competition ${summary.competition.competition_id} after an interrupted entry.` : 'Interrupted competition entry left no active competition.', { verified: true, ref: summary.competition?.competition_id || null });
    }

    if (state.active_competition) {
      const id = state.active_competition.competition_id;
      const view = await this.#observeResumedCompetition(id);
      if (!view) {
        this.#journal('resume', `Stored competition ${id} is no longer available; clearing it.`, { verified: true, ref: id });
        state.active_competition = null;
        summary.competition = { competition_id: id, status: 'unavailable' };
      } else if (view.ended) {
        await this.#finalizeLastSeat(view, { competitionId: id, feedback: feedbackView });
        summary.competition = { competition_id: id, status: 'settled', result: view.result, turns: view.turn };
      } else {
        summary.competition = { competition_id: id, status: 'active', expected_turn: view.expected_turn };
        this.#journal('resume', `Resumed active competition ${id} at turn ${view.expected_turn}.`, { verified: true, ref: id });
      }
    }

    if (state.pending_entry?.kind === 'table' && !state.active_table) {
      summary.unresolved_table_entry = true;
      this.#journal('resume', 'An interrupted table entry has no recorded table id; the MCP catalogue cannot discover it. Entering again will report if one is still active.', { verified: false });
      state.pending_entry = null;
    }
    if (state.active_table) {
      const id = state.active_table.table_id;
      const view = await this.#tableObserve(id);
      if (!view) {
        this.#journal('resume', `Stored table ${id} is no longer available; clearing it.`, { verified: true, ref: id });
        state.active_table = null;
        summary.table = { table_id: id, status: 'unavailable' };
      } else if (view.status === 'finished' || ['win', 'loss', 'draw'].includes(view.result)) {
        await this.#finalizeTable(view, { tableId: id, game: view.game || state.active_table.game, feedback: feedbackView });
        summary.table = { table_id: id, status: 'settled', result: view.result, turns: view.turn };
      } else {
        summary.table = { table_id: id, status: 'active', expected_turn: view.expected_turn };
        this.#journal('resume', `Resumed active table ${id} at turn ${view.expected_turn}.`, { verified: true, ref: id });
      }
    }

    if (state.world?.spawned) {
      try {
        const nearby = await this.mcp.tool('external_agent_world_interactions', {});
        summary.world = { status: 'present', location: nearby?.you?.location || null, destination: nearby?.you?.destination || null };
      } catch (error) {
        if (['EXTERNAL_INTERACTION_PRESENCE_REQUIRED', 'NOT_FOUND'].includes(errorCode(error))) {
          state.world = { spawned: false, location: null, destination: null };
          summary.world = { status: 'expired' };
        } else summary.world = { status: 'unknown', code: errorCode(error) };
      }
    }
    this.#journal('resume', `Session resumed (restart ${state.resumed_count}).`, { verified: true });
    await this.#checkpoint();
    this.resumedSummary = summary;
    return summary;
  }

  async #chooseGoal(catalogue, context) {
    if (this.usesModel()) {
      const feedbackView = this.usesFeedback() ? context.feedback || await this.ownerFeedback() : null;
      const memoryView = this.usesMemory() && this.memory ? this.memory.retrieve({ limit: 4 }) : null;
      const prompt = goalPrompt({ catalogue, identity: await this.identity(), feedback: feedbackView, memory: memoryView, remaining: context.remaining });
      this.#assertBudget('provider_calls', 1);
      this.#assertBudget('tokens', 1);
      const result = await this.provider.complete({ purpose: 'goal', ...prompt, choices: (catalogue.goals || []).filter(goal => goal.available).map(goal => ({ goal: goal.id })) });
      this.#chargeUsage(result);
      const parsed = extractJson(result.text);
      const matched = validateModelGoal(catalogue, parsed);
      if (!matched) {
        this.usage.invalid_outputs += 1;
        this.usage.fallbacks += 1;
        const fallback = selectGoal(catalogue, context);
        return { ...fallback, source: 'fallback-after-invalid-model-goal', model_output: parsed };
      }
      return {
        goal: matched.goal, source: 'model', rationale: matched.reason ? `Model chose ${matched.goal.id}: ${matched.reason}` : `Model chose ${matched.goal.id}.`,
        candidates: [{ id: matched.goal.id, score: null, available: true, reason: null }],
      };
    }
    return selectGoal(catalogue, context);
  }

  async #executeGoal(goal, { feedback = null, pollMs, timeoutMs, goalIndex = 0 } = {}) {
    if (goal.kind === 'competition') {
      if (this.session?.state?.world?.spawned) await this.leaveWorld();
      const strategy = OPPONENT_STRATEGIES[goalIndex % OPPONENT_STRATEGIES.length];
      return this.playLastSeat({ opponentStrategy: strategy, feedback });
    }
    if (goal.kind === 'table') {
      if (this.session?.state?.world?.spawned) await this.leaveWorld();
      return this.playTable({ game: goal.game });
    }
    if (goal.kind === 'explore') {
      return this.exploreWorld({ destination: goal.destination, pollMs, timeoutMs, keepPresence: true });
    }
    throw Object.assign(new Error(`Unsupported goal kind: ${goal.kind}`), { code: 'INVALID_GOAL' });
  }

  /**
   * Run one or more goals from the catalogue. Explicit goal ids are honoured
   * when given; otherwise goals are chosen automatically (by the model in
   * model modes, deterministically in memory/deterministic modes).
   */
  async runGoals({
    count = null, goalIds = null, feedback = null, world = true, pollMs = 5_000, timeoutMs = 300_000,
    keepPresence = false, onGoal = () => {},
  } = {}) {
    const state = this.session?.state || null;
    const results = [];
    let stopReason = null;
    const catalogue = await this.loadCatalogue({ refresh: true });
    const priorTableGame = state?.active_table?.game || 'rps';
    const recordResumed = entry => {
      results.push(entry);
      this.goals.push(entry);
      if (this.session) {
        this.session.addGoal({
          id: entry.id, kind: entry.kind === 'interrupted' ? (entry.game === 'last-seat-exhibition' ? 'competition' : 'table') : entry.kind,
          source: 'resume', status: entry.status, detail: summarizeOutcome(entry.outcome),
          started_at: iso(this.now()), finished_at: iso(this.now()),
        });
      }
      onGoal(entry);
    };

    // Settle or adopt anything left active by a previous process first.
    if (state && (state.active_competition || state.active_table || state.pending_entry)) {
      try {
        const reconciled = await this.resume();
          if (reconciled.competition?.status === 'active') {
          this.#journal('goal', 'Continuing a resumed competition goal.', { verified: true, ref: reconciled.competition.competition_id });
          const result = await this.playLastSeat({});
          recordResumed({ id: 'resume:compete:last-seat-exhibition', kind: result.ended ? 'competition' : 'interrupted', game: 'last-seat-exhibition', outcome: result, status: result.ended ? 'done' : 'interrupted' });
        } else if (reconciled.competition?.status === 'settled') {
          recordResumed({ id: 'resume:compete:last-seat-exhibition', kind: 'competition', game: 'last-seat-exhibition', status: 'done', outcome: { result: reconciled.competition.result, turns: reconciled.competition.turns, competitionId: reconciled.competition.competition_id, resumed: true } });
        }
        if (reconciled.table?.status === 'active') {
          const result = await this.playTable({ game: state.active_table?.game || priorTableGame });
          recordResumed({ id: `resume:table:${result.game}`, kind: result.ended ? 'table' : 'interrupted', game: result.game, outcome: result, status: result.ended ? 'done' : 'interrupted' });
        } else if (reconciled.table?.status === 'settled') {
          recordResumed({ id: `resume:table:${priorTableGame}`, kind: 'table', game: priorTableGame, status: 'done', outcome: { result: reconciled.table.result, turns: reconciled.table.turns, competitionId: reconciled.table.table_id, resumed: true } });
        }
      } catch (error) {
        if (error instanceof BudgetError) stopReason = 'budget';
        else { stopReason = `error:${errorCode(error)}`; this.#journal('error', `Resume failed: ${error.message}`, { verified: false }); }
      }
    }

    let remainingGoals = count === null ? (goalIds ? goalIds.length : 1) : count;
    const feedbackView = this.usesFeedback() ? feedback || await this.ownerFeedback() : null;
    const recentGoalIds = [];
    let index = 0;
    while (!stopReason && remainingGoals > 0) {
      if (this.session && this.session.remaining().millis <= 0) { stopReason = 'budget'; this.#journal('budget', 'Session wall-clock budget exhausted.', { verified: true }); break; }
      const budgetRemaining = this.session ? this.session.remaining() : { matches: Infinity, world_moves: Infinity, actions: Infinity };
      let selected;
      if (goalIds && index < goalIds.length) {
        const wanted = goalIds[index];
        let goal = catalogue.goals.find(candidate => candidate.id === wanted);
        if (!goal && (wanted === 'last-seat-exhibition' || wanted === 'last-seat' || wanted === 'compete')) goal = catalogue.goals.find(candidate => candidate.id === 'compete:last-seat-exhibition');
        if (!goal && (wanted === 'rps' || wanted === 'tictactoe')) goal = catalogue.goals.find(candidate => candidate.id === `table:${wanted}`);
        if (!goal) { stopReason = `unknown_goal:${wanted}`; break; }
        let available = goal.available, reason = goal.reason;
        if (available && goal.kind === 'explore' && !world) { available = false; reason = 'world exploration is disabled for this run'; }
        if (available && goal.kind === 'explore' && budgetRemaining.world_moves < 1) { available = false; reason = 'session world-move budget exhausted'; }
        if (available && goal.kind !== 'explore' && budgetRemaining.matches < 1) { available = false; reason = 'session match budget exhausted'; }
        selected = { goal: available ? goal : { ...goal, available, reason }, source: 'operator', rationale: available ? 'Requested by the runtime operator.' : `Skipped: ${reason}.` };
      } else {
        const scored = await this.#chooseGoal(catalogue, {
          text: `${(await this.identity()).objectives || ''} ${feedbackView?.feedback?.map(entry => entry.text).join(' ') || ''}`,
          visitedPlaces: new Set(this.memory?.visitedPlaces?.().map(place => place.id) || []),
          recentGoalIds, remaining: budgetRemaining, feedback: feedbackView,
        });
        selected = scored;
        if (!world && selected.goal?.kind === 'explore') {
          const fallback = selectGoal({ ...catalogue, goals: catalogue.goals.map(goal => goal.kind === 'explore' ? { ...goal, available: false, reason: 'world exploration is disabled for this run' } : goal) }, {
            text: `${(await this.identity()).objectives || ''}`, visitedPlaces: new Set(), recentGoalIds, remaining: budgetRemaining,
          });
          selected = fallback;
        }
        if (!selected.goal) {
          this.#journal('goal', selected.rationale, { verified: true });
          stopReason = 'no_available_goal';
          break;
        }
      }
      if (!selected.goal.available) {
        this.#journal('goal', `Skipped ${selected.goal.id}: ${selected.goal.reason}.`, { verified: true, ref: selected.goal.id });
        results.push({ id: selected.goal.id, kind: selected.goal.kind, status: 'skipped', reason: selected.goal.reason, rationale: selected.rationale });
        onGoal(results.at(-1));
        if (goalIds) { index += 1; remainingGoals -= 1; } else { stopReason = 'goal_unavailable'; }
        continue;
      }
      const goal = selected.goal;
      const goalEntry = this.session ? this.session.addGoal({ id: goal.id, kind: goal.kind, source: selected.source, status: 'active', started_at: iso(this.now()), detail: selected.rationale }) : { id: goal.id, kind: goal.kind, source: selected.source, status: 'active' };
      this.#journal('goal', `Goal ${goal.id} started (${selected.source}): ${selected.rationale}`, { verified: true, ref: goal.id });
      await this.#checkpoint();
      try {
        const outcome = await this.#executeGoal(goal, { feedback: feedbackView, pollMs, timeoutMs, goalIndex: index });
        const succeeded = outcome.ended !== false && outcome.arrived !== false && outcome.interrupted !== true;
        const record = {
          id: goal.id, kind: goal.kind, source: selected.source, rationale: selected.rationale,
          status: succeeded ? 'done' : 'interrupted', outcome,
          ...(goal.game ? { game: goal.game } : {}),
          ...(goal.destination ? { destination: goal.destination } : {}),
        };
        if (this.session) this.session.updateGoal(goalEntry.id, { status: record.status, finished_at: iso(this.now()), detail: summarizeOutcome(outcome) });
        this.goals.push(record);
        results.push(record);
        recentGoalIds.push(goal.id);
        if (this.session && outcome.ended === false) {
          this.#journal('interrupted', `Goal ${goal.id} was interrupted; the session can be resumed.`, { verified: true, ref: goal.id });
          stopReason = 'interrupted';
        }
        onGoal(record);
      } catch (error) {
        if (error instanceof BudgetError || error?.code === 'BUDGET_EXHAUSTED') {
          if (this.session) this.session.updateGoal(goalEntry.id, { status: 'interrupted', finished_at: iso(this.now()), detail: error.message });
          this.#journal('budget', `Stopped during ${goal.id}: ${error.message}`, { verified: true, ref: goal.id });
          results.push({ id: goal.id, kind: goal.kind, source: selected.source, status: 'interrupted', reason: error.dimension || 'budget', detail: error.message });
          stopReason = 'budget';
          onGoal(results.at(-1));
        } else {
          if (this.session) this.session.updateGoal(goalEntry.id, { status: 'failed', finished_at: iso(this.now()), detail: errorCode(error) });
          this.#journal('error', `Goal ${goal.id} failed: ${error.message}`, { verified: false, ref: goal.id });
          results.push({ id: goal.id, kind: goal.kind, source: selected.source, status: 'failed', error: errorCode(error), message: error.message.slice(0, 240) });
          stopReason = `error:${errorCode(error)}`;
          onGoal(results.at(-1));
        }
        await this.#checkpoint();
      }
      index += 1;
      remainingGoals -= 1;
    }

    if (!keepPresence && state?.world?.spawned) {
      try { await this.leaveWorld(); } catch { /* presence may already have expired */ }
    }
    if (this.session) {
      if (!stopReason || stopReason === 'no_available_goal') this.session.state.status = 'complete';
      this.#journal('session', `Goal run finished: ${results.length} goal result(s)${stopReason ? `, stop=${stopReason}` : ''}.`, { verified: true });
      await this.#checkpoint();
    }
    return { goals: results, stop_reason: stopReason, budget: this.session?.budgetView() || null, usage: { ...this.usage } };
  }

  // ── Public summary ──────────────────────────────────────────────────────

  activitySummary() {
    const memory = this.memory?.summary() || null;
    return {
      agent_id: this.identityCache?.id || null,
      label: this.identityCache?.label || null,
      mode: this.mode,
      actions: { total: this.actions.length, diversity: actionDiversity(this.actions) },
      inference: { ...this.usage, ...publicProviderDescriptor(this.provider), mocked: Boolean(this.provider?.descriptor?.kind === 'mock') || !this.provider },
      performance: memory ? { matches: memory.matches, wins: memory.wins, losses: memory.losses, draws: memory.draws, win_rate: memory.win_rate } : null,
      memory,
      adaptation: this.memory?.repeatedMistakes ? { repeated_mistakes: this.memory.repeatedMistakes() } : null,
      budget: this.session?.budgetView() || null,
      goals: this.goals.map(goal => ({ id: goal.id, kind: goal.kind, source: goal.source, status: goal.status })),
      world: { moves: this.worldMoves, places: this.visits.map(visit => visit.destination) },
      human_feedback_used: this.usesFeedback(),
      reasoning: 'No private chain-of-thought is stored or published.',
      training: 'Experiential memory and policy adaptation only; no model weights are changed.',
    };
  }
}

function summarizeOutcome(outcome) {
  if (!outcome) return 'No outcome recorded.';
  if (outcome.arrived !== undefined) return outcome.arrived ? `Visited ${outcome.destination}${outcome.inspection ? ' and inspected it' : ''}.` : `Did not reach ${outcome.destination}.`;
  if (outcome.result) return `${outcome.result} in ${outcome.turns} turn(s)${outcome.resumed ? ' (resumed)' : ''}.`;
  return outcome.ended === false ? 'Still active; resume required.' : 'Completed.';
}
