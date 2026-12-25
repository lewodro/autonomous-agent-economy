/**
 * Explorable woodland interiors around the existing forest-clearing and grove
 * gateways.
 *
 * The Aftergrowth city renders every outer exploration site as a gateway
 * arch. This module gives three of those gateways a real place on the other
 * side: an abandoned Mediterranean waystation in the forest clearing, a
 * ruined olive cloister in the Whispering Grove and a broken lantern chapel in
 * the Lantern Grove.
 *
 * Everything here is procedural, reuses the city's existing wall/ivy textures
 * and the project's low-poly geometry, and adds no external downloads. It only
 * paints and collides scenery: the gateways, discovery records, progression,
 * economy and agent route semantics stay elsewhere.
 */
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EXPLORATION_SITES, TREES } from '../map.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';
import type { Rect } from '../model.js';
import { cityTexture, Surfaces } from './city.js';
import { WILDERNESS_AREAS, WOODLAND_RECORDS, wildernessAreaAt, type WildernessArea } from './woodland.js';

export { WILDERNESS_AREAS, wildernessAreaAt };
export type { WildernessArea };

/** Collision rectangles in metres: [x, z, width, depth]. */
const SOLID: Readonly<Record<string, ReadonlyArray<readonly [number, number, number, number]>>> = {
  'forest-clearing': [
    // Broken gateway piers on the winding approach, east of the abandoned bus.
    [85.45, 32.1, 0.7, 0.8], [87.85, 32.1, 0.7, 0.8],
    // Dry-stone courtyard walls around the open clearing.
    [81.7, 32.8, 0.6, 3.4], [81.7, 35.8, 5.2, 0.6], [86.8, 34.0, 0.6, 2.3],
    // Cistern, abandoned camp under the old tree, crates, cold fire ring and waystone.
    [83.4, 33.7, 1.8, 1.8], [89.3, 34.5, 1.8, 1.4], [90.6, 33.7, 0.6, 0.6],
    [90.64, 33.14, 0.42, 0.42], [88.75, 35.85, 0.9, 0.9], [85.94, 35.02, 0.5, 0.35],
    // Olive and cypress trunks.
    [79.8, 34.6, 0.4, 0.4], [78.2, 36.6, 0.4, 0.4], [91.6, 34.4, 0.4, 0.4],
    [92.4, 37.4, 0.4, 0.4], [91.2, 31.0, 0.4, 0.4], [89.8, 26.8, 0.4, 0.4],
    [84.0, 32.5, 0.4, 0.4], [89.1, 32.2, 0.4, 0.4],
  ],
  'whispering-grove': [
    // Six broken cloister columns (the east and west bays stay open).
    [202.13, 73.98, 0.6, 0.6], [204.89, 73.86, 0.6, 0.6], [207.22, 75.34, 0.6, 0.6],
    [207.22, 81.26, 0.6, 0.6], [204.89, 82.74, 0.6, 0.6], [202.13, 82.62, 0.6, 0.6],
    // Dry well ring, boundary wall fragments, pilgrim camp and the whisper stone.
    // The south boundary keeps a 1.5 m gap where the connecting trail leaves.
    [203.1, 75.5, 2.2, 2.2], [200.2, 72.1, 6.6, 0.6], [200.0, 85.7, 3.9, 0.6], [205.4, 85.7, 0.8, 0.6],
    [210.9, 73.6, 0.6, 3.2], [198.7, 83.5, 1.8, 1.4], [200.0, 82.3, 0.6, 0.6],
    [209.2, 80.55, 0.6, 0.4],
    // Lantern posts, cypresses and olive trunks.
    [199.95, 79.95, 0.3, 0.3], [205.75, 80.85, 0.3, 0.3],
    [198.0, 73.5, 0.4, 0.4], [198.0, 82.7, 0.4, 0.4],
    [197.2, 71.1, 0.4, 0.4], [204.5, 69.9, 0.4, 0.4], [211.4, 72.5, 0.4, 0.4],
    [212.7, 84.3, 0.4, 0.4], [206.6, 87.1, 0.4, 0.4], [199.4, 88.0, 0.4, 0.4],
    [211.8, 74.4, 0.4, 0.4],
  ],
  'lantern-grove': [
    // Broken chapel walls leaving a 2.0 m doorway facing the path.
    [203.0, 103.8, 7.2, 0.9], [203.0, 104.0, 1.0, 3.8], [209.25, 104.0, 1.0, 3.8],
    [203.0, 107.2, 2.4, 0.9], [207.4, 107.2, 2.8, 0.9],
    // Altar, camp, low walls and the lantern path posts.
    [205.9, 104.9, 1.2, 0.6], [195.9, 114.1, 1.8, 1.4], [197.9, 115.0, 0.6, 0.6],
    [194.95, 115.95, 0.9, 0.9], [211.6, 104.4, 0.6, 7.6], [207.2, 113.5, 4.4, 0.6],
    [194.75, 111.75, 0.3, 0.3], [197.55, 108.35, 0.3, 0.3], [199.75, 111.95, 0.3, 0.3],
    [202.55, 108.25, 0.3, 0.3], [204.75, 110.55, 0.3, 0.3],
    // Cypresses and olive trunks.
    [194.2, 104.4, 0.4, 0.4], [194.3, 114.7, 0.4, 0.4], [202.6, 101.3, 0.4, 0.4],
    [208.5, 100.9, 0.4, 0.4], [212.8, 109.6, 0.4, 0.4], [208.0, 116.4, 0.4, 0.4],
    [198.8, 117.8, 0.4, 0.4], [201.4, 117.2, 0.4, 0.4],
  ],
};

/** Record fixtures are solid too: their plinths share the same collision list. */
const RECORD_SOLID = WOODLAND_RECORDS.map(record => [record.x, record.z,
  record.kind === 'waymark' ? 0.24 : 0.54, record.kind === 'waymark' ? 0.24 : 0.44] as const);

/** Collision rects in world units, appended to CITY_WALLS in navigation.ts. */
export const WILDERNESS_OBSTACLES: Rect[] = [...Object.values(SOLID).flat(), ...RECORD_SOLID].map(([x, z, width, depth]) => ({
  x: x * M, y: z * M, width: width * M, height: depth * M,
}));

