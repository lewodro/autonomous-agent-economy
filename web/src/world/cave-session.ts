/**
 * Cave session controller shared by the 3D Aftergrowth cave and the 2D pixel
 * cave. It only sends intents to /api/world/cave and stores the last public
 * view; every rule (walls, damage, loot, settlement) stays on the server.
 */
import {
  CAVE_CONTRACT, caveActionPriority, type CaveAction, type CaveChestView, type CaveFloorLayout,
  type CaveMonsterView, type CavePoint, type CaveResourceView, type CaveRunView,
} from './gameplay-contracts.js';

export interface CaveInput { x: number; y: number }

export function walkableInLayout(layout: CaveFloorLayout | null | undefined, point: CavePoint, radius = CAVE_CONTRACT.player.radius): boolean {
  if (!layout || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
  const inside = (rect: { x: number; y: number; width: number; height: number }) =>
    point.x >= rect.x + radius && point.x <= rect.x + rect.width - radius
    && point.y >= rect.y + radius && point.y <= rect.y + rect.height - radius;
  return layout.rooms.some(inside) || layout.corridors.some(inside);
}

/** Presentation-side prediction. Axis separated so walls slide like the server check. */
export function moveInCave(
  layout: CaveFloorLayout | null | undefined, position: CavePoint, input: CaveInput,
  dt: number, speed: number, radius = CAVE_CONTRACT.player.radius,
): { x: number; y: number; moved: boolean } {
  if (!layout || !Number.isFinite(dt) || dt <= 0) return { x: position.x, y: position.y, moved: false };
  const length = Math.hypot(input.x, input.y);
  if (!(length > 0.001)) return { x: position.x, y: position.y, moved: false };
  const step = Math.min(1, length) * speed * Math.min(dt, 0.05);
  const dx = input.x / Math.max(1, length) * step;
  const dy = input.y / Math.max(1, length) * step;
  let x = position.x, y = position.y;
  if (Math.abs(dx) > 0.0001 && walkableInLayout(layout, { x: x + dx, y }, radius)) x += dx;
  if (Math.abs(dy) > 0.0001 && walkableInLayout(layout, { x, y: y + dy }, radius)) y += dy;
  return { x, y, moved: Math.hypot(x - position.x, y - position.y) > 0.0001 };
}

export interface CaveInteraction {
  action: CaveAction;
  id?: string;
  label: string;
  prompt: string;
  position?: CavePoint;
  target?: CaveMonsterView | CaveResourceView | CaveChestView | { id: string; x: number; y: number };
}

const distance = (a: CavePoint, b: CavePoint) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * One contextual interaction chosen from the shared priority table, so the 3D
 * HUD, the 2D client and the mobile button always agree on what `E` does.
 */
export function nearestCaveInteraction(view: CaveRunView | null, position: CavePoint): CaveInteraction {
  if (!view) return { action: 'none', label: 'Loading cave', prompt: '' };
  const layout = view.level_layout;
  const interactRadius = CAVE_CONTRACT.player.interact_radius;
  const gatherRadius = CAVE_CONTRACT.player.gather_radius;
  const nearest = <T extends CavePoint>(items: T[], range: number): T | null => items
    .filter(item => distance(item, position) <= range)
    .sort((a, b) => distance(a, position) - distance(b, position))[0] ?? null;
  const chest = nearest(view.chests.filter(value => !value.opened), interactRadius);
  const relic = view.relic && !view.relic.collected && distance(view.relic, position) <= interactRadius ? view.relic : null;
  const atExit = distance(layout.exit, position) <= interactRadius;
  const atDescent = layout.descent ? distance(layout.descent, position) <= interactRadius : false;
  const resource = nearest(view.resources.filter(value => !value.gathered), gatherRadius);
  const monster = nearest(view.monsters.filter(value => value.alive), view.weapon.range);
  const action = caveActionPriority({
    chest: Boolean(chest), relic: Boolean(relic), exit: atExit, descent: atDescent,
    gather: Boolean(resource), monster: Boolean(monster),
  });
  if (action === 'chest' && chest) {
    return { action, id: chest.id, label: 'Open chest', prompt: 'Open chest', position: chest, target: chest };
  }
  if (action === 'relic' && relic) {
    return { action, id: relic.id, label: `Take ${relic.name}`, prompt: `Take ${relic.name}`, position: relic, target: relic };
  }
  if (action === 'exit') {
    const label = view.depth > 1 ? 'Climb up' : 'Extract & bank';
    const prompt = view.depth > 1
      ? `Climb up to depth ${view.depth - 1}`
      : `Extract and bank ${view.carried.credits} CR · ${view.carried.xp} XP`;
    return { action, label, prompt, position: layout.exit };
  }
  if (action === 'descent') {
    return {
      action, label: view.cleared ? `Descend to depth ${view.depth + 1}` : 'Sealed passage',
      prompt: view.cleared ? `Descend to depth ${view.depth + 1}` : `Sealed · defeat ${Math.max(0, view.required - view.kills)} more`,
      position: layout.descent ?? undefined,
    };
  }
  if (action === 'gather' && resource) {
    return { action, id: resource.id, label: `Gather ${resource.label.toLowerCase()}`, prompt: `Gather ${resource.label.toLowerCase()}`, position: resource, target: resource };
  }
  if (action === 'attack' && monster) {
    return { action, id: monster.id, label: `Strike ${monster.kind}`, prompt: `Strike ${monster.boss ? 'boss ' : ''}${monster.kind}`, position: monster, target: monster };
  }
  if (view.cleared && layout.descent) {
    return { action: 'none', label: 'Floor cleared', prompt: `Passage open · head ${directionLabel(position, layout.descent)}` };
  }
  return {
    action: 'none', label: 'Explore',
    prompt: view.carried.credits || view.carried.xp
      ? 'Return to the entrance to bank carried loot'
      : 'Explore the floor · gather, fight or find the passage',
  };
}

export function directionLabel(from: CavePoint, to: CavePoint): string {
  const dx = to.x - from.x, dy = to.y - from.y;
  const eastWest = dx < 0 ? 'west' : 'east', northSouth = dy < 0 ? 'north' : 'south';
  if (Math.abs(dx) > Math.abs(dy) * 1.6) return eastWest;
  if (Math.abs(dy) > Math.abs(dx) * 1.6) return northSouth;
  return `${northSouth}-${eastWest}`;
}

export class CaveRequestError extends Error {
  code: string;
  status: number;
  constructor(message: string, code = 'CAVE_REQUEST_FAILED', status = 0) {
    super(message);
    this.name = 'CaveRequestError';
    this.code = code; this.status = status;
  }
}

type Json = Record<string, unknown>;

export class CaveSession {
  run: CaveRunView | null = null;
  siteId = 'cave-north';
  account: unknown = null;
  private sequence = 0;

  requestId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.sequence.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private async request<T>(path: string, body?: Json, timeoutMs = 6000): Promise<T> {
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => ({})) as Json & { error?: string; code?: string };
    if (!response.ok) throw new CaveRequestError(data.error || 'Cave request failed', data.code || 'CAVE_REQUEST_FAILED', response.status);
    return data as unknown as T;
  }

  private async action<T>(name: string, fields: Json = {}): Promise<T> {
    if (!this.run) throw new CaveRequestError('No active cave run', 'CAVE_RUN_NOT_FOUND', 404);
    const data = await this.request<T & { run_id?: string }>(`/api/world/cave/${name}`, { run_id: this.run.run_id, ...fields });
    if (data && typeof data === 'object' && 'run_id' in data && 'level_layout' in data) {
      this.run = data as unknown as CaveRunView;
    }
    return data;
  }

  async start(siteId = this.siteId, exterior?: CavePoint): Promise<CaveRunView> {
    const data = await this.request<{ run: CaveRunView; account?: unknown; resumed?: boolean; respawned?: boolean }>(
      '/api/world/cave/start', { site_id: siteId, ...(exterior ? { exterior } : {}) },
    );
    this.run = data.run;
    this.siteId = data.run.site_id;
    if (data.account) this.account = data.account;
    return data.run;
  }

  async poll(): Promise<CaveRunView | null> {
    const data = await this.request<{ run: CaveRunView | null }>('/api/world/cave');
    if (data.run) { this.run = data.run; this.siteId = data.run.site_id; }
    return data.run;
  }

  move(x: number, y: number, facing?: string, sprint = false): Promise<CaveRunView> {
    return this.action<CaveRunView>('move', { x: Math.round(x), y: Math.round(y), ...(facing ? { facing } : {}), ...(sprint ? { sprint: true } : {}) });
  }

  attack() { return this.action<CaveRunView & { target_id?: string; defeated?: boolean; exhausted?: boolean; reward?: { credits: number; xp: number } | null }>('attack', { request_id: this.requestId('strike') }); }
  defend() { return this.action<CaveRunView & { guarding?: boolean; guard_ms?: number }>('defend', { request_id: this.requestId('defend') }); }
  gather(resourceId: string) { return this.action<CaveRunView & { loot?: { credits: number; xp: number; item: string } }>('gather', { resource_id: resourceId, request_id: this.requestId('gather') }); }
  relic() { return this.action<CaveRunView & { relic_found?: { id: string; name: string; credits: number; xp: number } }>('relic', { request_id: this.requestId('relic') }); }
  chest(chestId: string) { return this.action<CaveRunView & { found_weapon?: { id: string; name: string } | null; loot?: { credits: number; xp: number } | null }>('chest', { chest_id: chestId }); }
  descend() { return this.action<CaveRunView>('descend', {}); }
  potion() { return this.action<CaveRunView & { healed?: number }>('potion', { request_id: this.requestId('potion') }); }
  async respawn(): Promise<CaveRunView> {
    const data = await this.action<CaveRunView>('respawn', {});
    this.run = data;
    return data;
  }

  async exit(): Promise<{ view: CaveRunView; exterior: CavePoint; settlement?: Record<string, unknown>; ascended?: boolean; from_depth?: number }> {
    if (!this.run) throw new CaveRequestError('No active cave run', 'CAVE_RUN_NOT_FOUND', 404);
    const data = await this.request<{ view: CaveRunView; exterior: CavePoint; settlement?: Record<string, unknown>; ascended?: boolean; from_depth?: number; account?: unknown }>(
      '/api/world/cave/exit', { run_id: this.run.run_id },
    );
    if (data.view) this.run = data.view;
    if (data.account) this.account = data.account;
    return data;
  }
}
