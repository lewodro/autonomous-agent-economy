import { CAMP_SITES, CORE_BOUNDS, EXPLORATION_SITES, MAP, MARKET_PROPS, OUTER_LOOP } from './map.js';
import { inDuskfallVerge } from './duskfall.js';
import { FROSTGATE_LANDMARKS } from './frostgate.js';
import { COLOSSEUM } from './colosseum.js';
import type { Position } from './model.js';

/** The journal and minimap share one discovery taxonomy. */
export type DiscoveryKind = 'cave' | 'ruin' | 'shrine' | 'pass' | 'camp';
export interface DiscoverySite {
  id: string; kind: DiscoveryKind; position: Position; label: string; hidden?: boolean;
  /** Riddle shown in the diary while a quiet sign is undiscovered. */
  hint?: string;
  /** Payoff text shown by the discovery toast once the sign is found. */
  discovery?: string;
  /** Venue sites share the journal but are not plotted on the main-world map. */
  venue?: 'snow';
}
export const DISCOVERY_SITES: DiscoverySite[] = [
  ...[...EXPLORATION_SITES, ...CAMP_SITES].map(site => ({
    id: site.id, kind: site.kind, position: { ...site.position }, label: site.label, hidden: (site as { hidden?: boolean }).hidden === true,
    hint: (site as { hint?: string }).hint, discovery: (site as { discovery?: string }).discovery,
  })),
  ...FROSTGATE_LANDMARKS.map(site => ({
    id: site.id, kind: site.kind, position: { ...site.position }, label: site.label, venue: 'snow' as const,
  })),
];
export const DISCOVERY_GROUPS: ReadonlyArray<{ kind: DiscoveryKind; label: string }> = [
  { kind: 'cave', label: 'CAVES' },
  { kind: 'ruin', label: 'RUINS' },
  { kind: 'shrine', label: 'SHRINES' },
  { kind: 'pass', label: 'PASSES' },
  { kind: 'camp', label: 'CAMPS' },
];
/**
 * Discovery state is deliberately per-browser. The world account API already
 * stores position and appearance, but not exploration history, so this uses the
 * same visitor-local mechanism as settings without inventing a second database.
 */
export const DISCOVERY_STORAGE_KEY = 'agent-world-discoveries-v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
/** Only known exploration ids survive a reload; edited or stale storage is ignored. */
export function parseDiscoveryList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(DISCOVERY_SITES.map(site => site.id));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !known.has(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}
export function loadDiscoveries(storage: StorageLike | null = browserStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DISCOVERY_STORAGE_KEY);
    return raw ? parseDiscoveryList(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}
export function saveDiscoveries(ids: Iterable<string>, storage: StorageLike | null = browserStorage()): string[] {
  const value = parseDiscoveryList([...ids]);
  try {
    storage?.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private browsing can reject storage writes. The in-memory list still works.
  }
  return value;
}
export interface DiscoveryEntry { id: string; label: string; discovered: boolean }
export interface DiscoveryGroup {
  kind: DiscoveryKind; label: string; total: number; discoveredCount: number;
  entries: DiscoveryEntry[];
}
/** Progress through the unmarked quiet signs, with the next riddle to follow. */
export function quietSigns(discovered: ReadonlySet<string>): { found: number; total: number; next?: DiscoverySite } {
  const quiet = DISCOVERY_SITES.filter(site => site.hidden);
  return {
    found: quiet.filter(site => discovered.has(site.id)).length,
    total: quiet.length,
    next: quiet.find(site => !discovered.has(site.id)),
  };
}
export function discoveryGroups(discovered: ReadonlySet<string>): DiscoveryGroup[] {
  return DISCOVERY_GROUPS.map(group => {
    // A hidden site is not spoiled by the journal: it joins its group's count
    // only after the visitor has actually found it.
    const sites = DISCOVERY_SITES.filter(site => site.kind === group.kind && (!site.hidden || discovered.has(site.id)));
    return {
      kind: group.kind, label: group.label, total: sites.length,
      discoveredCount: sites.filter(site => discovered.has(site.id)).length,
      entries: sites.map(site => ({ id: site.id, label: site.label, discovered: discovered.has(site.id) })),
    };
  });
}