/** Winding trail centrelines in metres; used for geometry and reachability tests. */
export const WILDERNESS_PATHS: Readonly<Record<string, ReadonlyArray<readonly [number, number]>>> = {
  'forest-clearing': [
    [87.0, 26.3], [87.5, 27.8], [87.8, 29.4], [87.6, 31.2], [87.1, 32.4],
    [86.55, 33.15], [86.0, 33.8], [86.0, 34.6],
  ],
  'forest-clearing:camp': [[87.1, 32.4], [87.0, 33.2], [87.7, 33.7], [88.6, 33.9], [89.4, 33.9]],
  'forest-clearing:waystone': [[86.55, 33.15], [86.2, 33.5], [86.05, 34.0], [86.05, 34.55]],
  'whispering-grove': [
    [197.8, 78.1], [199.6, 78.5], [201.2, 79.3], [203.0, 80.0], [205.0, 80.0],
    [206.8, 79.9], [208.2, 80.2], [208.65, 80.4],
  ],
  'whispering-grove:camp': [[199.6, 78.5], [198.8, 80.5], [199.0, 82.2], [199.4, 82.9]],
  // The pilgrim road joins the two eastern groves without returning to the loop.
  'whispering-grove:lantern-trail': [
    [204.4, 84.6], [204.5, 88.0], [204.0, 92.0], [202.0, 96.0],
    [199.0, 99.0], [197.0, 102.0], [195.0, 105.0], [193.8, 110.0],
  ],
  'lantern-grove': [
    [193.8, 110.0], [195.2, 110.6], [196.8, 109.8], [198.6, 110.3], [200.4, 110.9],
    [202.0, 110.2], [203.8, 109.7], [205.4, 109.2], [206.4, 108.4], [206.5, 106.4],
  ],
  'lantern-grove:camp': [[196.8, 109.8], [196.4, 112.4], [196.5, 113.5]],
};

const STONE = 0x9d9984, STONE_DARK = 0x6f6f63, STONE_LIGHT = 0xb3ae97,
  COPPER = 0x5f9a88, COPPER_DARK = 0x3f6f64, COPPER_LIGHT = 0x86bda8,
  WOOD = 0x5e503c, WOOD_DARK = 0x3f3527, CANVAS = 0x9a8f6f, CANVAS_DARK = 0x6f6750,
  EARTH = 0x8a7f65, EARTH_DARK = 0x6e644f, WATER = 0x3f6660, GLOW = 0xffcf80,
  OLIVE = 0x6f7a42, OLIVE_DARK = 0x545f32, CYPRESS = 0x33472c, TRUNK = 0x5b4c38;

function mulberry(seed: number): () => number {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function tinted(geometry: T.BufferGeometry, hex: number): T.BufferGeometry {
  const shape = geometry.index ? geometry.toNonIndexed() : geometry;
  const color = new T.Color(hex), count = shape.attributes.position!.count;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) { values[i * 3] = color.r; values[i * 3 + 1] = color.g; values[i * 3 + 2] = color.b; }
  shape.setAttribute('color', new T.BufferAttribute(values, 3));
  return shape;
}

function oliveGeometry(): T.BufferGeometry {
  const parts = [
    tinted(new T.CylinderGeometry(0.12, 0.2, 1.9, 6).translate(0, 0.95, 0), TRUNK),
    tinted(new T.IcosahedronGeometry(0.95, 0).scale(1.2, 0.78, 1.05).translate(0.1, 2.2, 0), OLIVE),
    tinted(new T.IcosahedronGeometry(0.78, 0).scale(1.05, 0.75, 0.95).translate(-0.62, 2.0, 0.22), OLIVE_DARK),
    tinted(new T.IcosahedronGeometry(0.72, 0).scale(1, 0.72, 1).translate(0.55, 2.58, -0.28), OLIVE),
    tinted(new T.IcosahedronGeometry(0.5, 0).scale(1, 0.6, 1).translate(-0.1, 2.95, 0.1), OLIVE_DARK),
  ];
  return mergeGeometries(parts, false)!;
}

function cypressGeometry(): T.BufferGeometry {
  const parts = [
    tinted(new T.CylinderGeometry(0.1, 0.16, 0.9, 5).translate(0, 0.45, 0), TRUNK),
    tinted(new T.ConeGeometry(0.56, 3.4, 6).translate(0, 2.45, 0), CYPRESS),
    tinted(new T.ConeGeometry(0.36, 1.1, 6).translate(0, 4.2, 0), CYPRESS),
  ];
  return mergeGeometries(parts, false)!;
}

function rubbleGeometry(): T.BufferGeometry {
  const shape = new T.DodecahedronGeometry(0.22, 0);
  shape.scale(1.2, 0.6, 0.9);
  return tinted(shape, 0xffffff);
}

interface Instances { olive: T.Matrix4[]; cypress: T.Matrix4[]; rubble: T.Matrix4[]; rubbleTints: T.Color[]; }

export interface WildernessView {
  update(x: number, z: number, camera: T.Camera, frustum?: T.Frustum): void;
  dispose(): void;
}

