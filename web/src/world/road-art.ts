import type { Rect } from './model.js';

export interface RoadPath extends Rect { color?: string }

/** Deterministic 0..1 hash in world space; roads never shimmer between visits. */
function hash(x: number, y: number, seed = 0): number {
  let value = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 1597334677)) >>> 0;
  value = (value ^ (value >>> 13)) >>> 0;
  value = Math.imul(value, 1274126177) >>> 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}
function shift(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((value >> 16) & 255) + amount));
  const g = Math.max(0, Math.min(255, ((value >> 8) & 255) + amount));
  const b = Math.max(0, Math.min(255, (value & 255) + amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}
function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
const isPlaza = (path: RoadPath, plaza: Rect): boolean =>
  path.x === plaza.x && path.y === plaza.y && path.width === plaza.width && path.height === plaza.height;
const isTrail = (path: RoadPath): boolean => path.width <= 60 || path.height <= 60;

/**
 * Adds a worn surface to every authored road. The pass is static and
 * deterministic, and it never changes collision: only the painted texture.
 */
export function paintRoadTexture(c: CanvasRenderingContext2D, path: RoadPath, index: number, plaza: Rect): void {
  if (isPlaza(path, plaza) || path.width < 16 || path.height < 16) return;
  const base = path.color || '#6b6150';
  const trail = isTrail(path);
  const horizontal = path.width >= path.height;
  const length = horizontal ? path.width : path.height;
  const span = horizontal ? path.height : path.width;
  const start = horizontal ? path.x : path.y;
  const cross = horizontal ? path.y : path.x;

  // Wheel ruts and a lighter centre only on maintained roads. Trails keep a
  // single soft footline so they read as wilderness rather than pavement.
  if (!trail) {
    const rut = shift(base, -10);
    const centre = shift(base, 5);
    for (let step = start + 8; step < start + length - 8; step += 22) {
      const jitter = Math.round(hash(step, cross, index) * 3);
      if (horizontal) {
        c.fillStyle = rut;
        c.fillRect(step, path.y + 17 + jitter, Math.min(9, start + length - step), 2);
        c.fillRect(step + 4, path.y + path.height - 20 - jitter, Math.min(9, start + length - step - 4), 2);
        c.fillStyle = centre;
        c.fillRect(step + 2, path.y + Math.floor(path.height / 2), Math.min(7, start + length - step - 2), 1);
      } else {
        c.fillStyle = rut;
        c.fillRect(path.x + 17 + jitter, step, 2, Math.min(9, start + length - step));
        c.fillRect(path.x + path.width - 20 - jitter, step + 4, 2, Math.min(9, start + length - step - 4));
        c.fillStyle = centre;
        c.fillRect(path.x + Math.floor(path.width / 2), step + 2, 1, Math.min(7, start + length - step - 2));
      }
    }
  } else {
    c.fillStyle = shift(base, 7);
    for (let step = start + 12; step < start + length - 12; step += 26) {
      const jitter = Math.round((hash(step, cross, index + 4) - 0.5) * 8);
      if (horizontal) c.fillRect(step, path.y + Math.floor(path.height / 2) + jitter, 6, 1);
      else c.fillRect(path.x + Math.floor(path.width / 2) + jitter, step, 1, 6);
    }
  }

  // Pebbles, repaired stones and tiny cracks. These sit inside the path so they
  // never draw over grass or create a second visual edge.
  const light = shift(base, 13);
  const dark = shift(base, -14);
  const step = trail ? 25 : 17;
  for (let along = start + 5; along < start + length - 5; along += step) {
    const seed = hash(along, cross, index + 9);
    const offset = 5 + Math.floor(seed * Math.max(1, span - 10));
    const size = seed > 0.86 ? 4 : seed > 0.4 ? 2 : 1;
    if (horizontal) {
      c.fillStyle = seed > 0.5 ? light : dark;
      c.fillRect(along, path.y + offset, size + 1, size);
      if (seed > 0.9) c.fillRect(along + 3, path.y + offset + 2, 3, 1);
    } else {
      c.fillStyle = seed > 0.5 ? light : dark;
      c.fillRect(path.x + offset, along, size, size + 1);
      if (seed > 0.9) c.fillRect(path.x + offset + 2, along + 3, 1, 3);
    }
  }

  // A soft dither along both shoulders: moss and grass reclaim narrow trails,
  // while maintained roads keep a thin gravel lip.
  const fringe = trail ? '#3d573d' : shift(base, -5);
  const fringeLight = trail ? '#4c6844' : shift(base, 8);
  for (let along = start + 2; along < start + length - 2; along += 9) {
    const seed = hash(along, cross, index + 17);
    if (seed < 0.38) continue;
    const depth = 2 + Math.floor(seed * (trail ? 4 : 3));
    if (horizontal) {
      c.fillStyle = seed > 0.72 ? fringeLight : fringe;
      c.fillRect(along, path.y + 1, Math.min(5, start + length - along), depth);
      c.fillRect(along + 2, path.y + path.height - 1 - depth, Math.min(4, start + length - along - 2), depth);
    } else {
      c.fillStyle = seed > 0.72 ? fringeLight : fringe;
      c.fillRect(path.x + 1, along, depth, Math.min(5, start + length - along));
      c.fillRect(path.x + path.width - 1 - depth, along + 2, depth, Math.min(4, start + length - along - 2));
    }
  }
}

/**
 * Replaces the old uniform outline with segmented stone edging. Exposed edges
 * get alternating blocks, while shared edges (the middle of a junction) stay
 * clean because the neighbour already owns that seam.
 */
export function paintRoadEdges(c: CanvasRenderingContext2D, paths: ReadonlyArray<RoadPath>, plaza: Rect): void {
  const onPath = (x: number, y: number): boolean => paths.some(path =>
    x >= path.x && x < path.x + path.width && y >= path.y && y < path.y + path.height);
  const edgeStep = 6;
  for (const path of paths) {
    if (isPlaza(path, plaza)) continue;
    const trail = isTrail(path);
    const light = trail ? '#766d59' : '#8b7d63';
    const mid = trail ? '#615a4b' : '#726653';
    const dark = trail ? '#454237' : '#4c463c';
    for (let x = path.x; x < path.x + path.width; x += edgeStep) {
      const width = Math.min(edgeStep, path.x + path.width - x);
      if (!onPath(x + 2, path.y - 2)) {
        const tone = hash(x, path.y, 31);
        c.fillStyle = tone > 0.66 ? light : mid;
        c.fillRect(x, path.y, width, 3);
        if (!trail) c.fillStyle = dark, c.fillRect(x, path.y + 3, width, 1);
      }
      if (!onPath(x + 2, path.y + path.height + 1)) {
        const tone = hash(x, path.y + path.height, 47);
        c.fillStyle = tone > 0.5 ? dark : mid;
        c.fillRect(x, path.y + path.height - 4, width, 4);
        if (!trail) c.fillStyle = shift(light, -16), c.fillRect(x, path.y + path.height - 1, width, 1);
      }
    }
    for (let y = path.y; y < path.y + path.height; y += edgeStep) {
      const height = Math.min(edgeStep, path.y + path.height - y);
      if (!onPath(path.x - 2, y + 2)) {
        const tone = hash(path.x, y, 59);
        c.fillStyle = tone > 0.6 ? light : mid;
        c.fillRect(path.x, y, 3, height);
        if (!trail) c.fillStyle = dark, c.fillRect(path.x + 3, y, 1, height);
      }
      if (!onPath(path.x + path.width + 1, y + 2)) {
        const tone = hash(path.x + path.width, y, 71);
        c.fillStyle = tone > 0.5 ? dark : mid;
        c.fillRect(path.x + path.width - 4, y, 4, height);
        if (!trail) c.fillStyle = shift(light, -16), c.fillRect(path.x + path.width - 1, y, 1, height);
      }
    }
    // Wilderness trails grow little grass tufts into the edge blocks.
    if (trail) {
      for (let x = path.x + 4; x < path.x + path.width - 4; x += 13) {
        const seed = hash(x, path.y, 83);
        if (seed < 0.55) continue;
        c.fillStyle = seed > 0.8 ? '#5d7a4c' : '#48623f';
        c.fillRect(x, path.y + 1, 2, 3);
        c.fillRect(x + 2, path.y + path.height - 3, 2, 2);
      }
    }
  }
}

/**
 * Worn stone fans at the plaza mouths. They fade from cobble to gravel over
 * roughly 60px, so the plaza never meets raw dirt with a hard seam.
 */
export function paintRoadThresholds(c: CanvasRenderingContext2D, plaza: Rect): void {
  const right = plaza.x + plaza.width, bottom = plaza.y + plaza.height;
  const fan = (x: number, y: number, width: number, height: number, horizontal: boolean): void => {
    for (let step = 0; step < (horizontal ? width : height); step += 6) {
      const fade = 1 - step / Math.max(1, horizontal ? width : height);
      if (hash(step, x + y, 97) > fade * 1.15) continue;
      c.fillStyle = fade > 0.6 ? '#7d7260' : fade > 0.3 ? '#756a58' : '#6d6252';
      if (horizontal) c.fillRect(x + step, y + (step % 12 === 0 ? 1 : 3), 5, height - 5);
      else c.fillRect(x + (step % 12 === 0 ? 1 : 3), y + step, width - 5, 5);
    }
  };
  fan(right, 420, 64, 84, true);
  fan(plaza.x - 56, 420, 56, 84, true);
  fan(520, plaza.y - 54, 112, 54, false);
  fan(392, bottom, 364, 58, false);
}

export const ROAD_JUNCTION_CAPS: ReadonlyArray<{ x: number; y: number; size: number }> = [
  { x: 576, y: -880, size: 76 }, { x: -1160, y: 460, size: 76 },
  { x: 1250, y: 2000, size: 76 }, { x: 2960, y: 900, size: 76 },
  // New scenic and institutional junctions use a quieter gravel cap.
  { x: 1302, y: 420, size: 58 }, { x: 2200, y: -880, size: 54 },
  { x: 2932, y: 900, size: 54 }, { x: -1160, y: 1150, size: 54 },
  { x: -1160, y: 1750, size: 54 }, { x: -900, y: 2000, size: 54 },
  { x: 2400, y: 2000, size: 54 }, { x: 2960, y: -700, size: 54 },
];

export function paintRoadJunctionCaps(c: CanvasRenderingContext2D, plaza: Rect): void {
  for (const cap of ROAD_JUNCTION_CAPS) {
    if (overlaps({ x: cap.x - cap.size / 2, y: cap.y - cap.size / 2, width: cap.size, height: cap.size }, plaza)) continue;
    c.fillStyle = '#7c6f58';
    c.fillRect(cap.x - cap.size / 2, cap.y - cap.size / 2, cap.size, cap.size);
    c.fillStyle = '#897b62';
    c.fillRect(cap.x - cap.size / 2 + 7, cap.y - cap.size / 2 + 7, cap.size - 14, cap.size - 14);
    // A few stones break the square cap into a hand-laid crossing.
    for (let index = 0; index < 7; index++) {
      const seed = hash(cap.x + index, cap.y, 113);
      const px = cap.x - cap.size / 2 + 9 + Math.floor(seed * (cap.size - 22));
      const py = cap.y - cap.size / 2 + 9 + Math.floor(hash(index, cap.y, 127) * (cap.size - 22));
      c.fillStyle = seed > 0.5 ? '#93856b' : '#6d6252';
      c.fillRect(px, py, 4, 2);
    }
  }
}
