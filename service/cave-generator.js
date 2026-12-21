/**
 * Deterministic, bounded procedural cave floors.
 *
 * A floor is a pure function of (site_id, depth): the same entrance and depth
 * always produce the same rooms, corridors, monsters, resources, hazards and
 * loot. Generated floors are immutable and cached in a small LRU, so a long
 * expedition cannot grow memory without bound. The server owns every layout
 * decision; clients only paint the public projection they receive.
 */
import {
  CAVE_CONTRACT, CAVE_HAZARD_KINDS, CAVE_MONSTER_KINDS, CAVE_RELICS, CAVE_RESOURCE_KINDS,
  caveDepthScale, caveFloorSeed, caveSiteById,
} from '../src/gameplay-contracts.js';

const BOUNDS = CAVE_CONTRACT.bounds;
const FLOOR_RULES = CAVE_CONTRACT.floors;
const CORRIDOR = FLOOR_RULES.corridor_width;
const SITE_NAMES = ['ENTRANCE', 'NARROW WAYS', 'DEEP CHAMBER', 'SUNKEN GALLERIES', 'ROOTBOUND DEPTHS'];

function fail(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

/** Small deterministic PRNG with a stable stream per floor. */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const round = value => Math.round(value);
const between = (rng, min, max) => min + rng() * (max - min);
const rect = (x, y, width, height) => ({ x: round(x), y: round(y), width: round(width), height: round(height) });
const center = room => ({ x: room.x + room.width / 2, y: room.y + room.height / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function insideRect(point, room, inset = 0) {
  return point.x >= room.x + inset && point.x <= room.x + room.width - inset
    && point.y >= room.y + inset && point.y <= room.y + room.height - inset;
}

function overlap(a, b, gap = 0) {
  return a.x - gap < b.x + b.width && a.x + a.width + gap > b.x
    && a.y - gap < b.y + b.height && a.y + a.height + gap > b.y;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/** Walkable space is the union of chambers and corridors, shrunk by actor radius. */
export function isFloorWalkable(floor, point, radius = CAVE_CONTRACT.player.radius) {
  if (!floor || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
  const inside = rect => point.x >= rect.x + radius && point.x <= rect.x + rect.width - radius
    && point.y >= rect.y + radius && point.y <= rect.y + rect.height - radius;
  return floor.rooms.some(inside) || (floor.corridors ?? []).some(inside);
}

export function floorRectAt(floor, point) {
  if (!floor || !point) return null;
  return [...floor.rooms, ...(floor.corridors ?? [])].find(room => insideRect(point, room)) ?? null;
}

export function floorName(depth) {
  if (depth <= SITE_NAMES.length) return SITE_NAMES[depth - 1];
  if (depth < 10) return `${SITE_NAMES[4]} ${depth}`;
  return `ABYSS ${depth}`;
}

function placeInRoom(rng, room, margin = 36) {
  const width = Math.max(1, room.width - margin * 2);
  const height = Math.max(1, room.height - margin * 2);
  return { x: round(room.x + margin + rng() * width), y: round(room.y + margin + rng() * height) };
}

function generateRooms(rng, depth) {
  const rooms = [];
  const entryWidth = round(between(rng, 210, 250));
  const entryHeight = round(between(rng, 180, 230));
  const entry = rect(between(rng, 56, 84), between(rng, 90, BOUNDS.height - 90 - entryHeight), entryWidth, entryHeight);
  rooms.push(entry);
  const targetRooms = Math.min(FLOOR_RULES.room_max, FLOOR_RULES.room_min + Math.floor((depth - 1) / 3));
  const widthMax = 230, heightMax = 190, margin = 48;
  for (let attempt = 0; attempt < 320 && rooms.length < targetRooms; attempt += 1) {
    const width = round(between(rng, 142, widthMax));
    const height = round(between(rng, 122, heightMax));
    const candidate = rect(
      between(rng, margin, BOUNDS.width - margin - width),
      between(rng, margin, BOUNDS.height - margin - height),
      width, height,
    );
    if (rooms.some(room => overlap(room, candidate, 26))) continue;
    rooms.push(candidate);
  }
  // Deterministic fallback slots keep the room count stable even if rejection
  // sampling runs out of space on a cramped seed.
  const fallback = [
    [660, 70, 210, 160], [670, 470, 210, 170], [390, 80, 190, 150],
    [390, 490, 190, 150], [480, 280, 200, 150], [70, 540, 180, 140],
  ];
  for (const [x, y, width, height] of fallback) {
    if (rooms.length >= targetRooms) break;
    const candidate = rect(x, y, width, height);
    if (rooms.some(room => overlap(room, candidate, 20))) continue;
    if (candidate.x + candidate.width > BOUNDS.width - 30 || candidate.y + candidate.height > BOUNDS.height - 30) continue;
    rooms.push(candidate);
  }
  return rooms;
}

function connectRooms(rng, rooms, depth) {
  const corridors = [];
  const edges = [];
  for (let a = 0; a < rooms.length; a += 1) {
    for (let b = a + 1; b < rooms.length; b += 1) {
      edges.push({ a, b, distance: distance(center(rooms[a]), center(rooms[b])) });
    }
  }
  edges.sort((left, right) => left.distance - right.distance || left.a - right.a || left.b - right.b);
  const parent = rooms.map((_, index) => index);
  const find = value => (parent[value] === value ? value : (parent[value] = find(parent[value])));
  const chosen = [];
  for (const edge of edges) {
    const ra = find(edge.a), rb = find(edge.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    chosen.push(edge);
  }
  // One or two extra links give deeper floors loops instead of dead-end trees.
  const extras = depth >= 3 ? 2 : 1;
  let loops = 0;
  for (const edge of edges) {
    if (loops >= extras) break;
    if (chosen.includes(edge) || edge.distance > 430) continue;
    chosen.push(edge); loops += 1;
  }
  for (const edge of chosen) {
    const from = center(rooms[edge.a]), to = center(rooms[edge.b]);
    const half = CORRIDOR / 2;
    corridors.push(rect(Math.min(from.x, to.x), from.y - half, Math.max(Math.abs(to.x - from.x), 2), CORRIDOR));
    corridors.push(rect(to.x - half, Math.min(from.y, to.y), CORRIDOR, Math.max(Math.abs(to.y - from.y), 2)));
  }
  return corridors;
}

function buildTorches(rng, rooms, entry, exit, descent) {
  const torches = [];
  for (const room of rooms) {
    const candidates = [
      { x: room.x + 30, y: room.y + 30 }, { x: room.x + room.width - 30, y: room.y + 30 },
      { x: room.x + 30, y: room.y + room.height - 30 }, { x: room.x + room.width - 30, y: room.y + room.height - 30 },
    ];
    for (const corner of candidates) {
      if (torches.length >= FLOOR_RULES.max_torches) break;
      if (distance(corner, exit) < 46 || distance(corner, descent) < 46) continue;
      if (torches.some(torch => distance(torch, corner) < 70)) continue;
      if (rng() < 0.42) continue;
      torches.push({ x: corner.x, y: corner.y, radius: round(between(rng, 130, 170)) });
      if (rng() < 0.5) break;
    }
  }
  if (!torches.length) {
    torches.push({ x: entry.x, y: Math.max(28, entry.y - 60), radius: 160 });
  }
  return torches;
}

function placeProp(rng, rooms, avoid, existing, kindPool) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const room = rooms[Math.floor(rng() * rooms.length)];
    const point = placeInRoom(rng, room, 42);
    if (avoid.some(item => distance(point, item) < (item.radius ?? 50))) continue;
    if (existing.some(item => distance(point, item) < 44)) continue;
    return { kind: kindPool[Math.floor(rng() * kindPool.length)], x: point.x, y: point.y };
  }
  return null;
}

function monsterStats(kind, depth) {
  const base = CAVE_MONSTER_KINDS[kind];
  const scale = caveDepthScale(depth);
  return {
    hp: Math.max(1, round(base.hp * scale)),
    damage: Math.min(40, Math.max(1, round(base.damage * scale))),
    speed: Math.min(110, Math.max(30, round(base.speed * (1 + (scale - 1) * 0.25)))),
    aggro: base.aggro, range: base.range, cooldownMs: base.cooldown_ms,
    reward: Math.min(20, Math.max(1, round(base.reward * scale))),
    xp: Math.max(1, round(base.xp * scale)),
    boss: base.boss,
  };
}

function generateMonsters(rng, rooms, entryRoom, depth, avoid) {
  const count = Math.min(FLOOR_RULES.max_monsters, FLOOR_RULES.min_monsters + Math.floor(depth / 2));
  const nonEntry = rooms.filter(room => room !== entryRoom);
  const pool = Object.entries(CAVE_MONSTER_KINDS)
    .filter(([, base]) => !base.boss && base.min_depth <= depth)
    .map(([kind]) => kind);
  const monsters = [];
  const bossDepth = depth % FLOOR_RULES.boss_every === 0;
  const kinds = [];
  if (bossDepth) kinds.push(depth >= 10 ? 'warden' : 'grizzly');
  while (kinds.length < count) {
    // Deeper floors lean toward tougher kinds while keeping some variety.
    const index = Math.floor(rng() * pool.length);
    kinds.push(pool[index]);
  }
  const entry = center(entryRoom);
  const counters = new Map();
  for (const kind of kinds) {
    let placed = null;
    for (let attempt = 0; attempt < 120 && !placed; attempt += 1) {
      const relax = attempt > 70;
      const room = nonEntry.length ? nonEntry[Math.floor(rng() * nonEntry.length)] : entryRoom;
      const point = placeInRoom(rng, room, relax ? 28 : 40);
      if (distance(point, entry) < (relax ? 110 : 150)) continue;
      if (avoid.some(item => distance(point, item) < (item.radius ?? 60) + (relax ? 10 : 34))) continue;
      if (monsters.some(monster => distance(point, monster) < (relax ? 34 : 64))) continue;
      placed = point;
    }
    if (!placed) {
      // Guaranteed fallback inside the largest non-entry room.
      const room = nonEntry.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? entryRoom;
      placed = placeInRoom(rng, room, 36);
    }
    const occurrence = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, occurrence);
    const stats = monsterStats(kind, depth);
    monsters.push({ id: `${kind}-${occurrence}`, kind, x: placed.x, y: placed.y, ...stats });
  }
  return monsters;
}

function generateResources(rng, rooms, entryRoom, depth, avoid) {
  const count = Math.min(FLOOR_RULES.max_resources, 2 + (depth >= 2 ? 1 : 0) + (depth >= 4 ? 1 : 0));
  const kinds = ['herb', 'ore'];
  if (depth >= 2) kinds.push('crystal');
  if (depth >= 4) kinds.push('crystal');
  const entry = center(entryRoom);
  const resources = [];
  for (let index = 0; index < count; index += 1) {
    const kind = kinds[index % kinds.length];
    const base = CAVE_RESOURCE_KINDS[kind];
    let placed = null;
    for (let attempt = 0; attempt < 100 && !placed; attempt += 1) {
      const allowEntry = index === 0 && attempt < 40;
      const pool = allowEntry ? rooms : rooms.filter(room => room !== entryRoom);
      const room = (pool.length ? pool : rooms)[Math.floor(rng() * (pool.length || rooms.length))];
      const point = placeInRoom(rng, room, 38);
      if (distance(point, entry) < 105) continue;
      if (avoid.some(item => distance(point, item) < (item.radius ?? 52) + 22)) continue;
      if (resources.some(item => distance(point, item) < 60)) continue;
      placed = point;
    }
    if (!placed) placed = placeInRoom(rng, rooms[Math.floor(rng() * rooms.length)], 40);
    const variant = kind === 'ore' ? base.variants[Math.floor(rng() * base.variants.length)] : null;
    const depthBonus = Math.min(4, Math.floor((depth - 1) / 4));
    resources.push({
      id: `resource-${index + 1}`, kind, variant, label: base.label,
      x: placed.x, y: placed.y,
      credits: base.credits + depthBonus, xp: base.xp + Math.min(8, depth - 1), item: base.item,
    });
  }
  return resources;
}

function generateHazards(rng, rooms, entryRoom, depth, avoid) {
  if (depth < 2) return [];
  const count = Math.min(FLOOR_RULES.max_hazards, 1 + Math.floor(depth / 4));
  const pool = Object.entries(CAVE_HAZARD_KINDS).filter(([, base]) => base.min_depth <= depth);
  const nonEntry = rooms.filter(room => room !== entryRoom);
  const entry = center(entryRoom);
  const hazards = [];
  for (let index = 0; index < count; index += 1) {
    const [kind, base] = pool[Math.floor(rng() * pool.length)];
    const radius = base.radius + (depth >= 6 ? 6 : 0);
    let placed = null;
    for (let attempt = 0; attempt < 80 && !placed; attempt += 1) {
      const poolRooms = nonEntry.length ? nonEntry : rooms;
      const room = poolRooms[Math.floor(rng() * poolRooms.length)];
      const point = placeInRoom(rng, room, radius + 18);
      if (distance(point, entry) < 150) continue;
      if (avoid.some(item => distance(point, item) < (item.radius ?? 56) + radius)) continue;
      if (hazards.some(item => distance(point, item) < item.radius + radius + 30)) continue;
      placed = point;
    }
    if (!placed) {
      // Guarantee the floor's hazard budget by falling back to the room that
      // is farthest from the entry, clear of the entry radius.
      const room = (nonEntry.length ? nonEntry : rooms)
        .slice().sort((a, b) => distance(center(b), entry) - distance(center(a), entry))[0] ?? entryRoom;
      const fallback = placeInRoom(rng, room, radius + 18);
      if (distance(fallback, entry) >= 130 && !hazards.some(item => distance(fallback, item) < item.radius + radius)) placed = fallback;
    }
    if (!placed) continue;
    hazards.push({
      id: `hazard-${index + 1}`, kind, label: base.label, x: placed.x, y: placed.y, radius,
      damage: Math.min(14, base.damage + Math.floor(depth / 5)), cooldown_ms: 1000,
    });
  }
  return hazards;
}

function generateRelic(rng, rooms, entryRoom, depth, avoid) {
  if (depth < 4) return null;
  if (depth % 4 !== 0 && rng() >= 0.35) return null;
  const relic = CAVE_RELICS[Math.floor(rng() * CAVE_RELICS.length)];
  const nonEntry = rooms.filter(room => room !== entryRoom);
  const room = (nonEntry.length ? nonEntry : rooms)[Math.floor(rng() * (nonEntry.length || rooms.length))];
  let placed = null;
  for (let attempt = 0; attempt < 60 && !placed; attempt += 1) {
    const point = placeInRoom(rng, room, 42);
    if (avoid.some(item => distance(point, item) < (item.radius ?? 52) + 18)) continue;
    placed = point;
  }
  if (!placed) placed = placeInRoom(rng, room, 44);
  return {
    id: `relic-${depth}`, relic_id: relic.id, name: relic.name, x: placed.x, y: placed.y,
    credits: Math.min(30, 8 + depth), xp: Math.min(70, 20 + depth * 2),
  };
}

function generateChests(rng, rooms, entryRoom, depth, avoid) {
  const chests = [];
  if (depth === 2) chests.push({ weapon: 'iron', credits: 0, xp: 0 });
  else if (depth === 3) chests.push({ weapon: 'caveforged', credits: 0, xp: 0 });
  else if (depth >= 4 && depth % 3 === 0) chests.push({ weapon: null, credits: Math.min(40, 8 + depth * 2), xp: Math.min(60, 15 + depth * 2) });
  const nonEntry = rooms.filter(room => room !== entryRoom);
  return chests.map((chest, index) => {
    const room = (nonEntry.length ? nonEntry : rooms)[Math.floor(rng() * (nonEntry.length || rooms.length))];
    let placed = null;
    for (let attempt = 0; attempt < 60 && !placed; attempt += 1) {
      const point = placeInRoom(rng, room, 42);
      if (avoid.some(item => distance(point, item) < (item.radius ?? 50) + 22)) continue;
      placed = point;
    }
    if (!placed) placed = placeInRoom(rng, room, 42);
    return { id: `chest-${depth}-${index + 1}`, ...chest, x: placed.x, y: placed.y };
  });
}

/** LRU cache keyed by site and depth. */
export class CaveFloorCache {
  constructor(max = CAVE_CONTRACT.floor_cache_size) {
    this.max = max;
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    const value = this.entries.get(key);
    if (value === undefined) { this.misses += 1; return undefined; }
    this.entries.delete(key); this.entries.set(key, value); this.hits += 1;
    return value;
  }

  set(key, value) {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value);
    return value;
  }

  stats() { return { size: this.entries.size, max: this.max, hits: this.hits, misses: this.misses }; }
  clear() { this.entries.clear(); this.hits = 0; this.misses = 0; }
}

export const caveFloorCache = new CaveFloorCache(CAVE_CONTRACT.floor_cache_size);

/**
 * Generates (or returns from cache) the immutable layout for one entrance and
 * depth. Unknown sites and out-of-range depths are rejected rather than
 * silently clamped, so clients cannot probe unbounded floors.
 */
export function generateCaveFloor(siteId, depth, cache = caveFloorCache) {
  if (!caveSiteById(siteId)) throw fail('CAVE_UNKNOWN_SITE', 'That cave entrance is not known', 404);
  if (!Number.isInteger(depth) || depth < 1 || depth > CAVE_CONTRACT.max_depth) {
    throw fail('CAVE_DEPTH_LIMIT', `Caves go as deep as depth ${CAVE_CONTRACT.max_depth}`, 409);
  }
  const key = `${siteId}:${depth}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const seed = caveFloorSeed(siteId, depth);
  const rng = mulberry32(seed);
  const rooms = generateRooms(rng, depth);
  const entryRoom = rooms[0];
  const entry = center(entryRoom);
  const exit = { x: round(entry.x - 48), y: round(entry.y) };
  // Descent goes in the room farthest from the entrance so reaching it takes
  // a real walk through the floor.
  let descentRoom = rooms[1] ?? entryRoom;
  let bestDistance = -1;
  for (const room of rooms.slice(1)) {
    const candidate = center(room);
    const value = distance(candidate, entry);
    if (value > bestDistance) { bestDistance = value; descentRoom = room; }
  }
  const descent = center(descentRoom);
  descent.x = round(descent.x); descent.y = round(descent.y);
  const corridors = connectRooms(rng, rooms, depth);
  const torches = buildTorches(rng, rooms, entry, exit, descent);
  const kindPool = depth <= 2
    ? ['bones', 'rubble', 'crystal', 'moss', 'stalagmite']
    : ['bones', 'rubble', 'crystal', 'crate', 'pillar', 'stalagmite', 'water', 'support', 'cart'];
  const fixedAvoid = [
    { ...entry, radius: 62 }, { ...exit, radius: 62 }, { ...descent, radius: 62 },
    ...torches.map(torch => ({ ...torch, radius: 34 })),
  ];
  const props = [];
  const propTarget = Math.min(FLOOR_RULES.max_props, 6 + depth);
  for (let index = 0; index < propTarget; index += 1) {
    const prop = placeProp(rng, rooms, fixedAvoid, props, kindPool);
    if (prop) props.push(prop);
  }
  const hazards = generateHazards(rng, rooms, entryRoom, depth, [
    { ...entry, radius: 70 }, { ...exit, radius: 70 }, { ...descent, radius: 70 },
    ...torches.map(torch => ({ ...torch, radius: 30 })), ...props.map(prop => ({ ...prop, radius: 28 })),
  ]);
  const resources = generateResources(rng, rooms, entryRoom, depth, [
    { ...entry, radius: 70 }, { ...exit, radius: 60 }, { ...descent, radius: 60 },
    ...hazards.map(hazard => ({ ...hazard, radius: hazard.radius + 16 })),
    ...props.map(prop => ({ ...prop, radius: 30 })),
  ]);
  const relic = generateRelic(rng, rooms, entryRoom, depth, [
    { ...entry, radius: 70 }, { ...exit, radius: 60 }, { ...descent, radius: 60 },
    ...hazards.map(hazard => ({ ...hazard, radius: hazard.radius + 12 })),
    ...resources.map(resource => ({ ...resource, radius: 40 })),
  ]);
  const monsters = generateMonsters(rng, rooms, entryRoom, depth, [
    { ...entry, radius: 96 }, { ...exit, radius: 60 }, { ...descent, radius: 60 },
    ...hazards.map(hazard => ({ ...hazard, radius: hazard.radius + 14 })),
    ...resources.map(resource => ({ ...resource, radius: 36 })),
    ...(relic ? [{ ...relic, radius: 40 }] : []),
  ]);
  const chests = generateChests(rng, rooms, entryRoom, depth, [
    { ...entry, radius: 70 }, { ...exit, radius: 60 }, { ...descent, radius: 60 },
    ...hazards.map(hazard => ({ ...hazard, radius: hazard.radius + 14 })),
    ...resources.map(resource => ({ ...resource, radius: 36 })),
    ...monsters.map(monster => ({ ...monster, radius: 44 })),
  ]);
  const floor = deepFreeze({
    floor_id: `${siteId}:${depth}`,
    site_id: siteId, seed, depth, level: depth, name: floorName(depth),
    ambient: Math.max(0.04, Number((0.18 - (depth - 1) * 0.015).toFixed(3))),
    bounds: { ...BOUNDS },
    entry: { x: round(entry.x), y: round(entry.y) },
    exit, descent,
    rooms: rooms.map(room => ({ ...room })),
    corridors,
    torches, props, hazards, resources, monsters, chests, relic,
    required: monsters.length,
  });
  return cache.set(key, floor);
}

/** Public projection served with a run; carries no monster health or AI. */
export function publicFloorLayout(floor) {
  return {
    floor_id: floor.floor_id, site_id: floor.site_id, seed: floor.seed,
    depth: floor.depth, level: floor.depth, name: floor.name, ambient: floor.ambient,
    bounds: { ...floor.bounds }, entry: { ...floor.entry }, exit: { ...floor.exit },
    descent: floor.descent ? { ...floor.descent } : null,
    rooms: floor.rooms.map(room => ({ ...room })),
    corridors: floor.corridors.map(corridor => ({ ...corridor })),
    torches: floor.torches.map(torch => ({ ...torch })),
    props: floor.props.map(prop => ({ ...prop })),
    hazards: floor.hazards.map(hazard => ({ ...hazard })),
    resources: floor.resources.map(resource => ({ ...resource })),
    chests: floor.chests.map(chest => ({ id: chest.id, x: chest.x, y: chest.y })),
    relic: floor.relic ? { ...floor.relic } : null,
  };
}