export function createWilderness(scene: T.Scene): WildernessView {
  const wallMaterial = new T.MeshStandardMaterial({ map: cityTexture(scene, 'wall'), vertexColors: true, roughness: 0.84, metalness: 0.02 });
  const ivyMaterial = new T.MeshLambertMaterial({ map: cityTexture(scene, 'ivy'), side: T.DoubleSide, alphaTest: 0.4, vertexColors: true });
  const copperMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.62 });
  const pathMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0.0, side: T.DoubleSide });
  const glowMaterial = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const waterMaterial = new T.MeshStandardMaterial({ color: WATER, roughness: 0.18, metalness: 0.32 });
  const treeMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.0 });
  const rubbleMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });

  const stone = new Surfaces(wallMaterial, 3);
  const copper = new Surfaces(copperMaterial, 1);
  const path = new Surfaces(pathMaterial, 1);
  const ivy = new Surfaces(ivyMaterial, 1, false);
  const glow = new Surfaces(glowMaterial, 1, false);

  const random = mulberry(0x7a1de5);
  const instances: Record<string, Instances> = {};
  for (const area of WILDERNESS_AREAS) instances[area.id] = { olive: [], cypress: [], rubble: [], rubbleTints: [] };

  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0, bank = 0) => stone.box(x, y, z, w, h, d, color, yaw, bank);
  function wallRun(ax: number, az: number, bx: number, bz: number, height: number, color = STONE, thickness = 0.5) {
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 0.01) return;
    box((ax + bx) / 2, height / 2, (az + bz) / 2, length, height, thickness, color, Math.atan2(-dz, dx));
    // Worn capping course, slightly offset so the wall reads as broken masonry.
    box((ax + bx) / 2, height + 0.06, (az + bz) / 2, length + 0.06, 0.12, thickness + 0.08, STONE_LIGHT, Math.atan2(-dz, dx));
  }
  function ivySpray(x: number, y: number, z: number, w: number, h: number, yaw: number, color = 0xc6e29a, hang = false) {
    const at = (i: number, top: boolean): [number, number, number] => {
      const a = i / 7 - 0.5, r = w * a, inset = w * (0.24 - a * a) * (top ? 0.71 : 0.09);
      const lift = top ? h * (1 - 0.66 * a * a + 0.046 * Math.sin(i * 7 + z)) : 0;
      return [x + r * Math.cos(yaw) - inset * Math.sin(yaw), y + lift, z - r * Math.sin(yaw) - inset * Math.cos(yaw)];
    };
    for (let i = 0; i < 7; i += 1) pathlessIvy(at(i, false), at(i + 1, false), at(i + 1, true), at(i, true), color, hang ? [i / 7, 0, 1 / 7, 1] : [i / 7, 1, 1 / 7, -1]);
  }
  function pathlessIvy(a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number], color: number, uv: [number, number, number, number]) {
    ivy.quad([a, b, c, d], color, uv);
  }
  function ribbon(points: ReadonlyArray<readonly [number, number]>, width: number) {
    for (let i = 0; i < points.length - 1; i += 1) {
      const [ax, az] = points[i]!, [bx, bz] = points[i + 1]!;
      const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const nx = -dz / length * width / 2, nz = dx / length * width / 2;
      const quad = [[ax - nx, 0.032, az - nz], [ax + nx, 0.032, az + nz], [bx + nx, 0.032, bz + nz], [bx - nx, 0.032, bz - nz]] as [number, number, number][];
      path.quad(quad, i % 2 ? EARTH : EARTH_DARK, [0, 0, 1, 1], 0.9);
      // Small stone edging pebbles along the trail.
      for (const side of [-1, 1]) {
        if (random() > 0.55) continue;
        const t = random(), px = ax + dx * t + nx * side * 1.25, pz = az + dz * t + nz * side * 1.25;
        const area = areaAt(px, pz);
        if (!area) continue;
        const pose = new T.Object3D();
        pose.position.set(px, 0.02, pz);
        pose.rotation.set(random() * 0.5, random() * 6.28, random() * 0.4);
        pose.scale.setScalar(0.7 + random() * 0.8);
        pose.updateMatrix();
        instances[area.id]!.rubble.push(pose.matrix.clone());
        instances[area.id]!.rubbleTints.push(new T.Color(random() < 0.5 ? 0x9a957f : 0x7c7a6a));
      }
    }
  }
  function areaAt(x: number, z: number): WildernessArea | undefined {
    return WILDERNESS_AREAS.find(area => Math.hypot(x - area.x, z - area.z) <= area.radius + 3);
  }
  function hiddenPosition(id: string, fallback: [number, number]): [number, number] {
    const site = EXPLORATION_SITES.find(value => value.id === id);
    return site ? [site.position.x / M, site.position.y / M] : fallback;
  }
  function groundPatch(cx: number, cz: number, rx: number, rz: number, color: number) {
    const points: [number, number, number][] = [];
    for (let i = 0; i < 16; i += 1) { const a = i / 16 * Math.PI * 2; points.push([cx + Math.cos(a) * rx * (0.92 + random() * 0.16), 0.022, cz + Math.sin(a) * rz * (0.92 + random() * 0.16)]); }
    for (let i = 0; i < 16; i += 1) {
      const [x0, , z0] = points[i]!, [x1, , z1] = points[(i + 1) % 16]!;
      path.quad([[cx, 0.021, cz], [x1, 0.022, z1], [x0, 0.022, z0], [cx, 0.021, cz]], color, [0, 0, 1, 1]);
    }
  }
  function addOlive(areaId: string, x: number, z: number, scale = 1, yaw = random() * 6.28) {
    const pose = new T.Object3D(); pose.position.set(x, 0, z); pose.rotation.y = yaw; pose.scale.setScalar(scale); pose.updateMatrix();
    instances[areaId]!.olive.push(pose.matrix.clone());
  }
  function addCypress(areaId: string, x: number, z: number, scale = 1) {
    const pose = new T.Object3D(); pose.position.set(x, 0, z); pose.rotation.y = random() * 6.28; pose.scale.setScalar(scale); pose.updateMatrix();
    instances[areaId]!.cypress.push(pose.matrix.clone());
  }
  function addRubble(areaId: string, x: number, z: number, scale = 1, tint = 0x948f7c) {
    const pose = new T.Object3D(); pose.position.set(x, 0.04, z); pose.rotation.set(random() * 0.4, random() * 6.28, random() * 0.4); pose.scale.setScalar(scale); pose.updateMatrix();
    instances[areaId]!.rubble.push(pose.matrix.clone()); instances[areaId]!.rubbleTints.push(new T.Color(tint));
  }
  function oliveTree(areaId: string, x: number, z: number, scale = 1) {
    addOlive(areaId, x, z, scale);
    for (let i = 0; i < 4; i += 1) { const a = random() * 6.28, r = 0.5 + random() * 1.1; addRubble(areaId, x + Math.cos(a) * r, z + Math.sin(a) * r, 0.4 + random() * 0.5, 0x6e6f52); }
  }
  function lanternPost(areaId: string, x: number, z: number, height = 2.15) {
    // Wooden post with a copper cap and a warm glass lantern.
    copper.box(x, height / 2, z, 0.14, height, 0.14, WOOD, 0);
    copper.box(x, 0.12, z, 0.34, 0.24, 0.34, STONE_DARK, 0);
    copper.box(x, height + 0.02, z, 0.5, 0.08, 0.5, COPPER_DARK, 0);
    copper.box(x, height - 0.06, z, 0.34, 0.06, 0.34, COPPER, 0);
    copper.box(x - 0.22, height - 0.25, z, 0.4, 0.05, 0.05, COPPER_DARK, 0);
    glow.box(x, height - 0.34, z, 0.2, 0.26, 0.2, GLOW, 0);
    copper.box(x, height - 0.52, z, 0.3, 0.06, 0.3, COPPER, 0);
    void areaId;
  }
  function crate(x: number, z: number, w = 0.62, h = 0.58, yaw = random() * 0.5) {
    copper.box(x, h / 2, z, w, h, w, WOOD, yaw);
    for (const side of [-1, 1]) copper.box(x + side * w * 0.33 * Math.cos(yaw), h / 2, z - side * w * 0.33 * Math.sin(yaw), 0.07, h + 0.04, w + 0.04, COPPER_DARK, yaw);
  }
  function tent(x: number, z: number, yaw = 0) {
    // Two leaning canvas panels with copper ridge and guy pegs.
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (u: number, y: number, v: number): [number, number, number] => [x + c * u + s * v, y, z - s * u + c * v];
    for (const side of [-1, 1]) {
      path.quad([at(side * 0.9, 0.02, 0.72), at(side * 0.9, 0.02, -0.72), at(0, 1.35, -0.72), at(0, 1.35, 0.72)], side < 0 ? CANVAS : CANVAS_DARK, [0, 0, 1, 1]);
    }
    for (const v of [-0.72, 0.72]) path.quad([at(-0.9, 0.02, v), at(0.9, 0.02, v), at(0, 1.35, v), at(0, 1.35, v)], CANVAS_DARK, [0, 0, 1, 1]);
    copper.box(x, 1.37, z, 0.08, 0.07, 1.55, COPPER_DARK, yaw);
    for (const side of [-1, 1]) for (const v of [-0.78, 0.78]) {
      const [gx, , gz] = at(side * 1.12, 0, v);
      copper.box(gx, 0.2, gz, 0.05, 0.4, 0.05, STONE_DARK, 0);
    }
  }
  function fireRing(x: number, z: number) {
    for (let i = 0; i < 7; i += 1) { const a = i / 7 * 6.28; copper.box(x + Math.cos(a) * 0.38, 0.1, z + Math.sin(a) * 0.38, 0.22, 0.18, 0.18, STONE_DARK, a); }
    copper.box(x, 0.07, z, 0.5, 0.05, 0.5, 0x2a2722, 0.4);
  }
  function wellRing(x: number, z: number, radius: number, height: number, water: boolean) {
    for (let i = 0; i < 14; i += 1) { const a = i / 14 * 6.28; box(x + Math.cos(a) * radius, height / 2, z + Math.sin(a) * radius, radius * 0.46, height, radius * 0.3, i % 3 === 0 ? STONE_LIGHT : STONE, a); }
    if (water) {
      const disc = new T.Mesh(new T.CircleGeometry(radius * 0.86, 20), waterMaterial);
      disc.rotation.x = -Math.PI / 2; disc.position.set(x, 0.1, z); disc.receiveShadow = true; scene.add(disc);
    }
  }
  function cistern(x: number, z: number) {
    // A raised dry-stone basin with a weathered copper spout and bucket.
    wellRing(x, z, 0.95, 0.9, true);
    copper.box(x - 0.25, 0.98, z - 0.78, 0.16, 0.12, 0.62, COPPER, 0);
    copper.box(x - 0.25, 0.86, z - 1.12, 0.16, 0.26, 0.12, COPPER_DARK, 0);
    copper.box(x + 0.35, 0.28, z + 0.92, 0.34, 0.42, 0.34, COPPER_DARK, 0.3);
    copper.box(x + 0.35, 0.52, z + 0.92, 0.4, 0.06, 0.4, COPPER, 0.3);
  }
  function archPier(x: number, z: number, height: number) {
    box(x, height / 2, z, 0.7, height, 0.8, STONE);
    box(x, 0.22, z, 0.9, 0.44, 1.0, STONE_DARK);
    box(x, height + 0.08, z, 0.84, 0.18, 0.94, STONE_LIGHT);
    ivySpray(x - 0.36 * Math.sign(x - 80.5), height * 0.78, z, 0.82, height * 0.55, Math.PI / 2, 0xc9e59b, true);
  }
  function column(x: number, z: number, height: number, broken: boolean) {
    box(x, 0.14, z, 0.74, 0.28, 0.74, STONE_DARK);
    box(x, 0.32, z, 0.62, 0.1, 0.62, STONE_LIGHT);
    box(x, 0.28 + height / 2, z, 0.48, height, 0.48, STONE);
    // Segment grooves read as stacked drums without extra meshes.
    for (let y = 0.9; y < 0.28 + height; y += 0.86) box(x, y, z, 0.52, 0.045, 0.52, STONE_DARK);
    if (broken) {
      box(x, 0.28 + height + 0.05, z, 0.46, 0.16, 0.46, STONE_LIGHT, 0.4, 0.25);
      box(x + 0.12, 0.28 + height + 0.16, z - 0.1, 0.3, 0.2, 0.34, STONE, 0.8, 0.4);
    } else {
      box(x, 0.34 + height, z, 0.68, 0.14, 0.68, STONE_LIGHT);
    }
    ivySpray(x + 0.22, 0.34 + height * 0.82, z, 0.68, height * 0.52, 0.6, 0xc6e29a, true);
  }
  /** Furniture and belongings laid out inside an open tent. */
  function campInterior(x: number, z: number, yaw: number) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (u: number, v: number): [number, number] => [x + c * u + s * v, z - s * u + c * v];
    // Bedroll and pillow under the ridge.
    const [bx, bz] = at(0, -0.1);
    path.quad([[bx - 0.34, 0.03, bz - 0.8], [bx + 0.34, 0.03, bz - 0.8], [bx + 0.34, 0.03, bz + 0.8], [bx - 0.34, 0.03, bz + 0.8]], 0x8d8468, [0, 0, 1, 1]);
    path.quad([[bx - 0.3, 0.05, bz - 0.62], [bx + 0.3, 0.05, bz - 0.62], [bx + 0.3, 0.05, bz + 0.58], [bx - 0.3, 0.05, bz + 0.58]], 0x6f7351, [0, 0, 1, 1]);
    copper.box(bx, 0.09, bz - 0.66, 0.42, 0.09, 0.22, CANVAS_DARK, yaw);
    // Travel chest with copper bands.
    const [cx, cz] = at(0.86, 0.46);
    copper.box(cx, 0.19, cz, 0.52, 0.38, 0.36, WOOD, yaw);
    copper.box(cx, 0.4, cz, 0.54, 0.05, 0.38, COPPER_DARK, yaw);
    for (const u of [-0.18, 0.18]) { const [px, pz] = at(0.86 + u, 0.46); copper.box(px, 0.2, pz, 0.05, 0.42, 0.4, COPPER_DARK, yaw); }
    // Stool and a low work table with a bowl and a candle.
    const [sx, sz] = at(-0.82, 0.42);
    copper.box(sx, 0.4, sz, 0.34, 0.05, 0.34, WOOD, yaw);
    for (const [u, v] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]] as const) { const [px, pz] = at(-0.82 + u, 0.42 + v); copper.box(px, 0.2, pz, 0.04, 0.4, 0.04, WOOD_DARK, yaw); }
    const [tx, tz] = at(1.25, -0.62);
    copper.box(tx, 0.5, tz, 0.82, 0.05, 0.52, WOOD, yaw);
    for (const u of [-0.34, 0.34]) { const [px, pz] = at(1.25 + u, -0.62); copper.box(px, 0.25, pz, 0.05, 0.5, 0.46, WOOD_DARK, yaw); }
    copper.box(tx, 0.56, tz, 0.2, 0.07, 0.2, COPPER_DARK, yaw);
    copper.box(tx + 0.26, 0.56, tz - 0.08, 0.08, 0.07, 0.08, COPPER, yaw);
    glow.box(tx + 0.26, 0.65, tz - 0.08, 0.05, 0.1, 0.05, GLOW);
    // Herb drying rack.
    const [rx, rz] = at(-1.35, -0.5);
    for (const u of [-0.4, 0.4]) copper.box(rx + u * c, 0.72, rz - u * s, 0.06, 1.44, 0.06, WOOD_DARK, yaw);
    copper.box(rx, 1.42, rz, 0.94, 0.05, 0.05, WOOD, yaw);
    for (let i = 0; i < 3; i += 1) {
      const [hx, hz] = at(-1.35 - 0.28 + i * 0.28, -0.5);
      ivySpray(hx, 1.11, hz, 0.16, 0.34, yaw, i % 2 ? 0x9aa86a : 0xb0b97a, true);
    }
    // Hanging lamp under the ridge.
    copper.box(x, 1.18, z, 0.05, 0.18, 0.05, COPPER_DARK, yaw);
    copper.box(x, 1.04, z, 0.14, 0.14, 0.14, COPPER, yaw);
    glow.box(x, 1.03, z, 0.09, 0.12, 0.09, GLOW);
    // Stacked baskets.
    for (let i = 0; i < 3; i += 1) { const [px, pz] = at(0.62, 0.9); copper.box(px, 0.09 + i * 0.14, pz, 0.3 - i * 0.02, 0.12, 0.3 - i * 0.02, i % 2 ? 0x7d704f : 0x6b6146, yaw + i * 0.3); }
  }
  /** A readable record fixture: waymark post, ledger lectern or copper plaque. */
  function recordStand(record: typeof WOODLAND_RECORDS[number]) {
    const { x, z, kind } = record;
    if (kind === 'waymark') {
      copper.box(x, 0.78, z, 0.12, 1.56, 0.12, WOOD, 0);
      copper.box(x, 0.14, z, 0.3, 0.28, 0.3, STONE_DARK, 0);
      copper.box(x, 1.32, z, 0.94, 0.26, 0.06, WOOD_DARK, 0);
      copper.box(x + 0.55, 1.32, z, 0.1, 0.26, 0.07, WOOD, 0.4);
      glow.box(x, 1.32, z + 0.04, 0.6, 0.025, 0.01, GLOW);
    } else if (kind === 'ledger') {
      box(x, 0.34, z, 0.6, 0.68, 0.44, STONE_DARK);
      box(x, 0.72, z, 0.76, 0.08, 0.52, STONE_LIGHT);
      path.quad([[x - 0.3, 0.77, z - 0.16], [x - 0.02, 0.77, z - 0.16], [x - 0.02, 0.77, z + 0.18], [x - 0.3, 0.77, z + 0.18]], CANVAS, [0, 0, 1, 1]);
      path.quad([[x + 0.02, 0.77, z - 0.16], [x + 0.3, 0.77, z - 0.16], [x + 0.3, 0.77, z + 0.18], [x + 0.02, 0.77, z + 0.18]], 0xb0a688, [0, 0, 1, 1]);
      copper.box(x, 0.79, z, 0.52, 0.015, 0.05, COPPER_DARK, 0);
      copper.box(x + 0.36, 0.8, z, 0.12, 0.04, 0.12, COPPER, 0);
      glow.box(x + 0.36, 0.9, z, 0.07, 0.12, 0.07, GLOW);
    } else {
      box(x, 0.3, z, 0.42, 0.6, 0.36, STONE);
      copper.box(x, 0.64, z, 0.5, 0.34, 0.06, COPPER_DARK, 0.2);
      glow.box(x, 0.64, z + 0.045, 0.3, 0.028, 0.01, GLOW, 0.2);
    }
  }
  /** Stone olive press with a copper spout and a jug. */
  function olivePress(x: number, z: number, yaw: number) {
    for (let i = 0; i < 10; i += 1) { const a = i / 10 * 6.28; box(x + Math.cos(a) * 0.68, 0.2, z + Math.sin(a) * 0.68, 0.34, 0.4, 0.24, i % 4 === 0 ? STONE_LIGHT : STONE, a); }
    box(x, 0.42, z, 1.2, 0.08, 1.2, STONE_DARK);
    box(x, 0.58, z, 0.86, 0.24, 0.86, STONE);
    box(x, 0.72, z, 0.5, 0.1, 0.5, STONE_LIGHT);
    copper.box(x, 1.3, z, 0.1, 1.3, 0.1, WOOD_DARK, yaw);
    copper.box(x, 1.9, z, 1.5, 0.1, 0.1, WOOD, yaw);
    copper.box(x + 0.72, 0.4, z, 0.2, 0.16, 0.2, COPPER, yaw);
    copper.box(x + 0.72, 0.24, z, 0.26, 0.32, 0.26, COPPER_DARK, yaw);
    copper.box(x - 0.55, 0.42, z + 0.34, 0.34, 0.36, 0.34, 0x7d704f, yaw);
  }
  /** A chapel pew and kneeler, weathered but still aligned. */
  function pew(x: number, z: number, yaw: number) {
    copper.box(x, 0.42, z, 1.5, 0.08, 0.36, WOOD, yaw);
    copper.box(x, 0.72, z - 0.2, 1.5, 0.5, 0.07, WOOD_DARK, yaw);
    for (const u of [-0.62, 0.62]) copper.box(x + u * Math.cos(yaw), 0.2, z - u * Math.sin(yaw), 0.08, 0.4, 0.32, WOOD_DARK, yaw);
    copper.box(x, 0.12, z + 0.34, 1.3, 0.12, 0.22, STONE_DARK, yaw);
  }
  /** Copper bell frame beside the chapel. */
  function bellFrame(x: number, z: number) {
    for (const u of [-0.5, 0.5]) copper.box(x + u, 1.1, z, 0.1, 2.2, 0.1, COPPER_DARK, 0);
    copper.box(x, 2.2, z, 1.2, 0.1, 0.12, COPPER, 0);
    copper.box(x, 1.86, z, 0.36, 0.34, 0.36, COPPER_DARK, 0.2);
    copper.box(x, 1.66, z, 0.46, 0.1, 0.46, COPPER, 0.2);
    copper.box(x, 1.96, z, 0.05, 0.24, 0.05, COPPER_LIGHT, 0);
    glow.box(x, 1.78, z + 0.2, 0.08, 0.12, 0.02, GLOW);
  }

  // ── Forest clearing: the abandoned wayfarer's waystation ────────────────
  {
    groundPatch(84.2, 34.6, 5.6, 4.2, 0x7d765c);
    groundPatch(88.0, 35.8, 2.6, 2.4, 0x77705a);
    ribbon(WILDERNESS_PATHS['forest-clearing']!, 1.15);
    ribbon(WILDERNESS_PATHS['forest-clearing:camp']!, 0.8);
    ribbon(WILDERNESS_PATHS['forest-clearing:waystone']!, 0.8);
    // Broken gateway arch on the winding approach, east of the sleeper bus.
    archPier(85.8, 32.5, 2.75); archPier(88.2, 32.5, 2.3);
    box(86.2, 2.82, 32.5, 0.5, 0.5, 0.66, STONE, 0.08, 0.1);
    box(87.12, 2.7, 32.5, 0.62, 0.48, 0.64, STONE_DARK, -0.12, -0.16);
    box(86.65, 2.48, 32.5, 0.46, 0.3, 0.62, STONE_LIGHT, 0.3, -0.42);
    ivySpray(86.6, 2.8, 32.2, 1.6, 0.9, 0.1, 0xd3ec9f, true);
    // Dry-stone courtyard wall arc around the clearing.
    wallRun(82.0, 33.0, 82.0, 36.0, 1.35);
    wallRun(82.0, 36.1, 86.8, 36.1, 1.0, STONE_DARK);
    wallRun(87.1, 34.2, 87.1, 36.1, 1.2);
    ivySpray(82.3, 1.2, 34.4, 1.5, 1.1, 0.2, 0xb8d98c, true);
    ivySpray(84.4, 0.95, 36.3, 1.4, 0.95, 0.1, 0xc6e29a, true);
    box(83.9, 0.42, 36.15, 0.52, 0.26, 0.46, STONE_DARK, 0.2);
    // Cistern and water.
    cistern(84.3, 34.6);
    // Abandoned camp beneath the old tree east of the courtyard.
    tent(90.2, 35.2, 0.2);
    crate(90.9, 34.0, 0.62, 0.56, 0.2);
    crate(90.85, 33.35, 0.42, 0.36, -0.3);
    fireRing(89.2, 36.3);
    copper.box(89.2, 0.34, 36.28, 0.3, 0.3, 0.3, COPPER_DARK, 0.6);
    lanternPost('forest-clearing', 87.8, 33.6, 2.05);
    // Waystone for the hidden discovery.
    const [fx, fz] = hiddenPosition('forest-waystone', [86.19, 35.19]);
    box(fx, 0.55, fz, 0.5, 1.1, 0.32, STONE, 0.15, 0.05);
    box(fx, 1.14, fz, 0.58, 0.12, 0.38, STONE_LIGHT, 0.15, 0.05);
    copper.box(fx, 0.14, fz, 0.72, 0.1, 0.52, COPPER_DARK, 0.15);
    glow.box(fx, 0.74, fz + 0.17, 0.18, 0.04, 0.02, GLOW, 0.15);
    // Olives, cypresses and scattered stones.
    for (const [x, z, s] of [[80.0, 34.8, 1.05], [78.4, 36.8, 0.95], [91.8, 34.6, 1.1], [92.6, 37.6, 1], [91.4, 31.2, 1.12], [90.0, 27.0, 0.9]] as const) oliveTree('forest-clearing', x, z, s);
    addCypress('forest-clearing', 84.2, 32.7, 0.95); addCypress('forest-clearing', 89.3, 32.4, 0.88);
    for (let i = 0; i < 22; i += 1) { const a = random() * 6.28, r = 2.9 + random() * 4.4; const x = 84.4 + Math.cos(a) * r, z = 35.4 + Math.sin(a) * r * 0.7; if (x > 82 && x < 86 && z > 33 && z < 36) continue; addRubble('forest-clearing', x, z, 0.5 + random() * 0.85, random() < 0.4 ? 0x8a866f : 0x77766a); }
  }

  // ── Whispering grove: a reclaimed olive cloister ────────────────────────
  {
    groundPatch(204.6, 78.6, 9.0, 8.2, 0x77745a);
    ribbon(WILDERNESS_PATHS['whispering-grove']!, 1.15);
    ribbon(WILDERNESS_PATHS['whispering-grove:camp']!, 0.85);
    // The ruined cloister arcade opens west toward the gateway and east to the stone.
    const columns: Array<[number, number, number, boolean]> = [
      [202.43, 74.28, 2.7, true], [205.19, 74.16, 3.15, false], [207.52, 75.64, 2.35, true],
      [207.52, 81.56, 3.0, false], [205.19, 83.04, 2.2, true], [202.43, 82.92, 2.55, true],
    ];
    for (const [x, z, h, broken] of columns) column(x, z, h, broken);
    box(203.85, 3.55, 74.2, 2.9, 0.36, 0.72, STONE, 0.04, 0.03);
    ivySpray(203.9, 3.7, 73.9, 2.3, 0.9, 0.02, 0xd0e9a1, true);
    box(204.0, 3.38, 82.98, 2.9, 0.34, 0.7, STONE, -0.02, -0.04);
    ivySpray(204.1, 3.5, 83.3, 2.4, 1.0, 0.03, 0xc2dd92, true);
    // Dry well with copper chime frame at the centre of the arcade.
    wellRing(204.2, 76.6, 0.96, 0.78, false);
    box(203.5, 1.55, 76.6, 0.12, 1.55, 0.12, WOOD_DARK);
    box(204.9, 1.55, 76.6, 0.12, 1.55, 0.12, WOOD_DARK);
    box(204.2, 2.36, 76.6, 1.55, 0.12, 0.16, WOOD);
    copper.box(204.2, 2.0, 76.6, 0.06, 0.62, 0.06, COPPER_DARK);
    copper.box(204.2, 1.64, 76.6, 0.16, 0.3, 0.16, COPPER);
    glow.box(204.2, 1.58, 76.6, 0.1, 0.16, 0.1, GLOW);
    // Boundary fragments, camp and lanterns.
    wallRun(200.5, 72.4, 206.5, 72.4, 1.1);
    wallRun(200.6, 86.0, 205.8, 86.0, 0.9, STONE_DARK);
    wallRun(211.2, 73.6, 211.2, 76.6, 1.25);
    ivySpray(203.6, 1.1, 72.65, 2.0, 0.95, 0, 0xc6e29a, true);
    tent(199.6, 84.2, -0.3);
    crate(200.3, 82.6, 0.56, 0.52, 0.4);
    fireRing(199.0, 85.4);
    lanternPost('whispering-grove', 200.1, 80.1, 2.0);
    lanternPost('whispering-grove', 205.9, 81.0, 2.1);
    // Whisper stone at the east end of the path.
    const [wx, wz] = hiddenPosition('whispering-stone', [209.5, 80.75]);
    box(wx, 1.05, wz, 0.72, 2.1, 0.46, STONE, 0.35, 0.12);
    box(wx + 0.08, 2.13, wz - 0.03, 0.6, 0.14, 0.42, STONE_LIGHT, 0.2, 0.2);
    glow.box(wx, 1.34, wz + 0.22, 0.16, 0.3, 0.03, GLOW, 0.35);
    // Olives framing the enclosure; cypresses guard the gateway.
    addCypress('whispering-grove', 198.2, 73.7, 1.05); addCypress('whispering-grove', 198.2, 82.9, 0.98);
    for (const [x, z, s] of [[197.4, 71.3, 0.95], [204.7, 70.1, 1.08], [211.6, 72.7, 0.98], [212.9, 84.5, 1.04], [206.8, 87.3, 1.0], [199.6, 88.2, 0.9], [212.0, 74.6, 0.86]] as const) oliveTree('whispering-grove', x, z, s);
    for (let i = 0; i < 30; i += 1) { const a = random() * 6.28, r = 3.4 + random() * 6.4; const x = 204.3 + Math.cos(a) * r, z = 78.6 + Math.sin(a) * r * 0.9; if (z > 75 && z < 83 && x < 200) continue; addRubble('whispering-grove', x, z, 0.5 + random() * 0.9, random() < 0.4 ? 0x8f8b74 : 0x73766b); }
  }

  // ── Lantern grove: the broken lantern chapel ────────────────────────────
  {
    groundPatch(202.8, 109.4, 9.4, 8.4, 0x746f57);
    ribbon(WILDERNESS_PATHS['lantern-grove']!, 1.15);
    ribbon(WILDERNESS_PATHS['lantern-grove:camp']!, 0.85);
    // Chapel walls with an open doorway, altar, copper vault and fallen roof slabs.
    wallRun(203.2, 104.25, 210.0, 104.25, 2.6);
    wallRun(203.5, 104.4, 203.5, 107.6, 2.45);
    wallRun(209.7, 104.4, 209.7, 107.6, 2.35);
    wallRun(203.2, 107.6, 205.4, 107.6, 1.95, STONE_DARK);
    wallRun(207.6, 107.6, 210.0, 107.6, 1.78, STONE_DARK);
    // Entrance arch spanning the doorway.
    box(206.5, 2.3, 107.6, 3.0, 0.34, 0.56, STONE);
    box(206.5, 2.56, 107.6, 2.2, 0.26, 0.5, STONE_LIGHT);
    box(205.1, 1.95, 107.6, 0.46, 0.72, 0.56, STONE, 0, -0.42);
    box(207.9, 1.95, 107.6, 0.46, 0.72, 0.56, STONE, 0, 0.42);
    ivySpray(205.9, 2.35, 107.3, 1.7, 0.9, 0.05, 0xd0e9a1, true);
    // Broken copper roof: two banked vault slabs with a missing centre panel.
    copper.box(204.9, 2.9, 105.8, 2.5, 0.16, 3.5, COPPER, 0, 0.35);
    copper.box(208.1, 2.86, 105.8, 2.4, 0.16, 3.45, COPPER_DARK, 0, -0.3);
    copper.box(206.6, 3.22, 105.8, 1.1, 0.14, 1.1, COPPER_LIGHT, 0.2, 0.1);
    copper.box(205.4, 2.86, 105.9, 1.15, 0.14, 3.3, COPPER_DARK, 0.35, 0.14);
    ivySpray(203.8, 2.1, 104.55, 1.8, 1.2, 3.1, 0xc6e29a, true);
    ivySpray(209.0, 2.0, 106.0, 1.4, 1.1, 1.57, 0xcfe7a0, true);
    // Altar and the hidden keeper's lantern.
    box(206.5, 0.48, 105.15, 1.25, 0.96, 0.68, STONE);
    box(206.5, 0.99, 105.15, 1.38, 0.12, 0.8, STONE_LIGHT);
    box(206.5, 1.44, 105.15, 0.55, 0.72, 0.46, STONE, 0.1);
    copper.box(206.5, 1.84, 105.15, 0.42, 0.07, 0.42, COPPER_DARK, 0);
    copper.box(206.5, 2.16, 105.15, 0.3, 0.06, 0.3, COPPER, 0);
    for (const [dx, dz] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]] as const) copper.box(206.5 + dx, 1.98, 105.15 + dz, 0.035, 0.32, 0.035, COPPER_DARK, 0);
    glow.box(206.5, 1.98, 105.15, 0.2, 0.26, 0.2, GLOW, 0);
    copper.box(207.42, 0.6, 106.6, 0.08, 1.2, 0.08, COPPER_DARK, 0);
    copper.box(207.42, 1.2, 106.3, 0.08, 0.08, 0.7, COPPER, 0);
    // Lantern posts along the winding path.
    for (const [x, z, h] of [[194.9, 111.9, 2.0], [197.7, 108.5, 2.15], [199.9, 112.1, 2.05], [202.7, 108.4, 2.15], [204.9, 110.7, 2.0]] as const) lanternPost('lantern-grove', x, z, h);
    // Camp, terrace wall and fallen masonry.
    tent(196.8, 114.8, 0.35);
    crate(198.2, 115.3, 0.58, 0.54, 0.2);
    fireRing(195.4, 116.4);
    wallRun(211.9, 104.4, 211.9, 112.0, 1.15);
    wallRun(207.4, 113.8, 211.6, 113.8, 0.9, STONE_DARK);
    ivySpray(210.1, 1.05, 108.0, 1.5, 0.9, 1.57, 0xb9da8d, true);
    addCypress('lantern-grove', 194.4, 104.6, 1.0); addCypress('lantern-grove', 194.5, 114.9, 0.94);
    addCypress('lantern-grove', 205.2, 115.0, 0.86);
    for (const [x, z, s] of [[202.8, 101.5, 1.02], [208.7, 101.1, 0.94], [213.0, 109.8, 1.05], [208.2, 116.6, 0.95], [199.0, 118.0, 1.08], [201.6, 117.4, 0.88]] as const) oliveTree('lantern-grove', x, z, s);
    for (let i = 0; i < 34; i += 1) { const a = random() * 6.28, r = 3.6 + random() * 6.6; const x = 203.2 + Math.cos(a) * r, z = 109.4 + Math.sin(a) * r * 0.9; if (z > 106 && z < 111 && x > 195 && x < 207) continue; addRubble('lantern-grove', x, z, 0.5 + random() * 0.9, random() < 0.4 ? 0x8b8772 : 0x717467); }
  }

  // A few dark ivy shadows and fallen blocks that reuse the wall batch.
  for (const area of WILDERNESS_AREAS) {
    for (let i = 0; i < 12; i += 1) { const a = random() * 6.28, r = 4.4 + random() * 5.2; box(area.x + Math.cos(a) * r, 0.2, area.z + Math.sin(a) * r * 0.9, 0.5 + random() * 0.6, 0.4, 0.42, i % 3 ? STONE_DARK : STONE, a); }
  }

  // Mount the shared batches and per-area instanced vegetation.
  stone.mount(scene); copper.mount(scene); path.mount(scene); ivy.mount(scene); glow.mount(scene);
  const oliveGeo = oliveGeometry(), cypressGeo = cypressGeometry(), rubbleGeo = rubbleGeometry();
  const groups: Array<{ group: T.Group; area: WildernessArea }> = [];
  for (const area of WILDERNESS_AREAS) {
    const set = instances[area.id]!;
    const group = new T.Group(); group.name = `wilderness:${area.id}`;
    const addMesh = (shape: T.BufferGeometry, material: T.Material, matrices: T.Matrix4[], tints?: T.Color[], shadows = true) => {
      if (!matrices.length) return;
      const mesh = new T.InstancedMesh(shape, material, matrices.length);
      matrices.forEach((matrix, index) => { mesh.setMatrixAt(index, matrix); if (tints) mesh.setColorAt(index, tints[index]!); });
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = shadows; mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    };
    addMesh(oliveGeo, treeMaterial, set.olive, undefined, true);
    addMesh(cypressGeo, treeMaterial, set.cypress, undefined, true);
    addMesh(rubbleGeo, rubbleMaterial, set.rubble, set.rubbleTints, false);
    scene.add(group);
    groups.push({ group, area });
  }

  const frustum = new T.Frustum(), matrix = new T.Matrix4();
  return {
    update(x: number, z: number, camera: T.Camera, view?: T.Frustum) {
      if (!view) { matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(matrix); view = frustum; }
      for (const { group, area } of groups) {
        const near = (x - area.x) ** 2 + (z - area.z) ** 2 < area.range ** 2;
        group.visible = near;
      }
    },
    dispose() {
      for (const geometry of [oliveGeo, cypressGeo, rubbleGeo]) geometry.dispose();
      for (const { group } of groups) { group.traverse(node => { if (node instanceof T.InstancedMesh) node.dispose(); }); group.removeFromParent(); }
    },
  };
}
