import { collides, MAP, WALLS } from './map.js';
import type { Position, Rect, WorldInput } from './model.js';

const CELL = 24;
const MAX_VISITED = 24_000;
const DIRECTIONS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
] as const;

function segmentClear(from: Position, to: Position, walls: Rect[]): boolean {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(distance / 6));
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    if (collides({ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio }, walls)) return false;
  }
  return true;
}

function nearestWalkable(target: Position, walls: Rect[]): Position | null {
  if (!collides(target, walls)) return { ...target };
  for (let ring = 1; ring <= 12; ring += 1) {
    const candidates: Position[] = [];
    for (let x = -ring; x <= ring; x += 1) {
      candidates.push({ x: target.x + x * CELL, y: target.y - ring * CELL });
      candidates.push({ x: target.x + x * CELL, y: target.y + ring * CELL });
    }
    for (let y = -ring + 1; y < ring; y += 1) {
      candidates.push({ x: target.x - ring * CELL, y: target.y + y * CELL });
      candidates.push({ x: target.x + ring * CELL, y: target.y + y * CELL });
    }
    candidates.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y));
    const found = candidates.find(candidate => !collides(candidate, walls));
    if (found) return found;
  }
  return null;
}

/** Build a short collision-safe route. The server still validates every resulting movement update. */
export function navigationPath(start: Position, requested: Position, walls: Rect[] = WALLS): Position[] {
  const target = nearestWalkable(requested, walls);
  if (!target) return [];
  if (segmentClear(start, target, walls)) return [target];

  const origin = { x: MAP.minX + 52, y: MAP.minY + 76 };
  const columns = Math.ceil((MAP.width - 92) / CELL);
  const rows = Math.ceil((MAP.height - 116) / CELL);
  const point = (x: number, y: number): Position => ({ x: origin.x + x * CELL, y: origin.y + y * CELL });
  const cell = (value: Position) => ({
    x: Math.max(0, Math.min(columns - 1, Math.round((value.x - origin.x) / CELL))),
    y: Math.max(0, Math.min(rows - 1, Math.round((value.y - origin.y) / CELL))),
  });
  const walkableCell = (value: Position) => {
    const center = cell(value);
    for (let ring = 0; ring <= 4; ring += 1) {
      const candidates: Array<{ x: number; y: number }> = [];
      for (let x = center.x - ring; x <= center.x + ring; x += 1) {
        for (let y = center.y - ring; y <= center.y + ring; y += 1) {
          if (Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) === ring) candidates.push({ x, y });
        }
      }
      candidates.sort((a, b) => Math.hypot(point(a.x, a.y).x - value.x, point(a.x, a.y).y - value.y)
        - Math.hypot(point(b.x, b.y).x - value.x, point(b.x, b.y).y - value.y));
      const found = candidates.find(candidate => candidate.x >= 0 && candidate.y >= 0 && candidate.x < columns && candidate.y < rows && !collides(point(candidate.x, candidate.y), walls));
      if (found) return found;
    }
    return null;
  };
  const key = (x: number, y: number) => `${x},${y}`;
  const startCell = walkableCell(start);
  const goalCell = walkableCell(target);
  if (!startCell || !goalCell) return [];
  const startKey = key(startCell.x, startCell.y);
  const goalKey = key(goalCell.x, goalCell.y);
  const open = new Set([startKey]);
  const points = new Map([[startKey, startCell]]);
  const previous = new Map<string, string>();
  const cost = new Map([[startKey, 0]]);
  const score = new Map([[startKey, Math.hypot(goalCell.x - startCell.x, goalCell.y - startCell.y)]]);
  let visited = 0;

  while (open.size && visited < MAX_VISITED) {
    visited += 1;
    let currentKey = '';
    let currentScore = Number.POSITIVE_INFINITY;
    for (const candidate of open) {
      const value = score.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (value < currentScore) { currentKey = candidate; currentScore = value; }
    }
    if (!currentKey) break;
    if (currentKey === goalKey) {
      const route: Position[] = [];
      let cursor = currentKey;
      while (cursor !== startKey) {
        const value = points.get(cursor);
        if (!value) return [];
        route.push(point(value.x, value.y));
        const parent = previous.get(cursor);
        if (!parent) return [];
        cursor = parent;
      }
      route.reverse();
      const raw = [start, ...route, target];
      const smoothed: Position[] = [];
      let index = 0;
      while (index < raw.length - 1) {
        let next = raw.length - 1;
        while (next > index + 1 && !segmentClear(raw[index]!, raw[next]!, walls)) next -= 1;
        smoothed.push(raw[next]!);
        index = next;
      }
      return smoothed;
    }
    open.delete(currentKey);
    const current = points.get(currentKey)!;
    for (const [dx, dy] of DIRECTIONS) {
      const x = current.x + dx, y = current.y + dy;
      if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
      const candidate = point(x, y);
      if (collides(candidate, walls)) continue;
      if (dx && dy && (collides(point(current.x + dx, current.y), walls) || collides(point(current.x, current.y + dy), walls))) continue;
      const candidateKey = key(x, y);
      const nextCost = (cost.get(currentKey) ?? 0) + (dx && dy ? Math.SQRT2 : 1);
      if (nextCost >= (cost.get(candidateKey) ?? Number.POSITIVE_INFINITY)) continue;
      points.set(candidateKey, { x, y });
      previous.set(candidateKey, currentKey);
      cost.set(candidateKey, nextCost);
      score.set(candidateKey, nextCost + Math.hypot(goalCell.x - x, goalCell.y - y));
      open.add(candidateKey);
    }
  }
  return [];
}

/** Follow a path without overshooting its next waypoint. */
export function navigationInput(position: Position, path: Position[], seconds: number, speed = 150): WorldInput {
  while (path.length && Math.hypot(path[0]!.x - position.x, path[0]!.y - position.y) <= 3) path.shift();
  const target = path[0];
  if (!target) return { x: 0, y: 0, interact: false };
  const dx = target.x - position.x, dy = target.y - position.y;
  const distance = Math.hypot(dx, dy);
  const magnitude = Math.min(1, distance / Math.max(1, speed * Math.max(0, seconds)));
  return { x: dx / distance * magnitude, y: dy / distance * magnitude, interact: false };
}
