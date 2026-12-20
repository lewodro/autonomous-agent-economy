/**
 * Public, verified activity summary for one runtime session.
 *
 * Everything here is derived from server-authoritative results, the runtime's
 * own budget counters and bounded experiential memory. It never contains
 * provider credentials, raw prompts, chain-of-thought or unverified claims. If
 * an inference call did not happen (or used the deterministic mock), the report
 * says so explicitly.
 */

const INSTRUCTION_KEYS = new Set(['api_key', 'token', 'secret', 'authorization', 'owner_token']);

function iso(ms) { return new Date(ms).toISOString(); }

function safeProvider(provider = null) {
  if (!provider) {
    return { kind: null, model: null, endpoint_host: null, local: null, credential_persisted: false };
  }
  const descriptor = provider.descriptor || provider;
  return {
    kind: descriptor.kind || null, model: descriptor.model || null,
    endpoint_host: descriptor.endpoint_host || null, local: descriptor.local ?? null,
    credential_persisted: false, paid_by: 'the external runtime',
  };
}

function safeIdentity(identity = null) {
  if (!identity) return null;
  return {
    id: identity.id || null,
    label: identity.label || null,
    display_name: identity.display_name || null,
    personality: identity.personality || null,
    objectives: identity.objectives || null,
    appearance: typeof identity.appearance === 'string' ? identity.appearance : (identity.appearance?.id || null),
    runtime: identity.runtime && typeof identity.runtime === 'object'
      ? { runtime: identity.runtime.runtime || null, model: identity.runtime.model || null }
      : null,
    description: identity.description || null,
  };
}

function inferenceLabel({ calls, provider }) {
  if (!calls) return 'not_invoked';
  if (provider?.kind === 'mock' || provider?.mocked) return 'mocked';
  return 'provider_reported';
}

function verifiedMatches(goals = []) {
  const matches = [];
  for (const goal of goals) {
    const outcome = goal?.outcome;
    if (!outcome || typeof outcome !== 'object') continue;
    if (outcome.ended !== true) continue;
    if (typeof outcome.competitionId !== 'string') continue;
    const game = goal.game || outcome.game || (goal.kind === 'competition' ? 'last-seat-exhibition' : 'unknown');
    matches.push({
      game, id: outcome.competitionId,
      result: outcome.result, turns: outcome.turns ?? null,
      opponent: outcome.opponent ? { id: outcome.opponent.id || null, name: outcome.opponent.name || null } : null,
      resumed: Boolean(outcome.resumed),
      verified: true, authority: game === 'last-seat-exhibition' ? 'Last Seat competition settlement' : 'Last Seat deterministic table rules',
    });
  }
  return matches;
}

