import * as THREE from 'three';
import { worldToScene } from '../scene-projection.js';
import { externalBody } from './external-body.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Appearance } from '../appearance.js';
import { footHeight } from './navigation.js';
import { surfaceHeight } from './district.js';
import type { WorldActor } from '../model.js';
import { WORLD_UNITS_PER_METER as M } from '../scale.js';

const yaw = { up: Math.PI, left: -Math.PI / 2, down: 0, right: Math.PI / 2 };
const residents = ['worker', 'kana', 'courier', 'traveller', 'forager', 'shun'] as const;
type Model = typeof residents[number] | 'marlow';

function identity(actor: WorldActor): string {
  const a = actor.appearance;
  return [actor.id, actor.agentAppearance, actor.spriteId, a?.outfit, a?.hair, a?.body, a?.accessory].join(':');
}

function hash(value: string): number {
  let n = 2166136261;
  for (const c of value) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

function person(actor: WorldActor, model: Model) {
  const root = new THREE.Group();
  root.name = actor.id;
  const p=worldToScene(actor.position);
  root.position.set(p.x,p.y,p.z);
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
  advance(dt: number, gait: number, speed: number, distance: number): void;
  dispose(): void;
}

function attach(person: Person, source: GLTF, plane: THREE.PlaneGeometry, appearance?: Appearance | null) {
  // SkeletonUtils retains shared geometry and textures, but each visitor needs
  // independent bones and action clocks, including visitors in the same outfit.
  const mesh = clone(source.scene);
  const skeletons = new Set<THREE.Skeleton>();
  const customized=new Set<THREE.Material>();
  const cosmeticGeometry=new Set<THREE.BufferGeometry>();
  const skin:Record<string,string>={body_porcelain:'#f2d8c4',body_light:'#e6b78d',body_tan:'#c98f5f',body_brown:'#9c6640',body_deep:'#74492f',body_ebony:'#4e2f20'};
  const hair:Record<string,string>={black:'#1b1919',blonde:'#e3c06a',blue:'#4b7fd0',brown:'#7b4a2c',red:'#b8432f',silver:'#c9cdd2'};
  const clothes:Record<string,string>={charcoal:'#363b42',cream:'#e6dcc2',forest:'#2f5d3a',navy:'#2d3f6b',rust:'#a55b33',violet:'#6c4b91'};
  mesh.traverse(child => {
    if (child instanceof THREE.SkinnedMesh) {
      child.castShadow = child.receiveShadow = true;
      skeletons.add(child.skeleton);
      if(appearance){
        child.material=[child.material].flat().map(original=>{
          const m=original.clone();customized.add(m);
          if(m instanceof THREE.MeshStandardMaterial){
            const color=/Skin/.test(m.name)?skin[appearance.body]:/Hair/.test(m.name)?hair[appearance.hair.split('_').at(-1)!]:/Outfit_(Top|Bottom)/.test(m.name)?clothes[appearance.outfit.split('_').at(-1)!]:null;
            if(color){m.map=null;m.color.set(color);}
          }
          if(/Glasses/.test(m.name))child.visible=appearance.accessory==='accessory_glasses';
          return m;
        });
      }
    }
  });
  if(appearance?.accessory==='accessory_cap'||appearance?.accessory==='accessory_headphones'){
    const material=new THREE.MeshStandardMaterial({color:appearance.accessory==='accessory_cap'?0x30434c:0x273438,roughness:.8});customized.add(material);
    const geometry=appearance.accessory==='accessory_cap'?new THREE.SphereGeometry(.133,12,6,0,Math.PI*2,0,Math.PI/2):new THREE.TorusGeometry(.133,.022,5,12,Math.PI);
    cosmeticGeometry.add(geometry);const accessory=new THREE.Mesh(geometry,material);accessory.position.set(0,1.69,0);accessory.castShadow=true;person.root.add(accessory);
  }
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
  person.root.add(mesh);
  const shade = contactShadow(person.root, mesh, plane);
  const head = mesh.getObjectByName('CC_Base_Head_070');
  const captured = new THREE.Quaternion();
  if (head) captured.copy(head.quaternion);
  const aim = new THREE.Quaternion(), parent = new THREE.Quaternion();
  let attention = 0;

  // Each GLB stores the measured travel (in metres) over its complete clip.
  // Root translation was removed from the source before export. The server
  // supplies all horizontal displacement and the clip retains foot contact.
  const { stride, jogStride, cycles } = source.scene.userData;
  if (walk && jog) walk.paused = jog.paused = true;
  return {
    advance(dt: number, gait: number, speed: number, distance: number) {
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
      if (head) head.quaternion.copy(captured);
      mixer.update(dt);
      // Marlow's source gestures address a point above the horizon. Ease his
      // gaze down to visitor height without changing his conversational pose.
      if (head && head.parent) {
        captured.copy(head.quaternion);
        attention = THREE.MathUtils.damp(attention,
          1 - THREE.MathUtils.smoothstep(distance, 2.8, 6), 5, dt);
        head.parent.getWorldQuaternion(parent).invert();
        aim.copy(parent).multiply(person.root.quaternion);
        head.quaternion.slerp(aim, .42 + .48 * attention);
      }
      shade.update(distance);
    },
    dispose() {
      shade.dispose();
      mixer.stopAllAction();
      mixer.uncacheRoot(mesh);
      skeletons.forEach(s => s.dispose());
      customized.forEach(m=>m.dispose());cosmeticGeometry.forEach(g=>g.dispose());
    }
  };
}

function move(rig: Person, actor: WorldActor, dt: number, camera: THREE.Camera, distance: number) {
  const { root } = rig;
  const {x,z}=worldToScene(actor.position);
  const dx = x - root.position.x, dz = z - root.position.z;
  const gap = Math.hypot(dx, dz);
  // app.ts already interpolates network positions and checks street
  // obstacles. A second blend here would cut through walls at corners.
  const snap = gap > 1.5 || !root.visible;
  root.position.set(x, actor.type === 'human' ? footHeight(actor.position) : surfaceHeight(x, z), z);
  rig.speed = snap ? 0 : THREE.MathUtils.damp(rig.speed, dt ? gap / dt : 0, 12, dt);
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
  rig.body?.advance(dt, rig.gait, rig.speed, distance);
}

interface LabelArea { x: number; bottom: number; halfWidth: number; height: number }

function caption(rig: Person, actor: WorldActor, distance: number, camera: THREE.PerspectiveCamera,
    occupied: LabelArea[]) {
  const { label } = rig;
  const speech = actor.speech && actor.speech.expiresAt > performance.now();
  const icon = actor.questMarker === 'available' ? '!' : actor.questMarker ? '?' :
    speech ? '•••' : actor.recentWinner ? '★' : '';
  const range = actor.questMarker ? 21 : speech ? 11 : 7.5;
  label.visible = distance < range;
  if (!label.visible) return;
  const name = actor.name.slice(0, 64);
  const key = icon + name;
  if (!label.material.map || rig.caption !== key) {
    rig.caption = key;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    const font = '600 39px Plex, Consolas, monospace';
    ctx.font = font;
    c.width = Math.ceil(ctx.measureText(name).width) + (icon ? 132 : 68);
    c.height = 96;
    ctx.font = font;
    ctx.textAlign = 'center';
    // Feather the scrim to leave the architecture visible through the label.
    const wash = ctx.createLinearGradient(0, 0, c.width, 0);
    for (const [p, opacity] of [[0, 0], [.18, .75], [.82, .75], [1, 0]] as const)
      wash.addColorStop(p, 'rgba(8,16,16,' + opacity + ')');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 11, c.width, 61);
    ctx.shadowColor = '#061116';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    const accent = icon ? '#ffd589' : actor.type === 'external_agent' ? '#9fd283' : actor.type === 'human' ? '#a9edde' : '#ded5b8';
    ctx.fillStyle = '#fff5de';
    const mid = c.width / 2 + (icon ? 31 : 0);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(5,12,16,.86)';
    ctx.strokeText(name, mid, 55);
    ctx.fillText(name, mid, 55);
    ctx.fillStyle = accent;
    if (icon) {
      ctx.save();
      ctx.translate(56, 41);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-19, -19, 38, 38);
      ctx.restore();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = '#18211e';
      ctx.font = icon === '•••' ? 'bold 20px sans-serif' : 'bold 32px sans-serif';
      ctx.fillText(icon, 56, icon === '•••' ? 48 : 52);
    }
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(c.width / 2 - 10, 77);
    ctx.lineTo(c.width / 2 + 10, 77);
    ctx.lineTo(c.width / 2, 86);
    ctx.fill();
    label.material.map?.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    label.material.map = tex;
    label.material.needsUpdate = true;
  }
  const size = Math.max(.066, distance * .079 * Math.tan(camera.fov * Math.PI / 360));
  label.position.set(0, 1.904, 0);
  label.scale.set(size * (label.material.map?.image.width ?? 96) / 96, size, 1);
  label.material.opacity = THREE.MathUtils.smoothstep(range - distance, 0, range * .32);
  // Compare billboard dimensions in camera space, before projection. This also
  // keeps speech and quest markers legible when multiple agents share a stop.
  const eye = label.position.clone().add(rig.root.position).applyMatrix4(camera.matrixWorldInverse);
  if (eye.z >= -.01) { label.visible = false; return; }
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

