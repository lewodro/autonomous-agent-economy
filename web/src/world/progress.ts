/**
 * Player-facing season progress, verified activity and reward reads.
 *
 * Everything here is server-owned. The browser only renders what these
 * endpoints return: it never invents a balance, a payout or campaign
 * eligibility. Guests receive `signed_in: false`, and their trophies, journal
 * and rivalry records stay in this browser.
 */

export interface SeasonInfo {
  id: string; title: string; points: number; level: number;
  level_progress: number; points_next: number; started_at: string;
}
export interface SeasonObjective {
  id: string; title: string; detail: string; metric: string; target: number; unit: string;
  points: number; progress: number; complete: boolean; completed_at: string | null;
}
export interface ObjectiveWindow { id: string; resets_at: string; items: SeasonObjective[] }
export interface AchievementView {
  id: string; name: string; description: string; category: string;
  target: number; metric: string; progress: number; unlocked: boolean; unlocked_at: string | null;
}
export interface ActivityEvent {
  id: string; type: string; at: string; trust: 'server' | 'account';
  count: number; detail: string | null; match_id: string | null;
}
export interface WorldProgress {
  signed_in: true;
  ref: string;
  display_name: string;
  season: SeasonInfo;
  objectives: { day: ObjectiveWindow; week: ObjectiveWindow };
  achievements: { unlocked: number; total: number; items: AchievementView[] };
  activity: {
    active_seconds: { today: number; week: number; total: number; daily_cap: number; weekly_cap: number };
    totals: Record<string, number>;
    trust: Record<string, string>;
    history: ActivityEvent[];
    last_event_at: string | null;
  };
  scouting: { matches: number; picks: number; winners: number; top3: number; score: number; best: number; pending: Array<{ match_id: string; picks: number; opened_at: string | null }> };
}
export interface LeaderboardEntry {
  rank: number; ref: string; display_name: string; level: number; season_points: number;
  week_active_seconds: number; day_active_seconds: number; ttt_wins: number; ttt_matches: number;
  scout_score: number; scout_winners: number; achievements: number;
}
export interface LeaderboardView {
  generated_at: string;
  season: { id: string; title: string };
  boards: { season: LeaderboardEntry[]; active: LeaderboardEntry[]; arena: LeaderboardEntry[]; scouting: LeaderboardEntry[] };
  totals: { accounts: number; active_players: number; scouting_players: number };
}
export interface CampaignEligibility {
  eligible: boolean;
  reason: string;
  public_metrics?: Record<string, number>;
}
export interface RewardCampaign {
  id: string; title: string; status: 'active' | 'paused' | 'not_configured';
  description: string;
  eligibility: CampaignEligibility;
  rewards: Array<{ rank: number; credits: number }>;
  rules: Record<string, unknown>;
}
export interface RewardClaim {
  id: string; kind: string; credits: number; reason: string | null; status: string; claimed_at: string;
}
export interface RewardsView {
  signed_in: true;
  generated_at: string;
  season: { id: string; title: string; points: number; level: number; level_progress: number; points_next: number };
  achievements: WorldProgress['achievements'];
  verified_activity: {
    source: string;
    active_seconds: WorldProgress['activity']['active_seconds'];
    totals: Record<string, number>;
    trust: Record<string, string>;
    recent: ActivityEvent[];
    last_event_at: string | null;
    note: string;
  };
  scouting: WorldProgress['scouting'];
  inference: {
    enabled: boolean; model: string | null; promo_credits: number; promo_credit_note: string;
    budget_credits: number; per_account_cap: number; granted_to_account: number;
  };
  campaigns: RewardCampaign[];
  claims: { available_credits: number; pending: RewardClaim[]; claimed: RewardClaim[] };
  settled_scouting_reports: number;
  events?: { eligible_results: Array<{ event_id: string; title: string; rank: number | null; points: number }>; note: string };
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw Object.assign(new Error(String(body.error || 'Season progress did not respond')), { status: response.status, code: body.error });
  }
  return body as T;
}

export async function loadProgress(): Promise<WorldProgress | null> {
  const response = await fetch('/api/world/progress', { signal: AbortSignal.timeout(6_000) });
  const body = await read<{ signed_in: boolean; progress: WorldProgress | null }>(response);
  return body.signed_in ? body.progress : null;
}

/** The server bounds every report: input is required and daily/weekly caps apply. */
export async function reportActive(seconds: number, inputs: number): Promise<WorldProgress | null> {
  const response = await fetch('/api/world/progress/active', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seconds, inputs }), signal: AbortSignal.timeout(6_000),
  });
  const body = await read<{ signed_in: boolean; progress: WorldProgress | null }>(response);
  return body.signed_in ? body.progress : null;
}

export async function loadProgressLeaderboards(limit = 5): Promise<LeaderboardView | null> {
  try {
    const response = await fetch(`/api/world/progress/leaderboards?limit=${encodeURIComponent(String(limit))}`, { signal: AbortSignal.timeout(6_000) });
    return await read<LeaderboardView>(response);
  } catch {
    return null;
  }
}

export async function loadRewards(): Promise<RewardsView | null> {
  try {
    const response = await fetch('/api/world/rewards', { signal: AbortSignal.timeout(8_000) });
    const body = await read<{ signed_in: boolean; rewards: RewardsView | null }>(response);
    return body.signed_in ? body.rewards : null;
  } catch {
    return null;
  }
}

export interface ScoutPickInput { agent_id: string; name: string }

/**
 * Send the current local picks so the server can settle them from its own
 * Survival history. Guests are simply told `signed_in: false`; their local
 * scouting record keeps working exactly as before.
 */
export async function syncScoutingPicks(matchId: string, picks: ScoutPickInput[]): Promise<WorldProgress | null> {
  try {
    const response = await fetch('/api/world/scout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ match_id: matchId, picks }), signal: AbortSignal.timeout(6_000),
    });
    const body = await read<{ signed_in: boolean; progress: WorldProgress | null }>(response);
    return body.signed_in ? body.progress : null;
  } catch {
    return null;
  }
}