export function buildReport({ session = null, runtime = null, memory = null, provider = null, now = () => Date.now() } = {}) {
  const state = session?.state || null;
  const identity = safeIdentity(runtime?.identityCache || null);
  const providerInfo = safeProvider(provider || runtime?.provider || (state?.provider ? { descriptor: state.provider } : null));
  const usage = runtime?.usage ? { ...runtime.usage } : { provider_calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, invalid_outputs: 0, fallbacks: 0, estimated: true };
  const memorySummary = memory?.summary ? memory.summary() : (runtime?.memory?.summary?.() || null);
  const places = memory?.visitedPlaces ? memory.visitedPlaces() : (runtime?.memory?.visitedPlaces?.() || []);
  const goals = state?.goals || (runtime?.goals || []).map(goal => ({ id: goal.id, kind: goal.kind, source: goal.source, status: goal.status, detail: null, started_at: null, finished_at: null }));
  const budget = session?.budgetView ? session.budgetView() : null;
  const matches = verifiedMatches(runtime?.goals || []);
  // Include settled matches recorded in the journal by earlier processes.
  const journal = state?.journal || [];
  const recordedMatchRefs = new Set(matches.map(match => match.id));
  for (const entry of journal) {
    if (entry.kind !== 'match' || !entry.verified || !entry.ref || recordedMatchRefs.has(entry.ref)) continue;
    const parsed = /settled: (win|loss|draw) in (\d+) turn\(?s?\)? vs (.+?)\.?$/.exec(entry.summary || '');
    if (!parsed) continue;
    const table = /^(rps|tictactoe) table exhibition/.exec(entry.summary || '');
    recordedMatchRefs.add(entry.ref);
    matches.push({
      game: table ? table[1] : 'last-seat-exhibition',
      id: entry.ref, result: parsed[1], turns: Number(parsed[2]), opponent: null, resumed: false,
      verified: true, authority: 'Last Seat settlement (journal from this agent session)',
    });
  }
  const inference = {
    provider_calls: usage.provider_calls || 0,
    prompt_tokens: usage.prompt_tokens || 0,
    completion_tokens: usage.completion_tokens || 0,
    total_tokens: usage.total_tokens || 0,
    invalid_outputs: usage.invalid_outputs || 0,
    fallbacks: usage.fallbacks || 0,
    usage_estimated: Boolean(usage.estimated) && (usage.provider_calls || 0) > 0,
    label: inferenceLabel({ calls: usage.provider_calls || 0, provider: providerInfo }),
    provider: providerInfo,
  };
  return {
    schema: 'last-seat-agent-session-report/v1',
    generated_at: iso(now()),
    agent: identity,
    runtime: {
      mode: runtime?.mode || state?.mode || null,
      feedback_enabled: Boolean(runtime?.usesFeedback?.()),
      memory_enabled: Boolean(runtime?.memory),
      provider: providerInfo,
    },
    session: state ? {
      agent_id: state.agent_id,
      status: state.status,
      created_at: state.created_at,
      updated_at: state.updated_at,
      resumed_count: state.resumed_count,
      resumed_at: state.resumed_at,
      active_competition: state.active_competition ? { competition_id: state.active_competition.competition_id, settled: Boolean(state.active_competition.settled) } : null,
      active_table: state.active_table ? { table_id: state.active_table.table_id, game: state.active_table.game, settled: Boolean(state.active_table.settled) } : null,
      world: state.world || null,
    } : null,
    budget,
    goals: goals.map(goal => ({
      id: goal.id, kind: goal.kind, source: goal.source, status: goal.status,
      started_at: goal.started_at || null, finished_at: goal.finished_at || null, detail: goal.detail || null,
    })),
    matches,
    world: {
      moves_this_process: runtime?.worldMoves ?? 0,
      visited: places.map(place => ({
        id: place.id, name: place.name, kind: place.kind, visits: place.visits, inspected: Boolean(place.inspected),
        first_visit_at: place.first_visit_at, last_visit_at: place.last_visit_at,
      })),
    },
    memory: memorySummary,
    inference,
    journal: journal.slice(-40).map(entry => ({ at: entry.at, kind: entry.kind, summary: entry.summary, verified: entry.verified, ref: entry.ref })),
    verification: {
      outcomes: 'Server-authoritative settlement only; the runtime never self-reports a win.',
      unverified_claims_included: false,
      private_reasoning_collected: false,
      credentials_included: false,
      training_claim: 'Experiential memory and policy selection/adaptation only. No neural-network weight training or fine-tuning occurs.',
    },
  };
}

function mark(verified) { return verified ? 'verified' : 'unverified'; }