/** Broad orientation only. Names are anchored to the existing map geography. */
export type RegionId = 'city' | 'frostline' | 'duskfall' | 'north' | 'south' | 'west' | 'east';
export const REGIONS: Record<RegionId, string> = {
  city: 'CITY CENTER', frostline: 'FROSTLINE PASS', north: 'NORTH OUTCROP',
  duskfall: 'DUSKFALL VERGE', south: 'SOUTH PERIMETER', west: 'WEST WOODS', east: 'EAST INDUSTRIAL',
};
/** The far northern pass gets its own badge before the old north outcrop. */
export const FROSTLINE_Y = -1600;
export function regionAt(position: Position): RegionId {
  const insideCore = position.x >= CORE_BOUNDS.minX && position.x <= CORE_BOUNDS.maxX
    && position.y >= CORE_BOUNDS.minY && position.y <= CORE_BOUNDS.maxY;
  if (insideCore) return 'city';
  if (position.y < FROSTLINE_Y) return 'frostline';
  if (inDuskfallVerge(position)) return 'duskfall';
  const overshoot: Array<[RegionId, number]> = [
    ['north', CORE_BOUNDS.minY - position.y],
    ['south', position.y - CORE_BOUNDS.maxY],
    ['west', CORE_BOUNDS.minX - position.x],
    ['east', position.x - CORE_BOUNDS.maxX],
  ];
  return overshoot.reduce((best, next) => next[1] > best[1] ? next : best)[0];
}
export function regionLabel(position: Position): string {
  return REGIONS[regionAt(position)];
}

/** Static minimap projection. The widget caches the terrain once and only
 * redraws this small marker layer, never the full chunked world surface. */