// The source scans combine several fabrics, skin and leather on one atlas.
// Use the authored maps where present. Add a restrained surface grain to
// untextured normals instead of amplifying shadows baked into the albedo.
function weave() {
  const n = 128, data = new Uint8Array(n * n * 4);
  let seed = 419;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = 106 + ((seed >> 8) & 255) % 44;
    data[i + 1] = 106 + ((seed >> 16) & 255) % 44;
    data[i + 2] = 253;
    data[i + 3] = 255;
  }
  const normal = new THREE.DataTexture(data, n, n);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(14, 14);
  normal.magFilter = THREE.LinearFilter;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  normal.needsUpdate = true;
  return normal;
}

function finish(source: GLTF, grain: THREE.Texture, atlas: Set<THREE.MeshStandardMaterial>) {
  source.scene.traverse(child => {
    if (!(child instanceof THREE.SkinnedMesh)) return;
    const m = child.material;
    if (!(m instanceof THREE.MeshStandardMaterial)) return;
    const glass = /glasses|eye/i.test(m.name);
    const leather = /footwear/i.test(m.name);
    const cloth = /outfit|hair/i.test(m.name);
    m.roughness = glass ? .24 : leather ? .56 : cloth ? .82 : .68;
    m.metalness = glass ? .14 : 0;
    if (m.map) m.map.anisotropy = 4;
    if (!m.normalMap && !glass) {
      m.normalMap = grain;
      m.normalScale.setScalar(cloth ? .51 : .23);
    }
    // Give faces some soft fill from the sky in the deep shadows under the
    // porticoes. Use the existing environment and preserve the sun's key.
    atlas.add(m);
    m.envMapIntensity = glass ? .98 : .52;
  });
  return source;
}

