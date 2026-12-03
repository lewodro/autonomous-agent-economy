import type { Position } from './model.js';
import { SCENIC_SITE_BY_ID } from './scenery.js';

const rect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void => {
  c.fillStyle = color; c.fillRect(x, y, w, h);
};
const ellipse = (c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string): void => {
  c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill();
};
const poly = (c: CanvasRenderingContext2D, points: ReadonlyArray<readonly [number, number]>, color: string): void => {
  c.fillStyle = color; c.beginPath(); c.moveTo(points[0]![0], points[0]![1]);
  for (const [x, y] of points.slice(1)) c.lineTo(x, y);
  c.closePath(); c.fill();
};

/* ------------------------------------------------------------------ */
/* Reusable original pixel-art assets                                  */
/* ------------------------------------------------------------------ */

export function drawWillow(c: CanvasRenderingContext2D, x: number, y: number, scale = 1): void {
  ellipse(c, x + 8 * scale, y + 54 * scale, 34 * scale, 10 * scale, 'rgba(20,36,28,.35)');
  rect(c, x, y + 22 * scale, 10 * scale, 34 * scale, '#625440');
  rect(c, x + 7 * scale, y + 28 * scale, 3 * scale, 24 * scale, '#4d4234');
  rect(c, x - 22 * scale, y + 2 * scale, 54 * scale, 24 * scale, '#3f6244');
  rect(c, x - 16 * scale, y - 10 * scale, 42 * scale, 22 * scale, '#557a50');
  rect(c, x - 6 * scale, y - 16 * scale, 26 * scale, 14 * scale, '#6b8b5b');
  // Drooping strands: the silhouette that makes a willow readable at distance.
  for (let strand = 0; strand < 9; strand++) {
    const sx = x - 20 * scale + strand * 7 * scale;
    const drop = 24 + (strand % 4) * 7;
    rect(c, sx, y + 10 * scale, 2 * scale, drop * scale, strand % 2 ? '#4a6d47' : '#5f8353');
    rect(c, sx - 1, y + (10 + drop) * scale, 3 * scale, 2 * scale, '#7b995f');
  }
  rect(c, x - 12 * scale, y - 4 * scale, 8 * scale, 3 * scale, '#87a56d');
}

export function drawFloweringTree(c: CanvasRenderingContext2D, x: number, y: number, scale = 1, pink = '#d99ab4'): void {
  ellipse(c, x + 6 * scale, y + 52 * scale, 30 * scale, 9 * scale, 'rgba(20,36,28,.32)');
  rect(c, x, y + 24 * scale, 10 * scale, 30 * scale, '#6a5543');
  rect(c, x + 7 * scale, y + 30 * scale, 3 * scale, 20 * scale, '#513f33');
  rect(c, x - 20 * scale, y + 2 * scale, 48 * scale, 26 * scale, '#5d7550');
  rect(c, x - 12 * scale, y - 10 * scale, 36 * scale, 22 * scale, pink);
  rect(c, x - 2 * scale, y - 15 * scale, 22 * scale, 12 * scale, '#e7b4c7');
  rect(c, x - 16 * scale, y + 10 * scale, 12 * scale, 8 * scale, '#c987a5');
  rect(c, x + 10 * scale, y + 6 * scale, 10 * scale, 7 * scale, '#efc5d3');
  rect(c, x - 8 * scale, y - 6 * scale, 6 * scale, 3 * scale, '#f6d9e2');
}

export function drawFern(c: CanvasRenderingContext2D, x: number, y: number, scale = 1, tint = 0): void {
  const leaf = ['#3f6645', '#4c744c', '#537a4e'][tint % 3]!;
  for (let blade = -2; blade <= 2; blade++) {
    const bx = x + blade * 4 * scale;
    c.strokeStyle = leaf; c.lineWidth = Math.max(1, scale);
    c.beginPath(); c.moveTo(bx, y + 5 * scale);
    c.quadraticCurveTo(bx + blade * 3 * scale, y - 4 * scale, bx + blade * 5 * scale, y - 10 * scale);
    c.stroke();
  }
  rect(c, x - 2, y + 3, 5, 2, '#35573b');
}

