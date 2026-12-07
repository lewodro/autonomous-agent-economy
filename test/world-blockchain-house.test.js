import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILDINGS, LANDMARKS, MAP, PATHS, WALLS, collides, isNaturalGround,
} from '../web/dist/world/map.js';
import {
  BLOCKCHAIN_BRIEFING_INTERACTION, BLOCKCHAIN_BRIEFING_RADIUS, BLOCKCHAIN_BRIEFING_SIGN,
  BLOCKCHAIN_EXHIBITS, BLOCKCHAIN_HOUSE, BLOCKCHAIN_HOUSE_DOOR, BLOCKCHAIN_HOUSE_GARDENS,
  BLOCKCHAIN_HOUSE_INTERACTION, BLOCKCHAIN_HOUSE_RADIUS, BLOCKCHAIN_HOUSE_ROADS,
  BLOCKCHAIN_INTERIOR, BLOCKCHAIN_INTERIOR_EXHIBITS, BLOCKCHAIN_INTERIOR_WALLS,
  BLOCKCHAIN_RESEARCH_DOOR, BLOCKCHAIN_RESEARCH_INTERACTION,
  blockchainExhibitById, nearInteriorPoint,
} from '../web/dist/world/blockchain-house.js';
import {
  RESEARCH_AGENTS, RESEARCH_WING, RESEARCH_WING_FURNITURE, RESEARCH_WING_WALLS,
  RESEARCH_WORKSTATIONS, nearResearchPoint, researchStationById,
} from '../web/dist/world/research-wing.js';
import {
  SCENIC_CLEARINGS, SCENIC_OBSTACLES, SCENIC_SITE_BY_ID, SCENIC_SITES, SCENIC_TRAILS,
  inScenicClearing,
} from '../web/dist/world/scenery.js';
import { HIDDEN_COMPANION } from '../web/dist/world/companion.js';
import { CITY_MAP_MARKERS, DISCOVERY_SITES, minimapMarkers } from '../web/dist/world/explore.js';
import { inDuskfallVerge } from '../web/dist/world/duskfall.js';
import { roadKind } from '../web/dist/world/road-art.js';

const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x
  && a.y < b.y + b.height && a.y + a.height > b.y;
const touches = (a, b, pad = 2) => a.x <= b.x + b.width + pad && a.x + a.width + pad >= b.x
  && a.y <= b.y + b.height + pad && a.y + a.height + pad >= b.y;

function overworldReachable(step = 8) {
  const start = { x: Math.round(MAP.spawn.x / step), y: Math.round(MAP.spawn.y / step) };
  const seen = new Set([`${start.x},${start.y}`]);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const point = queue[index];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = { x: point.x + dx, y: point.y + dy };
      const key = `${next.x},${next.y}`;
      if (!seen.has(key) && !collides({ x: next.x * step, y: next.y * step })) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return { step, seen };
}

function reachableNear(cells, target, radius) {
  return [...cells.seen].some(key => {
    const [x, y] = key.split(',').map(Number);
    return Math.hypot(x * cells.step - target.x, y * cells.step - target.y) <= radius;
  });
}

function interiorBlocked(x, y, radius = 10) {
  if (x < 18 || x > BLOCKCHAIN_INTERIOR.width - 18 || y < 74 || y > BLOCKCHAIN_INTERIOR.height - 18) return true;
  return BLOCKCHAIN_INTERIOR_WALLS.some(wall =>
    x + radius > wall.x && x - radius < wall.x + wall.width
    && y + radius > wall.y && y - radius < wall.y + wall.height);
}

