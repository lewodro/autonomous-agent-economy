import { normalizeInput, type Position, type Rect, type WorldActor, type WorldInput } from './model.js';
import { collides, WALLS, MAP } from './map.js';
/** Actors have a small solid footprint, while remaining close enough to inspect. */
export function presenceObstacles(actors: WorldActor[], mover: WorldActor): Rect[] {
  return actors.filter(actor => actor !== mover).map(actor => ({
    x: actor.position.x - 14, y: actor.position.y - 14, width: 28, height: 28,
  }));
}
/** Small substeps prevent tunnelling; per-axis resolution permits wall sliding. */
export function moveActor(actor: WorldActor, input: WorldInput, seconds: number, speed = 150, walls: Rect[] = WALLS, blocked?: (point:Position)=>boolean, radius=12): void {
  const direction = normalizeInput(input.x, input.y);
  const dt = Number.isFinite(seconds) ? Math.max(0, Math.min(seconds, 0.1)) : 0;
  const dx = direction.x * speed * dt, dy = direction.y * speed * dt;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 4));
  const previous = { ...actor.position };
  for (let n = 0; n < steps; n++) {
    const x = { x: actor.position.x + dx / steps, y: actor.position.y };
    if (!collides(x, walls, radius) && !blocked?.(x)) actor.position.x = x.x;
    const y = { x: actor.position.x, y: actor.position.y + dy / steps };
    if (!collides(y, walls, radius) && !blocked?.(y)) actor.position.y = y.y;
  }
  actor.movementState = previous.x === actor.position.x && previous.y === actor.position.y ? 'idle' : 'walking';
  if (direction.x || direction.y) actor.facing = Math.abs(direction.x) > Math.abs(direction.y)
    ? direction.x > 0 ? 'right' : 'left' : direction.y > 0 ? 'down' : 'up';
}
/** Walks one frame toward a click target and returns true once it is close enough. */
export function moveToward(actor: WorldActor, target: Position, seconds: number, speed = 150, walls: Rect[] = WALLS): boolean {
  const dx = target.x - actor.position.x, dy = target.y - actor.position.y, distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance <= 6) { actor.movementState = 'idle'; return true; }
  moveActor(actor, { x: dx / distance, y: dy / distance, interact: false }, seconds, speed, walls);
  const reached = Math.hypot(target.x - actor.position.x, target.y - actor.position.y) <= 6;
  if (reached) actor.movementState = 'idle';
  return reached;
}
export function followCamera(camera: Position, player: Position, width: number, height: number, seconds: number): Position {
  const target = { x: Math.max(MAP.minX, Math.min(MAP.minX + MAP.width - width, player.x - width / 2)),
    y: Math.max(MAP.minY, Math.min(MAP.minY + MAP.height - height, player.y - height / 2)) };
  const blend = 1 - Math.exp(-8 * Math.max(0, seconds));
  return { x: camera.x + (target.x - camera.x) * blend, y: camera.y + (target.y - camera.y) * blend };
}
