import {
  BLOCKCHAIN_BRIEFING_SIGN, BLOCKCHAIN_EXHIBITS, BLOCKCHAIN_HOUSE, BLOCKCHAIN_HOUSE_BENCHES,
  BLOCKCHAIN_HOUSE_DOOR, BLOCKCHAIN_HOUSE_GARDENS, BLOCKCHAIN_HOUSE_LAMPS, BLOCKCHAIN_INTERIOR,
  BLOCKCHAIN_INTERIOR_EXHIBITS, BLOCKCHAIN_INTERIOR_WALLS, BLOCKCHAIN_RESEARCH_DOOR,
} from './blockchain-house.js';
import type { Position } from './model.js';

const rect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void => {
  c.fillStyle = color; c.fillRect(x, y, w, h);
};
const ellipse = (c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string): void => {
  c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill();
};

/**
 * The house is a stone institution, not a generic brown house: a bank-like
 * central hall with engineering wings, cyan glazing and a slate roof. Every
 * shape is painted inside the authored collision footprint so the exterior art
 * and the walkable geometry cannot drift apart.
 */
export function paintBlockchainHouse(c: CanvasRenderingContext2D): void {
  const { x, y, width, height } = BLOCKCHAIN_HOUSE;
  const right = x + width, bottom = y + height;
  const centre = x + width / 2;
  const rect = (px: number, py: number, pw: number, ph: number, color: string): void => {
    c.fillStyle = color; c.fillRect(px, py, pw, ph);
  };
  // Ground shadow and a shallow raised plinth.
  rect(x + 10, y + height, width - 4, 14, 'rgba(16,30,26,.34)');
  rect(x - 8, bottom - 12, width + 16, 14, '#5f5a4c');
  rect(x - 4, bottom - 16, width + 8, 10, '#726b58');

  // Stone body, with alternating ashlar courses.
  rect(x, y + 58, width, height - 58, '#7b7767');
  rect(x + 8, y + 66, width - 16, height - 70, '#85816f');
  for (let course = y + 72; course < bottom - 18; course += 14) {
    const tone = (course / 14) % 3 < 1 ? '#777362' : '#8b8774';
    for (let block = x + 10 + ((course / 14) % 2) * 12; block < right - 10; block += 26) {
      rect(block, course, Math.min(24, right - 10 - block), 2, tone);
      rect(block, course, 1, 10, '#6d695a');
    }
  }
  // Corner quoins and a darker base.
  for (let quoin = 0; quoin < 8; quoin++) {
    rect(x + 2, bottom - 26 - quoin * 12, 12, 10, quoin % 2 ? '#8f8b78' : '#767262');
    rect(right - 14, bottom - 26 - quoin * 12, 12, 10, quoin % 2 ? '#8f8b78' : '#767262');
  }
  rect(x, bottom - 8, width, 8, '#5f5b4d');

  // Stepped slate roof and central pediment.
  rect(x - 6, y + 42, width + 12, 20, '#333d42');
  rect(x + 8, y + 26, width - 16, 18, '#3b464b');
  rect(x + 34, y + 12, width - 68, 16, '#444f53');
  rect(x + 74, y + 2, width - 148, 12, '#4c575a');
  for (let slate = x + 4; slate < right - 4; slate += 16) {
    rect(slate, y + 44, 14, 2, '#59656a');
    rect(slate + 3, y + 28, 11, 2, '#606c70');
    rect(slate + 7, y + 14, 9, 2, '#697579');
  }
  // Cyan glazed ridge ties the institution to the network exhibits inside.
  rect(x + 52, y + 6, width - 104, 3, '#8fc8dd');
  rect(centre - 8, y - 10, 16, 14, '#3b464b');
  rect(centre - 3, y - 18, 6, 10, '#8fc8dd');
  rect(centre - 1, y - 24, 2, 8, '#d8f2fb');

  // Two engineering wings project slightly, each with a tall window bay.
  for (const wing of [{ x: x + 18, width: 58 }, { x: right - 76, width: 58 }]) {
    rect(wing.x - 4, y + 54, wing.width + 8, 26, '#3b464b');
    rect(wing.x, y + 60, wing.width, 18, '#465156');
    for (let pane = 0; pane < 3; pane++) {
      rect(wing.x + 6 + pane * 17, y + 63, 12, 11, '#8fc8dd');
      rect(wing.x + 6 + pane * 17, y + 63, 12, 2, '#c9eef8');
      rect(wing.x + 12 + pane * 17, y + 63, 2, 11, '#38515a');
    }
  }

  // Central entrance bay: two arched windows and a recessed double door.
  rect(centre - 66, y + 76, 132, 96, '#6d695a');
  for (const wx of [centre - 48, centre + 24]) {
    rect(wx, y + 86, 24, 54, '#2b3b42');
    rect(wx + 3, y + 89, 18, 48, '#8fc8dd');
    rect(wx + 3, y + 89, 18, 3, '#d8f2fb');
    rect(wx + 11, y + 89, 2, 48, '#3d5b64');
    rect(wx - 2, y + 82, 28, 6, '#94907c');
    rect(wx - 2, y + 140, 28, 5, '#5b584c');
    // Warm desk lamp visible through the glass.
    rect(wx + 5, y + 124, 6, 4, '#f0c36f');
  }
  // Recessed stone pilasters give the entrance a bank-like load-bearing depth;
  // they sit inside the existing solid building footprint.
  rect(centre - 72, y + 73, 144, 7, '#a19b86');
  rect(centre - 69, y + 80, 138, 3, '#514f44');
  for (const px of [centre - 66, centre + 56]) {
    rect(px + 3, y + 82, 12, 89, '#565549');
    rect(px, y + 82, 12, 89, '#9b9682');
    rect(px + 2, y + 86, 2, 78, '#b2aa91');
    rect(px + 7, y + 86, 2, 78, '#777262');
    rect(px - 3, y + 79, 18, 7, '#aaa38d');
    rect(px - 4, y + 169, 20, 7, '#6e6a59');
  }
  rect(centre - 24, y + 132, 48, 4, '#5b584c');
  rect(centre - 20, y + 136, 40, 4, '#94907c');
  rect(centre - 16, y + 140, 32, 36, '#26353a');
  rect(centre - 13, y + 143, 26, 33, '#3d5b64');
  rect(centre - 2, y + 143, 4, 33, '#8fc8dd');
  rect(centre - 13, y + 158, 26, 2, '#8fc8dd');
  rect(centre - 20, y + 174, 40, 4, '#a5a18b');
  rect(centre - 26, y + 178, 52, 4, '#8b8774');
  rect(centre - 32, y + 182, 64, 4, '#726e5d');

  // Sign plaque and two cyan banners.
  rect(centre - 68, y + 52, 136, 18, '#22343b');
  rect(centre - 64, y + 55, 128, 12, '#2c444d');
  c.textAlign = 'center';
  c.font = 'bold 9px monospace';
  c.fillStyle = '#c9eef8';
  c.fillText('BLOCKCHAIN HOUSE', centre, y + 64);
  for (const bx of [x + 34, right - 50]) {
    rect(bx, y + 92, 16, 62, '#29454d');
    rect(bx + 2, y + 94, 12, 58, '#8fc8dd');
    rect(bx + 6, y + 100, 4, 24, '#d8f2fb');
    rect(bx + 3, y + 146, 10, 4, '#29454d');
  }

  // Engineering details: a small roof vent, aerial and cable run.
  rect(right - 52, y - 16, 10, 18, '#3b464b');
  rect(right - 50, y - 24, 6, 10, '#6b777a');
  rect(right - 48, y - 30, 2, 8, '#8fc8dd');
  for (let cable = 0; cable < 5; cable++) rect(x + 96 + cable * 13, y + 36, 2, 8, '#2b3538');

  // The forecourt mosaic eases the eye from stone steps to the gravel spur.
  const doorX = BLOCKCHAIN_HOUSE_DOOR.x;
  rect(doorX - 58, bottom + 4, 116, 22, '#807763');
  rect(doorX - 48, bottom + 8, 96, 14, '#8d836d');
  ellipse(c, doorX, bottom + 26, 46, 14, '#8a806b');
  ellipse(c, doorX, bottom + 26, 36, 10, '#948a73');
  ellipse(c, doorX, bottom + 26, 24, 6, '#7e7561');
  rect(doorX - 4, bottom + 23, 8, 6, '#8fc8dd');
  for (let step = 0; step < 3; step++) {
    rect(doorX - 38 + step * 6, bottom + 34 + step * 6, 76 - step * 12, 5, step % 2 ? '#7b7260' : '#8d836d');
    rect(doorX - 36 + step * 6, bottom + 34 + step * 6, 72 - step * 12, 1, '#b0a58c');
  }

  // Planted beds and benches frame the approach without narrowing it.
  for (const bed of BLOCKCHAIN_HOUSE_GARDENS) {
    rect(bed.x - 2, bed.y - 2, bed.width + 4, bed.height + 4, '#5d5a4a');
    rect(bed.x, bed.y, bed.width, bed.height, '#3c583f');
    for (let plant = 0; plant < 9; plant++) {
      const px = bed.x + 4 + (plant * 17) % (bed.width - 8);
      const py = bed.y + 5 + (plant * 11) % (bed.height - 10);
      rect(px, py + 2, 2, 4, '#5d7d4d');
      rect(px - 2, py, 5, 3, plant % 3 === 0 ? '#d29dbb' : plant % 3 === 1 ? '#f2c982' : '#dce4a0');
    }
    rect(bed.x - 2, bed.y - 2, bed.width + 4, 2, '#8d836d');
  }
  for (const bench of BLOCKCHAIN_HOUSE_BENCHES) {
    rect(bench.x - 15, bench.y - 4, 30, 8, '#7b7a6d');
    rect(bench.x - 15, bench.y - 6, 30, 4, '#929181');
    rect(bench.x - 12, bench.y + 4, 4, 6, '#5e5d53');
    rect(bench.x + 8, bench.y + 4, 4, 6, '#5e5d53');
    if (bench.facing === 'left') {
      rect(bench.x - 14, bench.y - 9, 4, 6, '#8a8979');
      rect(bench.x + 10, bench.y - 9, 4, 6, '#8a8979');
    }
  }
  for (const lamp of BLOCKCHAIN_HOUSE_LAMPS) {
    rect(lamp.x - 2, lamp.y - 30, 4, 32, '#5c4a38');
    rect(lamp.x - 8, lamp.y - 34, 16, 4, '#6d5941');
    rect(lamp.x - 6, lamp.y - 30, 12, 10, '#2d3630');
    rect(lamp.x - 4, lamp.y - 28, 8, 6, '#f0c36f');
    rect(lamp.x - 3, lamp.y - 27, 6, 3, '#f7df9d');
    rect(lamp.x - 7, lamp.y - 20, 14, 3, '#7b6447');
  }
  // A small directory stone tells visitors the door is an exhibit entrance.
  rect(doorX + 82, bottom + 18, 26, 30, '#6c6a5b');
  rect(doorX + 84, bottom + 20, 22, 24, '#7c7967');
  rect(doorX + 88, bottom + 24, 14, 2, '#c9eef8');
  rect(doorX + 88, bottom + 29, 10, 2, '#a8b8a0');
  rect(doorX + 88, bottom + 34, 12, 2, '#a8b8a0');
}

