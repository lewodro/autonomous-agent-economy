/**
 * Frostgate mountain data. Pure geometry and content definitions shared by the
 * snow renderer and its unit tests; no DOM access lives here.
 *
 * The region reads as a climb: south (large y) is the gate, north (small y) is
 * the summit. Five authored terraces are separated by cliff faces that can only
 * be crossed through ramps and switchback corridors.
 */
import type { Position, Rect } from './model.js';
import type { DiscoveryKind } from './explore.js';

export const SNOW_WORLD = { width: 3600, height: 20000 } as const;
// Keep the gate spawn south of the first ridge's collision band. The ridge at
// y=19600 occupies 19572..19628 once the 12px body radius is included, so the
// old 19620 spawn started inside solid rock and every horizontal move failed.
export const SNOW_SPAWN: Position = { x: 1500, y: 19720 };
export const SNOW_RETURN: Position = { x: 1500, y: 19840 };
export const SNOW_RETURN_RADIUS = 58;
/** Mountain pace matches the green overworld's 150 px/s so walk times are real. */
export const SNOW_WALK_SPEED = 150;
export const SNOW_FOOT_RADIUS = 12;

export interface Terrace {
  id: string; elevation: number; name: string; minY: number; maxY: number;
  snow: string; shadow: string; stone: string; accent: string;
}
/** Ordered south-to-north. Elevation rises as you travel north. */
export const TERRACES: readonly Terrace[] = [
  { id: 'gate', elevation: 0, name: 'LOWER FROSTGATE', minY: 16800, maxY: 20000, snow: '#d7e6ee', shadow: '#b8cfdb', stone: '#5d7079', accent: '#a9c6d4' },
  { id: 'village', elevation: 1, name: 'FROSTGATE VILLAGE', minY: 11900, maxY: 16800, snow: '#d2e2eb', shadow: '#b3c9d6', stone: '#566973', accent: '#9fc3d1' },
  { id: 'trail', elevation: 2, name: 'MOUNTAIN TRAIL', minY: 7000, maxY: 11900, snow: '#c9dce6', shadow: '#a9c1cf', stone: '#4f626d', accent: '#93b8c8' },
  { id: 'snowfield', elevation: 3, name: 'UPPER SNOWFIELD', minY: 2100, maxY: 7000, snow: '#c1d6e1', shadow: '#9eb9c8', stone: '#485b66', accent: '#87aec0' },
  { id: 'summit', elevation: 4, name: 'SUMMIT OUTPOST', minY: 0, maxY: 2100, snow: '#b9d0dc', shadow: '#94b0c1', stone: '#41535e', accent: '#7ba4b8' },
];
export const ELEVATION_LEVELS = TERRACES.length;

export function terraceAt(y: number): Terrace {
  return TERRACES.find(terrace => y >= terrace.minY && y < terrace.maxY) ?? TERRACES[TERRACES.length - 1]!;
}
export function elevationAt(y: number): number { return terraceAt(y).elevation; }
export function regionAtElevation(y: number): string { return terraceAt(y).name; }

/** Ridges between terraces; each has one or two walkable crossings. The route
 * alternates west and east so the climb is a real switchback, not a straight
 * road. Every fourth ridge also opens a central stair at a biome boundary. */
