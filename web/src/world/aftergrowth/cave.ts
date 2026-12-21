/**
 * First-person 3D cave scene for Aftergrowth.
 *
 * Geometry is built only from the public CaveFloorLayout the server sends, so
 * collision (rooms + corridors inset by the actor radius) and what the player
 * sees always agree. Everything is procedural low-poly built from primitives:
 * no remote assets, no per-frame allocations, bounded instance counts, and
 * full disposal when leaving the cave or destroying the renderer.
 */
import * as T from 'three';
import type { CaveFloorLayout, CaveMonsterView, CaveRunView } from '../gameplay-contracts.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

const CELL = M; // one scene metre per grid cell
const WALL_HEIGHT = 4.6;
const CEILING_Y = 4.35;

export interface CaveGridCell { x: number; z: number; tone: number }
export interface CaveGridWall { x: number; z: number; nx: number; nz: number; tone: number; height: number }
export interface CaveGrid {
  columns: number; rows: number; cellSize: number;
  cells: CaveGridCell[]; walls: CaveGridWall[];
}

function hash2(x: number, z: number, seed: number): number {
  let value = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/** Pure grid projection of the shared floor layout. Exported for tests. */
export function buildCaveGrid(layout: CaveFloorLayout): CaveGrid {
  const columns = Math.max(1, Math.round(layout.bounds.width / CELL));
  const rows = Math.max(1, Math.round(layout.bounds.height / CELL));
  const rects = [...layout.rooms, ...layout.corridors];
  const walkable = new Uint8Array(columns * rows);
  const index = (gx: number, gz: number) => gz * columns + gx;
  for (let gz = 0; gz < rows; gz += 1) {
    for (let gx = 0; gx < columns; gx += 1) {
      const cx = (gx + 0.5) * CELL, cy = (gz + 0.5) * CELL;
      // A cell is walkable when its centre lies inside a room or corridor.
      const inside = rects.some(rect => cx >= rect.x && cx <= rect.x + rect.width && cy >= rect.y && cy <= rect.y + rect.height);
      if (inside) walkable[index(gx, gz)] = 1;
    }
  }
  const cells: CaveGridCell[] = [];
  const walls: CaveGridWall[] = [];
  const seed = layout.seed || 1;
  const neighbours: ReadonlyArray<readonly [number, number, number, number]> = [
    [1, 0, 1, 0], [-1, 0, -1, 0], [0, 1, 0, 1], [0, -1, 0, -1],
  ];
  for (let gz = 0; gz < rows; gz += 1) {
    for (let gx = 0; gx < columns; gx += 1) {
      if (!walkable[index(gx, gz)]) continue;
      cells.push({ x: gx + 0.5, z: gz + 0.5, tone: hash2(gx, gz, seed) });
      for (const [dx, dz, nx, nz] of neighbours) {
        const ax = gx + dx, az = gz + dz;
        const open = ax >= 0 && ax < columns && az >= 0 && az < rows && walkable[index(ax, az)] === 1;
        if (open) continue;
        walls.push({
          x: gx + 0.5 + nx * 0.5, z: gz + 0.5 + nz * 0.5,
          nx, nz, tone: hash2(ax, az, seed + 97), height: WALL_HEIGHT + hash2(ax, az, seed + 31) * 0.35,
        });
      }
    }
  }
  return { columns, rows, cellSize: CELL, cells, walls };
}

const scenePoint = (point: { x: number; y: number }) => ({ x: point.x / M, z: point.y / M });

interface MonsterRig {
  group: T.Group;
  materials: T.MeshLambertMaterial[];
  baseColors: T.Color[];
  height: number;
  x: number; z: number; targetX: number; targetZ: number;
  barBack: T.Sprite; barFill: T.Sprite;
  kind: string; boss: boolean; phase: number;
}

interface TorchAnchor { x: number; z: number; sourceX: number; sourceY: number }
interface HazardAnim { mesh: T.Mesh; baseScale: number; phase: number }
interface ChestRig { group: T.Group; lid: T.Group; opened: boolean }
interface ResourceRig { group: T.Group; glow: T.Mesh | null }

export interface CaveSceneState {
  view: CaveRunView;
  player: { x: number; y: number };
  time: number;
  dt: number;
}

const HAZARD_COLORS: Record<string, number> = { spores: 0x7fc46a, cold: 0x8fd8ff, lava: 0xff7a3c, pit: 0xb07cff };
const RESOURCE_COLORS: Record<string, number> = { herb: 0x9fe07c, ore: 0xd9b26a, crystal: 0x8fe8f2 };
const MONSTER_PALETTE: Record<string, { body: number; accent: number; eye: number; height: number }> = {
  crawler: { body: 0x7d4f3a, accent: 0xa97452, eye: 0xf3c766, height: 0.7 },
  bat: { body: 0x5b4a78, accent: 0x8e6fb0, eye: 0xf0d9a4, height: 1.55 },
  stone: { body: 0x6c7870, accent: 0x98a299, eye: 0xffc56b, height: 1.25 },
  grizzly: { body: 0x6f4932, accent: 0x9a6845, eye: 0x211814, height: 1.5 },
  warden: { body: 0x3b3f52, accent: 0x7d6ee0, eye: 0xbfe9ff, height: 1.95 },
};

function lambert(color: number, extra: Partial<T.MeshLambertMaterialParameters> = {}): T.MeshLambertMaterial {
  return new T.MeshLambertMaterial({ color, ...extra });
}

function box(material: T.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0): T.Mesh {
  const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}

export class CaveView {
  readonly scene = new T.Scene();
  private readonly staticRoot = new T.Group();
  private readonly dynamicRoot = new T.Group();
  private readonly hemisphere: T.HemisphereLight;
  private readonly torchLights: T.PointLight[] = [];
  private readonly playerLight: T.PointLight;
  private readonly background = new T.Color(0x05090b);
  private layout: CaveFloorLayout | null = null;
  private torches: TorchAnchor[] = [];
  private hazards: HazardAnim[] = [];
  private chests = new Map<string, ChestRig>();
  private resources = new Map<string, ResourceRig>();
  private monsters = new Map<string, MonsterRig>();
  private relicMesh: T.Mesh | null = null;
  private relicRing: T.Mesh | null = null;
  private exitBeam: T.Mesh | null = null;
  private descentMesh: T.Mesh | null = null;
  private descentRing: T.Mesh | null = null;
  private ownedGeometries = new Set<T.BufferGeometry>();
  private ownedMaterials = new Set<T.Material>();
  private lastDiagnostics = { floorId: '', cells: 0, walls: 0, monsters: 0, torches: 0 };

  constructor(private quality: 'low' | 'balanced' | 'high' = 'balanced') {
    this.scene.background = this.background;
    this.scene.fog = new T.FogExp2(0x05090b, 0.05);
    this.hemisphere = new T.HemisphereLight(0x8fa3b0, 0x241a12, 0.52);
    this.hemisphere.position.set(0, 8, 0);
    this.playerLight = new T.PointLight(0xffd7a0, 1.15, 11, 1.7);
    this.scene.add(this.hemisphere, this.playerLight, this.staticRoot, this.dynamicRoot);
    const lightCount = this.quality === 'low' ? 2 : 4;
    for (let index = 0; index < lightCount; index += 1) {
      const light = new T.PointLight(0xffb45f, 0, 12, 1.7);
      this.torchLights.push(light);
      this.scene.add(light);
    }
  }

  private mat(color: number, extra: Partial<T.MeshLambertMaterialParameters> = {}): T.MeshLambertMaterial {
    const material = lambert(color, extra);
    this.ownedMaterials.add(material);
    Object.defineProperty(material, 'userData', { value: { ...material.userData, ownedByCave: true }, configurable: true });
    return material;
  }

  private geom<T extends T.BufferGeometry>(geometry: T): T {
    this.ownedGeometries.add(geometry);
    return geometry;
  }

  private clearStatic(): void {
    for (const child of [...this.staticRoot.children]) {
      this.staticRoot.remove(child);
      this.disposeObject(child);
    }
    this.torches = [];
    this.hazards = [];
    this.chests.clear();
    this.resources.clear();
    this.relicMesh = null;
    this.relicRing = null;
    this.exitBeam = null;
    this.descentMesh = null;
    this.descentRing = null;
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedGeometries.clear();
    this.ownedMaterials.clear();
  }

  private clearMonsters(): void {
    for (const child of [...this.dynamicRoot.children]) {
      this.dynamicRoot.remove(child);
      child.traverse(node => {
        if (node instanceof T.Mesh || node instanceof T.Sprite) {
          node.geometry?.dispose?.();
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          for (const material of materials) material?.dispose?.();
        }
      });
    }
    this.monsters.clear();
  }

  private disposeObject(object: T.Object3D): void {
    object.traverse(node => {
      if (node instanceof T.Mesh) {
        node.geometry.dispose();
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (!(material as T.Material & { userData?: { ownedByCave?: boolean } }).userData?.ownedByCave) continue;
          material.dispose();
        }
      }
    });
  }

  /** Builds static geometry for a floor. No-op when the floor is unchanged. */
  setFloor(layout: CaveFloorLayout): void {
    if (this.layout?.floor_id === layout.floor_id) { this.layout = layout; return; }
    this.layout = layout;
    this.clearStatic();
    this.clearMonsters();
    const grid = buildCaveGrid(layout);
    const depthTint = Math.max(0.55, 1 - (layout.depth - 1) * 0.012);
    const floorMaterial = this.mat(0xffffff);
    const floorMesh = new T.InstancedMesh(this.geom(new T.BoxGeometry(1.03, 0.12, 1.03)), floorMaterial, grid.cells.length);
    floorMesh.name = 'cave-floor';
    const ceilingMaterial = this.mat(0xffffff);
    const ceilingMesh = new T.InstancedMesh(this.geom(new T.BoxGeometry(1.08, 0.14, 1.08)), ceilingMaterial, grid.cells.length);
    ceilingMesh.name = 'cave-ceiling';
    const wallMaterial = this.mat(0xffffff);
    const wallMesh = new T.InstancedMesh(this.geom(new T.BoxGeometry(1.08, 1, 1.08)), wallMaterial, grid.walls.length);
    wallMesh.name = 'cave-walls';
    const dummy = new T.Object3D();
    const color = new T.Color();
    const floorTones = [0x3d443f, 0x373e3a, 0x434a43, 0x323935];
    const wallTones = [0x1b2321, 0x161d1c, 0x222b28, 0x19201f];
    for (let index = 0; index < grid.cells.length; index += 1) {
      const cell = grid.cells[index]!;
      const tone = floorTones[Math.floor(cell.tone * floorTones.length) % floorTones.length]!;
      dummy.position.set(cell.x, -0.06, cell.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floorMesh.setMatrixAt(index, dummy.matrix);
      color.setHex(tone).multiplyScalar((0.82 + cell.tone * 0.3) * depthTint);
      floorMesh.setColorAt(index, color);
      dummy.position.set(cell.x, CEILING_Y, cell.z);
      dummy.updateMatrix();
      ceilingMesh.setMatrixAt(index, dummy.matrix);
      color.setHex(0x0b1112).multiplyScalar(0.8 + cell.tone * 0.4);
      ceilingMesh.setColorAt(index, color);
    }
    for (let index = 0; index < grid.walls.length; index += 1) {
      const wall = grid.walls[index]!;
      dummy.position.set(wall.x, wall.height / 2 - 0.05, wall.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, wall.height, 1);
      dummy.updateMatrix();
      wallMesh.setMatrixAt(index, dummy.matrix);
      color.setHex(wallTones[Math.floor(wall.tone * wallTones.length) % wallTones.length]!).multiplyScalar((0.8 + wall.tone * 0.35) * depthTint);
      wallMesh.setColorAt(index, color);
    }
    floorMesh.instanceMatrix.needsUpdate = true;
    ceilingMesh.instanceMatrix.needsUpdate = true;
    wallMesh.instanceMatrix.needsUpdate = true;
    if (floorMesh.instanceColor) floorMesh.instanceColor.needsUpdate = true;
    if (ceilingMesh.instanceColor) ceilingMesh.instanceColor.needsUpdate = true;
    if (wallMesh.instanceColor) wallMesh.instanceColor.needsUpdate = true;
    ceilingMesh.castShadow = false; ceilingMesh.receiveShadow = false;
    this.staticRoot.add(floorMesh, ceilingMesh, wallMesh);

    // Background and fog darken gently with depth.
    const fogColor = new T.Color().setHSL(0.56, 0.24, Math.max(0.012, 0.028 - layout.depth * 0.00035));
    this.background.copy(fogColor);
    (this.scene.fog as T.FogExp2).color.copy(fogColor);
    (this.scene.fog as T.FogExp2).density = 0.046 + Math.min(0.02, layout.depth * 0.0008);
    this.hemisphere.intensity = Math.max(0.28, 0.52 - layout.depth * 0.004);

    this.buildTorches(layout);
    this.buildProps(layout);
    this.buildHazards(layout, depthTint);
    this.buildResources(layout);
    this.buildChests(layout);
    this.buildRelic(layout);
    this.buildMarkers(layout);
    this.lastDiagnostics = {
      floorId: layout.floor_id, cells: grid.cells.length, walls: grid.walls.length,
      monsters: 0, torches: this.torches.length,
    };
  }

  private buildTorches(layout: CaveFloorLayout): void {
    const metal = this.mat(0x6a6a5c);
    const wood = this.mat(0x5a4433);
    const flame = this.mat(0xffd27a, { emissive: 0xffb347, emissiveIntensity: 1.6 });
    for (const torch of layout.torches) {
      const { x, z } = scenePoint(torch);
      const post = new T.Mesh(this.geom(new T.CylinderGeometry(0.045, 0.065, 1.7, 6)), wood);
      post.position.set(x, 0.85, z);
      const bowl = new T.Mesh(this.geom(new T.CylinderGeometry(0.16, 0.08, 0.18, 6)), metal);
      bowl.position.set(x, 1.72, z);
      const fire = new T.Mesh(this.geom(new T.ConeGeometry(0.12, 0.36, 6)), flame);
      fire.position.set(x, 1.98, z);
      this.staticRoot.add(post, bowl, fire);
      this.torches.push({ x, z, sourceX: torch.x, sourceY: torch.y });
    }
  }

  private buildProps(layout: CaveFloorLayout): void {
    const rock = this.mat(0x4a534d);
    const paleRock = this.mat(0x6d7469);
    const bone = this.mat(0xc9c1a1);
    const wood = this.mat(0x6c5137);
    const crystal = this.mat(0x8fd0dc, { emissive: 0x4d9aa8, emissiveIntensity: 0.9 });
    const water = this.mat(0x2c4c50, { transparent: true, opacity: 0.75 });
    for (const prop of layout.props) {
      const { x, z } = scenePoint(prop);
      if (prop.kind === 'crystal') {
        const gem = new T.Mesh(this.geom(new T.OctahedronGeometry(0.32, 0)), crystal);
        gem.position.set(x, 0.42, z); gem.scale.set(0.8, 1.5, 0.8);
        this.staticRoot.add(gem);
      } else if (prop.kind === 'bones') {
        const skull = box(bone, 0.34, 0.22, 0.3, x, 0.12, z);
        const rib = box(bone, 0.7, 0.07, 0.1, x + 0.36, 0.06, z + 0.1);
        this.staticRoot.add(skull, rib);
      } else if (prop.kind === 'crate') {
        this.staticRoot.add(box(wood, 0.7, 0.62, 0.7, x, 0.31, z));
      } else if (prop.kind === 'pillar') {
        const pillar = new T.Mesh(this.geom(new T.CylinderGeometry(0.28, 0.34, 2.6, 7)), paleRock);
        pillar.position.set(x, 1.3, z);
        this.staticRoot.add(pillar);
      } else if (prop.kind === 'water') {
        const pool = new T.Mesh(this.geom(new T.CircleGeometry(0.95, 14)), water);
        pool.rotation.x = -Math.PI / 2; pool.position.set(x, 0.025, z);
        this.staticRoot.add(pool);
      } else if (prop.kind === 'stalagmite') {
        const spire = new T.Mesh(this.geom(new T.ConeGeometry(0.32, 1.3, 6)), rock);
        spire.position.set(x, 0.65, z);
        this.staticRoot.add(spire);
      } else if (prop.kind === 'support') {
        const beam = box(wood, 0.26, 4.2, 0.26, x, 2.1, z);
        const cross = box(wood, 1.5, 0.2, 0.26, x, 3.5, z);
        this.staticRoot.add(beam, cross);
      } else if (prop.kind === 'cart') {
        this.staticRoot.add(box(wood, 1.1, 0.5, 0.7, x, 0.45, z));
      } else {
        const rockMesh = new T.Mesh(this.geom(new T.DodecahedronGeometry(0.3, 0)), rock);
        rockMesh.position.set(x, 0.2, z); rockMesh.rotation.set(prop.x * 0.01, prop.y * 0.013, 0);
        this.staticRoot.add(rockMesh);
      }
    }
  }

  private buildHazards(layout: CaveFloorLayout, depthTint: number): void {
    for (const hazard of layout.hazards) {
      const { x, z } = scenePoint(hazard);
      const radius = hazard.radius / M;
      const material = this.mat(HAZARD_COLORS[hazard.kind] ?? 0x9c86c9, {
        transparent: true, opacity: 0.34, depthWrite: false, emissive: HAZARD_COLORS[hazard.kind] ?? 0x9c86c9, emissiveIntensity: 0.45,
      });
      material.color.multiplyScalar(depthTint);
      const disc = new T.Mesh(this.geom(new T.CircleGeometry(radius, 20)), material);
      disc.rotation.x = -Math.PI / 2; disc.position.set(x, 0.03, z);
      disc.name = `cave-hazard:${hazard.kind}`;
      this.staticRoot.add(disc);
      this.hazards.push({ mesh: disc, baseScale: 1, phase: (hazard.x + hazard.y) * 0.01 });
    }
  }

  private buildResources(layout: CaveFloorLayout): void {
    for (const resource of layout.resources) {
      const { x, z } = scenePoint(resource);
      const group = new T.Group();
      group.position.set(x, 0, z);
      let glow: T.Mesh | null = null;
      if (resource.kind === 'ore') {
        const rock = this.mat(0x4d5550);
        const vein = this.mat(resource.variant === 'silver' ? 0xd8e0e6 : resource.variant === 'copper' ? 0xd99155 : 0xc9b16b, { emissive: 0x3a2c14, emissiveIntensity: 0.4 });
        for (let index = 0; index < 4; index += 1) {
          const chunk = new T.Mesh(this.geom(new T.DodecahedronGeometry(0.22 + index * 0.05, 0)), index === 0 ? vein : rock);
          chunk.position.set(Math.cos(index * 1.7) * 0.28, 0.18 + index * 0.06, Math.sin(index * 1.7) * 0.28);
          chunk.rotation.set(index, index * 0.7, index * 0.3);
          group.add(chunk);
        }
      } else if (resource.kind === 'crystal') {
        const material = this.mat(RESOURCE_COLORS.crystal ?? 0x8fe8f2, { emissive: 0x3f8fa0, emissiveIntensity: 1.1 });
        for (let index = 0; index < 3; index += 1) {
          const shard = new T.Mesh(this.geom(new T.OctahedronGeometry(0.16 + index * 0.04, 0)), material);
          shard.position.set((index - 1) * 0.2, 0.3 + index * 0.08, (index % 2) * 0.16 - 0.08);
          shard.scale.set(0.75, 1.9, 0.75);
          group.add(shard);
        }
        glow = new T.Mesh(this.geom(new T.CircleGeometry(0.55, 12)), this.mat(0x6fd8e8, { transparent: true, opacity: 0.18, depthWrite: false }));
        glow.rotation.x = -Math.PI / 2; glow.position.y = 0.02;
        group.add(glow);
      } else {
        const stem = this.mat(0x5b7a4f);
        const cap = this.mat(RESOURCE_COLORS.herb ?? 0x9fe07c, { emissive: 0x3f6a2a, emissiveIntensity: 0.7 });
        for (let index = 0; index < 3; index += 1) {
          const stalk = new T.Mesh(this.geom(new T.CylinderGeometry(0.025, 0.035, 0.34, 5)), stem);
          stalk.position.set((index - 1) * 0.16, 0.17, index % 2 ? 0.1 : -0.08);
          const top = new T.Mesh(this.geom(new T.SphereGeometry(0.11, 7, 5)), cap);
          top.position.set(stalk.position.x, 0.36, stalk.position.z);
          group.add(stalk, top);
        }
      }
      group.name = `cave-resource:${resource.id}`;
      this.staticRoot.add(group);
      this.resources.set(resource.id, { group, glow });
    }
  }

  private buildChests(layout: CaveFloorLayout): void {
    const wood = this.mat(0x6b4f34);
    const metal = this.mat(0xd4a94e, { emissive: 0x6a4d18, emissiveIntensity: 0.35 });
    for (const chest of layout.chests) {
      const { x, z } = scenePoint(chest);
      const group = new T.Group();
      group.position.set(x, 0, z);
      group.add(box(wood, 0.9, 0.5, 0.62, 0, 0.25, 0));
      group.add(box(metal, 0.92, 0.08, 0.64, 0, 0.52, 0));
      const lid = new T.Group();
      lid.position.set(0, 0.52, -0.31);
      lid.add(box(wood, 0.9, 0.24, 0.62, 0, 0.12, 0.31));
      lid.add(box(metal, 0.92, 0.06, 0.64, 0, 0.25, 0.31));
      group.add(lid);
      group.name = `cave-chest:${chest.id}`;
      this.staticRoot.add(group);
      this.chests.set(chest.id, { group, lid, opened: false });
    }
  }

  private buildRelic(layout: CaveFloorLayout): void {
    if (!layout.relic) return;
    const { x, z } = scenePoint(layout.relic);
    const material = this.mat(0xffe08a, { emissive: 0xffb84d, emissiveIntensity: 1.4 });
    const relic = new T.Mesh(this.geom(new T.OctahedronGeometry(0.32, 0)), material);
    relic.position.set(x, 1.05, z); relic.name = 'cave-relic';
    const ringMaterial = this.mat(0xffd27a, { transparent: true, opacity: 0.5, depthWrite: false, emissive: 0xffb347, emissiveIntensity: 0.8 });
    const ring = new T.Mesh(this.geom(new T.TorusGeometry(0.62, 0.04, 6, 20)), ringMaterial);
    ring.position.set(x, 0.08, z); ring.rotation.x = Math.PI / 2;
    this.staticRoot.add(relic, ring);
    this.relicMesh = relic; this.relicRing = ring;
  }

  private buildMarkers(layout: CaveFloorLayout): void {
    const exit = scenePoint(layout.exit);
    const warm = this.mat(0xffd27a, { emissive: 0xffb347, emissiveIntensity: 1.5 });
    const beam = this.mat(0xffcf80, { transparent: true, opacity: 0.22, depthWrite: false, emissive: 0xffb347, emissiveIntensity: 0.6 });
    const lantern = new T.Mesh(this.geom(new T.SphereGeometry(0.16, 8, 6)), warm);
    lantern.position.set(exit.x, 1.9, exit.z);
    const post = new T.Mesh(this.geom(new T.CylinderGeometry(0.05, 0.07, 1.9, 6)), this.mat(0x5a4433));
    post.position.set(exit.x, 0.95, exit.z);
    const beamMesh = new T.Mesh(this.geom(new T.CylinderGeometry(0.5, 0.5, 5.2, 10, 1, true)), beam);
    beamMesh.position.set(exit.x, 2.6, exit.z);
    beamMesh.name = 'cave-exit';
    this.staticRoot.add(lantern, post, beamMesh);
    this.exitBeam = beamMesh;
    if (layout.descent) {
      const descent = scenePoint(layout.descent);
      const pitMaterial = this.mat(0x06090a, { emissive: 0x0a1418, emissiveIntensity: 0.4 });
      const pit = new T.Mesh(this.geom(new T.CylinderGeometry(0.75, 1.0, 0.16, 12)), pitMaterial);
      pit.position.set(descent.x, 0.02, descent.z);
      const ringMaterial = this.mat(0xffcf80, { transparent: true, opacity: 0.5, depthWrite: false, emissive: 0xffb347, emissiveIntensity: 0.7 });
      const ring = new T.Mesh(this.geom(new T.TorusGeometry(0.95, 0.06, 6, 22)), ringMaterial);
      ring.position.set(descent.x, 0.1, descent.z); ring.rotation.x = Math.PI / 2;
      this.staticRoot.add(pit, ring);
      this.descentMesh = pit; this.descentRing = ring;
    }
  }

  private createMonster(monster: CaveMonsterView): MonsterRig {
    const palette = MONSTER_PALETTE[monster.kind] ?? MONSTER_PALETTE.crawler!;
    const group = new T.Group();
    const body = this.mat(palette.body);
    const accent = this.mat(palette.accent);
    const eye = this.mat(palette.eye, { emissive: palette.eye, emissiveIntensity: 1.2 });
    const materials = [body, accent];
    const baseColors = materials.map(material => material.color.clone());
    if (monster.kind === 'bat') {
      const torso = new T.Mesh(this.geom(new T.SphereGeometry(0.26, 8, 6)), body);
      torso.position.y = 0.1;
      const wingL = box(accent, 0.62, 0.06, 0.42, -0.42, 0.12, 0);
      const wingR = box(accent, 0.62, 0.06, 0.42, 0.42, 0.12, 0);
      wingL.rotation.z = 0.35; wingR.rotation.z = -0.35;
      const earL = new T.Mesh(this.geom(new T.ConeGeometry(0.07, 0.2, 4)), accent); earL.position.set(-0.12, 0.34, 0);
      const earR = new T.Mesh(this.geom(new T.ConeGeometry(0.07, 0.2, 4)), accent); earR.position.set(0.12, 0.34, 0);
      const eyeL = box(eye, 0.06, 0.06, 0.04, -0.09, 0.16, 0.24);
      const eyeR = box(eye, 0.06, 0.06, 0.04, 0.09, 0.16, 0.24);
      group.add(torso, wingL, wingR, earL, earR, eyeL, eyeR);
    } else if (monster.kind === 'grizzly' || monster.kind === 'warden') {
      const size = monster.kind === 'warden' ? 1.15 : 1;
      const torso = box(body, 1.25 * size, 1.15 * size, 0.9 * size, 0, 0.95 * size, 0);
      const head = box(accent, 0.8 * size, 0.66 * size, 0.68 * size, 0, 1.42 * size, 0.42 * size);
      const snout = box(monster.kind === 'warden' ? accent : this.mat(0xc18d63), 0.36 * size, 0.24 * size, 0.3 * size, 0, 1.32 * size, 0.8 * size);
      const legs: T.Mesh[] = [];
      for (const [lx, lz] of [[-0.42, -0.28], [0.42, -0.28], [-0.42, 0.28], [0.42, 0.28]] as const) {
        legs.push(box(body, 0.3 * size, 0.62 * size, 0.32 * size, lx * size, 0.31 * size, lz * size));
      }
      const eyeL = box(eye, 0.1, 0.08, 0.06, -0.2, 1.48 * size, 0.78 * size);
      const eyeR = box(eye, 0.1, 0.08, 0.06, 0.2, 1.48 * size, 0.78 * size);
      const hornL = new T.Mesh(this.geom(new T.ConeGeometry(0.09 * size, 0.4 * size, 5)), accent);
      hornL.position.set(-0.3 * size, 1.82 * size, 0.3 * size);
      const hornR = hornL.clone(); hornR.position.x = 0.3 * size;
      const core = monster.kind === 'warden'
        ? new T.Mesh(this.geom(new T.OctahedronGeometry(0.22, 0)), eye)
        : null;
      if (core) { core.position.set(0, 1.05, 0.5); group.add(core); }
      group.add(torso, head, snout, ...legs, eyeL, eyeR, hornL, hornR);
    } else if (monster.kind === 'stone') {
      const torso = box(accent, 1.0, 1.0, 0.8, 0, 0.9, 0);
      const head = box(body, 0.62, 0.5, 0.56, 0, 1.38, 0.12);
      const armL = box(accent, 0.26, 0.9, 0.28, -0.64, 0.85, 0);
      const armR = box(accent, 0.26, 0.9, 0.28, 0.64, 0.85, 0);
      const legL = box(body, 0.3, 0.5, 0.34, -0.26, 0.25, 0);
      const legR = box(body, 0.3, 0.5, 0.34, 0.26, 0.25, 0);
      const eyeL = box(eye, 0.08, 0.07, 0.05, -0.15, 1.4, 0.41);
      const eyeR = box(eye, 0.08, 0.07, 0.05, 0.15, 1.4, 0.41);
      group.add(torso, head, armL, armR, legL, legR, eyeL, eyeR);
    } else {
      const shell = box(body, 1.0, 0.42, 0.78, 0, 0.42, 0);
      const ridge = box(accent, 0.66, 0.26, 0.6, 0, 0.72, 0);
      const head = box(accent, 0.42, 0.34, 0.36, 0, 0.44, 0.5);
      const legMeshes: T.Mesh[] = [];
      for (const [lx, lz] of [[-0.36, -0.24], [0.36, -0.24], [-0.36, 0.24], [0.36, 0.24], [-0.5, 0], [0.5, 0]] as const) {
        legMeshes.push(box(body, 0.13, 0.32, 0.16, lx, 0.16, lz));
      }
      const eyeL = box(eye, 0.06, 0.06, 0.04, -0.12, 0.48, 0.69);
      const eyeR = box(eye, 0.06, 0.06, 0.04, 0.12, 0.48, 0.69);
      group.add(shell, ridge, head, ...legMeshes, eyeL, eyeR);
    }
    const scale = (monster.boss ? 1.45 : 1) * (monster.kind === 'bat' ? 1 : 1.05);
    group.scale.setScalar(scale);
    group.name = `cave-monster:${monster.id}`;
    const barBack = new T.Sprite(new T.SpriteMaterial({ color: 0x15120f, depthTest: false, transparent: true, opacity: 0.85 }));
    const barFill = new T.Sprite(new T.SpriteMaterial({ color: monster.boss ? 0xff7a5c : 0xe8b25a, depthTest: false, transparent: true }));
    barBack.scale.set(1.25, 0.11, 1);
    barFill.scale.set(1.2, 0.07, 1);
    barBack.renderOrder = 10; barFill.renderOrder = 11;
    this.dynamicRoot.add(group, barBack, barFill);
    const start = scenePoint(monster);
    return {
      group, materials, baseColors, height: palette.height * scale,
      x: start.x, z: start.z, targetX: start.x, targetZ: start.z,
      barBack, barFill, kind: monster.kind, boss: monster.boss,
      phase: (monster.x * 0.017 + monster.y * 0.013) % (Math.PI * 2),
    };
  }

  /** Updates dynamic entities, pickup visibility, lights and animation. */
  update(state: CaveSceneState): void {
    const { view, player, time, dt } = state;
    const layout = view.level_layout;
    this.setFloor(layout);
    const playerScene = scenePoint(player);
    this.playerLight.position.set(playerScene.x, 1.75, playerScene.z);
    // Reassign the small torch light pool to the nearest torches.
    const nearest = [...this.torches]
      .sort((a, b) => Math.hypot(a.x - playerScene.x, a.z - playerScene.z) - Math.hypot(b.x - playerScene.x, b.z - playerScene.z));
    for (let index = 0; index < this.torchLights.length; index += 1) {
      const light = this.torchLights[index]!;
      const anchor = nearest[index];
      if (!anchor) { light.intensity = 0; continue; }
      const flicker = 0.88 + 0.12 * Math.sin(time / 130 + anchor.x * 1.7);
      light.position.set(anchor.x, 2.05, anchor.z);
      light.intensity = 2.1 * flicker;
    }
    // Resource nodes disappear once gathered.
    for (const resource of view.resources) {
      const rig = this.resources.get(resource.id);
      if (!rig) continue;
      rig.group.visible = !resource.gathered;
    }
    // Chests open once.
    for (const chest of view.chests) {
      const rig = this.chests.get(chest.id);
      if (!rig) continue;
      if (chest.opened && !rig.opened) { rig.opened = true; rig.lid.rotation.x = -1.25; }
    }
    if (this.relicMesh) {
      const visible = Boolean(view.relic && !view.relic.collected);
      this.relicMesh.visible = visible;
      if (this.relicRing) this.relicRing.visible = visible;
      if (visible) {
        this.relicMesh.position.y = 1.02 + Math.sin(time / 420) * 0.12;
        this.relicMesh.rotation.y = time / 900;
      }
    }
    for (const hazard of this.hazards) {
      const pulse = 1 + 0.06 * Math.sin(time / 320 + hazard.phase);
      hazard.mesh.scale.setScalar(hazard.baseScale * pulse);
    }
    if (this.exitBeam) {
      const material = this.exitBeam.material as T.MeshLambertMaterial;
      material.opacity = view.depth > 1 ? 0.16 : 0.24 + 0.05 * Math.sin(time / 500);
    }
    if (this.descentRing) {
      const material = this.descentRing.material as T.MeshLambertMaterial;
      material.opacity = view.cleared ? 0.72 + 0.16 * Math.sin(time / 280) : 0.22;
      material.emissiveIntensity = view.cleared ? 1.3 : 0.3;
    }
    // Monsters: create/update/remove by id, smooth server positions.
    const seen = new Set<string>();
    const lerp = 1 - Math.exp(-12 * Math.min(0.1, Math.max(0, dt)));
    for (const monster of view.monsters) {
      seen.add(monster.id);
      let rig = this.monsters.get(monster.id);
      if (!rig) { rig = this.createMonster(monster); this.monsters.set(monster.id, rig); }
      const target = scenePoint(monster);
      rig.targetX = target.x; rig.targetZ = target.z;
      rig.x += (rig.targetX - rig.x) * lerp;
      rig.z += (rig.targetZ - rig.z) * lerp;
      const alive = monster.alive;
      rig.group.visible = alive; rig.barBack.visible = alive; rig.barFill.visible = alive;
      if (!alive) continue;
      const bob = rig.kind === 'bat'
        ? 1.25 + Math.sin(time / 220 + rig.phase) * 0.18
        : Math.abs(Math.sin(time / 260 + rig.phase)) * 0.06;
      rig.group.position.set(rig.x, bob, rig.z);
      rig.group.rotation.y = Math.atan2(playerScene.x - rig.x, playerScene.z - rig.z);
      if (monster.hit) {
        for (const material of rig.materials) material.color.setHex(0xe14b3f);
      } else {
        rig.materials.forEach((material, index) => material.color.copy(rig.baseColors[index]!));
      }
      const barY = (rig.kind === 'bat' ? 1.95 : rig.height + 0.45);
      rig.barBack.position.set(rig.x, barY, rig.z);
      rig.barFill.position.set(rig.x, barY, rig.z);
      const ratio = monster.max_hp > 0 ? Math.max(0, Math.min(1, monster.hp / monster.max_hp)) : 0;
      rig.barFill.scale.x = Math.max(0.001, 1.2 * ratio);
      rig.barFill.visible = monster.hp < monster.max_hp || monster.boss;
      rig.barBack.visible = monster.hp < monster.max_hp || monster.boss;
    }
    for (const [id, rig] of this.monsters) {
      if (seen.has(id)) continue;
      this.dynamicRoot.remove(rig.group, rig.barBack, rig.barFill);
      rig.group.traverse(node => {
        if (node instanceof T.Mesh) {
          node.geometry.dispose();
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          for (const material of materials) material.dispose();
        }
      });
      rig.barBack.material.dispose(); rig.barFill.material.dispose();
      this.monsters.delete(id);
    }
    this.lastDiagnostics.monsters = this.monsters.size;
  }

  diagnostics() { return { ...this.lastDiagnostics, torches: this.torches.length, loadedFloor: this.layout?.floor_id ?? null }; }

  dispose(): void {
    this.clearStatic();
    this.clearMonsters();
    for (const light of this.torchLights) this.scene.remove(light);
    this.scene.remove(this.playerLight, this.hemisphere, this.staticRoot, this.dynamicRoot);
  }
}