/** Warm interior light leaking through the windows, plus lantern pools. */
export function paintBlockchainHouseAmbient(
  c: CanvasRenderingContext2D, time: number, reduced: boolean,
  camera: Position, width: number, height: number,
): void {
  const { x, y, width: w, height: h } = BLOCKCHAIN_HOUSE;
  const centre = x + w / 2;
  const view = (px: number, py: number, pad = 130): boolean =>
    px > camera.x - pad && px < camera.x + width + pad && py > camera.y - pad && py < camera.y + height + pad;
  if (!view(centre, y + h / 2)) return;
  const pulse = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(time / 900);
  // Two tall windows and the transom above the door share a soft cyan wash.
  for (const wx of [centre - 48, centre + 24]) {
    const glow = c.createRadialGradient(wx + 12, y + 116, 2, wx + 12, y + 116, 34);
    glow.addColorStop(0, `rgba(143,200,221,${0.12 + pulse * 0.08})`);
    glow.addColorStop(1, 'rgba(143,200,221,0)');
    c.fillStyle = glow; c.fillRect(wx - 22, y + 82, 68, 68);
  }
  const doorGlow = c.createRadialGradient(centre, y + 160, 3, centre, y + 160, 46);
  doorGlow.addColorStop(0, `rgba(240,195,111,${0.1 + pulse * 0.06})`);
  doorGlow.addColorStop(1, 'rgba(240,195,111,0)');
  c.fillStyle = doorGlow; c.fillRect(centre - 50, y + 112, 100, 96);
  // Lantern pools.
  for (const lamp of BLOCKCHAIN_HOUSE_LAMPS) {
    const flicker = reduced ? 0 : Math.round(Math.sin((time + lamp.x * 5) / 520) * 2);
    const glow = c.createRadialGradient(lamp.x, lamp.y - 28, 2, lamp.x, lamp.y - 28, 28 + flicker);
    glow.addColorStop(0, '#f6d99a38'); glow.addColorStop(0.6, '#f0c36f16'); glow.addColorStop(1, '#f0c36f00');
    c.fillStyle = glow; c.fillRect(lamp.x - 34, lamp.y - 62, 68, 68);
  }
  // The roof aerial answers the network terminal with a tiny steady blink.
  if (!reduced && Math.floor(time / 1100) % 2 === 0) rect(c, x + w - 49, y - 31, 4, 4, '#d8f2fb');
}

