import * as THREE from 'three';
import type { FarmTile } from '../farm.js';
import type { WorldResource } from '../model.js';
import type { WorldFrame } from '../renderer.js';
import { WORLD_UNITS_PER_METER as units } from '../scale.js';

const mineral = {
  copper: 0xd68551, iron: 0x90988f, silver: 0xdde5ec,
  gold: 0xffc35f, obsidian: 0x694987, crystal: 0x76d3eb,
};
const rarity = { common: 0xffde8b, uncommon: 0xb0f2a7, rare: 0x7eddff, very_rare: 0xec95ff };

// Each instance is a whole folded leaf. Its centre vein curves upwards.
function blade() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,
    -.87, .38, .22, 0, .5, .18, .87, .38, .22,
    -.75, .57, .62, 0, .71, .64, .75, .57, .62,
    0, .58, 1
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 5, 2, 5, 3, 3, 5, 6, 4, 7, 5, 5, 7, 6]);
  geometry.computeVertexNormals();
  return geometry;
}

// Services replace each array on snapshot, relocation, depletion or planting.
// Populate batches only on those changes. Per-frame effects use a separate pool.
function batch(scene: THREE.Scene, shape: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
  const mesh = new THREE.InstancedMesh(shape, material, capacity);
  mesh.count = 0;
  // Use the instanced-colour shader during warm-up, even if the first farm
  // snapshot has not arrived or contains no crops of this variety.
  mesh.setColorAt(0, new THREE.Color());
  mesh.castShadow = mesh.receiveShadow = material instanceof THREE.MeshStandardMaterial;
  scene.add(mesh);
  const part = new THREE.Object3D(), tint = new THREE.Color();
  return {
    clear() { mesh.count = 0; },
    add(color: THREE.ColorRepresentation, x: number, y: number, z: number,
        w: number, h: number, d: number, angle = 0, tilt = 0) {
      if (mesh.count === capacity) return;
      part.position.set(x, y, z);
      part.rotation.set(0, angle, tilt, 'YXZ');
      part.scale.set(w, h, d);
      part.updateMatrix();
      mesh.setColorAt(mesh.count, tint.set(color));
      mesh.setMatrixAt(mesh.count++, part.matrix);
    },
    upload() {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) return;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  };
}