function interiorReachable(step = 8) {
  const start = {
    x: Math.round(BLOCKCHAIN_INTERIOR.spawn.x / step),
    y: Math.round(BLOCKCHAIN_INTERIOR.spawn.y / step),
  };
  const seen = new Set([`${start.x},${start.y}`]);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const point = queue[index];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = { x: point.x + dx, y: point.y + dy };
      const key = `${next.x},${next.y}`;
      if (!seen.has(key) && !interiorBlocked(next.x * step, next.y * step)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return { step, seen };
}

test('the Blockchain House is an authored, solid, reachable institution', () => {
  const building = BUILDINGS.find(value => value.custom === 'blockchain-house');
  assert.ok(building, 'the house is part of the shared building list');
  assert.equal(building.x, BLOCKCHAIN_HOUSE.x);
  assert.equal(building.y, BLOCKCHAIN_HOUSE.y);
  assert.equal(building.width, BLOCKCHAIN_HOUSE.width);
  assert.equal(building.height, BLOCKCHAIN_HOUSE.height);
  assert.equal(collides({ x: BLOCKCHAIN_HOUSE.x + 20, y: BLOCKCHAIN_HOUSE.y + 20 }), true);
  assert.equal(collides(BLOCKCHAIN_HOUSE_DOOR), false, 'the door sits on walkable ground');
  assert.equal(collides(BLOCKCHAIN_HOUSE_INTERACTION), false, 'the interaction point is outside the footprint');
  assert.ok(BLOCKCHAIN_HOUSE_DOOR.y >= BLOCKCHAIN_HOUSE.y + BLOCKCHAIN_HOUSE.height);
  assert.ok(BLOCKCHAIN_HOUSE_INTERACTION.y > BLOCKCHAIN_HOUSE_DOOR.y);
  for (const bed of BLOCKCHAIN_HOUSE_GARDENS) {
    assert.equal(intersects(bed, { ...BLOCKCHAIN_HOUSE_INTERACTION, width: 1, height: 1 }), false,
      'planted beds never cover the entrance interaction');
    assert.ok(WALLS.some(wall => wall.x === bed.x && wall.y === bed.y && wall.width === bed.width && wall.height === bed.height),
      'planted beds keep matching collision geometry');
  }
  // Every forecourt rectangle is a real path entry, not decoration-only art.
  for (const road of BLOCKCHAIN_HOUSE_ROADS) {
    assert.ok(PATHS.some(path => path.x === road.x && path.y === road.y
      && path.width === road.width && path.height === road.height), 'house road is part of the walkable network');
  }
  const eastRoad = PATHS.find(path => path.x === 1152 && path.y === 420 && path.width === 592 && path.height === 84);
  assert.ok(eastRoad, 'the existing east road is preserved');
  assert.ok(BLOCKCHAIN_HOUSE_ROADS.some(road => touches(road, eastRoad)), 'the house spur joins the east road');
  const cells = overworldReachable();
  assert.equal(reachableNear(cells, BLOCKCHAIN_HOUSE_INTERACTION, BLOCKCHAIN_HOUSE_RADIUS), true,
    'the house entrance is reachable on foot from the plaza spawn');
  const landmark = LANDMARKS.find(value => value.id === 'blockchain-house');
  assert.ok(landmark, 'the house exposes one public interaction');
  assert.equal(landmark.type, 'zone');
});

test('Blockchain House exhibits are distinct, read-only and reuse public pages', () => {
  assert.equal(BLOCKCHAIN_EXHIBITS.length, 6);
  assert.equal(new Set(BLOCKCHAIN_EXHIBITS.map(exhibit => exhibit.id)).size, BLOCKCHAIN_EXHIBITS.length);
  for (const exhibit of BLOCKCHAIN_EXHIBITS) {
    assert.ok(exhibit.label.length > 4);
    assert.ok(exhibit.summary.length > 20);
    assert.ok(exhibit.body.length >= 3);
    assert.equal(blockchainExhibitById(exhibit.id)?.label, exhibit.label);
    if (exhibit.link) {
      assert.ok(['/treasury', '/market-research'].includes(exhibit.link.href), 'links reuse existing public pages');
      assert.equal(exhibit.link.href.startsWith('/api/'), false, 'no exhibit calls a private backend');
    }
  }
  assert.equal(BLOCKCHAIN_EXHIBITS.filter(exhibit => exhibit.link).length, 2, 'the treasury and market desk carry public links');
  const treasury = blockchainExhibitById('treasury-directory');
  assert.ok(treasury?.body.some(line => line.includes('does not hold a second ledger')));
  assert.ok(treasury?.body.some(line => line.includes('does not') && line.includes('withdrawals')));
  const markets = blockchainExhibitById('agent-markets');
  assert.ok(markets?.body.some(line => line.includes('SHA-256')));
  assert.ok(markets?.body.some(line => line.includes('No wallet is connected')));
});

test('the interior is walkable and every station has a reachable interaction point', () => {
  assert.equal(interiorBlocked(BLOCKCHAIN_INTERIOR.spawn.x, BLOCKCHAIN_INTERIOR.spawn.y), false);
  assert.equal(interiorBlocked(BLOCKCHAIN_INTERIOR.exit.x, BLOCKCHAIN_INTERIOR.exit.y), false);
  assert.equal(BLOCKCHAIN_INTERIOR_EXHIBITS.length, BLOCKCHAIN_EXHIBITS.length);
  assert.deepEqual(
    BLOCKCHAIN_INTERIOR_EXHIBITS.map(exhibit => exhibit.id).sort(),
    BLOCKCHAIN_EXHIBITS.map(exhibit => exhibit.id).sort(),
  );
  for (const exhibit of BLOCKCHAIN_INTERIOR_EXHIBITS) {
    assert.equal(interiorBlocked(exhibit.position.x, exhibit.position.y), false,
      `${exhibit.id} interaction point must stand on the floor`);
    assert.equal(nearInteriorPoint(BLOCKCHAIN_INTERIOR.spawn, exhibit.position, 900), true);
  }
  const cells = interiorReachable();
  for (const exhibit of BLOCKCHAIN_INTERIOR_EXHIBITS) {
    assert.equal(reachableNear(cells, exhibit.position, BLOCKCHAIN_INTERIOR.interactionRadius), true,
      `${exhibit.id} must be reachable inside the hall`);
  }
  assert.equal(reachableNear(cells, BLOCKCHAIN_INTERIOR.exit, BLOCKCHAIN_INTERIOR.exitRadius), true,
    'the exit threshold must be reachable');
  // The outer walls keep the visitor inside; the south wall has one real door gap.
  assert.ok(BLOCKCHAIN_INTERIOR_WALLS.some(wall => wall.y === 480 && wall.x === 0));
  assert.ok(BLOCKCHAIN_INTERIOR_WALLS.some(wall => wall.y === 480 && wall.x === 448));
  assert.equal(BLOCKCHAIN_INTERIOR_WALLS.some(wall => wall.y === 480 && wall.x < BLOCKCHAIN_INTERIOR.exit.x && wall.x + wall.width > BLOCKCHAIN_INTERIOR.exit.x), false,
    'the exit column stays open');
});

test('the main hall has a reachable research-wing door that is not an exhibit', () => {
  assert.equal(interiorBlocked(BLOCKCHAIN_RESEARCH_INTERACTION.x, BLOCKCHAIN_RESEARCH_INTERACTION.y), false,
    'the research-wing interaction point stands on the hall floor');
  const cells = interiorReachable();
  assert.equal(reachableNear(cells, BLOCKCHAIN_RESEARCH_INTERACTION, 44), true,
    'the research-wing door is reachable from the hall spawn');
  assert.equal(BLOCKCHAIN_INTERIOR_EXHIBITS.some(exhibit => exhibit.id === 'research-wing'), false,
    'the door is an ordinary door, not an exhibit');
  assert.ok(BLOCKCHAIN_RESEARCH_DOOR.x >= BLOCKCHAIN_INTERIOR.width - 34,
    'the door is painted on the east wall');
  // Five original exhibits plus the merged Agent Markets desk; the research
  // wing is a separate connected room, not a seventh exhibit.
  assert.equal(BLOCKCHAIN_EXHIBITS.length, 6, 'six exhibits; the research wing is a separate connected room');
});

test('the research briefing lectern is reachable and is not a seventh exhibit', () => {
  assert.equal(interiorBlocked(BLOCKCHAIN_BRIEFING_SIGN.x, BLOCKCHAIN_BRIEFING_SIGN.y), false,
    'the lectern stands on open floor');
  assert.equal(interiorBlocked(BLOCKCHAIN_BRIEFING_INTERACTION.x, BLOCKCHAIN_BRIEFING_INTERACTION.y), false,
    'the briefing interaction point stands on the hall floor');
  assert.ok(BLOCKCHAIN_BRIEFING_RADIUS > 20 && BLOCKCHAIN_BRIEFING_RADIUS < BLOCKCHAIN_INTERIOR.interactionRadius + 20,
    'the briefing uses a small, local reach radius');
  assert.equal(nearInteriorPoint(BLOCKCHAIN_BRIEFING_INTERACTION, BLOCKCHAIN_BRIEFING_SIGN, 60), true,
    'the lectern and its interaction point are the same station');
  const cells = interiorReachable();
  assert.equal(reachableNear(cells, BLOCKCHAIN_BRIEFING_INTERACTION, BLOCKCHAIN_BRIEFING_RADIUS), true,
    'the briefing lectern is reachable from the hall spawn');
  assert.equal(BLOCKCHAIN_INTERIOR_EXHIBITS.some(exhibit => exhibit.id === 'briefing'), false,
    'the briefing is a sign, not an exhibit');
  assert.equal(BLOCKCHAIN_EXHIBITS.some(exhibit => exhibit.id === 'briefing'), false,
    'the six-exhibit contract is unchanged');
});

test('the research wing has six distinct, reachable workstations and three agents', () => {
  assert.equal(RESEARCH_WORKSTATIONS.length, 6);
  assert.equal(new Set(RESEARCH_WORKSTATIONS.map(station => station.id)).size, 6);
  assert.deepEqual(
    RESEARCH_WORKSTATIONS.map(station => station.id).sort(),
    ['analyst', 'observatory', 'performance', 'quant', 'trader', 'verification'],
  );
  assert.equal(RESEARCH_AGENTS.length, 3);
  assert.deepEqual(RESEARCH_AGENTS.map(agent => agent.id).sort(), ['analyst', 'quant', 'trader']);
  for (const station of RESEARCH_WORKSTATIONS) {
    assert.equal(researchStationById(station.id)?.label, station.label);
    assert.ok(station.label.length > 3);
    assert.ok(station.short.length > 8);
    assert.equal(researchWingBlocked(station.interaction.x, station.interaction.y), false,
      `${station.id} interaction point must stand on the floor`);
    if (station.agent) {
      assert.ok(RESEARCH_AGENTS.some(agent => agent.id === station.agent),
        `${station.id} has one of the three agents at its desk`);
    }
  }
  const cells = researchWingReachable();
  assert.equal(reachableNear(cells, RESEARCH_WING.spawn, 8), true);
  assert.equal(reachableNear(cells, RESEARCH_WING.exit, RESEARCH_WING.exitRadius), true,
    'the door back to the hall is reachable');
  for (const station of RESEARCH_WORKSTATIONS) {
    assert.equal(reachableNear(cells, station.interaction, RESEARCH_WING.interactionRadius), true,
      `${station.id} must be reachable inside the wing`);
  }
  // Furniture and desks are solid but never bury an interaction point.
  for (const station of RESEARCH_WORKSTATIONS) {
    for (const solid of [...RESEARCH_WORKSTATIONS, ...RESEARCH_WING_FURNITURE]) {
      if (solid === station) continue;
      const inside = station.interaction.x > solid.x && station.interaction.x < solid.x + solid.width
        && station.interaction.y > solid.y && station.interaction.y < solid.y + solid.height;
      assert.equal(inside, false, `${station.id} is not trapped inside another object`);
    }
  }
});

function researchWingBlocked(x, y, radius = 11) {
  if (x < 18 || x > RESEARCH_WING.width - 18 || y < 74 || y > RESEARCH_WING.height - 18) return true;
  return [...RESEARCH_WING_WALLS, ...RESEARCH_WORKSTATIONS, ...RESEARCH_WING_FURNITURE].some(solid =>
    x + radius > solid.x && x - radius < solid.x + solid.width
    && y + radius > solid.y && y - radius < solid.y + solid.height);
}

function researchWingReachable(step = 8) {
  const start = {
    x: Math.round(RESEARCH_WING.spawn.x / step),
    y: Math.round(RESEARCH_WING.spawn.y / step),
  };
  const seen = new Set([`${start.x},${start.y}`]);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const point = queue[index];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = { x: point.x + dx, y: point.y + dy };
      const key = `${next.x},${next.y}`;
      if (!seen.has(key) && !researchWingBlocked(next.x * step, next.y * step)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return { step, seen };
}

test('scenic destinations are composed, connected and kept clear of decoration', () => {
  const publicSites = SCENIC_SITES.filter(site => !site.hidden);
  assert.ok(publicSites.length >= 8, 'at least eight public scenic destinations exist');
  assert.equal(new Set(SCENIC_SITES.map(site => site.id)).size, SCENIC_SITES.length);
  assert.equal(SCENIC_CLEARINGS.length, SCENIC_SITES.length);
  for (const site of publicSites) {
    assert.equal(collides(site.position), false, `${site.id} interaction must stand on walkable ground`);
    assert.equal(inScenicClearing(site.position), true, `${site.id} sits inside its authored clearing`);
    assert.ok(LANDMARKS.some(landmark => landmark.id === site.id), `${site.id} is a public landmark`);
    assert.equal(inDuskfallVerge(site.position), false, `${site.id} does not crowd Duskfall's entrance`);
  }
  // The hidden glade is a destination but never a journal or minimap entry.
  assert.equal(LANDMARKS.some(landmark => landmark.id === 'survey-glade'), false);
  assert.equal(DISCOVERY_SITES.some(site => site.id === 'survey-glade'), false);
  assert.equal(minimapMarkers(new Set()).some(marker => marker.id === 'survey-glade'), false);
  // No scenic clearing or obstacle may sit on another site's interaction point.
  for (const site of SCENIC_SITES) {
    for (const obstacle of SCENIC_OBSTACLES) {
      assert.equal(obstacle.x < site.position.x && obstacle.x + obstacle.width > site.position.x
        && obstacle.y < site.position.y && obstacle.y + obstacle.height > site.position.y, false,
      `${site.id} interaction cannot be buried inside solid scenery`);
    }
  }
  for (let index = 0; index < SCENIC_SITES.length; index++) {
    for (let other = index + 1; other < SCENIC_SITES.length; other++) {
      const a = SCENIC_SITES[index], b = SCENIC_SITES[other];
      assert.ok(Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) > 240,
        'scenic destinations stay far enough apart to read as separate places');
    }
  }
});

test('roads lose stonework gradually and scenic endpoints have organic soil surfaces', () => {
  const plaza=PATHS[0];
  assert.equal(roadKind(PATHS.find(path=>path.x===1152&&path.y===420),plaza),'urban');
  assert.equal(roadKind(PATHS.find(path=>path.x===176&&path.y===2628),plaza),'outskirts');
  assert.equal(roadKind(PATHS.find(path=>path.x===272&&path.y===1972),plaza),'trail');
  assert.equal(SCENIC_TRAILS.filter(path=>path.surface==='clearing').length,9,
    'each authored scenic place ends in a soft clearing rather than a square road pad');
});

test('every scenic trail belongs to one connected road network', () => {
  const all = [...PATHS, ...SCENIC_TRAILS];
  const startIndex = all.findIndex(path => path.x === 392 && path.y === 300 && path.width === 760 && path.height === 560);
  assert.ok(startIndex >= 0, 'the plaza anchors the road graph');
  const seen = new Set([startIndex]);
  const queue = [startIndex];
  for (let index = 0; index < queue.length; index++) {
    const current = all[queue[index]];
    for (let other = 0; other < all.length; other++) {
      if (seen.has(other)) continue;
      if (touches(current, all[other])) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  for (const trail of SCENIC_TRAILS) {
    const index = all.indexOf(trail);
    assert.ok(seen.has(index), `trail ${JSON.stringify(trail)} must connect to the plaza network`);
  }
  // Paths are walking surfaces, never collision boxes.
  for (const trail of SCENIC_TRAILS) {
    assert.equal(isNaturalGround({ x: trail.x + trail.width / 2, y: trail.y + trail.height / 2 }), false);
    assert.equal(WALLS.some(wall => wall.x === trail.x && wall.y === trail.y
      && wall.width === trail.width && wall.height === trail.height), false);
  }
});

test('the hidden companion stays off lists, minimap and the economy', () => {
  assert.equal(DISCOVERY_SITES.some(site => site.id === HIDDEN_COMPANION.id), false);
  assert.equal(CITY_MAP_MARKERS.some(marker => marker.id === HIDDEN_COMPANION.id), false);
  assert.equal(minimapMarkers(new Set()).some(marker => marker.id === HIDDEN_COMPANION.id), false);
  assert.ok(LANDMARKS.some(landmark => landmark.id === HIDDEN_COMPANION.id), 'the glade creature can still be interacted with');
  assert.equal(collides(HIDDEN_COMPANION.position), false);
  assert.equal(inScenicClearing(HIDDEN_COMPANION.position), true);
  assert.ok(HIDDEN_COMPANION.lines.length > 0 && HIDDEN_COMPANION.lines.length <= 4);
  const text = HIDDEN_COMPANION.lines.join(' ').toLowerCase();
  for (const forbidden of ['reward', 'credit', 'token', 'currency', 'claim', 'payout']) {
    assert.equal(text.includes(forbidden), false, `the companion never offers ${forbidden}`);
  }
  assert.equal(HIDDEN_COMPANION.name.toLowerCase().includes('claude'), false, 'the companion keeps an original in-world name');
});
