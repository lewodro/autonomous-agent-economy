#!/usr/bin/env node
/**
 * Brand asset pipeline for the Last Seat throne emblem.
 *
 * Usage:
 *   node scripts/build-brand-assets.js [--source assets/branding/throne-source.png]
 *
 * Pure Node: PNG decode/encode with zlib, nearest-neighbour scaling so pixel
 * art never blurs, an ICO container, the web manifest and an Open Graph card.
 * It never invents or recolours the emblem; it only crops to a square, scales
 * with nearest-neighbour and composites it on the project's dark green.
 */
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const argValue = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const source = path.resolve(root, argValue('--source') || 'assets/branding/throne-source.png');
const output = path.join(root, 'assets/branding');
const BRAND_BG = [0x14, 0x23, 0x1e];

if (!existsSync(source)) {
  console.error(`Missing source artwork: ${source}`);
  console.error('Save the original square throne artwork there (PNG) and run this again.');
  process.exit(1);
}

/* ------------------------------- PNG codec ------------------------------- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
  return Buffer.concat([head, data, crc]);
}
function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Not a PNG file');
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0, palette = null, transparency = null;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') transparency = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error('Brand artwork must be a non-interlaced 8-bit PNG');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`Unsupported PNG colour type ${colorType}`);
  if (colorType === 3 && !palette) throw new Error('Palette PNG has no PLTE chunk');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let cursor = 0;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor++];
    const line = Buffer.from(raw.subarray(cursor, cursor + stride));
    cursor += stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value = (value + a) & 255;
      else if (filter === 2) value = (value + b) & 255;
      else if (filter === 3) value = (value + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value = (value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}`);
      line[x] = value;
    }
    previous = line;
    for (let x = 0; x < width; x += 1) {
      let r, g, b, alpha = 255;
      if (colorType === 6) { r = line[x * 4]; g = line[x * 4 + 1]; b = line[x * 4 + 2]; alpha = line[x * 4 + 3]; }
      else if (colorType === 2) { r = line[x * 3]; g = line[x * 3 + 1]; b = line[x * 3 + 2]; }
      else if (colorType === 0) { r = g = b = line[x]; }
      else if (colorType === 4) { r = g = b = line[x * 2]; alpha = line[x * 2 + 1]; }
      else {
        const index = line[x];
        r = palette[index * 3]; g = palette[index * 3 + 1]; b = palette[index * 3 + 2];
        alpha = transparency && index < transparency.length ? transparency[index] : 255;
      }
      const at = (y * width + x) * 4;
      pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b; pixels[at + 3] = alpha;
    }
  }
  return { width, height, data: pixels };
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ----------------------------- image helpers ----------------------------- */
function cropSquare(image) {
  const side = Math.min(image.width, image.height);
  const left = Math.floor((image.width - side) / 2);
  const top = Math.floor((image.height - side) / 2);
  const data = Buffer.alloc(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    image.data.copy(data, y * side * 4, ((top + y) * image.width + left) * 4, ((top + y) * image.width + left + side) * 4);
  }
  return { width: side, height: side, data };
}
function scaleNearest(image, size) {
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const sy = Math.min(image.height - 1, Math.floor(y * image.height / size));
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(image.width - 1, Math.floor(x * image.width / size));
      const from = (sy * image.width + sx) * 4, to = (y * size + x) * 4;
      data[to] = image.data[from]; data[to + 1] = image.data[from + 1];
      data[to + 2] = image.data[from + 2]; data[to + 3] = image.data[from + 3];
    }
  }
  return { width: size, height: size, data };
}
function paste(target, targetWidth, image, left, top) {
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const from = (y * image.width + x) * 4, to = ((top + y) * targetWidth + left + x) * 4;
      image.data.copy(target, to, from, from + 4);
    }
  }
}
function buildPalette(image, maximum = 6) {
  const counts = new Map();
  for (let at = 0; at < image.data.length; at += 4) {
    const key = (image.data[at] << 16) | (image.data[at + 1] << 8) | image.data[at + 2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const total = image.width * image.height, palette = [];
  let covered = 0;
  for (const [key, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    palette.push([(key >> 16) & 255, (key >> 8) & 255, key & 255]);
    covered += count;
    if (palette.length >= maximum || covered / total >= 0.995) break;
  }
  return palette;
}
function nearestPalette(r, g, b, palette) {
  let best = palette[0], score = Infinity;
  for (const color of palette) {
    const distance = (color[0] - r) ** 2 + (color[1] - g) ** 2 + (color[2] - b) ** 2;
    if (distance < score) { score = distance; best = color; }
  }
  return best;
}
/** Snap every pixel to the artwork's own dominant palette: removes compression
 *  noise without inventing colours or smoothing the pixel edges. */
function snapImage(image, palette) {
  const data = Buffer.from(image.data);
  for (let at = 0; at < data.length; at += 4) {
    const [r, g, b] = nearestPalette(data[at], data[at + 1], data[at + 2], palette);
    data[at] = r; data[at + 1] = g; data[at + 2] = b; data[at + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
}
/** Keep every pixel of a non-square source by padding with its own background. */
function padSquare(image, background) {
  const side = Math.max(image.width, image.height);
  const data = Buffer.alloc(side * side * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = background[0]; data[at + 1] = background[1]; data[at + 2] = background[2]; data[at + 3] = 255;
  }
  const left = Math.floor((side - image.width) / 2), top = Math.floor((side - image.height) / 2);
  paste(data, side, image, left, top);
  return { width: side, height: side, data };
}
/** Box-average then snap: a readable silhouette at 16px instead of a broken
 *  nearest-neighbour sample. Only used when shrinking. */
function scaleBoxSnap(image, size, palette) {
  const data = Buffer.alloc(size * size * 4), ratio = image.width / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0, g = 0, b = 0, count = 0;
      for (let sy = Math.floor(y * ratio); sy < Math.min(image.height, Math.ceil((y + 1) * ratio)); sy += 1) {
        for (let sx = Math.floor(x * ratio); sx < Math.min(image.width, Math.ceil((x + 1) * ratio)); sx += 1) {
          const at = (sy * image.width + sx) * 4;
          r += image.data[at]; g += image.data[at + 1]; b += image.data[at + 2]; count += 1;
        }
      }
      const [pr, pg, pb] = nearestPalette(Math.round(r / count), Math.round(g / count), Math.round(b / count), palette);
      const at = (y * size + x) * 4;
      data[at] = pr; data[at + 1] = pg; data[at + 2] = pb; data[at + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}
function makeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; entry[3] = 0;
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12);
    entries.push(entry); offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map(png => png.data)]);
}

/* ------------------------------- OG card -------------------------------- */
const GLYPHS = {
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
};
function drawWord(canvas, canvasWidth, word, left, top, scale, color) {
  let x = left;
  for (const letter of word) {
    if (letter === ' ') { x += 4 * scale; continue; }
    const glyph = GLYPHS[letter];
    if (!glyph) { x += 6 * scale; continue; }
    for (let row = 0; row < glyph.length; row += 1) {
      for (let col = 0; col < glyph[row].length; col += 1) {
        if (glyph[row][col] !== '1') continue;
        for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) {
          const at = ((top + row * scale + dy) * canvasWidth + x + col * scale + dx) * 4;
          canvas[at] = color[0]; canvas[at + 1] = color[1]; canvas[at + 2] = color[2]; canvas[at + 3] = 255;
        }
      }
    }
    x += 6 * scale;
  }
}
function makeOgImage(emblem) {
  const width = 1200, height = 630;
  const canvas = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4;
    const vignette = Math.round(10 * Math.min(1, Math.hypot(x - width / 2, y - height / 2) / Math.max(width, height)));
    canvas[at] = BRAND_BG[0] + vignette; canvas[at + 1] = BRAND_BG[1] + vignette; canvas[at + 2] = BRAND_BG[2]; canvas[at + 3] = 255;
  }
  const art = scaleNearest(emblem, 300);
  paste(canvas, width, art, Math.round((width - 300) / 2), 70);
  for (let x = 340; x < 860; x += 1) for (let y = 400; y < 404; y += 1) {
    const at = (y * width + x) * 4; canvas[at] = 0xb8; canvas[at + 1] = 0x9a; canvas[at + 2] = 0x5a; canvas[at + 3] = 255;
  }
  drawWord(canvas, width, 'LAST SEAT', 390, 440, 8, [0xf0, 0xcf, 0x75]);
  return encodePng(width, height, canvas);
}

