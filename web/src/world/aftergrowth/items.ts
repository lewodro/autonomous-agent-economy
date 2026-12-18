/**
 * Procedural 3D items for the Aftergrowth view.
 *
 * Every model is built from the existing item identifiers in
 * src/world-equipment.js and the farm resource ids. Nothing here changes
 * equipment stats, inventory or economy rules: these are view models and
 * previews only.
 *
 * Geometry is created per model and disposed by its owner. The held-item rig
 * owns one model at a time and disposes it on swap or teardown, keeping GPU
 * memory bounded while the player cycles the hotbar.
 */
import * as T from 'three';

export type HeldPose = { position?: [number, number, number]; rotation?: [number, number, number]; scale?: number };

const WOOD = 0x8a5a34, WOOD_LIGHT = 0xb98a52, LEATHER = 0x4a3324, GOLD = 0xd8b865,
  IRON = 0x8d9288, STEEL = 0xc3ccd4, ICE = 0xbfe6ef, GLASS = 0xa7d8dd,
  POTION = 0xc4433a, LEAF = 0x5f8a45, CARROT = 0xd8843f, PUMPKIN = 0xd98336;

function material(color: number, options: Partial<T.MeshStandardMaterialParameters> = {}): T.MeshStandardMaterial {
  return new T.MeshStandardMaterial({ color, roughness: .72, metalness: .08, ...options });
}

function blade(tier: 'wood' | 'iron' | 'steel' | 'ice'): T.Group {
  const group = new T.Group();
  const palette = tier === 'wood' ? { blade: WOOD_LIGHT, edge: 0xe0bd7d, guard: WOOD, glow: 0x000000 }
    : tier === 'iron' ? { blade: IRON, edge: 0xd7dcd6, guard: GOLD, glow: 0x000000 }
      : tier === 'steel' ? { blade: STEEL, edge: 0xf2f6f8, guard: GOLD, glow: 0x000000 }
        : { blade: ICE, edge: 0xeffcff, guard: 0x8fc8dd, glow: 0x3f7d8c };
  const bladeMaterial = material(palette.blade, { metalness: tier === 'wood' ? .05 : .55, roughness: tier === 'wood' ? .8 : .32, emissive: palette.glow, emissiveIntensity: tier === 'ice' ? .35 : 0 });
  const edgeMaterial = material(palette.edge, { metalness: .5, roughness: .4 });
  const guardMaterial = material(palette.guard, { metalness: .35, roughness: .5 });
  // Grip and pommel.
  const grip = new T.Mesh(new T.CylinderGeometry(.018, .022, .16, 7), material(LEATHER, { roughness: .95 }));
  grip.position.y = -.02; group.add(grip);
  const pommel = new T.Mesh(new T.SphereGeometry(.03, 7, 5), guardMaterial); pommel.position.y = -.11; group.add(pommel);
  // Cross guard.
  const guard = new T.Mesh(new T.BoxGeometry(.19, .026, .045), guardMaterial); guard.position.y = .07; group.add(guard);
  for (const side of [-1, 1]) { const tip = new T.Mesh(new T.ConeGeometry(.022, .05, 5), guardMaterial); tip.rotation.z = side * Math.PI / 2; tip.position.set(side * .095, .07, 0); group.add(tip); }
  // Tapered blade plus a bright edge and tip.
  const shaft = new T.Mesh(new T.BoxGeometry(.052, .56, .014), bladeMaterial); shaft.position.y = .37; group.add(shaft);
  const edge = new T.Mesh(new T.BoxGeometry(.012, .55, .016), edgeMaterial); edge.position.set(.022, .37, 0); group.add(edge);
  const tip = new T.Mesh(new T.ConeGeometry(.026, .09, 4), bladeMaterial); tip.position.y = .69; tip.rotation.y = Math.PI / 4; group.add(tip);
  if (tier === 'ice') {
    for (let index = 0; index < 4; index += 1) {
      const shard = new T.Mesh(new T.ConeGeometry(.012, .05 + index * .01, 4), edgeMaterial);
      shard.position.set(index % 2 ? .03 : -.03, .24 + index * .12, .008); shard.rotation.z = index % 2 ? .5 : -.5; group.add(shard);
    }
  }
  group.userData.held = { position: [0, -.02, 0], rotation: [0, 0, 0], scale: 1 } satisfies HeldPose;
  return group;
}

