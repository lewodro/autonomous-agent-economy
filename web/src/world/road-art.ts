import type { Rect } from './model.js';

export interface RoadPath extends Rect { color?: string; surface?: 'clearing' }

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
export type RoadKind = 'urban' | 'outskirts' | 'trail';
/** The built village and market keep stonework; the outer ring yields to soil. */
export function roadKind(path: RoadPath, _plaza: Rect): RoadKind {
  if (path.x >= -750 && path.x + path.width <= 1760
    && path.y >= -450 && path.y + path.height <= 1660) return 'urban';
  return path.width <= 64 || path.height <= 64 ? 'trail' : 'outskirts';
}
export function roadSurfaceColor(path: RoadPath, plaza: Rect): string {
  if (isPlaza(path, plaza)) return path.color || '#6b6150';
  return path.color || (roadKind(path, plaza) === 'urban' ? '#70695e' : '#6b6150');
}

/** Paint a thin trail as a wandering pixel ribbon inside its walkable path. */
export function paintRoadTrailSurface(c: CanvasRenderingContext2D, path: RoadPath, plaza: Rect): void {
  const horizontal = path.width >= path.height;
  const length = horizontal ? path.width : path.height;
  const span = horizontal ? path.height : path.width;
  const base = roadSurfaceColor(path, plaza);
  for (let along = 0; along < length; along += 6) {
    // Each authored junction keeps its full width; only the exposed middle
    // wanders. Broad, low-frequency bends avoid a noisy serrated outline.
    const blend = Math.min(1, along / 24, (length - along) / 24);
    const bend = Math.round((Math.sin((along + path.x * .17 + path.y * .11) / 52) * 3
      + Math.sin((along + path.y * .07) / 113) * 2) * blend);
    const edgeA = Math.round((2 + hash(path.x + along, path.y, 353) * 3) * blend);
    const edgeB = Math.round((2 + hash(path.x, path.y + along, 367) * 3) * blend);
    const start = Math.max(0, edgeA + bend);
    const end = Math.min(span, span - edgeB + bend);
    c.fillStyle = Math.floor(along / 42) % 4 === 0 ? shift(base, 2) : base;
    if (horizontal) c.fillRect(path.x + along, path.y + start, Math.min(6, length - along), Math.max(1, end - start));
    else c.fillRect(path.x + start, path.y + along, Math.max(1, end - start), Math.min(6, length - along));
  }
}

/** A quiet, stepped soil clearing keeps scenic destinations from ending in a square pad. */
export function paintRoadClearingSurface(c: CanvasRenderingContext2D, path: RoadPath): void {
  const base = path.color || '#6b6354';
  for (let row = 0; row < path.height; row += 6) {
    const distance = Math.abs((row + 3) / path.height - .5) * 2;
    const wobble = Math.floor(hash(path.x, path.y + row, 281) * 7);
    const inset = Math.round(3 + distance * distance * path.width * .19 + wobble);
    c.fillStyle = row % 18 < 6 ? shift(base, 2) : base;
    c.fillRect(path.x + inset, path.y + row, path.width - inset * 2, Math.min(6, path.height - row));
  }
  for (let index = 0; index < 22; index++) {
    const px = path.x + 20 + Math.floor(hash(index, path.x, 293) * (path.width - 40));
    const py = path.y + 12 + Math.floor(hash(index, path.y, 307) * (path.height - 24));
    c.fillStyle = index % 4 ? shift(base, -8) : shift(base, 12);
    c.fillRect(px, py, index % 5 === 0 ? 5 : 2, index % 5 === 0 ? 2 : 1);
  }
}

/**
 * Adds a worn surface to every authored road. The pass is static and
 * deterministic, and it never changes collision: only the painted texture.
 */
