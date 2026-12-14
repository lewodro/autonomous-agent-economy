import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WorldActor } from '../model.js';
import { WORLD_UNITS_PER_METER } from '../scale.js';

const outfits = {
  rust: 0xad542d, cream: 0xd1c6ab, forest: 0x5e7358, charcoal: 0x48494a,
  violet: 0x695778, navy: 0x354c64, ochre: 0xc69236, teal: 0x417070,
};
const colors = Object.values(outfits);
const rubber = 0x232628, iron = 0x737878, trim = 0xb1a588, webbing = 0x423d34;
const yaw = { up: Math.PI, left: -Math.PI / 2, down: 0, right: Math.PI / 2 };

function identity(actor: WorldActor): string {
  const a = actor.appearance;
  return [actor.id, actor.spriteId, a?.outfit, a?.hair, a?.body, a?.accessory].join(':');
}

function hash(value: string): number {
  let n = 2166136261;
  for (const c of value) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

function surface() {
  // The same weave is sampled in bind space so the dirt follows the elbows
  // and knees, even on the small pieces made from different primitives.
  const n = 256, data = new Uint8Array(n * n * 4);
  let state = 1985;
  const random = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
  function grain(resolution: number) {
    const field = Float32Array.from({ length: resolution ** 2 }, random);
    const get = (x: number, y: number) => field[(x % resolution) + (y % resolution) * resolution]!;
    return (x: number, y: number) => {
      const u = x * resolution / n, v = y * resolution / n;
      const i = Math.floor(u), j = Math.floor(v), dx = u - i, dy = v - j;
      return (get(i, j) * (1 - dx) + get(i + 1, j) * dx) * (1 - dy)
        + (get(i, j + 1) * (1 - dx) + get(i + 1, j + 1) * dx) * dy;
    };
  }
  const dirt = grain(5), mottling = grain(16), scuffs = grain(64);
  for (let i = 0; i < n * n; i++) {
    const x = i % n, y = Math.floor(i / n);
    const noise = dirt(x, y) + mottling(x, y) * .58 + scuffs(x, y) * .46;
    const dirtiness = Math.max(0, noise - .86);
    const v = Math.max(22, 232 - 124 * dirtiness + 23 * random() - 25 * ((x + y) % 2));
    data.set([v, v * .98, v * .95, 255], 4 * i);
  }
  const weave = new THREE.DataTexture(data, n, n);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.generateMipmaps = true;
  weave.magFilter = THREE.LinearFilter;
  weave.minFilter = THREE.LinearMipmapLinearFilter;
  weave.needsUpdate = true;
  return new THREE.MeshStandardMaterial({
    map: weave, bumpMap: weave, bumpScale: .009, roughness: .75, vertexColors: true
  });
}

// Bind the entire outfit to a single skeleton and material. Dimensions below
// are in metres in the standing pose, facing +Z, with the soles at ground level.
function suit(actor: WorldActor, material: THREE.MeshStandardMaterial) {
  const key = identity(actor), seed = hash(key), mentor = actor.id === 'quest-giver';
  const choice = actor.appearance?.outfit.split('_').pop() as keyof typeof outfits | undefined;
  const shell = mentor ? outfits.ochre : (choice && outfits[choice]) || colors[seed % colors.length]!;
  const trousers = [0x43463f, 0x4f4640, 0x333f48][(seed >> 4 & 3) % 3]!;
  const hooded = mentor || actor.appearance?.outfit.includes('hoodie') || !!(seed & 64);
  const pack = mentor || !!(seed & 128);
  const cape = mentor || !!(seed & 512);
  const accent = mentor ? 0xab4523 : (seed & 32) ? 0xe1a651 : 0x7ac4be;
  const bones: THREE.Bone[] = [];
  const origins: THREE.Vector3[] = [];
  function joint(parent: THREE.Bone | null, x: number, y: number, z = 0) {
    const b = new THREE.Bone();
    b.position.set(x, y, z);
    origins.push(b.position.clone());
    if (parent) {
      b.position.sub(origins[bones.indexOf(parent)]!);
      parent.add(b);
    }
    bones.push(b);
    return b;
  }
  const hips = joint(null, 0, .91);
  const spine = joint(hips, 0, 1.04);
  const head = joint(spine, 0, 1.54);
  const pos: number[] = [], uv: number[] = [], normals: number[] = [], tint: number[] = [];
  const indices: number[] = [], joints: number[] = [], weights: number[] = [];
  function add(b: THREE.Bone, shape: THREE.BufferGeometry, color: number,
      x: number, y: number, z: number, roll = 0, pitch = 0) {
    shape.rotateX(pitch).rotateZ(roll).translate(x, y, z);
    const p = shape.getAttribute('position'), n = shape.getAttribute('normal');
    const start = pos.length / 3, base = new THREE.Color(color), bone = bones.indexOf(b);
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      pos.push(px, py, pz);
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push((px + pz * .64) * 1.8, (py + pz * .42) * 1.8);
      // Soft occlusion on undersides, with rubbed highlights along raised seams.
      const ao = .8 + n.getY(i) * .21 + .045 * Math.sin(py * 157 + pz * 28);
      tint.push(base.r * ao, base.g * ao, base.b * ao);
      joints.push(bone, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    if (shape.index) {
      for (let i = 0; i < shape.index.count; i++) indices.push(start + shape.index.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) indices.push(start + i);
    }
  }
  function pad(b: THREE.Bone, c: number, x: number, y: number, z: number,
      w: number, h: number, d: number, roll = 0, pitch = 0) {
    add(b, new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * .31), c, x, y, z, roll, pitch);
  }
  function oval(b: THREE.Bone, c: number, x: number, y: number, z: number,
      w: number, h: number, d: number, roll = 0) {
    add(b, new THREE.SphereGeometry(1, 12, 8).scale(w, h, d), c, x, y, z, roll);
  }
  // Pattern pieces run bottom to top, including the bunching near the cuffs.
  function fabric(b: THREE.Bone, c: number, x: number, z: number, depth: number,
      profile: [number, number][], roll = 0) {
    const middle = (profile[0]![0] + profile.at(-1)![0]) / 2;
    const shape = new THREE.LatheGeometry(profile.map(([y, r]) => new THREE.Vector2(r, y - middle)), 16);
    shape.scale(1, 1, depth);
    add(b, shape, c, x, middle, z, roll);
  }
  fabric(hips, trousers, 0, 0, .74, [[.8, 0], [.82, .15], [.91, .179], [1.06, .153]]);
  fabric(spine, shell, 0, 0, .72, [[.882, .175], [.886, .224], [.967, .215], [1.01, .208],
    [1.025, .178], [1.09, .169], [1.12, .19], [1.14, .177], [1.21, .186],
    [1.31, .212], [1.405, .22], [1.463, .195], [1.51, .11], [1.52, .05]]);
  fabric(spine, rubber, 0, 0, .76, [[1.008, .196], [1.01, .214], [1.085, .207], [1.09, .17]]);
  pad(spine, iron, 0, 1.052, .161, .087, .052, .022);
  pad(spine, rubber, 0, cape ? 1.221 : 1.29, .151, .023, cape ? .224 : .36, .017, 0, .077);
  pad(spine, webbing, 0, 1.287, .161, .318, .037, .016);
  pad(spine, trim, .015, 1.287, .174, .045, .029, .01);
  pad(spine, accent, -.076, 1.372, .151, .08, .027, .013);
  for (let i = 0; i < 3; i++) pad(spine, rubber, -.102 + i * .016, 1.372, .16, .009, .026, .006, -.26);
  if (pack) {
    pad(spine, webbing, 0, 1.285, -.19, .37, .505, .22);
    pad(spine, trousers, 0, 1.245, -.3, .293, .268, .072);
    pad(spine, shell, 0, 1.45, -.285, .346, .135, .103);
    pad(spine, trim, 0, 1.22, -.34, .147, .018, .008);
    pad(spine, rubber, -.166, 1.59, -.235, .012, .36, .012, .08);
  } else {
    pad(spine, webbing, 0, 1.294, -.145, .097, .425, .028, .51);
    pad(spine, trousers, 0, 1.186, -.174, .337, .16, .095, .12);
  }
  oval(spine, rubber, 0, 1.53, 0, .088, .12, .092);
  if (hooded) oval(spine, shell, 0, 1.488, -.102, .188, .123, .114);
  for (let i = 0; i < 4; i++) {
    const r = .174 - i * .017;
    fabric(spine, i % 2 ? webbing : 0x514b3d, 0, .005, .91,
      [[1.426 + i * .023, .085], [1.457 + i * .023, r], [1.49 + i * .023, r - .005],
       [1.51 + i * .023, .076]], Math.sin(i * 4) * .214);
  }
  if (cape) {
    // A weather cape hangs lower at the left shoulder.
    fabric(spine, mentor ? 0x64453a : trousers, 0, -.008, .68, [
      [1.327, .297], [1.342, .31], [1.39, .312], [1.433, .294],
      [1.475, .245], [1.49, .215], [1.506, .15]
    ], .23);
    fabric(spine, trim, 0, -.008, .68, [[1.35, .311], [1.359, .313]], .23);
    pad(spine, iron, -.134, 1.37, .186, .049, .089, .018, -.37);
    pad(spine, accent, -.134, 1.37, .198, .028, .053, .009, -.37);
  }
  const limbs = [-1, 1].map(s => {
    const x = s * .104, a = s * .246;
    const thigh = joint(hips, x, .91), shin = joint(thigh, x, .505);
    const foot = joint(shin, x, .105), arm = joint(spine, a, 1.409), elbow = joint(arm, a, 1.105);
    fabric(thigh, trousers, x, 0, 1.12, [[.47, .064], [.525, .086], [.553, .079], [.59, .094],
      [.61, .087], [.75, .102], [.86, .112], [.93, .095], [.974, .033]]);
    if (s === -1 || seed & 2048) {
      for (const y of [.653, .788]) {
        const r = y === .653 ? .1 : .11;
        fabric(thigh, rubber, x, 0, 1.13, [[y, r], [y + .024, r + .002]]);
      }
    }
    pad(thigh, webbing, x * 1.88, .728, 0, .076, .179, .157);
    pad(thigh, trousers, x * 2.078, .779, 0, .048, .069, .164);
    oval(shin, rubber, x, .498, .043, .084, .102, .079);
    pad(shin, iron, x, .5, .098, .106, .111, .047);
    fabric(shin, trousers, x, 0, 1.1, [[.13, .058], [.207, .079], [.229, .069],
      [.255, .078], [.283, .069], [.365, .087], [.397, .079], [.507, .077]]);
    for (const h of [.394, .185]) fabric(shin, rubber, x, 0, 1.11, [[h, .081], [h + .03, .084]]);
    pad(foot, rubber, x, .057, .05, .148, .11, .284);
    pad(foot, webbing, x, .114, .002, .142, .154, .174);
    pad(foot, trousers, x, .083, .108, .146, .075, .17);
    for (let i = 0; i < 4; i++) pad(foot, rubber, x, .117 + i * .02, .085, .109, .009, .019);
    pad(spine, webbing, x * 1.36, cape ? 1.226 : 1.295, .122, .056, cape ? .235 : .36, .047, -.092 * s);
    pad(spine, iron, x * 1.353, 1.255, .152, .054, .039, .021);
    pad(spine, trousers, x * 1.19, 1.055, .134, .085, .119, .058);
    if (pack) pad(spine, rubber, x, 1.294, -.337, .031, .4, .019);
    fabric(arm, shell, a, 0, 1.12, [[1.061, .052], [1.103, .071], [1.155, .079],
      [1.177, .069], [1.223, .078], [1.249, .071], [1.34, .084], [1.397, .094], [1.45, .08], [1.48, 0]]);
    if (s === 1 && (mentor || seed & 1024)) {
      oval(arm, webbing, a, 1.432, 0, .11, .08, .115);
      oval(arm, iron, a, 1.454, 0, .104, .061, .11);
      pad(arm, rubber, a + .085, 1.471, 0, .035, .036, .085, -.52);
    }
    pad(arm, trousers, a + s * .074, 1.372, 0, .039, .135, .159, -.145 * s);
    pad(arm, accent, a + s * .095, 1.38, .004, .007, .021, .127, -.145 * s);
    fabric(arm, rubber, a, 0, 1.13, [[1.237, .077], [1.275, .081]]);
    fabric(elbow, shell, a, 0, 1.12, [[.836, .046], [.856, .062], [.89, .054], [.937, .063],
      [1.006, .08], [1.029, .072], [1.063, .078], [1.113, .07], [1.15, .044]]);
    pad(elbow, trousers, a + s * .058, .968, 0, .039, .145, .109);
    pad(elbow, rubber, a, .854, 0, .132, .057, .146);
    pad(elbow, rubber, a, .775, 0, .074, .118, .099);
    oval(elbow, webbing, a - .022 * s, .758, .044, .025, .055, .024, -.45 * s);
    for (let i = 0; i < 4; i++) oval(elbow, rubber, a - .009 * s, .707, -.034 + i * .024, .029, .05, .014, -.426 * s);
    return { s, thigh, shin, foot, arm, elbow };
  });
  // Sealed street masks, with a raised visor rim, breathing valves and ear cups.
  // Marlow wears his flight cap instead, once the higher detail head has loaded.
  if (!mentor) {
    oval(head, hooded ? shell : trousers, 0, 1.695, -.008, .123, .155, .134);
    pad(head, rubber, 0, 1.695, .068, .203, .192, .137);
    pad(head, iron, 0, 1.717, .112, .215, .097, .084);
    pad(head, 0x132129, 0, 1.717, .12, .211, .09, .084);
    const slit = actor.type === 'human' ? 0x9ae6da : 0xffbe6c;
    pad(head, slit, .026, 1.731, .163, .096, .006, .004);
    pad(head, rubber, 0, 1.633, .121, .093, .087, .098, 0, -.21);
    for (const s of [-1, 1]) {
      oval(head, iron, s * .069, 1.623, .12, .037, .039, .049);
      oval(head, rubber, s * .069, 1.625, .132, .033, .033, .047);
      pad(head, webbing, s * .114, 1.689, .009, .033, .109, .107);
      if (!hooded) pad(head, accent, s * .128, 1.686, .018, .013, .073, .045);
    }
    if (!hooded) pad(head, shell, 0, 1.776, .066, .225, .032, .235, 0, -.092);
    if (seed & 256) pad(head, rubber, -.111, 1.807, .051, .014, .168, .016, .099);
  }
  const shape = new THREE.BufferGeometry();
  shape.setIndex(indices);
  shape.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shape.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shape.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  shape.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  shape.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(shape, material);
  mesh.add(hips);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.24);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.rotation.y = yaw[actor.facing];
  mesh.scale.set(.93 + (seed % 13) / 100, mentor ? 1 : .935 + (seed % 10) / 100, 1);
  mesh.position.set(actor.position.x / WORLD_UNITS_PER_METER, 0, actor.position.y / WORLD_UNITS_PER_METER);
  if (mentor) {
    const mask = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12),
      new THREE.MeshStandardMaterial({ color: rubber }));
    mask.position.set(0, .147, .019);
    mask.scale.set(.119, .145, .129);
    head.add(mask);
    new GLTFLoader().load('/assets/aftergrowth/people-marlow.glb', ({ scene }) => {
      head.remove(mask);
      mask.geometry.dispose();
      mask.material.dispose();
      scene.traverse(o => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
      head.add(scene);
    }, undefined, () => { /* The mask remains in place during an outage. */ });
  }
  const label = new THREE.Sprite(new THREE.SpriteMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false
  }));
  label.center.set(.5, 0);
  mesh.add(label);
  return { mesh, spine, hips, head, limbs, label, caption: '', gait: 0, turn: yaw[actor.facing],
    seed: (seed % 1000) * .01, phase: seed % 6, speaking: 0 };
}