// A single translucent ground patch combines broad ambient occlusion and
// two much tighter sole shadows. Each lifts as the foot leaves the ground.
function contactShadow(root: THREE.Group, mesh: THREE.Object3D, plane: THREE.PlaneGeometry) {
  function sole(left: boolean) {
    // Three different capture rigs use different ankle and toe names.
    let heel: THREE.Object3D | undefined, toe: THREE.Object3D | undefined;
    const footName = left ? /LeftFoot_|_L_Foot_|_foot_l_/ : /RightFoot_|_R_Foot_|_foot_r_/;
    const toeName = left ? /LeftToeBase_|_L_ToeBase_|_ball_l_/ : /RightToeBase_|_R_ToeBase_|_ball_r_/;
    mesh.traverse(o => {
      if (!(o instanceof THREE.Bone) || /end|Ctrl/.test(o.name)) return;
      if (!heel && footName.test(o.name)) heel = o;
      if (!toe && toeName.test(o.name)) toe = o;
    });
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const endpoints = new THREE.Vector4();
    return {
      endpoints,
      update() {
        if (!heel || !toe) return 0;
        root.worldToLocal(heel.getWorldPosition(a));
        root.worldToLocal(toe.getWorldPosition(b));
        endpoints.set(a.x, a.z, b.x, b.z);
        const height = Math.min(a.y - .10, b.y - .04);
        return 1 - THREE.MathUtils.smoothstep(height, .013, .19);
      }
    };
  }
  const left = sole(true), right = sole(false), weight = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    uniforms: { left: { value: left.endpoints }, right: { value: right.endpoints }, pressure: { value: weight } },
    depthWrite: false, transparent: true, toneMapped: false,
    vertexShader: `
      varying vec2 ground;
      void main() {
        ground = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform vec4 left, right;
      uniform vec2 pressure;
      varying vec2 ground;
      float sole(vec4 foot) {
        vec2 span = foot.zw - foot.xy;
        vec2 v = ground - foot.xy;
        float u = clamp(dot(v, span) / max(.001, dot(span, span)), 0., 1.23);
        vec2 d = v - span * u;
        return exp(-dot(d, d) * 134.);
      }
      void main() {
        float occlusion = .28 * exp(-dot(ground, ground) * 8.5);
        float contact = max(sole(left) * pressure.x, sole(right) * pressure.y);
        gl_FragColor = vec4(.004, .006, .007, occlusion + .57 * contact);
      }
    `
  });
  const shade = new THREE.Mesh(plane, material);
  shade.position.y = .013;
  root.add(shade);
  return {
    update(distance: number) {
      shade.visible = distance < 32;
      if (shade.visible) weight.set(left.update(), right.update());
    },
    dispose: () => material.dispose()
  };
}

