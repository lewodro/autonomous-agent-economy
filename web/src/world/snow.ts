/**
 * Frostgate mountain scene. The northern pass leads to this explorable snow
 * region: five authored terraces rise from the gate in the south to a summit
 * outpost in the north. It reuses the shared input, appearance, sprite and
 * discovery helpers, so crossing the pass needs no new server authority.
 */
import { KeyboardInput, TouchJoystickInput } from './input.js';
import { normalizeInput, type Position } from './model.js';
import { SPRITES, loadSettings } from './sprites.js';
import { appearanceKey, appearanceSprites } from './appearance.js';
import { drawActorSprite } from './renderer.js';
import { loadDiscoveries, saveDiscoveries } from './explore.js';
import { itemIconCanvas } from './equipment-art.js';
import { loadTrophyState, saveTrophyState, syncTrophyState, type TrophyDefinition } from './trophies.js';
import { hasRevealedRegion, showRegionReveal } from './discovery-reveal.js';
import {
  loadLoot, saveLoot, applyChestLoot, markCaveVisited, lootEntries, lootTotal, openedChests, visitedCaves,
  type LootState,
} from './frostgate-loot.js';
import {
  SNOW_WORLD, SNOW_SPAWN, SNOW_RETURN, SNOW_RETURN_RADIUS, SNOW_WALK_SPEED, SNOW_FOOT_RADIUS,
  TERRACES, CLIFFS, CLIMB_STEPS, SNOW_TRAIL, terraceAt, elevationAt, regionAtElevation, cliffBlocks, climbAt, cliffRoute,
  FROSTGATE_LANDMARKS, FROSTGATE_BUILDINGS, INTERIORS, SNOW_OBSTACLES,
  SNOW_PINES, SNOW_ROCKS, SNOW_SHRUBS, SNOW_ICE, SNOW_PONDS,
  ICE_CAVES, caveAt, caveChestAt, caveBlocks, caveChestCount,
  interiorBlocks, buildingAt,
  type Interior, type InteriorProp, type FrostgateLandmark, type IceCave, type CaveChest,
} from './frostgate.js';
import {
  MOB_DEFINITIONS, MOB_WALK_FRAMES, PLAYER_MAX_HP, PLAYER_STRIKE_RANGE,
  PLAYER_STRIKE_COOLDOWN_MS, PLAYER_HURT_INVULNERABLE_MS, PLAYER_REGEN_DELAY_MS,
  PLAYER_REGEN_PER_SECOND, createMob, createMobs, stepMobs, strikeMob, nearestMob, mobAt, aliveMobs,
  type Mob, type MobKind,
} from './frostgate-mobs.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('snow-canvas');
const ctx = canvas.getContext('2d')!;
const toast = $<HTMLDivElement>('snow-toast');
const positionText = $<HTMLElement>('snow-position');
const landmarkText = $<HTMLElement>('snow-landmarks');
const mobText = $<HTMLElement>('snow-mobs');
const vigorText = $<HTMLElement>('snow-vigor');
const vigorFill = $<HTMLElement>('snow-vigor-fill');
const regionText = $<HTMLElement>('snow-region');
const cavesText = $<HTMLElement>('snow-caves');
const chestsText = $<HTMLElement>('snow-chests');
const lootBar = $<HTMLElement>('snow-loot');
const coldRow = $<HTMLElement>('snow-cold');
const coldText = $<HTMLElement>('snow-cold-text');
const coldFill = $<HTMLElement>('snow-cold-fill');
const actionButton = $<HTMLButtonElement>('snow-action');
const keyboard = new KeyboardInput(canvas);
const touch = new TouchJoystickInput($('snow-joystick'), $('snow-joystick-knob'), actionButton);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

const VIEW_W = canvas.width, VIEW_H = canvas.height;
const WALK_SPEED = SNOW_WALK_SPEED;
const FOOT_RADIUS = SNOW_FOOT_RADIUS;

const settings = loadSettings();
const playerAppearance = settings.appearance;
const playerSprite = SPRITES.find(sprite => sprite.id === settings.avatar);
const playerImage = new Image();
if (playerSprite) playerImage.src = playerSprite.sheet;
if (playerAppearance) appearanceSprites.preload(playerAppearance);
canvas.dataset.appearance = playerAppearance ? appearanceKey(playerAppearance) : `preset:${settings.avatar}`;

const discovered = new Set(loadDiscoveries());
const mobs: Mob[] = createMobs(performance.now());
let mode: 'exterior' | 'interior' | 'cave' = 'exterior';
let activeInterior: Interior | null = null;
let activeCave: IceCave | null = null;
let exteriorReturn: Position | null = null;
let caveReturn: Position | null = null;
let activeDoor: string | null = null;
let local: Position = { ...SNOW_SPAWN };
let camera: Position = { x: 0, y: 0 };
let facing: 'up' | 'down' | 'left' | 'right' = 'up';
let moving = false, stopped = false, lastFrame = performance.now();
let moveTarget: Position | null = null, movePath: Position[] = [], toastUntil = 0;
let snowfall: Array<{ x: number; y: number; speed: number; drift: number; size: number }> = [];
let caveMotes: Array<{ x: number; y: number; speed: number; drift: number; size: number }> = [];
let health = PLAYER_MAX_HP;
let safeSpot: Position = { ...SNOW_SPAWN };
let lastHurtAt = -Infinity, lastStrikeAt = -Infinity;
let hurtFlashUntil = 0, strikeUntil = 0, mobRespawns = 0;
let attackTargetId: string | null = null;
let strikePoint: Position | null = null;
let loot: LootState = loadLoot();
let trophyState = loadTrophyState();
let cold = 0;
let lastColdDamageAt = -Infinity;
let icicleHits = new Map<string, number>();
let icicleBursts: Array<{ x: number; y: number; until: number }> = [];
let footprints: Array<{ x: number; y: number; facing: 'up' | 'down' | 'left' | 'right'; born: number }> = [];
let lastFootprintAt = -Infinity;

function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
function distance(a: Position, b: Position): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function shade(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => clamp(((value >> shift) & 255) + amount, 0, 255);
  return `#${((channel(16) << 16) | (channel(8) << 8) | channel(0)).toString(16).padStart(6, '0')}`;
}
function hashUnit(x: number, y: number, seed = 0): number {
  let value = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 1597334677)) >>> 0;
  value = (value ^ (value >>> 13)) >>> 0; value = Math.imul(value, 1274126177) >>> 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}