type Suit = ReturnType<typeof suit>;

function pose(rig: Suit, actor: WorldActor, dt: number, t: number, camera: THREE.Camera, distance: number) {
  const { mesh, spine, hips, head, seed } = rig;
  const x = actor.position.x / WORLD_UNITS_PER_METER, z = actor.position.y / WORLD_UNITS_PER_METER;
  const dx = x - mesh.position.x, dz = z - mesh.position.z;
  const travel = Math.hypot(dx, dz);
  const walking = actor.movementState === 'walking';
  const listening = !walking && (actor.activityState === 'talking' || actor.type === 'npc' && distance < 3);
  if (walking && travel > .001) rig.turn = Math.atan2(dx, dz);
  else if (listening) rig.turn = Math.atan2(camera.position.x - x, camera.position.z - z);
  else if (!walking) rig.turn = yaw[actor.facing];
  const angle = rig.turn - mesh.rotation.y;
  mesh.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 9));
  mesh.position.set(x, 0, z);
  rig.gait = THREE.MathUtils.damp(rig.gait, walking ? 1 : 0, 13, dt);
  rig.speaking = THREE.MathUtils.damp(rig.speaking, actor.activityState === 'talking' ? 1 : 0, 6, dt);
  rig.phase += Math.min(travel * 3.08, dt * 13);
  const g = rig.gait, swing = Math.sin(rig.phase), beat = Math.cos(rig.phase);
  const idle = Math.sin(t * 2.3 + seed), turn = Math.sin(t * .86 + seed);
  hips.position.y = .91 - .063 * swing * swing * g;
  hips.rotation.y = swing * g * .088;
  spine.position.y = .13 + .006 * idle;
  spine.rotation.set(.03 + .095 * g, -.19 * swing * g + .049 * turn, .024 * beat * g + .023 * turn);
  head.rotation.set(-.039 - .114 * g + .05 * idle + rig.speaking * .058 * Math.sin(t * 9),
    .083 * swing * g + (listening ? .06 : .34) * turn, .03 * idle);
  for (const { s, thigh, shin, foot, arm, elbow } of rig.limbs) {
    const lift = Math.max(0, s * beat);
    thigh.rotation.z = s * .048 * (1 - g);
    foot.rotation.z = -thigh.rotation.z;
    thigh.rotation.x = -.029 - (.489 * swing * s + .47 * lift) * g;
    shin.rotation.x = .057 + (.11 + .73 * lift) * g;
    foot.rotation.x = -(thigh.rotation.x + shin.rotation.x) + .32 * g * lift;
    arm.rotation.set(.163 + .042 * idle + .446 * s * g * swing, 0, s * (.088 + .02 * idle + .2 * rig.speaking));
    elbow.rotation.x = -.38 - .09 * idle - .21 * g - (s > 0 ? .88 + .24 * idle : .28) * rig.speaking;
  }
}