/* ------------------------------------------------------------------ */
/* Interior                                                            */
/* ------------------------------------------------------------------ */

const FLOOR_TONES = ['#6c6556', '#736b5b', '#675f51', '#7a7261'];
const WALL_DARK = '#252f31';
const WALL_MID = '#334044';
const WALL_LIGHT = '#455457';
const CYAN = '#8fc8dd';
const AMBER = '#e7b56b';
const VIOLET = '#b39ad6';

function paintInteriorFloor(c: CanvasRenderingContext2D): void {
  const { width, height, tile } = BLOCKCHAIN_INTERIOR;
  rect(c, 0, 0, width, height, '#4c473d');
  for (let row = 0; row < Math.ceil(height / tile); row++) {
    const offset = row % 2 ? tile / 2 : 0;
    for (let col = -1; col < Math.ceil(width / tile) + 1; col++) {
      const x = col * tile + offset, y = row * tile;
      const tone = FLOOR_TONES[(row * 7 + col * 3 + 99) % FLOOR_TONES.length]!;
      rect(c, x + 1, y + 1, tile - 2, tile - 2, tone);
      rect(c, x + 1, y + 1, tile - 2, 1, '#847b68');
      if ((row * 5 + col) % 9 === 0) rect(c, x + 6, y + 9, 9, 2, '#5b5549');
    }
  }
  // Cyan inlay lines guide the eye from the door to the observatory.
  const centre = width / 2;
  rect(c, centre - 3, 380, 6, 100, '#3f5d64');
  rect(c, centre - 1, 380, 2, 100, CYAN);
  rect(c, 300, 328, width - 600, 2, '#3f5d64');
  rect(c, 300, 330, width - 600, 1, CYAN);
  // A reception rug and a low seating edge.
  rect(c, 92, 392, 196, 58, '#5a4f46');
  rect(c, 98, 396, 184, 50, '#735f50');
  rect(c, 104, 402, 172, 38, '#7f6a58');
  for (let stripe = 0; stripe < 6; stripe++) rect(c, 110 + stripe * 28, 406, 12, 30, '#8f7a64');
}

