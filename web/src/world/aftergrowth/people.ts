import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { surfaceHeight } from './district.js';
import type { WorldActor } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

const yaw = { up: Math.PI, left: -Math.PI / 2, down: 0, right: Math.PI / 2 };
const residents = ['worker', 'kana', 'courier', 'traveller', 'forager', 'shun'] as const;
type Model = typeof residents[number] | 'marlow';

function identity(actor: WorldActor): string {
  const a = actor.appearance;
  return [actor.id, actor.spriteId, a?.outfit, a?.hair, a?.body, a?.accessory].join(':');
}

function hash(value: string): number {
  let n = 2166136261;
  for (const c of value) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

function person(actor: WorldActor, model: Model) {
  const root = new THREE.Group();
  root.name = actor.id;
  root.position.set(actor.position.x / M, 0, actor.position.y / M);
  root.rotation.y = yaw[actor.facing];
  const label = new THREE.Sprite(new THREE.SpriteMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false
  }));
  label.center.set(.5, 0);
  root.add(label);
  return {
    root, label, model, caption: '', phase: (hash(actor.id) % 499) / 499,
    heading: root.rotation.y, gait: 0, speed: 0, body: null as Body | null
  };
}

type Person = ReturnType<typeof person>;
interface Body {
  advance(dt: number, gait: number, speed: number): void;
  dispose(): void;
}

function attach(person: Person, source: GLTF, shadow: THREE.Mesh) {
  // SkeletonUtils retains shared geometry and textures, but each visitor needs
  // independent bones and action clocks, including visitors in the same outfit.
  const mesh = clone(source.scene);
  const skeletons = new Set<THREE.Skeleton>();
  mesh.traverse(child => {
    if (child instanceof THREE.SkinnedMesh) {
      child.castShadow = child.receiveShadow = true;
      skeletons.add(child.skeleton);
    }
  });
  const mixer = new THREE.AnimationMixer(mesh);
  const idle = mixer.clipAction(THREE.AnimationClip.findByName(source.animations, 'Idle')!).play();
  idle.time = person.phase * idle.getClip().duration;
  idle.timeScale = person.model === 'courier' ? .04 : .88 + person.phase * .16;
  const cycle = THREE.AnimationClip.findByName(source.animations, 'Walk');
  const walk = cycle ? mixer.clipAction(cycle).setEffectiveWeight(0).play() : null;
  const swift = THREE.AnimationClip.findByName(source.animations, 'Jog');
  const jog = swift ? mixer.clipAction(swift).setEffectiveWeight(0).play() : null;
  let phase = person.phase;
  mixer.update(0);
  person.root.add(mesh, shadow.clone());

  // Each GLB stores the measured travel (in metres) over its complete clip.
  // Root translation was removed from the source before export. The server
  // supplies all horizontal displacement and the clip retains foot contact.
  const { stride, jogStride, cycles } = source.scene.userData;
  if (walk && jog) walk.paused = jog.paused = true;
  return {
    advance(dt: number, gait: number, speed: number) {
      if (walk && jog) {
        // Both clips share the same heel-strike phase, even for the two-cycle
        // motion capture. Crossfade at a brisk walk without restarting a step.
        // Interpolating bent knees toward a straight stance temporarily
        // lengthens a planted leg. Lift the pelvis only during that blend.
        const lift = person.model === 'courier' || person.model === 'shun' ? .033 : .014;
        mesh.position.y = lift * 4 * gait * (1 - gait);
        const fast = THREE.MathUtils.smoothstep(speed, 1.68, 2.54);
        const metres = THREE.MathUtils.lerp(stride, jogStride, fast);
        phase = (phase + dt * Math.min(speed / metres, 1.83 / cycles)) % 1;
        walk.time = phase * walk.getClip().duration;
        jog.time = phase * jog.getClip().duration;
        walk.setEffectiveWeight(gait * (1 - fast));
        jog.setEffectiveWeight(gait * fast);
        idle.setEffectiveWeight(1 - gait);
      }
      mixer.update(dt);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(mesh);
      skeletons.forEach(s => s.dispose());
    }
  };
}

