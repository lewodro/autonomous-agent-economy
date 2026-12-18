/**
 * Decision policies for the external-agent reference runtime.
 *
 * Every policy returns a structured action that the runtime still validates
 * against the authoritative observation before submitting it. Policies never
 * mutate server state and never claim hidden reasoning.
 */

import { MOVES } from '../src/rps.js';
import { legalCells, winningCell } from '../src/tictactoe.js';

export function legalChoices(view) {
  if (Array.isArray(view?.supported_actions)) {
    const choices = [];
    for (const entry of view.supported_actions) {
      if (!entry?.available) continue;
      if (entry.requires_target) for (const target of entry.legal_targets || []) choices.push({ action: entry.action, target });
      else choices.push({ action: entry.action });
    }
    return choices;
  }
  if (Array.isArray(view?.legal_actions)) return view.legal_actions.map(entry => ({ ...entry }));
  return [];
}

export function ownCredits(view) {
  const credits = view?.you?.credits;
  if (Number.isFinite(credits)) return credits;
  const me = view?.observation?.agents?.find(candidate => candidate.id === view?.you?.id);
  return Number.isFinite(me?.credits) ? me.credits : null;
}

export function opponentId(view) {
  if (view?.opponent?.id) return view.opponent.id;
  return view?.observation?.agents?.find(candidate => candidate.id !== view?.you?.id && candidate.alive)?.id || null;
}

/** Parse explicit, machine-readable owner directives. Everything else is context. */
export function feedbackDirectives(feedback) {
  const entries = Array.isArray(feedback?.feedback) ? feedback.feedback : Array.isArray(feedback) ? feedback : [];
  let guardThreshold = null;
  const directives = [];
  for (const entry of entries) {
    const text = typeof entry?.text === 'string' ? entry.text : '';
    const guard = /policy:guard-at-or-below-(\d)/.exec(text);
    const prefer = /policy:prefer-([a-z-]+)/.exec(text);
    if (guard) guardThreshold = Math.max(0, Math.min(9, Number(guard[1])));
    if (prefer) directives.push({ id: entry.id, action: prefer[1], text: text.slice(0, 160) });
    if (guard) directives.push({ id: entry.id, action: 'guard', text: text.slice(0, 160) });
  }
  return { guardThreshold, directives };
}

function tableGame(view) {
  return view?.game === 'tictactoe' || view?.game === 'rps' || Array.isArray(view?.legal_actions);
}

function chooseTicTacToe(view, { useMemory = false } = {}) {
  const cells = view?.board?.cells || view?.board;
  const legal = Array.isArray(cells) ? legalCells(cells) : (view?.legal_actions || []).map(entry => entry.cell).filter(Number.isInteger);
  if (!legal.length) return null;
  if (useMemory && Array.isArray(cells)) {
    const win = winningCell(cells, 'a');
    if (win !== null) return { action: 'place', cell: win };
    const block = winningCell(cells, 'b');
    if (block !== null) return { action: 'place', cell: block };
    if (legal.includes(4)) return { action: 'place', cell: 4 };
    const corner = legal.find(cell => [0, 2, 6, 8].includes(cell));
    if (corner !== undefined) return { action: 'place', cell: corner };
  }
  return { action: 'place', cell: legal.includes(4) ? 4 : legal[0] };
}

function counterMove(hint) {
  const moves = hint?.opponent_moves || {};
  const favourite = Object.entries(moves).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!MOVES.includes(favourite)) return null;
  return favourite === 'rock' ? 'paper' : favourite === 'paper' ? 'scissors' : 'rock';
}

function chooseRps(view, { useMemory = false, turn = 0 } = {}) {
  if (useMemory) {
    const counter = counterMove(view?.__hint);
    if (counter) return { action: counter };
  }
  return { action: MOVES[turn % MOVES.length] };
}

/** Baseline: the original deterministic Last Seat heuristic, no memory. */
export function chooseDeterministic(view) {
  const choices = legalChoices(view);
  if (!choices.length) return null;
  if (view?.game === 'tictactoe' || choices.some(choice => choice.cell !== undefined)) return chooseTicTacToe(view);
  if (view?.game === 'rps' || choices.every(choice => MOVES.includes(choice.action))) return chooseRps(view, { turn: view?.turn || 0 });
  const me = view.you;
  const targets = (view.observation?.agents || []).filter(candidate => candidate.alive && candidate.id !== me?.id);
  const richest = [...targets].sort((a, b) => b.credits - a.credits)[0];
  const credits = ownCredits(view) ?? 0;
  if (richest && credits >= 3 && choices.some(choice => choice.action === 'challenge' && choice.target === richest.id)) return { action: 'challenge', target: richest.id };
  if (credits <= 1 && choices.some(choice => choice.action === 'guard')) return { action: 'guard' };
  return choices.find(choice => choice.action === 'work') || choices[0];
}