function paintInteriorWalls(c: CanvasRenderingContext2D): void {
  // Outer wall mass, then paneling and a cyan service strip.
  for (const wall of BLOCKCHAIN_INTERIOR_WALLS) {
    rect(c, wall.x, wall.y, wall.width, wall.height, WALL_DARK);
    rect(c, wall.x, wall.y, wall.width, 4, WALL_MID);
    rect(c, wall.x, wall.y + wall.height - 3, wall.width, 3, '#172022');
  }
  // The north wall gets architectural treatment rather than a flat block.
  rect(c, 0, 0, 832, 64, WALL_DARK);
  rect(c, 0, 54, 832, 10, '#1b2527');
  for (let panel = 16; panel < 816; panel += 48) {
    rect(c, panel, 12, 40, 34, WALL_MID);
    rect(c, panel + 3, 15, 34, 28, WALL_LIGHT);
    rect(c, panel + 3, 15, 34, 2, '#5b6d70');
    rect(c, panel + 16, 20, 8, 18, '#2d3a3d');
  }
  rect(c, 0, 8, 832, 3, CYAN);
  rect(c, 0, 48, 832, 2, '#3b4b4e');
  // A central institution plaque and two sconces.
  rect(c, 352, 18, 128, 24, '#1c282b');
  rect(c, 355, 21, 122, 18, '#2a3a3e');
  c.textAlign = 'center'; c.font = 'bold 9px monospace'; c.fillStyle = CYAN;
  c.fillText('BLOCKCHAIN HOUSE', 416, 33);
  for (const sx of [150, 682]) {
    rect(c, sx - 4, 30, 8, 10, '#7a633f');
    rect(c, sx - 2, 32, 4, 6, '#f2d28c');
  }
  // Bottom wall door gap is framed as a lit threshold, not a hole.
  rect(c, 384, 462, 64, 18, '#2a373a');
  rect(c, 392, 466, 48, 14, '#3d5b64');
  rect(c, 400, 470, 32, 10, '#8fc8dd');
  rect(c, 406, 472, 20, 6, '#d8f2fb');
  // The connected research-wing door on the east wall. This is an interior
  // door, not a sixth exhibit, so the five-exhibit contract is unchanged.
  const doorY = BLOCKCHAIN_RESEARCH_DOOR.y;
  rect(c, 788, doorY - 26, 12, 52, '#2a373a');
  rect(c, 791, doorY - 22, 8, 44, '#3d5b64');
  rect(c, 794, doorY - 18, 4, 36, CYAN);
  rect(c, 795, doorY - 12, 2, 12, '#d8f2fb');
  rect(c, 776, doorY - 34, 24, 7, '#1c282b');
  c.font = 'bold 4px monospace'; c.fillStyle = CYAN; c.textAlign = 'center';
  c.fillText('RESEARCH', 788, doorY - 29);
}