export function drawMossRock(c: CanvasRenderingContext2D, x: number, y: number, size = 1): void {
  rect(c, x - 14 * size, y - 8 * size, 28 * size, 15 * size, '#5b6157');
  rect(c, x - 12 * size, y - 12 * size, 22 * size, 9 * size, '#72776a');
  rect(c, x - 7 * size, y - 14 * size, 12 * size, 6 * size, '#858878');
  rect(c, x - 10 * size, y - 12 * size, 7 * size, 2 * size, '#4c6b45');
  rect(c, x + 4 * size, y - 8 * size, 5 * size, 2 * size, '#3f5c3b');
  rect(c, x - 12 * size, y + 6 * size, 24 * size, 2 * size, 'rgba(20,34,26,.4)');
}

export function drawFallenLog(c: CanvasRenderingContext2D, x: number, y: number, flip = false, scale = 1): void {
  rect(c, x - 22 * scale, y - 4 * scale, 44 * scale, 10 * scale, '#3b3228');
  rect(c, x - 22 * scale, y - 7 * scale, 44 * scale, 7 * scale, '#6b5137');
  rect(c, x - 20 * scale, y - 6 * scale, 4 * scale, 4 * scale, '#8a6a44');
  rect(c, x + 15 * scale, y - 6 * scale, 4 * scale, 4 * scale, '#8a6a44');
  rect(c, x - 8 * scale, y - 7 * scale, 9 * scale, 2 * scale, '#4a6c42');
  rect(c, x + 5 * scale, y - 7 * scale, 6 * scale, 2 * scale, '#4a6c42');
  rect(c, flip ? x + 12 * scale : x - 20 * scale, y - 4 * scale, 7 * scale, 10 * scale, '#2e2c26');
  rect(c, flip ? x + 14 * scale : x - 18 * scale, y - 2 * scale, 3 * scale, 3 * scale, '#8a6a44');
  for (let root = 0; root < 3; root++) {
    rect(c, (flip ? x + 19 : x - 24) + root * 2, y - 8 + root * 3, 2, 7, '#4f3f2f');
  }
}

export function drawMushroomCluster(c: CanvasRenderingContext2D, x: number, y: number, tint = 0): void {
  const cap = ['#b96a58', '#c89d5a', '#a884b6'][tint % 3]!;
  const spot = ['#f0d7b0', '#f3dfa8', '#e2d3ee'][tint % 3]!;
  for (const [dx, dy, size] of [[-7, 2, 3], [6, -2, 4], [0, 3, 2]] as const) {
    rect(c, x + dx - 1, y + dy, 2, 4, '#dcd0aa');
    rect(c, x + dx - size, y + dy - 3, size * 2, 4, cap);
    rect(c, x + dx - 1, y + dy - 3, 2, 1, spot);
  }
}

export function drawWildflowers(c: CanvasRenderingContext2D, x: number, y: number, width: number, color = '#e7b6a8', seed = 0): void {
  for (let index = 0; index < Math.max(4, Math.floor(width / 9)); index++) {
    const fx = x + ((index * 37 + seed * 13) % Math.max(1, width));
    const fy = y + ((index * 17 + seed * 7) % 12);
    rect(c, fx, fy + 3, 2, 5, '#597d48');
    rect(c, fx - 2, fy, 5, 4, index % 3 === 0 ? '#f2c982' : color);
    rect(c, fx, fy + 1, 1, 1, '#f7e6c8');
  }
}

export function drawStoneBench(c: CanvasRenderingContext2D, x: number, y: number, facing: 'left' | 'right' | 'down' = 'down'): void {
  rect(c, x - 16, y + 5, 32, 3, 'rgba(20,34,26,.35)');
  rect(c, x - 15, y - 4, 30, 8, '#7b7a6d');
  rect(c, x - 15, y - 6, 30, 4, '#929181');
  rect(c, x - 12, y + 4, 4, 6, '#5e5d53');
  rect(c, x + 8, y + 4, 4, 6, '#5e5d53');
  if (facing === 'down') {
    rect(c, x - 13, y + 7, 26, 3, '#666459');
  } else {
    rect(c, x - 14, y - 9, 4, 6, '#8a8979');
    rect(c, x + 10, y - 9, 4, 6, '#8a8979');
  }
  rect(c, x - 9, y - 5, 6, 1, '#a5a391');
}

export function drawLantern(c: CanvasRenderingContext2D, x: number, y: number): void {
  rect(c, x - 2, y - 30, 4, 32, '#5c4a38');
  rect(c, x - 8, y - 34, 16, 4, '#6d5941');
  rect(c, x - 6, y - 30, 12, 10, '#2d3630');
  rect(c, x - 4, y - 28, 8, 6, '#f0c36f');
  rect(c, x - 3, y - 27, 6, 3, '#f7df9d');
  rect(c, x - 7, y - 20, 14, 3, '#7b6447');
  rect(c, x - 4, y - 17, 8, 2, '#4e3f30');
}

