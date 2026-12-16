import type { Appearance } from './appearance.js';
export interface Position { x: number; y: number }
export type Facing = 'down' | 'up' | 'left' | 'right';
export type WorldActivityState = 'idle' | 'wander' | 'walk_to_arena' | 'inside_arena' | 'exit_arena' | 'walk_to_poi' | 'studying' | 'attention' | 'talking' | 'cooldown';
export interface WorldSpeech { text: string; expiresAt: number; synthetic?: boolean }
export interface WorldActor {
  id: string;
  type: 'human' | 'npc' | 'external_agent' | 'mcp_agent';
  name: string;
  agentId?: string;
  position: Position;
  facing: Facing;
  movementState: 'idle' | 'walking';
  spriteId: string;
  appearance?: Appearance | null;
  /** External-agent cosmetic id, kept separate from the human modular kit. */
  agentAppearance?: string;
  activity: string;
  activityState?: WorldActivityState;
  speech?: WorldSpeech;
  recentWinner: boolean;
  /** Quest givers breathe while idle and carry a floating marker. */
  idleAnimation?: boolean;
  questMarker?: 'available' | 'complete';
}
export interface WorldInput { x: number; y: number; interact: boolean }
export interface InputSource { read(): WorldInput; reset(): void; destroy(): void }
export type WorldEvent =
  | { type: 'world:actor-moved'; actorId: string; position: Position }
  | { type: 'world:actor-interacted'; actorId: string; targetId: string }
  | { type: 'world:entered-arena'; actorId: string };
export interface Rect extends Position { width: number; height: number }
export interface Interactable {
  id: string; position: Position; radius: number;
  type: 'arena' | 'table' | 'agent' | 'research' | 'zone' | 'quest'; label: string;
  /** Short action used by the contextual prompt, e.g. "Enter cave". */
  prompt?: string;
}
export type ResourceRarity='common'|'uncommon'|'rare'|'very_rare';
export type OreVariant='copper'|'iron'|'silver'|'gold'|'obsidian'|'crystal';
export interface WorldResource {id:string;kind:'ore'|'herb';variant?:OreVariant;zone:string;rarity:ResourceRarity;position:Position;reward:number;respawn_ms:number;available:boolean;available_at:string}
export interface WorldParticle {id:string;position:Position;velocity:Position;color:string;expiresAt:number;size?:number;life?:number}
export function normalizeInput(x: number, y: number, interact = false): WorldInput {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 0, y: 0, interact };
  const scale = Math.max(1, Math.hypot(x, y));
  return { x: x / scale, y: y / scale, interact };
}
export function nearestInteraction(position: Position, targets: Interactable[]): Interactable | undefined {
  return targets.filter(t => Math.hypot(t.position.x - position.x, t.position.y - position.y) <= t.radius)
    .sort((a, b) => Math.hypot(a.position.x - position.x, a.position.y - position.y)
      - Math.hypot(b.position.x - position.x, b.position.y - position.y) || a.id.localeCompare(b.id))[0];
}
