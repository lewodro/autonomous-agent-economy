/** Host-drawn top-down maps for the `see_map` tool. */
import { isRecord } from '../json.js';
/** 0 = whole loaded land, 1 = close around you. */
function clampMapZoom(zoom) {
    if (!Number.isFinite(zoom)) {
        return 1;
    }
    return Math.min(1, Math.max(0, zoom));
}
/** `see_map` args: `zoom` 0..1, or legacy `map` "near"|"world". */
export function parseMapZoom(args) {
    if (!isRecord(args)) {
        return 1;
    }
    if (typeof args.zoom === 'number') {
        return clampMapZoom(args.zoom);
    }
    if (typeof args.zoom === 'string') {
        return clampMapZoom(Number(args.zoom));
    }
    if (args.map === 'world') {
        return 0;
    }
    if (args.map === 'near') {
        return 1;
    }
    return 1;
}
export function isMapSnapshot(snap) {
    return 'marks' in snap && 'toPixel' in snap;
}
/** Default pictogram for the mind's own location on `see_map`. */
export const DEFAULT_YOU_SYMBOL = '❌';
/** `symbol = name` pairs, comma-separated. No numbers. */
export function formatLegend(marks, name = (id) => id) {
    return marks.map((m) => `${m.symbol} = ${name(m.id)}`).join(', ');
}
/**
 * Stamp host symbols onto the snapshot. Node and other canvas-less
 * runtimes return the source image plus a legend — tests still cover gating.
 */
export async function stampMap(snap, name) {
    const legend = formatLegend(snap.marks, name);
    const ctx = makeStampContext(snap.width, snap.height);
    if (!ctx) {
        return { image: snap.image, legend };
    }
    const bitmap = await decodeBitmap(snap.image);
    if (!bitmap) {
        return { image: snap.image, legend };
    }
    ctx.drawImage(bitmap, 0, 0, snap.width, snap.height);
    for (const mark of snap.marks) {
        const { u, v } = snap.toPixel(mark.x, mark.y);
        if (u < 0 || v < 0 || u > snap.width || v > snap.height) {
            continue;
        }
        drawMark(ctx, u, v, mark.symbol);
    }
    const image = await canvasPng(ctx);
    return { image: image ?? snap.image, legend };
}
function makeStampContext(width, height) {
    const g = globalThis;
    const Offscreen = g.OffscreenCanvas;
    if (typeof Offscreen === 'function') {
        const Ctor = Offscreen;
        return new Ctor(width, height).getContext('2d');
    }
    const doc = g.document;
    if (typeof doc?.createElement !== 'function') {
        return null;
    }
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d');
}
async function decodeBitmap(src) {
    const create = globalThis.createImageBitmap;
    if (typeof create !== 'function') {
        return null;
    }
    const blob = dataURLToBlob(src);
    if (!blob) {
        return null;
    }
    try {
        return await create(blob);
    }
    catch {
        return null;
    }
}
async function canvasPng(ctx) {
    const canvas = ctx.canvas;
    if (typeof canvas.toDataURL === 'function') {
        return canvas.toDataURL('image/png');
    }
    if (typeof canvas.convertToBlob === 'function') {
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        return blobToDataURL(blob);
    }
    return null;
}
function drawMark(ctx, u, v, symbol) {
    ctx.fillStyle = '#1a1208';
    ctx.beginPath();
    ctx.arc(u, v, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '16px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(symbol, u, v + 1);
}
function dataURLToBlob(url) {
    const hit = /^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.+)$/i.exec(url);
    if (!hit) {
        return null;
    }
    try {
        const bin = atob(hit[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return new Blob([bytes], { type: hit[1] || 'image/png' });
    }
    catch {
        return null;
    }
}
async function blobToDataURL(blob) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (const b of bytes) {
        bin += String.fromCharCode(b);
    }
    return `data:${blob.type || 'image/png'};base64,${btoa(bin)}`;
}
//# sourceMappingURL=map.js.map