function armor(): T.Group {
  const group = new T.Group();
  const leather = material(0x6b5a3a, { roughness: .9 }), trim = material(GOLD, { metalness: .5, roughness: .4 });
  const chest = new T.Mesh(new T.BoxGeometry(.34, .36, .17), leather); chest.position.y = .2; group.add(chest);
  const collar = new T.Mesh(new T.BoxGeometry(.22, .06, .14), trim); collar.position.y = .4; group.add(collar);
  for (const side of [-1, 1]) {
    const shoulder = new T.Mesh(new T.SphereGeometry(.09, 8, 6), leather); shoulder.scale.set(1, .7, .9); shoulder.position.set(side * .2, .36, 0); group.add(shoulder);
    const strap = new T.Mesh(new T.BoxGeometry(.04, .3, .02), trim); strap.position.set(side * .1, .24, .09); strap.rotation.z = side * .25; group.add(strap);
  }
  const belt = new T.Mesh(new T.BoxGeometry(.3, .05, .18), trim); belt.position.y = .03; group.add(belt);
  group.userData.held = { position: [0, -.18, 0], rotation: [.2, 0, 0], scale: .9 } satisfies HeldPose;
  return group;
}

function potion(): T.Group {
  const group = new T.Group();
  const glass = material(GLASS, { transparent: true, opacity: .38, roughness: .1, metalness: .1 });
  const liquid = material(POTION, { emissive: 0x7a1712, emissiveIntensity: .6, roughness: .25 });
  const bottle = new T.Mesh(new T.SphereGeometry(.085, 10, 8), glass); bottle.scale.y = 1.15; bottle.position.y = .09; group.add(bottle);
  const fill = new T.Mesh(new T.SphereGeometry(.068, 10, 8), liquid); fill.scale.y = .9; fill.position.y = .075; group.add(fill);
  const neck = new T.Mesh(new T.CylinderGeometry(.026, .034, .09, 8), glass); neck.position.y = .2; group.add(neck);
  const cork = new T.Mesh(new T.CylinderGeometry(.028, .03, .04, 8), material(0x8a5a34)); cork.position.y = .255; group.add(cork);
  const band = new T.Mesh(new T.TorusGeometry(.085, .008, 5, 12), material(GOLD, { metalness: .5 })); band.rotation.x = Math.PI / 2; band.position.y = .09; group.add(band);
  group.userData.held = { position: [0, -.12, 0], rotation: [0, 0, 0], scale: 1 } satisfies HeldPose;
  return group;
}

function produce(id: 'wheat' | 'carrot' | 'pumpkin'): T.Group {
  const group = new T.Group();
  if (id === 'wheat') {
    const stalk = material(0x8a9a4a), grain = material(0xdcc46f, { roughness: .8 });
    for (let index = 0; index < 3; index += 1) {
      const stem = new T.Mesh(new T.CylinderGeometry(.008, .011, .42, 5), stalk);
      stem.position.set((index - 1) * .05, .21, (index % 2) * .03); stem.rotation.z = (index - 1) * .12; group.add(stem);
      for (let grainIndex = 0; grainIndex < 4; grainIndex += 1) {
        const seed = new T.Mesh(new T.SphereGeometry(.022, 5, 4), grain);
        seed.scale.set(.7, 1.4, .7);
        seed.position.set((index - 1) * .05 + (grainIndex % 2 ? .015 : -.015), .32 + grainIndex * .035, (index % 2) * .03); group.add(seed);
      }
    }
  } else if (id === 'carrot') {
    const root = new T.Mesh(new T.ConeGeometry(.07, .28, 8), material(CARROT, { roughness: .85 }));
    root.position.y = .14; root.rotation.x = Math.PI; group.add(root);
    for (let index = 0; index < 5; index += 1) {
      const leaf = new T.Mesh(new T.ConeGeometry(.02, .16, 4), material(LEAF));
      leaf.position.set((index - 2) * .025, .34, 0); leaf.rotation.z = (index - 2) * .25; group.add(leaf);
    }
  } else {
    const body = new T.Mesh(new T.SphereGeometry(.17, 10, 8), material(PUMPKIN, { roughness: .8 }));
    body.scale.set(1, .78, 1); body.position.y = .15; group.add(body);
    for (const offset of [-.1, 0, .1]) { const rib = new T.Mesh(new T.TorusGeometry(.15, .012, 5, 12), material(0xb56a2a)); rib.position.y = .15; rib.position.x = offset; rib.rotation.y = Math.PI / 2; rib.scale.y = .8; group.add(rib); }
    const stem = new T.Mesh(new T.CylinderGeometry(.018, .026, .08, 5), material(0x4f6b35)); stem.position.y = .3; group.add(stem);
  }
  group.userData.held = { position: [0, -.08, 0], rotation: [0, 0, 0], scale: 1 } satisfies HeldPose;
  return group;
}