function weatheredSurface() {
  const n = 128, data = new Uint8Array(n * n * 4);
  let state = 413;
  for (let i = 0; i < n * n; i++) {
    const x = i % n, y = Math.floor(i / n);
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = state / 4294967296;
    const grain = Math.sin(.39 * x + .14 * Math.sin(y / 7)) * 19 + Math.cos(.15 * (y - x)) * 21;
    const value = Math.min(255, 132 + grain + 99 * noise);
    data.set([value, value, value, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return new THREE.MeshStandardMaterial({
    roughness: .94, map: texture, bumpMap: texture, bumpScale: .011
  });
}

export function createHarvest(scene: THREE.Scene) {
  const matte = weatheredSurface();
  const alloy = new THREE.MeshStandardMaterial({ metalness: .52, roughness: .32, flatShading: true });
  const foliage = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .82 });
  const light = new THREE.MeshBasicMaterial({ toneMapped: false });
  const globe = new THREE.SphereGeometry(1, 8, 5);
  // At most 24 active farm beds plus the sparse, roaming resource nodes.
  const beam = batch(scene, new THREE.BoxGeometry(), matte, 1312);
  const leaves = batch(scene, blade(), foliage, 2400);
  const stone = batch(scene, new THREE.DodecahedronGeometry(), matte, 1800);
  const prism = batch(scene, new THREE.OctahedronGeometry(), alloy, 256);
  const fruit = batch(scene, globe, matte, 3912);
  const signal = batch(scene, globe, light, 192);
  const flecks = batch(scene, new THREE.OctahedronGeometry(), light, 128);
  const staticBatches = [beam, leaves, stone, prism, fruit, signal];
  const ring = new THREE.Mesh(new THREE.RingGeometry(.94, .963, 56), new THREE.MeshBasicMaterial({
    color: 0xffda8f, toneMapped: false, transparent: true, depthWrite: false
  }));
  ring.rotation.x = -Math.PI / 2;
  scene.add(ring);

  function rosette(x: number, y: number, z: number, size: number, width: number, count: number) {
    for (let i = 0; i < count; i++) {
      const angle = i * 2.4 + x;
      const length = size * (.72 + .2 * Math.cos(i));
      leaves.add(i % 2 ? 0x95ad51 : 0x58703e, x, y, z, width * size, length,
        length * (.45 + i / count), angle, .12 * Math.sin(angle));
    }
  }

  function resource(node: WorldResource) {
    const x = node.position.x / units, z = node.position.y / units;
    const tint = rarity[node.rarity];
    if (node.kind === 'herb') {
      rosette(x, .043, z, node.available ? .66 : .26, .129, 14);
      if (!node.available) return;
      for (let i = 0; i < 5; i++) {
        const u = x + .19 * Math.cos(i * 2.4), v = z + .19 * Math.sin(i * 2.4);
        const h = .56 + .07 * Math.cos(i * 4.2);
        beam.add(0x798738, u, h / 2, v, .014, h, .014);
        for (let j = 0; j < 6; j++) {
          const a = Math.PI * j / 3;
          leaves.add(0xffb83b, u, h, v, .036, .048, .086, a);
        }
        signal.add(tint, u, h + .02, v, .031, .024, .031);
      }
    } else {
      const ore = mineral[node.variant ?? 'iron'];
      const height = node.available ? .44 : .21;
      stone.add(0x504b46, x, .08, z, .55, height, .47, z, -.14);
      for (let i = 0; i < 10; i++) {
        const a = i * 2.4;
        const u = x + Math.sin(a) * .45, v = z + Math.cos(a) * .37;
        stone.add(i % 2 ? 0x655e53 : 0x454448, u, .094, v, .22, height * .63, .17, a, a);
        if (!node.available) continue;
        const h = .28 + .1 * Math.cos(i * 4);
        prism.add(ore, u, .29, v, .109, h, .106, a, -.42);
        prism.add(ore, (x + u) / 2, .45, (z + v) / 2, .128, h * 1.16, .126, a, -.19);
      }
      if (node.available) {
        prism.add(ore, x, .59, z, .158, .44, .139, z, .18);
        signal.add(tint, x - Math.cos(z) * .064, .986, z + Math.sin(z) * .064, .025, .048, .025, z, .18);
      }
    }
  }

  function bed(tile: FarmTile) {
    const x = tile.position.x / units, z = tile.position.y / units;
    const ripe = tile.stage === 'ready', empty = tile.stage === 'wild';
    const lamp = empty ? 0x91d7cb : tile.mine ? (ripe ? 0xffc659 : 0xa6ce76) : 0x655e52;
    // Salvaged rail ties, drip line and matching status lamps on all four corners.
    beam.add(0x433228, x, .096, z, 1.81, .17, 1.13);
    for (const side of [-1, 1]) {
      beam.add(0x51453b, x, .149, z + side * .57, 1.92, .243, .087);
      beam.add(0x524437, x + side * .92, .149, z, .09, .242, 1.18);
      beam.add(0x242d2a, x, .207, z + side * .31, 1.85, .03, .031);
      for (const e of [-1, 1]) {
        const u = x + side * .92, v = z + e * .57;
        beam.add(0x373e3a, u, .171, v, .129, .329, .129);
        signal.add(lamp, u, .339, v, .047, .019, .047);
      }
    }
    for (let i = 0; i < 5; i++) {
      beam.add(i % 2 ? 0x5c4130 : 0x664633, x + (i - 2) * .335, .195, z, .268, .062, 1.05);
    }
    // Irregular clods, splinters and small pebbles sunk into the furrows.
    for (let i = 0; i < 54; i++) {
      const t = Math.sin((i + x) * 1.137) * 347;
      const a = Math.cos((i - z) * 4.58) * 821;
      const u = x + (t - Math.floor(t) - .5) * 1.62;
      const v = z + (a - Math.floor(a) - .5) * .91;
      const radius = .031 + .017 * Math.sin(i);
      stone.add(i % 7 ? 0x59412c : 0xa68d65, u, .219, v, radius, .014, radius * 1.7, a, .6);
    }
    if (empty) {
      rosette(x + .45, .22, z - .18, .14, .15, 6);
      rosette(x - .52, .22, z + .15, .19, .12, 6);
      return;
    }
    const scale = ripe ? 1 : .15 + .76 * tile.growth;
    if (tile.crop === 'pumpkin') {
      for (const side of [-1, 1]) {
        const u = x + side * .42, h = .191 * scale;
        rosette(u, .225, z, .58 * scale, .19, 13);
        for (let i = 0; i < 9; i++) {
          const a = i * Math.PI * 2 / 9;
          fruit.add(ripe ? 0xdc7124 : 0x92a052, u + Math.sin(a) * h * .66, .22 + h,
            z + Math.cos(a) * h * .66, h * .5, h, h * .81, a);
        }
        beam.add(0x665228, u, .218 + h * 2, z, .052, .107, .047, 0, -.22);
      }
    } else if (tile.crop === 'carrot') {
      for (let i = 0; i < 10; i++) {
        const u = x + (i % 5 - 2) * .335, v = z + (i < 5 ? .22 : -.22);
        rosette(u, .244, v, .39 * scale, .06, 7);
        if (ripe) fruit.add(0xe97b24, u, .225, v, .073, .083, .071);
      }
    } else {
      for (let i = 0; i < 30; i++) {
        const u = x + (i % 6 - 2.5) * .264 + .04 * Math.sin(i);
        const v = z + (Math.floor(i / 6) - 2) * .182;
        const h = (.64 + .09 * Math.cos(i * 2.8)) * scale;
        beam.add(ripe ? 0xb0964a : 0x798747, u, .22 + h / 2, v, .015, h, .015);
        leaves.add(ripe ? 0xc3ac5b : 0x829745, u, .22 + h * .52, v, .026, h * .45, h * .32, i * 3.9);
        if (ripe) {
          for (let j = 0; j < 5; j++) {
            fruit.add(j % 2 ? 0xf1c567 : 0xcfa252, u + .013 * Math.sin(j * 4),
              .178 + h + .033 * j, v + .011 * Math.cos(j * 4), .022, .052, .021, i + j, .26);
          }
        }
      }
    }
  }

  let previousNodes: WorldResource[] | undefined, previousTiles: FarmTile[] | undefined;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  return (frame: WorldFrame) => {
    const nodes = frame.resources?.length ? frame.resources : undefined;
    const tiles = frame.farmTiles?.length ? frame.farmTiles : undefined;
    if (nodes !== previousNodes || tiles !== previousTiles) {
      previousNodes = nodes;
      previousTiles = tiles;
      for (const pool of staticBatches) pool.clear();
      nodes?.forEach(resource);
      tiles?.forEach(bed);
      for (const pool of staticBatches) pool.upload();
    }
    const focus = frame.nearby;
    ring.visible = false;
    if (focus && /^(resource|plot):/.test(focus.id)) {
      ring.visible = true;
      ring.scale.setScalar(focus.id.startsWith('plot:') ? 1.28 : .92);
      ring.material.opacity = reduced.matches ? .75 : .72 + .2 * Math.sin(frame.time * .005);
      ring.position.set(focus.position.x / units, .054, focus.position.y / units);
    }
    flecks.clear();
    if (!reduced.matches) {
      for (const p of frame.particles || []) {
        const life = THREE.MathUtils.clamp((p.expiresAt - frame.time) / (p.life ?? 650), 0, 1);
        if (!life) continue;
        const age = 1 - life, r = (p.size ?? 3) * .016 * life;
        const x = (p.position.x + p.velocity.x * age * .6) / units;
        const z = (p.position.y + p.velocity.y * age * .38) / units;
        const y = p.id.startsWith('ambient-') ? .8 + age : .22 + .93 * 4 * age * life;
        flecks.add(p.color, x, y, z, r, r * 1.3, r, age * 4, age * 3);
      }
    }
    flecks.upload();
  };
}
