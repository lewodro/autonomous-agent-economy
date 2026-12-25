/**
 * 2D pixel cave client. Everything authoritative (position, health, stamina,
 * monsters, hazards, resources, loot and settlement) lives in CaveService;
 * this page sends the same intents as the 3D cave and paints the returned
 * public view. It remains the accessibility/overhead fallback.
 */
import { KeyboardInput, TouchJoystickInput } from './input.js';
import { normalizeInput, type Position, type Rect } from './model.js';
import { MAP } from './map.js';
import { SPRITES, loadSettings, saveSettings } from './sprites.js';
import { appearanceKey, appearanceSprites } from './appearance.js';
import { drawActorSprite } from './renderer.js';
import {
  caveFloorCanvas, drawCaveChest, drawCaveHazard, drawCaveMonster, drawCaveRelic, drawCaveResource,
} from './cave-art.js';
import { loadBestiary, recordCreature } from './bestiary.js';
import {
  CAVE_CONTRACT, isCaveSiteId, type CaveConfig, type CaveFloorLayout, type CaveMonsterView, type CaveRunView,
} from './gameplay-contracts.js';
import { moveInCave, nearestCaveInteraction, walkableInLayout } from './cave-session.js';
import { Cave3D, type CaveQualityName } from './cave-3d.js';
import { createCaveAudio } from './cave-audio.js';