export function drawAncientPillar(c: CanvasRenderingContext2D, x: number, y: number, height = 44): void {
  rect(c, x - 10, y + 4, 20, 4, 'rgba(20,34,26,.35)');
  rect(c, x - 8, y - height, 16, height, '#6e6f62');
  rect(c, x - 8, y - height, 4, height, '#828373');
  rect(c, x + 4, y - height, 4, height, '#55584f');
  rect(c, x - 11, y - height - 5, 22, 6, '#858574');
  rect(c, x - 11, y - 4, 22, 5, '#5b5d53');
  rect(c, x - 2, y - height + 8, 3, 9, '#4f5c4b');
  rect(c, x - 2, y - height + 22, 3, 6, '#4f5c4b');
}

export function drawBrokenWall(c: CanvasRenderingContext2D, x: number, y: number, length = 46): void {
  for (let block = 0; block < length; block += 12) {
    const h = 10 + (block % 24 === 0 ? 6 : 0);
    rect(c, x + block, y - h, 12, h, block % 24 === 0 ? '#707163' : '#626458');
    rect(c, x + block, y - h, 12, 3, '#838474');
    rect(c, x + block + 1, y - h + 5, 4, 2, '#4e6a45');
  }
  rect(c, x - 4, y, length + 8, 3, 'rgba(20,34,26,.35)');
}

export function drawWoodenBridge(c: CanvasRenderingContext2D, x: number, y: number, length = 64): void {
  rect(c, x - length / 2, y - 9, length, 4, '#4b3d2e');
  for (let plank = 0; plank < length; plank += 9) {
    rect(c, x - length / 2 + plank, y - 6, 8, 13, '#7b5c3d');
    rect(c, x - length / 2 + plank, y - 6, 8, 2, '#98754e');
  }
  rect(c, x - length / 2, y - 11, 4, 18, '#5b4632');
  rect(c, x + length / 2 - 4, y - 11, 4, 18, '#5b4632');
  rect(c, x - length / 2, y - 12, length, 2, '#6e5338');
}

export function drawOldCart(c: CanvasRenderingContext2D, x: number, y: number, flip = false): void {
  rect(c, x - 20, y - 2, 40, 4, 'rgba(20,34,26,.3)');
  rect(c, x - 16, y - 12, 32, 12, '#6a5138');
  rect(c, x - 14, y - 16, 28, 5, '#826644');
  rect(c, x - 12, y - 14, 3, 2, '#a08358');
  const wheel = (wx: number) => {
    ellipse(c, wx, y + 2, 6, 6, '#3e352b');
    ellipse(c, wx, y + 2, 4, 4, '#5c4a38');
    rect(c, wx - 1, y - 2, 2, 8, '#7c6448');
  };
  wheel(flip ? x + 11 : x - 11);
  wheel(flip ? x - 11 : x + 11);
  rect(c, flip ? x + 14 : x - 24, y - 8, 10, 3, '#7b5d3d');
}

export function drawWeatheredSign(c: CanvasRenderingContext2D, x: number, y: number, arrow: 'left' | 'right' = 'right'): void {
  rect(c, x - 2, y - 26, 4, 28, '#5b4632');
  rect(c, x - 14, y - 30, 28, 12, '#6d5940');
  rect(c, x - 13, y - 29, 26, 3, '#8b7350');
  rect(c, x - 8, y - 25, 13, 2, '#c5b184');
  if (arrow === 'right') poly(c, [[x + 12, y - 29], [x + 19, y - 24], [x + 12, y - 19]], '#8b7350');
  else poly(c, [[x - 12, y - 29], [x - 19, y - 24], [x - 12, y - 19]], '#8b7350');
  rect(c, x - 1, y + 2, 6, 2, '#3e3328');
}

export function drawTent(c: CanvasRenderingContext2D, x: number, y: number): void {
  rect(c, x - 27, y - 2, 54, 4, 'rgba(20,34,26,.32)');
  poly(c, [[x - 26, y], [x, y - 34], [x + 26, y]], '#7c6b52');
  poly(c, [[x - 20, y], [x, y - 28], [x + 4, y]], '#8e7c5e');
  poly(c, [[x + 4, y], [x, y - 28], [x + 20, y]], '#6b5b46');
  rect(c, x - 2, y - 20, 4, 20, '#3d342a');
  rect(c, x - 10, y - 22, 7, 3, '#b09a70');
  rect(c, x + 4, y - 16, 6, 2, '#b09a70');
  rect(c, x - 28, y - 2, 4, 3, '#5a4b3a');
  rect(c, x + 24, y - 2, 4, 3, '#5a4b3a');
}