function snowNoise(x: number, y: number, scale: number, seed: number): number {
  const nx = x / scale, ny = y / scale, gx = Math.floor(nx), gy = Math.floor(ny);
  const fx = nx - gx, fy = ny - gy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hashUnit(gx, gy, seed), b = hashUnit(gx + 1, gy, seed);
  const c = hashUnit(gx, gy + 1, seed), d = hashUnit(gx + 1, gy + 1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function blockedExterior(x: number, y: number): boolean {
  if (x < FOOT_RADIUS || y < FOOT_RADIUS || x > SNOW_WORLD.width - FOOT_RADIUS || y > SNOW_WORLD.height - FOOT_RADIUS) return true;
  if (cliffBlocks(x, y, FOOT_RADIUS)) return true;
  return SNOW_OBSTACLES.some(rect => x + FOOT_RADIUS > rect.x && x - FOOT_RADIUS < rect.x + rect.width
    && y + FOOT_RADIUS > rect.y && y - FOOT_RADIUS < rect.y + rect.height);
}
function walkable(x: number, y: number): boolean {
  if (mode === 'interior' && activeInterior) return !interiorBlocks(activeInterior, x, y, FOOT_RADIUS);
  if (mode === 'cave' && activeCave) return !caveBlocks(activeCave, x, y, FOOT_RADIUS);
  return !blockedExterior(x, y);
}
function cameraFor(point: Position): Position {
  const bounds = mode === 'interior' && activeInterior
    ? { width: activeInterior.width, height: activeInterior.height }
    : mode === 'cave' && activeCave
      ? { width: activeCave.interior.width, height: activeCave.interior.height }
      : SNOW_WORLD;
  return {
    x: clamp(point.x - VIEW_W / 2, 0, Math.max(0, bounds.width - VIEW_W)),
    y: clamp(point.y - VIEW_H / 2, 0, Math.max(0, bounds.height - VIEW_H)),
  };
}
function caveBrazierWarmth(cave: IceCave, point: Position): boolean {
  return cave.interior.props.some(prop => prop.kind === 'brazier'
    && distance(point, { x: prop.x + prop.width / 2, y: prop.y + prop.height / 2 }) <= 82);
}
function nearestCaveChest(): CaveChest | null {
  if (mode !== 'cave' || !activeCave) return null;
  return caveChestAt(activeCave, local.x, local.y);
}
function caveChestById(id: string): CaveChest | null {
  return activeCave?.interior.chests.find(chest => chest.id === id) ?? null;
}
function nearestLandmark(): FrostgateLandmark | null {
  return FROSTGATE_LANDMARKS
    .filter(site => distance(local, site.position) <= site.radius)
    .sort((a, b) => distance(local, a.position) - distance(local, b.position))[0] ?? null;
}
function inReturnGate(): boolean { return mode === 'exterior' && distance(local, SNOW_RETURN) <= SNOW_RETURN_RADIUS; }
function inInteriorExit(): boolean { return Boolean(mode === 'interior' && activeInterior && distance(local, activeInterior.exit) <= activeInterior.exitRadius); }
function flash(text: string): void {
  toast.textContent = text;
  toast.hidden = false;
  toastUntil = performance.now() + 4200;
}
let lootSignature = '';
function renderLootHud(): void {
  const entries = lootEntries(loot);
  const signature = entries.map(entry => `${entry.item}:${entry.amount}`).join('|');
  if (signature === lootSignature) return;
  lootSignature = signature;
  lootBar.replaceChildren();
  lootBar.hidden = entries.length === 0;
  for (const entry of entries) {
    const slot = document.createElement('span');
    slot.className = 'snow-loot__slot';
    slot.title = `${entry.label} × ${entry.amount}`;
    slot.setAttribute('aria-label', `${entry.label} × ${entry.amount}`);
    slot.append(itemIconCanvas(entry.item, 2));
    const count = document.createElement('b');
    count.textContent = String(entry.amount);
    slot.append(count);
    lootBar.append(slot);
  }
}
function updateHud(): void {
  const site = mode === 'exterior' ? nearestLandmark() : null;
  const door = mode === 'exterior' ? buildingAt(local.x, local.y) : null;
  const mob = mode === 'exterior' ? nearestMob(mobs, local) : null;
  const chest = nearestCaveChest();
  const alive = aliveMobs(mobs);
  const aggro = alive.filter(value => value.aggro).length;
  positionText.textContent = `X ${Math.round(local.x)} · Y ${Math.round(local.y)}`;
  const found = FROSTGATE_LANDMARKS.filter(site => discovered.has(site.id)).length;
  landmarkText.textContent = `LANDMARKS ${found} / ${FROSTGATE_LANDMARKS.length}`;
  mobText.textContent = `MOBS ${alive.length}${aggro ? ` · ${aggro} ALERT` : ''}`;
  cavesText.textContent = `CAVES ${visitedCaves(loot)} / ${ICE_CAVES.length}`;
  chestsText.textContent = `CHESTS ${openedChests(loot)} / ${caveChestCount()}`;
  vigorText.textContent = `VIGOR ${Math.ceil(health)} / ${PLAYER_MAX_HP}`;
  vigorFill.style.width = `${Math.max(0, health / PLAYER_MAX_HP * 100)}%`;
  vigorFill.dataset.low = health <= 30 ? '1' : '0';
  const cave = mode === 'cave' ? activeCave : null;
  coldRow.hidden = !cave;
  if (cave) {
    coldText.textContent = `COLD ${Math.round(cold)}%`;
    coldFill.style.width = `${Math.max(0, Math.min(100, cold))}%`;
    coldFill.dataset.high = cold >= 70 ? '1' : '0';
  }
  regionText.textContent = mode === 'interior' ? activeInterior?.label ?? 'INTERIOR'
    : cave ? cave.label : regionAtElevation(local.y);
  canvas.dataset.player = `${Math.round(local.x)},${Math.round(local.y)}`;
  canvas.dataset.landmarks = FROSTGATE_LANDMARKS.filter(site => discovered.has(site.id)).map(site => site.id).join(',');
  canvas.dataset.nearest = site?.id ?? '';
  canvas.dataset.nearestDoor = door?.id ?? '';
  canvas.dataset.nearestMob = mob?.id ?? '';
  canvas.dataset.mobMode = mob?.mode ?? '';
  canvas.dataset.mobs = String(alive.length);
  canvas.dataset.mobTotal = String(mobs.length);
  canvas.dataset.mobAggro = String(aggro);
  canvas.dataset.mobRespawns = String(mobRespawns);
  canvas.dataset.mobFrame = String(Math.floor(performance.now() / 105) % MOB_WALK_FRAMES);
  canvas.dataset.health = String(Math.ceil(health));
  canvas.dataset.mode = mode;
  canvas.dataset.elevation = String(mode === 'exterior' ? elevationAt(local.y) : 0);
  canvas.dataset.climb = String(mode === 'exterior' ? climbAt(local.y) : 0);
  canvas.dataset.climbTotal = String(CLIMB_STEPS);
  canvas.dataset.fireplace = mode === 'interior' && activeInterior?.fireplace ? '1' : '0';
  canvas.dataset.region = regionText.textContent;
  canvas.dataset.return = inReturnGate() ? '1' : '0';
  canvas.dataset.cave = cave ? cave.id : '';
  canvas.dataset.caveChest = chest?.id ?? '';
  canvas.dataset.chestsOpened = String(openedChests(loot));
  canvas.dataset.lootTotal = String(lootTotal(loot));
  canvas.dataset.cavesVisited = loot.caves.join(',');
  canvas.dataset.cold = String(Math.round(cold));
  canvas.dataset.warmth = cave && caveBrazierWarmth(cave, local) ? '1' : '0';
  canvas.dataset.caveEntrance = mode === 'exterior' ? (caveAt(local.x, local.y)?.id ?? '') : '';
  canvas.dataset.caveChests = String(caveChestCount());
  canvas.dataset.trophies = String(Object.keys(trophyState.unlocked).length);
  renderLootHud();
  if (inInteriorExit()) actionButton.textContent = 'E · EXIT';
  else if (cave && distance(local, cave.interior.exit) <= cave.interior.exitRadius) actionButton.textContent = 'E · LEAVE CAVE';
  else if (cave && chest) actionButton.textContent = `E · OPEN ${chest.label}`;
  else if (cave) actionButton.textContent = 'E · EXPLORE THE CAVE';
  else if (inReturnGate()) actionButton.textContent = 'E · RETURN TO WORLD';
  else if (mode === 'exterior' && caveAt(local.x, local.y)) actionButton.textContent = `E · ENTER ${caveAt(local.x, local.y)!.label}`;
  else if (mob) actionButton.textContent = `E · STRIKE ${MOB_DEFINITIONS[mob.kind].label}`;
  else if (door) actionButton.textContent = door.enterable ? `E · ENTER ${door.label}` : 'E · INSPECT';
  else if (site) actionButton.textContent = 'E · INSPECT';
  else actionButton.textContent = 'E · LOOK';
}

function persistDiscoveries(): void { saveDiscoveries(discovered); }
/**
 * Rebuilds this browser's trophy marks from Frostgate evidence only. Server
 * discovery is unknown on this page, so nothing unlocked here is claimable.
 */
function refreshLocalTrophies(): TrophyDefinition[] {
  const regionsSeen = new Set<string>();
  if (hasRevealedRegion('frostgate') || trophyState.unlocked['region-frostgate']) regionsSeen.add('frostgate');
  const result = syncTrophyState(trophyState, {
    discovered, serverSites: new Set<string>(), regionsSeen,
    loot: loot.items, chestsOpened: openedChests(loot), cavesVisited: visitedCaves(loot), duelWins: trophyState.duels.length,
  }, Date.now());
  if (!result.newlyUnlocked.length) return [];
  trophyState = saveTrophyState(result.state);
  return result.newlyUnlocked;
}
function trophySuffix(list: TrophyDefinition[]): string {
  return list.length ? ` · TROPHY · ${list.map(trophy => trophy.name).join(' + ')}` : '';
}
function strike(): void {
  if (stopped || mode !== 'exterior') return;
  const now = performance.now();
  if (now - lastStrikeAt < PLAYER_STRIKE_COOLDOWN_MS) return;
  lastStrikeAt = now;
  const result = strikeMob(mobs, local, now, walkable);
  if (!result) return;
  strikeUntil = now + 220;
  strikePoint = { ...result.mob.position };
  flash(result.killed
    ? `${MOB_DEFINITIONS[result.mob.kind].label} · DOWN`
    : `${MOB_DEFINITIONS[result.mob.kind].label} · ${Math.ceil(result.mob.hp)} / ${result.mob.maxHp}`);
}
function takeDamage(amount: number, note = 'STRIKE BACK OR CLIMB AWAY'): void {
  if (stopped) return;
  const now = performance.now();
  if (now - lastHurtAt < PLAYER_HURT_INVULNERABLE_MS) return;
  lastHurtAt = now;
  hurtFlashUntil = now + 220;
  health = Math.max(0, health - amount);
  if (health > 0) { flash(`-${amount} VIGOR · ${note}`); return; }
  health = PLAYER_MAX_HP;
  if (mode === 'cave') {
    exitCave(true);
    flash('THE COLD TAKES YOU · BACK AT THE CAVE MOUTH');
    return;
  }
  local = { ...safeSpot };
  camera = cameraFor(local);
  clearMove(); attackTargetId = null;
  flash('THE COLD TAKES YOU · BACK AT THE LAST HEARTH');
}
function persistLoot(): void { loot = saveLoot(loot); }
function openChest(chest: CaveChest): void {
  const result = applyChestLoot(loot, chest);
  if (!result.opened) { flash(`${chest.label} · EMPTY`); return; }
  loot = result.state;
  persistLoot();
  const summary = result.drops.map(drop => `${drop.label} ×${drop.amount}`).join(' · ');
  flash(`${chest.label} OPENED · ${summary}${trophySuffix(refreshLocalTrophies())}`);
  updateHud();
}
function enterCave(cave: IceCave): void {
  if (stopped) return;
  caveReturn = { ...local };
  activeCave = cave;
  mode = 'cave';
  local = { ...cave.interior.entry };
  clearMove();
  attackTargetId = null;
  cold = 0;
  icicleHits.clear();
  icicleBursts = [];
  caveMotes = [];
  loot = markCaveVisited(loot, cave.id);
  persistLoot();
  camera = cameraFor(local);
  flash(`${cave.label} · ${cave.note}${trophySuffix(refreshLocalTrophies())}`);
  updateHud();
}
function exitCave(ejected = false): void {
  if (!activeCave) return;
  if (caveReturn) local = { ...caveReturn };
  mode = 'exterior';
  activeCave = null;
  caveReturn = null;
  clearMove();
  cold = 0;
  icicleHits.clear();
  icicleBursts = [];
  camera = cameraFor(local);
  if (!ejected) flash('BACK IN THE WIND · THE CAVE MOUTH BEHIND YOU');
  updateHud();
}
const SESSION_KEY='frostgate-session-v1';
interface FrostgateSession { local:Position; facing:'up'|'down'|'left'|'right'; mode:'exterior'|'interior'|'cave'; activeCaveId:string|null; activeInteriorId:string|null; exteriorReturn:Position|null; caveReturn:Position|null; activeDoor:string|null; health:number; safeSpot:Position; cold:number; }
function sessionStores():Storage[]{const out:Storage[]=[];try{if(typeof sessionStorage!=='undefined')out.push(sessionStorage);}catch{}try{if(typeof localStorage!=='undefined')out.push(localStorage);}catch{}return out;}
function saveSession():void{
  const value:FrostgateSession={local:{...local},facing,mode,activeCaveId:activeCave?.id??null,activeInteriorId:activeInterior?.id??null,exteriorReturn:exteriorReturn?{...exteriorReturn}:null,caveReturn:caveReturn?{...caveReturn}:null,activeDoor,health,safeSpot:{...safeSpot},cold};
  const json=JSON.stringify(value);for(const store of sessionStores()){try{store.setItem(SESSION_KEY,json);}catch{}}
}
function restoreSession():void{
  let raw:string|null=null;for(const store of sessionStores()){try{raw=store.getItem(SESSION_KEY);if(raw)break;}catch{}}
  if(!raw)return;let value:FrostgateSession;try{value=JSON.parse(raw) as FrostgateSession;}catch{return;}
  const finite=(p:Position|null|undefined):p is Position=>Boolean(p)&&Number.isFinite(p!.x)&&Number.isFinite(p!.y);
  if(!finite(value.local))return;
  local={x:value.local.x,y:value.local.y};camera=cameraFor(local);
  if(value.facing==='up'||value.facing==='down'||value.facing==='left'||value.facing==='right')facing=value.facing;
  health=Math.max(0,Math.min(PLAYER_MAX_HP,Number.isFinite(value.health)?value.health:health));cold=Math.max(0,Math.min(1,Number.isFinite(value.cold)?value.cold:0));if(finite(value.safeSpot))safeSpot={...value.safeSpot};
  if(value.mode==='cave'){const cave=ICE_CAVES.find(c=>c.id===value.activeCaveId);if(cave){mode='cave';activeCave=cave;caveReturn=finite(value.caveReturn)?{...value.caveReturn!}:null;}}else if(value.mode==='interior'){const interior=value.activeInteriorId?INTERIORS[value.activeInteriorId]:null;if(interior){mode='interior';activeInterior=interior;exteriorReturn=finite(value.exteriorReturn)?{...value.exteriorReturn!}:null;activeDoor=value.activeDoor;}}else mode='exterior';
  updateHud();
}
window.addEventListener('beforeunload',()=>saveSession());window.addEventListener('visibilitychange',()=>{if(document.hidden)saveSession();});
// Gated return: only acts at the Frostgate gate (checked inside returnToWorld).
document.getElementById('snow-return')?.addEventListener('click',()=>returnToWorld());
function returnToWorld(): void {
  if (stopped) return;
  // Physical survival region: you leave by walking back to the Frostgate gate.
  if (!inReturnGate()) { flash('WALK BACK TO THE FROSTGATE GATE TO RETURN TO LAST SEAT'); return; }
  stopped = true;saveSession();
  keyboard.destroy();
  touch.destroy();
  location.assign('/world?return=frostgate-pass');
}
function enterBuilding(id: string): void {
  const building = FROSTGATE_BUILDINGS.find(value => value.id === id);
  const interior = building?.interior ? INTERIORS[building.interior] : null;
  if (!building || !interior) return;
  exteriorReturn = { ...local };
  safeSpot = { ...local };
  activeDoor = building.id;
  activeInterior = interior;
  mode = 'interior';
  local = { ...interior.entry };
  clearMove();
  camera = cameraFor(local);
  flash(`${interior.label} · WARM INSIDE`);
  updateHud();
}
function exitBuilding(): void {
  if (!activeInterior) return;
  if (exteriorReturn) local = { ...exteriorReturn };
  mode = 'exterior';
  activeInterior = null;
  activeDoor = null;
  exteriorReturn = null;
  clearMove();
  camera = cameraFor(local);
  updateHud();
}
function interact(): void {
  if (stopped) return;
  if (inInteriorExit()) { exitBuilding(); return; }
  if (mode === 'cave' && activeCave) {
    if (distance(local, activeCave.interior.exit) <= activeCave.interior.exitRadius) { exitCave(); return; }
    const chest = nearestCaveChest();
    if (chest) { openChest(chest); return; }
    flash('ONLY ICE AND OLD STONE · FOLLOW THE BRAZIERS FOR WARMTH');
    return;
  }
  if (mode === 'exterior' && inReturnGate()) { returnToWorld(); return; }
  if (mode === 'exterior') {
    const cave = caveAt(local.x, local.y);
    if (cave) { enterCave(cave); return; }
    if (nearestMob(mobs, local)) { strike(); return; }
    const door = buildingAt(local.x, local.y);
    if (door) {
      if (door.enterable && door.interior) enterBuilding(door.id);
      else flash(`${door.label} · ${door.note}`);
      return;
    }
    const site = nearestLandmark();
    if (!site) { flash('NOTHING WITHIN REACH · FOLLOW THE TRAIL NORTH'); return; }
    const first = !discovered.has(site.id);
    discovered.add(site.id);
    if (site.id === 'frostgate-village') safeSpot = { ...site.position };
    persistDiscoveries();
    updateHud();
    flash(`${first ? 'RECORDED · ' : ''}${site.label} · ${site.note}${trophySuffix(refreshLocalTrophies())}`);
    return;
  }
  flash('THE ROOM IS QUIET · RETURN THROUGH THE DOOR');
}

function rect(c: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, color: string): void {
  c.fillStyle = color; c.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
}
interface Bounds { x: number; y: number; width: number; height: number }
function paintExteriorSurface(c: CanvasRenderingContext2D, bounds: Bounds): void {
  const paint = (x: number, y: number, w: number, h: number, color: string) => rect(c, x, y, w, h, color);
  const right = bounds.x + bounds.width, bottom = bounds.y + bounds.height;
  // Low-contrast, world-space snow. Each terrace has its own close shades and
  // a gently waved edge, so no hard horizontal colour band appears.
  for (const terrace of TERRACES) {
    const tones = [shade(terrace.snow, -11), shade(terrace.snow, -5), terrace.snow,
      shade(terrace.snow, 5), shade(terrace.snow, 11)];
    for (let gx = Math.floor(bounds.x / 32) * 32; gx < right; gx += 32) {
      const wobble = (snowNoise(gx, terrace.minY, 190, terrace.elevation * 13 + 5) - 0.5) * 34;
      const top = terrace.minY + wobble, base = terrace.maxY + wobble;
      for (let gy = Math.max(bounds.y, Math.floor(top / 32) * 32); gy < Math.min(bottom, base); gy += 32) {
        const soft = snowNoise(gx, gy, 360, 41) * 0.65 + snowNoise(gx, gy, 120, 57) * 0.35;
        paint(gx, gy, 32, 32, tones[Math.min(4, Math.floor(soft * 5))]!);
      if (hashUnit(gx, gy, 71) < .16) paint(gx + 20, gy + 12, 5, 3, shade(terrace.snow, -14));
      }
    }
  }
  // Tiny dither marks keep the authored pixel texture without a checkerboard.
  for (let gy = Math.floor(bounds.y / 32) * 32; gy < bottom; gy += 32) {
    for (let gx = Math.floor(bounds.x / 32) * 32; gx < right; gx += 32) {
      const sample = hashUnit(gx, gy, 71);
      const terrace = terraceAt(gy + 16);
      if (sample > .72) paint(gx + 6, gy + 11, 7, 3, shade(terrace.snow, 9));
      else if (sample < .12) paint(gx + 19, gy + 20, 6, 3, shade(terrace.snow, -9));
    }
  }
  // Cliff faces, retaining walls and the ramps that cut through them. Stone is
  // derived from each terrace's own palette; snow caps and shadows are dithered
  // so the walls read as part of the mountain rather than a hard colour band.
  for (const cliff of CLIFFS) {
    for (let gx = Math.floor(bounds.x / 24) * 24; gx < right; gx += 24) {
      if (gx < bounds.x - 24 || gx > right) continue;
      const corridor = cliff.corridors.find(span => gx + 12 >= span.minX - 12 && gx <= span.maxX + 24);
      if (corridor) continue;
      const terrace = terraceAt(cliff.y - 20), lower = terraceAt(cliff.y + 20);
      const wobble = Math.round((snowNoise(gx, cliff.y, 120, 97) - 0.5) * 8);
      const face = shade(terrace.stone, -5 + (gx % 48 === 0 ? 3 : 0));
      paint(gx, cliff.y - 17 + wobble, 24, 32, face);
      // Layered cap: stone lip, then a broken snow shelf, never one white line.
      paint(gx, cliff.y - 17 + wobble, 24, 4, shade(terrace.stone, 9));
      paint(gx + (gx % 48 === 0 ? 3 : 0), cliff.y - 18 + wobble, 21, 3, shade(terrace.snow, -5));
      paint(gx + 6, cliff.y - 18 + wobble, 10, 2, shade(terrace.snow, 3));
      // Weathered seams and a soft lower step into the terrace below.
      for (let seam = 0; seam < 3; seam++) {
        const offset = seam % 2 === 0 ? 0 : 3;
        paint(gx + 4 + seam * 7 + offset, cliff.y - 7 + wobble, 2, 11, shade(terrace.stone, -13));
        if (hashUnit(gx, cliff.y + seam, 91) > .72) paint(gx + 6 + seam * 7, cliff.y - 5 + wobble, 2, 2, shade(terrace.accent, 6));
      }
      paint(gx, cliff.y + 12 + wobble, 24, 3, shade(face, -8));
      paint(gx, cliff.y + 15 + wobble, 24, 3, shade(lower.shadow, 4));
      if (hashUnit(gx, cliff.y, 33) > .68) paint(gx + 15, cliff.y + 9 + wobble, 3, 2, shade(terrace.snow, -8));
    }
    for (const span of cliff.corridors) {
      if (span.maxX < bounds.x || span.minX > right) continue;
      const terrace = terraceAt(cliff.y - 20), width = span.maxX - span.minX;
      const ramp = shade(terrace.stone, 11), packed = shade(terrace.snow, -10);
      paint(span.minX, cliff.y - 20, width, 40, shade(terrace.stone, -8));
      paint(span.minX + 4, cliff.y - 19, width - 8, 36, ramp);
      paint(span.minX + 7, cliff.y - 17, width - 14, 32, packed);
      if (span.kind === 'stair') {
        for (let step = 0; step < 5; step++) {
          paint(span.minX + 3, cliff.y - 16 + step * 8, width - 6, 3, shade(terrace.accent, -6));
          paint(span.minX + 3, cliff.y - 13 + step * 8, width - 6, 2, shade(packed, 6));
        }
      } else if (span.kind === 'bridge') {
        for (let plank = span.minX + 5; plank < span.maxX - 5; plank += 14) {
          paint(plank, cliff.y - 13, 8, 27, shade(terrace.stone, 18));
          paint(plank + 1, cliff.y - 11, 6, 2, shade(terrace.accent, 4));
        }
        paint(span.minX + 2, cliff.y - 22, 8, 44, shade(terrace.stone, -10));
        paint(span.maxX - 10, cliff.y - 22, 8, 44, shade(terrace.stone, -10));
      } else {
        for (let step = 0; step < 4; step++) {
          paint(span.minX + 4, cliff.y - 15 + step * 9, width - 8, 3, shade(terrace.accent, -8));
          paint(span.minX + 4, cliff.y - 12 + step * 9, width - 8, 2, shade(packed, 5));
        }
      }
    }
  }
  // Packed switchback trail: south gate → village → west ramp → east ramp →
  // ice bridge → summit stair. Drawn under props so footprints stay legible.
  // The packed switchback trail is a true climbing route: it crosses each
  // ridge at an alternating side, so following it covers ~82k world pixels.
  const paintLine = (a: Position, b: Position, width: number, color: string) => {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 14));
    for (let step = 0; step <= steps; step++) {
      const x = a.x + (b.x - a.x) * step / steps, y = a.y + (b.y - a.y) * step / steps;
      if (x < bounds.x - 24 || x > right + 24 || y < bounds.y - 24 || y > bottom + 24) continue;
      paint(x - width / 2, y - width / 2, width, width, color);
      if (step % 3 === 0) paint(x - 2, y + 2, 3, 5, '#789aad');
    }
  };
  for (let index = 0; index < SNOW_TRAIL.length - 1; index++) {
    const a = SNOW_TRAIL[index]!, b = SNOW_TRAIL[index + 1]!;
    if (Math.min(a.x, b.x) > right || Math.max(a.x, b.x) < bounds.x
      || Math.min(a.y, b.y) > bottom || Math.max(a.y, b.y) < bounds.y) continue;
    paintLine(a, b, 52, '#a9c4d2');
    paintLine(a, b, 34, '#c8dde7');
  }
  // Cairn trail markers guide the climber between switchbacks.
  for (const [index, point] of SNOW_TRAIL.entries()) {
    if (index % 3 !== 0 || point.x < bounds.x - 20 || point.x > right + 20
      || point.y < bounds.y - 20 || point.y > bottom + 20) continue;
    paint(point.x - 9, point.y - 3, 18, 11, '#6b7d86');
    paint(point.x - 6, point.y - 9, 12, 8, '#84969f');
    paint(point.x - 7, point.y - 10, 14, 3, '#e3eff4');
  }
  // Small frozen ponds: scenic, collision-free.
  for (const pond of SNOW_PONDS) {
    if (pond.x > right || pond.x + pond.width < bounds.x || pond.y > bottom || pond.y + pond.height < bounds.y) continue;
    paint(pond.x, pond.y, pond.width, pond.height, '#bcd6e2');
    paint(pond.x + 4, pond.y + 3, pond.width - 8, pond.height - 6, '#d4e8f1');
    paint(pond.x + 7, pond.y + pond.height / 2, pond.width - 14, 2, '#eef8fc');
  }
  // Frozen ground detail.
  for (const patch of SNOW_ICE) {
    if (patch.x > right || patch.x + patch.width < bounds.x || patch.y > bottom || patch.y + patch.height < bounds.y) continue;
    paint(patch.x, patch.y, patch.width, patch.height, '#a9cbd9');
    paint(patch.x + 4, patch.y + 3, patch.width - 8, patch.height - 6, '#cfe9f2');
    paint(patch.x + 9, patch.y + 5, 10, 2, '#f0f9fc');
  }
  for (const pine of SNOW_PINES) {
    if (pine.x < bounds.x - 40 || pine.x > right + 40 || pine.y < bounds.y - 70 || pine.y > bottom + 30) continue;
    const s = pine.scale;
    paint(pine.x - 4 * s, pine.y - 8 * s, 8 * s, 18 * s, '#4a3f3a');
    paint(pine.x - 24 * s, pine.y - 30 * s, 48 * s, 13 * s, '#2c4b4a');
    paint(pine.x - 18 * s, pine.y - 46 * s, 36 * s, 17 * s, '#335955');
    paint(pine.x - 11 * s, pine.y - 62 * s, 22 * s, 16 * s, '#3c6560');
    paint(pine.x - 9 * s, pine.y - 60 * s, 18 * s, 4 * s, '#e7f2f6');
    paint(pine.x - 15 * s, pine.y - 32 * s, 30 * s, 4 * s, '#dcecf2');
  }
  for (const rock of SNOW_ROCKS) {
    if (rock.x > right || rock.x + rock.width < bounds.x || rock.y > bottom || rock.y + rock.height < bounds.y) continue;
    paint(rock.x, rock.y, rock.width, rock.height, '#667983');
    paint(rock.x + 5, rock.y - 5, rock.width - 12, 7, '#8498a2');
    paint(rock.x + 4, rock.y - 6, rock.width - 10, 3, '#e3eff4');
  }
  for (const shrub of SNOW_SHRUBS) {
    if (shrub.x < bounds.x - 20 || shrub.x > right + 20 || shrub.y < bounds.y - 24 || shrub.y > bottom + 16) continue;
    paint(shrub.x - 10, shrub.y - 6, 20, 8, '#708a88');
    paint(shrub.x - 6, shrub.y - 12, 12, 8, '#60807e');
    paint(shrub.x - 8, shrub.y - 14, 16, 3, '#e8f3f7');
    paint(shrub.x - 2, shrub.y - 8, 2, 5, '#4c6a68');
  }
  // Buildings, lamps, fences and crates.
  for (const building of FROSTGATE_BUILDINGS) {
    if (building.x > right || building.x + building.width < bounds.x || building.y > bottom || building.y + building.height < bounds.y) continue;
    paintBuilding(paint, building);
  }
  // Lampposts and fence crates make the settlement read as lived-in.
  for (const building of FROSTGATE_BUILDINGS) {
    const lx = building.x + building.width + 20, ly = building.y + building.height - 12;
    if (elevationAt(building.y) !== 1 || lx < bounds.x - 20 || lx > right + 20 || ly < bounds.y - 30 || ly > bottom + 20) continue;
    paint(lx - 3, ly - 24, 6, 26, '#4a3f3a');
    paint(lx - 8, ly - 34, 16, 12, '#3d362e');
    paint(lx - 5, ly - 31, 10, 7, building.kind === 'ruin' ? '#5d6f70' : '#f2cf81');
    paint(lx - 3, ly - 30, 6, 3, '#fff0b8');
    paint(lx - 3, ly - 8, 24, 3, '#6b5846');
    paint(lx + 18, ly - 8, 3, 12, '#6b5846');
  }
  for (const cave of ICE_CAVES) {
    if (cave.entrance.x < bounds.x - 80 || cave.entrance.x > right + 80
      || cave.entrance.y < bounds.y - 90 || cave.entrance.y > bottom + 50) continue;
    paintCaveEntrance(paint, cave);
  }
  for (const site of FROSTGATE_LANDMARKS) {
    if (site.position.x < bounds.x - 120 || site.position.x > right + 120
      || site.position.y < bounds.y - 100 || site.position.y > bottom + 80) continue;
    paintLandmark(paint, site.id, site.position);
  }
  // The carved gate and its cairns mark the only way back south.
  if (SNOW_RETURN.x + 90 > bounds.x && SNOW_RETURN.x - 90 < right && SNOW_RETURN.y + 80 > bounds.y) {
    const gx = SNOW_RETURN.x, gy = SNOW_RETURN.y;
    paint(gx - 62, gy - 6, 124, 44, '#5a6b74');
    paint(gx - 58, gy - 14, 116, 12, '#e8f3f7');
    paint(gx - 54, gy - 4, 12, 42, '#74858e');
    paint(gx + 42, gy - 4, 12, 42, '#74858e');
    paint(gx - 42, gy + 4, 84, 28, '#22333b');
    paint(gx + 36, gy - 10, 8, 16, '#d7a667');
    for (const offset of [-92, 92]) {
      paint(gx + offset - 8, gy + 18, 16, 9, '#6b7d86');
      paint(gx + offset - 5, gy + 12, 11, 7, '#84969f');
      paint(gx + offset - 6, gy + 11, 12, 3, '#e3eff4');
    }
  }
}
type Painter = (x: number, y: number, w: number, h: number, color: string) => void;
function paintBuilding(paint: Painter, building: (typeof FROSTGATE_BUILDINGS)[number]): void {
  const { x, y, width, height } = building;
  const wall = building.kind === 'shop' ? '#7c6a55' : building.kind === 'ruin' ? '#575b54' : '#715b48';
  const roof = building.kind === 'shop' ? '#5b4b43' : '#513e37';
  paint(x - 6, y + 8, width + 12, height, '#1a2a2f88');
  paint(x, y + 22, width, height - 22, wall);
  for (let plank = 0; plank < height - 22; plank += 12) paint(x, y + 22 + plank, width, 2, shade(wall, -12));
  paint(x - 10, y + 12, width + 20, 16, roof);
  paint(x - 6, y + 4, width + 12, 10, roof);
  paint(x - 8, y + 2, width + 16, 6, '#e8f3f8');
  paint(x - 4, y - 4, 16, 12, '#4a3f3a');
  paint(x - 6, y - 8, 20, 5, '#e8f3f8');
  const windowColor = building.kind === 'ruin' ? '#273a3c' : '#e7bd72';
  paint(x + 18, y + 38, 26, 22, windowColor);
  paint(x + 21, y + 41, 20, 16, building.kind === 'ruin' ? '#1c2e30' : '#fff0b8');
  paint(x + width - 44, y + 38, 26, 22, windowColor);
  paint(x + width - 41, y + 41, 20, 16, building.kind === 'ruin' ? '#1c2e30' : '#fff0b8');
  paint(building.door.x - 15, y + height - 38, 30, 38, '#2c2a26');
  paint(building.door.x - 12, y + height - 34, 24, 34, building.kind === 'ruin' ? '#1c2a2c' : '#4a382b');
  paint(building.door.x - 18, y + height - 4, 36, 5, '#dfeef5');
  if (building.kind === 'shop') {
    paint(x + 12, y + 72, width - 24, 16, '#3d2f2a');
    for (let stripe = 0; stripe < width - 24; stripe += 18) paint(x + 14 + stripe, y + 74, 8, 12, '#c9a86a');
  }
  if (building.enterable) {
    paint(building.door.x - 3, y + height - 6, 6, 5, '#d7a667');
  }
}
function paintCaveEntrance(paint: Painter, cave: IceCave): void {
  const { x, y } = cave.entrance;
  const terrace = terraceAt(y);
  const stone = shade(terrace.stone, -4), ice = shade(terrace.accent, 10);
  // Wind-packed drift, then the dark mouth cut into the ridge foot.
  paint(x - 54, y - 4, 108, 30, shade(terrace.shadow, -2));
  paint(x - 46, y - 12, 92, 22, shade(terrace.snow, 2));
  paint(x - 34, y - 6, 68, 12, shade(terrace.snow, 10));
  paint(x - 32, y - 48, 64, 52, '#0b171e');
  paint(x - 26, y - 42, 52, 46, '#10242d');
  // Ice-cut arch and jambs share the terrace stone instead of a flat grey.
  paint(x - 44, y - 48, 15, 54, stone);
  paint(x + 29, y - 48, 15, 54, stone);
  paint(x - 46, y - 53, 19, 8, ice);
  paint(x + 27, y - 53, 19, 8, ice);
  paint(x - 42, y - 60, 84, 14, shade(stone, 4));
  paint(x - 37, y - 64, 74, 6, ice);
  paint(x - 28, y - 62, 24, 2, '#f1fbff');
  paint(x + 18, y - 62, 14, 2, '#f1fbff');
  for (let shard = 0; shard < 6; shard++) {
    const sx = x - 27 + shard * 11;
    const drop = 7 + (shard % 3) * 5;
    paint(sx, y - 47, 4, drop, shade(ice, -6));
    paint(sx + 1, y - 46, 2, Math.max(3, drop - 4), '#dff6fd');
  }
  // A faint blue breath from the opening, readable from the trail.
  paint(x - 16, y - 28, 32, 9, '#1e5364');
  paint(x - 10, y - 26, 20, 5, '#3d91a4');
  paint(x - 4, y - 24, 8, 2, '#8fe0ee');
  // Rune cairn marks the find without a floating label.
  paint(x + 47, y + 1, 5, 22, '#5a6d78');
  paint(x + 43, y - 9, 13, 11, '#294a57');
  paint(x + 47, y - 6, 5, 5, '#9fe8f4');
  paint(x + 48, y - 1, 3, 2, '#dffbff');
  paint(x - 56, y - 66, 22, 6, shade(terrace.snow, 7));
  paint(x + 34, y - 68, 18, 5, shade(terrace.snow, 7));
}
function paintLandmark(paint: Painter, id: string, point: Position): void {
  const { x, y } = point;
  if (id === 'frostgate-village') {
    paint(x - 46, y - 8, 92, 14, '#5c6b70'); paint(x - 42, y - 12, 84, 6, '#e6f1f6');
    paint(x - 38, y - 58, 5, 54, '#6b5846'); paint(x + 33, y - 58, 5, 54, '#6b5846');
    paint(x - 38, y - 58, 76, 20, '#9a6b58'); paint(x - 34, y - 54, 68, 12, '#c9a072');
    paint(x - 8, y - 2, 16, 8, '#d7a667');
  } else if (id === 'frozen-shrine') {
    paint(x - 22, y - 30, 42, 50, '#7d8b92'); paint(x - 16, y - 38, 30, 12, '#e8f3f7');
    paint(x - 10, y - 18, 5, 24, '#9fb6c2'); paint(x + 10, y - 22, 4, 20, '#bcd7e2');
    paint(x - 32, y + 18, 64, 8, '#a9bcc7'); paint(x - 38, y + 26, 76, 6, '#c7d8e1');
    paint(x - 18, y + 4, 36, 8, '#8fa3ae'); paint(x - 10, y + 6, 20, 4, '#d8e9f1');
  } else if (id === 'frozen-lake') {
    paint(x - 72, y - 30, 144, 62, '#93b9c9'); paint(x - 64, y - 24, 128, 50, '#b8dce9');
    paint(x - 48, y - 14, 96, 30, '#d6f0f7');
    for (let line = -52; line < 52; line += 18) paint(x + line, y - 18, 12, 3, '#e8f8fc');
    paint(x - 80, y + 30, 26, 14, '#667983'); paint(x + 56, y + 28, 24, 14, '#667983');
  } else if (id === 'high-pass') {
    paint(x - 70, y - 8, 140, 46, '#52646e'); paint(x - 66, y - 16, 56, 58, '#5d7079');
    paint(x + 12, y - 22, 62, 64, '#4f626d');
    paint(x - 62, y - 20, 56, 6, '#e8f3f8'); paint(x + 12, y - 26, 62, 6, '#e8f3f8');
    paint(x - 4, y + 12, 8, 26, '#9fbcc7');
  } else if (id === 'ice-bridge') {
    paint(x - 60, y - 16, 120, 30, '#6f818b');
    for (let plank = -54; plank < 54; plank += 14) paint(x + plank, y - 12, 10, 24, '#8d9d91');
    paint(x - 66, y - 22, 10, 40, '#5a6b74'); paint(x + 56, y - 22, 10, 40, '#5a6b74');
    paint(x - 58, y - 18, 116, 5, '#e8f3f8');
  } else if (id === 'frost-watchtower') {
    paint(x - 34, y - 70, 68, 86, '#667984'); paint(x - 40, y - 82, 80, 14, '#e6f1f6');
    paint(x - 26, y - 62, 8, 70, '#84969f'); paint(x + 18, y - 62, 8, 70, '#84969f');
    paint(x - 14, y - 48, 28, 22, '#2e4750'); paint(x - 9, y - 43, 18, 12, '#a9d4e2');
    paint(x - 42, y + 12, 84, 8, '#9fb2bc'); paint(x - 48, y + 20, 96, 6, '#c2d4dd');
  } else if (id === 'summit-beacon') {
    paint(x - 34, y - 16, 68, 40, '#5b6d78'); paint(x - 30, y - 24, 60, 10, '#e8f3f8');
    paint(x - 22, y - 60, 44, 46, '#6d808b'); paint(x - 16, y - 70, 32, 12, '#e6f1f6');
    paint(x - 12, y - 50, 24, 20, '#2e4750'); paint(x - 7, y - 45, 14, 10, '#a9d4e2');
    paint(x - 3, y - 42, 6, 5, '#e6f7fd');
  }
}