function caption(rig: Suit, actor: WorldActor, distance: number, camera: THREE.PerspectiveCamera) {
  const { label } = rig;
  const range = actor.questMarker ? 24 : 10;
  label.visible = distance < range;
  if (!label.visible) return;
  const speech = actor.speech && actor.speech.expiresAt > performance.now();
  const icon = actor.questMarker === 'available' ? '!  ' : actor.questMarker ? '?  ' :
    speech ? '•••  ' : actor.recentWinner ? '★  ' : '';
  const name = icon + actor.name.slice(0, 30);
  if (!label.material.map || rig.caption !== name) {
    rig.caption = name;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    const font = '600 35px "Segoe UI", sans-serif';
    ctx.font = font;
    c.width = Math.ceil(ctx.measureText(name).width) + 50;
    c.height = 72;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(12,20,22,.79)';
    ctx.beginPath();
    ctx.roundRect(0, 0, c.width, 68, 6);
    ctx.fill();
    ctx.fillStyle = icon ? '#ffda8e' : actor.type === 'human' ? '#bafae8' : '#f5efe2';
    ctx.fillText(name, c.width / 2, 45);
    label.material.map?.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    label.material.map = tex;
    label.material.needsUpdate = true;
  }
  const size = Math.max(.119, distance * .055 * Math.tan(camera.fov * Math.PI / 360));
  label.position.set(0, 1.956, 0);
  label.scale.set(size * (label.material.map?.image.width ?? 72) / 72, size, 1);
  label.material.opacity = THREE.MathUtils.smoothstep(range - distance, 0, 2);
}

