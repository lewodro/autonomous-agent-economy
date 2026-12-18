/**
 * Rendered item previews for the DOM HUD.
 *
 * The hotbar, resource bar and picker currently draw 12x12 pixel icons. This
 * module renders the real 3D view model once per item into a small shared
 * offscreen WebGL context, then hands the HUD a plain 2D canvas snapshot. If
 * WebGL is unavailable it returns null and the caller keeps the pixel icon.
 */
import * as T from 'three';
import { createItemModel, disposeItemModel } from './aftergrowth/items.js';

const SNAPSHOT = 96;
let renderer: T.WebGLRenderer | null | undefined;
let scene: T.Scene | undefined;
let camera: T.PerspectiveCamera | undefined;
const snapshots = new Map<string, HTMLCanvasElement>();

function ensureRenderer(): T.WebGLRenderer | null {
  if (renderer !== undefined) return renderer;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SNAPSHOT; canvas.height = SNAPSHOT;
    renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    renderer.setSize(SNAPSHOT, SNAPSHOT, false);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(32, 1, .01, 10);
    scene.add(new T.HemisphereLight(0xd3ebff, 0x716849, 2.2));
    const key = new T.DirectionalLight(0xffda99, 3.2); key.position.set(1.4, 2, 1.6); scene.add(key);
    const rim = new T.DirectionalLight(0x7fc0b7, 1.5); rim.position.set(-1.6, .6, -1.2); scene.add(rim);
  } catch { renderer = null; }
  return renderer;
}

function snapshot(itemId: string): HTMLCanvasElement | null {
  const cached = snapshots.get(itemId);
  if (cached) return cached;
  const gl = ensureRenderer();
  if (!gl || !scene || !camera) return null;
  const model = createItemModel(itemId);
  if (!model) return null;
  scene.add(model);
  const sphere = new T.Box3().setFromObject(model).getBoundingSphere(new T.Sphere());
  const distance = Math.max(.4, sphere.radius / Math.tan(camera.fov * Math.PI / 360) * 1.35);
  camera.position.set(sphere.center.x + sphere.radius * .8, sphere.center.y + sphere.radius * 1.1, sphere.center.z + distance);
  camera.lookAt(sphere.center);
  camera.updateProjectionMatrix();
  gl.render(scene, camera);
  const canvas = document.createElement('canvas');
  canvas.width = SNAPSHOT; canvas.height = SNAPSHOT;
  canvas.getContext('2d')?.drawImage(gl.domElement, 0, 0);
  scene.remove(model);
  disposeItemModel(model);
  // Bound the preview cache so a long session cannot retain every icon.
  if (snapshots.size >= 64) { const oldest = snapshots.keys().next().value; if (oldest) snapshots.delete(oldest); }
  snapshots.set(itemId, canvas);
  return canvas;
}

/** A fresh canvas with the rendered preview, or null when no 3D model exists. */
export function itemPreviewCanvas(itemId: string, scale = 2): HTMLCanvasElement | null {
  const source = snapshot(itemId);
  if (!source) return null;
  const size = 12 * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size; canvas.className = 'item-preview';
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, size, size);
  return canvas;
}
