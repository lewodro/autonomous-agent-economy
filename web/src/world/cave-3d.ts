/**
 * Single 3D presentation for the authoritative cave simulation.
 *
 * One renderer module serves both clients:
 *  - `diorama` mode overlays /cave (third-person orthographic view, DOM floats).
 *  - `first-person` mode renders inside the Aftergrowth world through
 *    CityView's existing WebGLRenderer and camera rig.
 *
 * Geometry is generated from the public CaveFloorLayout (rooms + corridors)
 * and streamed in bounded chunks around the viewer; chunks out of range are
 * disposed. It never sends gameplay intents and never decides damage, loot or
 * rewards: every reaction derives from the authoritative CaveRunView.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CaveChestView, CaveFloorLayout, CaveMonsterView, CaveRunView } from './gameplay-contracts.js';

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

export interface CaveGrid {
  cell: number; cols: number; rows: number; walk: Uint8Array;
}

/**
 * Walkable cells of the room+corridor union. Walls are generated only on
 * boundaries where a walkable cell touches rock, so a corridor can never be
 * sealed by wall geometry.
 */
export function caveGrid(
  bounds: { x: number; y: number; width: number; height: number },
  areas: ReadonlyArray<{ x: number; y: number; width: number; height: number }>,
  cell = 20,
): CaveGrid {
  const cols = Math.ceil(bounds.width / cell), rows = Math.ceil(bounds.height / cell);
  const walk = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = bounds.x + (col + 0.5) * cell, y = bounds.y + (row + 0.5) * cell;
      if (areas.some(area => x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height)) {
        walk[row * cols + col] = 1;
      }
    }
  }
  return { cell, cols, rows, walk };
}

export interface CaveStreamWindow {
  keep: Array<{ key: string; col: number; row: number }>;
  evict: string[];
}

/** Pure chunk streaming window used by the renderer and Node tests. */
export function caveStreamWindow(
  grid: CaveGrid, chunkCols: number, chunkRows: number, centerX: number, centerZ: number, radius: number,
): CaveStreamWindow {
  const columns = Math.ceil(grid.cols / chunkCols), rows = Math.ceil(grid.rows / chunkRows);
  const centerCol = Math.floor(centerX / (chunkCols * grid.cell)), centerRow = Math.floor(centerZ / (chunkRows * grid.cell));
  const keep: Array<{ key: string; col: number; row: number }> = [], evict: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const key = `${col},${row}`;
      const distance = Math.max(Math.abs(col - centerCol), Math.abs(row - centerRow));
      if (distance <= radius) keep.push({ key, col, row });
      else if (distance > radius + 1) evict.push(key);
    }
  }
  return { keep, evict };
}

function hash(x: number, y: number, seed = 0): number {
  let value = Math.imul(x ^ seed, 374761393) + Math.imul(y ^ seed, 668265263);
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
const CHUNK_COLS = 12, CHUNK_ROWS = 9;
const HAZARD_COLORS: Record<string, number> = { spores: 0x7fc46a, cold: 0x8fd8ff, lava: 0xff7a3c, pit: 0xb07cff };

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
  materials: THREE.MeshStandardMaterial[]; geometries: THREE.BufferGeometry[];
  hp: number; alive: boolean; state: string; boss: boolean; kind: string;
  dyingAt: number; hitUntil: number; phase: number;
}
interface Chunk { group: THREE.Group; mesh: THREE.Mesh }
interface TorchVisual { x: number; z: number; flame: THREE.Mesh; glow: THREE.Sprite; phase: number }
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }
interface PickupVisual { group: THREE.Group; visible: boolean; glowed: boolean }
interface ChestVisual { group: THREE.Group; lid: THREE.Object3D; glow: THREE.Sprite; opened: boolean }
interface HazardVisual { mesh: THREE.Mesh; halo: THREE.Sprite; x: number; z: number; phase: number }

export type Cave3DMode = 'diorama' | 'first-person';

export interface Cave3DOptions {
  overlay?: HTMLElement | null;
  quality?: CaveQualityName | null;
  reduced?: boolean;
  mode?: Cave3DMode;
  /** Borrow the host renderer (first-person inside CityView). */
  renderer?: THREE.WebGLRenderer | null;
}

export interface CaveRenderState {
  time: number;
  view: CaveRunView | null;
  local: { x: number; y: number };
  /** Diorama camera top-left in cave units (ignored in first-person). */
  camera?: { x: number; y: number };
  moving: boolean;
  yaw?: number;
  pitch?: number;
}

const EYE_HEIGHT = 30;

export class Cave3D {
  readonly mode = '3d' as const;
  readonly viewMode: Cave3DMode;
  private canvas: HTMLCanvasElement;
  private overlay: HTMLElement | null;
  private renderer: THREE.WebGLRenderer;
  private rendererOwned: boolean;
  private scene = new THREE.Scene();
  private orthoCamera = new THREE.OrthographicCamera(-240, 240, 180, -180, 0.1, 1600);
  private fpCamera = new THREE.PerspectiveCamera(72, 1, 0.5, 1600);
  private qualityName: CaveQualityName | null;
  private quality: CaveQuality;
  private reduced: boolean;
  private width = 1; private height = 1;
  private clock = 0; private lastFrame = 0; private fps = 60; private metricsAt = 0;