export function drawReeds(c: CanvasRenderingContext2D, x: number, y: number, count = 7): void {
  for (let reed = 0; reed < count; reed++) {
    const rx = x + (reed * 11) % 58;
    const height = 12 + (reed % 4) * 5;
    rect(c, rx, y - height, 2, height, '#6c7d48');
    rect(c, rx - 1, y - height - 4, 4, 5, '#8b9a58');
    if (reed % 3 === 0) rect(c, rx + 2, y - height + 4, 3, 2, '#a9b36a');
  }
}

export function drawRoots(c: CanvasRenderingContext2D, x: number, y: number): void {
  for (let root = 0; root < 4; root++) {
    rect(c, x - 10 + root * 6, y, 3, 8 + root * 2, '#4f3f2f');
    rect(c, x - 12 + root * 7, y + 6 + root * 2, 5, 2, '#66513a');
  }
}

/* ------------------------------------------------------------------ */
/* Composed scenic sites                                               */
/* ------------------------------------------------------------------ */

function paintWillowPond(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['willow-pond']!;
  const cx = site.position.x, cy = site.position.y - 60;
  // A mossy bank, then layered water so the pond reads as still rather than flat.
  ellipse(c, cx, cy + 6, 98, 62, '#3c5742');
  ellipse(c, cx, cy + 4, 86, 50, '#365241');
  ellipse(c, cx, cy + 2, 76, 42, '#2d5660');
  ellipse(c, cx, cy, 70, 36, '#356b74');
  ellipse(c, cx - 6, cy - 4, 54, 26, '#3f7d85');
  ellipse(c, cx - 10, cy - 8, 34, 16, '#4f9197');
  rect(c, cx - 34, cy - 12, 20, 2, '#83b6b1');
  rect(c, cx + 8, cy + 6, 26, 2, '#6fa6a4');
  // Lily pads and a small stone lip.
  for (const [lx, ly] of [[cx - 38, cy + 8], [cx + 24, cy - 10], [cx + 10, cy + 18]] as const) {
    ellipse(c, lx, ly, 8, 4, '#4d7046');
    rect(c, lx, ly - 1, 4, 2, '#638a53');
    rect(c, lx - 1, ly - 3, 3, 2, '#dfb7c6');
  }
  for (let stone = 0; stone < 9; stone++) {
    const angle = stone / 9 * Math.PI * 2;
    rect(c, Math.round(cx + Math.cos(angle) * 88 - 3), Math.round(cy + Math.sin(angle) * 54 - 2), 7, 4, stone % 2 ? '#6f7264' : '#7e806f');
  }
  drawWillow(c, cx - 100, cy - 58, 1.05);
  drawWillow(c, cx + 70, cy - 62, .92);
  drawReeds(c, cx - 78, cy + 38, 8);
  drawReeds(c, cx + 34, cy + 34, 6);
  drawStoneBench(c, cx + 54, cy + 58, 'left');
  drawMossRock(c, cx - 62, cy + 48, .8);
  drawWildflowers(c, cx - 100, cy + 42, 64, '#d6c78f', 3);
  drawFallenLog(c, cx - 24, cy + 52, true, .8);
}

function paintMossyArch(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['mossy-arch']!;
  const x = site.position.x, y = site.position.y - 10;
  // Two weathered pillars and a fallen lintel. The gap stays walkable.
  for (const px of [x - 22, x + 52]) {
    rect(c, px - 9, y - 58, 18, 58, '#666b5f');
    rect(c, px - 9, y - 58, 5, 58, '#7d8172');
    rect(c, px + 4, y - 58, 5, 58, '#51564e');
    rect(c, px - 12, y - 64, 24, 7, '#858876');
    rect(c, px - 12, y - 4, 24, 5, '#565a51');
    rect(c, px - 5, y - 44, 4, 10, '#4b6346');
    rect(c, px + 2, y - 28, 3, 7, '#4b6346');
  }
  rect(c, x - 30, y - 66, 70, 8, '#7a7d6c');
  rect(c, x - 30, y - 66, 70, 3, '#90927f');
  rect(c, x + 38, y - 66, 20, 8, '#666b5f');
  rect(c, x + 52, y - 60, 14, 9, '#777a6a');
  // Rubble, roots and ferns reclaim the footing.
  drawBrokenWall(c, x - 74, y + 12, 52);
  drawFallenLog(c, x + 56, y + 16, false, .8);
  drawMossRock(c, x - 52, y + 22, .9);
  drawFern(c, x - 40, y + 18, 1, 1);
  drawFern(c, x + 30, y + 24, 1, 2);
  drawMushroomCluster(c, x - 68, y + 6, 1);
  drawWildflowers(c, x - 60, y + 30, 72, '#d29dbb', 7);
  drawRoots(c, x + 60, y + 24);
}