export function createPeople(scene: THREE.Scene) {
  const active = new Map<string, Person>();
  const plane = new THREE.PlaneGeometry(1.72, 1.72).rotateX(-Math.PI / 2);
  const loader = new GLTFLoader(), grain = weave();
  const atlas = new Set<THREE.MeshStandardMaterial>();
  const sources = new Map<Model, Promise<GLTF>>();

  function load(model: Model) {
    const existing = sources.get(model);
    if (existing) return existing;
    const request = loader.loadAsync('/assets/aftergrowth/people-' + model + '.glb')
      .then(source => finish(source, grain, atlas));
    sources.set(model, request);
    return request;
  }

  // Queue the small shared roster while the district is loading. A late
  // presence snapshot should not start six decoders mid-animation.
  for(const model of ['marlow',...residents] as const){
    void load(model).catch(()=>sources.delete(model));
  }

  function spawn(key: string, actor: WorldActor) {
    // Stable identity mapping: crowd arrivals never reshuffle another body.
    const model = actor.id === 'quest-giver' ? 'marlow' : actor.type==='human'?'courier':residents[hash(actor.agentId??actor.id)%residents.length]!;
    const rig = person(actor, model);
    active.set(key, rig);
    scene.add(rig.root);
    if(actor.type==='external_agent'){rig.body=externalBody(rig.root,actor.agentAppearance);return rig;}
    const fallback = model === 'traveller' ? 'worker' : 'traveller';
    load(model).catch(() => load(fallback)).then(source => {
      if (active.get(key) === rig) rig.body = attach(rig, source, plane,actor.type==='human'?actor.appearance:null);
    }).catch(() => {
      // Keep the interaction label available even during an asset outage.
      sources.delete(model);
      sources.delete(fallback);
    });
    return rig;
  }

  let last = 0;
  const render = (actors: readonly WorldActor[], timeSeconds: number, camera: THREE.PerspectiveCamera) => {
    if (scene.environment && atlas.size) {
      for (const material of atlas) {
        material.envMap = scene.environment;
        material.envMapRotation.copy(scene.environmentRotation);
        material.needsUpdate = true;
      }
      atlas.clear();
    }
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
  return Object.assign(render,{
    snapshot:()=>[...active.values()].map(r=>({id:r.root.name,visible:r.root.visible,position:{x:r.root.position.x,z:r.root.position.z},body:Boolean(r.body),archetype:r.root.children.find(c=>c.name.startsWith('archetype:'))?.name.slice(10)})),
    dispose(){
      for(const r of active.values()){scene.remove(r.root);r.body?.dispose();r.label.material.map?.dispose();r.label.material.dispose();}
      active.clear();
      const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>(),textures=new Set<THREE.Texture>();
      for(const promise of sources.values())void promise.then(source=>{
        source.scene.traverse(o=>{if(o instanceof THREE.Mesh){geometries.add(o.geometry);for(const m of [o.material].flat()){materials.add(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)textures.add(v);}}});
        geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());
      }).catch(()=>{});
      sources.clear();grain.dispose();plane.dispose();
    }
  });
}
