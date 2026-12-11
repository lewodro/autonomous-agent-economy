/**
 * Browser client for recurring World Events. Standings are computed by the
 * server from settled scouting reports; this module only reads and registers.
 */

export interface EventEntry {
  rank: number; ref: string; name: string; points: number; matches: number;
  winners: number; top3: number; last_at: string | null; joined_at: string;
}
export interface WorldEventView {
  id: string; kind: string; title: string; description: string; rules: string[];
  status: 'upcoming' | 'active' | 'completed';
  starts_at: string; ends_at: string; server_time: string; countdown_ms: number;
  registered: boolean; entries: EventEntry[]; you: EventEntry | null;
  participants: number; scored_players: number;
}
export interface EventBoard { server_time: string; active: WorldEventView | null; upcoming: WorldEventView | null; completed: WorldEventView[] }
export interface EventEligibility {
  event_id: string; title: string; starts_at: string; ends_at: string; registered: boolean;
  rank: number | null; points: number; matches: number; winners: number; top3: number; participants: number; note: string;
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw Object.assign(new Error(String(body.error || 'Event request failed')), { status: response.status, code: body.code });
  return body as T;
}

export async function loadEventBoard(): Promise<{ signed_in: boolean; board: EventBoard; rewards: { note: string } }> {
  return read(await fetch('/api/world/events', { signal: AbortSignal.timeout(6_000) }));
}

export async function registerForEvent(eventId: string | null): Promise<{ event_id: string; joined_at: string; board: EventBoard }> {
  return read(await fetch('/api/world/events/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: eventId }), signal: AbortSignal.timeout(6_000),
  }));
}

export async function loadEventEligibility(): Promise<{ signed_in: boolean; events: EventEligibility[]; note: string }> {
  return read(await fetch('/api/world/events/eligibility', { signal: AbortSignal.timeout(6_000) }));
}

/** Compact, dependency-free countdown for the event board. */
export function countdownLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'now';
  const seconds = Math.floor(ms / 1_000);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor(seconds % 86_400 / 3_600);
  const minutes = Math.floor(seconds % 3_600 / 60);
  const rest = seconds % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}