function paintStoneBridge(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['stone-bridge']!;
  const x = site.position.x, y = site.position.y;
  // A north-south stream passes beneath the east-west trail.
  rect(c, x - 54, y - 120, 108, 240, '#2f4b45');
  rect(c, x - 48, y - 120, 96, 240, '#356159');
  for (let ripple = 0; ripple < 9; ripple++) {
    rect(c, x - 40 + (ripple * 17) % 74, y - 110 + ripple * 24, 22, 2, '#5b8f84');
  }
  drawReeds(c, x - 58, y - 70, 5);
  drawReeds(c, x + 4, y + 88, 5);
  // Stone deck, parapets and the shadowed arch underneath.
  rect(c, x - 66, y - 22, 132, 44, '#6e6b5c');
  rect(c, x - 66, y - 22, 132, 6, '#8b8774');
  for (let block = 0; block < 132; block += 16) {
    rect(c, x - 66 + block, y - 16, 15, 32, block % 32 === 0 ? '#777464' : '#656254');
    rect(c, x - 66 + block, y - 16, 15, 2, '#908c79');
  }
  ellipse(c, x, y + 24, 34, 18, '#3b4c44');
  ellipse(c, x, y + 26, 26, 12, '#2c5b58');
  rect(c, x - 58, y - 34, 116, 12, '#7c7967');
  rect(c, x - 58, y - 34, 116, 4, '#96927d');
  rect(c, x - 58, y + 24, 116, 12, '#5e5b4f');
  rect(c, x - 58, y + 32, 116, 4, '#4a483f');
  // Moss and small flowers on the abutments.
  drawMossRock(c, x - 74, y + 36, .8);
  drawMossRock(c, x + 60, y - 42, .7);
  drawWildflowers(c, x - 88, y + 44, 52, '#d6c78f', 11);
  drawFern(c, x - 80, y - 38, 1, 1);
}

function paintPinkClearing(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['pink-clearing']!;
  const x = site.position.x, y = site.position.y - 34;
  ellipse(c, x, y + 6, 124, 76, '#385540');
  ellipse(c, x, y + 2, 108, 62, '#3d5f46');
  drawFloweringTree(c, x - 62, y - 28, 1.05);
  drawFloweringTree(c, x + 54, y - 34, .95, '#dda6bf');
  // Petal drifts: small pink flecks, never a solid carpet.
  for (let petal = 0; petal < 42; petal++) {
    const px = x - 96 + (petal * 37) % 192;
    const py = y - 22 + (petal * 23) % 92;
    rect(c, px, py, petal % 4 === 0 ? 2 : 1, 1, petal % 3 === 0 ? '#f0c5d3' : '#d99ab4');
  }
  drawStoneBench(c, x + 2, y + 14, 'down');
  drawMossRock(c, x - 88, y + 34, .8);
  drawFallenLog(c, x + 76, y + 42, true, .8);
  drawWildflowers(c, x - 90, y + 46, 92, '#e7b6c8', 5);
  drawWildflowers(c, x + 8, y + 50, 80, '#f2c982', 9);
  drawFern(c, x - 96, y - 6, 1, 2);
}

