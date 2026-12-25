import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WILDERNESS_AREAS, WILDERNESS_OBSTACLES, WILDERNESS_PATHS, wildernessAreaAt } from '../web/dist/world/aftergrowth/wilderness.js';
import { BODY_RADIUS, CITY_WALLS, cityBlocked } from '../web/dist/world/aftergrowth/navigation.js';
import { EXPLORATION_SITES, LANDMARKS, MAP, NPC_WAYPOINTS, collides } from '../web/dist/world/map.js';
import { GROVE_AMBIENCE, WOODLAND_RECORDS, groveMixAt, nextPilgrimageStop } from '../web/dist/world/aftergrowth/woodland.js';
import { recordAt } from '../web/dist/world/aftergrowth/records.js';
import { quietSigns } from '../web/dist/world/explore.js';
import { WORLD_UNITS_PER_METER as M } from '../web/dist/world/scale.js';
import { WORLD_AGENT_ROUTE } from '../service/world-agent-presence.js';
import { WORLD_LOCATIONS } from '../src/world-locations.js';
import { DISCOVERY_SITE_IDS } from '../src/world-discovery.js';

const free = (x, z, radius = BODY_RADIUS) => {
  const point = { x: x * M, y: z * M };
  return !cityBlocked(point) && !collides(point, CITY_WALLS, radius);
};

test('three woodland interiors sit behind existing gateways and hide real discoveries', () => {
  assert.deepEqual(WILDERNESS_AREAS.map(area => area.id), ['forest-clearing', 'whispering-grove', 'lantern-grove']);
  for (const area of WILDERNESS_AREAS) {
    assert.ok(area.x * M > MAP.minX && area.x * M < MAP.maxX && area.z * M > MAP.minY && area.z * M < MAP.maxY, `${area.id} stays inside the world`);
    assert.equal(wildernessAreaAt(area.x, area.z), area.name);
    assert.ok(area.radius > 4 && area.radius < 12 && area.range <= 120, `${area.id} keeps a bounded footprint and cull range`);
    const site = EXPLORATION_SITES.find(value => value.id === area.hiddenSite);
    assert.ok(site, `${area.hiddenSite} exists`);
    assert.equal(site.hidden, true, `${area.hiddenSite} stays a quiet sign`);
    assert.ok(site.hint && site.description && site.discovery, `${area.hiddenSite} has riddle text`);
    assert.ok(DISCOVERY_SITE_IDS.includes(area.hiddenSite), `${area.hiddenSite} is accepted by the server ledger`);
    const landmark = LANDMARKS.find(value => value.id === area.hiddenSite);
    assert.ok(landmark && landmark.radius === site.radius, `${area.hiddenSite} is an interactable landmark`);
    assert.match(landmark.prompt, /inspect/i);
    assert.ok(Math.hypot(site.position.x / M - area.x, site.position.y / M - area.z) < area.radius, `${area.hiddenSite} hides inside the clearing`);
  }
  assert.equal(wildernessAreaAt(772, 500), null, 'the plaza is not labelled as wilderness');
});

test('winding woodland paths and every gateway are walkable under the 3D collision model', () => {
  assert.ok(Object.keys(WILDERNESS_PATHS).length >= 6, 'the trails include camp and discovery spurs');
  // The pilgrim road physically joins the two eastern groves.
  const connector = WILDERNESS_PATHS['whispering-grove:lantern-trail'];
  const whisper = WILDERNESS_AREAS.find(area => area.id === 'whispering-grove');
  const lantern = WILDERNESS_AREAS.find(area => area.id === 'lantern-grove');
  const [start] = connector, end = connector[connector.length - 1];
  assert.ok(Math.hypot(start[0] - whisper.x, start[1] - whisper.z) < whisper.radius);
  assert.ok(Math.hypot(end[0] - lantern.x, end[1] - lantern.z) < lantern.radius);
  for (const [key, points] of Object.entries(WILDERNESS_PATHS)) {
    assert.ok(points.length >= 2, `${key} has a path`);
    for (let index = 0; index < points.length - 1; index += 1) {
      const [ax, az] = points[index], [bx, bz] = points[index + 1];
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) * M);
      for (let step = 0; step <= steps; step += 1) {
        const x = ax + (bx - ax) * step / steps, z = az + (bz - az) * step / steps;
        assert.ok(free(x, z), `${key} is walkable near ${x.toFixed(2)},${z.toFixed(2)}`);
      }
    }
  }
});

