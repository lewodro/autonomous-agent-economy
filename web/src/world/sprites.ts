import { safePosition } from './map.js';
import { DEFAULT_APPEARANCE, parseAppearance, type Appearance } from './appearance.js';
import type { Position } from './model.js';
import { VISITOR_SPRITES } from './visitor-sprites.js';
export interface SpriteDefinition {
  id: string; sheet: string; frameWidth: number; frameHeight: number;
  preview?:string;
  selectable?:boolean;
  animations: Record<string, number[]>;
}
const slugs = ['founder','trader','gambler','analyst','defender','strategist','social','degen','conservative','aggressive','explorer','builder','quant','random','tournament','mentor','rival','observer','adaptive','wild-card'];
/** Existing art is a complete single-frame character. Sheets can replace entries without actor changes. */
export const SPRITES: SpriteDefinition[] = slugs.map((id,i)=>({ id, sheet:`/assets/agents/${String(i+1).padStart(2,'0')}-${id}.png`,
  frameWidth:16,frameHeight:16,animations:{ idle_down:[0],idle_up:[0],idle_left:[0],idle_right:[0],walk_down:[0],walk_up:[0],walk_left:[0],walk_right:[0] } }));
SPRITES.push(...VISITOR_SPRITES);
/** Only curated visitor assets are selectable; agent portraits stay NPC-only. */
export const AVATARS = VISITOR_SPRITES.map(sprite => sprite.id);
export interface PlayerSettings { version:1; avatar:string; appearance:Appearance|null; position:Position; muted:boolean }
export function parseSettings(value: unknown,resolvePosition=safePosition): PlayerSettings {
  const input = value && typeof value==='object' ? value as Partial<PlayerSettings> : null;
  // Saved settings from before the creator keep their chosen preset sheet.
  const appearance = !input ? { ...DEFAULT_APPEARANCE }
    : Object.prototype.hasOwnProperty.call(input, 'appearance') ? parseAppearance(input.appearance) : null;
  return {version:1,avatar:typeof input?.avatar==='string'&&AVATARS.includes(input.avatar)?input.avatar:'visitor_starter',appearance,position:resolvePosition(input?.position),muted:input?.muted!==false};
}
export function loadSettings(resolvePosition=safePosition): PlayerSettings {
  try{return parseSettings(JSON.parse(localStorage.getItem('agent-world-settings-v1')||'null'),resolvePosition);}catch{return parseSettings(null,resolvePosition);}
}
export function saveSettings(settings:PlayerSettings,resolvePosition=safePosition): void {
  try { localStorage.setItem('agent-world-settings-v1',JSON.stringify(parseSettings(settings,resolvePosition))); } catch { /* Play still works with storage disabled. */ }
}