export const MINIMAP_WIDTH = 208;
export const MINIMAP_HEIGHT = 150;
export const MINIMAP_PADDING = 5;
export function minimapPoint(position: Position): { x: number; y: number } {
  const width = MINIMAP_WIDTH - MINIMAP_PADDING * 2;
  const height = MINIMAP_HEIGHT - MINIMAP_PADDING * 2;
  return {
    x: MINIMAP_PADDING + ((position.x - MAP.minX) / MAP.width) * width,
    y: MINIMAP_PADDING + ((position.y - MAP.minY) / MAP.height) * height,
  };
}
export interface MapMarker {
  id: string; label: string; kind: DiscoveryKind | 'city'; position: Position;
  /** Small label offset keeps dense city markers readable on the tiny map. */
  labelOffset?: readonly [number, number];
}
/** Major city destinations are public knowledge and always visible. */
export const CITY_MAP_MARKERS: ReadonlyArray<MapMarker> = [
  { id: 'plaza', label: '', kind: 'city', position: { ...MAP.spawn } },
  { id: 'arena-door', label: 'ARENA', kind: 'city', position: { x: 780, y: -540 }, labelOffset: [9, -2] },
  { id: 'compound-entrance', label: 'CMPD', kind: 'city', position: { x: -220, y: 994 }, labelOffset: [-10, 1] },
  { id: 'south-market', label: 'MKT', kind: 'city', position: { x: 681, y: 1292 }, labelOffset: [7, 3] },
  // The FIELD GUIDE sign is public knowledge: label it so new visitors can see
  // that the tutorial lives on the gold sign south of the plaza.
  { id: 'tutorial-sign', label: 'GUIDE', kind: 'city', position: { ...MARKET_PROPS.find(prop => prop.kind === 'sign')! }, labelOffset: [9, -2] },
  { id: 'archive', label: 'LAB', kind: 'city', position: { x: 560, y: 790 }, labelOffset: [-8, -1] },
  { id: 'agent-agency', label: 'AGY', kind: 'city', position: { x: 1568, y: 318 }, labelOffset: [1, -5] },
  { id: 'treasury-house', label: 'VLT', kind: 'city', position: { x: 1105, y: 1292 }, labelOffset: [8, 3] },
  { id: 'blockchain-house', label: 'BCH', kind: 'city', position: { x: 1302, y: 398 }, labelOffset: [9, 3] },
  { id: 'colosseum', label: 'COL', kind: 'city', position: { ...COLOSSEUM.center }, labelOffset: [9, 2] },
];
/** Outer landmarks appear only after the visitor has interacted with them. */
export function minimapMarkers(discovered: ReadonlySet<string>): MapMarker[] {
  return [
    ...CITY_MAP_MARKERS.map(marker => ({ ...marker, position: { ...marker.position } })),
    ...DISCOVERY_SITES.filter(site => discovered.has(site.id) && !site.venue)
      .map(site => ({ id: site.id, label: site.label.toUpperCase(), kind: site.kind, position: { ...site.position } })),
  ];
}
/** Only visitors close enough to matter are plotted; canonical agents never are. */
export function nearbyHumans(player: Position, humans: ReadonlyArray<Position>, radius = 760): Position[] {
  return humans.filter(human => Math.hypot(human.x - player.x, human.y - player.y) <= radius)
    .map(human => ({ x: human.x, y: human.y }));
}
/** Cached base geometry: boundary, city footprint, outer loop and connectors. */
export const MINIMAP_PATHS: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }> = [
  { x1: OUTER_LOOP.left, y1: OUTER_LOOP.top, x2: OUTER_LOOP.right, y2: OUTER_LOOP.top },
  { x1: OUTER_LOOP.left, y1: OUTER_LOOP.bottom, x2: OUTER_LOOP.right, y2: OUTER_LOOP.bottom },
  { x1: OUTER_LOOP.left, y1: OUTER_LOOP.top, x2: OUTER_LOOP.left, y2: OUTER_LOOP.bottom },
  { x1: OUTER_LOOP.right, y1: OUTER_LOOP.top, x2: OUTER_LOOP.right, y2: OUTER_LOOP.bottom },
];
const REMOTE_SITE_IDS = new Set([
  'shattered-ridge', 'rift-monolith', 'old-quarry', 'echo-cave', 'lantern-grove',
  'frostgate-pass', 'starfall-circle', 'ember-shrine', 'hollow-arch', 'duskfall-gate',
]);
function nearestLoopAnchor(position: Position): Position {
  // Clamp first so sites beyond a loop corner still connect to the nearest
  // edge instead of to an imaginary point on the loop's extension.
  const x = Math.max(OUTER_LOOP.left, Math.min(OUTER_LOOP.right, position.x));
  const y = Math.max(OUTER_LOOP.top, Math.min(OUTER_LOOP.bottom, position.y));
  const candidates: Position[] = [
    { x, y: OUTER_LOOP.top }, { x, y: OUTER_LOOP.bottom },
    { x: OUTER_LOOP.left, y }, { x: OUTER_LOOP.right, y },
  ];
  return candidates.sort((a, b) => Math.hypot(a.x - position.x, a.y - position.y) - Math.hypot(b.x - position.x, b.y - position.y))[0]!;
}
/** Remote spurs keep the widened loop readable once a district is discovered. */
export const MINIMAP_TRAILS: ReadonlyArray<{ from: Position; to: Position }> =
  EXPLORATION_SITES.filter(site => REMOTE_SITE_IDS.has(site.id))
    .map(site => ({ from: nearestLoopAnchor(site.position), to: { ...site.position } }));
export function isKnownDiscovery(id: string): boolean {
  return DISCOVERY_SITES.some(site => site.id === id);
}