/** 600x1000 surfaces keep every backing canvas far below mobile Safari's
 * per-canvas ceiling. Only chunks near the camera are painted and cached, so
 * the tall mountain never allocates one giant surface or hundreds at once. */
const CHUNK_W = 600, CHUNK_H = 1000;
const CHUNK_CACHE_LIMIT = 12;
const exteriorSurfaces = new Map<string, HTMLCanvasElement>();
function chunkSurface(column: number, row: number): HTMLCanvasElement {
  const key = `${column},${row}`;
  const cached = exteriorSurfaces.get(key);
  if (cached) return cached;
  if (exteriorSurfaces.size >= CHUNK_CACHE_LIMIT) {
    const oldest = exteriorSurfaces.keys().next().value;
    if (oldest) exteriorSurfaces.delete(oldest);
  }
  const bounds: Bounds = { x: column * CHUNK_W, y: row * CHUNK_H,
    width: Math.min(CHUNK_W, SNOW_WORLD.width - column * CHUNK_W),
    height: Math.min(CHUNK_H, SNOW_WORLD.height - row * CHUNK_H) };
  const surface = document.createElement('canvas');
  surface.width = bounds.width; surface.height = bounds.height;
  const c = surface.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  c.translate(-bounds.x, -bounds.y);
  paintExteriorSurface(c, bounds);
  exteriorSurfaces.set(key, surface);
  return surface;
}
function drawExteriorChunks(): void {
  const firstColumn = Math.max(0, Math.floor(camera.x / CHUNK_W));
  const lastColumn = Math.min(Math.ceil(SNOW_WORLD.width / CHUNK_W) - 1, Math.floor((camera.x + VIEW_W) / CHUNK_W));
  const firstRow = Math.max(0, Math.floor(camera.y / CHUNK_H));
  const lastRow = Math.min(Math.ceil(SNOW_WORLD.height / CHUNK_H) - 1, Math.floor((camera.y + VIEW_H) / CHUNK_H));
  for (let row = firstRow; row <= lastRow; row++) for (let column = firstColumn; column <= lastColumn; column++) {
    ctx.drawImage(chunkSurface(column, row), column * CHUNK_W, row * CHUNK_H);
  }
}
const interiorSurfaces = new Map<string, HTMLCanvasElement>();
function interiorSurface(interior: Interior): HTMLCanvasElement {
  const cached = interiorSurfaces.get(interior.id);
  if (cached) return cached;
  const surface = document.createElement('canvas');
  surface.width = interior.width; surface.height = interior.height;
  const c = surface.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  const paint = (x: number, y: number, w: number, h: number, color: string) => rect(c, x, y, w, h, color);
  paint(0, 0, interior.width, interior.height, interior.wall);
  paint(16, 58, interior.width - 32, interior.height - 74, interior.floor);
  for (let plank = 58; plank < interior.height - 16; plank += 16) paint(16, plank, interior.width - 32, 2, shade(interior.floor, -12));
  paint(16, 58, interior.width - 32, 6, interior.trim);
  paint(16, interior.height - 22, interior.width - 32, 8, shade(interior.floor, -18));
  paint(0, 0, interior.width, 58, interior.wall);
  for (const prop of interior.props) paintProp(paint, prop, interior);
  interiorSurfaces.set(interior.id, surface);
  return surface;
}
function paintProp(paint: Painter, prop: InteriorProp, interior: Interior): void {
  const { x, y, width, height, kind } = prop;
  if (kind === 'rug') {
    paint(x, y, width, height, '#8c4f42'); paint(x + 6, y + 6, width - 12, height - 12, '#a96852');
    paint(x + 12, y + 12, width - 24, height - 24, '#7c463e');
  } else if (kind === 'window') {
    paint(x, y, width, height, '#2e4c57'); paint(x + 4, y + 4, width - 8, height - 8, '#a7d4e6');
    paint(x + width / 2 - 2, y, 4, height, '#5b4638'); paint(x, y + height / 2 - 2, width, 4, '#5b4638');
    paint(x + 5, y + 4, width - 12, 4, '#e8f3f8');
  } else if (kind === 'fireplace') {
    paint(x, y, width, height, '#4a423c'); paint(x + 8, y + 12, width - 16, height - 12, '#23201d');
    paint(x - 4, y - 6, width + 8, 10, interior.trim);
    paint(x + 6, y + height - 8, width - 12, 6, '#6c5a48');
  } else if (kind === 'bed') {
    paint(x, y, width, height, '#5a4638'); paint(x + 4, y + 4, width - 8, height - 8, '#c7b798');
    paint(x + 4, y + 4, width - 8, 12, '#e3dcc5'); paint(x + 4, y + height - 16, width - 8, 12, '#8d6b57');
  } else if (kind === 'shelf' || kind === 'counter') {
    paint(x, y, width, height, '#5a4332'); paint(x, y + height - 6, width, 6, '#805f43');
    for (let item = x + 6; item < x + width - 6; item += 16) {
      paint(item, y + 3, 8, height - 12, item % 32 === 0 ? '#b9a06a' : '#6f8a75');
    }
  } else if (kind === 'crate' || kind === 'barrel') {
    paint(x, y, width, height, '#6b513a'); paint(x + 3, y + 3, width - 6, height - 6, '#846746');
    paint(x, y + height / 2 - 2, width, 4, '#4d3a2a');
  } else if (kind === 'lantern') {
    paint(x, y, width, height, '#5a4636'); paint(x + 2, y + 4, width - 4, height - 7, '#f2cf81');
    paint(x + 3, y + 5, width - 6, 4, '#fff0b8');
  } else if (kind === 'table' || kind === 'stool') {
    paint(x, y + 6, width, height - 6, '#6b4f39'); paint(x - 2, y + 2, width + 4, 7, '#8a6a4a');
  } else if (kind === 'sign') {
    paint(x, y, width, height, '#4a382c'); paint(x + 5, y + 5, width - 10, height - 10, '#a98a5c');
    for (let line = x + 12; line < x + width - 12; line += 14) paint(line, y + 11, 8, 3, '#4a382c');
  } else if (kind === 'plant') {
    paint(x + 6, y + 12, width - 12, height - 12, '#5b6a42');
    paint(x + 2, y + 6, 8, 12, '#6f8450'); paint(x + width - 10, y + 2, 8, 14, '#7b9156');
  }
}

