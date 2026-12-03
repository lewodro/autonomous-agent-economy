import type { Position, Rect } from './model.js';

/**
 * Hand-composed overworld scenery. These are destinations, not quests: every
 * scene is painted from original pixel-art helpers and has no reward surface.
 * Trails are ordinary path rectangles so the existing walkability, click-to-move
 * and decoration-exclusion rules keep working unchanged.
 */
export type ScenicKind = 'pond' | 'ruin' | 'bridge' | 'flowers' | 'camp' | 'monument' | 'rest' | 'garden' | 'glade';

export interface ScenicSite {
  id: string;
  label: string;
  prompt: string;
  kind: ScenicKind;
  position: Position;
  radius: number;
  description: string;
  discovery: string;
  /** The glade is a developer-only Easter egg; it stays off the journal and minimap. */
  hidden?: boolean;
}

export const SCENIC_SITES: ScenicSite[] = [
  {
    id: 'willow-pond', label: 'Willow pond', prompt: 'Rest by the willow pond', kind: 'pond',
    position: { x: -1500, y: 1210 }, radius: 82,
    description: 'Willows lean over a still pond. Reeds crowd the bank and a low wooden seat faces the water.',
    discovery: 'The water is clear enough to show old stonework beneath the surface, as if a wall once crossed here.',
  },
  {
    id: 'mossy-arch', label: 'Mossy arch', prompt: 'Inspect the mossy arch', kind: 'ruin',
    position: { x: 2200, y: -1300 }, radius: 78,
    description: 'A broken stone arch stands among the northern pines, its fallen lintel half swallowed by moss.',
    discovery: 'A shallow groove runs through the keystone, worn by a rope that once held a gate.',
  },
  {
    id: 'stone-bridge', label: 'Stone bridge', prompt: 'Cross the stone bridge', kind: 'bridge',
    position: { x: 3500, y: 900 }, radius: 78,
    description: 'A small stone bridge carries the eastern trail over a clear stream. Willow roots bind the banks.',
    discovery: 'The bridge is older than the road. Its cutwaters still turn the current aside after every storm.',
  },
  {
    id: 'pink-clearing', label: 'Pink clearing', prompt: 'Walk through the pink clearing', kind: 'flowers',
    position: { x: -1600, y: 1784 }, radius: 84,
    description: 'A soft clearing opens beneath flowering trees. Pink petals drift across moss and pale stones.',
    discovery: 'Someone planted the trees in a rough ring. A flat stone at the centre is worn smooth by sitting.',
  },
  {
    id: 'abandoned-camp', label: 'Abandoned camp', prompt: 'Search the abandoned camp', kind: 'camp',
    position: { x: -1866, y: -1462 }, radius: 82,
    description: 'A patched tent leans into the wind beside a cold fire ring. Supplies were left in a hurry.',
    discovery: 'A travel ledger lies open under a stone. The last entry is a survey note, not a farewell.',
  },
  {
    id: 'ancient-monument', label: 'Ancient monument', prompt: 'Read the ancient monument', kind: 'monument',
    position: { x: 3500, y: -1452 }, radius: 82,
    description: 'A weathered obelisk rises from a stepped base in the far north-east. Flowers gather at its foot.',
    discovery: 'The runes are too worn to read, but the carved circle at the top still holds rainwater.',
  },
  {
    id: 'roadside-rest', label: 'Roadside rest', prompt: 'Rest at the roadside stop', kind: 'rest',
    position: { x: -880, y: 2320 }, radius: 74,
    description: 'A quiet bench and lantern sit beside the outer trail, sheltered by a low stone cairn.',
    discovery: 'A small tin cup hangs from the lantern hook. The wick is trimmed and ready for the next traveller.',
  },
  {
    id: 'forest-garden', label: 'Forest garden', prompt: 'Explore the forest garden', kind: 'garden',
    position: { x: 2406, y: 2222 }, radius: 84,
    description: 'An old garden survives in the southern woods: a mossy bench, stone planters and a ring of ferns.',
    discovery: 'The planting is still deliberate. Someone tends the ferns even though the path is nearly gone.',
  },
  {
    id: 'survey-glade', label: 'Quiet glade', prompt: 'Look closer at the glade', kind: 'glade',
    position: { x: 3600, y: 2280 }, radius: 70, hidden: true,
    description: 'A concealed glade closes around a small survey marker and a ring of late flowers.',
    discovery: 'The marker is stamped SURVEY 7. A warm little shape is watching from the moss.',
  },
];