export interface Cliff {
  y: number;
  corridors: ReadonlyArray<{ minX: number; maxX: number; kind: 'ramp' | 'stair' | 'bridge' | 'switchback' }>;
}
const RIDGE_STEP = 700;
export const CLIFFS: readonly Cliff[] = Array.from({ length: 28 }, (_, index) => {
  const y = 19600 - index * RIDGE_STEP;
  const west = index % 2 === 0;
  const side = west
    ? { minX: 430, maxX: 610, kind: 'ramp' as const }
    : { minX: 2990, maxX: 3170, kind: 'switchback' as const };
  const boundary = [4, 11, 18, 25].includes(index);
  return { y, corridors: boundary
    ? [side, { minX: 430, maxX: 610, kind: 'ramp' as const }, { minX: 1710, maxX: 1890, kind: 'stair' as const }]
    : [side] };
});
export const CLIMB_STEPS = CLIFFS.length;
export function climbAt(y: number): number { return CLIFFS.filter(cliff => y < cliff.y).length; }
const CLIFF_HALF_HEIGHT = 16;
function onCorridor(cliff: Cliff, x: number, radius: number): boolean {
  // The whole body, not just its centre, must fit inside the opening.
  return cliff.corridors.some(corridor => x >= corridor.minX + radius && x <= corridor.maxX - radius);
}
/** Cliff faces are solid except at their authored ramps, bridges and stairs. */
export function cliffBlocks(x: number, y: number, radius = SNOW_FOOT_RADIUS): boolean {
  return CLIFFS.some(cliff => y + radius > cliff.y - CLIFF_HALF_HEIGHT
    && y - radius < cliff.y + CLIFF_HALF_HEIGHT && !onCorridor(cliff, x, radius));
}
function blocksBody(x: number, y: number): boolean {
  return cliffBlocks(x, y) || SNOW_OBSTACLES.some(rect => x + SNOW_FOOT_RADIUS > rect.x
    && x - SNOW_FOOT_RADIUS < rect.x + rect.width && y + SNOW_FOOT_RADIUS > rect.y
    && y - SNOW_FOOT_RADIUS < rect.y + rect.height);
}
/** A crossing can have drifted snow or a pine on it; nudge the waypoint clear. */
function freePoint(point: Position): Position {
  if (!blocksBody(point.x, point.y)) return { ...point };
  for (let radius = 8; radius <= 96; radius += 8) {
    for (let step = 0; step < 8; step++) {
      const angle = step * Math.PI / 4;
      const candidate = { x: point.x + Math.cos(angle) * radius, y: point.y + Math.sin(angle) * radius };
      if (!blocksBody(candidate.x, candidate.y)) return candidate;
    }
  }
  return { ...point };
}
function segmentClear(a: Position, b: Position): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6));
  for (let step = 0; step <= steps; step++) {
    const x = a.x + (b.x - a.x) * step / steps, y = a.y + (b.y - a.y) * step / steps;
    if (blocksBody(x, y)) return false;
  }
  return true;
}
/** A short side-step around a pine or rock; cliffs are handled by the corridor route. */
function reachableLeg(from: Position, to: Position, depth = 0): Position[] {
  if (segmentClear(from, to) || depth >= 6) return [{ ...to }];
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1;
  for (const radius of [24, 48, 80]) {
    for (const sign of [1, -1]) {
      const detour = freePoint({
        x: (from.x + to.x) / 2 - dy / length * radius * sign,
        y: (from.y + to.y) / 2 + dx / length * radius * sign,
      });
      if (!blocksBody(detour.x, detour.y) && segmentClear(from, detour)) {
        return [detour, ...reachableLeg(detour, to, depth + 1)];
      }
    }
  }
  return [{ ...to }];
}
/**
 * Route a click-to-move request through the authored crossings instead of
 * driving into a cliff face. Crossings are ordered south-to-north, so each
 * waypoint pair is already one terrace away from every other ridge.
 */
export function cliffRoute(from: Position, to: Position): Position[] {
  const crossings = CLIFFS.filter(cliff => (from.y > cliff.y) !== (to.y > cliff.y));
  const raw: Position[] = [];
  let x = from.x, y = from.y;
  for (const cliff of crossings) {
    const corridor = cliff.corridors.reduce((best, candidate) =>
      Math.abs((candidate.minX + candidate.maxX) / 2 - x) < Math.abs((best.minX + best.maxX) / 2 - x) ? candidate : best);
    const crossingX = (corridor.minX + corridor.maxX) / 2;
    if (Math.abs(crossingX - x) > 1) raw.push({ x: crossingX, y: cliff.y + 150 });
    raw.push({ x: crossingX, y: cliff.y - 150 });
    x = crossingX; y = cliff.y - 150;
  }
  if (!crossings.length || Math.abs(to.x - x) > 1 || Math.abs(to.y - y) > 1) raw.push({ ...to });
  const path: Position[] = [];
  let previous = from;
  for (const rawWaypoint of raw) {
    const waypoint = freePoint(rawWaypoint);
    path.push(...reachableLeg(previous, waypoint));
    previous = path[path.length - 1] ?? waypoint;
  }
  return path;
}

/** The authored switchback trail. Rendered as packed snow and measured by the
 * browser tests to confirm the real end-to-end walking time. */
