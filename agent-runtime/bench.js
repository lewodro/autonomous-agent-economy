/**
 * Reproducible agent-learning experiments.
 *
 * Compares four modes against the same opponent sequence:
 *   deterministic · memory-adaptive · model-driven · model-driven + human feedback
 *
 * Metrics are computed only from settled, authoritative episodes and the
 * runtime's own bounded records. Inference usage comes from provider-reported
 * usage when present, otherwise from clearly marked estimates. No metric is
 * fabricated and no private reasoning is included.
 */

import { actionDiversity } from './policy.js';

export const BENCH_MODES = Object.freeze(['deterministic', 'memory', 'model', 'model-feedback']);
export const OPPONENT_SEQUENCE = Object.freeze(['aggressive', 'conservative', 'opportunist', 'cooperative']);

export function summarizeEpisodes(episodes = []) {
  const list = episodes.filter(Boolean);
  const matches = list.length;
  const count = result => list.filter(episode => episode.result === result).length;
  const wins = count('win'), losses = count('loss'), draws = count('draw');
  const actions = list.flatMap(episode => episode.actions || []);
  const midpoint = Math.ceil(matches / 2);
  const rate = subset => subset.length ? Math.round(subset.filter(episode => episode.result === 'win').length / subset.length * 1000) / 10 : 0;
  const firstHalf = list.slice(0, midpoint), secondHalf = list.slice(midpoint);
  const inference = list.reduce((totals, episode) => ({
    calls: totals.calls + (episode.inference?.calls || 0),
    tokens: totals.tokens + (episode.inference?.tokens || 0),
  }), { calls: 0, tokens: 0 });
  const byOpponent = {};
  for (const episode of list) {
    const key = episode.opponent_strategy || episode.opponent?.id || 'unknown';
    const record = byOpponent[key] || (byOpponent[key] = { matches: 0, wins: 0, losses: 0, draws: 0 });
    record.matches += 1;
    record[episode.result === 'win' ? 'wins' : episode.result === 'loss' ? 'losses' : 'draws'] += 1;
  }
  return {
    matches, wins, losses, draws,
    win_rate: matches ? Math.round(wins / matches * 1000) / 10 : 0,
    score_rate: matches ? Math.round((wins + draws / 2) / matches * 1000) / 10 : 0,
    non_loss_rate: matches ? Math.round((matches - losses) / matches * 1000) / 10 : 0,
    action_diversity: actionDiversity(actions),
    repeated_mistakes: list.at(-1)?.repeated_mistakes ?? 0,
    adaptation: {
      first_half_win_rate: rate(firstHalf),
      second_half_win_rate: rate(secondHalf),
      delta: Math.round((rate(secondHalf) - rate(firstHalf)) * 10) / 10,
    },
    inference,
    by_opponent: byOpponent,
    turns: list.reduce((sum, episode) => sum + (episode.turns || 0), 0),
  };
}

/**
 * Run one mode. `runtime` is an AgentRuntime, `call` the owner HTTP client and
 * `ownerToken`/`agentId` let the benchmark play the owner for the feedback arm.
 */
export async function runMode({ mode, runtime, call = null, ownerToken = null, agentId = null, matches = 8, opponentSequence = OPPONENT_SEQUENCE, teach = true, game = 'last-seat-exhibition', onEpisode = () => {} } = {}) {
  const episodes = [];
  for (let index = 0; index < matches; index++) {
    const opponentStrategy = opponentSequence[index % opponentSequence.length];
    if (mode === 'model-feedback' && teach && index > 0 && call && ownerToken && agentId) {
      const previous = episodes.at(-1);
      const text = previous.result === 'loss'
        ? 'After that loss: protect earlier. policy:guard-at-or-below-2'
        : previous.result === 'win'
          ? 'That worked; keep the pressure. policy:prefer-work'
          : 'A draw: vary the opening instead of repeating it.';
      await call('POST', `/api/external-agents/${agentId}/feedback`, {
        token: ownerToken,
        body: { text, objectives: 'Improve against repeat opponents', ...(/^cmp-/.test(previous.competitionId || '') ? { competition_id: previous.competitionId } : {}), game_id: game === 'tictactoe' ? 'external-tictactoe-exhibition' : 'last-seat-exhibition', match_result: previous.result },
      });
    }
    const before = { calls: runtime.usage.provider_calls, tokens: runtime.usage.total_tokens };
    const episode = game === 'tictactoe' ? await runtime.playTable({ game: 'tictactoe' }) : await runtime.playLastSeat({ opponentStrategy });
    const record = {
      index, opponent_strategy: game === 'tictactoe' ? (episode.opponent?.id || 'canonical') : opponentStrategy, competitionId: episode.competitionId,
      result: episode.result, turns: episode.turns, actions: episode.actions,
      opponent: episode.opponent,
      inference: { calls: runtime.usage.provider_calls - before.calls, tokens: runtime.usage.total_tokens - before.tokens },
      repeated_mistakes: runtime.memory?.repeatedMistakes?.() ?? null,
      memory_summary: runtime.memory?.summary?.() ?? null,
    };
    episodes.push(record);
    onEpisode(record);
  }
  return { mode, game, provider: runtime.provider?.descriptor || null, ...summarizeEpisodes(episodes), episodes };
}

export function formatMarkdown(results) {
  const modes = Object.keys(results.modes || {});
  const header = '| Mode | Matches | Win % | Score % | W-L-D | Action diversity | Repeated mistakes | First→second half | Inference calls | Tokens |';
  const divider = '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';
  const rows = modes.map(mode => {
    const value = results.modes[mode];
    return `| ${mode} | ${value.matches} | ${value.win_rate} | ${value.score_rate} | ${value.wins}-${value.losses}-${value.draws} | ${value.action_diversity.distinct} (${value.action_diversity.normalized}) | ${value.repeated_mistakes} | ${value.adaptation.first_half_win_rate} → ${value.adaptation.second_half_win_rate} (${value.adaptation.delta >= 0 ? '+' : ''}${value.adaptation.delta}) | ${value.inference.calls} | ${value.inference.tokens} |`;
  });
  return [header, divider, ...rows].join('\n');
}

export const METRIC_DEFINITIONS = Object.freeze({
  win_rate: 'wins / settled matches × 100',
  score_rate: '(wins + draws / 2) / settled matches × 100, so a draw is half credit',
  non_loss_rate: 'matches without a loss / settled matches × 100',
  repeated_mistakes: 'extra occurrences of the same action in the same opponent/credit context after a loss; only tracked when memory is enabled',
  action_diversity: 'distinct actions and normalised Shannon entropy over every submitted action',
  adaptation: 'second-half win rate minus first-half win rate over the same opponent sequence',
  inference: 'provider calls and total tokens; mock or estimated usage is labelled in the runtime descriptor',
});
