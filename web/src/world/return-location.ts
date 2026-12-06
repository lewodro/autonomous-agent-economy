/**
 * Consistent return-location system for world transitions.
 *
 * When a player enters an interior, separate region, or interactive location we
 * record where they came from (origin region + entrance id) and a collision-
 * checked spawn just outside that same entrance. On the way out we restore that
 * spot with a sensible facing and suppress re-triggering the entrance. The
 * record is mirrored to session + local storage so refreshes, browser
 * navigation and reloads do not lose it.
 */
import { collides, MAP, WALLS } from './map.js';
import type { Facing, Position, Rect } from './model.js';

export const RETURN_STORAGE_KEY = 'agent-world-return-location-v1';
export const RETURN_REGION = 'main';
/** Re-entrancy grace: ignore the just-used entrance for this long after return. */
export const RETURN_RETRIGGER_SUPPRESS_MS = 600;

export interface ReturnLocation {
  /** Region the player returns to. Defaults to the main world. */
  region: string;
  /** Originating region the player came from. */
  originRegion: string;
  /** Stable entrance identifier that was used. */
  entranceId: string;
  /** Where to navigate back to (e.g. `/world?return=<entranceId>`). */
  returnUrl: string;
  /** Safe spot just outside the entrance. */
  position: Position;
  /** Facing on return. */
  facing: Facing;
  /** When it was created (ms). */
  createdAt: number;
  /** Original exact position before entering, if it is itself safe. */
  originPosition?: Position;
}

const DIRECTIONS: Record<Facing, Position> = {
  down: { x: 0, y: 1 }, up: { x: 0, y: -1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};
const OPPOSITE: Record<Facing, Facing> = { down: 'up', up: 'down', left: 'right', right: 'left' };

function readStorage(storage: Storage | undefined, key: string): string | null {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}
function writeStorage(storage: Storage | undefined, key: string, value: string | null): void {
  try { if (value == null) storage?.removeItem(key); else storage?.setItem(key, value); } catch { /* storage disabled */ }
}

function stores(): Storage[] {
  const out: Storage[] = [];
  try { if (typeof sessionStorage !== 'undefined') out.push(sessionStorage); } catch { /* noop */ }
  try { if (typeof localStorage !== 'undefined') out.push(localStorage); } catch { /* noop */ }
  return out;
}

function isPosition(value: unknown): value is Position {
  return Boolean(value) && typeof value === 'object'
    && typeof (value as Position).x === 'number' && typeof (value as Position).y === 'number'
    && Number.isFinite((value as Position).x) && Number.isFinite((value as Position).y);
}
function isFacing(value: unknown): value is Facing {
  return value === 'down' || value === 'up' || value === 'left' || value === 'right';
}
function sanitize(raw: unknown): ReturnLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.entranceId !== 'string' || !v.entranceId) return null;
  if (typeof v.returnUrl !== 'string' || !v.returnUrl) return null;
  if (!isPosition(v.position)) return null;
  return {
    region: typeof v.region === 'string' && v.region ? v.region : RETURN_REGION,
    originRegion: typeof v.originRegion === 'string' ? v.originRegion : '',
    entranceId: v.entranceId,
    returnUrl: v.returnUrl,
    position: { x: v.position.x, y: v.position.y },
    facing: isFacing(v.facing) ? v.facing : 'down',
    createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
    ...(isPosition(v.originPosition) ? { originPosition: { x: v.originPosition.x, y: v.originPosition.y } } : {}),
  };
}

/** Persist a return location to every available store. */
export function saveReturnLocation(location: ReturnLocation): void {
  const value = JSON.stringify(location);
  for (const storage of stores()) writeStorage(storage, RETURN_STORAGE_KEY, value);
}
/** Read the most recent return location, optionally filtered by region. */
export function loadReturnLocation(region?: string): ReturnLocation | null {
  for (const storage of stores()) {
    const raw = readStorage(storage, RETURN_STORAGE_KEY);
    if (!raw) continue;
    try {
      const parsed = sanitize(JSON.parse(raw));
      if (!parsed) continue;
      if (region && parsed.region !== region) continue;
      return parsed;
    } catch { /* try next store */ }
  }
  return null;
}
/** Clear the saved return location. */
export function clearReturnLocation(): void {
  for (const storage of stores()) writeStorage(storage, RETURN_STORAGE_KEY, null);
}