export function formatReport(report) {
  const lines = [];
  lines.push(`# Last Seat agent session report`);
  lines.push('');
  const agent = report.agent;
  if (agent) {
    lines.push(`- **Agent**: ${agent.label || agent.display_name || agent.id || 'unknown'} (${agent.id || 'n/a'})`);
    lines.push(`- **Owner-configured**: personality "${agent.personality || 'n/a'}", appearance ${agent.appearance || 'n/a'}, runtime ${agent.runtime?.runtime || 'n/a'}/${agent.runtime?.model || 'n/a'}`);
    lines.push(`- **Objectives**: ${agent.objectives || 'n/a'}`);
  }
  lines.push(`- **Mode**: ${report.runtime?.mode || 'n/a'} · memory ${report.runtime?.memory_enabled ? 'on' : 'off'} · owner feedback ${report.runtime?.feedback_enabled ? 'on' : 'off'}`);
  const provider = report.inference.provider;
  lines.push(`- **Inference**: ${report.inference.label} · ${provider.kind || 'none'}/${provider.model || 'none'} · ${report.inference.provider_calls} call(s) · ${report.inference.total_tokens} token(s)${report.inference.usage_estimated ? ' (estimated)' : ''}${report.inference.invalid_outputs ? ` · ${report.inference.invalid_outputs} invalid output(s) fell back` : ''}`);
  lines.push('');
  if (report.session) {
    lines.push(`## Session`);
    lines.push('');
    lines.push(`Status ${report.session.status} · created ${report.session.created_at} · resumed ${report.session.resumed_count} time(s)${report.session.resumed_at ? ` (last ${report.session.resumed_at})` : ''}`);
    lines.push('');
  }
  if (report.budget) {
    const { limits, used, remaining } = report.budget;
    lines.push(`## Budget`);
    lines.push('');
    lines.push('| Resource | Limit | Used | Remaining |');
    lines.push('| --- | ---: | ---: | ---: |');
    lines.push(`| Provider calls | ${limits.max_provider_calls} | ${used.provider_calls} | ${remaining.provider_calls} |`);
    lines.push(`| Tokens | ${limits.max_tokens} | ${used.total_tokens} | ${remaining.tokens} |`);
    lines.push(`| Matches | ${limits.max_matches} | ${used.matches} | ${remaining.matches} |`);
    lines.push(`| World moves | ${limits.max_world_moves} | ${used.world_moves} | ${remaining.world_moves} |`);
    lines.push(`| Actions | ${limits.max_actions} | ${used.actions} | ${remaining.actions} |`);
    lines.push(`| Wall-clock (ms) | ${limits.max_session_ms} | ${used.elapsed_ms} | ${remaining.millis} |`);
    lines.push('');
  }
  lines.push(`## Goals`);
  lines.push('');
  if (!report.goals.length) lines.push('No goals were recorded.');
  for (const goal of report.goals) {
    lines.push(`- \`${goal.id}\` · ${goal.status} · source ${goal.source}${goal.detail ? ` — ${goal.detail}` : ''}`);
  }
  lines.push('');
  lines.push(`## Verified matches`);
  lines.push('');
  if (!report.matches.length) lines.push('No settled matches in this session.');
  else {
    lines.push('| Game | Id | Result | Turns | Opponent | Resumed | Verified |');
    lines.push('| --- | --- | --- | ---: | --- | --- | --- |');
    for (const match of report.matches) lines.push(`| ${match.game} | ${match.id} | ${match.result} | ${match.turns ?? '—'} | ${match.opponent?.name || '—'} | ${match.resumed ? 'yes' : 'no'} | ${mark(match.verified)} |`);
  }
  lines.push('');
  lines.push(`## World`);
  lines.push('');
  if (!report.world.visited.length) lines.push('No world locations visited.');
  else {
    lines.push('| Location | Name | Visits | Inspected | Last visit |');
    lines.push('| --- | --- | ---: | --- | --- |');
    for (const place of report.world.visited) lines.push(`| ${place.id} | ${place.name} | ${place.visits} | ${place.inspected ? 'yes' : 'no'} | ${place.last_visit_at} |`);
  }
  lines.push('');
  if (report.memory) {
    lines.push(`## Experiential memory`);
    lines.push('');
    lines.push(`${report.memory.matches} match(es): ${report.memory.wins}W-${report.memory.losses}L-${report.memory.draws}D · win rate ${report.memory.win_rate}% · ${report.memory.lessons} lesson(s) · ${report.memory.places_visited ?? 0} place(s) · repeated mistakes ${report.memory.repeated_mistakes}`);
    lines.push('');
  }
  lines.push(`## Honesty boundaries`);
  lines.push('');
  lines.push(`- Outcomes: ${report.verification.outcomes}`);
  lines.push(`- Training: ${report.verification.training_claim}`);
  lines.push(`- Private reasoning collected: ${report.verification.private_reasoning_collected ? 'yes' : 'no'} · credentials included: ${report.verification.credentials_included ? 'yes' : 'no'}`);
  return lines.join('\n');
}

export function assertPublicReport(report) {
  const text = JSON.stringify(report);
  if (text.includes('Bearer ') || text.includes('lsa_') || text.includes('lsown_')) throw new Error('Report contains a credential-shaped value');
  for (const key of Object.keys(report)) if (INSTRUCTION_KEYS.has(key)) throw new Error(`Report contains forbidden field ${key}`);
  return true;
}
