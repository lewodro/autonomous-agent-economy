/**
 * 3D presentation for the authoritative cave run.
 *
 * The cave page already owns the gameplay: CaveService decides position,
 * health, monster state, damage and rewards, and `cave.ts` sends intents and
 * paints the returned view. This module only paints that same view in three
 * dimensions. It never invents a hit, a kill or a reward; every visual
 * reaction is derived from a change the server already reported.
 *
 * Geometry is generated from the shared level layout (room rectangles) and
 * streamed per chunk, so the underground is never built or held in memory all
 * at once. Materials, props and creature shapes are procedural and reused.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface CaveRoom { x: number; y: number; width: number; height: number }
export interface CaveTorch { x: number; y: number; radius: number }
export interface CaveProp { kind: string; x: number; y: number }
export interface CaveLevel {
  level: number; name: string; ambient: number; bounds: CaveRoom;
  entry: { x: number; y: number }; exit: { x: number; y: number } | null;
  descent: { x: number; y: number } | null; rooms: CaveRoom[];
  torches: CaveTorch[]; props: CaveProp[];
}
export interface CaveMonster {
  id: string; kind: string; boss: boolean; x: number; y: number;
  hp: number; max_hp: number; alive: boolean; state: string; hit: boolean; hit_until: number;
}
export interface CaveChest { id: string; x: number; y: number; opened: boolean }
export interface CaveView {
  level: number; status: string;
  player: { x: number; y: number; facing: string; hp: number; max_hp: number };
  monsters: CaveMonster[]; chests: CaveChest[];
  kills: number; required: number; cleared: boolean; can_descend: boolean;
  weapon: { id: string; name: string; damage: number; range: number } | null;
  potion?: { available: number; heal: number };
}

export type CaveQualityName = 'low' | 'balanced' | 'high';
export interface CaveQuality {
  name: CaveQualityName; pixelRatio: number; maxLights: number;
  dust: number; sparks: number; chunkRadius: number; fogDensity: number;
}

/** Device- and size-aware defaults. A caller preference is a ceiling, never a floor. */
export function caveQuality(width: number, height: number, coarse: boolean, preferred: CaveQualityName | null = null): CaveQuality {
  const pixels = Math.max(1, width * height);
  let name: CaveQualityName = coarse ? 'low' : 'balanced';
  if (!coarse && pixels >= 900_000) name = 'high';
  if (preferred === 'low') name = 'low';
  if (preferred === 'balanced' && name === 'high') name = 'balanced';
  if (preferred === 'high' && !coarse) name = 'high';
  const table: Record<CaveQualityName, Omit<CaveQuality, 'name'>> = {
    low: { pixelRatio: 1, maxLights: 2, dust: 70, sparks: 30, chunkRadius: 1, fogDensity: 0.0016 },
    balanced: { pixelRatio: Math.min(1.5, 1.25), maxLights: 4, dust: 140, sparks: 60, chunkRadius: 2, fogDensity: 0.0012 },
    high: { pixelRatio: 1.75, maxLights: 6, dust: 220, sparks: 90, chunkRadius: 2, fogDensity: 0.001 },
  };
  return { name, ...table[name] };
}

export interface CaveGrid { cell: number; cols: number; rows: number; walk: Uint8Array }

/** Walkable cells of the room union. Walls are generated on their boundary. */
export function caveGrid(bounds: CaveRoom, rooms: CaveRoom[], cell = 20): CaveGrid {
  const cols = Math.ceil(bounds.width / cell), rows = Math.ceil(bounds.height / cell);
  const walk = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = bounds.x + (col + 0.5) * cell, y = bounds.y + (row + 0.5) * cell;
      if (rooms.some(room => x >= room.x && x <= room.x + room.width && y >= room.y && y <= room.y + room.height)) {
        walk[row * cols + col] = 1;
      }
    }
  }
  return { cell, cols, rows, walk };
}

function hash(x: number, y: number, seed = 0): number {
  let value = Math.imul(x ^ seed, 374761393) + Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function tinted(geometry: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const shape = geometry.index ? geometry.toNonIndexed() : geometry;
  const color = new THREE.Color(hex), count = shape.attributes.position!.count;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) { values[i * 3] = color.r; values[i * 3 + 1] = color.g; values[i * 3 + 2] = color.b; }
  shape.setAttribute('color', new THREE.BufferAttribute(values, 3));
  return shape;
}

const ROCK = 0x6b7267, ROCK_DARK = 0x545a50, ROCK_LIGHT = 0x808878, MOSS = 0x6b7a4f, MUD = 0x5c6055;

