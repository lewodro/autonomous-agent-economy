import type { Position, Rect } from './model.js';

/** Authored southern verge. Generated wilderness planting gives this space to the artist. */
export const DUSKFALL_VERGE: Rect = { x: -360, y: 2090, width: 1070, height: 760 };
export const DUSKFALL_PALETTE = {
  floor: '#293c3b', moss: '#425a50', violet: '#62617b', blue: '#45616a',
  stone: '#505d60', stoneLight: '#748079', shadow: '#17282c', amber: '#d9a66a',
} as const;

export type DuskfallPropKind =
  | 'moon-pine' | 'veil-tree' | 'root-tree' | 'fern' | 'violet-flowers'
  | 'mushrooms' | 'reeds' | 'fallen-log' | 'stump' | 'moss-rock'
  | 'ruined-arch' | 'broken-wall' | 'column' | 'monument' | 'stone-slab'
  | 'lantern' | 'camp' | 'crates' | 'barrel' | 'bridge' | 'bench';
export interface DuskfallProp extends Position { kind: DuskfallPropKind; variant?: number }
export interface DuskfallScene { id:string; title:string; center:Position; props:readonly DuskfallProp[] }

/** Each cluster tells a small story; the main road and quiet central lawn stay open. */
export const DUSKFALL_SCENES: readonly DuskfallScene[] = [
  { id: 'watchers-rest', title: 'Lantern rest', center: { x: -130, y: 2270 },
    props: [
      { x: -305, y: 2204, kind: 'veil-tree' }, { x: -275, y: 2280, kind: 'fern' },
      { x: -230, y: 2222, kind: 'camp' }, { x: -188, y: 2195, kind: 'crates' },
      { x: -155, y: 2215, kind: 'barrel' }, { x: -116, y: 2158, kind: 'lantern' },
      { x: -240, y: 2310, kind: 'violet-flowers' },
    ] },
  { id: 'mirror-pool', title: 'Mirror pool', center: { x: -20, y: 2530 },
    props: [
      { x: -290, y: 2430, kind: 'root-tree' }, { x: -250, y: 2510, kind: 'stump' },
      { x: -215, y: 2405, kind: 'reeds' }, { x: -50, y: 2430, kind: 'reeds' },
      { x: -52, y: 2522, kind: 'mushrooms' }, { x: -183, y: 2545, kind: 'fallen-log' },
      { x: -325, y: 2535, kind: 'moss-rock' },
    ] },
  { id: 'old-watch', title: 'Old watch', center: { x: 554, y: 2208 },
    props: [
      { x: 490, y: 2170, kind: 'broken-wall' }, { x: 615, y: 2160, kind: 'column' },
      { x: 644, y: 2270, kind: 'moon-pine' }, { x: 430, y: 2225, kind: 'lantern' },
      { x: 620, y: 2310, kind: 'fern' }, { x: 510, y: 2315, kind: 'mushrooms' },
      { x: 665, y: 2360, kind: 'stone-slab' },
    ] },
  { id: 'forgotten-garden', title: 'Forgotten garden', center: { x: 570, y: 2490 },
    props: [
      { x: 570, y: 2440, kind: 'ruined-arch' }, { x: 675, y: 2430, kind: 'veil-tree' },
      { x: 468, y: 2460, kind: 'stone-slab' }, { x: 470, y: 2520, kind: 'violet-flowers' },
      { x: 610, y: 2530, kind: 'violet-flowers' }, { x: 667, y: 2540, kind: 'mushrooms' },
      { x: 514, y: 2560, kind: 'bench' },
    ] },
  { id: 'sunken-oath', title: 'Sunken oath', center: { x: -130, y: 2680 },
    props: [
      { x: -180, y: 2660, kind: 'monument' }, { x: -280, y: 2715, kind: 'broken-wall' },
      { x: -70, y: 2750, kind: 'column' }, { x: -305, y: 2625, kind: 'moon-pine' },
      { x: -95, y: 2630, kind: 'mushrooms' }, { x: -230, y: 2790, kind: 'violet-flowers' },
      { x: -15, y: 2708, kind: 'moss-rock' },
    ] },
  { id: 'wardens-road', title: 'Warden road', center: { x: 300, y: 2400 },
    props: [
      { x: 220, y: 2150, kind: 'lantern' }, { x: 380, y: 2150, kind: 'lantern' },
      { x: 215, y: 2400, kind: 'lantern' }, { x: 385, y: 2400, kind: 'lantern' },
      { x: 160, y: 2500, kind: 'fern' }, { x: 430, y: 2570, kind: 'fern' },
      { x: 225, y: 2590, kind: 'moss-rock' }, { x: 378, y: 2588, kind: 'moss-rock' },
    ] },
];

export const DUSKFALL_PROPS: readonly DuskfallProp[] = DUSKFALL_SCENES.flatMap(scene => scene.props);
export const DUSKFALL_POND: Rect = { x: -239, y: 2389, width: 173, height: 100 };

/** Solid footprints match visible trunks, masonry and water. Low planting stays passable. */
export const DUSKFALL_OBSTACLES: readonly Rect[] = [
  DUSKFALL_POND,
  { x: -313, y: 2212, width: 16, height: 20 }, { x: -298, y: 2440, width: 20, height: 22 },
  { x: 637, y: 2278, width: 16, height: 20 }, { x: 668, y: 2440, width: 18, height: 24 },
  { x: -313, y: 2632, width: 18, height: 22 },
  { x: -252, y: 2208, width: 34, height: 24 }, { x: -195, y: 2642, width: 32, height: 36 },
  { x: 547, y: 2437, width: 16, height: 26 }, { x: 591, y: 2437, width: 16, height: 26 },
  { x: 482, y: 2169, width: 44, height: 16 }, { x: 607, y: 2150, width: 17, height: 27 },
  { x: -286, y: 2706, width: 45, height: 17 }, { x: -77, y: 2738, width: 17, height: 24 },
  // A real barred threshold, with masonry shoulders. The interaction point at y=2660 stays clear.
  { x: 176, y: 2684, width: 77, height: 28 }, { x: 347, y: 2684, width: 77, height: 28 },
  { x: 253, y: 2692, width: 94, height: 12 },
  { x: 176, y: 2712, width: 24, height: 116 }, { x: 400, y: 2712, width: 24, height: 116 },
  { x: 176, y: 2812, width: 248, height: 16 },
];

export function inDuskfallVerge(point: Position): boolean {
  return point.x >= DUSKFALL_VERGE.x && point.x < DUSKFALL_VERGE.x + DUSKFALL_VERGE.width
    && point.y >= DUSKFALL_VERGE.y && point.y < DUSKFALL_VERGE.y + DUSKFALL_VERGE.height;
}