function paintAbandonedCamp(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['abandoned-camp']!;
  const x = site.position.x - 32, y = site.position.y + 18;
  ellipse(c, x, y + 4, 112, 60, '#3a4b3d');
  drawTent(c, x, y);
  // Cold fire ring: ash, blackened logs and no flame.
  const fx = x + 84, fy = y + 8;
  ellipse(c, fx, fy + 4, 24, 10, '#34372f');
  for (const [dx, dy] of [[-18, 0], [-12, -8], [-1, -11], [10, -8], [17, 0], [10, 9], [-1, 11], [-12, 8]] as const) {
    rect(c, fx + dx - 3, fy + dy - 2, 7, 5, '#7d7a68');
  }
  rect(c, fx - 12, fy, 24, 5, '#4f4233');
  rect(c, fx - 8, fy - 2, 16, 4, '#61513d');
  rect(c, fx - 3, fy + 1, 6, 3, '#8c8777');
  // Scattered supplies and an open ledger.
  drawOldCart(c, x + 70, y + 42, true);
  rect(c, x + 22, y + 20, 18, 13, '#6f583e');
  rect(c, x + 25, y + 23, 12, 7, '#8c6b48');
  rect(c, x + 40, y + 28, 12, 8, '#b9a77b');
  rect(c, x + 42, y + 30, 8, 1, '#6c5d44');
  rect(c, x + 42, y + 33, 6, 1, '#6c5d44');
  drawWeatheredSign(c, x - 40, y + 18, 'right');
  drawFallenLog(c, x + 4, y + 48, false, .8);
  drawMushroomCluster(c, x - 28, y + 34, 0);
  drawFern(c, x - 56, y + 30, 1, 1);
  drawWildflowers(c, x - 62, y + 52, 70, '#d6c78f', 13);
}

function paintAncientMonument(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['ancient-monument']!;
  const x = site.position.x, y = site.position.y + 24;
  // Stepped base and a tall weathered obelisk.
  rect(c, x - 44, y - 8, 88, 12, '#5d6157');
  rect(c, x - 36, y - 16, 72, 10, '#6b6e61');
  rect(c, x - 26, y - 24, 52, 10, '#777a6a');
  rect(c, x - 14, y - 110, 28, 88, '#707365');
  rect(c, x - 14, y - 110, 9, 88, '#858876');
  rect(c, x + 7, y - 110, 7, 88, '#575c52');
  poly(c, [[x - 16, y - 110], [x, y - 128], [x + 16, y - 110]], '#858876');
  rect(c, x - 4, y - 100, 8, 2, '#4e6550');
  rect(c, x - 3, y - 88, 6, 10, '#4e6550');
  rect(c, x - 2, y - 70, 4, 8, '#4e6550');
  rect(c, x - 8, y - 56, 16, 3, '#9a9b87');
  // Broken companions and a deliberate flower ring.
  drawAncientPillar(c, x - 70, y - 4, 34);
  drawAncientPillar(c, x + 68, y - 2, 26);
  drawBrokenWall(c, x - 96, y + 18, 44);
  drawMossRock(c, x - 42, y + 16, .8);
  drawWildflowers(c, x - 54, y + 22, 108, '#d29dbb', 17);
  drawWildflowers(c, x - 24, y + 30, 60, '#f2c982', 21);
  drawFern(c, x + 40, y + 22, 1, 2);
}

function paintRoadsideRest(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['roadside-rest']!;
  const x = site.position.x, y = site.position.y;
  ellipse(c, x, y + 4, 86, 42, '#3b4d3d');
  drawStoneBench(c, x - 10, y - 2, 'left');
  // Cairn and lantern frame the bench without blocking the trail.
  const cx = x - 78, cy = y - 26;
  for (let stone = 0; stone < 5; stone++) {
    rect(c, cx - 10 + stone * 2, cy - stone * 5, 18 - stone * 2, 5, stone % 2 ? '#74776a' : '#858776');
  }
  drawLantern(c, x + 46, y - 4);
  drawWeatheredSign(c, x + 8, y + 18, 'right');
  drawWildflowers(c, x - 52, y + 26, 76, '#e7b6a8', 19);
  drawMossRock(c, x + 26, y + 24, .7);
  drawFallenLog(c, x + 64, y + 18, false, .7);
}