function paintStation(
  c: CanvasRenderingContext2D, wall: { x: number; y: number; width: number; height: number },
  kind: 'desk' | 'terminal' | 'table' | 'vault' | 'rack' | 'machine' | 'bench' | 'cabinet' | 'reception',
): void {
  const { x, y, width: w, height: h } = wall;
  // Shared plinth shadow and body.
  rect(c, x + 3, y + h, w, 5, 'rgba(12,20,20,.35)');
  const body = kind === 'vault' ? '#4b5354' : kind === 'rack' ? '#2c3538' : kind === 'bench' ? '#5a4a39' : '#5c574a';
  const top = kind === 'vault' ? '#6a7172' : kind === 'rack' ? '#3a4549' : '#716a58';
  rect(c, x, y, w, h, body);
  rect(c, x, y, w, Math.min(9, h), top);
  rect(c, x, y + h - 4, w, 4, '#262d2d');
  switch (kind) {
    case 'reception':
      rect(c, x + 8, y + 8, w - 16, h - 16, '#6f604d');
      rect(c, x + 14, y + 12, 46, 18, '#2b3a3d');
      rect(c, x + 17, y + 15, 40, 12, '#8fc8dd');
      rect(c, x + 60, y + 14, 60, 4, '#c9eef8');
      rect(c, x + 60, y + 22, 44, 3, '#8fa8a2');
      rect(c, x + w - 54, y + 12, 34, 20, '#7f6a52');
      rect(c, x + w - 48, y + 16, 22, 12, '#c9b184');
      break;
    case 'terminal':
      rect(c, x + 10, y + 10, w - 20, h - 20, '#2b373a');
      rect(c, x + 16, y + 14, w - 32, h - 28, '#16262b');
      rect(c, x + 20, y + 18, w - 40, 8, '#3f6f78');
      rect(c, x + 20, y + 30, w - 52, 3, '#8fc8dd');
      rect(c, x + 20, y + 36, w - 64, 3, '#5c9aa8');
      break;
    case 'desk':
      rect(c, x + 6, y + 10, w - 12, h - 20, '#7b6c56');
      rect(c, x + 12, y + 14, 42, 16, '#2b3a3d');
      rect(c, x + 15, y + 17, 36, 10, '#8fc8dd');
      rect(c, x + 62, y + 16, 52, 3, '#c9b184');
      rect(c, x + 62, y + 23, 38, 3, '#9b8a6d');
      rect(c, x + w - 42, y + 12, 26, 20, '#d8cfb4');
      rect(c, x + w - 38, y + 16, 18, 2, '#7b6c56');
      rect(c, x + w - 38, y + 21, 14, 2, '#7b6c56');
      break;
    case 'table':
      rect(c, x + 8, y + 8, w - 16, h - 16, '#3a4a4e');
      rect(c, x + 14, y + 14, w - 28, h - 28, '#223238');
      // Static node lattice; ambient pass animates the packets.
      for (const [nx, ny] of [[34, 24], [80, 18], [126, 30], [58, 50], [110, 54]] as const) {
        rect(c, x + nx - 3, y + ny - 3, 6, 6, '#8fc8dd');
        rect(c, x + nx - 1, y + ny - 1, 2, 2, '#d8f2fb');
      }
      c.strokeStyle = '#4f7d88'; c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 34, y + 24); c.lineTo(x + 80, y + 18); c.lineTo(x + 126, y + 30);
      c.moveTo(x + 34, y + 24); c.lineTo(x + 58, y + 50); c.lineTo(x + 110, y + 54);
      c.lineTo(x + 126, y + 30); c.moveTo(x + 58, y + 50); c.lineTo(x + 80, y + 18);
      c.stroke();
      break;
    case 'vault':
      rect(c, x + 10, y + 14, w - 20, h - 24, '#5d6566');
      rect(c, x + 16, y + 20, w - 32, h - 36, '#3e4748');
      ellipse(c, x + w / 2, y + h / 2, 15, 15, '#8a9090');
      ellipse(c, x + w / 2, y + h / 2, 10, 10, '#5d6566');
      rect(c, x + w / 2 - 2, y + h / 2 - 8, 4, 16, '#b8c0bd');
      rect(c, x + w / 2 - 8, y + h / 2 - 2, 16, 4, '#b8c0bd');
      rect(c, x + 8, y + 10, 6, 6, CYAN);
      break;
    case 'rack':
      for (let unit = 0; unit < 5; unit++) {
        rect(c, x + 8, y + 10 + unit * 22, w - 16, 18, '#222c2f');
        rect(c, x + 12, y + 14 + unit * 22, 16, 3, '#4d6a6f');
        rect(c, x + 12, y + 19 + unit * 22, 24, 2, '#3b5358');
        rect(c, x + w - 22, y + 14 + unit * 22, 5, 4, unit % 2 ? '#7fc7a0' : '#8fc8dd');
        rect(c, x + w - 14, y + 14 + unit * 22, 4, 4, AMBER);
      }
      break;
    case 'machine':
      rect(c, x + 8, y + 10, w - 16, h - 20, '#4a4f48');
      ellipse(c, x + w / 2, y + h / 2, 17, 24, '#343b38');
      ellipse(c, x + w / 2, y + h / 2, 11, 17, '#59645c');
      rect(c, x + w / 2 - 2, y + 14, 4, h - 28, '#7d8a7b');
      rect(c, x + 10, y + 12, 5, 5, AMBER);
      break;
    case 'bench':
      rect(c, x + 6, y + 8, w - 12, h - 16, '#6f5b43');
      for (let tool = 0; tool < 5; tool++) {
        rect(c, x + 14 + tool * 27, y + 12, 4, 18, tool % 2 ? '#8fc8dd' : '#b7a37c');
        rect(c, x + 11 + tool * 27, y + 12, 10, 4, '#4d4a41');
      }
      rect(c, x + w - 44, y + 12, 28, 16, '#2b3a3d');
      rect(c, x + w - 40, y + 15, 20, 9, '#8fc8dd');
      break;
    case 'cabinet':
      rect(c, x + 8, y + 8, w - 16, h - 16, '#5c574a');
      for (let drawer = 0; drawer < 2; drawer++) {
        rect(c, x + 14, y + 12 + drawer * 14, w - 28, 10, '#6f6a59');
        rect(c, x + w / 2 - 5, y + 15 + drawer * 14, 10, 3, '#b7a37c');
      }
      break;
  }
}