test('solid ruins are finite, bounded and never block the canonical agent route', () => {
  assert.ok(WILDERNESS_OBSTACLES.length >= 40 && WILDERNESS_OBSTACLES.length <= 120, 'solid scenery stays in a bounded budget');
  for (const rect of WILDERNESS_OBSTACLES) {
    for (const value of [rect.x, rect.y, rect.width, rect.height]) assert.ok(Number.isFinite(value));
    assert.ok(rect.width > 0 && rect.height > 0 && rect.y > MAP.minY && rect.y + rect.height < MAP.maxY && rect.x > MAP.minX && rect.x + rect.width < MAP.maxX);
    assert.ok(CITY_WALLS.includes(rect), 'wilderness collision joins CITY_WALLS');
  }
  assert.deepEqual(NPC_WAYPOINTS, WORLD_AGENT_ROUTE, 'browser and server waypoints stay identical');
  for (const [index, from] of WORLD_AGENT_ROUTE.entries()) {
    const to = WORLD_AGENT_ROUTE[(index + 1) % WORLD_AGENT_ROUTE.length];
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
    for (let step = 0; step <= steps; step += 1) {
      const point = { x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps };
      assert.ok(!cityBlocked(point) && !collides(point, CITY_WALLS, 6), `patrol segment ${index} clears the ruins at ${JSON.stringify(point)}`);
    }
  }
  for (const id of ['whispering-grove', 'lantern-grove']) {
    const location = WORLD_LOCATIONS.find(value => value.id === id);
    assert.ok(location && location.external_access === 'observe_only', `${id} is a public exploration stop`);
    assert.ok(WORLD_AGENT_ROUTE.some(point => Math.hypot(point.x - location.position.x, point.y - location.position.y) <= location.radius), `${id} has a route stop`);
  }
});

test('every hidden woodland discovery has a walkable approach at interaction range', () => {
  for (const area of WILDERNESS_AREAS) {
    const site = EXPLORATION_SITES.find(value => value.id === area.hiddenSite);
    const sx = site.position.x / M, sz = site.position.y / M;
    let found = false;
    for (let radius = 0; radius <= site.radius / M && !found; radius += 0.25) {
      for (let angle = 0; angle < Math.PI * 2; angle += 0.15) {
        if (free(sx + Math.cos(angle) * radius, sz + Math.sin(angle) * radius)) { found = true; break; }
      }
    }
    assert.ok(found, `${site.id} can be stood beside at its interaction radius`);
    const trail = WILDERNESS_PATHS[area.id];
    const end = trail[trail.length - 1];
    assert.ok(Math.hypot(end[0] - sx, end[1] - sz) * M <= site.radius, `${area.id} trail reaches ${site.id}`);
    assert.ok(free(end[0], end[1]), `${area.id} trail ends on walkable ground`);
  }
});