function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, '#090e10ca');
  fade.addColorStop(.45, '#090e106b');
  fade.addColorStop(1, '#090e1000');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(.96, .79), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false
  }));
  shade.rotation.x = -Math.PI / 2;
  shade.position.y = .043;
  return shade;
}

export function createPeople(scene: THREE.Scene) {
  const active = new Map<string, Suit>();
  const cloth = surface(), shade = contactShadow();
  let last = 0;
  return (actors: readonly WorldActor[], timeSeconds: number, camera: THREE.PerspectiveCamera) => {
    const dt = THREE.MathUtils.clamp(timeSeconds - last, 0, .12);
    last = timeSeconds;
    const live = new Set(actors.map(identity));
    for (const [id, rig] of active) {
      if (live.has(id)) continue;
      scene.remove(rig.mesh);
      rig.mesh.geometry.dispose();
      rig.mesh.skeleton.dispose();
      rig.label.material.map?.dispose();
      rig.label.material.dispose();
      active.delete(id);
    }
    for (const actor of actors) {
      const key = identity(actor);
      let rig = active.get(key);
      const distance = Math.hypot(camera.position.x - actor.position.x / WORLD_UNITS_PER_METER,
        camera.position.z - actor.position.y / WORLD_UNITS_PER_METER);
      if (distance > 74 || distance < .36) {
        if (rig) rig.mesh.visible = false;
        continue;
      }
      if (!rig) {
        rig = suit(actor, cloth);
        rig.mesh.add(shade.clone());
        active.set(key, rig);
        scene.add(rig.mesh);
      }
      rig.mesh.visible = true;
      pose(rig, actor, dt, timeSeconds, camera, distance);
      caption(rig, actor, distance, camera);
    }
  };
}