export const SCENIC_SITE_BY_ID: Readonly<Record<string, ScenicSite>> = Object.freeze(
  Object.fromEntries(SCENIC_SITES.map(site => [site.id, site])),
);

/** Trails are 56px roads except the concealed 40px glade approach. */
export const SCENIC_TRAILS: Array<Rect & { color?: string; surface?: 'clearing' }> = [
  // Willow pond, west of the loop.
  { x: -1528, y: 1122, width: 396, height: 56, color: '#6f6657' },
  { x: -1596, y: 1096, width: 192, height: 108, color: '#6b6354', surface: 'clearing' },
  // Mossy arch, north of the loop.
  { x: 2172, y: -1328, width: 56, height: 476, color: '#6f6657' },
  { x: 2104, y: -1372, width: 192, height: 120, color: '#6b6354', surface: 'clearing' },
  // Stone bridge, east of the loop.
  { x: 2932, y: 872, width: 596, height: 56, color: '#6f6657' },
  { x: 3428, y: 840, width: 160, height: 120, color: '#6b6354', surface: 'clearing' },
  // Pink clearing, south-west of the loop.
  { x: -1628, y: 1722, width: 496, height: 56, color: '#6f6657' },
  { x: -1696, y: 1686, width: 192, height: 128, color: '#6b6354', surface: 'clearing' },
  // Abandoned camp, north of the starfall trail.
  { x: -1928, y: -1460, width: 56, height: 872, color: '#665f52' },
  { x: -1988, y: -1552, width: 176, height: 120, color: '#665f52', surface: 'clearing' },
  // A short, quiet connector ties the camp trail to the starfall path.
  { x: -1908, y: -610, width: 88, height: 40, color: '#5f5c4e' },
  // Ancient monument, north-east of the loop.
  { x: 2932, y: -728, width: 596, height: 56, color: '#6f6657' },
  { x: 3472, y: -1500, width: 56, height: 800, color: '#6f6657' },
  { x: 3412, y: -1564, width: 176, height: 128, color: '#6b6354', surface: 'clearing' },
  // Roadside rest, south of the loop.
  { x: -928, y: 1972, width: 56, height: 356, color: '#6f6657' },
  { x: -984, y: 2264, width: 168, height: 100, color: '#6b6354', surface: 'clearing' },
  // Forest garden, south of the loop.
  { x: 2372, y: 1972, width: 56, height: 256, color: '#6f6657' },
  { x: 2328, y: 2168, width: 176, height: 120, color: '#6b6354', surface: 'clearing' },
  // The concealed glade approach: narrower, darker and unlabelled.
  { x: 3118, y: 1732, width: 500, height: 40, color: '#5d5a4c' },
  { x: 3578, y: 1732, width: 40, height: 600, color: '#5d5a4c' },
  { x: 3532, y: 2264, width: 136, height: 96, color: '#5f5a4b', surface: 'clearing' },
];

/** Rectangular clearings stop generated trees, rocks and flowers covering the art. */
export const SCENIC_CLEARINGS: Rect[] = [
  { x: -1664, y: 998, width: 328, height: 288 },
  { x: 2076, y: -1424, width: 248, height: 240 },
  { x: 3396, y: 812, width: 232, height: 224 },
  { x: -1704, y: 1638, width: 264, height: 224 },
  { x: -2024, y: -1604, width: 248, height: 224 },
  { x: 3376, y: -1604, width: 248, height: 224 },
  { x: -1024, y: 2224, width: 224, height: 188 },
  { x: 2296, y: 2116, width: 224, height: 188 },
  { x: 3496, y: 2196, width: 224, height: 188 },
];