test('woodland dressing is procedural and instanced without new downloaded assets', () => {
  const source = readFileSync(new URL('../web/src/world/aftergrowth/wilderness.ts', import.meta.url), 'utf8');
  assert.match(source, /new T\.InstancedMesh/);
  assert.match(source, /mergeGeometries/);
  assert.equal(/GLTFLoader|\.glb|\.gltf|https?:\/\//.test(source), false, 'no new models or remote downloads');
  assert.match(source, /cityTexture\(scene, 'wall'\)/);
  assert.match(source, /cityTexture\(scene, 'ivy'\)/);
  assert.match(source, /frustum/);
  // Every trail the scene builder paints must exist in the shared path table;
  // a missing key used to throw while constructing the city renderer.
  const painted = [...source.matchAll(/ribbon\(WILDERNESS_PATHS\['([^']+)'\]!/g)].map(match => match[1]);
  assert.ok(painted.length >= 6, 'all woodland trails are painted');
  for (const key of painted) assert.ok(WILDERNESS_PATHS[key], `painted trail ${key} exists in WILDERNESS_PATHS`);
});


test('abandoned woodland records are readable, walkable and tell one connected story', () => {
  assert.equal(WOODLAND_RECORDS.length, WILDERNESS_AREAS.length * 3, 'three records per grove');
  assert.equal(new Set(WOODLAND_RECORDS.map(record => record.id)).size, WOODLAND_RECORDS.length, 'record ids are unique');
  const kinds = new Set(WOODLAND_RECORDS.map(record => record.kind));
  for (const kind of ['ledger', 'waymark', 'inscription']) assert.ok(kinds.has(kind), `${kind} fixtures exist`);
  for (const area of WILDERNESS_AREAS) {
    const records = WOODLAND_RECORDS.filter(record => record.area === area.id);
    assert.equal(records.length, 3, `${area.id} has three records`);
    assert.ok(records.some(record => record.kind === 'waymark'), `${area.id} carries a waymark`);
    for (const record of records) {
      assert.ok(record.title.length > 4 && record.body.length > 80, `${record.id} is worth reading`);
      // The fixture is solid, but a visitor can stand within the prompt radius.
      let approach;
      for (let radius = 0.2; radius <= 2.2 && !approach; radius += 0.1) {
        for (let angle = 0; angle < Math.PI * 2; angle += 0.1) {
          const x = record.x + Math.cos(angle) * radius, z = record.z + Math.sin(angle) * radius;
          if (free(x, z)) { approach = { x, z }; break; }
        }
      }
      assert.ok(approach, `${record.id} has a walkable approach`);
      const entry = recordAt({ x: approach.x * M, y: approach.z * M });
      assert.equal(entry?.target.id, `record:${record.id}`, `${record.id} is the nearest readable fixture`);
      assert.match(entry.target.prompt, /^Read /);
      assert.ok(entry.links?.length === 0 || record.links, 'links only come from the record table');
    }
  }
  // Every waymark points onward to another grove, and every grove is named by one.
  const stations = {
    'forest-clearing': /waystation|clearing/i,
    'whispering-grove': /olive|cloister|whisper/i,
    'lantern-grove': /lantern|chapel/i,
  };
  const waymarks = WOODLAND_RECORDS.filter(value => value.kind === 'waymark');
  for (const record of waymarks) {
    const others = WILDERNESS_AREAS.filter(area => area.id !== record.area);
    assert.ok(others.some(area => stations[area.id].test(record.body)), `${record.id} points to another grove`);
  }
  for (const area of WILDERNESS_AREAS) {
    assert.ok(waymarks.some(record => record.area !== area.id && stations[area.id].test(record.body)), `${area.id} is named on a waymark`);
  }
});

test('the pilgrim round orders all three groves and closes when every sign is answered', () => {
  const found = new Set();
  const order = [];
  for (let step = 0; step < 3; step += 1) {
    const stop = nextPilgrimageStop(found);
    assert.ok(stop, `stop ${step + 1} exists`);
    assert.ok(stop.hint.length > 8, 'each stop keeps its diary riddle');
    order.push(stop.area.id);
    found.add(stop.site);
  }
  assert.deepEqual(order, ['forest-clearing', 'whispering-grove', 'lantern-grove']);
  assert.equal(nextPilgrimageStop(found), undefined, 'the round closes');
});

test('woodland ambience is positional, bounded and asset-free', () => {
  for (const area of WILDERNESS_AREAS) assert.ok(GROVE_AMBIENCE[area.id], `${area.id} has an acoustic identity`);
  for (const mix of Object.values(GROVE_AMBIENCE)) {
    const { cutoff, ...weights } = mix;
    for (const value of Object.values(weights)) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, 'weights stay in 0..1');
    assert.ok(cutoff >= 400 && cutoff <= 4000, 'the filter cutoff stays audible');
  }
  for (const area of WILDERNESS_AREAS) {
    const mix = groveMixAt(area.x, area.z);
    const identity = GROVE_AMBIENCE[area.id];
    assert.equal(mix.cutoff, identity.cutoff, `${area.id} keeps its filter colour at the centre`);
    assert.ok(mix.wind > 0 && mix.leaves > 0, `${area.id} has a canopy bed`);
  }
  assert.deepEqual(groveMixAt(900, 900), { wind: 0, leaves: 0, whisper: 0, water: 0, chime: 0, cutoff: 900 }, 'silence outside the groves');
  const between = groveMixAt((204.3 + 203.5) / 2, (78.5 + 109.6) / 2);
  assert.ok(between.chime > 0 && between.whisper > 0, 'the connecting road cross-fades both groves');
  const audio = readFileSync(new URL('../web/src/world/aftergrowth/audio.ts', import.meta.url), 'utf8');
  assert.match(audio, /groveMixAt/);
  assert.equal(/\bgrove-\w+\.mp3|\bforest-\w+\.mp3/.test(audio), false, 'no new ambience samples');
});

test('the diary exposes the next quiet riddle and counts found signs', () => {
  const discovered = new Set(['forest-waystone']);
  const round = quietSigns(discovered);
  assert.equal(round.found, 1);
  assert.ok(round.total >= 6);
  assert.ok(round.next && round.next.id !== 'forest-waystone' && round.next.hint, 'the next riddle is offered');
  const all = new Set(quietSigns(new Set()).next ? [] : []);
  assert.equal(quietSigns(all).found, 0);
  for (const id of discovered) assert.ok(quietSigns(discovered).found === 1 && id === 'forest-waystone');
});