function stationFor(wall: { x: number; y: number; width: number; height: number }): Parameters<typeof paintStation>[2] {
  if (wall.y === 360 && wall.x === 90) return 'reception';
  if (wall.y === 112 && wall.x === 96) return 'terminal';
  if (wall.y === 240) return 'table';
  if (wall.y === 250) return 'vault';
  if (wall.y === 360 && wall.x === 500) return 'bench';
  if (wall.y === 96) return 'rack';
  if (wall.y === 200) return 'machine';
  if (wall.y === 400) return 'cabinet';
  return 'desk';
}

/**
 * Small, quiet details that make the hall read as a working research
 * institution: a briefing lectern, an A-frame for the annex, a noticeboard,
 * a clock, desk clutter and a plant by the door.
 */
function paintInteriorDetails(c: CanvasRenderingContext2D): void {
  // Briefing lectern, placed on open floor left of the observatory.
  const { x: lx, y: ly } = BLOCKCHAIN_BRIEFING_SIGN;
  rect(c, lx - 20, ly + 6, 40, 5, 'rgba(12,20,20,.3)');
  rect(c, lx - 16, ly - 16, 32, 18, '#5a4a39');
  rect(c, lx - 13, ly - 14, 26, 12, '#6f5b43');
  rect(c, lx - 11, ly - 13, 22, 8, '#2b3a3d');
  rect(c, lx - 9, ly - 11, 18, 4, '#8fc8dd');
  rect(c, lx - 10, ly + 2, 4, 8, '#4a3d2f');
  rect(c, lx + 6, ly + 2, 4, 8, '#4a3d2f');
  c.fillStyle = '#d8f2fb'; c.font = 'bold 4px monospace'; c.textAlign = 'center';
  c.fillText('BRIEFING', lx, ly + 20);

  // A-frame sign pointing at the connected research wing.
  rect(c, 738, 410, 32, 4, 'rgba(12,20,20,.3)');
  rect(c, 742, 388, 24, 20, '#e8ddb8');
  rect(c, 744, 390, 20, 16, '#f0e6c4');
  rect(c, 742, 388, 24, 3, '#c9b184');
  c.fillStyle = '#2b3a3d'; c.font = 'bold 4px monospace'; c.textAlign = 'center';
  c.fillText('AGENT', 754, 397); c.fillText('MARKETS', 754, 403);

  // Noticeboard and clock on the north wall.
  rect(c, 232, 16, 84, 30, '#3b2f24');
  rect(c, 236, 20, 76, 22, '#c9b184');
  for (let paper = 0; paper < 5; paper++) {
    const px = 240 + (paper % 3) * 24, py = 23 + Math.floor(paper / 3) * 9;
    rect(c, px, py, 18, 7, paper % 2 ? '#f0e6c4' : '#e2d6b2');
    rect(c, px + 2, py + 2, 12, 1, '#9b8a6d');
  }
  ellipse(c, 566, 30, 10, 10, '#2a373a');
  ellipse(c, 566, 30, 7, 7, '#e8ddb8');
  rect(c, 565, 24, 2, 6, '#2b3a3d');
  rect(c, 566, 29, 5, 2, '#2b3a3d');

  // Desk clutter on the research desk: a mug and a neat paper stack.
  rect(c, 672, 120, 8, 8, '#8fc8dd');
  rect(c, 680, 122, 3, 4, '#8fc8dd');
  rect(c, 674, 120, 4, 1, '#d8f2fb');
  rect(c, 618, 130, 22, 10, '#d8cfb4');
  rect(c, 620, 132, 18, 1, '#9b8a6d');
  rect(c, 620, 135, 14, 1, '#9b8a6d');

  // A potted plant just inside the entrance.
  rect(c, 462, 452, 14, 10, '#5a4a39');
  rect(c, 464, 454, 10, 7, '#6f5b43');
  rect(c, 466, 442, 6, 12, '#3f7358');
  rect(c, 461, 446, 5, 8, '#4f8a63');
  rect(c, 473, 444, 5, 10, '#4f8a63');
  rect(c, 464, 440, 4, 6, '#5d9c70');
}