export function inScenicClearing(point: Position, pad = 0): boolean {
  return SCENIC_CLEARINGS.some(rect =>
    point.x + pad > rect.x && point.x - pad < rect.x + rect.width
    && point.y + pad > rect.y && point.y - pad < rect.y + rect.height);
}

/**
 * Solid scenery footprints. Water, masonry, trunks and tent walls block; low
 * flowers, reeds and paths do not. Interaction points sit clear of every box.
 */
export const SCENIC_OBSTACLES: Rect[] = [
  // Willow pond and its two trunks.
  { x: -1560, y: 1112, width: 120, height: 76 },
  { x: -1608, y: 1092, width: 16, height: 34 },
  { x: -1412, y: 1084, width: 16, height: 32 },
  // Mossy arch pillars and fallen lintel.
  { x: 2170, y: -1322, width: 18, height: 46 },
  { x: 2244, y: -1322, width: 18, height: 46 },
  { x: 2214, y: -1276, width: 44, height: 14 },
  // Bridge rails leave the centre walkable.
  { x: 3444, y: 856, width: 118, height: 10 },
  { x: 3444, y: 936, width: 118, height: 10 },
  // Pink clearing: flowering trunks and sitting stone.
  { x: -1662, y: 1692, width: 16, height: 32 },
  { x: -1508, y: 1688, width: 16, height: 32 },
  { x: -1608, y: 1748, width: 28, height: 16 },
  // Abandoned camp tent, crate and cold fire ring.
  { x: -1948, y: -1536, width: 52, height: 38 },
  { x: -1868, y: -1518, width: 20, height: 18 },
  { x: -1908, y: -1466, width: 22, height: 14 },
  // Ancient monument base and two broken pillars.
  { x: 3464, y: -1524, width: 64, height: 34 },
  { x: 3408, y: -1510, width: 14, height: 36 },
  { x: 3566, y: -1492, width: 14, height: 28 },
  // Roadside rest bench, cairn and lantern post.
  { x: -936, y: 2288, width: 40, height: 14 },
  { x: -964, y: 2260, width: 22, height: 18 },
  { x: -862, y: 2268, width: 10, height: 28 },
  // Forest garden bench, planters and standing stone.
  { x: 2350, y: 2196, width: 42, height: 14 },
  { x: 2422, y: 2168, width: 34, height: 20 },
  { x: 2456, y: 2216, width: 18, height: 30 },
  // Concealed glade survey marker.
  { x: 3596, y: 2236, width: 14, height: 24 },
];

/** Metadata for the reusable asset library; also keeps regional intent explicit. */
export const SCENIC_ASSET_LIBRARY: ReadonlyArray<{ id: string; region: 'north' | 'south' | 'west' | 'east'; use: string }> = [
  { id: 'willow', region: 'west', use: 'water-side drooping canopy' },
  { id: 'flowering-tree', region: 'south', use: 'pink blossom canopy' },
  { id: 'fern', region: 'north', use: 'shaded forest floor' },
  { id: 'mossy-rock', region: 'north', use: 'weathered stone with moss cap' },
  { id: 'fallen-log', region: 'west', use: 'old timber with roots' },
  { id: 'mushroom-cluster', region: 'north', use: 'damp woodland detail' },
  { id: 'wildflowers', region: 'south', use: 'composed colour drifts' },
  { id: 'stone-bench', region: 'south', use: 'public resting place' },
  { id: 'lantern', region: 'east', use: 'warm roadside light' },
  { id: 'ancient-pillar', region: 'east', use: 'weathered monument masonry' },
  { id: 'broken-wall', region: 'west', use: 'overgrown ruin footing' },
  { id: 'wooden-bridge', region: 'east', use: 'stream crossing' },
  { id: 'old-cart', region: 'west', use: 'abandoned story detail' },
  { id: 'weathered-sign', region: 'south', use: 'trail wayfinding' },
  { id: 'tent', region: 'north', use: 'abandoned campsite shelter' },
  { id: 'reeds', region: 'west', use: 'pond and stream edges' },
];