function paintForestGarden(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['forest-garden']!;
  const x = site.position.x, y = site.position.y;
  ellipse(c, x, y + 2, 104, 64, '#36523e');
  // A tiny rill and a repaired wooden footbridge keep the garden story readable.
  rect(c, x - 78, y + 34, 156, 12, '#2f5049');
  rect(c, x - 76, y + 36, 152, 7, '#3d6a61');
  drawWoodenBridge(c, x, y + 40, 54);
  drawStoneBench(c, x - 52, y - 4, 'left');
  // Overgrown planters and a standing stone.
  for (const [px, py] of [[x + 22, y - 34], [x + 58, y - 12]] as const) {
    rect(c, px - 17, py, 34, 20, '#66685b');
    rect(c, px - 14, py - 4, 28, 7, '#4d5f42');
    rect(c, px - 8, py - 8, 6, 6, '#6f8b54');
    rect(c, px + 2, py - 10, 5, 7, '#7d995f');
  }
  drawAncientPillar(c, x + 72, y + 18, 30);
  drawFern(c, x - 78, y + 8, 1, 1);
  drawFern(c, x - 64, y + 20, 1, 2);
  drawFern(c, x + 34, y + 22, 1, 1);
  drawMossRock(c, x - 84, y - 20, .8);
  drawWildflowers(c, x - 66, y + 50, 100, '#d29dbb', 23);
  drawWildflowers(c, x + 2, y - 16, 66, '#f2c982', 27);
  drawMushroomCluster(c, x - 28, y + 24, 2);
}

function paintSurveyGlade(c: CanvasRenderingContext2D): void {
  const site = SCENIC_SITE_BY_ID['survey-glade']!;
  const x = site.position.x, y = site.position.y;
  // Concealed by trees, with only a survey marker and a small nest visible.
  ellipse(c, x, y + 2, 74, 46, '#35513c');
  rect(c, x - 8, y - 44, 16, 46, '#666a5e');
  rect(c, x - 8, y - 44, 5, 46, '#7d8172');
  rect(c, x - 12, y - 50, 24, 7, '#858876');
  rect(c, x - 4, y - 34, 8, 3, '#c5b184');
  rect(c, x - 4, y - 24, 6, 2, '#8d7d5d');
  rect(c, x + 18, y + 2, 18, 12, '#6f583e');
  rect(c, x + 21, y + 5, 12, 6, '#8c6b48');
  drawFallenLog(c, x - 52, y + 20, true, .8);
  drawFern(c, x - 42, y - 8, 1, 1);
  drawFern(c, x + 34, y + 18, 1, 2);
  drawMossRock(c, x - 62, y + 28, .8);
  drawWildflowers(c, x - 46, y + 30, 84, '#d29dbb', 29);
  drawWildflowers(c, x - 10, y + 36, 58, '#f2c982', 31);
  // A soft nest of moss where the companion rests.
  ellipse(c, x, y + 18, 18, 8, '#4b6548');
  ellipse(c, x, y + 17, 12, 5, '#5f7a55');
}

const PAINTERS: Record<string, (c: CanvasRenderingContext2D) => void> = {
  'willow-pond': paintWillowPond,
  'mossy-arch': paintMossyArch,
  'stone-bridge': paintStoneBridge,
  'pink-clearing': paintPinkClearing,
  'abandoned-camp': paintAbandonedCamp,
  'ancient-monument': paintAncientMonument,
  'roadside-rest': paintRoadsideRest,
  'forest-garden': paintForestGarden,
  'survey-glade': paintSurveyGlade,
};

/** Static composition pass, painted once into the world chunks. */
export function paintScenery(c: CanvasRenderingContext2D): void {
  for (const site of Object.values(SCENIC_SITE_BY_ID)) {
    PAINTERS[site.id]?.(c);
  }
}

/**
 * Restrained per-frame ambience. Every effect is culled to the viewport and
 * freezes under prefers-reduced-motion.
 */