export function paintRoadTexture(c: CanvasRenderingContext2D, path: RoadPath, index: number, plaza: Rect): void {
  if (isPlaza(path, plaza) || path.surface === 'clearing' || path.width < 16 || path.height < 16) return;
  const base = roadSurfaceColor(path, plaza);
  const kind = roadKind(path, plaza);
  const trail = kind === 'trail';
  const horizontal = path.width >= path.height;
  const length = horizontal ? path.width : path.height;
  const span = horizontal ? path.height : path.width;
  const start = horizontal ? path.x : path.y;
  const cross = horizontal ? path.y : path.x;

  // Sparse laid stones carry the plaza's craft into the village. Wheel wear
  // appears farther out; a wilderness trail has only a soft footline.
  if (kind === 'urban') {
    for (let along = start + 9; along < start + length - 12; along += 31) {
      const seed = hash(along, cross, index + 3);
      if (seed < 0.27) continue;
      const lane = 6 + Math.floor(hash(along, cross, index + 5) * Math.max(1, span - 19));
      const px = horizontal ? along : path.x + lane;
      const py = horizontal ? path.y + lane : along;
      c.fillStyle = shift(base, seed > 0.7 ? 12 : -8);
      c.fillRect(px, py, seed > 0.8 ? 14 : 9, 3);
      c.fillStyle = shift(base, 19);
      c.fillRect(px + 1, py, seed > 0.8 ? 12 : 7, 1);
      if (seed > 0.83) { c.fillStyle = shift(base, -13); c.fillRect(px + 4, py + 4, 5, 1); }
    }
  } else if (!trail) {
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
  const step = trail ? 29 : kind === 'urban' ? 30 : 23;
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
  const fringe = trail ? '#3d573d' : kind === 'urban' ? shift(base, -4) : '#58634b';
  const fringeLight = trail ? '#4c6844' : kind === 'urban' ? shift(base, 7) : '#6c7657';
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
    if (isPlaza(path, plaza) || path.surface === 'clearing') continue;
    const kind = roadKind(path, plaza);
    const trail = kind === 'trail';
    const light = kind === 'urban' ? '#8b8172' : '#786e5a';
    const mid = kind === 'urban' ? '#70695d' : '#655e4f';
    const dark = kind === 'urban' ? '#4c4840' : '#514c40';
    if (trail) {
      // Only the exposed shoulder is reclaimed. Shared junctions remain open,
      // while irregular soil and vegetation break the old rectangular strip.
      for (let x = path.x + 2; x < path.x + path.width - 2; x += 7) {
        const seed = hash(x, path.y, 139);
        if (seed > .32 && !onPath(x + 2, path.y - 2)) {
          c.fillStyle = seed > .76 ? '#426248' : '#5d5949';
          c.fillRect(x, path.y, 3 + Math.floor(seed * 3), 2 + Math.floor(seed * 4));
        }
        if (seed > .42 && !onPath(x + 2, path.y + path.height + 1)) {
          c.fillStyle = seed > .74 ? '#466549' : '#5a5648';
          c.fillRect(x + 1, path.y + path.height - 3 - Math.floor(seed * 3), 3, 3 + Math.floor(seed * 3));
        }
      }
      for (let y = path.y + 2; y < path.y + path.height - 2; y += 7) {
        const seed = hash(path.x, y, 151);
        if (seed > .34 && !onPath(path.x - 2, y + 2)) {
          c.fillStyle = seed > .74 ? '#426248' : '#5d5949';
          c.fillRect(path.x, y, 2 + Math.floor(seed * 4), 3);
        }
        if (seed > .39 && !onPath(path.x + path.width + 1, y + 2)) {
          c.fillStyle = seed > .74 ? '#466549' : '#5a5648';
          c.fillRect(path.x + path.width - 3 - Math.floor(seed * 3), y + 1, 3 + Math.floor(seed * 3), 3);
        }
      }
      continue;
    }
    for (let x = path.x; x < path.x + path.width; x += edgeStep) {
      const width = Math.min(edgeStep, path.x + path.width - x);
      if (!onPath(x + 2, path.y - 2) && (kind === 'urban' || hash(x, path.y, 211) > .35)) {
        const tone = hash(x, path.y, 31);
        c.fillStyle = tone > 0.66 ? light : mid;
        c.fillRect(x, path.y, width, 3);
        if (kind === 'urban') c.fillStyle = dark, c.fillRect(x, path.y + 3, width, 1);
      }
      if (!onPath(x + 2, path.y + path.height + 1) && (kind === 'urban' || hash(x, path.y, 223) > .35)) {
        const tone = hash(x, path.y + path.height, 47);
        c.fillStyle = tone > 0.5 ? dark : mid;
        c.fillRect(x, path.y + path.height - 4, width, 4);
        if (kind === 'urban') c.fillStyle = shift(light, -16), c.fillRect(x, path.y + path.height - 1, width, 1);
      }
    }
    for (let y = path.y; y < path.y + path.height; y += edgeStep) {
      const height = Math.min(edgeStep, path.y + path.height - y);
      if (!onPath(path.x - 2, y + 2) && (kind === 'urban' || hash(path.x, y, 233) > .35)) {
        const tone = hash(path.x, y, 59);
        c.fillStyle = tone > 0.6 ? light : mid;
        c.fillRect(path.x, y, 3, height);
        if (kind === 'urban') c.fillStyle = dark, c.fillRect(path.x + 3, y, 1, height);
      }
      if (!onPath(path.x + path.width + 1, y + 2) && (kind === 'urban' || hash(path.x, y, 247) > .35)) {
        const tone = hash(path.x + path.width, y, 71);
        c.fillStyle = tone > 0.5 ? dark : mid;
        c.fillRect(path.x + path.width - 4, y, 4, height);
        if (kind === 'urban') c.fillStyle = shift(light, -16), c.fillRect(path.x + path.width - 1, y, 1, height);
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
    // Uneven laid-stone bands read as a crossing without a conspicuous square
    // stamped over a natural junction.
    for (let band = 0; band < 7; band++) {
      const inset = [15, 9, 5, 3, 6, 10, 17][band]!;
      const top = Math.round(band * cap.size / 7);
      const bottom = Math.round((band + 1) * cap.size / 7);
      c.fillStyle = band % 2 ? '#786e5b' : '#756b58';
      c.fillRect(cap.x - cap.size / 2 + inset, cap.y - cap.size / 2 + top,
        cap.size - inset * 2, bottom - top);
    }
    for (let index = 0; index < 6; index++) {
      const seed = hash(cap.x + index, cap.y, 113);
      const px = cap.x - cap.size / 2 + 13 + Math.floor(seed * (cap.size - 27));
      const py = cap.y - cap.size / 2 + 10 + Math.floor(hash(index, cap.y, 127) * (cap.size - 22));
      c.fillStyle = seed > 0.5 ? '#928674' : '#5e594e';
      c.fillRect(px, py, 5, 2);
    }
  }
}