/** Static interior pass: floor, walls, stations and labels. */
export function paintBlockchainInteriorBase(c: CanvasRenderingContext2D): void {
  const { width, height } = BLOCKCHAIN_INTERIOR;
  rect(c, 0, 0, width, height, '#1a2425');
  paintInteriorFloor(c);
  for (const wall of BLOCKCHAIN_INTERIOR_WALLS) {
    // The outer shell is painted by paintInteriorWalls; only furniture here.
    if (wall.width >= 800 || wall.height >= 440) continue;
    paintStation(c, wall, stationFor(wall));
  }
  paintInteriorWalls(c);
  // Small labels make each station legible without cluttering the floor.
  c.textAlign = 'center'; c.font = 'bold 7px monospace';
  for (const exhibit of BLOCKCHAIN_INTERIOR_EXHIBITS) {
    c.fillStyle = exhibit.accent === 'cyan' ? CYAN : exhibit.accent === 'violet' ? VIOLET : AMBER;
    c.fillText(exhibit.label, exhibit.position.x, exhibit.position.y - 34);
    rect(c, exhibit.position.x - 10, exhibit.position.y + 2, 20, 2, '#2b3a3d');
    rect(c, exhibit.position.x - 8, exhibit.position.y + 4, 16, 1, exhibit.accent === 'cyan' ? CYAN : exhibit.accent === 'violet' ? VIOLET : AMBER);
  }
  // A low directory board near the entrance repeats the exhibit hall.
  rect(c, 520, 438, 172, 30, '#2b373a');
  rect(c, 524, 442, 164, 22, '#3d4d50');
  c.fillStyle = CYAN; c.font = 'bold 6px monospace';
  c.fillText('EXHIBITS · READ ONLY · NO TRANSACTIONS', 606, 452);
  c.fillStyle = '#c9b184';
  c.fillText('NETWORK · AGENTS · MARKETS · OBSERVATORY · TREASURY', 606, 460);
  paintInteriorDetails(c);
}

