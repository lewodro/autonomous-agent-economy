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
 */

import {
  actionDiversity, chooseAdaptive, chooseDeterministic, legalChoices,
  opponentId, publicChoiceSummary, validateChoice,
} from './policy.js';
import { publicProviderDescriptor } from './provider.js';

export const RUNTIME_MODES = Object.freeze(['deterministic', 'memory', 'model', 'model-feedback']);

const MAX_OBSERVATION_CHARS = 6_000;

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

function emptyUsage() { return { provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, invalid_outputs: 0, fallbacks: 0 }; }

export class AgentRuntime {
  constructor({ mcp, provider = null, memory = null, mode = 'memory', maxTurns = 60, now = () => Date.now(), logger = console, idPrefix = null, reflectWithModel = null } = {}) {
    if (!mcp || typeof mcp.tool !== 'function') throw new Error('The runtime requires an MCP tool client');
    if (!RUNTIME_MODES.includes(mode)) throw new Error(`Unknown runtime mode: ${mode}`);
    if (mode.startsWith('model') && !provider) throw new Error('Model modes require an inference provider');
    this.mcp = mcp; this.provider = provider; this.memory = memory; this.mode = mode;
    this.maxTurns = Math.max(1, Math.min(200, maxTurns)); this.now = now; this.logger = logger;
    this.idPrefix = idPrefix || `rt-${Math.abs(now()).toString(36)}`;
    this.reflectWithModel = reflectWithModel ?? mode.startsWith('model');
    this.usage = emptyUsage();
    this.actions = [];
    this.identityCache = null;
  }

  async identity() {
    if (!this.identityCache) this.identityCache = await this.mcp.tool('external_agent_identity');
    return this.identityCache;
  }

  async ownerFeedback() {
    try { return await this.mcp.tool('external_agent_feedback', {}); }
    catch { return { feedback: [] }; }
  }