const caveSurfaces = new Map<string, HTMLCanvasElement>();
function caveSurface(cave: IceCave): HTMLCanvasElement {
  const cached = caveSurfaces.get(cave.id);
  if (cached) return cached;
  const surface = document.createElement('canvas');
  surface.width = cave.interior.width; surface.height = cave.interior.height;
  const c = surface.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  const paint = (x: number, y: number, w: number, h: number, color: string) => rect(c, x, y, w, h, color);
  const { width, height, floor, wall, trim } = cave.interior;
  paint(0, 0, width, height, wall);
  paint(16, 54, width - 32, height - 70, floor);
  for (let gy = 54; gy < height - 16; gy += 24) {
    for (let gx = 16; gx < width - 16; gx += 24) {
      const tone = hashUnit(gx, gy, 101);
      paint(gx, gy, Math.min(24, width - 16 - gx), Math.min(24, height - 16 - gy), shade(floor, tone > .55 ? 5 : -5));
      if (hashUnit(gx, gy, 131) > .76) paint(gx + 3, gy + 8, Math.min(12, width - 16 - gx - 3), 2, shade(trim, 2));
      if (hashUnit(gx, gy, 151) > .88) paint(gx + 9, gy + 15, 6, 2, '#d7f4fb');
    }
  }
  // Wall shelf, ceiling shadow and a border of packed ice blocks.
  paint(0, 0, width, 54, wall);
  paint(16, 54, width - 32, 7, trim);
  paint(16, 54, width - 32, 20, '#0b1a2255');
  paint(0, 0, 16, height, wall);
  paint(width - 16, 0, 16, height, wall);
  paint(0, height - 16, width, 16, wall);
  for (let gx = 16; gx < width - 16; gx += 32) {
    paint(gx, 0, 2, 54, shade(wall, 8));
    if (hashUnit(gx, 54, 71) > .5) paint(gx + 4, 58, 20, 3, shade(trim, -8));
  }
  for (let gy = 54; gy < height - 16; gy += 30) {
    if (hashUnit(16, gy, 83) > .55) paint(18, gy, 7, 2, shade(trim, -6));
    if (hashUnit(width, gy, 97) > .55) paint(width - 25, gy, 7, 2, shade(trim, -6));
  }
  // Long frost cracks keep the floor from reading as flat tiles.
  for (let crack = 0; crack < 7; crack++) {
    const startX = 40 + hashUnit(crack, 3, 113) * (width - 80);
    const startY = 90 + hashUnit(crack, 7, 127) * (height - 150);
    for (let step = 0; step < 5; step++) {
      paint(startX + step * 11, startY + Math.sin(step + crack) * 7, 9, 2, shade(trim, -12));
    }
  }
  for (const prop of cave.interior.props) paintCaveProp(paint, prop, cave.interior);
  caveSurfaces.set(cave.id, surface);
  return surface;
}
function paintCaveProp(paint: Painter, prop: InteriorProp, interior: Interior): void {
  const { x, y, width, height, kind } = prop;
  if (kind === 'frozen-pool') {
    paint(x, y, width, height, '#17323d');
    paint(x + 4, y + 4, width - 8, height - 8, '#2f6172');
    paint(x + 9, y + 8, width - 18, height - 16, '#5d9caf');
    for (let line = x + 14; line < x + width - 14; line += 19) paint(line, y + 12, 11, 2, '#bfeaf5');
    paint(x + 12, y + height - 14, width - 24, 2, '#17323d');
  } else if (kind === 'icicle') {
    paint(x, y, width, height, '#9ed3e3');
    paint(x + 2, y, Math.max(2, width - 4), Math.max(4, height - 8), '#c9eef7');
    paint(x + Math.floor(width / 2), y + height - 6, 2, 6, '#eafcff');
    paint(x + 1, y + 2, 2, Math.max(3, height - 12), '#f2fdff');
  } else if (kind === 'brazier') {
    paint(x - 2, y + 8, width + 4, 5, '#6b737b');
    paint(x, y + 10, width, height - 10, '#3a3f45');
    paint(x + 2, y + 12, width - 4, height - 14, '#565d64');
    paint(x + 4, y + 2, width - 8, 10, '#2a2f34');
    paint(x + 6, y + 4, width - 12, 6, '#7b3a28');
    paint(x + 9, y + 3, width - 18, 4, '#d27436');
  } else if (kind === 'crystal') {
    const cx = x + width / 2;
    paint(cx - 3, y + 4, 6, height - 4, '#5fa9bd');
    paint(cx - 8, y + 12, 5, height - 12, '#4a8fa3');
    paint(cx + 4, y + 9, 5, height - 9, '#76c2d4');
    paint(cx - 1, y + 6, 2, height - 10, '#d6f8ff');
    paint(cx - 6, y + 14, 2, height - 16, '#a8e7f4');
    paint(x, y + height - 4, width, 4, '#2b4a56');
  } else if (kind === 'bones') {
    paint(x, y + 4, width - 8, 4, '#d8d2c4');
    paint(x + 4, y, width - 14, 3, '#e6e0d2');
    paint(x + width - 10, y + 2, 6, 6, '#cfc8b8');
    paint(x + 2, y + 9, 4, 3, '#b9b2a4');
  } else {
    paintProp(paint, prop, interior);
  }
}

