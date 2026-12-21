import test from 'node:test';
import assert from 'node:assert/strict';
import { CAVE_SITES } from '../src/gameplay-contracts.js';
import { SAFE_CAVE_WAYPOINTS, createCaveApproachResolver, caveEntrances } from '../service/external-agent-expedition.js';
import { WORLD_AGENT_ROUTE } from '../service/world-agent-presence.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { cityBlocked, CITY_WALLS } from '../web/dist/world/aftergrowth/navigation.js';
import { collides } from '../web/dist/world/map.js';

const free = (point, radius = 6) => !cityBlocked(point) && !collides(point, CITY_WALLS, radius);

test('every real cave mouth is a public location with a clear route approach', () => {
  for (const site of CAVE_SITES) {
    const location = WORLD_LOCATIONS.find(value => value.id === site.id);
    assert.ok(location, `${site.id} is a public location`);
    assert.equal(location.kind, 'cave');
    assert.deepEqual(location.position, site.exterior);
    assert.equal(SAFE_CAVE_WAYPOINTS[site.id], createCaveApproachResolver()(site.id)?.waypoint);
    const waypointIndex = SAFE_CAVE_WAYPOINTS[site.id];
    assert.ok(Number.isInteger(waypointIndex) && waypointIndex >= 0 && waypointIndex < WORLD_AGENT_ROUTE.length);
    const from = WORLD_AGENT_ROUTE[waypointIndex];
    const to = site.exterior;
    assert.equal(free(from), true, `${site.id} approach starts on the collision-safe route`);
    assert.equal(free(to), true, `${site.id} mouth is standable`);
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.ceil(distance / 8);
    for (let step = 0; step <= steps; step += 1) {
      const point = { x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps };
      assert.equal(free(point), true, `${site.id} approach is collision-free at ${JSON.stringify(point)}`);
    }
  }
  assert.equal(caveEntrances().length, 5);
  assert.equal(createCaveApproachResolver()('plaza'), null);
});