  private grid: CaveGrid | null = null;
  private layout: CaveFloorLayout | null = null;
  private levelId = '';
  private chunks = new Map<string, Chunk>();
  private torchVisuals: TorchVisual[] = [];
  private torchLights: THREE.PointLight[] = [];
  private playerLight: THREE.PointLight;
  private player = new THREE.Group();
  private playerBody = new THREE.Group();
  private swordPivot = new THREE.Group();
  private slash: THREE.Mesh;
  private fpRig = new THREE.Group();
  private fpWeapon = new THREE.Group();
  private fpSlash: THREE.Mesh;
  private slashAt = -Infinity;
  private monsters = new Map<string, MonsterVisual>();
  private chests = new Map<string, ChestVisual>();
  private resources = new Map<string, PickupVisual>();
  private hazards: HazardVisual[] = [];
  private relicGroup: THREE.Group | null = null;
  private relicCollected = false;
  private descentGlow: THREE.Sprite | null = null;
  private exitGlow: THREE.Sprite | null = null;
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
  private lastSyncedView: CaveRunView | null = null;
  private lastView: CaveRunView | null = null;
  private lastLocal = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, options: Cave3DOptions = {}) {
    this.canvas = canvas;
    this.overlay = options.overlay ?? null;
    this.qualityName = options.quality ?? null;
    this.reduced = options.reduced ?? false;
    this.viewMode = options.mode ?? 'diorama';
    this.rendererOwned = !options.renderer;
    if (options.renderer) {
      this.renderer = options.renderer;
    } else {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.35;
      this.renderer.setClearColor(0x05080a, 1);
    }
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
    this.quality = caveQuality(480, 360, coarse, this.qualityName);
    this.scene.background = new THREE.Color(0x05080a);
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
    this.player.visible = this.viewMode === 'diorama';
    // First-person rig is attached to the perspective camera, which joins the
    // scene so its children render through the shared host renderer.
    this.scene.add(this.fpCamera);
    this.fpCamera.add(this.fpRig);
    this.fpRig.add(this.fpWeapon);
    this.buildFirstPersonWeapon();
    this.fpSlash = this.buildFirstPersonSlash();
    this.fpRig.add(this.fpSlash);
    this.fpRig.visible = this.viewMode === 'first-person';
    const dust = this.buildDust();
    this.dust = dust.points; this.dustPositions = dust.positions;
    const sparks = this.buildSparks();
    this.sparks = sparks.points; this.sparkPositions = sparks.positions; this.sparkColors = sparks.colors;
    this.resize();
  }

  get qualityNameValue(): CaveQualityName { return this.quality.name; }
  get floorId(): string { return this.levelId; }
  get rendererInstance(): THREE.WebGLRenderer { return this.renderer; }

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
    for (const mesh of [cloak, torso, head, hood, arm, blade, guard, grip]) {
      this.track(mesh.geometry as unknown as { dispose(): void });
      this.track(mesh.material as unknown as { dispose(): void });
    }
  }

  private buildFirstPersonWeapon() {
    const bladeMaterial = new THREE.MeshStandardMaterial({ color: 0xc3d0d4, metalness: 0.7, roughness: 0.28, flatShading: true });
    const guardMaterial = new THREE.MeshStandardMaterial({ color: 0x8a6f43, metalness: 0.55, roughness: 0.45, flatShading: true });
    const gripMaterial = new THREE.MeshStandardMaterial({ color: 0x3a2f22, roughness: 0.9 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.7, 22, 0.45), bladeMaterial);
    blade.position.y = 10;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.15, 4.4, 4), bladeMaterial);
    tip.position.y = 23.2; tip.rotation.y = Math.PI / 4;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.1, 1.2), guardMaterial);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(1.3, 5.4, 1.3), gripMaterial);
    grip.position.y = -3.1;
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 5), guardMaterial);
    pommel.position.y = -6;
    this.fpWeapon.add(blade, tip, guard, grip, pommel);
    this.fpWeapon.position.set(11, -13, -26);
    this.fpWeapon.rotation.set(-0.22, 0.32, -0.35);
    for (const mesh of [blade, tip, guard, grip, pommel]) this.track(mesh.geometry as unknown as { dispose(): void });
    this.track(bladeMaterial); this.track(guardMaterial); this.track(gripMaterial);
  }

  private buildFirstPersonSlash(): THREE.Mesh {
    const geometry = new THREE.RingGeometry(7, 19, 18, 1, Math.PI * 0.15, Math.PI * 0.7);
    const material = new THREE.MeshBasicMaterial({ color: 0xd9ecbf, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(4, -8, -34);
    mesh.rotation.set(-0.2, 0.25, 0);
    mesh.visible = false;
    this.track(geometry); this.track(material);
    return mesh;
  }

  private buildSlash(): THREE.Mesh {
    const geometry = new THREE.RingGeometry(12, 30, 20, 1, Math.PI * 0.08, Math.PI * 0.84);
    const material = new THREE.MeshBasicMaterial({ color: 0xd9ecbf, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.track(geometry); this.track(material);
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

  resize(widthOverride?: number, heightOverride?: number): void {
    const width = widthOverride || this.canvas.clientWidth || 480;
    const height = heightOverride || this.canvas.clientHeight || 360;
    this.width = Math.max(1, width); this.height = Math.max(1, height);
    const aspect = this.width / Math.max(1, this.height);
    if (this.viewMode === 'diorama') {
      if (this.rendererOwned) {
        const ratio = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, this.quality.pixelRatio);
        this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(this.width, this.height, false);
      }
      const viewWidth = 480, viewHeight = 360;
      const tilt = 0.42;
      let w = viewWidth, h = viewHeight;
      if (aspect > viewWidth / viewHeight) w = viewHeight * aspect; else h = viewWidth / aspect;
      this.orthoCamera.left = -w / 2; this.orthoCamera.right = w / 2;
      this.orthoCamera.top = h / 2 * Math.cos(tilt); this.orthoCamera.bottom = -h / 2 * Math.cos(tilt);
      this.orthoCamera.updateProjectionMatrix();
    } else {
      this.fpCamera.aspect = aspect;
      this.fpCamera.fov = this.height > this.width ? 82 : 72;
      this.fpCamera.updateProjectionMatrix();
    }
  }

  private get activeCamera(): THREE.Camera {
    return this.viewMode === 'first-person' ? this.fpCamera : this.orthoCamera;
  }

  /** Rebuild streamed geometry for a new floor. The old floor is disposed. */
  setLevel(layout: CaveFloorLayout): void {
    if (this.levelId === layout.floor_id && this.layout) return;
    this.layout = layout;
    this.levelId = layout.floor_id;
    this.grid = caveGrid(layout.bounds, [...layout.rooms, ...layout.corridors], 20);
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.disposeDynamic();
    this.dynamic.clear();
    this.monsters.clear();
    this.chests.clear();
    this.resources.clear();
    this.hazards = [];
    this.relicGroup = null; this.relicCollected = false;
    this.descentGlow = null; this.exitGlow = null;
    this.torchVisuals = [];
    this.lastView = null; this.lastSyncedView = null;
    this.scene.fog = new THREE.FogExp2(0x060a0b, this.quality.fogDensity * (0.7 + (1 - Math.min(0.3, layout.ambient)) * 1.4));
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(layout.bounds.width + 240, layout.bounds.height + 240),
      new THREE.MeshStandardMaterial({ color: 0x1c211d, roughness: 1 }));
    backdrop.rotation.x = -Math.PI / 2;
    backdrop.position.set(layout.bounds.x + layout.bounds.width / 2, -7, layout.bounds.y + layout.bounds.height / 2);
    this.dynamic.add(backdrop);
    this.buildTorches();
    this.buildProps();
    this.buildDressing();
    this.buildPortals();
    this.buildPuddles();
    this.buildResources();
    this.buildHazards();
    this.buildRelic();
  }

  private buildTorches() {
    if (!this.layout) return;
    for (const torch of this.layout.torches) {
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
    if (!this.layout) return;
    for (const [index, prop] of this.layout.props.entries()) {
      const seed = hash(prop.x, prop.y, (this.layout.depth || 1) + index);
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
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 58, 6), this.rockMaterial());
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
        for (const part of parts) part.dispose();
        if (merged) mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
      } else if (prop.kind === 'water') {
        mesh = new THREE.Mesh(new THREE.CircleGeometry(26, 18), new THREE.MeshStandardMaterial({ color: 0x18312f, roughness: 0.2, metalness: 0.35, transparent: true, opacity: 0.72 }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(prop.x, 0.8, prop.y);
      } else if (prop.kind === 'support') {
        const parts: THREE.BufferGeometry[] = [];
        for (const side of [-18, 18]) {
          const post = new THREE.BoxGeometry(5, 52, 5); post.translate(prop.x + side, 26, prop.y); parts.push(tinted(post, 0x4a3826));
        }
        const lintel = new THREE.BoxGeometry(48, 5, 6); lintel.translate(prop.x, 52, prop.y); parts.push(tinted(lintel, 0x4a3826));
        const merged = mergeGeometries(parts, false);
        for (const part of parts) part.dispose();
        if (merged) mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
      } else if (prop.kind === 'stalagmite') {
        mesh = new THREE.Mesh(new THREE.ConeGeometry(6, 24, 6), this.rockMaterial());
        mesh.position.set(prop.x, 12, prop.y);
      } else {
        const parts: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 5; i += 1) {
          const stone = new THREE.DodecahedronGeometry(2 + hash(i, index, 6) * 4, 0);
          stone.scale(1.2, 0.6, 1);
          stone.translate(prop.x + (hash(i, 1, 6) - 0.5) * 20, 1, prop.y + (hash(i, 2, 6) - 0.5) * 20);
          parts.push(tinted(stone, i % 2 ? 0x4a4f47 : 0x3b403a));
        }
        const merged = mergeGeometries(parts, false);
        for (const part of parts) part.dispose();
        if (merged) mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
      }
      if (mesh) { mesh.rotation.y = seed * 0.8; this.dynamic.add(mesh); }
    }
  }

  private buildDressing() {
    if (!this.layout) return;
    const layout = this.layout, level = layout.depth || 1;
    const crystal = new THREE.MeshStandardMaterial({ color: 0x5c9a8f, emissive: 0x35c8b4, emissiveIntensity: 0.7, roughness: 0.28, flatShading: true });
    const timber = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.9, flatShading: true });
    const bone = new THREE.MeshStandardMaterial({ color: 0xbdb598, roughness: 0.9, flatShading: true });
    const rock = new THREE.MeshStandardMaterial({ color: ROCK_DARK, roughness: 0.98, flatShading: true });
    const avoid = [layout.entry, layout.exit, layout.descent].filter(Boolean) as Array<{ x: number; y: number }>;
    for (const [index, room] of layout.rooms.entries()) {
      const seed = hash(room.x, room.y, level + index);
      void seed;
      const clusters = 1 + Math.floor(hash(room.y, room.x, level + 3) * 2);
      for (let cluster = 0; cluster < clusters; cluster += 1) {
        const x = room.x + 40 + hash(index, cluster, 81) * Math.max(1, room.width - 80);
        const y = room.y + 40 + hash(cluster, index, 82) * Math.max(1, room.height - 80);
        if (avoid.some(point => point && Math.hypot(point.x - x, point.y - y) < 56)) continue;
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
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 40, 7), rock);
          shaft.rotation.z = Math.PI / 2;
          shaft.rotation.y = hash(index, cluster, 95) * 3;
          shaft.position.set(x, 7, y);
          const capital = new THREE.Mesh(new THREE.BoxGeometry(16, 6, 16), rock);
          capital.position.set(x + 20, 3, y + 8);
          capital.rotation.y = 0.5;
          this.dynamic.add(shaft, capital);
        } else {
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
    if (!this.layout) return;
    const beacon = (x: number, y: number, color: number, scale: number) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
      sprite.position.set(x, 16, y);
      sprite.scale.setScalar(scale);
      this.dynamic.add(sprite);
      return sprite;
    };
    if (this.layout.exit) {
      const exit = this.layout.exit;
      const left = new THREE.Mesh(new THREE.BoxGeometry(8, 30, 8), this.rockMaterial());
      left.position.set(exit.x - 14, 15, exit.y);
      const right = left.clone();
      right.position.x = exit.x + 14;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(38, 7, 9), this.rockMaterial());
      lintel.position.set(exit.x, 33, exit.y);
      this.dynamic.add(left, right, lintel);
      this.exitGlow = beacon(exit.x, exit.y, 0xbfffb0, 70);
    }
    if (this.layout.descent) {
      const descent = this.layout.descent;
      const ring = new THREE.Mesh(new THREE.RingGeometry(16, 24, 20), new THREE.MeshBasicMaterial({ color: 0xf0cf75, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
      ring.name = 'cave-descent-ring';
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(descent.x, 1.2, descent.y);
      this.dynamic.add(ring);
      for (let i = 0; i < 5; i += 1) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(30 - i * 3, 3, 9), this.rockMaterial());
        step.position.set(descent.x, -2 - i * 2.4, descent.y + i * 6);
        this.dynamic.add(step);
      }
      this.descentGlow = beacon(descent.x, descent.y, 0xffb968, 64);
    }
  }

  private buildPuddles() {
    if (!this.layout) return;
    const material = new THREE.MeshStandardMaterial({ color: 0x132825, metalness: 0.72, roughness: 0.16, transparent: true, opacity: 0.78 });
    let placed = 0;
    for (const [index, room] of this.layout.rooms.entries()) {
      if (placed >= 2 || room.width < 160 || room.height < 120) continue;
      if (hash(index, this.layout.depth || 1, 11) < 0.45) continue;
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

  private buildResources() {
    if (!this.layout) return;
    for (const resource of this.layout.resources) {
      const group = new THREE.Group();
      group.position.set(resource.x, 0, resource.y);
      const kind = resource.kind;
      if (kind === 'ore') {
        const veinColor = resource.variant === 'silver' ? 0xdfe7ec : resource.variant === 'copper' ? 0xd68b52 : 0xd3b56b;
        const rock = new THREE.MeshStandardMaterial({ color: 0x4d564f, roughness: 0.95, flatShading: true });
        const vein = new THREE.MeshStandardMaterial({ color: veinColor, emissive: 0x3a2a10, emissiveIntensity: 0.55, roughness: 0.4, metalness: 0.35, flatShading: true });
        for (let i = 0; i < 5; i += 1) {
          const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(4.5 + hash(i, resource.x, 1) * 4, 0), i === 0 ? vein : rock);
          chunk.position.set(Math.cos(i * 1.9) * 7, 3 + (i % 2) * 5, Math.sin(i * 1.9) * 7);
          chunk.rotation.set(i, i * 0.7, i * 0.3);
          group.add(chunk);
        }
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: veinColor, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.position.y = 10; halo.scale.setScalar(30);
        group.add(halo);
      } else if (kind === 'crystal') {
        const material = new THREE.MeshStandardMaterial({ color: 0x8fe8f2, emissive: 0x3fa6b8, emissiveIntensity: 0.9, roughness: 0.25, metalness: 0.15, flatShading: true });
        for (let i = 0; i < 4; i += 1) {
          const shard = new THREE.Mesh(new THREE.OctahedronGeometry(3.6 + (i % 2) * 2.2, 0), material);
          shard.position.set((i - 1.5) * 5, 7 + (i % 2) * 4, (i % 2 ? 4 : -3));
          shard.scale.y = 2.1;
          shard.rotation.z = (i - 1.5) * 0.12;
          group.add(shard);
        }
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0x8fe8f2, transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.position.y = 12; halo.scale.setScalar(42);
        group.add(halo);
      } else {
        const stem = new THREE.MeshStandardMaterial({ color: 0x5b7a4f, roughness: 0.9 });
        const cap = new THREE.MeshStandardMaterial({ color: 0x9fe07c, emissive: 0x3f6a2a, emissiveIntensity: 0.8, roughness: 0.7, flatShading: true });
        for (let i = 0; i < 4; i += 1) {
          const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 7, 5), stem);
          stalk.position.set((i - 1.5) * 4.4, 3.5, i % 2 ? 3 : -2.5);
          const top = new THREE.Mesh(new THREE.SphereGeometry(3.4, 7, 5), cap);
          top.position.set(stalk.position.x, 8, stalk.position.z);
          top.scale.y = 0.7;
          group.add(stalk, top);
        }
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0x9fe07c, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.position.y = 9; halo.scale.setScalar(28);
        group.add(halo);
      }
      group.name = `cave-resource:${resource.id}`;
      this.dynamic.add(group);
      this.resources.set(resource.id, { group, visible: true, glowed: true });
    }
  }

  private buildHazards() {
    if (!this.layout) return;
    for (const hazard of this.layout.hazards) {
      const radius = Math.max(10, hazard.radius);
      const color = HAZARD_COLORS[hazard.kind] ?? 0xb07cff;
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), material);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(hazard.x, 1.5, hazard.y);
      disc.name = `cave-hazard:${hazard.kind}`;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.position.set(hazard.x, 6, hazard.y); halo.scale.setScalar(radius * 3.2);
      this.dynamic.add(disc, halo);
      this.hazards.push({ mesh: disc, halo, x: hazard.x, z: hazard.y, phase: (hazard.x + hazard.y) * 0.01 });
    }
  }

  private buildRelic() {
    if (!this.layout?.relic) return;
    const relic = this.layout.relic;
    const group = new THREE.Group();
    group.position.set(relic.x, 16, relic.y);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(7, 0), new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffb84d, emissiveIntensity: 1.3, roughness: 0.25, metalness: 0.35, flatShading: true }));
    gem.name = 'cave-relic-gem';
    gem.scale.y = 1.5;
    group.add(gem);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(12, 1.2, 6, 22), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.55, depthWrite: false }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -14.5;
    group.add(ring);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0xffd27a, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(64);
    group.add(halo);
    this.dynamic.add(group);
    this.relicGroup = group;
    this.relicCollected = false;
    this.relicGroup.visible = true;
  }

  private rockMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02, flatShading: true, bumpMap: this.noise, bumpScale: 0.6 });
  }

  private buildChunk(key: string, col: number, row: number): Chunk {
    const grid = this.grid!;
    const cell = grid.cell;
    const parts: THREE.BufferGeometry[] = [];
    for (let r = row * CHUNK_ROWS; r < Math.min(grid.rows, (row + 1) * CHUNK_ROWS); r += 1) {
      for (let c = col * CHUNK_COLS; c < Math.min(grid.cols, (col + 1) * CHUNK_COLS); c += 1) {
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
    const window = caveStreamWindow(this.grid, CHUNK_COLS, CHUNK_ROWS, cx, cz, this.quality.chunkRadius);
    for (const entry of window.keep) {
      if (!this.chunks.has(entry.key)) this.chunks.set(entry.key, this.buildChunk(entry.key, entry.col, entry.row));
    }
    for (const key of window.evict) {
      const existing = this.chunks.get(key);
      if (!existing) continue;
      this.disposeChunk(existing);
      this.chunks.delete(key);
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

  private disposeDynamic() {
    for (const visual of this.monsters.values()) this.disposeVisual(visual);
    this.disposeGroup(this.dynamic);
    for (const chest of this.chests.values()) { /* materials are owned by the dynamic group */ void chest; }
  }

  private disposeVisual(visual: MonsterVisual) {
    visual.group.removeFromParent();
    for (const geometry of visual.geometries) geometry.dispose();
    for (const material of visual.materials) material.dispose();
    const barMaterials = visual.bar.children.map(node => (node as THREE.Mesh).material);
    for (const material of barMaterials) {
      if (Array.isArray(material)) material.forEach(value => value.dispose());
      else material?.dispose?.();
    }
    for (const node of visual.bar.children) (node as THREE.Mesh).geometry?.dispose();
    visual.bar.removeFromParent();
  }

  /** Called whenever an authoritative view arrives. */
  sync(view: CaveRunView): void {
    if (!view) return;
    if (view.level_layout && view.level_layout.floor_id !== this.levelId) this.setLevel(view.level_layout);
    const seen = new Set<string>();
    for (const monster of view.monsters) {
      seen.add(monster.id);
      let visual = this.monsters.get(monster.id);
      if (!visual) {
        visual = this.buildMonster(monster);
        this.monsters.set(monster.id, visual);
        this.dynamic.add(visual.group);
      } else {
        if (monster.hp < visual.hp && monster.alive) {
          visual.hitUntil = performance.now() + 180;
          this.spawnSparks(monster.x, 12, monster.y, 10);
          this.feedback(monster.x, monster.y, `-${visual.hp - monster.hp}`, 'damage');
        }
        if (!monster.alive && visual.alive) {
          visual.dyingAt = performance.now();
          this.spawnSparks(monster.x, 12, monster.y, 16);
        }
      }
      visual.hp = monster.hp; visual.alive = monster.alive; visual.state = monster.state;
      visual.group.position.set(monster.x, 0, monster.y);
      const ratio = Math.max(0, monster.hp / Math.max(1, monster.max_hp));
      visual.fill.scale.x = Math.max(0.001, ratio);
      visual.fill.position.x = -(1 - ratio) * (monster.boss ? 19 : 11);
      visual.bar.visible = monster.alive && (monster.boss || monster.hp < monster.max_hp);
    }
    for (const [id, visual] of this.monsters) {
      if (seen.has(id)) continue;
      this.disposeVisual(visual);
      this.monsters.delete(id);
    }
    for (const chest of view.chests) {
      let item = this.chests.get(chest.id);
      if (!item) {
        item = this.buildChest(chest);
        this.chests.set(chest.id, item);
      } else if (chest.opened && !item.opened) {
        item.opened = true;
        item.lid.rotation.x = -1.15;
        item.glow.material.opacity = 0.12;
        this.spawnSparks(chest.x, 12, chest.y, 18, 0xf0cf75);
        const label = view.weapon ? view.weapon.name.toUpperCase() : 'CHEST OPENED';
        this.feedback(chest.x, chest.y, label, 'loot');
      }
    }
    for (const resource of view.resources) {
      const item = this.resources.get(resource.id);
      if (!item) continue;
      if (resource.gathered && item.visible) {
        item.group.visible = false; item.visible = false;
        this.spawnSparks(resource.x, 8, resource.y, 12, 0x9fe07c);
        this.feedback(resource.x, resource.y, `+${resource.credits} CR`, 'loot');
      }
    }
    if (this.relicGroup && view.relic) {
      if (view.relic.collected && !this.relicCollected) {
        this.relicCollected = true;
        this.relicGroup.visible = false;
        this.spawnSparks(view.relic.x, 14, view.relic.y, 22, 0xffe08a);
        this.feedback(view.relic.x, view.relic.y, `RELIC · ${view.relic.name.toUpperCase()}`, 'loot');
      } else if (!view.relic.collected) {
        this.relicGroup.visible = true;
      }
    }
    if (this.descentGlow) {
      const material = this.descentGlow.material as THREE.SpriteMaterial;
      material.opacity = view.cleared ? 0.72 : 0.34;
      material.color.setHex(view.cleared ? 0xffd27a : 0x9a7b4a);
    }
    if (this.exitGlow) {
      const material = this.exitGlow.material as THREE.SpriteMaterial;
      material.opacity = view.depth > 1 ? 0.42 : 0.62;
    }
    this.lastSyncedView = view;
    this.lastView = view;
  }

  private buildMonster(monster: CaveMonsterView): MonsterVisual {
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const materials: THREE.MeshStandardMaterial[] = [];
    const geometries: THREE.BufferGeometry[] = [];
    const material = (color: number, emissive = 0x000000) => {
      const value = new THREE.MeshStandardMaterial({ color, emissive, flatShading: true, roughness: 0.85 });
      materials.push(value);
      return value;
    };
    const mesh = (geometry: THREE.BufferGeometry, mat: THREE.Material) => {
      geometries.push(geometry);
      return new THREE.Mesh(geometry, mat);
    };
    const boss = monster.boss;
    if (monster.kind === 'bat') {
      const core = mesh(new THREE.SphereGeometry(5.5, 7, 5), material(0x66506b));
      core.position.y = 22; core.scale.set(1, 0.85, 1.2);
      const wingGeometry = new THREE.PlaneGeometry(18, 9);
      geometries.push(wingGeometry);
      const wingMaterial = new THREE.MeshStandardMaterial({ color: 0x5c4658, side: THREE.DoubleSide, roughness: 0.9, flatShading: true });
      materials.push(wingMaterial);
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(wingGeometry, wingMaterial);
        wing.position.set(side * 9, 22, 0);
        wing.rotation.y = side * 0.4;
        wing.name = side < 0 ? 'wing-left' : 'wing-right';
        body.add(wing);
      }
      const eyes = mesh(new THREE.SphereGeometry(1.1, 5, 4), material(0x120808, 0xff5a3a));
      eyes.position.set(1.8, 23, 4);
      const eye = eyes.clone(); eye.position.x = -1.8;
      body.add(core, eyes, eye);
    } else if (monster.kind === 'stone') {
      const rock = mesh(new THREE.DodecahedronGeometry(12, 0), material(0x707768, 0x1d2a26));
      rock.position.y = 13; rock.scale.set(1.15, 0.95, 1.05);
      for (let i = 0; i < 3; i += 1) {
        const crack = mesh(new THREE.BoxGeometry(1.4, 7 + i * 3, 1.4), material(0x4a5249, 0x66d8c2));
        crack.position.set((i - 1) * 5, 12 + i * 2, 9); crack.rotation.z = (i - 1) * 0.5;
        body.add(crack);
      }
      body.add(rock);
    } else if (monster.kind === 'grizzly' || monster.kind === 'warden') {
      const dark = monster.kind === 'warden';
      const torso = mesh(new THREE.SphereGeometry(15, 8, 6), material(dark ? 0x3f4458 : 0x8a6242));
      torso.position.y = 18; torso.scale.set(1.2, dark ? 1.15 : 0.95, 1.4);
      const head = mesh(new THREE.SphereGeometry(8, 7, 5), material(dark ? 0x59607a : 0x9a6f4a));
      head.position.set(0, 27, 14);
      const eyes = mesh(new THREE.SphereGeometry(1.3, 5, 4), material(0x180808, dark ? 0x8fe8ff : 0xff6a3a));
      eyes.position.set(3, 29, 20);
      const eye = eyes.clone(); eye.position.x = -3;
      body.add(torso, head, eyes, eye);
      if (dark) {
        const core = mesh(new THREE.OctahedronGeometry(4.4, 0), material(0xbfe9ff, 0x4fc6ff));
        core.position.set(0, 18, 22);
        const hornL = mesh(new THREE.ConeGeometry(2.2, 12, 5), material(0x7d6ee0, 0x3a2c99));
        hornL.position.set(-5, 34, 10); hornL.rotation.z = 0.3;
        const hornR = hornL.clone(); hornR.position.x = 5; hornR.rotation.z = -0.3;
        body.add(core, hornL, hornR);
      }
    } else {
      const torso = mesh(new THREE.SphereGeometry(8, 7, 5), material(0x8a5f40));
      torso.position.y = 8; torso.scale.set(1.25, 0.7, 1.5);
      const head = mesh(new THREE.SphereGeometry(4.6, 6, 5), material(0x9a6a44));
      head.position.set(0, 9, 11);
      const eyes = mesh(new THREE.SphereGeometry(1, 5, 4), material(0x160808, 0xff7040));
      eyes.position.set(2, 10, 14);
      const eye = eyes.clone(); eye.position.x = -2;
      body.add(torso, head, eyes, eye);
      for (let i = 0; i < 3; i += 1) {
        for (const side of [-1, 1]) {
          const leg = mesh(new THREE.BoxGeometry(1.4, 8, 1.4), material(0x573a28));
          leg.position.set(side * 8, 4, (i - 1) * 7); leg.rotation.z = side * 0.5;
          leg.name = `leg:${i}:${side}`;
          body.add(leg);
        }
      }
    }
    if (boss) body.scale.setScalar(monster.kind === 'warden' ? 1.35 : 1.25);
    const bar = new THREE.Group();
    const width = boss ? 40 : 24;
    const bgGeometry = new THREE.PlaneGeometry(width, 4);
    const fillGeometry = new THREE.PlaneGeometry(width, 3);
    const background = new THREE.Mesh(bgGeometry, new THREE.MeshBasicMaterial({ color: 0x120a0a, transparent: true, opacity: 0.9, depthWrite: false }));
    const fill = new THREE.Mesh(fillGeometry, new THREE.MeshBasicMaterial({ color: boss ? 0xff7a55 : 0xffc65f, depthWrite: false }));
    fill.position.z = 0.1;
    bar.add(background, fill);
    bar.position.y = monster.kind === 'grizzly' ? 48 : monster.kind === 'warden' ? 54 : monster.kind === 'bat' ? 32 : 26;
    group.add(bar);
    group.position.set(monster.x, 0, monster.y);
    return { group, body, bar, fill, materials, geometries, hp: monster.hp, alive: monster.alive, state: monster.state, boss, kind: monster.kind, dyingAt: -Infinity, hitUntil: -Infinity, phase: hash(monster.x, monster.y, 7) * 6.28 };
  }

  private buildChest(chest: CaveChestView) {
    const group = new THREE.Group();
    group.position.set(chest.x, 0, chest.y);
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
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0xf0cf75, transparent: true, opacity: chest.opened ? 0.12 : 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.y = 12; glow.scale.setScalar(48);
    group.add(glow);
    this.dynamic.add(group);
    if (chest.opened) lid.rotation.x = -1.15;
    return { group, lid, glow, opened: chest.opened };
  }

  private spawnSparks(x: number, y: number, z: number, count: number, color = 0xffb066) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count; i += 1) {
      const spark = this.sparkData[this.sparkCursor]!;
      const index = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkData.length;
      spark.x = x; spark.y = y; spark.z = z;
      spark.vx = (hash(i, index, 71) - 0.5) * 90;
      spark.vy = 30 + hash(i, index, 72) * 80;
      spark.vz = (hash(i, index, 73) - 0.5) * 90;
      spark.life = 0.55 + hash(i, index, 74) * 0.35;
      this.sparkColors[index * 3] = tint.r; this.sparkColors[index * 3 + 1] = tint.g; this.sparkColors[index * 3 + 2] = tint.b;
    }
    this.sparks.geometry.getAttribute('color').needsUpdate = true;
  }

  /** A short swing arc; only the server's response can actually damage. */
  attack(): void {
    this.swing = this.clock;
    this.slashAt = this.clock;
  }

  defend(): void {
    this.spawnSparks(this.lastLocal.x, 20, this.lastLocal.y, 10, 0x8fd8ff);
    this.feedback(this.lastLocal.x, this.lastLocal.y, 'GUARD', 'heal');
  }

  potion(): void {
    this.spawnSparks(this.lastLocal.x, 18, this.lastLocal.y, 20, 0x8ff0a0);
    this.feedback(this.lastLocal.x, this.lastLocal.y, '+ HP', 'heal');
  }

  /** Screen position of a world point, for DOM feedback labels and tests. */
  project(x: number, z: number, y = 14): { x: number; y: number } | null {
    const vector = new THREE.Vector3(x, y, z).project(this.activeCamera);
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

  /** Pointer plane intersection in cave coordinates (diorama mode only). */
  screenToWorld(clientX: number, clientY: number, box: DOMRect): { x: number; y: number } | null {
    if (this.viewMode !== 'diorama' || box.width <= 0 || box.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -((clientY - box.top) / box.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.orthoCamera);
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

  render(state: CaveRenderState): void {
    const { time, view, local, moving } = state;
    const canvasWidth = this.canvas.clientWidth, canvasHeight = this.canvas.clientHeight;
    if (canvasWidth > 0 && canvasHeight > 0 && (canvasWidth !== this.width || canvasHeight !== this.height)) {
      this.resize(canvasWidth, canvasHeight);
    }
    if (view && view !== this.lastSyncedView) this.sync(view);
    const dt = this.lastFrame ? Math.min(0.05, (time - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = time;
    this.clock += dt;
    this.lastLocal = local;
    this.fps += ((dt > 0 ? 1 / dt : 60) - this.fps) * 0.06;
    const firstPerson = this.viewMode === 'first-person';
    const centerX = firstPerson ? local.x : (state.camera?.x ?? 0) + 240;
    const centerZ = firstPerson ? local.y : (state.camera?.y ?? 0) + 180;
    this.stream(centerX, centerZ);

    if (firstPerson) {
      this.player.visible = false;
      this.fpRig.visible = true;
      this.fpCamera.position.set(local.x, EYE_HEIGHT - 0.8 + Math.sin(this.clock * 8) * (moving ? 0.5 : 0.12), local.y);
      this.fpCamera.rotation.set(state.pitch ?? 0, state.yaw ?? 0, 0, 'YXZ');
      this.fpCamera.updateMatrixWorld();
      const swingAge = this.clock - this.swing;
      if (swingAge < 0.3) {
        const progress = swingAge / 0.3;
        this.fpWeapon.position.set(11 - Math.sin(progress * Math.PI) * 9, -13 + Math.sin(progress * Math.PI) * 2.5, -26 - Math.sin(progress * Math.PI) * 8);
        this.fpWeapon.rotation.set(-0.22 - Math.sin(progress * Math.PI) * 0.9, 0.32 + Math.sin(progress * Math.PI) * 0.7, -0.35 + Math.sin(progress * Math.PI) * 1.3);
      } else {
        this.fpWeapon.position.lerp(new THREE.Vector3(11, -13 + Math.sin(this.clock * 4) * 0.4, -26), Math.min(1, dt * 8));
        this.fpWeapon.rotation.set(-0.22, 0.32, -0.35);
      }
    } else {
      const tilt = 0.42, distance = 420;
      this.orthoCamera.position.set(centerX, Math.cos(tilt) * distance, centerZ + Math.sin(tilt) * distance);
      this.orthoCamera.lookAt(centerX, 0, centerZ);
      this.orthoCamera.updateMatrixWorld();
      this.player.visible = true;
      this.fpRig.visible = false;
      this.player.position.set(local.x, 0, local.y);
      this.targetFacing = view ? ({ up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 }[view.player.facing as 'up' | 'down' | 'left' | 'right'] ?? 0) : 0;
      let delta = this.targetFacing - this.facing;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      this.facing += delta * Math.min(1, dt * 12);
      this.playerBody.rotation.y = this.facing;
      this.playerBody.position.y = moving ? Math.abs(Math.sin(this.clock * 9)) * 1.6 : 0;
      const swingAge = this.clock - this.swing;
      if (swingAge < 0.3) {
        const progress = swingAge / 0.3;
        this.swordPivot.rotation.x = -0.35 - Math.sin(progress * Math.PI) * 2.1;
        this.swordPivot.rotation.z = Math.sin(progress * Math.PI) * 1.3;
      } else {
        this.swordPivot.rotation.x += (-0.35 - this.swordPivot.rotation.x) * Math.min(1, dt * 10);
        this.swordPivot.rotation.z += (0 - this.swordPivot.rotation.z) * Math.min(1, dt * 10);
      }
    }
    const camera = this.activeCamera;
    const playerLightX = firstPerson ? local.x : local.x, playerLightZ = firstPerson ? local.y : local.y;
    this.playerLight.position.set(playerLightX, 26, playerLightZ);
    const slashAge = this.clock - this.slashAt;
    const slashMaterial = this.slash.material as THREE.MeshBasicMaterial;
    if (!firstPerson && slashAge < 0.28) {
      slashMaterial.opacity = 0.55 * (1 - slashAge / 0.28);
      this.slash.rotation.z = -0.6 + slashAge / 0.28 * 1.2;
      this.slash.visible = true;
    } else this.slash.visible = false;
    const fpSlashMaterial = this.fpSlash.material as THREE.MeshBasicMaterial;
    if (firstPerson && slashAge < 0.28) {
      fpSlashMaterial.opacity = 0.5 * (1 - slashAge / 0.28);
      this.fpSlash.visible = true;
      this.fpSlash.rotation.z = -0.5 + slashAge / 0.28 * 1.1;
    } else this.fpSlash.visible = false;

    const nowMs = performance.now();
    for (const visual of this.monsters.values()) {
      const age = nowMs - visual.dyingAt;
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
      const hitAge = visual.hitUntil - nowMs;
      if (hitAge > 0) {
        visual.body.position.x = Math.sin(hitAge * 0.22) * 3;
        for (const material of visual.materials) material.emissive.setHex(0x8a3a2a);
      } else {
        visual.body.position.x = 0;
        for (const material of visual.materials) {
          const isGlow = material.color.r > 0.7 && material.color.g > 0.6 && material.color.b > 0.6;
          material.emissive.setHex(isGlow ? 0x2a5a66 : 0x000000);
        }
      }
      visual.bar.quaternion.copy(camera.quaternion);
      if (visual.bar.visible && visual.group.visible) {
        const wingPhase = Math.sin(this.clock * 10 + visual.phase);
        visual.body.traverse(node => {
          if (node.name.startsWith('wing')) node.rotation.z = wingPhase * 0.5 * (node.name.endsWith('left') ? 1 : -1);
          if (node.name.startsWith('leg')) node.rotation.x = Math.sin(this.clock * 8 + visual.phase + node.position.z) * 0.4;
        });
      }
    }
    for (const hazard of this.hazards) {
      const pulse = this.reduced ? 1 : 1 + 0.06 * Math.sin(this.clock * 2.2 + hazard.phase);
      hazard.mesh.scale.setScalar(pulse);
      hazard.halo.material.opacity = 0.24 + 0.08 * pulse;
    }
    if (this.relicGroup && this.relicGroup.visible) {
      const gem = this.relicGroup.getObjectByName('cave-relic-gem');
      if (gem) {
        gem.position.y = Math.sin(this.clock * 2.1) * 2.2;
        gem.rotation.y = this.clock * 1.1;
      }
    }
    const torches = [...this.torchVisuals].sort((a, b) =>
      (a.x - centerX) ** 2 + (a.z - centerZ) ** 2 - ((b.x - centerX) ** 2 + (b.z - centerZ) ** 2));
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

    for (let i = this.labels.length - 1; i >= 0; i -= 1) {
      const item = this.labels[i]!;
      if (nowMs > item.until) { item.element.remove(); this.labels.splice(i, 1); continue; }
      const point = this.project(item.x, item.z);
      if (point) { item.element.style.left = `${point.x}px`; item.element.style.top = `${point.y}px`; }
    }

    this.renderer.render(this.scene, camera);

    if (time - this.metricsAt > 500) {
      this.metricsAt = time;
      const info = this.renderer.info.render;
      const metrics = {
        mode: '3d', viewMode: this.viewMode, quality: this.quality.name, fps: Math.round(this.fps),
        drawCalls: info.calls, triangles: info.triangles,
        chunks: this.chunks.size, lights: this.torchLights.length + 1,
        monsters: this.monsters.size, level: view?.depth ?? this.layout?.depth ?? 1,
        depth: view?.depth ?? this.layout?.depth ?? 1, floorId: this.levelId,
        gridCells: this.grid ? this.grid.cols * this.grid.rows : 0,
      };
      if (typeof window !== 'undefined') (window as unknown as { __caveGraphics?: unknown }).__caveGraphics = metrics;
    }
  }

  diagnostics(): { floorId: string; quality: CaveQualityName; viewMode: Cave3DMode; chunks: number; monsters: number; cells: number } {
    return {
      floorId: this.levelId, quality: this.quality.name, viewMode: this.viewMode,
      chunks: this.chunks.size, monsters: this.monsters.size,
      cells: this.grid ? this.grid.cols * this.grid.rows : 0,
    };
  }

  dispose(): void {
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.disposeDynamic();
    this.dynamic.clear();
    for (const item of this.labels) item.element.remove();
    this.labels = [];
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.clear();
    this.glow.dispose();
    this.noise.dispose();
    this.scene.remove(this.fpCamera);
    if (this.rendererOwned) this.renderer.dispose();
  }
}