export function paintSceneryAmbient(
  c: CanvasRenderingContext2D, time: number, reduced: boolean,
  camera: Position, width: number, height: number,
): void {
  const view = (x: number, y: number, pad = 120): boolean =>
    x > camera.x - pad && x < camera.x + width + pad && y > camera.y - pad && y < camera.y + height + pad;

  const willow = SCENIC_SITE_BY_ID['willow-pond']!;
  const wx = willow.position.x, wy = willow.position.y - 60;
  if (view(wx, wy, 160)) {
    // Three slow rings and a couple of drifting leaves.
    for (let ring = 0; ring < 3; ring++) {
      const phase = reduced ? 0.5 : (time / 2200 + ring / 3) % 1;
      const rx = 18 + phase * 54;
      const ry = 7 + phase * 22;
      c.strokeStyle = `rgba(150,205,198,${0.28 * (1 - phase)})`;
      c.lineWidth = 1; c.beginPath(); c.ellipse(wx - 8, wy - 2, rx, ry, 0, 0, Math.PI * 2); c.stroke();
    }
    if (!reduced) {
      for (let leaf = 0; leaf < 4; leaf++) {
        const drift = Math.round(Math.sin(time / 1300 + leaf * 1.7) * 8);
        const fall = Math.round((time / 34 + leaf * 37) % 58);
        rect(c, wx - 54 + leaf * 29 + drift, wy - 22 + fall, 2, 1, leaf % 2 ? '#9db46d' : '#c8d18d');
      }
    }
  }

  const bridge = SCENIC_SITE_BY_ID['stone-bridge']!;
  if (view(bridge.position.x, bridge.position.y, 160)) {
    const bx = bridge.position.x, by = bridge.position.y;
    for (let ripple = 0; ripple < 6; ripple++) {
      const phase = reduced ? 0.5 : (time / 900 + ripple / 6) % 1;
      const y = by - 100 + ripple * 40;
      c.fillStyle = `rgba(145,198,188,${0.22 * (1 - phase)})`;
      c.fillRect(bx - 38 + Math.round(phase * 20), y, 18, 2);
      c.fillRect(bx + 8 - Math.round(phase * 16), y + 12, 13, 1);
    }
    if (!reduced) {
      const glint = Math.floor(time / 420) % 2;
      rect(c, bx - 26 + glint * 9, by + 30, 5, 1, '#a7d4c9');
    }
  }

  const pink = SCENIC_SITE_BY_ID['pink-clearing']!;
  if (view(pink.position.x, pink.position.y, 160)) {
    if (!reduced) {
      for (let butterfly = 0; butterfly < 3; butterfly++) {
        const phase = time / 1500 + butterfly * 2.1;
        const bx = pink.position.x + Math.round(Math.cos(phase) * (34 + butterfly * 11));
        const by = pink.position.y - 46 + Math.round(Math.sin(phase * 1.3) * 18);
        const flap = Math.floor(time / 140 + butterfly) % 2;
        c.fillStyle = butterfly === 1 ? '#f2d28c' : '#e7b6d0';
        c.fillRect(bx, by, flap ? 3 : 2, 1);
        c.fillRect(bx - 2, by - 1, 2, 1);
        c.fillRect(bx + 3, by - 1, 2, 1);
      }
    }
    if (!reduced) {
      for (let petal = 0; petal < 5; petal++) {
        const drift = Math.round(Math.sin(time / 1600 + petal * 1.2) * 10);
        const fall = Math.round((time / 60 + petal * 23) % 42);
        rect(c, pink.position.x - 50 + petal * 22 + drift, pink.position.y - 58 + fall, 1, 1, '#f0c5d3');
      }
    }
  }

  const garden = SCENIC_SITE_BY_ID['forest-garden']!;
  if (view(garden.position.x, garden.position.y, 140)) {
    for (let fly = 0; fly < 5; fly++) {
      const phase = time / 1200 + fly * 1.9;
      const fx = garden.position.x - 50 + Math.round(Math.cos(phase) * (28 + fly * 7));
      const fy = garden.position.y - 28 + Math.round(Math.sin(phase * 1.4) * 16);
      const glow = reduced ? 0.45 : 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(time / 360 + fly));
      c.fillStyle = `rgba(240,216,138,${glow})`;
      c.fillRect(fx, fy, 2, 2);
    }
  }

  const rest = SCENIC_SITE_BY_ID['roadside-rest']!;
  if (view(rest.position.x, rest.position.y, 100)) {
    const flicker = reduced ? 0 : Math.round(Math.sin((time + rest.position.x * 5) / 520) * 2);
    const glow = c.createRadialGradient(rest.position.x + 46, rest.position.y - 28, 2, rest.position.x + 46, rest.position.y - 28, 26 + flicker);
    glow.addColorStop(0, '#f6d99a33'); glow.addColorStop(1, '#f0c36f00');
    c.fillStyle = glow; c.fillRect(rest.position.x + 12, rest.position.y - 62, 68, 68);
  }

  const glade = SCENIC_SITE_BY_ID['survey-glade']!;
  if (view(glade.position.x, glade.position.y, 120)) {
    for (let fly = 0; fly < 4; fly++) {
      const phase = time / 1400 + fly * 2.3;
      const fx = glade.position.x - 34 + Math.round(Math.cos(phase) * (22 + fly * 6));
      const fy = glade.position.y - 18 + Math.round(Math.sin(phase * 1.2) * 14);
      c.fillStyle = reduced ? 'rgba(240,216,138,.35)' : `rgba(240,216,138,${0.2 + 0.3 * (0.5 + 0.5 * Math.sin(time / 420 + fly))})`;
      c.fillRect(fx, fy, 2, 2);
    }
  }
}