/**
 * Adaptive: same legal-action discipline, but the guard threshold and target
 * choice respond to owner feedback and to this agent's recorded opponent
 * history. No model is involved.
 */
export function chooseAdaptive(view, { memory = null, feedback = null } = {}) {
  const choices = legalChoices(view);
  if (!choices.length) return null;
  const peer = opponentId(view);
  const hint = memory?.hintFor?.(peer) || null;
  const directives = feedbackDirectives(feedback);
  const turn = view?.turn || 0;
  if (view?.game === 'tictactoe' || choices.some(choice => choice.cell !== undefined)) return chooseTicTacToe(view, { useMemory: true });
  if (view?.game === 'rps' || choices.every(choice => MOVES.includes(choice.action))) return chooseRps({ ...view, __hint: hint }, { useMemory: true, turn });
  const credits = ownCredits(view) ?? 0;
  const threshold = directives.guardThreshold ?? (hint && hint.streak <= -2 ? 2 : 1);
  if (credits <= threshold && choices.some(choice => choice.action === 'guard')) return { action: 'guard' };
  const challengedWell = hint?.actions?.challenge?.losses >= 2;
  const targets = [...new Set(choices.filter(choice => choice.target).map(choice => choice.target))];
  const target = targets
    .map(id => ({ id, record: memory?.hintFor?.(id) || null }))
    .sort((a, b) => (b.record?.losses || 0) - (a.record?.losses || 0) || a.id.localeCompare(b.id))[0]?.id;
  if (!challengedWell && target && credits >= 3 && choices.some(choice => choice.action === 'challenge' && choice.target === target)) return { action: 'challenge', target };
  if (credits <= threshold + 1 && choices.some(choice => choice.action === 'cooperate' && choice.target === target)) return { action: 'cooperate', target };
  return choices.find(choice => choice.action === 'work') || choices[0];
}

/** Shannon entropy over chosen actions, with an explicit sample size. */
export function actionDiversity(actions) {
  const list = (actions || []).map(entry => typeof entry === 'string' ? entry : entry?.cell !== undefined ? `${entry.action}-${entry.cell}` : entry?.action).filter(Boolean);
  const counts = new Map();
  for (const action of list) counts.set(action, (counts.get(action) || 0) + 1);
  const total = list.length;
  let entropy = 0;
  for (const count of counts.values()) { const p = count / total; entropy -= p * Math.log2(p); }
  const normalized = counts.size <= 1 ? 0 : entropy / Math.log2(Math.max(2, counts.size));
  return { total, distinct: counts.size, entropy: Math.round(entropy * 1000) / 1000, normalized: Math.round(normalized * 1000) / 1000 };
}

/** Keep only a legal choice; used to validate model output before submission. */
export function validateChoice(view, choice) {
  if (!choice || typeof choice !== 'object') return null;
  const action = typeof choice.action === 'string' ? choice.action : null;
  if (!action) return null;
  const matches = legalChoices(view).filter(candidate => candidate.action === action
    && (candidate.target === undefined || candidate.target === choice.target)
    && (candidate.cell === undefined || candidate.cell === choice.cell));
  if (!matches.length) return null;
  const match = matches.find(candidate => (choice.target === undefined || candidate.target === choice.target) && (choice.cell === undefined || candidate.cell === choice.cell)) || matches[0];
  return { ...match };
}

export function publicChoiceSummary(choice) {
  if (!choice) return 'No legal action was available.';
  if (choice.action === 'place') return `Placed on cell ${choice.cell}.`;
  if (MOVES.includes(choice.action)) return `Played ${choice.action}.`;
  if (choice.action === 'challenge') return `Challenged ${choice.target}.`;
  if (choice.action === 'cooperate') return `Offered cooperation to ${choice.target}.`;
  if (choice.action === 'guard') return 'Guarded against challenges.';
  if (choice.action === 'work') return 'Worked to earn credits.';
  return `Selected ${choice.action}.`;
}