const BUILDERS: Record<string, () => T.Group> = {
  wooden_sword: () => blade('wood'), iron_sword: () => blade('iron'), steel_sword: () => blade('steel'), frostblade: () => blade('ice'),
  light_armor: armor, health_potion: potion,
  wheat: () => produce('wheat'), carrot: () => produce('carrot'), pumpkin: () => produce('pumpkin'),
};

export const ITEM_MODEL_IDS = Object.freeze(Object.keys(BUILDERS));

/** Build one view model for an existing item id, or null when no model exists. */
export function createItemModel(itemId: string | null | undefined): T.Group | null {
  const build = itemId ? BUILDERS[itemId] : undefined;
  if (!build) return null;
  const group = build();
  group.name = `item:${itemId}`;
  group.userData.itemId = itemId;
  group.traverse(node => { if (node instanceof T.Mesh) { node.castShadow = false; node.receiveShadow = false; } });
  return group;
}

export function disposeItemModel(model: T.Object3D | null): void {
  if (!model) return;
  model.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    node.geometry.dispose();
    for (const value of [node.material].flat()) value.dispose();
  });
  model.removeFromParent();
}

/**
 * First-person view-model rig attached to the camera. Pure transforms and a
 * timer: no gameplay state is read or written beyond the caller's walk flag.
 */
export class HeldItem {
  readonly group = new T.Group();
  private model: T.Group | null = null;
  private itemId: string | null = null;
  private clock = 0;
  private swingLeft = 0;
  private readonly swingDuration = .34;

  constructor() {
    this.group.name = 'held-item';
    this.group.position.set(.3, -.25, -.55);
    this.group.rotation.set(-.3, -.25, .08);
    this.group.renderOrder = 10;
  }

  get equipped(): string | null { return this.itemId; }
  get swinging(): boolean { return this.swingLeft > 0; }

  equip(itemId: string | null): void {
    if (itemId === this.itemId) return;
    this.clear();
    this.itemId = itemId;
    this.model = createItemModel(itemId);
    if (!this.model) return;
    const pose = (this.model.userData.held || {}) as HeldPose;
    if (pose.position) this.model.position.fromArray(pose.position);
    if (pose.rotation) this.model.rotation.fromArray(pose.rotation);
    if (pose.scale) this.model.scale.setScalar(pose.scale);
    this.group.add(this.model);
  }

  swing(): void { if (this.model) this.swingLeft = this.swingDuration; }

  /** Bob while walking, idle breathing, and a short use arc. */
  update(dt: number, { moving = false } = {}): void {
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(.1, dt)) : 0;
    this.clock += step;
    const swing = this.swingLeft > 0 ? Math.sin((1 - this.swingLeft / this.swingDuration) * Math.PI) : 0;
    this.swingLeft = Math.max(0, this.swingLeft - step);
    const bobX = moving ? Math.cos(this.clock * 9) * .012 : 0;
    const bobY = moving ? Math.sin(this.clock * 9) * .012 : Math.sin(this.clock * 2) * .003;
    this.group.position.set(.3 + bobX - swing * .05, -.25 + bobY - swing * .08, -.55 - swing * .06);
    this.group.rotation.set(-.3 - swing * .95, -.25 + swing * .25, .08 - swing * .2);
  }

  private clear(): void {
    disposeItemModel(this.model);
    this.model = null; this.itemId = null; this.swingLeft = 0;
  }

  dispose(): void { this.clear(); this.group.removeFromParent(); }
}