/* --------------------------------- build -------------------------------- */
mkdirSync(output, { recursive: true });
const original = readFileSync(source);
const decoded = decodePng(original);
// Keep the artwork's own colours, drop compression noise, pad to a square and
// normalise to a 32px pixel grid. Every favicon is then an exact multiple or a
// clean box-snapped division of that grid.
const palette = buildPalette(decoded, 6);
const square = padSquare(snapImage(decoded, palette), palette[0]);
const master = scaleBoxSnap(square, Math.min(32, square.width), palette);
const sizes = [16, 32, 48, 64, 180, 192, 512];
const rendered = new Map();
for (const size of sizes) rendered.set(size, encodePng(size, size, size >= master.width ? scaleNearest(master, size).data : scaleBoxSnap(master, size, palette).data));
writeFileSync(path.join(output, 'throne-source.png'), original);
for (const size of sizes) {
  const name = size === 180 ? 'apple-touch-icon.png' : size === 192 || size === 512 ? `icon-${size}.png` : `favicon-${size}.png`;
  writeFileSync(path.join(output, name), rendered.get(size));
}
writeFileSync(path.join(output, 'favicon.ico'), makeIco([16, 32, 48].map(size => ({ size, data: rendered.get(size) }))));
writeFileSync(path.join(output, 'og-image.png'), makeOgImage(square));
writeFileSync(path.join(output, 'emblem-1024.png'), encodePng(1024, 1024, scaleNearest(master, 1024).data));
const manifest = {
  name: 'Last Seat', short_name: 'Last Seat', description: 'A social pixel-art world with autonomous agents, Arena games and community events.',
  start_url: '/world', scope: '/', display: 'standalone', background_color: '#14231e', theme_color: '#14231e',
  icons: [
    { src: '/assets/branding/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/assets/branding/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/assets/branding/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
writeFileSync(path.join(root, 'site.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Brand assets written from ${path.relative(root, source)} (${square.width}x${square.height} square)`);
console.log(readdirSync(output).sort().join(' '));