type View = CaveRunView;
type ActionKind = 'chest' | 'exit' | 'descent' | 'gather' | 'relic' | 'attack';
interface ActionResult extends View {
  target_id?: string; defeated?: boolean; reward?: { credits: number; xp: number } | null;
  loot?: { credits: number; xp: number; item?: string } | null; found_weapon?: { name: string } | null;
  relic_found?: { name: string; credits: number } | null; healed?: number; exhausted?: boolean;
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('cave-canvas'), overlay = $<HTMLDivElement>('cave-overlay');
const stage = document.querySelector('.cave-stage') as HTMLElement;
const webgl = document.getElementById('cave-webgl') as HTMLCanvasElement | null;
const floats = document.getElementById('cave-floats') as HTMLDivElement | null;
const qualityButton = document.getElementById('cave-quality') as HTMLButtonElement | null;
const floorFill = document.getElementById('cave-floor-fill') as HTMLElement | null;
const soundButton = document.getElementById('cave-sound') as HTMLButtonElement | null;
const audio = createCaveAudio();
function soundLabel(): void { if (soundButton) soundButton.textContent = `SOUND · ${audio.muted ? 'OFF' : 'ON'}`; }
soundLabel();
soundButton?.addEventListener('click', () => { audio.toggle(); soundLabel(); });
const message = $<HTMLElement>('cave-message'), depthLabel = $<HTMLElement>('cave-depth');
const healthFill = $<HTMLElement>('cave-health-fill'), healthText = $<HTMLElement>('cave-health-text');
const staminaFill = document.getElementById('cave-stamina-fill') as HTMLElement | null;
const staminaText = document.getElementById('cave-stamina-text') as HTMLElement | null;
const hint = $<HTMLElement>('cave-hint'), notice = $<HTMLElement>('cave-notice');
const monstersText = $<HTMLElement>('cave-monsters'), weaponText = $<HTMLElement>('cave-weapon');
const carriedText = document.getElementById('cave-carried') as HTMLElement | null;
const respawnButton = document.getElementById('cave-respawn') as HTMLButtonElement | null;
const actionButton = $<HTMLButtonElement>('cave-action'), attackButton = $<HTMLButtonElement>('cave-attack'), potionButton = $<HTMLButtonElement>('cave-potion');
const keyboard = new KeyboardInput(canvas);
const touch = new TouchJoystickInput($('cave-joystick'), $('cave-joystick-knob'), actionButton);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
// The streamed 3D layer paints the same authoritative view. Any WebGL failure
// leaves the original 2D canvas in place, so the cave stays playable everywhere.
const qualityKey = 'agent-cave-quality-v1';
let preferredQuality: CaveQualityName | null = null;
try { const stored = localStorage.getItem(qualityKey); if (stored === 'low' || stored === 'balanced' || stored === 'high') preferredQuality = stored; } catch { /* storage is optional */ }
let scene3d: Cave3D | null = null;
if (webgl) {
  try { scene3d = new Cave3D(webgl, { overlay: floats, quality: preferredQuality, reduced: reduced.matches, mode: 'diorama' }); stage.dataset.mode = '3d'; }
  catch (error) { console.warn('Cave 3D unavailable', error); stage.dataset.mode = '2d'; }
} else { stage.dataset.mode = '2d'; }
function qualityLabel(): void { if (qualityButton) qualityButton.textContent = `QUALITY · ${(scene3d?.qualityNameValue ?? '2d').toUpperCase()}`; }
qualityLabel();
qualityButton?.addEventListener('click', () => {
  if (!scene3d) return;
  const order: CaveQualityName[] = ['low', 'balanced', 'high'];
  const next = order[(order.indexOf(scene3d.qualityNameValue) + 1) % order.length]!;
  scene3d.setQuality(next);
  try { localStorage.setItem(qualityKey, next); } catch { /* storage is optional */ }
  qualityLabel();
});
window.addEventListener('resize', () => scene3d?.resize());
if (scene3d) (window as unknown as { __caveProject?: (x: number, y: number) => { x: number; y: number } | null }).__caveProject = (x, y) => scene3d?.project(x, y, 0) ?? null;
const ctx = canvas.getContext('2d')!;
const mask = document.createElement('canvas'); mask.width = canvas.width; mask.height = canvas.height;
const maskCtx = mask.getContext('2d')!;
const VIEW_W = canvas.width, VIEW_H = canvas.height;
const settings = loadSettings();
const playerAppearance = settings.appearance;
const playerSprite = SPRITES.find(sprite => sprite.id === settings.avatar);
const playerImage = new Image();
if (playerSprite) playerImage.src = playerSprite.sheet;
if (playerAppearance) appearanceSprites.preload(playerAppearance);
canvas.dataset.appearance = playerAppearance ? appearanceKey(playerAppearance) : `preset:${settings.avatar}`;
canvas.dataset.monsterSprites = 'pixel';
let config: CaveConfig | null = null, view: View | null = null;
let local: Position = { x: 0, y: 0 }, camera: Position = { x: 0, y: 0 };
let lastFrame = performance.now(), lastMove = 0, lastPoll = 0, lastHintAt = 0, lastAttack = 0, lastAction = 0, sequence = 0;
let stopped = false, movePending = false, noticeUntil = 0, moving = false, endingRun = false, dead = false;
let moveTarget: Position | null = null;
let attackTargetId: string | null = null;
let interactTarget: { kind: ActionKind; id?: string; point: Position } | null = null;
let targetStuck = 0, targetDistance = Infinity;
let playerHitUntil = 0, lastSeenHp: number | null = null;
const recordedKinds = new Set(loadBestiary());
type ExitResponse = { view?: View; ascended?: boolean; from_depth?: number } & Partial<View>;
function exitView(result: ExitResponse): View | null {
  if (result.view) return result.view;
  return result.run_id && result.level_layout ? result as View : null;
}

async function request<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(6_000),
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) throw Object.assign(new Error(data?.error || 'Cave request failed'), { code: data?.code });
  return data;
}
function requestId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}
function level(): CaveFloorLayout | null { return view?.level_layout ?? null; }
function inReach(point: Position, radius: number = CAVE_CONTRACT.player.interact_radius): boolean {
  return Math.hypot(local.x - point.x, local.y - point.y) <= radius;
}
function walkable(point: Position): boolean { return walkableInLayout(level(), point, CAVE_CONTRACT.player.radius); }
function flash(text: string): void { notice.textContent = text; noticeUntil = performance.now() + 1800; }
function showOverlay(text: string, returnLabel: string): void {
  message.textContent = text;
  const link = $<HTMLAnchorElement>('cave-return'); link.textContent = returnLabel;
  overlay.hidden = false;
}
function settlementLine(settlement: Record<string, unknown> | undefined): string {
  if (!settlement) return '';
  if (settlement.kind === 'death') {
    const lost = settlement.carried_lost as { credits?: number } | undefined;
    return `CARRIED ${lost?.credits || 0} CR LOST · TOLL ${Number(settlement.lost_credits || 0)} CR · GEAR KEPT`;
  }
  return `BANKED +${Number(settlement.credits || 0)} CR · +${Number(settlement.xp || 0)} XP`;
}
function updateHint(): void {
  if (!view) return;
  const current = level();
  const interaction = nearestCaveInteraction(view, local);
  if (!current || view.status !== 'playing') { actionButton.textContent = 'E · ACTION'; return; }
  if (interaction.action === 'chest') { actionButton.textContent = 'E · CHEST'; hint.textContent = 'Press E or click the chest to open it.'; }
  else if (interaction.action === 'relic') { actionButton.textContent = 'E · RELIC'; hint.textContent = 'Press E to take the relic. It is only banked when you extract.'; }
  else if (interaction.action === 'exit') {
    actionButton.textContent = view.depth > 1 ? 'E · CLIMB UP' : 'E · EXTRACT';
    hint.textContent = view.depth > 1
      ? 'Climb toward the surface. Reach depth 1, then extract to bank carried loot.'
      : `Extract and bank ${view.carried.credits} CR and ${view.carried.xp} XP. Wounds and carried loot reset on defeat.`;
  } else if (interaction.action === 'descent') {
    actionButton.textContent = view.cleared ? 'E · DESCEND' : 'PASSAGE SEALED';
    hint.textContent = view.cleared ? 'Press E to descend. Deeper floors are darker and harder.' : `Passage sealed: ${view.kills} / ${view.required} monsters defeated.`;
  } else if (interaction.action === 'gather') {
    actionButton.textContent = 'E · GATHER';
    hint.textContent = 'Press E to gather. Resources enter your carried sack and are banked on extraction.';
  } else if (interaction.action === 'attack') {
    actionButton.textContent = 'E · STRIKE';
    hint.textContent = 'Press E or click a monster to strike. Watch stamina and health.';
  } else {
    actionButton.textContent = 'E · ACTION';
    hint.textContent = view.cleared && current.descent
      ? `Floor cleared. Head ${nearestCaveInteraction(view, local).prompt.toLowerCase()}`
      : interaction.prompt || 'WASD / arrows or click to move · E interacts · R uses a potion';
  }
  if (current) {
    const label = `${view.level_layout.floor_id}`;
    if (canvas.dataset.floorId !== label) canvas.dataset.floorId = label;
  }
}
function applyView(next: View): void {
  const previous = view;
  const hadView = Boolean(previous);
  const changedFloor = !previous || previous.level_layout.floor_id !== next.level_layout.floor_id;
  const passageJustUnlocked = Boolean(previous && previous.level_layout.floor_id === next.level_layout.floor_id && !previous.cleared && next.cleared && next.can_descend);
  view = next;
  const newKinds: string[] = [];
  for (const monster of next.monsters) {
    if (recordedKinds.has(monster.kind)) continue;
    if (recordCreature(monster.kind)) { recordedKinds.add(monster.kind); newKinds.push(monster.kind); }
  }
  if (changedFloor) {
    local = { x: next.player.x, y: next.player.y }; camera = cameraFor(local); clearTargets();
    const current = level();
    if (current) scene3d?.setLevel(current);
    if (hadView) {
      stage.classList.add('is-descending');
      window.setTimeout(() => stage.classList.remove('is-descending'), reduced.matches ? 0 : 420);
    }
  }
  scene3d?.sync(next);
  if (newKinds.length) flash(`BESTIARY · ${newKinds.map(kind => kind.toUpperCase()).join(' · ')}`);
  if (passageJustUnlocked) flash('PASSAGE UNLOCKED');
  if (floorFill) floorFill.style.width = `${Math.round(Math.min(1, next.kills / Math.max(1, next.required)) * 100)}%`;
  depthLabel.textContent = `CAVE · DEPTH ${next.depth}/${next.max_depth} · ${next.level_name}`;
  canvas.dataset.monsters = next.monsters.map(monster => monster.kind).join(',');
  canvas.dataset.hitMonsters = next.monsters.filter(monster => monster.hit).map(monster => monster.id).join(',');
  canvas.dataset.hazards = next.hazards.map(hazard => hazard.kind).join(',');
  canvas.dataset.relic = next.relic?.relic_id ?? '';
  canvas.dataset.carried = `${next.carried.credits},${next.carried.xp},${next.carried.relics.length}`;
  healthFill.style.width = `${Math.max(0, Math.round(next.player.hp / Math.max(1, next.player.max_hp) * 100))}%`;
  healthText.textContent = `${next.player.hp} / ${next.player.max_hp}`;
  if (staminaFill) staminaFill.style.width = `${Math.max(0, Math.round(next.player.stamina / Math.max(1, next.player.max_stamina) * 100))}%`;
  if (staminaText) staminaText.textContent = `${next.player.stamina} / ${next.player.max_stamina}`;
  if (lastSeenHp !== null && next.player.hp < lastSeenHp && !reduced.matches) {
    playerHitUntil = performance.now() + 180;
    stage.classList.add('is-hit');
    window.setTimeout(() => stage.classList.remove('is-hit'), 200);
  }
  lastSeenHp = next.player.hp;
  monstersText.textContent = `MONSTERS ${next.kills} / ${next.required}`;
  if (carriedText) {
    const items = Object.entries(next.carried.items).filter(([kind, count]) => kind !== 'relic' && count > 0)
      .map(([kind, count]) => `${count} ${kind.toUpperCase()}`).join(' · ');
    carriedText.textContent = `CARRIED ${next.carried.credits} CR · ${next.carried.xp} XP${items ? ` · ${items}` : ''}${next.carried.relics.length ? ` · ${next.carried.relics.length} RELIC` : ''}`;
  }
  weaponText.textContent = `${next.weapon ? next.weapon.name.toUpperCase() : 'STARTER BLADE'}${next.armor ? ` · ${next.armor.name.toUpperCase()}` : ''}`;
  potionButton.textContent = `POTION × ${next.potion?.available || 0}`;
  potionButton.disabled = next.status !== 'playing' || !(next.potion?.available);
  updateHint();
  if (next.status === 'dead') {
    dead = true; clearTargets(); moving = false;
    overlay.dataset.kind = 'dead';
    if (respawnButton) respawnButton.hidden = false;
    const retry = $<HTMLAnchorElement>('cave-return'); retry.textContent = 'LEAVE CAVE';
    showOverlay(`FALLEN IN THE DARK · ${settlementLine(next.settlement)}`, 'LEAVE CAVE');
    respawnButton?.removeAttribute('disabled');
  } else if (next.status === 'exited') {
    dead = false; stopped = true;
    overlay.dataset.kind = 'ended';
    if (respawnButton) respawnButton.hidden = true;
    const settingsNow = loadSettings(); settingsNow.position = { ...MAP.spawn }; saveSettings(settingsNow);
    showOverlay(`EXTRACTED · ${settlementLine(next.settlement ?? next.banked)}`, 'RETURN TO WORLD');
  }
}
function cameraFor(point: Position): Position {
  const current = level();
  const maxX = Math.max(0, (current?.bounds.width ?? VIEW_W) - VIEW_W), maxY = Math.max(0, (current?.bounds.height ?? VIEW_H) - VIEW_H);
  return { x: Math.max(0, Math.min(maxX, point.x - VIEW_W / 2)), y: Math.max(0, Math.min(maxY, point.y - VIEW_H / 2)) };
}
function rect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  c.fillStyle = color; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
function drawScene(time: number): void {
  const current = level(); if (!current) return;
  if (scene3d && view) { scene3d.render({ time, view, local, camera, moving, yaw: 0, pitch: 0 }); return; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  rect(ctx, 0, 0, VIEW_W, VIEW_H, '#080c0a');
  ctx.save(); ctx.translate(-Math.round(camera.x), -Math.round(camera.y));
  ctx.drawImage(caveFloorCanvas({
    floor_id: current.floor_id, seed: current.seed, level: current.level, bounds: current.bounds,
    rooms: current.rooms, corridors: current.corridors, torches: current.torches, props: current.props,
    descent: current.descent, exit: current.exit,
  }), 0, 0);
  for (const [index, torch] of current.torches.entries()) {
    const flicker = reduced.matches ? 1 : 1 + 0.03 * Math.sin(time / 130 + index * 1.7);
    const radius = torch.radius * flicker;
    const glow = ctx.createRadialGradient(torch.x, torch.y, 2, torch.x, torch.y, radius);
    glow.addColorStop(0, '#f8d98a66'); glow.addColorStop(1, '#f8d98000');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(torch.x, torch.y, radius, 0, Math.PI * 2); ctx.fill();
    rect(ctx, torch.x - 2, torch.y - 8 - (reduced.matches ? 0 : Math.floor(time / 160) % 2), 4, 7, '#ffd27a');
    rect(ctx, torch.x - 1, torch.y - 10 - (reduced.matches ? 0 : Math.floor(time / 120) % 2), 2, 3, '#fff0b0');
  }
  if (view) {
    for (const hazard of view.hazards) drawCaveHazard(ctx, hazard, time, reduced.matches);
    for (const resource of view.resources) drawCaveResource(ctx, resource, time, reduced.matches);
    if (view.relic) drawCaveRelic(ctx, view.relic, time, reduced.matches);
    for (const chest of view.chests) drawCaveChest(ctx, chest, time, reduced.matches);
    for (const monster of view.monsters) {
      const hit = monster.hit_until > Date.now();
      ctx.save();
      if (hit && !reduced.matches) ctx.translate(Math.round(Math.sin(time / 26) * 2), 0);
      drawCaveMonster(ctx, { ...monster, hit }, time, reduced.matches);
      ctx.restore();
    }
  }
  ctx.fillStyle = '#050a0880';
  ctx.beginPath(); ctx.ellipse(Math.round(local.x), Math.round(local.y + 8), 14, 5, 0, 0, Math.PI * 2); ctx.fill();
  const facing = (view?.player.facing ?? 'down') as 'up' | 'down' | 'left' | 'right';
  const composed = playerAppearance ? appearanceSprites.sheet(playerAppearance) ?? undefined : undefined;
  drawActorSprite(ctx, playerSprite, playerImage, { position: local, facing, movementState: moving ? 'walking' : 'idle' },
    time, reduced.matches, 44, composed);
  if (time < playerHitUntil && !reduced.matches) {
    rect(ctx, local.x - 13, local.y - 20, 3, 5, '#e14b3f'); rect(ctx, local.x + 10, local.y - 20, 3, 5, '#e14b3f');
    rect(ctx, local.x - 11, local.y + 9, 3, 3, '#e14b3f'); rect(ctx, local.x + 8, local.y + 9, 3, 3, '#e14b3f');
  }
  ctx.restore();

  maskCtx.setTransform(1, 0, 0, 1, 0, 0);
  maskCtx.clearRect(0, 0, VIEW_W, VIEW_H);
  maskCtx.fillStyle = `rgba(2,5,4,${Math.min(0.97, 1 - current.ambient)})`;
  maskCtx.fillRect(0, 0, VIEW_W, VIEW_H);
  maskCtx.globalCompositeOperation = 'destination-out';
  const cut = (x: number, y: number, radius: number, strength: number) => {
    const gradient = maskCtx.createRadialGradient(x, y, radius * 0.18, x, y, radius);
    gradient.addColorStop(0, `rgba(0,0,0,${strength})`);
    gradient.addColorStop(0.65, `rgba(0,0,0,${strength * 0.7})`);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    maskCtx.fillStyle = gradient; maskCtx.beginPath(); maskCtx.arc(x, y, radius, 0, Math.PI * 2); maskCtx.fill();
  };
  cut(local.x - camera.x, local.y - camera.y, 96, 1);
  for (const [index, torch] of current.torches.entries()) {
    const flicker = reduced.matches ? 1 : 1 + 0.035 * Math.sin(time / 150 + index * 2.1);
    cut(torch.x - camera.x, torch.y - camera.y, torch.radius * flicker, 0.94);
  }
  maskCtx.globalCompositeOperation = 'source-over';
  ctx.drawImage(mask, 0, 0);
  if (view?.cleared && current.descent) {
    const targetX = current.descent.x - camera.x, targetY = current.descent.y - camera.y;
    const onScreen = targetX > 10 && targetX < VIEW_W - 10 && targetY > 10 && targetY < VIEW_H - 10;
    if (onScreen) {
      const pulse = reduced.matches ? 0 : Math.floor(time / 280) % 2;
      rect(ctx, targetX - 3, targetY - 20, 6, 4, '#f0cf75'); rect(ctx, targetX - 2, targetY - 24 + pulse, 4, 3, '#fff0b0');
      rect(ctx, targetX - 13, targetY - 3, 3, 6, '#f0cf75'); rect(ctx, targetX + 10, targetY - 3, 3, 6, '#f0cf75');
    } else {
      const x = Math.max(14, Math.min(VIEW_W - 14, targetX)), y = Math.max(14, Math.min(VIEW_H - 14, targetY));
      const horizontal = Math.abs(targetX - x) > Math.abs(targetY - y);
      const dx = horizontal ? (targetX > x ? 9 : -9) : 0, dy = horizontal ? 0 : (targetY > y ? 9 : -9);
      rect(ctx, x - 5, y - 5, 10, 10, '#f0cf75'); rect(ctx, x - 2 + dx, y - 2 + dy, 4, 4, '#fff0b0');
    }
  }
}
async function send(action: string, body: Record<string, unknown>): Promise<ActionResult | null> {
  if (!view) return null;
  try {
    const next = await request<ActionResult>(`/api/world/cave/${action}`, { run_id: view.run_id, ...body });
    applyView(next);
    return next;
  } catch (error) { if (error instanceof Error) flash(error.message.toUpperCase()); return null; }
}
async function attack(): Promise<void> {
  if (!view || view.status !== 'playing' || stopped || dead || performance.now() - lastAttack < 420) return;
  lastAttack = performance.now();
  scene3d?.attack();
  audio.attack();
  const result = await send('attack', { request_id: requestId('strike') });
  if (result?.defeated && result.reward) flash(`DEFEATED · +${result.reward.credits} CR CARRIED`);
  else if (result?.exhausted) flash('EXHAUSTED · WEAKENED STRIKE');
}
function nearbyMonster(): CaveMonsterView | null {
  if (!view) return null;
  const range = view.weapon?.range ?? 62;
  return view.monsters.filter(monster => monster.alive && Math.hypot(local.x - monster.x, local.y - monster.y) <= range)
    .sort((a, b) => Math.hypot(a.x - local.x, a.y - local.y) - Math.hypot(b.x - local.x, b.y - local.y))[0] ?? null;
}
async function performAction(kind: ActionKind, id?: string): Promise<void> {
  if (!view || view.status !== 'playing' || stopped || dead) return;
  if (kind === 'attack') { await attack(); return; }
  if (kind === 'chest' && id) {
    const result = await send('chest', { chest_id: id });
    if (result?.found_weapon) flash(`FOUND ${result.found_weapon.name.toUpperCase()}`);
    else if (result?.loot) flash(`CHEST · +${result.loot.credits} CR · +${result.loot.xp} XP`);
    return;
  }
  if (kind === 'relic') {
    const result = await send('relic', { request_id: requestId('relic') });
    if (result?.relic_found) flash(`RELIC · ${result.relic_found.name.toUpperCase()}`);
    return;
  }
  if (kind === 'gather' && id) {
    const result = await send('gather', { resource_id: id, request_id: requestId('gather') });
    if (result?.loot) flash(`+${result.loot.credits} CR · +${result.loot.xp} XP · ${(result.loot.item || '').toUpperCase()}`);
    return;
  }
  if (kind === 'descent') {
    if (!view.cleared) { flash(`PASSAGE SEALED · MONSTERS ${view.kills} / ${view.required}`); return; }
    const result = await send('descend', {});
    if (result) flash(`DEPTH ${result.depth} · ${result.level_name}`);
    return;
  }
  if (kind === 'exit') {
    try {
      const result = await request<ExitResponse>('/api/world/cave/exit', { run_id: view.run_id });
      const next = exitView(result);
      if (next) applyView(next);
      if (result.ascended && next) flash(`CLIMBED TO DEPTH ${next.depth}`);
    } catch (error) { if (error instanceof Error) flash(error.message.toUpperCase()); }
  }
}
async function action(): Promise<void> {
  if (!view || view.status !== 'playing' || stopped || dead) return;
  const pending = interactTarget;
  if (pending && inReach(pending.point, CAVE_CONTRACT.player.interact_radius + 6)) {
    clearTargets();
    await performAction(pending.kind, pending.id);
    return;
  }
  const interaction = nearestCaveInteraction(view, local);
  if (interaction.action === 'none') { flash(interaction.prompt.toUpperCase() || 'NOTHING IN REACH'); return; }
  clearTargets();
  await performAction(interaction.action as ActionKind, interaction.id);
}
/**
 * Leaves the cave. On deeper floors the server climbs one level first; the
 * browser only navigates once the run is actually exited.
 */
async function leaveCave(destination: string): Promise<void> {
  if (endingRun) return;
  endingRun = true;
  try {
    if (view && view.status === 'playing') {
      try {
        const result = await request<ExitResponse>('/api/world/cave/exit', { run_id: view.run_id });
        const next = exitView(result);
        if (result.ascended && next) { applyView(next); flash(`CLIMBED TO DEPTH ${next.depth}`); endingRun = false; return; }
        if (next) applyView(next);
      } catch (error) { flash(error instanceof Error ? error.message.toUpperCase() : 'RETURN TO THE ENTRANCE FIRST'); endingRun = false; return; }
    } else if (view && view.status === 'dead') {
      try { await request('/api/world/cave/exit', { run_id: view.run_id }); } catch { /* dead runs may always leave */ }
    }
    stopped = true;
    try { sessionStorage.setItem('agent-world-skip-intro', '1'); } catch { /* storage is optional */ }
    location.assign(destination);
  } finally {
    if (!stopped && !endingRun) endingRun = false;
  }
}
function bindExitLink(id: string, destination: string): void {
  const link = document.getElementById(id);
  link?.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void leaveCave(destination);
  });
}
bindExitLink('cave-brand-link', '/arena');
bindExitLink('cave-return', '/world?return=cave');
respawnButton?.addEventListener('click', () => {
  if (!view || view.status !== 'dead') return;
  respawnButton.disabled = true;
  void request<View>('/api/world/cave/respawn', { run_id: view.run_id }).then(next => {
    dead = false; lastSeenHp = null;
    if (respawnButton) respawnButton.hidden = true;
    overlay.hidden = true;
    local = { x: next.player.x, y: next.player.y }; camera = cameraFor(local); clearTargets();
    applyView(next);
    flash('RESPAWNED AT THE ENTRANCE · CARRIED LOOT LOST');
  }).catch(error => { respawnButton.disabled = false; flash(error instanceof Error ? error.message.toUpperCase() : 'RESPAWN FAILED'); });
});

