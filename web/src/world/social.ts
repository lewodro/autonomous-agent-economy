/**
 * Browser client for the Social World.
 *
 * The server owns identity, history, filtering and moderation. This module
 * only transports commands and the live chat stream, and keeps a bounded
 * client-side cache so a reconnect can resume from the last sequence number
 * without showing duplicate messages.
 */

export type ChatChannel = 'global' | 'nearby';
export interface ChatSender { ref: string; name: string }
export interface ChatMessage {
  id: string; seq: number; channel: ChatChannel; speaker: 'player' | 'npc';
  sender: ChatSender | null; agent_id: string | null; presence_id: string | null;
  position: { x: number; y: number } | null; text: string; at: string; mine: boolean;
}
export interface OnlineCounts { players: number; agents: number; total: number }
export interface ChatHistory { signed_in: boolean; online: OnlineCounts; server_time: string; channel: ChatChannel; messages: ChatMessage[] }
export interface SocialPerson { ref: string; name: string; online: boolean; at?: string }
export interface SocialMe {
  ref: string; display_name: string;
  settings: { share_activity: boolean; show_online: boolean };
  friends: SocialPerson[]; incoming: SocialPerson[]; outgoing: SocialPerson[];
  blocked: SocialPerson[]; muted: SocialPerson[];
  last_read: { global: string | null; nearby: string | null };
  timeout: { until: string; reason: string } | null;
}
export interface SocialProfile {
  ref: string; display_name: string; member_since: string; online: boolean; character: string | null;
  relationship: { friend: boolean; incoming_request: boolean; outgoing_request: boolean; blocked: boolean; muted: boolean; you: boolean };
  season: { id: string; title: string; points: number; level: number; level_progress: number; points_next: number };
  achievements: { unlocked: number; total: number; earned: Array<{ id: string; name: string; description: string; at: string }> };
  rivalry: Array<{ agent_id: string; name: string; matches: number; wins: number; losses: number; best_streak: number }>;
  scouting: { matches: number; picks: number; winners: number; top3: number; score: number; best: number };
  events: { events: number; best_rank: number | null; points: number };
  verified_play: { active_seconds: Record<string, number>; trust: Record<string, string>; last_event_at: string | null } | null;
  current_activity: string | null;
  privacy: { shares_activity: boolean; shows_online: boolean };
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw Object.assign(new Error(String(body.error || 'Social request failed')), { status: response.status, code: body.code });
  return body as T;
}
function jsonInit(method: string, data: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(8_000) };
}

/** Validate one chat message from the presence stream. */
export function parseChatMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const message = value as Record<string, unknown>;
  if (typeof message.id !== 'string' || !/^msg_[a-f0-9-]{36}$/.test(message.id)) return null;
  if (!Number.isSafeInteger(message.seq) || (message.channel !== 'global' && message.channel !== 'nearby')) return null;
  if (message.speaker !== 'player' && message.speaker !== 'npc') return null;
  if (typeof message.text !== 'string' || !message.text || message.text.length > 240) return null;
  if (typeof message.at !== 'string' || !Number.isFinite(Date.parse(message.at))) return null;
  let sender: ChatSender | null = null;
  if (message.speaker === 'player') {
    const raw = message.sender as Record<string, unknown> | undefined;
    if (!raw || typeof raw.ref !== 'string' || !/^player_[a-f0-9]{16}$/.test(raw.ref) || typeof raw.name !== 'string' || !raw.name || raw.name.length > 40) return null;
    sender = { ref: raw.ref, name: raw.name };
  }
  const position = message.position && typeof message.position === 'object'
    && Number.isFinite((message.position as { x?: unknown }).x) && Number.isFinite((message.position as { y?: unknown }).y)
    ? { x: Number((message.position as { x: number }).x), y: Number((message.position as { y: number }).y) } : null;
  return {
    id: message.id, seq: message.seq as number, channel: message.channel as ChatChannel, speaker: message.speaker,
    sender, agent_id: typeof message.agent_id === 'string' ? message.agent_id : null,
    presence_id: typeof message.presence_id === 'string' ? message.presence_id : null,
    position, text: message.text, at: message.at, mine: false,
  };
}

export async function loadChatHistory(channel: ChatChannel, after?: number): Promise<ChatHistory> {
  const query = `channel=${channel}${after ? `&after=${after}` : ''}`;
  return read<ChatHistory>(await fetch(`/api/world/chat?${query}`, { signal: AbortSignal.timeout(6_000) }));
}

export async function sendChat(channel: ChatChannel, text: string, nonce: string): Promise<{ message: ChatMessage; duplicate: boolean }> {
  return read(await fetch('/api/world/chat', jsonInit('POST', { channel, text, nonce })));
}

export async function markChatRead(channel: ChatChannel, messageId: string | null): Promise<void> {
  try { await fetch('/api/world/chat/read', jsonInit('POST', { channel, message_id: messageId })); } catch {}
}

export async function loadSocialMe(): Promise<{ signed_in: boolean; me: SocialMe | null; online: OnlineCounts; ref?: string }> {
  return read(await fetch('/api/world/social/me', { signal: AbortSignal.timeout(6_000) }));
}

export async function friendAction(action: 'request' | 'accept' | 'decline' | 'remove', ref: string): Promise<{ status: string; me: SocialMe }> {
  return read(await fetch(`/api/world/social/friends/${action}`, jsonInit('POST', { ref })));
}

export async function relationAction(action: 'block' | 'unblock' | 'mute' | 'unmute', ref: string): Promise<{ status: string; me: SocialMe }> {
  return read(await fetch(`/api/world/social/${action}`, jsonInit('POST', { ref })));
}

export async function updateSocialSettings(settings: { share_activity?: boolean; show_online?: boolean }): Promise<{ settings: SocialMe['settings']; me: SocialMe }> {
  return read(await fetch('/api/world/social/settings', jsonInit('POST', settings)));
}

export async function reportPlayer(ref: string, messageId: string | null, reason: string, note = ''): Promise<{ status: string }> {
  return read(await fetch('/api/world/social/report', jsonInit('POST', { ref, message_id: messageId, reason, note })));
}

export async function loadSocialProfile(ref: string): Promise<{ signed_in: boolean; profile: SocialProfile }> {
  return read(await fetch(`/api/world/social/profile/${encodeURIComponent(ref)}`, { signal: AbortSignal.timeout(6_000) }));
}

export async function inviteFriend(ref: string, kind: 'arena'|'event' = 'arena'): Promise<{ sent: boolean; reason: string | null }> {
  return read(await fetch('/api/world/social/invite', jsonInit('POST', { ref, kind })));
}