function noiseTexture(): THREE.DataTexture {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const value = 118 + Math.round(70 * hash(i % size, Math.floor(i / size), 7));
    data.set([value, value, value, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function glowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,.55)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface MonsterVisual {
  group: THREE.Group; body: THREE.Object3D; bar: THREE.Group; fill: THREE.Mesh;
  materials: THREE.MeshStandardMaterial[]; hp: number; alive: boolean; state: string;
  dyingAt: number; hitUntil: number; phase: number;
}
interface Chunk { group: THREE.Group; mesh: THREE.Mesh }
interface TorchVisual { x: number; z: number; flame: THREE.Mesh; glow: THREE.Sprite; phase: number }
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }

export interface Cave3DOptions {
  overlay?: HTMLElement | null;
  quality?: CaveQualityName | null;
  reduced?: boolean;
}

export class Cave3D {
  readonly mode = '3d' as const;
  private canvas: HTMLCanvasElement;
  private overlay: HTMLElement | null;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-240, 240, 180, -180, 0.1, 1600);
  private qualityName: CaveQualityName | null;
  private quality: CaveQuality;
  private reduced: boolean;
  private width = 1; private height = 1;
  private clock = 0; private lastFrame = 0; private fps = 60; private metricsAt = 0;

  private grid: CaveGrid | null = null;
  private level: CaveLevel | null = null;
  private chunks = new Map<string, Chunk>();
  private torchVisuals: TorchVisual[] = [];
  private torchLights: THREE.PointLight[] = [];
  private playerLight: THREE.PointLight;
  private player = new THREE.Group();
  private playerBody = new THREE.Group();
  private swordPivot = new THREE.Group();
  private slash: THREE.Mesh;
  private slashAt = -Infinity;
  private monsters = new Map<string, MonsterVisual>();
  private chests = new Map<string, { group: THREE.Group; lid: THREE.Object3D; glow: THREE.Sprite; opened: boolean }>();
  private dynamic = new THREE.Group();
  private dust: THREE.Points;
  private dustPositions: Float32Array;
  private sparks: THREE.Points;
  private sparkData: Spark[] = [];
  private sparkPositions: Float32Array;
  private sparkColors: Float32Array;
  private sparkCursor = 0;
  private disposables = new Set<{ dispose(): void }>();
  private glow = glowTexture();
  private noise = noiseTexture();
  private facing = 0; private targetFacing = 0;
  private swing = -Infinity;
  private labels: Array<{ element: HTMLElement; x: number; z: number; until: number }> = [];

  constructor(canvas: HTMLCanvasElement, options: Cave3DOptions = {}) {
    this.canvas = canvas;
    this.overlay = options.overlay ?? null;
    this.qualityName = options.quality ?? null;
    this.reduced = options.reduced ?? false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.35;
    this.renderer.setClearColor(0x05080a, 1);
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
    this.quality = caveQuality(480, 360, coarse, this.qualityName);
    this.scene.fog = new THREE.FogExp2(0x060a0b, this.quality.fogDensity);
    this.scene.add(new THREE.AmbientLight(0x7a8c7d, 2.1));
    this.scene.add(new THREE.HemisphereLight(0x4c6a60, 0x1d241d, 1.2));
    const key = new THREE.DirectionalLight(0xb6cdbc, 0.9);
    key.position.set(180, 420, 140);
    this.scene.add(key);
    this.playerLight = new THREE.PointLight(0xffd9a0, 70, 210, 1);
    this.scene.add(this.playerLight);
    for (let i = 0; i < this.quality.maxLights; i += 1) {
      const light = new THREE.PointLight(0xffa95a, 0, 360, 1);
      this.torchLights.push(light);
      this.scene.add(light);
    }
    this.scene.add(this.dynamic);
    this.scene.add(this.player);
    this.player.add(this.playerBody);
    this.buildPlayer();
    this.slash = this.buildSlash();
    this.player.add(this.slash);
    const dust = this.buildDust();
    this.dust = dust.points; this.dustPositions = dust.positions;
    const sparks = this.buildSparks();
    this.sparks = sparks.points; this.sparkPositions = sparks.positions; this.sparkColors = sparks.colors;
    this.resize();
  }

  get qualityNameValue(): CaveQualityName { return this.quality.name; }

  private track<T extends { dispose(): void }>(value: T): T { this.disposables.add(value); return value; }

  private buildPlayer() {
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(7.6, 24, 7), new THREE.MeshStandardMaterial({ color: 0x4d6b58, roughness: 0.82, flatShading: true }));
    cloak.position.y = 12;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.2, 12, 6), new THREE.MeshStandardMaterial({ color: 0x54604a, roughness: 0.86, flatShading: true }));
    torso.position.y = 24;
    const head = new THREE.Mesh(new THREE.SphereGeometry(4.6, 8, 6), new THREE.MeshStandardMaterial({ color: 0x8a6a4e, roughness: 0.7, flatShading: true }));
    head.position.y = 33;
    const hood = new THREE.Mesh(new THREE.ConeGeometry(6, 9, 7), new THREE.MeshStandardMaterial({ color: 0x2c3f36, roughness: 0.88, flatShading: true }));
    hood.position.y = 37;
    this.playerBody.add(cloak, torso, head, hood);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.4, 9, 2.4), new THREE.MeshStandardMaterial({ color: 0x4b5644, roughness: 0.86 }));
    arm.position.set(5, 26, 2);
    arm.rotation.z = -0.5;
    this.playerBody.add(arm);
    this.swordPivot.position.set(6, 27, 3);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.5, 20, 0.7), new THREE.MeshStandardMaterial({ color: 0xaebbc0, metalness: 0.72, roughness: 0.28 }));
    blade.position.y = 10;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(5, 1.1, 1.4), new THREE.MeshStandardMaterial({ color: 0x6d5a3a, metalness: 0.5, roughness: 0.5 }));
    const grip = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4, 1.2), new THREE.MeshStandardMaterial({ color: 0x3a2f22 }));
    grip.position.y = -2.4;
    this.swordPivot.add(blade, guard, grip);
    this.swordPivot.rotation.x = -0.35;
    this.playerBody.add(this.swordPivot);
    for (const mesh of [cloak, torso, head, hood, arm, blade, guard, grip]) this.track(mesh.geometry as unknown as { dispose(): void });
  }

  private buildSlash(): THREE.Mesh {
    const geometry = new THREE.RingGeometry(12, 30, 20, 1, Math.PI * 0.08, Math.PI * 0.84);
    const material = new THREE.MeshBasicMaterial({ color: 0xd9ecbf, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 22;
    return mesh;
  }

  private buildDust() {
    const positions = new Float32Array(this.quality.dust * 3);
    for (let i = 0; i < this.quality.dust; i += 1) {
      positions[i * 3] = (hash(i, 1, 3) - 0.5) * 700;
      positions[i * 3 + 1] = 8 + hash(i, 2, 3) * 60;
      positions[i * 3 + 2] = (hash(i, 3, 3) - 0.5) * 520;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({ color: 0x93a486, size: 1.8, transparent: true, opacity: 0.42, depthWrite: false });
    const points = new THREE.Points(geometry, material);
    this.scene.add(points);
    return { points, positions };
  }

  private buildSparks() {
    const positions = new Float32Array(this.quality.sparks * 3).fill(-999);
    const colors = new Float32Array(this.quality.sparks * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({ size: 4, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
    const points = new THREE.Points(geometry, material);
    this.scene.add(points);
    for (let i = 0; i < this.quality.sparks; i += 1) this.sparkData.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
    return { points, positions, colors };
  }

  resize(): void {
    const width = this.canvas.clientWidth || 480, height = this.canvas.clientHeight || 360;
    this.width = width; this.height = height;
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    const aspect = width / Math.max(1, height);
    const viewWidth = 480, viewHeight = 360;
    const tilt = 0.42;
    let w = viewWidth, h = viewHeight;
    if (aspect > viewWidth / viewHeight) w = viewHeight * aspect; else h = viewWidth / aspect;
    this.camera.left = -w / 2; this.camera.right = w / 2;
    this.camera.top = h / 2 * Math.cos(tilt); this.camera.bottom = -h / 2 * Math.cos(tilt);
    this.camera.updateProjectionMatrix();
  }

  /** Rebuild streamed geometry for a new floor. The old floor is disposed. */
  setLevel(level: CaveLevel): void {
    this.level = level;
    this.grid = caveGrid(level.bounds, level.rooms);
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.disposeGroup(this.dynamic);
    this.dynamic.clear();
    this.monsters.clear();
    this.chests.clear();
    this.torchVisuals = [];
    this.scene.fog = new THREE.FogExp2(0x060a0b, this.quality.fogDensity * (0.7 + (1 - Math.min(0.3, level.ambient)) * 1.4));
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(level.bounds.width + 240, level.bounds.height + 240),
      new THREE.MeshStandardMaterial({ color: 0x1c211d, roughness: 1 }));
    backdrop.rotation.x = -Math.PI / 2;
    backdrop.position.set(level.bounds.x + level.bounds.width / 2, -7, level.bounds.y + level.bounds.height / 2);
    this.dynamic.add(backdrop);
    this.buildTorches();
    this.buildProps();
    this.buildDressing();
    this.buildPortals();
    this.buildPuddles();
  }

  private buildTorches() {
    if (!this.level) return;
    for (const torch of this.level.torches) {
      const group = new THREE.Group();
      group.position.set(torch.x, 0, torch.y);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2, 26, 5), new THREE.MeshStandardMaterial({ color: 0x3b2d20, roughness: 0.9 }));
      pole.position.y = 13;
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(5, 3, 4, 7), new THREE.MeshStandardMaterial({ color: 0x4c3c2a, metalness: 0.35, roughness: 0.6 }));
      bowl.position.y = 27;
      const flame = new THREE.Mesh(new THREE.SphereGeometry(3.4, 7, 5), new THREE.MeshBasicMaterial({ color: 0xffc46a, toneMapped: false }));
      flame.position.y = 30;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0xff9a4a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.setScalar(90);
      glow.position.y = 30;
      group.add(pole, bowl, flame, glow);
      this.dynamic.add(group);
      this.torchVisuals.push({ x: torch.x, z: torch.y, flame, glow, phase: hash(torch.x, torch.y, 9) * 6.28 });
    }
  }

  private buildProps() {
    if (!this.level) return;
    for (const [index, prop] of this.level.props.entries()) {
      const seed = hash(prop.x, prop.y, this.level.level + index);
      let mesh: THREE.Mesh | null = null;
      if (prop.kind === 'crystal') {
        const geometry = new THREE.OctahedronGeometry(7 + seed * 5, 0);
        const material = new THREE.MeshStandardMaterial({ color: 0x4f8f86, emissive: 0x3fd8c4, emissiveIntensity: 0.85, roughness: 0.25, metalness: 0.15, flatShading: true });
        mesh = new THREE.Mesh(geometry, material);
        mesh.scale.y = 1.8;
        mesh.position.set(prop.x, 10, prop.y);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0x4fe0cc, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.setScalar(52);
        halo.position.set(prop.x, 12, prop.y);
        this.dynamic.add(halo);
      } else if (prop.kind === 'pillar') {
        const geometry = new THREE.CylinderGeometry(9, 11, 58, 6);
        mesh = new THREE.Mesh(geometry, this.rockMaterial());
        mesh.position.set(prop.x, 29, prop.y);
      } else if (prop.kind === 'crate') {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 18), new THREE.MeshStandardMaterial({ color: 0x5a4a33, roughness: 0.85, flatShading: true }));
        mesh.position.set(prop.x, 8, prop.y);
        mesh.rotation.y = seed * 1.2;
      } else if (prop.kind === 'bones') {
        const parts: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 4; i += 1) {
          const bone = new THREE.CylinderGeometry(1.1, 1.1, 12 + hash(i, index) * 8, 4);
          bone.rotateZ(Math.PI / 2);
          bone.rotateY(hash(i, index, 4) * 6.28);
          bone.translate(prop.x + (hash(i, 1, 5) - 0.5) * 16, 1.4, prop.y + (hash(i, 2, 5) - 0.5) * 16);
          parts.push(tinted(bone, 0xb9b39a));
        }
        const skull = new THREE.SphereGeometry(3.4, 6, 4);
        skull.scale(1.1, 0.8, 1.2);
        skull.translate(prop.x + 6, 3, prop.y - 4);
        parts.push(tinted(skull, 0xc6c0a6));
        const merged = mergeGeometries(parts, false);
        if (merged) mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
      } else {
        // rubble and unknown kinds share one weathered cluster
        const parts: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 5; i += 1) {
          const stone = new THREE.DodecahedronGeometry(2 + hash(i, index, 6) * 4, 0);
          stone.scale(1.2, 0.6, 1);
          stone.translate(prop.x + (hash(i, 1, 6) - 0.5) * 20, 1, prop.y + (hash(i, 2, 6) - 0.5) * 20);
          parts.push(tinted(stone, i % 2 ? 0x4a4f47 : 0x3b403a));
        }
        const merged = mergeGeometries(parts, false);
        if (merged) mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
      }
      if (mesh) { mesh.rotation.y = seed * 0.8; this.dynamic.add(mesh); }
    }
  }

  /**
   * Deterministic set dressing per chamber: crystal seams, stalagmites, mine
   * timber, fallen columns and nests. Purely visual, never collidable, and
   * seeded by room and floor so a descent feels like a different place.
   */
  private buildDressing() {
    if (!this.level) return;
    const level = this.level;
    const crystal = new THREE.MeshStandardMaterial({ color: 0x5c9a8f, emissive: 0x35c8b4, emissiveIntensity: 0.7, roughness: 0.28, flatShading: true });
    const timber = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.9, flatShading: true });
    const bone = new THREE.MeshStandardMaterial({ color: 0xbdb598, roughness: 0.9, flatShading: true });
    const rock = new THREE.MeshStandardMaterial({ color: ROCK_DARK, roughness: 0.98, flatShading: true });
    const avoid = [level.entry, level.exit, level.descent].filter(Boolean) as Array<{ x: number; y: number }>;
    for (const [index, room] of level.rooms.entries()) {
      const seed = hash(room.x, room.y, level.level + index);
      const clusters = 1 + Math.floor(hash(room.y, room.x, level.level + 3) * 2);
      for (let cluster = 0; cluster < clusters; cluster += 1) {
        const x = room.x + 40 + hash(index, cluster, 81) * Math.max(1, room.width - 80);
        const y = room.y + 40 + hash(cluster, index, 82) * Math.max(1, room.height - 80);
        if (avoid.some(point => Math.hypot(point.x - x, point.y - y) < 56)) continue;
        const kind = hash(index, cluster, 83);
        if (kind < 0.28) {
          for (let i = 0; i < 4; i += 1) {
            const shard = new THREE.Mesh(new THREE.OctahedronGeometry(4 + hash(i, cluster, 84) * 6, 0), crystal);
            shard.position.set(x + (hash(i, cluster, 85) - 0.5) * 22, 4 + hash(i, cluster, 86) * 8, y + (hash(i, cluster, 87) - 0.5) * 22);
            shard.rotation.set(hash(i, 1, 88) * 0.5, hash(i, 2, 88) * 6.28, hash(i, 3, 88) * 0.5);
            shard.scale.y = 1.6 + hash(i, 4, 88);
            this.dynamic.add(shard);
          }
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0x4fe0cc, transparent: true, opacity: 0.26, depthWrite: false, blending: THREE.AdditiveBlending }));
          halo.position.set(x, 10, y); halo.scale.setScalar(48);
          this.dynamic.add(halo);
        } else if (kind < 0.5) {
          for (let i = 0; i < 3; i += 1) {
            const spike = new THREE.Mesh(new THREE.ConeGeometry(5 + hash(i, cluster, 91) * 5, 18 + hash(i, cluster, 92) * 22, 5), rock);
            spike.position.set(x + (hash(i, 1, 93) - 0.5) * 26, 10, y + (hash(i, 2, 93) - 0.5) * 26);
            this.dynamic.add(spike);
          }
        } else if (kind < 0.68) {
          // Abandoned mining frame with a tipped cart.
          for (const side of [-1, 1]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(5, 40, 5), timber);
            post.position.set(x + side * 18, 20, y);
            this.dynamic.add(post);
          }
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(46, 5, 6), timber);
          lintel.position.set(x, 40, y);
          const cart = new THREE.Mesh(new THREE.BoxGeometry(18, 12, 12), timber);
          cart.position.set(x + 8, 6, y + 16);
          cart.rotation.z = 0.4;
          this.dynamic.add(lintel, cart);
        } else if (kind < 0.84) {
          // Fallen column and its capital.
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 40, 7), rock);
          shaft.rotation.z = Math.PI / 2;
          shaft.rotation.y = hash(index, cluster, 95) * 3;
          shaft.position.set(x, 7, y);
          const capital = new THREE.Mesh(new THREE.BoxGeometry(16, 6, 16), rock);
          capital.position.set(x + 20, 3, y + 8);
          capital.rotation.y = 0.5;
          this.dynamic.add(shaft, capital);
        } else {
          // A nest: bones ringed around pale eggs.
          for (let i = 0; i < 5; i += 1) {
            const rib = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 12 + hash(i, cluster, 96) * 8, 4), bone);
            rib.rotation.z = Math.PI / 2;
            rib.rotation.y = i * 1.3;
            rib.position.set(x + Math.cos(i * 1.3) * 10, 1.5, y + Math.sin(i * 1.3) * 10);
            this.dynamic.add(rib);
          }
          for (let i = 0; i < 3; i += 1) {
            const egg = new THREE.Mesh(new THREE.SphereGeometry(3.4, 6, 5), bone);
            egg.scale.y = 1.35;
            egg.position.set(x + (i - 1) * 6, 4, y + (hash(i, cluster, 97) - 0.5) * 8);
            this.dynamic.add(egg);
          }
        }
      }
    }
  }

  private buildPortals() {
    if (!this.level) return;
    const beacon = (x: number, y: number, color: number, scale: number) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
      sprite.position.set(x, 16, y);
      sprite.scale.setScalar(scale);
      this.dynamic.add(sprite);
    };
    if (this.level.exit) {
      const exit = this.level.exit;
      const left = new THREE.Mesh(new THREE.BoxGeometry(8, 30, 8), this.rockMaterial());
      left.position.set(exit.x - 14, 15, exit.y);
      const right = left.clone();
      right.position.x = exit.x + 14;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(38, 7, 9), this.rockMaterial());
      lintel.position.set(exit.x, 33, exit.y);
      this.dynamic.add(left, right, lintel);
      beacon(exit.x, exit.y, 0xbfffb0, 70);
    }
    if (this.level.descent) {
      const descent = this.level.descent;
      const ring = new THREE.Mesh(new THREE.RingGeometry(16, 24, 20), new THREE.MeshBasicMaterial({ color: 0xf0cf75, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(descent.x, 1.2, descent.y);
      this.dynamic.add(ring);
      for (let i = 0; i < 5; i += 1) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(30 - i * 3, 3, 9), this.rockMaterial());
        step.position.set(descent.x, -2 - i * 2.4, descent.y + i * 6);
        this.dynamic.add(step);
      }
      beacon(descent.x, descent.y, 0xffb968, 64);
    }
  }

  private buildPuddles() {
    if (!this.level) return;
    const material = new THREE.MeshStandardMaterial({ color: 0x132825, metalness: 0.72, roughness: 0.16, transparent: true, opacity: 0.78 });
    let placed = 0;
    for (const [index, room] of this.level.rooms.entries()) {
      if (placed >= 2 || room.width < 160 || room.height < 120) continue;
      if (hash(index, this.level.level, 11) < 0.45) continue;
      const x = room.x + room.width * (0.3 + hash(index, 2, 12) * 0.4);
      const y = room.y + room.height * (0.3 + hash(index, 3, 12) * 0.4);
      const radius = 22 + hash(index, 4, 12) * 26;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 22), material);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(x, 0.6, y);
      this.dynamic.add(disc);
      const sheen = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.55, 18), new THREE.MeshBasicMaterial({ color: 0x35564e, transparent: true, opacity: 0.22, depthWrite: false }));
      sheen.rotation.x = -Math.PI / 2;
      sheen.position.set(x - radius * 0.2, 0.8, y - radius * 0.16);
      this.dynamic.add(sheen);
      placed += 1;
    }
  }

  private rockMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02, flatShading: true, bumpMap: this.noise, bumpScale: 0.6 });
  }

  private buildChunk(key: string, col: number, row: number): Chunk {
    const grid = this.grid!;
    const cell = grid.cell;
    const parts: THREE.BufferGeometry[] = [];
    for (let r = row * 9; r < Math.min(grid.rows, (row + 1) * 9); r += 1) {
      for (let c = col * 12; c < Math.min(grid.cols, (col + 1) * 12); c += 1) {
        if (grid.walk[r * grid.cols + c] !== 1) continue;
        const x = (c + 0.5) * cell, z = (r + 0.5) * cell;
        const grain = hash(c, r, 21);
        const floor = new THREE.BoxGeometry(cell, 4, cell);
        floor.translate(x, -2, z);
        parts.push(tinted(floor, grain > 0.72 ? MUD : grain > 0.36 ? ROCK_DARK : ROCK));
        const neighbours: Array<[number, number, number, number, number]> = [
          [0, -1, x, z - cell / 2, 0], [0, 1, x, z + cell / 2, 0],
          [-1, 0, x - cell / 2, z, 1], [1, 0, x + cell / 2, z, 1],
        ];
        for (const [dc, dr, wx, wz, axis] of neighbours) {
          const nc = c + dc, nr = r + dr;
          const inside = nc >= 0 && nr >= 0 && nc < grid.cols && nr < grid.rows && grid.walk[nr * grid.cols + nc] === 1;
          if (inside) continue;
          const height = 62 + hash(c, r, axis + 30) * 18;
          const wall = axis === 0
            ? new THREE.BoxGeometry(cell + 6, height, 8)
            : new THREE.BoxGeometry(8, height, cell + 6);
          wall.translate(wx + (axis === 1 ? Math.sign(dc) * 3 : 0), height / 2 - 2, wz + (axis === 0 ? Math.sign(dr) * 3 : 0));
          parts.push(tinted(wall, hash(c, r, 41) > 0.7 ? MOSS : ROCK_LIGHT));
          if (hash(c, r, 51) > 0.86) {
            const cap = new THREE.BoxGeometry(axis === 0 ? cell + 8 : 12, 5, axis === 0 ? 12 : cell + 8);
            cap.translate(wx + (axis === 1 ? Math.sign(dc) * 3 : 0), height - 1, wz + (axis === 0 ? Math.sign(dr) * 3 : 0));
            parts.push(tinted(cap, MOSS));
          }
        }
        if (hash(c, r, 61) > 0.93) {
          const spike = new THREE.ConeGeometry(4 + hash(c, r, 62) * 6, 16 + hash(c, r, 63) * 18, 5);
          spike.rotateX(Math.PI);
          spike.translate(x + (hash(c, r, 64) - 0.5) * 10, 52, z + (hash(c, r, 65) - 0.5) * 10);
          parts.push(tinted(spike, ROCK_DARK));
        }
      }
    }
    const geometry = parts.length ? mergeGeometries(parts, false) : new THREE.BufferGeometry();
    for (const part of parts) part.dispose();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.rockMaterial());
    const group = new THREE.Group();
    group.name = `cave-chunk:${key}`;
    group.add(mesh);
    this.scene.add(group);
    return { group, mesh };
  }

  private disposeChunk(chunk: Chunk) {
    chunk.mesh.geometry.dispose();
    const material = chunk.mesh.material;
    if (Array.isArray(material)) material.forEach(value => value.dispose());
    else material.dispose();
    chunk.group.removeFromParent();
  }

  private stream(cx: number, cz: number) {
    if (!this.grid) return;
    const cell = this.grid.cell, columns = Math.ceil(this.grid.cols / 12), rows = Math.ceil(this.grid.rows / 9);
    const centerCol = Math.floor(cx / (12 * cell)), centerRow = Math.floor(cz / (9 * cell));
    const radius = this.quality.chunkRadius;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        const key = `${col},${row}`;
        const distance = Math.max(Math.abs(col - centerCol), Math.abs(row - centerRow));
        const existing = this.chunks.get(key);
        if (distance <= radius) {
          if (!existing) this.chunks.set(key, this.buildChunk(key, col, row));
        } else if (existing && distance > radius + 1) {
          this.disposeChunk(existing);
          this.chunks.delete(key);
        }
      }
    }
  }

  private disposeGroup(group: THREE.Group) {
    group.traverse(node => {
      if (!(node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Sprite)) return;
      node.geometry?.dispose();
      const material = node.material;
      if (Array.isArray(material)) material.forEach(value => value.dispose());
      else material?.dispose();
    });
  }

  /** Called whenever an authoritative view arrives. */
  sync(view: CaveView): void {
    const seen = new Set<string>();
    for (const monster of view.monsters) {
      seen.add(monster.id);
      let visual = this.monsters.get(monster.id);
      if (!visual) {
        visual = this.buildMonster(monster);
        this.monsters.set(monster.id, visual);
        this.dynamic.add(visual.group);
      }
      if (monster.hp < visual.hp && monster.alive) {
        visual.hitUntil = performance.now() + 180;
        this.spawnSparks(monster.x, 12, monster.y, 10);
        this.feedback(monster.x, monster.y, `-${visual.hp - monster.hp}`, 'damage');
      }
      if (!monster.alive && visual.alive) {
        visual.dyingAt = performance.now();
        this.spawnSparks(monster.x, 12, monster.y, 16);
      }
      visual.hp = monster.hp;
      visual.alive = monster.alive;
      visual.state = monster.state;
      visual.group.position.set(monster.x, 0, monster.y);
      const ratio = Math.max(0, monster.hp / Math.max(1, monster.max_hp));
      visual.fill.scale.x = Math.max(0.001, ratio);
      visual.fill.position.x = -(1 - ratio) * (monster.boss ? 19 : 11);
      visual.bar.visible = monster.alive;
    }
    for (const [id, visual] of this.monsters) {
      if (seen.has(id)) continue;
      visual.group.removeFromParent();
      this.monsters.delete(id);
    }
    for (const chest of view.chests) {
      let item = this.chests.get(chest.id);
      if (!item) {
        item = this.buildChest(chest.x, chest.y);
        this.chests.set(chest.id, item);
      }
      if (chest.opened && !item.opened) {
        item.opened = true;
        item.lid.rotation.x = -1.15;
        item.glow.material.opacity = 0.12;
        this.spawnSparks(chest.x, 12, chest.y, 18, 0xf0cf75);
        this.feedback(chest.x, chest.y, view.weapon ? view.weapon.name.toUpperCase() : 'CHEST OPENED', 'loot');
      }
    }
  }

  private buildMonster(monster: CaveMonster): MonsterVisual {
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const materials: THREE.MeshStandardMaterial[] = [];
    const material = (color: number, emissive = 0x000000) => {
      const value = new THREE.MeshStandardMaterial({ color, emissive, flatShading: true, roughness: 0.85 });
      materials.push(value);
      return value;
    };
    const boss = monster.boss;
    if (monster.kind === 'bat') {
      const core = new THREE.Mesh(new THREE.SphereGeometry(5.5, 7, 5), material(0x66506b));
      core.position.y = 22;
      core.scale.set(1, 0.85, 1.2);
      const wingGeometry = new THREE.PlaneGeometry(18, 9);
      const wingMaterial = new THREE.MeshStandardMaterial({ color: 0x5c4658, side: THREE.DoubleSide, roughness: 0.9, flatShading: true });
      materials.push(wingMaterial);
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(wingGeometry, wingMaterial);
        wing.position.set(side * 9, 22, 0);
        wing.rotation.y = side * 0.4;
        wing.name = side < 0 ? 'wing-left' : 'wing-right';
        body.add(wing);
      }
      const eyes = new THREE.Mesh(new THREE.SphereGeometry(1.1, 5, 4), material(0x120808, 0xff5a3a));
      eyes.position.set(1.8, 23, 4);
      const eye = eyes.clone();
      eye.position.x = -1.8;
      body.add(core, eyes, eye);
    } else if (monster.kind === 'stone') {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(12, 0), material(0x707768, 0x1d2a26));
      rock.position.y = 13;
      rock.scale.set(1.15, 0.95, 1.05);
      for (let i = 0; i < 3; i += 1) {
        const crack = new THREE.Mesh(new THREE.BoxGeometry(1.4, 7 + i * 3, 1.4), material(0x4a5249, 0x66d8c2));
        crack.position.set((i - 1) * 5, 12 + i * 2, 9);
        crack.rotation.z = (i - 1) * 0.5;
        body.add(crack);
      }
      body.add(rock);
    } else if (monster.kind === 'grizzly') {
      const torso = new THREE.Mesh(new THREE.SphereGeometry(15, 8, 6), material(0x8a6242));
      torso.position.y = 18;
      torso.scale.set(1.2, 0.95, 1.4);
      const head = new THREE.Mesh(new THREE.SphereGeometry(8, 7, 5), material(0x9a6f4a));
      head.position.set(0, 27, 14);
      const eyes = new THREE.Mesh(new THREE.SphereGeometry(1.3, 5, 4), material(0x180808, 0xff6a3a));
      eyes.position.set(3, 29, 20);
      const eye = eyes.clone(); eye.position.x = -3;
      body.add(torso, head, eyes, eye);
    } else {
      // crawler
      const torso = new THREE.Mesh(new THREE.SphereGeometry(8, 7, 5), material(0x8a5f40));
      torso.position.y = 8;
      torso.scale.set(1.25, 0.7, 1.5);
      const head = new THREE.Mesh(new THREE.SphereGeometry(4.6, 6, 5), material(0x9a6a44));
      head.position.set(0, 9, 11);
      const eyes = new THREE.Mesh(new THREE.SphereGeometry(1, 5, 4), material(0x160808, 0xff7040));
      eyes.position.set(2, 10, 14);
      const eye = eyes.clone(); eye.position.x = -2;
      body.add(torso, head, eyes, eye);
      for (let i = 0; i < 3; i += 1) {
        for (const side of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 8, 1.4), material(0x573a28));
          leg.position.set(side * 8, 4, (i - 1) * 7);
          leg.rotation.z = side * 0.5;
          leg.name = `leg:${i}:${side}`;
          body.add(leg);
        }
      }
    }
    if (boss) body.scale.setScalar(1.25);
    const bar = new THREE.Group();
    const width = boss ? 40 : 24;
    const background = new THREE.Mesh(new THREE.PlaneGeometry(width, 4), new THREE.MeshBasicMaterial({ color: 0x120a0a, transparent: true, opacity: 0.9, depthWrite: false }));
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(width, 3), new THREE.MeshBasicMaterial({ color: boss ? 0xff7a55 : 0xffc65f, depthWrite: false }));
    fill.position.z = 0.1;
    bar.add(background, fill);
    bar.position.y = monster.kind === 'grizzly' ? 48 : monster.kind === 'bat' ? 32 : 26;
    group.add(bar);
    group.position.set(monster.x, 0, monster.y);
    return { group, body, bar, fill, materials, hp: monster.hp, alive: monster.alive, state: monster.state, dyingAt: -Infinity, hitUntil: -Infinity, phase: hash(monster.x, monster.y, 7) * 6.28 };
  }

  private buildChest(x: number, y: number) {
    const group = new THREE.Group();
    group.position.set(x, 0, y);
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a4327, roughness: 0.8 });
    const copper = new THREE.MeshStandardMaterial({ color: 0x8a6a3f, metalness: 0.55, roughness: 0.4 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(18, 10, 12), wood);
    base.position.y = 5;
    const lid = new THREE.Group();
    lid.position.set(0, 10, -6);
    const lidMesh = new THREE.Mesh(new THREE.BoxGeometry(18, 4, 12), wood);
    lidMesh.position.set(0, 2, 6);
    lid.add(lidMesh);
    for (const side of [-1, 1]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.6, 12, 13), copper);
      band.position.set(side * 6, 6, 0);
      group.add(band);
    }
    const lock = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 1.4), copper);
    lock.position.set(0, 8, 6.6);
    group.add(base, lid, lock);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0xf0cf75, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.y = 12; glow.scale.setScalar(48);
    group.add(glow);
    this.dynamic.add(group);
    return { group, lid, glow, opened: false };
  }

  private spawnSparks(x: number, y: number, z: number, count: number, color = 0xffb066) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count; i += 1) {
      const spark = this.sparkData[this.sparkCursor]!;
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkData.length;
      spark.x = x; spark.y = y; spark.z = z;
      spark.vx = (hash(i, this.sparkCursor, 71) - 0.5) * 90;
      spark.vy = 30 + hash(i, this.sparkCursor, 72) * 80;
      spark.vz = (hash(i, this.sparkCursor, 73) - 0.5) * 90;
      spark.life = 0.55 + hash(i, this.sparkCursor, 74) * 0.35;
      const index = this.sparkData.indexOf(spark);
      this.sparkColors[index * 3] = tint.r; this.sparkColors[index * 3 + 1] = tint.g; this.sparkColors[index * 3 + 2] = tint.b;
    }
    this.sparks.geometry.getAttribute('color').needsUpdate = true;
  }

  /** A short swing arc; only the server's response can actually damage. */
  attack(): void {
    this.swing = this.clock;
    this.slashAt = this.clock;
  }

  potion(): void {
    this.spawnSparks(this.player.position.x, 18, this.player.position.z, 20, 0x8ff0a0);
    this.feedback(this.player.position.x, this.player.position.z, '+ HP', 'heal');
  }

  /** Screen position of a world point, for DOM feedback labels. */
  project(x: number, z: number): { x: number; y: number } | null {
    const vector = new THREE.Vector3(x, 14, z).project(this.camera);
    if (vector.z > 1) return null;
    return { x: (vector.x * 0.5 + 0.5) * this.width, y: (-vector.y * 0.5 + 0.5) * this.height };
  }

  private feedback(x: number, z: number, text: string, tone: 'damage' | 'loot' | 'heal') {
    if (!this.overlay) return;
    const point = this.project(x, z);
    if (!point) return;
    const label = document.createElement('span');
    label.className = `cave-float cave-float--${tone}`;
    label.textContent = text;
    label.style.left = `${point.x}px`;
    label.style.top = `${point.y}px`;
    this.overlay.append(label);
    this.labels.push({ element: label, x, z, until: performance.now() + 950 });
  }

  /** Pointer plane intersection in level coordinates. */
  screenToWorld(clientX: number, clientY: number, box: DOMRect): { x: number; y: number } | null {
    if (box.width <= 0 || box.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -((clientY - box.top) / box.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const point = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), point)) return null;
    return { x: point.x, y: point.z };
  }

  setQuality(name: CaveQualityName): void {
    this.qualityName = name;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
    this.quality = caveQuality(this.width, this.height, coarse, name);
    this.resize();
  }

  render(time: number, view: CaveView | null, local: { x: number; y: number }, camera: { x: number; y: number }, moving: boolean): void {
    const dt = this.lastFrame ? Math.min(0.05, (time - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = time;
    this.clock += dt;
    this.fps += ((dt > 0 ? 1 / dt : 60) - this.fps) * 0.06;
    const centerX = camera.x + 240, centerZ = camera.y + 180;
    this.stream(centerX, centerZ);
    const tilt = 0.42, distance = 420;
    this.camera.position.set(centerX, Math.cos(tilt) * distance, centerZ + Math.sin(tilt) * distance);
    this.camera.lookAt(centerX, 0, centerZ);
    this.camera.updateMatrixWorld();

    this.player.position.set(local.x, 0, local.y);
    this.targetFacing = view ? { up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 }[view.player.facing as 'up' | 'down' | 'left' | 'right'] ?? 0 : 0;
    let delta = this.targetFacing - this.facing;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.facing += delta * Math.min(1, dt * 12);
    this.playerBody.rotation.y = this.facing;
    this.playerBody.position.y = moving ? Math.abs(Math.sin(this.clock * 9)) * 1.6 : 0;
    this.playerLight.position.set(local.x, 26, local.y);
    const swingAge = this.clock - this.swing;
    if (swingAge < 0.3) {
      const progress = swingAge / 0.3;
      this.swordPivot.rotation.x = -0.35 - Math.sin(progress * Math.PI) * 2.1;
      this.swordPivot.rotation.z = Math.sin(progress * Math.PI) * 1.3;
    } else {
      this.swordPivot.rotation.x += (-0.35 - this.swordPivot.rotation.x) * Math.min(1, dt * 10);
      this.swordPivot.rotation.z += (0 - this.swordPivot.rotation.z) * Math.min(1, dt * 10);
    }
    const slashAge = this.clock - this.slashAt;
    const slashMaterial = this.slash.material as THREE.MeshBasicMaterial;
    if (slashAge < 0.28) {
      slashMaterial.opacity = 0.55 * (1 - slashAge / 0.28);
      this.slash.rotation.z = -0.6 + slashAge / 0.28 * 1.2;
      this.slash.visible = true;
    } else this.slash.visible = false;

    for (const visual of this.monsters.values()) {
      const age = performance.now() - visual.dyingAt;
      if (!visual.alive) {
        if (age < 600) {
          const k = 1 - age / 600;
          visual.group.scale.setScalar(Math.max(0.001, k));
          visual.group.position.y = -(1 - k) * 14;
        } else visual.group.visible = false;
      } else {
        visual.group.visible = true;
        const hunting = visual.state !== 'idle';
        visual.group.scale.setScalar(hunting ? 1 + Math.sin(this.clock * 6 + visual.phase) * 0.03 : 1);
        visual.group.position.y = Math.sin(this.clock * (hunting ? 6 : 2.4) + visual.phase) * (hunting ? 2.1 : 1.2);
      }
      const hitAge = visual.hitUntil - performance.now();
      if (hitAge > 0) {
        visual.body.position.x = Math.sin(hitAge * 0.22) * 3;
        for (const material of visual.materials) material.emissive.setHex(0x8a3a2a);
      } else {
        visual.body.position.x = 0;
        for (const material of visual.materials) material.emissive.setHex(0x000000);
      }
      visual.bar.quaternion.copy(this.camera.quaternion);
      if (visual.group.visible) {
        const wingPhase = Math.sin(this.clock * 10 + visual.phase);
        visual.body.traverse(node => {
          if (node.name.startsWith('wing')) node.rotation.z = wingPhase * 0.5 * (node.name.endsWith('left') ? 1 : -1);
          if (node.name.startsWith('leg')) node.rotation.x = Math.sin(this.clock * 8 + visual.phase + node.position.z) * 0.4;
        });
      }
    }

    const viewCenterX = centerX, viewCenterZ = centerZ;
    const torches = [...this.torchVisuals].sort((a, b) =>
      (a.x - viewCenterX) ** 2 + (a.z - viewCenterZ) ** 2 - ((b.x - viewCenterX) ** 2 + (b.z - viewCenterZ) ** 2));
    for (const [index, light] of this.torchLights.entries()) {
      const torch = torches[index];
      if (!torch) { light.intensity = 0; continue; }
      const flicker = 0.86 + Math.sin(this.clock * 11 + torch.phase) * 0.08 + Math.sin(this.clock * 23 + torch.phase * 2) * 0.05;
      light.position.set(torch.x, 30, torch.z);
      light.intensity = 120 * flicker;
    }
    for (const torch of this.torchVisuals) {
      const flicker = 0.85 + Math.sin(this.clock * 13 + torch.phase) * 0.15;
      torch.flame.scale.setScalar(flicker);
      torch.glow.material.opacity = 0.38 + 0.16 * flicker;
    }

    // Dust drifts around the camera; wrapping keeps it local.
    for (let i = 0; i < this.dustPositions.length / 3; i += 1) {
      const index = i * 3;
      this.dustPositions[index] = this.dustPositions[index]! + Math.sin(this.clock * 0.3 + i) * dt * 2;
      this.dustPositions[index + 1] = this.dustPositions[index + 1]! + dt * (1.2 + hash(i, 4, 8));
      this.dustPositions[index + 2] = this.dustPositions[index + 2]! + dt * 0.6;
      if (this.dustPositions[index + 1]! > 68) this.dustPositions[index + 1] = 6;
    }
    this.dust.position.set(centerX, 0, centerZ);
    this.dust.geometry.getAttribute('position').needsUpdate = true;

    for (const [index, spark] of this.sparkData.entries()) {
      if (spark.life > 0) {
        spark.life -= dt;
        spark.x += spark.vx * dt; spark.y += spark.vy * dt; spark.z += spark.vz * dt;
        spark.vy -= 210 * dt;
        if (spark.y < 0) { spark.y = 0; spark.vy *= -0.35; spark.vx *= 0.6; spark.vz *= 0.6; }
        const fade = Math.max(0, spark.life);
        this.sparkColors[index * 3] = this.sparkColors[index * 3]! * (0.9 + fade * 0.1);
      } else {
        spark.y = -999;
      }
      this.sparkPositions[index * 3] = spark.x;
      this.sparkPositions[index * 3 + 1] = spark.y;
      this.sparkPositions[index * 3 + 2] = spark.z;
    }
    this.sparks.geometry.getAttribute('position').needsUpdate = true;
    this.sparks.geometry.getAttribute('color').needsUpdate = true;

    // Labels track their world point instead of freezing at the spawn pixel.
    for (let i = this.labels.length - 1; i >= 0; i -= 1) {
      const item = this.labels[i]!;
      if (performance.now() > item.until) { item.element.remove(); this.labels.splice(i, 1); continue; }
      const point = this.project(item.x, item.z);
      if (point) { item.element.style.left = `${point.x}px`; item.element.style.top = `${point.y}px`; }
    }

    this.renderer.render(this.scene, this.camera);

    if (time - this.metricsAt > 500) {
      this.metricsAt = time;
      const info = this.renderer.info.render;
      (window as unknown as { __caveGraphics?: unknown }).__caveGraphics = {
        mode: '3d', quality: this.quality.name, fps: Math.round(this.fps),
        drawCalls: info.calls, triangles: info.triangles,
        chunks: this.chunks.size, lights: this.torchLights.length + 1,
        monsters: this.monsters.size, level: view?.level ?? this.level?.level ?? 1,
      };
    }
  }

  dispose(): void {
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.clear();
    this.glow.dispose();
    this.noise.dispose();
    this.renderer.dispose();
  }
}