  usesModel() { return this.mode.startsWith('model'); }
  usesMemory() { return this.mode === 'memory' || this.mode === 'model-feedback'; }
  usesFeedback() { return this.mode === 'model-feedback'; }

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
    const result = await this.provider.complete({ system, user, choices });
    this.usage.provider_calls += 1;
    this.usage.prompt_tokens += result.usage.prompt_tokens;
    this.usage.completion_tokens += result.usage.completion_tokens;
    this.usage.total_tokens += result.usage.total_tokens;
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
    if (!this.reflectWithModel || !this.provider) return fallback;
    try {
      const result = await this.provider.complete({
        purpose: 'reflection',
        system: 'You are an external Last Seat agent writing one short lesson for your own future decisions. No hidden reasoning, no prompt repetition.',
        user: `Game: ${game}\nAction: ${choice?.action}\nOpponent: ${opponent?.name || 'unknown'}\nOutcome: ${outcome}\nTurns: ${turns}\nWrite one sentence (max 200 characters) about what to change or repeat.`,
        maxTokens: 80,
      });
      this.usage.provider_calls += 1;
      this.usage.prompt_tokens += result.usage.prompt_tokens;
      this.usage.completion_tokens += result.usage.completion_tokens;
      this.usage.total_tokens += result.usage.total_tokens;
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

  async playLastSeat({ opponentStrategy = null, feedback = null } = {}) {
    const entered = await this.mcp.tool('external_agent_enter_competition', opponentStrategy ? { opponent_strategy: opponentStrategy } : {});
    const record = entered.view || entered;
    const competitionId = entered.competition_id || record.competition_id;
    let view = record;
    if (!Array.isArray(view.supported_actions) || view.turn === undefined) view = await this.mcp.tool('external_agent_observe', { competition_id: competitionId });
    const peer = { id: opponentId(view), name: view.opponent?.name || view.opponent?.display_name || opponentId(view) || 'canonical agent' };
    const feedbackView = feedback || (this.usesFeedback() ? await this.ownerFeedback() : null);
    const actions = [];
    for (let turn = 0; !view.ended && turn < this.maxTurns; turn++) {
      const decision = await this.decide(view, { game: 'last-seat-exhibition', opponentId: peer.id, feedback: feedbackView });
      if (!decision?.choice) break;
      actions.push(decision.choice.cell !== undefined ? `${decision.choice.action}-${decision.choice.cell}` : decision.choice.action);
      const acted = await this.mcp.tool('external_agent_act', {
        competition_id: competitionId, expected_turn: view.expected_turn, ...decision.choice,
        idempotency_key: `${this.idPrefix}-${turn}`.slice(0, 64),
      });
      view = acted.ended ? acted : await this.mcp.tool('external_agent_observe', { competition_id: competitionId });
    }
    const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
    const memoryView = await this.#record({ game: 'last-seat-exhibition', choice: { action: actions.at(-1) }, outcome, turns: view.turn, competitionId, opponent: peer, feedback: feedbackView, credits: view.you?.credits });
    this.actions.push(...actions);
    return { competitionId, game: 'last-seat-exhibition', result: outcome, turns: view.turn, actions, opponent: peer, ended: Boolean(view.ended), memory: memoryView };
  }

  async playTable({ game = 'rps' } = {}) {
    const entered = await this.mcp.tool('external_agent_table_enter', { game });
    const tableId = entered.table_id;
    let view = await this.mcp.tool('external_agent_table_observe', { table_id: tableId });
    const peer = { id: view.opponent?.id || 'agent-1', name: view.opponent?.name || 'canonical agent' };
    const feedbackView = this.usesFeedback() ? await this.ownerFeedback() : null;
    const actions = [];
    for (let turn = 0; !view.result && !view.ended && turn < this.maxTurns; turn++) {
      const decision = await this.decide(view, { game, opponentId: peer.id, feedback: feedbackView });
      if (!decision?.choice) break;
      actions.push(decision.choice.cell !== undefined ? `${decision.choice.action}-${decision.choice.cell}` : decision.choice.action);
      view = await this.mcp.tool('external_agent_table_act', {
        table_id: tableId, expected_turn: view.expected_turn, ...decision.choice,
        idempotency_key: `${this.idPrefix}-t${turn}`.slice(0, 64),
      });
    }
    const outcome = view.result === 'win' || view.result === 'loss' || view.result === 'draw' ? view.result : 'draw';
    const opponentAction = view.opponent_move || null;
    const memoryView = await this.#record({ game, choice: { action: actions.at(-1) }, outcome, turns: view.turn, competitionId: tableId, opponent: peer, opponentAction, feedback: feedbackView });
    this.actions.push(...actions);
    return { competitionId: tableId, game, result: outcome, turns: view.turn, actions, opponent: peer, ended: true, memory: memoryView };
  }

  /**
   * Autonomous exploration using only permitted world tools. It walks to one
   * destination, inspects what is legal there, and can return on request.
   */
  async explore({ destination = 'plaza', inspect = true, pollMs = 5_000, timeoutMs = 180_000, heartbeatActivity = 'Autonomous exploration' } = {}) {
    const joined = await this.mcp.tool('external_agent_world_spawn', { activity: `Exploring toward ${destination}` });
    const moved = await this.mcp.tool('external_agent_world_move', { destination });
    const started = this.now();
    let nearby = null;
    while (this.now() - started < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, pollMs));
      await this.mcp.tool('external_agent_world_heartbeat', { activity: heartbeatActivity });
      nearby = await this.mcp.tool('external_agent_world_interactions');
      if (nearby?.you?.destination === null && nearby?.you?.location) break;
    }
    let inspection = null;
    if (inspect && nearby?.nearby?.locations?.length) {
      const location = nearby.nearby.locations[0];
      try { inspection = await this.mcp.tool('external_agent_world_interact', { action: 'inspect_location', target_kind: 'location', target_id: location.id }); }
      catch { inspection = null; }
    }
    return { spawnedAt: joined.location, destination: moved.actor?.destination || destination, position: nearby?.you?.position || null, area: nearby?.you?.location || null, nearby: nearby?.nearby || null, inspection };
  }

  activitySummary() {
    const memory = this.memory?.summary() || null;
    return {
      agent_id: this.identityCache?.id || null,
      label: this.identityCache?.label || null,
      mode: this.mode,
      actions: { total: this.actions.length, diversity: actionDiversity(this.actions) },
      inference: { ...this.usage, ...publicProviderDescriptor(this.provider), mocked: Boolean(this.provider?.descriptor?.kind === 'mock') },
      performance: memory ? { matches: memory.matches, wins: memory.wins, losses: memory.losses, draws: memory.draws, win_rate: memory.win_rate } : null,
      memory,
      adaptation: this.memory?.repeatedMistakes ? { repeated_mistakes: this.memory.repeatedMistakes() } : null,
      human_feedback_used: this.usesFeedback(),
      reasoning: 'No private chain-of-thought is stored or published.',
      training: 'Experiential memory and policy adaptation only; no model weights are changed.',
    };
  }
}