function pointFree(p: Position, walls: Rect[], radius: number): boolean {
  return !collides(p, walls, radius);
}
function clearOf(p: Position, avoid: Position[], avoidRadius: number): boolean {
  return avoid.every(a => Math.hypot(p.x - a.x, p.y - a.y) >= avoidRadius);
}

/**
 * Collision-checked spawn just outside an entrance.
 * Order: a safe exact `preferred` spot → outward nudge from `entrance` →
 * spiral search → safe `fallback`. Central plaza/arbitrary coordinates are only
 * used as a last resort when no valid entrance exists.
 */
export function safeReturnPosition(options: {
  preferred?: Position | null;
  entrance?: Position | null;
  outward?: Facing;
  walls?: Rect[];
  radius?: number;
  avoidRadius?: number;
  avoid?: Position[];
  fallback?: Position;
}): Position {
  const walls = options.walls ?? WALLS;
  const radius = options.radius ?? 12;
  const avoidRadius = options.avoidRadius ?? 0;
  const avoid = [...(options.avoid ?? []), ...(options.entrance ? [options.entrance] : [])];
  const ok = (p: Position): boolean => pointFree(p, walls, radius) && clearOf(p, avoid, avoidRadius);

  // 1. A safe exact origin (already outside triggers) wins.
  if (options.preferred && isPosition(options.preferred) && ok(options.preferred)) return { ...options.preferred };

  // 2. Nudge outward from the entrance.
  const entrance = options.entrance && isPosition(options.entrance) ? options.entrance : null;
  if (entrance) {
    const dirs = options.outward
      ? [DIRECTIONS[options.outward], ...Object.values(DIRECTIONS)]
      : Object.values(DIRECTIONS);
    const start = options.avoidRadius ? options.avoidRadius + radius + 2 : radius + 2;
    for (const step of [start, start + 16, start + 32, start + 56, start + 96, start + 160]) {
      for (const dir of dirs) {
        const p = { x: entrance.x + dir.x * step, y: entrance.y + dir.y * step };
        if (ok(p)) return p;
      }
    }
    // 3. Spiral search around the entrance.
    for (let r = start; r <= 512; r += 16) {
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
        const p = { x: entrance.x + Math.cos(angle) * r, y: entrance.y + Math.sin(angle) * r };
        if (ok(p)) return p;
      }
    }
  }

  // 4. Safe exact `preferred` even if inside a trigger is better than nothing.
  if (options.preferred && isPosition(options.preferred) && pointFree(options.preferred, walls, radius)) return { ...options.preferred };

  // 5. Fallback (still collision-checked); plaza spawn only if truly nothing else.
  if (options.fallback && pointFree(options.fallback, walls, radius)) return { ...options.fallback };
  return { ...MAP.spawn };
}

/** Facing to use on return: outward from `entrance`, else sensible default. */
export function returnFacing(entranceFacing?: Facing, outward?: Facing): Facing {
  if (outward) return outward;
  if (entranceFacing) return OPPOSITE[entranceFacing];
  return 'down';
}

/** Build a `ReturnLocation` for entering `entranceId`. */
export function buildReturnLocation(opts: {
  entranceId: string;
  entrance: Position;
  originRegion: string;
  region?: string;
  originPosition?: Position | null;
  entranceFacing?: Facing;
  outward?: Facing;
  avoidRadius?: number;
  returnUrl?: string;
}): ReturnLocation {
  const avoidRadius = opts.avoidRadius ?? 0;
  const position = safeReturnPosition({
    preferred: opts.originPosition ?? null,
    entrance: opts.entrance,
    outward: opts.outward,
    avoidRadius,
    avoid: [opts.entrance],
    // Don't fall back to inside the trigger; fall back outside it.
    fallback: safeReturnPosition({ entrance: opts.entrance, outward: opts.outward, avoidRadius, avoid: [opts.entrance] }),
  });
  return {
    region: opts.region ?? RETURN_REGION,
    originRegion: opts.originRegion,
    entranceId: opts.entranceId,
    returnUrl: opts.returnUrl ?? `/world?return=${encodeURIComponent(opts.entranceId)}`,
    position,
    facing: returnFacing(opts.entranceFacing, opts.outward),
    createdAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    ...(opts.originPosition ? { originPosition: { ...opts.originPosition } } : {}),
  };
}

/** Parse a `?return=` target id (stable, no authority). */
export function parseReturnTarget(search: string): string | null {
  try { return new URLSearchParams(search).get('return'); } catch { return null; }
}