function move(rig: Person, actor: WorldActor, dt: number, camera: THREE.Camera, distance: number) {
  const { root } = rig;
  const x = actor.position.x / M, z = actor.position.y / M;
  const dx = x - root.position.x, dz = z - root.position.z;
  const gap = Math.hypot(dx, dz);
  // Presence updates arrive every 100 ms. Smooth the short bursts while
  // preventing a corrected position or respawn from playing as a sprint.
  const snap = gap > 1.5 || !root.visible;
  const travel = snap ? 0 : gap * (1 - Math.exp(-dt * 17));
  const blend = snap || gap < .001 ? 1 : travel / gap;
  const px = root.position.x + dx * blend, pz = root.position.z + dz * blend;
  root.position.set(px, surfaceHeight(px, pz), pz);
  rig.speed = snap ? 0 : THREE.MathUtils.damp(rig.speed, dt ? travel / dt : 0, 12, dt);
  const walking = actor.movementState === 'walking' && rig.speed > .13;
  rig.gait = THREE.MathUtils.damp(rig.gait, walking || rig.speed > .44 ? 1 : 0, 13, dt);
  if (!snap && gap > .01) {
    rig.heading = Math.atan2(dx, dz);
  } else if (!walking && actor.type === 'npc' && (actor.activityState === 'talking' || distance < 3)) {
    rig.heading = Math.atan2(camera.position.x - x, camera.position.z - z);
  } else if (!walking) {
    rig.heading = yaw[actor.facing];
  }
  const angle = rig.heading - root.rotation.y;
  root.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 9));
  rig.body?.advance(dt, rig.gait, rig.speed);
}

interface LabelArea { x: number; bottom: number; halfWidth: number; height: number }

function caption(rig: Person, actor: WorldActor, distance: number, camera: THREE.PerspectiveCamera,
    occupied: LabelArea[]) {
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
  label.position.set(0, 1.919, 0);
  label.scale.set(size * (label.material.map?.image.width ?? 72) / 72, size, 1);
  label.material.opacity = THREE.MathUtils.smoothstep(range - distance, 0, 2);
  // Compare billboard dimensions in camera space, before projection. This also
  // keeps speech and quest markers legible when multiple agents share a stop.
  const eye = label.position.clone().add(rig.root.position).applyMatrix4(camera.matrixWorldInverse);
  if (eye.z >= -.01) return;
  const depth = -eye.z;
  const area = { x: eye.x / depth, bottom: eye.y / depth,
    halfWidth: .51 * label.scale.x / depth, height: 1.12 * size / depth };
  for (let row = 0; row < 3; row++) {
    const next = occupied.find(a => Math.abs(area.x - a.x) < area.halfWidth + a.halfWidth &&
      area.bottom < a.bottom + a.height && a.bottom < area.bottom + area.height);
    if (!next) break;
    const lift = (next.bottom + next.height - area.bottom) * depth;
    area.bottom += lift / depth;
    label.position.y += lift;
  }
  occupied.push(area);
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
  const active = new Map<string, Person>();
  const shadow = contactShadow(), loader = new GLTFLoader();
  const sources = new Map<Model, Promise<GLTF>>();

  function load(model: Model) {
    const existing = sources.get(model);
    if (existing) return existing;
    const request = loader.loadAsync('/assets/aftergrowth/people-' + model + '.glb');
    sources.set(model, request);
    return request;
  }

  function spawn(key: string, actor: WorldActor) {
    // Balance the nearby roster without reshuffling existing visitors.
    const start = hash(key) % residents.length;
    const roster = residents.slice(start).concat(residents.slice(0, start));
    const counts = new Map<Model, number>();
    for (const p of active.values()) counts.set(p.model, (counts.get(p.model) ?? 0) + 1);
    const model = actor.id === 'quest-giver' ? 'marlow' :
      roster.reduce((a, b) => (counts.get(a) ?? 0) <= (counts.get(b) ?? 0) ? a : b);
    const rig = person(actor, model);
    active.set(key, rig);
    scene.add(rig.root);
    const fallback = model === 'traveller' ? 'worker' : 'traveller';
    load(model).catch(() => load(fallback)).then(source => {
      if (active.get(key) === rig) rig.body = attach(rig, source, shadow);
    }).catch(() => {
      // Keep the interaction label available even during an asset outage.
      sources.delete(model);
      sources.delete(fallback);
    });
    return rig;
  }

  let last = 0;
  return (actors: readonly WorldActor[], timeSeconds: number, camera: THREE.PerspectiveCamera) => {
    const dt = THREE.MathUtils.clamp(timeSeconds - last, 0, .12);
    last = timeSeconds;
    const live = new Set(actors.map(identity));
    for (const [key, rig] of active) {
      if (live.has(key)) continue;
      scene.remove(rig.root);
      rig.body?.dispose();
      rig.label.material.map?.dispose();
      rig.label.material.dispose();
      active.delete(key);
    }
    const occupied: LabelArea[] = [];
    for (const actor of actors) {
      const key = identity(actor);
      const distance = Math.hypot(camera.position.x - actor.position.x / M,
        camera.position.z - actor.position.y / M);
      let rig = active.get(key);
      if (distance > 66 || distance < .33) {
        if (rig) rig.root.visible = false;
        continue;
      }
      rig ??= spawn(key, actor);
      move(rig, actor, dt, camera, distance);
      rig.root.visible = true;
      caption(rig, actor, distance, camera, occupied);
    }
  };
}