function drawFireplace(time: number): void {
  if (!activeInterior || reduced.matches) {
    if (activeInterior?.fireplace) drawFlame(0);
    return;
  }
  drawFlame(Math.floor(time / 130) % 3);
}
function drawFlame(phase: number): void {
  if (!activeInterior) return;
  const hearth = activeInterior.props.find(prop => prop.kind === 'fireplace');
  if (!hearth) return;
  const cx = hearth.x + hearth.width / 2, base = hearth.y + hearth.height - 12;
  rect(ctx, cx - 22, base - 34, 44, 34, '#f2a24a33');
  rect(ctx, cx - 14, base - 22, 28, 22, '#f8c76655');
  rect(ctx, cx - 10, base - 16, 20, 14, phase === 1 ? '#f6b34e' : '#e8873c');
  rect(ctx, cx - 6 + phase, base - 22, 12, 18, '#f9cf6a');
  rect(ctx, cx - 3 + phase, base - 16, 6, 12, '#fff2b0');
  rect(ctx, cx + 10, base - 4, 4, 4, '#d7a667');
}

function drawMobBar(mob: Mob): void {
  if (mob.hp >= mob.maxHp && !mob.aggro) return;
  const width = mob.kind === 'barbarian' ? 32 : 26;
  const x = Math.round(mob.position.x - width / 2), y = Math.round(mob.position.y - (mob.kind === 'barbarian' ? 66 : 52));
  rect(ctx, x - 1, y - 1, width + 2, 5, '#13242c');
  rect(ctx, x, y, width, 3, '#5a3a36');
  rect(ctx, x, y, Math.max(0, Math.round(width * mob.hp / mob.maxHp)), 3, mob.hp / mob.maxHp < .35 ? '#ed6d65' : '#b9eb69');
}
function drawAlert(mob: Mob): void {
  if (!mob.aggro) return;
  const x = Math.round(mob.position.x), y = Math.round(mob.position.y - (mob.kind === 'barbarian' ? 70 : 56));
  rect(ctx, x - 1, y - 7, 3, 8, '#f0cf75');
  rect(ctx, x - 1, y + 2, 3, 3, '#f0cf75');
  rect(ctx, x, y - 6, 1, 6, '#fff3b8');
}
function drawGoat(mob: Mob, time: number): void {
  const moving = mob.moving && !reduced.matches;
  const gait = Math.floor(time / 105 + mob.phase) % MOB_WALK_FRAMES;
  const swing = moving ? Math.sin(gait / MOB_WALK_FRAMES * Math.PI * 2) : 0;
  const bob = moving ? Math.abs(swing) * 1.7 : Math.sin(time / 900 + mob.phase) * .7;
  const hurt = time < mob.hurtUntil;
  const attack = time < mob.attackUntil;
  const lunge = attack ? 4 : 0;
  const body = hurt ? '#f2b6ac' : '#d8d2c4';
  const light = hurt ? '#ffe3dc' : '#efeae0';
  const dark = hurt ? '#c98b82' : '#b3ac9e';
  const horn = hurt ? '#b98b82' : '#6b5a45';
  ctx.save();
  ctx.translate(Math.round(mob.position.x), Math.round(mob.position.y));
  ctx.fillStyle = '#1b2f3855';
  ctx.beginPath(); ctx.ellipse(0, 1, 16, 5, 0, 0, Math.PI * 2); ctx.fill();
  if (mob.facing === 'left') ctx.scale(-1, 1);
  ctx.translate(lunge, 0);
  const legY = -11;
  for (let leg = 0; leg < 4; leg++) {
    const phase = leg % 2 === 0 ? 1 : -1;
    const sx = [-11, -4, 5, 12][leg]! + swing * 2.6 * phase;
    rect(ctx, sx - 1.5, legY, 3, 10, leg < 2 ? dark : body);
    rect(ctx, sx - 2, legY + 9, 4, 2, '#4d4a44');
  }
  rect(ctx, -15, -24 + bob, 30, 13, body);
  rect(ctx, -13, -26 + bob, 24, 3, light);
  rect(ctx, -13, -12 + bob, 24, 2, dark);
  rect(ctx, -9, -22 + bob, 7, 2, light);
  rect(ctx, 3, -18 + bob, 6, 2, dark);
  rect(ctx, -18, -22 + bob, 3, 7, dark);
  rect(ctx, -20, -20 + bob, 3, 3, body);
  const headDrop = mob.mode === 'graze' && !moving ? 3 : 0;
  const hx = 14, hy = -30 + bob + headDrop;
  rect(ctx, hx - 4, hy + 2, 8, 10, body);
  rect(ctx, hx, hy - 4, 13, 10, body);
  rect(ctx, hx + 10, hy - 2, 5, 5, light);
  rect(ctx, hx + 14, hy - 1, 2, 2, '#3a3833');
  rect(ctx, hx + 4, hy - 2, 2, 2, '#2b2a26');
  rect(ctx, hx + 2, hy + 6, 4, 7, dark);
  rect(ctx, hx + 2, hy - 6, 5, 3, body);
  rect(ctx, hx + 3, hy - 10, 3, 6, horn);
  rect(ctx, hx - 2, hy - 12, 6, 3, horn);
  rect(ctx, hx - 5, hy - 11, 3, 3, horn);
  rect(ctx, hx + 1, hy - 11, 2, 2, horn);
  ctx.restore();
  drawAlert(mob);
  drawMobBar(mob);
}
function drawBarbarian(mob: Mob, time: number): void {
  const moving = mob.moving && !reduced.matches;
  const gait = Math.floor(time / 95 + mob.phase) % MOB_WALK_FRAMES;
  const swing = moving ? Math.sin(gait / MOB_WALK_FRAMES * Math.PI * 2) : 0;
  const bob = moving ? Math.abs(swing) * 2 : Math.sin(time / 760 + mob.phase) * .8;
  const hurt = time < mob.hurtUntil;
  const attack = time < mob.attackUntil;
  const lunge = attack ? 5 : 0;
  const fur = hurt ? '#e9a39a' : '#4b3b33';
  const cloak = hurt ? '#f7c0b7' : '#6a5447';
  const skin = hurt ? '#ffd9ce' : '#c99a75';
  const leather = hurt ? '#d79a86' : '#7c5a45';
  ctx.save();
  ctx.translate(Math.round(mob.position.x), Math.round(mob.position.y));
  ctx.fillStyle = '#1b2f3855';
  ctx.beginPath(); ctx.ellipse(0, 1, 15, 5, 0, 0, Math.PI * 2); ctx.fill();
  if (mob.facing === 'left') ctx.scale(-1, 1);
  ctx.translate(lunge, 0);
  for (let leg = 0; leg < 2; leg++) {
    const phase = leg === 0 ? 1 : -1;
    const sx = (leg === 0 ? -6 : 3) + swing * 3 * phase;
    rect(ctx, sx - 2, -12, 5, 12, leg === 0 ? '#3f322b' : '#4a3b33');
    rect(ctx, sx - 3, -2, 7, 3, '#2c2622');
  }
  rect(ctx, -11, -36 + bob, 22, 22, fur);
  rect(ctx, -13, -38 + bob, 26, 7, cloak);
  rect(ctx, -8, -33 + bob, 16, 14, leather);
  rect(ctx, -10, -18 + bob, 20, 4, '#3a2c25');
  rect(ctx, -2, -17 + bob, 4, 3, '#c9a86a');
  rect(ctx, -14, -32 + bob, 5, 13, '#5d4638');
  rect(ctx, 9, -32 + bob, 5, 13, leather);
  rect(ctx, 13 + swing * 2, -39 + bob, 3, 26, '#6b513a');
  rect(ctx, 16 + swing * 2, -43 + bob, 9, 8, '#9aa6a8');
  rect(ctx, 18 + swing * 2, -42 + bob, 5, 3, '#d7e2e4');
  rect(ctx, 16 + swing * 2, -36 + bob, 8, 2, '#6f7c7f');
  rect(ctx, -6, -50 + bob, 12, 13, skin);
  rect(ctx, -6, -42 + bob, 12, 5, '#6b4a35');
  rect(ctx, -8, -54 + bob, 16, 6, '#6d7478');
  rect(ctx, -10, -56 + bob, 4, 4, '#e8e1cf');
  rect(ctx, 6, -56 + bob, 4, 4, '#e8e1cf');
  rect(ctx, -4, -46 + bob, 2, 2, '#3a2a24');
  rect(ctx, 2, -46 + bob, 2, 2, '#c94b3f');
  rect(ctx, -2, -47 + bob, 1, 4, '#8f3a32');
  ctx.restore();
  drawAlert(mob);
  drawMobBar(mob);
}
function drawCorpse(mob: Mob, time: number): void {
  const age = time - mob.deadAt;
  if (age < 0 || age > 2600) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, 1 - age / 2600);
  ctx.translate(Math.round(mob.position.x), Math.round(mob.position.y));
  ctx.fillStyle = '#1b2f3855';
  ctx.beginPath(); ctx.ellipse(0, 1, 16, 4, 0, 0, Math.PI * 2); ctx.fill();
  if (mob.kind === 'goat') {
    rect(ctx, -14, -8, 28, 8, '#b9b3a5');
    rect(ctx, -12, -11, 12, 5, '#d8d2c4');
    rect(ctx, 10, -10, 8, 4, '#b9b3a5');
    rect(ctx, 13, -14, 2, 4, '#6b5a45');
    rect(ctx, 8, -14, 4, 2, '#6b5a45');
  } else {
    rect(ctx, -14, -8, 26, 8, '#4b3b33');
    rect(ctx, 6, -10, 9, 7, '#c99a75');
    rect(ctx, 8, -14, 8, 3, '#6d7478');
    rect(ctx, 14, -16, 2, 3, '#e8e1cf');
    rect(ctx, -12, -3, 18, 3, '#6b4a35');
  }
  ctx.restore();
}
function drawMobs(time: number, foreground: boolean): void {
  const visible = mobs.filter(mob => mob.position.x > camera.x - 60 && mob.position.x < camera.x + VIEW_W + 60
    && mob.position.y > camera.y - 80 && mob.position.y < camera.y + VIEW_H + 40
    && (foreground ? mob.position.y > local.y : mob.position.y <= local.y));
  visible.sort((a, b) => a.position.y - b.position.y);
  for (const mob of visible) {
    if (mob.mode === 'dead') { drawCorpse(mob, time); continue; }
    if (time < mob.spawnFadeUntil && Math.floor(time / 90) % 2 === 0) continue;
    if (mob.kind === 'goat') drawGoat(mob, time);
    else drawBarbarian(mob, time);
  }
}
function drawStrike(time: number): void {
  if (time > strikeUntil || !strikePoint) return;
  const fade = Math.max(0, (strikeUntil - time) / 220);
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.strokeStyle = '#ffe7a8';
  ctx.lineWidth = 2;
  const p = strikePoint;
  for (let mark = 0; mark < 4; mark++) {
    const angle = mark * Math.PI / 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(p.x + Math.cos(angle) * 8, p.y - 12 + Math.sin(angle) * 8);
    ctx.lineTo(p.x + Math.cos(angle) * 20, p.y - 12 + Math.sin(angle) * 20);
    ctx.stroke();
  }
  ctx.strokeStyle = '#fff6d2';
  ctx.beginPath();
  if (facing === 'left') { ctx.moveTo(local.x - 10, local.y - 24); ctx.lineTo(local.x - 28, local.y - 14); }
  else if (facing === 'right') { ctx.moveTo(local.x + 10, local.y - 24); ctx.lineTo(local.x + 28, local.y - 14); }
  else if (facing === 'up') { ctx.moveTo(local.x - 8, local.y - 34); ctx.lineTo(local.x + 8, local.y - 48); }
  else { ctx.moveTo(local.x - 8, local.y - 10); ctx.lineTo(local.x + 8, local.y + 2); }
  ctx.stroke();
  ctx.restore();
}
function drawSnow(time: number): void {
  if (reduced.matches) {
    for (let index = 0; index < 34; index++) rect(ctx, (index * 97) % VIEW_W, (index * 53) % VIEW_H, 2, 2, '#f4fbff');
    return;
  }
  for (const flake of snowfall) rect(ctx, flake.x, flake.y, flake.size, flake.size, flake.size > 2 ? '#f4fbff' : '#dfeef5');
}
function updateSnow(dt: number, time: number): void {
  if (reduced.matches) return;
  if (!snowfall.length) {
    for (let index = 0; index < 72; index++) snowfall.push({
      x: (index * 79 + 13) % VIEW_W, y: (index * 47 + 29) % VIEW_H,
      speed: 14 + (index % 5) * 7, drift: 6 + (index % 4) * 3, size: index % 6 === 0 ? 3 : 2,
    });
  }
  for (const flake of snowfall) {
    flake.y += flake.speed * dt;
    flake.x += Math.sin(time / 900 + flake.y / 90) * flake.drift * dt;
    if (flake.y > VIEW_H + 4) { flake.y = -4; flake.x = (flake.x + 137) % VIEW_W; }
    if (flake.x > VIEW_W + 4) flake.x = -4;
    if (flake.x < -4) flake.x = VIEW_W + 4;
  }
}
function drawBrazier(prop: InteriorProp, time: number): void {
  const cx = prop.x + prop.width / 2, cy = prop.y + 12;
  const glow = ctx.createRadialGradient(cx, cy, 3, cx, cy, 58);
  glow.addColorStop(0, '#f6c06a55');
  glow.addColorStop(.55, '#e8873c22');
  glow.addColorStop(1, '#e8873c00');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, 58, 0, Math.PI * 2); ctx.fill();
  const flicker = reduced.matches ? 0 : Math.floor(time / 120) % 3;
  rect(ctx, cx - 9, cy - 14, 18, 10, '#f2a24a');
  rect(ctx, cx - 6, cy - 18 + flicker, 12, 12, '#f8c766');
  rect(ctx, cx - 3, cy - 21 - flicker, 6, 10, '#fff2b0');
  rect(ctx, cx - 12, cy - 5, 24, 3, '#7b3a28');
}
function drawChest(chest: CaveChest, opened: boolean, time: number): void {
  const cx = chest.x, cy = chest.y;
  ctx.fillStyle = '#0b1a2266';
  ctx.beginPath(); ctx.ellipse(cx, cy + 6, 18, 5, 0, 0, Math.PI * 2); ctx.fill();
  if (opened) {
    rect(ctx, cx - 14, cy - 8, 28, 16, '#3f2c20');
    rect(ctx, cx - 12, cy - 6, 24, 12, '#241a14');
    rect(ctx, cx - 15, cy - 20, 30, 6, '#5a3f2b');
    rect(ctx, cx - 13, cy - 22, 26, 4, '#8a6238');
    rect(ctx, cx - 10, cy - 4, 20, 2, '#6b4a2e');
    if (!reduced.matches && time % 1600 < 380) rect(ctx, cx - 1, cy - 12, 2, 2, '#9fe8f4');
    return;
  }
  rect(ctx, cx - 14, cy - 10, 28, 18, '#5a3f2b');
  rect(ctx, cx - 12, cy - 8, 24, 14, '#8a6238');
  rect(ctx, cx - 15, cy - 18, 30, 9, '#6b4a2e');
  rect(ctx, cx - 13, cy - 20, 26, 5, '#a97948');
  rect(ctx, cx - 14, cy - 6, 28, 3, '#3c2a1e');
  rect(ctx, cx - 2, cy - 5, 5, 7, '#d8bd73');
  rect(ctx, cx + 1, cy - 3, 2, 3, '#4a382b');
  if (!reduced.matches) {
    const glint = Math.floor(time / 460) % 3;
    rect(ctx, cx + 11 + glint, cy - 19, 2, 2, '#bff3ff');
    rect(ctx, cx + 13, cy - 23 + glint, 1, 3, '#eafcff');
  }
}
function drawIcicles(time: number): void {
  if (!activeCave) return;
  for (const trap of activeCave.interior.icicles) {
    const cycle = (time + trap.phaseMs) % trap.periodMs;
    const warning = cycle > trap.periodMs - 760;
    const strike = cycle <= 240;
    rect(ctx, trap.x - 5, trap.y - 78, 10, 18, '#9ed3e3');
    rect(ctx, trap.x - 2, trap.y - 60, 4, 10, '#d6f8ff');
    if (warning) {
      const pulse = Math.floor(cycle / 110) % 2;
      rect(ctx, trap.x - 8, trap.y - 84 - pulse, 16, 2, '#8fe0ee');
      rect(ctx, trap.x - 2, trap.y - 88 - pulse, 4, 4, '#eafcff');
    }
    if (strike) {
      const sy = trap.y - 70 + (cycle / 240) * 70;
      rect(ctx, trap.x - 4, sy, 8, 16, '#c9eef7');
      rect(ctx, trap.x - 2, sy + 4, 4, 14, '#eafcff');
      rect(ctx, trap.x - 12, trap.y - 6, 24, 3, '#8fe0ee');
      rect(ctx, trap.x - 16, trap.y - 2, 32, 2, '#5d9caf');
    }
  }
  for (const burst of icicleBursts) {
    const fade = Math.max(0, (burst.until - time) / 340);
    ctx.save();
    ctx.globalAlpha = fade;
    for (let shard = 0; shard < 6; shard++) {
      const angle = shard * Math.PI / 3;
      rect(ctx, burst.x + Math.cos(angle) * 14 - 1, burst.y - 2 + Math.sin(angle) * 8, 3, 2, '#dff6fd');
    }
    ctx.restore();
  }
}
function drawCave(time: number): void {
  if (!activeCave) return;
  ctx.drawImage(caveSurface(activeCave), 0, 0);
  for (const prop of activeCave.interior.props) if (prop.kind === 'brazier') drawBrazier(prop, time);
  for (const chest of activeCave.interior.chests) drawChest(chest, loot.chests.includes(chest.id), time);
  drawIcicles(time);
  const exit = activeCave.interior.exit;
  if (!reduced.matches) {
    const pulse = Math.floor(time / 420) % 2;
    rect(ctx, exit.x - 14, exit.y - 26 - pulse, 28, 3, '#f4d69a');
    rect(ctx, exit.x - 3, exit.y - 32 - pulse, 6, 3, '#dff4ff');
  }
}
function drawCaveVignette(): void {
  const gradient = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, 84, VIEW_W / 2, VIEW_H / 2, 304);
  gradient.addColorStop(0, 'rgba(4,12,18,0)');
  gradient.addColorStop(.62, 'rgba(4,12,18,.18)');
  gradient.addColorStop(1, 'rgba(3,9,14,.62)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}
function drawCaveMotes(): void {
  if (reduced.matches) return;
  for (const mote of caveMotes) rect(ctx, mote.x, mote.y, mote.size, mote.size, mote.size > 1 ? '#dff8ff' : '#a9dbe8');
}
function drawFootprints(time: number): void {
  for (const print of footprints) {
    const fade = Math.max(0, 1 - (time - print.born) / 4600);
    ctx.save();
    ctx.globalAlpha = fade * .42;
    if (print.facing === 'left' || print.facing === 'right') {
      rect(ctx, print.x - 2, print.y - 3, 4, 2, '#6f8b99');
      rect(ctx, print.x + 2, print.y + 2, 4, 2, '#6f8b99');
    } else {
      rect(ctx, print.x - 3, print.y - 2, 2, 4, '#6f8b99');
      rect(ctx, print.x + 2, print.y + 2, 2, 4, '#6f8b99');
    }
    ctx.restore();
  }
}
function drawCaveEntranceGlow(time: number): void {
  for (const cave of ICE_CAVES) {
    if (cave.entrance.x < camera.x - 60 || cave.entrance.x > camera.x + VIEW_W + 60
      || cave.entrance.y < camera.y - 60 || cave.entrance.y > camera.y + VIEW_H + 40) continue;
    const pulse = reduced.matches ? 0 : Math.floor(time / 380) % 2;
    rect(ctx, cave.entrance.x - 4, cave.entrance.y - 34 - pulse, 8, 3, '#7fd8e8');
    rect(ctx, cave.entrance.x - 1, cave.entrance.y - 38 - pulse, 3, 3, '#dffbff');
  }
}
function drawScene(time: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Match the main world renderer: keep the shared 32px character and
  // appearance sheets crisp when they are upscaled for the mountain view.
  ctx.imageSmoothingEnabled = false;
  rect(ctx, 0, 0, VIEW_W, VIEW_H, mode === 'interior' ? '#2b211c' : mode === 'cave' ? '#0a151c' : '#c8dbe5');
  ctx.save();
  ctx.translate(-Math.round(camera.x), -Math.round(camera.y));
  if (mode === 'interior' && activeInterior) {
    ctx.drawImage(interiorSurface(activeInterior), 0, 0);
    drawFireplace(time);
    const door = activeInterior.exit;
    if (!reduced.matches) {
      const pulse = Math.floor(time / 420) % 2;
      rect(ctx, door.x - 12, door.y - 22 - pulse, 24, 3, '#f4d69a');
    }
  } else if (mode === 'cave' && activeCave) {
    drawCave(time);
  } else {
    drawExteriorChunks();
    drawFootprints(time);
    drawCaveEntranceGlow(time);
    if (!reduced.matches) {
      const pulse = Math.floor(time / 420) % 2;
      rect(ctx, SNOW_RETURN.x - 14, SNOW_RETURN.y - 30 - pulse, 28, 3, '#dff4ff');
      rect(ctx, SNOW_RETURN.x - 3, SNOW_RETURN.y - 38 - pulse, 6, 4, '#9fc9d8');
    }
    const site = nearestLandmark();
    if (site) {
      const pulse = reduced.matches ? 0 : Math.floor(time / 300) % 2;
      rect(ctx, site.position.x - 3, site.position.y - 54 + pulse, 6, 4, '#f0cf75');
      rect(ctx, site.position.x - 2, site.position.y - 59 + pulse, 4, 3, '#fff0b0');
    }
    const door = buildingAt(local.x, local.y);
    if (door?.enterable && !reduced.matches) {
      const pulse = Math.floor(time / 260) % 2;
      rect(ctx, door.door.x - 10, door.door.y - 26 - pulse, 20, 3, '#f4d69a');
    }
    drawMobs(time, false);
  }
  ctx.fillStyle = '#1b2f3866';
  ctx.beginPath(); ctx.ellipse(Math.round(local.x), Math.round(local.y + 8), 14, 5, 0, 0, Math.PI * 2); ctx.fill();
  const composed = playerAppearance ? appearanceSprites.sheet(playerAppearance) ?? undefined : undefined;
  drawActorSprite(ctx, playerSprite, playerImage, { position: local, facing, movementState: moving ? 'walking' : 'idle' },
    time, reduced.matches, 44, composed);
  if (mode === 'exterior') { drawMobs(time, true); drawStrike(time); }
  ctx.restore();
  if (mode === 'cave') {
    drawCaveVignette();
    drawCaveMotes();
  }
  if (time < hurtFlashUntil) rect(ctx, 0, 0, VIEW_W, VIEW_H, '#b93a2e16');
  if (mode === 'exterior') drawSnow(time);
}
function setFacingFromInput(x: number, y: number): void {
  if (Math.abs(x) > Math.abs(y)) facing = x > 0 ? 'right' : 'left';
  else if (y !== 0) facing = y > 0 ? 'down' : 'up';
}
function moveBy(x: number, y: number): boolean {
  let moved = false;
  const nx = local.x + x;
  if (walkable(nx, local.y)) { local.x = nx; moved = true; }
  const ny = local.y + y;
  if (walkable(local.x, ny)) { local.y = ny; moved = true; }
  return moved;
}
/** Click destinations are routed through ramps; manual input always cancels the route. */
function setMoveDestination(point: Position): void {
  movePath = mode === 'exterior' ? cliffRoute(local, point) : [{ ...point }];
  moveTarget = movePath.shift() ?? null;
}
function clearMove(): void { movePath = []; moveTarget = null; }

function pointerTarget(event: PointerEvent): void {
  if (stopped || event.button !== 0) return;
  canvas.focus({ preventScroll: true });
  const box = canvas.getBoundingClientRect();
  const point = {
    x: camera.x + (event.clientX - box.left) * VIEW_W / Math.max(1, box.width),
    y: camera.y + (event.clientY - box.top) * VIEW_H / Math.max(1, box.height),
  };
  if (mode === 'interior') {
    const exit = activeInterior?.exit;
    if (exit && distance(point, exit) < 34) { interact(); return; }
    setMoveDestination(point);
    return;
  }
  if (mode === 'cave' && activeCave) {
    const exit = activeCave.interior.exit;
    if (distance(point, exit) < 40) { setMoveDestination(exit); return; }
    const chest = activeCave.interior.chests.find(value => distance(point, value) < 44);
    if (chest) {
      if (distance(local, chest) <= 42) openChest(chest);
      else setMoveDestination({ x: chest.x, y: chest.y + 30 });
      return;
    }
    setMoveDestination(point);
    return;
  }
  const mob = mobAt(mobs, point, 30);
  if (mob) {
    if (distance(local, mob.position) <= PLAYER_STRIKE_RANGE) strike();
    else { attackTargetId = mob.id; setMoveDestination(mob.position); }
    return;
  }
  if (inReturnGate() || distance(point, SNOW_RETURN) < 46) { interact(); return; }
  const cave = caveAt(point.x, point.y);
  if (cave) {
    if (caveAt(local.x, local.y)?.id === cave.id) enterCave(cave);
    else setMoveDestination(cave.entrance);
    return;
  }
  const door = FROSTGATE_BUILDINGS.find(value => distance(point, value.door) < 42);
  if (door) { setMoveDestination(door.door); return; }
  const site = FROSTGATE_LANDMARKS
    .filter(value => distance(point, value.position) < 54)
    .sort((a, b) => distance(point, a.position) - distance(point, b.position))[0];
  setMoveDestination(site ? site.position : point);
}
/**
 * Cave danger is local and readable: braziers stop the cold, icicles telegraph
 * a warning and then strike, and the cold meter drains vigor only after it is
 * full. There is no hidden server state to desync.
 */
function stepCave(dt: number, time: number): void {
  if (!activeCave) return;
  const warm = caveBrazierWarmth(activeCave, local);
  if (warm) {
    cold = Math.max(0, cold - 20 * dt);
    health = Math.min(PLAYER_MAX_HP, health + 2.5 * dt);
  } else {
    cold = Math.min(100, cold + activeCave.interior.coldPerSecond * dt);
  }
  if (cold >= 100 && time - lastColdDamageAt > 1200) {
    lastColdDamageAt = time;
    takeDamage(6, 'FREEZING · FIND A BRAZIER');
    if (mode !== 'cave') return;
  }
  for (const trap of activeCave.interior.icicles) {
    const cycle = (time + trap.phaseMs) % trap.periodMs;
    const index = Math.floor((time + trap.phaseMs) / trap.periodMs);
    if (cycle > 240 || icicleHits.get(trap.id) === index) continue;
    if (distance(local, { x: trap.x, y: trap.y }) > trap.radius) continue;
    icicleHits.set(trap.id, index);
    icicleBursts.push({ x: trap.x, y: trap.y, until: time + 340 });
    takeDamage(trap.damage, 'ICICLES · KEEP MOVING');
    if (mode !== 'cave') return;
  }
  icicleBursts = icicleBursts.filter(burst => burst.until > time);
}
function updateFootprints(time: number): void {
  if (moving && mode === 'exterior' && time - lastFootprintAt > 170) {
    lastFootprintAt = time;
    const offset = facing === 'left' || facing === 'right' ? { x: 0, y: 7 } : { x: 7, y: 0 };
    footprints.push({ x: local.x + offset.x, y: local.y + offset.y, facing, born: time });
    if (footprints.length > 56) footprints.shift();
  }
  footprints = footprints.filter(print => time - print.born < 4600);
}
function updateCaveMotes(dt: number, time: number): void {
  if (reduced.matches) return;
  if (!caveMotes.length) {
    for (let index = 0; index < 46; index++) caveMotes.push({
      x: (index * 83 + 17) % VIEW_W, y: (index * 61 + 31) % VIEW_H,
      speed: 7 + (index % 4) * 4, drift: 4 + (index % 3) * 3, size: index % 5 === 0 ? 2 : 1,
    });
  }
  for (const mote of caveMotes) {
    mote.y += mote.speed * dt;
    mote.x += Math.sin(time / 1400 + mote.y / 120) * mote.drift * dt;
    if (mote.y > VIEW_H + 3) { mote.y = -3; mote.x = (mote.x + 149) % VIEW_W; }
    if (mote.x > VIEW_W + 3) mote.x = -3;
    if (mote.x < -3) mote.x = VIEW_W + 3;
  }
}

function frame(time: number): void {
  if (stopped) return;
  const dt = Math.min(.05, (time - lastFrame) / 1000); lastFrame = time;
  const k = keyboard.read(), t = touch.read();
  const input = normalizeInput(k.x + t.x, k.y + t.y, k.interact || t.interact);
  moving = false;
  if (input.x || input.y) { attackTargetId = null; clearMove(); }
  if (attackTargetId) {
    const target = mobs.find(mob => mob.id === attackTargetId && mob.mode !== 'dead');
    if (!target) { attackTargetId = null; clearMove(); }
    else {
      setMoveDestination(target.position);
      if (distance(local, target.position) <= PLAYER_STRIKE_RANGE) {
        strike(); attackTargetId = null; clearMove();
      }
    }
  }
  if (input.x || input.y) {
    setFacingFromInput(input.x, input.y);
    moving = moveBy(input.x * WALK_SPEED * dt, input.y * WALK_SPEED * dt);
  } else if (moveTarget) {
    const dx = moveTarget.x - local.x, dy = moveTarget.y - local.y, length = Math.hypot(dx, dy);
    if (length <= 4) { moveTarget = movePath.shift() ?? null; }
    else {
      setFacingFromInput(dx, dy);
      moving = moveBy(dx / length * WALK_SPEED * dt, dy / length * WALK_SPEED * dt);
    }
  }
  camera = cameraFor(local);
  if (mode === 'exterior') {
    const result = stepMobs(mobs, local, dt, time, walkable);
    if (result.damage) takeDamage(result.damage);
    if (result.respawned.length) mobRespawns += result.respawned.length;
    if (health < PLAYER_MAX_HP && time - lastHurtAt > PLAYER_REGEN_DELAY_MS) {
      health = Math.min(PLAYER_MAX_HP, health + PLAYER_REGEN_PER_SECOND * dt);
    }
  } else if (mode === 'cave') {
    stepCave(dt, time);
  }
  updateFootprints(time);
  if (input.interact) interact();
  if (toastUntil && time > toastUntil) { toast.hidden = true; toastUntil = 0; }
  if (mode === 'cave') updateCaveMotes(dt, time);
  else updateSnow(dt, time);
  updateHud();
  drawScene(time);
  requestAnimationFrame(frame);
}

actionButton.addEventListener('click', () => interact());
canvas.addEventListener('pointerdown', pointerTarget);
// No unrestricted teleport-out shortcuts: leave Frostgate by walking back to
// the gate. Browser navigation/reload must not bypass survival or reset state.
window.addEventListener('pagehide', () => { stopped = true; saveSession(); keyboard.destroy(); touch.destroy(); });

// Deterministic lab-style hook for browser regression coverage. It only moves
// the local visitor; it cannot change discoveries, server state or other plays.
(window as Window & { __frostgateTeleport?: (x: number, y: number) => void }).__frostgateTeleport = (x, y) => {
  if (stopped) return;
  mode = 'exterior'; activeInterior = null; exteriorReturn = null; activeDoor = null;
  activeCave = null; caveReturn = null; cold = 0; clearMove(); attackTargetId = null;
  local = { x, y }; camera = cameraFor(local); updateHud();
};
// Cave inspection hooks for the browser journey. They can only touch this
// browser's local expedition; no server, discovery or economy state is exposed.
const debugWindow = window as Window & {
  __frostgateMobs?: () => Array<Record<string, string | number | boolean>>;
  __frostgatePlaceMob?: (kind: MobKind, x: number, y: number) => string;
  __frostgateClearDebugMobs?: () => number;
  __frostgateStrike?: () => void;
  __frostgateEnterCave?: (id: string) => boolean;
  __frostgateCaveTeleport?: (x: number, y: number) => void;
  __frostgateCaveState?: () => Record<string, string | number | boolean | Array<Record<string, string | number | boolean>>>;
};
debugWindow.__frostgateMobs = () => mobs.map(mob => ({
  id: mob.id, kind: mob.kind, x: Math.round(mob.position.x), y: Math.round(mob.position.y),
  hp: Math.round(mob.hp), maxHp: mob.maxHp, mode: mob.mode, aggro: mob.aggro,
  moving: mob.moving, frame: Math.floor(performance.now() / 105) % MOB_WALK_FRAMES,
}));
debugWindow.__frostgatePlaceMob = (kind, x, y) => {
  const id = `debug-${kind}-${mobs.length}-${Math.floor(performance.now())}`;
  mobs.push(createMob({ id, kind, position: { x, y }, terrace: 'debug' }, performance.now()));
  updateHud();
  return id;
};
debugWindow.__frostgateClearDebugMobs = () => {
  const before = mobs.length;
  for (let index = mobs.length - 1; index >= 0; index--) if (mobs[index]!.id.startsWith('debug-')) mobs.splice(index, 1);
  updateHud();
  return before - mobs.length;
};
debugWindow.__frostgateStrike = () => strike();
debugWindow.__frostgateEnterCave = id => {
  const cave = ICE_CAVES.find(value => value.id === id);
  if (!cave) return false;
  if (mode !== 'exterior' || !caveAt(local.x, local.y)) {
    // Lab-only: step to the mouth first so the real entry path is exercised.
    local = { ...cave.entrance }; camera = cameraFor(local);
  }
  enterCave(cave);
  return mode === 'cave';
};
debugWindow.__frostgateCaveTeleport = (x, y) => {
  if (mode !== 'cave' || !activeCave) return;
  clearMove();
  local = { x, y }; camera = cameraFor(local); updateHud();
};
debugWindow.__frostgateCaveState = () => ({
  mode, cave: activeCave?.id ?? '', x: Math.round(local.x), y: Math.round(local.y),
  cold: Math.round(cold), warmth: activeCave ? caveBrazierWarmth(activeCave, local) : false,
  health: Math.ceil(health), loot: lootTotal(loot), chests: openedChests(loot), visited: visitedCaves(loot),
  chestsDetail: activeCave ? activeCave.interior.chests.map(chest => ({
    id: chest.id, x: chest.x, y: chest.y, opened: loot.chests.includes(chest.id),
  })) : [],
});

camera = cameraFor(local);
refreshLocalTrophies();
updateHud();
document.body.dataset.snowReady = '1';
canvas.dataset.snow = 'frostgate';
canvas.dataset.snowLandmarks = FROSTGATE_LANDMARKS.map(site => site.id).join(',');
if (!hasRevealedRegion('frostgate')) {
  window.setTimeout(() => {
    void showRegionReveal('frostgate').then(shown => {
      if (!shown) return;
      const unlocked = refreshLocalTrophies();
      if (unlocked.length) flash(`TROPHY UNLOCKED · ${unlocked.map(trophy => trophy.name).join(' + ')}`);
    });
  }, 560);
}
restoreSession();
requestAnimationFrame(frame);