/** Animated interior details: server lights, packets, sconces and screens. */
export function paintBlockchainInteriorAmbient(c: CanvasRenderingContext2D, time: number, reduced: boolean): void {
  const pulse = (speed: number, offset = 0): number => reduced ? 0.5 : 0.5 + 0.5 * Math.sin(time / speed + offset);
  // Server rack LEDs.
  const rack = BLOCKCHAIN_INTERIOR_WALLS.find(wall => wall.x === 700 && wall.y === 96)!;
  for (let unit = 0; unit < 5; unit++) {
    const on = reduced ? unit % 2 === 0 : Math.floor(time / (240 + unit * 70) + unit) % 2 === 0;
    rect(c, rack.x + rack.width - 22, rack.y + 14 + unit * 22, 5, 4, on ? '#8fc8dd' : '#2f4a4f');
    rect(c, rack.x + rack.width - 14, rack.y + 14 + unit * 22, 4, 4,
      reduced ? AMBER : Math.floor(time / 380 + unit * 0.7) % 3 === 0 ? AMBER : '#54452e');
    if (!reduced && Math.floor(time / 520 + unit) % 4 === 0) {
      rect(c, rack.x + 13, rack.y + 18 + unit * 22, 18, 1, '#7fc7a0');
    }
  }
  // Network observatory: packets travel the static lattice.
  const table = BLOCKCHAIN_INTERIOR_WALLS.find(wall => wall.y === 240)!;
  const nodes: ReadonlyArray<readonly [number, number]> = [[34, 24], [80, 18], [126, 30], [58, 50], [110, 54]];
  const edges: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 2], [0, 3], [3, 4], [4, 2], [3, 1]];
  for (let packet = 0; packet < 4; packet++) {
    const edge = edges[(packet + Math.floor(reduced ? 0 : time / 900)) % edges.length]!;
    const a = nodes[edge[0]]!, b = nodes[edge[1]]!;
    const phase = reduced ? (packet + 1) / 5 : (time / 700 + packet / 4) % 1;
    const px = table.x + a[0] + (b[0] - a[0]) * phase;
    const py = table.y + a[1] + (b[1] - a[1]) * phase;
    rect(c, Math.round(px), Math.round(py), 3, 3, packet % 2 ? '#d8f2fb' : CYAN);
  }
  // Terminal screens breathe a little cyan.
  const terminal = BLOCKCHAIN_INTERIOR_WALLS.find(wall => wall.x === 96 && wall.y === 112)!;
  rect(c, terminal.x + 20, terminal.y + 18, terminal.width - 40, 8,
    `rgba(143,200,221,${0.28 + pulse(700) * 0.22})`);
  const research = BLOCKCHAIN_INTERIOR_WALLS.find(wall => wall.x === 560 && wall.y === 112)!;
  rect(c, research.x + 15, research.y + 17, 36, 10,
    `rgba(143,200,221,${0.22 + pulse(900, 1) * 0.2})`);
  // Wall sconces and the entrance threshold.
  for (const sx of [150, 682]) {
    const glow = c.createRadialGradient(sx, 34, 1, sx, 34, 20);
    glow.addColorStop(0, `rgba(242,210,140,${0.24 + pulse(560, sx) * 0.16})`);
    glow.addColorStop(1, 'rgba(242,210,140,0)');
    c.fillStyle = glow; c.fillRect(sx - 22, 12, 44, 44);
  }
  const threshold = c.createRadialGradient(416, 470, 2, 416, 470, 44);
  threshold.addColorStop(0, `rgba(143,200,221,${0.16 + pulse(820) * 0.1})`);
  threshold.addColorStop(1, 'rgba(143,200,221,0)');
  c.fillStyle = threshold; c.fillRect(368, 426, 96, 86);
  // Vault dial catches the light once in a while.
  if (!reduced && Math.floor(time / 1200) % 3 === 0) rect(c, 740, 300, 4, 4, '#d8f2fb');
  // The research-wing door breathes cyan so visitors notice the annex is real.
  rect(c, 794, BLOCKCHAIN_RESEARCH_DOOR.y - 16, 4, 32,
    `rgba(143,200,221,${0.3 + pulse(820) * 0.3})`);
}

/** Exported for the interior page's legend, which stays read-only. */
export const BLOCKCHAIN_INTERIOR_LEGEND: ReadonlyArray<{ id: string; label: string; accent: string }> =
  BLOCKCHAIN_INTERIOR_EXHIBITS.map(exhibit => ({
    id: exhibit.id,
    label: exhibit.label,
    accent: exhibit.accent === 'cyan' ? CYAN : exhibit.accent === 'violet' ? VIOLET : AMBER,
  }));

/** Keeps the exhibit labels and their data in one place for the page. */
export function blockchainExhibitMeta(): ReadonlyArray<{ id: string; label: string; accent: string }> {
  return BLOCKCHAIN_EXHIBITS.map(exhibit => ({
    id: exhibit.id, label: exhibit.label,
    accent: exhibit.accent === 'cyan' ? CYAN : exhibit.accent === 'violet' ? VIOLET : AMBER,
  }));
}