function clearTargets(): void {
  moveTarget = null; attackTargetId = null; interactTarget = null;
  targetStuck = 0; targetDistance = Infinity;
}
function walkToward(target: Position, step: number): boolean {
  const dx = target.x - local.x, dy = target.y - local.y, distance = Math.hypot(dx, dy);
  if (distance <= 3) return true;
  const moveX = dx / distance * step, moveY = dy / distance * step;
  const nx = { x: local.x + moveX, y: local.y };
  if (walkable(nx)) local.x = nx.x;
  const ny = { x: local.x, y: local.y + moveY };
  if (walkable(ny)) local.y = ny.y;
  return Math.hypot(target.x - local.x, target.y - local.y) <= 4;
}
function queueMove(time: number, facing: string): void {
  const current = view; if (!current || time - lastMove <= 100 || movePending) return;
  lastMove = time; movePending = true;
  void request<View>('/api/world/cave/move', {
    run_id: current.run_id, x: Math.round(local.x), y: Math.round(local.y), facing,
  }).then(next => {
    if (stopped) return;
    applyView(next);
    if (Math.hypot(next.player.x - local.x, next.player.y - local.y) > 24) {
      local = { x: next.player.x, y: next.player.y }; camera = cameraFor(local);
    }
  }).catch(() => {}).finally(() => { movePending = false; });
}
function facingFor(target: Position): string {
  const dx = target.x - local.x, dy = target.y - local.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
}
function pointerTarget(event: PointerEvent): void {
  if (!view || view.status !== 'playing' || dead || stopped || event.button !== 0) return;
  canvas.focus({ preventScroll: true });
  const box = canvas.getBoundingClientRect();
  const projected = scene3d?.screenToWorld(event.clientX, event.clientY, box) ?? null;
  const point = projected ?? {
    x: camera.x + (event.clientX - box.left) * VIEW_W / Math.max(1, box.width),
    y: camera.y + (event.clientY - box.top) * VIEW_H / Math.max(1, box.height),
  };
  const nearest = <T extends { x: number; y: number }>(items: T[], radius: number): T | undefined => items
    .filter(value => Math.hypot(value.x - point.x, value.y - point.y) < radius)
    .sort((a, b) => Math.hypot(a.x - point.x, a.y - point.y) - Math.hypot(b.x - point.x, b.y - point.y))[0];
  const monster = nearest(view.monsters.filter(value => value.alive), 26);
  if (monster) { attackTargetId = monster.id; moveTarget = { x: monster.x, y: monster.y }; interactTarget = null; targetStuck = 0; return; }
  const chest = nearest(view.chests.filter(value => !value.opened), 26);
  if (chest) { interactTarget = { kind: 'chest', id: chest.id, point: { x: chest.x, y: chest.y } }; moveTarget = { ...chest }; attackTargetId = null; targetStuck = 0; return; }
  const resource = nearest(view.resources.filter(value => !value.gathered), 24);
  if (resource) { interactTarget = { kind: 'gather', id: resource.id, point: { x: resource.x, y: resource.y } }; moveTarget = { x: resource.x, y: resource.y }; attackTargetId = null; targetStuck = 0; return; }
  if (view.relic && !view.relic.collected && Math.hypot(view.relic.x - point.x, view.relic.y - point.y) < 28) {
    interactTarget = { kind: 'relic', point: { x: view.relic.x, y: view.relic.y } }; moveTarget = { x: view.relic.x, y: view.relic.y }; attackTargetId = null; targetStuck = 0; return;
  }
  const current = level();
  if (current?.exit && Math.hypot(current.exit.x - point.x, current.exit.y - point.y) < 30) {
    interactTarget = { kind: 'exit', point: { ...current.exit } }; moveTarget = { ...current.exit }; attackTargetId = null; targetStuck = 0; return;
  }
  if (current?.descent && Math.hypot(current.descent.x - point.x, current.descent.y - point.y) < 30) {
    interactTarget = { kind: 'descent', point: { ...current.descent } }; moveTarget = { ...current.descent }; attackTargetId = null; targetStuck = 0; return;
  }
  attackTargetId = null; interactTarget = null; moveTarget = point;
  targetStuck = 0; targetDistance = Infinity;
}
function frame(time: number): void {
  if (stopped) return;
  const dt = Math.min(.05, (time - lastFrame) / 1000); lastFrame = time;
  const k = keyboard.read(), t = touch.read();
  const input = normalizeInput(k.x + t.x, k.y + t.y, k.interact || t.interact);
  moving = false;
  if (view?.status === 'playing' && !dead) {
    if (input.x || input.y) {
      clearTargets();
      const layout = level();
      const next = moveInCave(layout, local, input, dt, CAVE_CONTRACT.player.speed, CAVE_CONTRACT.player.radius);
      if (next.moved) { local = { x: next.x, y: next.y }; moving = true; camera = cameraFor(local); }
      const facing = Math.abs(input.x) > Math.abs(input.y) ? (input.x > 0 ? 'right' : 'left') : (input.y > 0 ? 'down' : 'up');
      queueMove(time, facing);
    } else if (attackTargetId || moveTarget) {
      let target: Position | null = moveTarget;
      if (attackTargetId) {
        const monster = view.monsters.find(value => value.id === attackTargetId && value.alive);
        if (!monster) { clearTargets(); target = null; }
        else { target = { x: monster.x, y: monster.y }; moveTarget = target; }
      }
      if (target) {
        const distance = Math.hypot(target.x - local.x, target.y - local.y);
        const range = view.weapon?.range ?? 62;
        if (attackTargetId && distance <= range) { moving = false; void attack(); }
        else {
          const step = Math.min(7, 150 * dt);
          const before = { ...local };
          const reached = walkToward(target, step);
          const travelled = Math.hypot(local.x - before.x, local.y - before.y);
          moving = travelled > 0.01;
          if (moving) { camera = cameraFor(local); queueMove(time, facingFor(target)); }
          if (distance >= targetDistance - 0.5) targetStuck += dt; else { targetStuck = 0; targetDistance = distance; }
          if (targetStuck > 1.1) clearTargets();
          else if (reached && !attackTargetId) {
            const pending = interactTarget;
            clearTargets();
            if (pending && inReach(pending.point, CAVE_CONTRACT.player.interact_radius + 6)) void performAction(pending.kind, pending.id);
            else void action();
          }
        }
      }
    }
    if (input.interact && time - lastAction > 280) { lastAction = time; void action(); }
    if (time - lastPoll > 700 && !movePending) {
      lastPoll = time;
      void request<{ run: View | null }>('/api/world/cave').then(result => {
        if (!result.run || stopped) return;
        applyView(result.run);
        if (result.run.status === 'playing' && Math.hypot(result.run.player.x - local.x, result.run.player.y - local.y) > 24) {
          local = { x: result.run.player.x, y: result.run.player.y }; camera = cameraFor(local);
        }
      }).catch(() => {});
    }
  }
  if (noticeUntil && time > noticeUntil) { notice.textContent = ''; noticeUntil = 0; }
  if (time - lastHintAt > 120) { lastHintAt = time; updateHint(); }
  const nearestMonster = view?.monsters.filter(monster => monster.alive)
    .reduce((best, monster) => Math.min(best, Math.hypot(monster.x - local.x, monster.y - local.y)), Infinity);
  audio.update({
    x: local.x, y: local.y, hp: view?.player.hp ?? 0, moving,
    monsterDistance: nearestMonster === undefined || !Number.isFinite(nearestMonster) ? 9999 : nearestMonster,
    level: view?.depth ?? 1,
  }, time);
  drawScene(time);
  requestAnimationFrame(frame);
}
async function usePotion(): Promise<void> {
  if (!view || view.status !== 'playing' || dead || !view.potion?.available) return;
  potionButton.disabled = true;
  try {
    const result = await request<ActionResult>('/api/world/cave/potion', { run_id: view.run_id, request_id: requestId('potion') });
    applyView(result);
    scene3d?.potion();
    flash(`+${result.healed || 0} HP · POTION USED`);
  } catch (error) { flash(error instanceof Error ? error.message : 'Potion failed'); potionButton.disabled = false; }
}
async function defend(): Promise<void> {
  if (!view || view.status !== 'playing' || dead || stopped) return;
  try {
    const result = await request<ActionResult>('/api/world/cave/defend', { run_id: view.run_id, request_id: requestId('defend') });
    applyView(result);
    scene3d?.defend();
    flash('GUARD RAISED · INCOMING DAMAGE REDUCED');
  } catch (error) { flash(error instanceof Error ? error.message : 'Defend failed'); }
}
attackButton.addEventListener('click', () => void attack());
potionButton.addEventListener('click', () => void usePotion());
canvas.addEventListener('pointerdown', pointerTarget);
window.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (event.code === 'KeyR' || key === 'r') { event.preventDefault(); void usePotion(); }
  if (event.code === 'KeyF' || key === 'f') { event.preventDefault(); void defend(); }
});
window.addEventListener('pagehide', () => { stopped = true; scene3d?.dispose(); audio.dispose(); keyboard.read(); touch.destroy(); });

try {
  await request<CaveConfig>('/api/world/cave/config');
  const result = await request<{ run: View | null }>('/api/world/cave');
  let active = result.run;
  if (!active) {
    const param = new URLSearchParams(location.search).get('site');
    const site = isCaveSiteId(param) ? param : 'cave-north';
    const started = await request<{ run: View }>('/api/world/cave/start', { site_id: site });
    active = started.run;
  }
  if (!active) { showOverlay('NO ACTIVE CAVE RUN · ENTER A CAVE FROM THE WORLD', 'RETURN TO WORLD'); stopped = true; }
  else {
    applyView(active);
    document.body.dataset.caveReady = '1';
    requestAnimationFrame(frame);
  }
} catch {
  showOverlay('THE CAVE IS UNAVAILABLE · TRY AGAIN', 'RETURN TO WORLD');
  stopped = true;
}