export const SNOW_TRAIL: readonly Position[] = (() => {
  const points: Position[] = [{ x: 1500, y: 19900 }];
  for (const cliff of CLIFFS) {
    const crossing = cliff.corridors[0]!;
    const x = (crossing.minX + crossing.maxX) / 2;
    points.push({ x, y: cliff.y + 170 }, { x, y: cliff.y - 170 });
  }
  points.push({ x: 1500, y: 620 });
  return points;
})();
export function trailLength(): number {
  let total = 0;
  for (let index = 1; index < SNOW_TRAIL.length; index++) {
    const a = SNOW_TRAIL[index - 1]!, b = SNOW_TRAIL[index]!;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

export interface FrostgateLandmark {
  id: string; label: string; position: Position; radius: number; note: string; kind: DiscoveryKind;
}
export const FROSTGATE_LANDMARKS: readonly FrostgateLandmark[] = [
  { id: 'frostgate-village', label: 'FROSTGATE VILLAGE', kind: 'camp', position: { x: 1500, y: 15050 }, radius: 92,
    note: 'A handful of lamplit roofs huddle below the cliff. Smoke rises from every chimney.' },
  { id: 'frozen-shrine', label: 'FROZEN SHRINE', kind: 'shrine', position: { x: 600, y: 10500 }, radius: 78,
    note: 'A rune-cut stone stands clear of the drift. Its offering bowl is filled with clear ice.' },
  { id: 'frozen-lake', label: 'FROZEN LAKE', kind: 'ruin', position: { x: 2900, y: 9400 }, radius: 82,
    note: 'The lake is frozen solid. Wind has carved long pale lines across its surface.' },
  { id: 'ice-bridge', label: 'ICE BRIDGE', kind: 'ruin', position: { x: 520, y: 6900 }, radius: 76,
    note: 'A narrow span of packed ice crosses the ravine. The wood beneath it is still sound.' },
  { id: 'high-pass', label: 'HIGH PASS', kind: 'pass', position: { x: 3000, y: 5300 }, radius: 80,
    note: 'A wind-cut notch between two stone walls. Beyond it the air is thin and very still.' },
  { id: 'frost-watchtower', label: 'OLD WATCHTOWER', kind: 'ruin', position: { x: 1500, y: 3500 }, radius: 80,
    note: 'The tower leans with the wind, but its upper window still watches the pass below.' },
  { id: 'summit-beacon', label: 'SUMMIT BEACON', kind: 'shrine', position: { x: 1500, y: 900 }, radius: 86,
    note: 'The beacon is cold. Its clean lens faces the whole mountain, and the sky feels close.' },
];

function spread(count: number, seed: number): Position[] {
  const points: Position[] = [];
  for (let index = 0; index < count; index++) {
    let value = (Math.imul(index + 1, 374761393) + Math.imul(seed, 668265263)) >>> 0;
    value = (value ^ (value >>> 13)) >>> 0; value = Math.imul(value, 1274126177) >>> 0;
    const unit = ((value ^ (value >>> 16)) >>> 0) / 4294967295;
    const band = Math.floor(unit * TERRACES.length);
    const terrace = TERRACES[Math.min(TERRACES.length - 1, band)]!;
    const along = (unit * 977 + index * 173) % 1;
    points.push({
      x: 160 + ((index * 613 + seed * 97) % (SNOW_WORLD.width - 320)),
      y: Math.round(terrace.minY + 80 + along * (terrace.maxY - terrace.minY - 160)),
    });
  }
  return points;
}
/** Authored vegetation and stone. Art and collision share these coordinates. */
export const SNOW_PINES: ReadonlyArray<{ x: number; y: number; scale: number }> = spread(240, 11).map((point, index) => ({
  x: point.x, y: point.y, scale: 0.7 + (index % 4) * 0.12,
}));
export const SNOW_ROCKS: ReadonlyArray<{ x: number; y: number; width: number; height: number }> = spread(180, 23).map(point => ({
  x: point.x, y: point.y, width: 30 + (point.x % 18), height: 12 + (point.y % 9),
}));
export const SNOW_SHRUBS: ReadonlyArray<{ x: number; y: number }> = spread(260, 37);
export const SNOW_ICE: ReadonlyArray<{ x: number; y: number; width: number; height: number }> = spread(140, 53).map(point => ({
  x: point.x, y: point.y, width: 34 + (point.x % 22), height: 10 + (point.y % 8),
}));
/** Small frozen ponds: scenic water, collision-free so paths stay readable. */
export const SNOW_PONDS: ReadonlyArray<{ x: number; y: number; width: number; height: number }> = spread(18, 67).map(point => ({
  x: point.x, y: point.y, width: 56 + (point.x % 26), height: 28 + (point.y % 14),
}));

export interface FrostgateBuilding {
  id: string; label: string; kind: 'house' | 'shop' | 'ruin';
  x: number; y: number; width: number; height: number;
  door: Position; interior?: string; enterable: boolean; note: string;
}
export const FROSTGATE_BUILDINGS: readonly FrostgateBuilding[] = [
  { id: 'frostgate-hall', label: 'HEARTH HALL', kind: 'house', x: 1250, y: 14920, width: 160, height: 112,
    door: { x: 1330, y: 15032 }, interior: 'hall', enterable: true, note: 'The village hearth burns through the long night.' },
  { id: 'hearth-cottage', label: 'EMBER COTTAGE', kind: 'house', x: 1080, y: 15120, width: 132, height: 100,
    door: { x: 1146, y: 15220 }, interior: 'cottage', enterable: true, note: 'A low roof and a warm little stove.' },
  { id: 'lantern-house', label: 'LANTERN HOUSE', kind: 'house', x: 1560, y: 15060, width: 134, height: 102,
    door: { x: 1627, y: 15162 }, interior: 'lantern', enterable: true, note: 'Shelves of oil and glass, always ready for a traveller.' },
  { id: 'winter-supply', label: 'WINTER SUPPLY', kind: 'shop', x: 1750, y: 14840, width: 144, height: 104,
    door: { x: 1822, y: 14944 }, interior: 'supply', enterable: true, note: 'Rope, wax, iron and dried herbs for the climb.' },
  { id: 'frost-traders', label: 'FROST TRADERS', kind: 'shop', x: 1900, y: 15040, width: 138, height: 100,
    door: { x: 1969, y: 15140 }, enterable: false, note: 'The shutters are down. A painted board lists winter goods.' },
  { id: 'watch-cabin', label: 'WATCH CABIN', kind: 'house', x: 2020, y: 3300, width: 134, height: 100,
    door: { x: 2087, y: 3400 }, interior: 'watch', enterable: true, note: 'A lonely bunk below the old watchtower.' },
  { id: 'abandoned-cabin', label: 'ABANDONED CABIN', kind: 'ruin', x: 470, y: 8800, width: 118, height: 90,
    door: { x: 529, y: 8890 }, enterable: false, note: 'The door hangs open. Snow has drifted across the floor.' },
];

/** Structures that stop walking. Cliff faces are handled separately. */
export const SNOW_OBSTACLES: readonly Rect[] = [
  ...FROSTGATE_BUILDINGS.map(building => ({ x: building.x, y: building.y, width: building.width, height: building.height })),
  ...SNOW_ROCKS,
  ...SNOW_PINES.map(pine => ({ x: pine.x - 6 * pine.scale, y: pine.y - 4 * pine.scale, width: 12 * pine.scale, height: 20 * pine.scale })),
  { x: 560, y: 10450, width: 80, height: 52 },   // frozen shrine stone
  { x: 1430, y: 3420, width: 100, height: 86 },  // old watchtower base
  { x: 1420, y: 840, width: 80, height: 80 },    // summit beacon plinth
];

export interface InteriorProp {
  kind: 'rug' | 'bed' | 'shelf' | 'table' | 'crate' | 'window' | 'lantern' | 'fireplace' | 'barrel' | 'sign' | 'counter' | 'stool' | 'plant'
    | 'icicle' | 'brazier' | 'crystal' | 'bones' | 'frozen-pool';
  x: number; y: number; width: number; height: number; solid?: boolean;
}
export interface Interior {
  id: string; label: string; width: number; height: number; kind?: 'building' | 'cave';
  entry: Position; exit: Position; exitRadius: number;
  floor: string; wall: string; trim: string; fireplace: boolean; props: readonly InteriorProp[];
}
const INTERIOR_W = 440, INTERIOR_H = 300;
const SHARED_PROPS: readonly InteriorProp[] = [
  { kind: 'window', x: 40, y: 36, width: 34, height: 26 },
  { kind: 'window', x: INTERIOR_W - 74, y: 36, width: 34, height: 26 },
  { kind: 'rug', x: 150, y: 150, width: 140, height: 74 },
  { kind: 'table', x: 200, y: 168, width: 44, height: 30, solid: true },
  { kind: 'crate', x: 56, y: 226, width: 28, height: 26, solid: true },
  { kind: 'lantern', x: 74, y: 92, width: 12, height: 18 },
  { kind: 'lantern', x: INTERIOR_W - 86, y: 92, width: 12, height: 18 },
];
export const INTERIORS: Readonly<Record<string, Interior>> = {
  hall: {
    id: 'hall', label: 'HEARTH HALL', width: INTERIOR_W, height: INTERIOR_H,
    entry: { x: 220, y: 248 }, exit: { x: 220, y: 254 }, exitRadius: 36,
    floor: '#6b4c35', wall: '#4a3529', trim: '#8d6b45', fireplace: true,
    props: [
      ...SHARED_PROPS,
      { kind: 'fireplace', x: 170, y: 34, width: 100, height: 74, solid: true },
      { kind: 'shelf', x: 24, y: 112, width: 66, height: 16, solid: true },
      { kind: 'shelf', x: INTERIOR_W - 90, y: 112, width: 66, height: 16, solid: true },
      { kind: 'stool', x: 178, y: 214, width: 18, height: 14, solid: true },
      { kind: 'stool', x: 246, y: 214, width: 18, height: 14, solid: true },
      { kind: 'plant', x: 384, y: 224, width: 22, height: 30 },
    ],
  },
  cottage: {
    id: 'cottage', label: 'EMBER COTTAGE', width: INTERIOR_W, height: INTERIOR_H,
    entry: { x: 220, y: 248 }, exit: { x: 220, y: 254 }, exitRadius: 36,
    floor: '#745138', wall: '#4d382b', trim: '#96734b', fireplace: true,
    props: [
      ...SHARED_PROPS,
      { kind: 'fireplace', x: 186, y: 36, width: 68, height: 68, solid: true },
      { kind: 'bed', x: 34, y: 132, width: 86, height: 60, solid: true },
      { kind: 'shelf', x: INTERIOR_W - 108, y: 120, width: 74, height: 16, solid: true },
      { kind: 'barrel', x: INTERIOR_W - 60, y: 232, width: 30, height: 34, solid: true },
    ],
  },
  lantern: {
    id: 'lantern', label: 'LANTERN HOUSE', width: INTERIOR_W, height: INTERIOR_H,
    entry: { x: 220, y: 248 }, exit: { x: 220, y: 254 }, exitRadius: 36,
    floor: '#6d5038', wall: '#47362b', trim: '#8f7449', fireplace: false,
    props: [
      ...SHARED_PROPS,
      { kind: 'shelf', x: 24, y: 108, width: 92, height: 16, solid: true },
      { kind: 'shelf', x: 24, y: 150, width: 92, height: 16, solid: true },
      { kind: 'shelf', x: INTERIOR_W - 116, y: 108, width: 92, height: 16, solid: true },
      { kind: 'bed', x: INTERIOR_W - 120, y: 184, width: 88, height: 58, solid: true },
      { kind: 'lantern', x: 130, y: 104, width: 12, height: 18 },
      { kind: 'lantern', x: 296, y: 104, width: 12, height: 18 },
    ],
  },
  supply: {
    id: 'supply', label: 'WINTER SUPPLY', width: INTERIOR_W, height: INTERIOR_H,
    entry: { x: 220, y: 248 }, exit: { x: 220, y: 254 }, exitRadius: 36,
    floor: '#5f4a36', wall: '#3f3228', trim: '#887149', fireplace: false,
    props: [
      ...SHARED_PROPS,
      { kind: 'counter', x: 130, y: 150, width: 180, height: 40, solid: true },
      { kind: 'sign', x: 168, y: 40, width: 104, height: 30 },
      { kind: 'crate', x: 42, y: 176, width: 34, height: 30, solid: true },
      { kind: 'crate', x: 366, y: 176, width: 34, height: 30, solid: true },
      { kind: 'barrel', x: 60, y: 226, width: 30, height: 34, solid: true },
      { kind: 'barrel', x: 350, y: 226, width: 30, height: 34, solid: true },
    ],
  },
  watch: {
    id: 'watch', label: 'WATCH CABIN', width: INTERIOR_W, height: INTERIOR_H,
    entry: { x: 220, y: 248 }, exit: { x: 220, y: 254 }, exitRadius: 36,
    floor: '#604b39', wall: '#3d332e', trim: '#7f6d53', fireplace: true,
    props: [
      ...SHARED_PROPS,
      { kind: 'fireplace', x: 190, y: 38, width: 60, height: 64, solid: true },
      { kind: 'bed', x: 34, y: 140, width: 84, height: 58, solid: true },
      { kind: 'shelf', x: INTERIOR_W - 106, y: 120, width: 72, height: 16, solid: true },
      { kind: 'crate', x: INTERIOR_W - 78, y: 226, width: 30, height: 28, solid: true },
    ],
  },
};

export interface LootDrop { item: string; label: string; amount: number }
export interface CaveChest {
  id: string; label: string; x: number; y: number;
  loot: readonly LootDrop[];
}
export interface IcicleTrap {
  id: string; x: number; y: number; radius: number;
  /** Full warning → drop → quiet cycle. */
  periodMs: number; phaseMs: number; damage: number;
}
export interface CaveInterior extends Interior {
  kind: 'cave';
  /** Vigor lost per second away from a brazier. */
  coldPerSecond: number;
  chests: readonly CaveChest[];
  icicles: readonly IcicleTrap[];
}
export interface IceCave {
  id: string; label: string; note: string;
  entrance: Position; entranceRadius: number;
  interior: CaveInterior;
}

const loot = (item: string, label: string, amount: number): LootDrop => ({ item, label, amount });

/**
 * Three hand-authored ice caves. They are deliberately browser-local
 * expeditions: chest loot is stored in Frostgate's own satchel and never mints
 * server economy items or touches wallet state. Each cave has a warm brazier,
 * falling-icicle traps and at least two caches, so exploring is risky but the
 * route back to warmth is always readable.
 */
export const CAVE_INTERIORS: Readonly<Record<string, CaveInterior>> = {
  'rime-hollow': {
    id: 'rime-hollow', label: 'RIME HOLLOW', kind: 'cave', width: 540, height: 380,
    entry: { x: 270, y: 338 }, exit: { x: 270, y: 344 }, exitRadius: 40,
    floor: '#294652', wall: '#152a33', trim: '#7fb8ca', fireplace: false, coldPerSecond: 5,
    props: [
      { kind: 'frozen-pool', x: 40, y: 250, width: 96, height: 50 },
      { kind: 'frozen-pool', x: 360, y: 256, width: 104, height: 52 },
      { kind: 'icicle', x: 96, y: 20, width: 10, height: 38 },
      { kind: 'icicle', x: 190, y: 20, width: 8, height: 46 },
      { kind: 'icicle', x: 330, y: 20, width: 12, height: 32 },
      { kind: 'icicle', x: 436, y: 20, width: 9, height: 42 },
      { kind: 'brazier', x: 250, y: 224, width: 28, height: 28, solid: true },
      { kind: 'crystal', x: 52, y: 118, width: 30, height: 38, solid: true },
      { kind: 'crystal', x: 458, y: 132, width: 30, height: 36, solid: true },
      { kind: 'bones', x: 112, y: 188, width: 34, height: 14 },
      { kind: 'bones', x: 410, y: 300, width: 28, height: 12 },
    ],
    chests: [
      { id: 'rime-cache', label: 'RIME CACHE', x: 92, y: 76, loot: [
        loot('crystal', 'RIME CRYSTAL', 2), loot('iron_ore', 'IRON ORE', 2), loot('health_potion', 'HEALING TONIC', 1),
      ] },
      { id: 'vein-cache', label: 'VEIN CACHE', x: 450, y: 76, loot: [
        loot('copper_ore', 'COPPER ORE', 3), loot('herb', 'FROST HERB', 2),
      ] },
    ],
    icicles: [
      { id: 'rime-1', x: 132, y: 146, radius: 34, periodMs: 5200, phaseMs: 0, damage: 9 },
      { id: 'rime-2', x: 402, y: 172, radius: 32, periodMs: 6100, phaseMs: 1800, damage: 9 },
      { id: 'rime-3', x: 270, y: 112, radius: 30, periodMs: 4700, phaseMs: 900, damage: 8 },
    ],
  },
  'glacier-maw': {
    id: 'glacier-maw', label: 'GLACIER MAW', kind: 'cave', width: 580, height: 400,
    entry: { x: 290, y: 358 }, exit: { x: 290, y: 364 }, exitRadius: 42,
    floor: '#24414e', wall: '#12252f', trim: '#8fc8d9', fireplace: false, coldPerSecond: 7,
    props: [
      { kind: 'frozen-pool', x: 210, y: 292, width: 160, height: 56 },
      { kind: 'icicle', x: 88, y: 20, width: 11, height: 44 },
      { kind: 'icicle', x: 170, y: 20, width: 9, height: 34 },
      { kind: 'icicle', x: 286, y: 20, width: 13, height: 52 },
      { kind: 'icicle', x: 402, y: 20, width: 9, height: 38 },
      { kind: 'icicle', x: 488, y: 20, width: 11, height: 46 },
      { kind: 'brazier', x: 168, y: 244, width: 28, height: 28, solid: true },
      { kind: 'brazier', x: 384, y: 244, width: 28, height: 28, solid: true },
      { kind: 'crystal', x: 54, y: 152, width: 30, height: 40, solid: true },
      { kind: 'crystal', x: 496, y: 152, width: 30, height: 40, solid: true },
      { kind: 'crystal', x: 146, y: 118, width: 26, height: 34, solid: true },
      { kind: 'crystal', x: 408, y: 118, width: 26, height: 34, solid: true },
      { kind: 'bones', x: 250, y: 176, width: 38, height: 14 },
      { kind: 'bones', x: 330, y: 214, width: 26, height: 12 },
    ],
    chests: [
      { id: 'maw-cache', label: 'MAW CACHE', x: 96, y: 86, loot: [
        loot('crystal', 'RIME CRYSTAL', 3), loot('herb', 'FROST HERB', 2),
      ] },
      { id: 'glacier-vault', label: 'GLACIER VAULT', x: 468, y: 86, loot: [
        loot('iron_shield', 'IRON SHIELD', 1), loot('iron_ore', 'IRON ORE', 3),
      ] },
      { id: 'deep-cache', label: 'DEEP CACHE', x: 280, y: 62, loot: [
        loot('frostblade', 'FROSTBLADE RELIC', 1), loot('health_potion', 'HEALING TONIC', 2),
      ] },
    ],
    icicles: [
      { id: 'maw-1', x: 120, y: 188, radius: 34, periodMs: 5400, phaseMs: 600, damage: 10 },
      { id: 'maw-2', x: 460, y: 188, radius: 34, periodMs: 6200, phaseMs: 2400, damage: 10 },
      { id: 'maw-3', x: 290, y: 206, radius: 32, periodMs: 4900, phaseMs: 0, damage: 9 },
      { id: 'maw-4', x: 198, y: 108, radius: 28, periodMs: 5800, phaseMs: 3100, damage: 9 },
      { id: 'maw-5', x: 382, y: 108, radius: 28, periodMs: 6500, phaseMs: 1400, damage: 9 },
    ],
  },
  'summit-fissure': {
    id: 'summit-fissure', label: 'SUMMIT FISSURE', kind: 'cave', width: 600, height: 420,
    entry: { x: 300, y: 378 }, exit: { x: 300, y: 384 }, exitRadius: 44,
    floor: '#203b48', wall: '#0f2029', trim: '#9ed3e3', fireplace: false, coldPerSecond: 9,
    props: [
      { kind: 'frozen-pool', x: 220, y: 300, width: 180, height: 62 },
      { kind: 'icicle', x: 72, y: 20, width: 12, height: 50 },
      { kind: 'icicle', x: 164, y: 20, width: 9, height: 36 },
      { kind: 'icicle', x: 266, y: 20, width: 14, height: 58 },
      { kind: 'icicle', x: 344, y: 20, width: 10, height: 40 },
      { kind: 'icicle', x: 448, y: 20, width: 12, height: 52 },
      { kind: 'icicle', x: 528, y: 20, width: 9, height: 34 },
      { kind: 'brazier', x: 196, y: 266, width: 28, height: 28, solid: true },
      { kind: 'brazier', x: 376, y: 266, width: 28, height: 28, solid: true },
      { kind: 'crystal', x: 58, y: 174, width: 32, height: 42, solid: true },
      { kind: 'crystal', x: 510, y: 174, width: 32, height: 42, solid: true },
      { kind: 'crystal', x: 160, y: 140, width: 26, height: 32, solid: true },
      { kind: 'crystal', x: 414, y: 140, width: 26, height: 32, solid: true },
      { kind: 'bones', x: 270, y: 206, width: 42, height: 16 },
      { kind: 'bones', x: 120, y: 250, width: 30, height: 12 },
      { kind: 'bones', x: 452, y: 246, width: 28, height: 12 },
    ],
    chests: [
      { id: 'fissure-cache', label: 'FISSURE CACHE', x: 104, y: 102, loot: [
        loot('crystal', 'RIME CRYSTAL', 4), loot('copper_ore', 'COPPER ORE', 3),
      ] },
      { id: 'summit-vault', label: 'SUMMIT VAULT', x: 472, y: 102, loot: [
        loot('light_armor', 'FROSTWOVEN CLOTH', 1), loot('health_potion', 'HEALING TONIC', 3),
      ] },
      { id: 'rime-reliquary', label: 'RIME RELIQUARY', x: 288, y: 68, loot: [
        loot('frostblade', 'FROSTBLADE RELIC', 1), loot('crystal', 'RIME CRYSTAL', 5), loot('iron_shield', 'IRON SHIELD', 1),
      ] },
    ],
    icicles: [
      { id: 'fissure-1', x: 112, y: 208, radius: 34, periodMs: 5000, phaseMs: 0, damage: 11 },
      { id: 'fissure-2', x: 488, y: 208, radius: 34, periodMs: 5600, phaseMs: 2200, damage: 11 },
      { id: 'fissure-3', x: 300, y: 230, radius: 32, periodMs: 4600, phaseMs: 800, damage: 10 },
      { id: 'fissure-4', x: 200, y: 118, radius: 28, periodMs: 6100, phaseMs: 3400, damage: 10 },
      { id: 'fissure-5', x: 400, y: 118, radius: 28, periodMs: 6800, phaseMs: 1200, damage: 10 },
      { id: 'fissure-6', x: 300, y: 148, radius: 30, periodMs: 5200, phaseMs: 2600, damage: 9 },
      { id: 'fissure-7', x: 148, y: 68, radius: 26, periodMs: 6400, phaseMs: 500, damage: 9 },
      { id: 'fissure-8', x: 452, y: 68, radius: 26, periodMs: 5900, phaseMs: 2000, damage: 9 },
    ],
  },
};

export const ICE_CAVES: readonly IceCave[] = [
  { id: 'rime-hollow', label: 'RIME HOLLOW', entrance: { x: 650, y: 11025 }, entranceRadius: 46,
    note: 'A low ice mouth breathes cold. Crystals glint somewhere below.',
    interior: CAVE_INTERIORS['rime-hollow']! },
  { id: 'glacier-maw', label: 'GLACIER MAW', entrance: { x: 2900, y: 6500 }, entranceRadius: 48,
    note: 'The glacier has split open. Warm light flickers far inside.',
    interior: CAVE_INTERIORS['glacier-maw']! },
  { id: 'summit-fissure', label: 'SUMMIT FISSURE', entrance: { x: 900, y: 1300 }, entranceRadius: 50,
    note: 'A blue crack in the summit rock. The air inside is older and colder.',
    interior: CAVE_INTERIORS['summit-fissure']! },
];

export function caveAt(x: number, y: number): IceCave | null {
  return ICE_CAVES.find(cave => Math.hypot(cave.entrance.x - x, cave.entrance.y - y) <= cave.entranceRadius) ?? null;
}
export function caveChestAt(cave: IceCave, x: number, y: number): CaveChest | null {
  return cave.interior.chests.find(chest => Math.hypot(chest.x - x, chest.y - y) <= 42) ?? null;
}
export function caveChestCount(): number {
  return ICE_CAVES.reduce((total, cave) => total + cave.interior.chests.length, 0);
}
export function caveLootTotal(cave: IceCave): number {
  return cave.interior.chests.reduce((total, chest) => total + chest.loot.reduce((sum, drop) => sum + drop.amount, 0), 0);
}

function layoutBlocks(interior: Interior, x: number, y: number, radius: number): boolean {
  if (x - radius < 16 || x + radius > interior.width - 16 || y - radius < 16 || y + radius > interior.height - 16) return true;
  return interior.props.some(prop => prop.solid && x + radius > prop.x && x - radius < prop.x + prop.width
    && y + radius > prop.y && y - radius < prop.y + prop.height);
}
export function interiorBlocks(interior: Interior, x: number, y: number, radius = SNOW_FOOT_RADIUS): boolean {
  return layoutBlocks(interior, x, y, radius);
}
const CHEST_HALF_WIDTH = 14, CHEST_HALF_HEIGHT = 10;
/** Cave walls, solid crystals and closed chests all stop the visitor. */
export function caveBlocks(cave: IceCave, x: number, y: number, radius = SNOW_FOOT_RADIUS): boolean {
  if (layoutBlocks(cave.interior, x, y, radius)) return true;
  return cave.interior.chests.some(chest => x + radius > chest.x - CHEST_HALF_WIDTH
    && x - radius < chest.x + CHEST_HALF_WIDTH && y + radius > chest.y - CHEST_HALF_HEIGHT
    && y - radius < chest.y + CHEST_HALF_HEIGHT);
}
export function buildingAt(x: number, y: number): FrostgateBuilding | null {
  return FROSTGATE_BUILDINGS.find(building => Math.hypot(building.door.x - x, building.door.y - y) <= 58) ?? null;
}
