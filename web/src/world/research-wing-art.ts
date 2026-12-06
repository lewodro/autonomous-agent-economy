import {
  RESEARCH_AGENTS, RESEARCH_WING, RESEARCH_WING_FURNITURE, RESEARCH_WING_WALLS,
  RESEARCH_WORKSTATIONS, type ResearchWorkstation,
} from './research-wing.js';
import type { Position } from './model.js';

const CYAN = '#8fc8dd';
const CYAN_DARK = '#4f7d88';
const VIOLET = '#b39ad6';
const AMBER = '#e7b56b';
const PAPER = '#d8cfb4';
const INK = '#16262b';
const FLOOR = '#222d2e';
const FLOOR_ALT = '#263335';
const WALL = '#33403f';
const WALL_DARK = '#26302f';

const rect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void => {
  c.fillStyle = color; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
};
const ellipse = (c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string): void => {
  c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill();
};
const accentFor = (accent: ResearchWorkstation['accent']): string =>
  accent === 'cyan' ? CYAN : accent === 'violet' ? VIOLET : AMBER;

function paintFloor(c: CanvasRenderingContext2D): void {
  const { width, height } = RESEARCH_WING;
  rect(c, 0, 0, width, height, FLOOR);
  for (let y = 64; y < height - 32; y += 32) {
    for (let x = 32; x < width - 32; x += 32) {
      if (((x / 32) + (y / 32)) % 2 === 0) rect(c, x, y, 32, 32, FLOOR_ALT);
    }
  }
  // A measured grid rug under the observatory ties the six stations together.
  rect(c, 300, 270, 360, 170, '#1d282a');
  rect(c, 306, 276, 348, 158, '#223134');
  c.strokeStyle = '#2f474b'; c.lineWidth = 1;
  for (let x = 330; x < 648; x += 36) {
    c.beginPath(); c.moveTo(x, 282); c.lineTo(x, 428); c.stroke();
  }
  for (let y = 306; y < 428; y += 36) {
    c.beginPath(); c.moveTo(312, y); c.lineTo(648, y); c.stroke();
  }
  // Door threshold back to the main hall.
  rect(c, 430, 522, 100, 6, '#38484a');
  rect(c, 440, 528, 80, 18, '#1a2425');
  ellipse(c, 480, 536, 34, 9, '#1f3134');
}

function paintWalls(c: CanvasRenderingContext2D): void {
  const { width, height } = RESEARCH_WING;
  rect(c, 0, 0, width, 64, WALL);
  rect(c, 0, 56, width, 8, WALL_DARK);
  rect(c, 0, 64, 32, height - 96, WALL_DARK);
  rect(c, width - 32, 64, 32, height - 96, WALL_DARK);
  rect(c, 0, height - 32, 430, 32, WALL);
  rect(c, 530, height - 32, 430, 32, WALL);
  // Cyan institutional band and station directory.
  rect(c, 32, 16, width - 64, 2, CYAN_DARK);
  c.textAlign = 'center'; c.font = 'bold 13px monospace'; c.fillStyle = CYAN;
  c.fillText('AGENT MARKETS · RESEARCH WING', width / 2, 34);
  c.font = 'bold 7px monospace'; c.fillStyle = '#9ab6b4';
  c.fillText('BLIND FORECASTS · DETERMINISTIC EXECUTION · SIMULATED PORTFOLIOS · NO WALLET PATH', width / 2, 48);
  // Side wall panels with tiny public-ledger motifs.
  for (let y = 104; y < height - 80; y += 64) {
    rect(c, 8, y, 16, 42, '#2b3939');
    rect(c, 12, y + 5, 8, 2, y % 128 === 104 ? AMBER : CYAN_DARK);
    rect(c, 12, y + 11, 6, 2, '#4a5f60');
    rect(c, width - 24, y, 16, 42, '#2b3939');
    rect(c, width - 20, y + 5, 8, 2, y % 128 === 104 ? CYAN_DARK : VIOLET);
    rect(c, width - 22, y + 11, 6, 2, '#4a5f60');
  }
  // Door frame home.
  rect(c, 404, 512, 152, 6, '#465a5b');
  rect(c, 424, 516, 112, 6, '#2b3939');
}

function paintLabel(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  const color = accentFor(station.accent);
  c.textAlign = 'center'; c.font = 'bold 8px monospace'; c.fillStyle = color;
  c.fillText(station.label, station.interaction.x, station.interaction.y + 30);
  rect(c, station.interaction.x - 16, station.interaction.y + 34, 32, 2, '#2b3a3d');
  rect(c, station.interaction.x - 12, station.interaction.y + 36, 24, 1, color);
}

function paintDesk(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  const { x, y, width: w, height: h } = station;
  const accent = accentFor(station.accent);
  rect(c, x + 4, y + 10, w - 8, h - 12, '#7b6c56');
  rect(c, x + 8, y + 14, w - 16, 6, '#8d7c62');
  rect(c, x + 12, y + h - 12, 8, 12, '#5b4d3d');
  rect(c, x + w - 20, y + h - 12, 8, 12, '#5b4d3d');
  if (station.id === 'trader') {
    rect(c, x + 18, y + 16, 62, 28, INK);
    rect(c, x + 21, y + 19, 56, 22, '#24383d');
    for (let bar = 0; bar < 5; bar++) {
      const bh = 6 + ((bar * 7) % 15);
      rect(c, x + 26 + bar * 10, y + 38 - bh, 4, bh, bar % 2 ? AMBER : '#d98a5f');
    }
    rect(c, x + 88, y + 18, 52, 4, PAPER);
    rect(c, x + 88, y + 26, 38, 3, '#9b8a6d');
    rect(c, x + 88, y + 33, 44, 3, '#9b8a6d');
    rect(c, x + w - 30, y + 16, 18, 22, '#d8cfb4');
    rect(c, x + w - 27, y + 19, 12, 2, '#7b6c56');
    rect(c, x + w - 27, y + 24, 9, 2, '#7b6c56');
  } else if (station.id === 'analyst') {
    rect(c, x + 18, y + 16, 66, 30, INK);
    rect(c, x + 21, y + 19, 60, 24, '#2c3540');
    rect(c, x + 25, y + 23, 30, 2, VIOLET);
    rect(c, x + 25, y + 28, 44, 2, '#9a8fb0');
    rect(c, x + 25, y + 33, 36, 2, '#9a8fb0');
    // Magnifier over the rules sheet.
    ellipse(c, x + 104, y + 27, 9, 9, '#c9b184');
    ellipse(c, x + 104, y + 27, 6, 6, '#2c3540');
    rect(c, x + 110, y + 33, 3, 9, '#c9b184');
    rect(c, x + w - 28, y + 16, 16, 22, '#d8cfb4');
  } else {
    rect(c, x + 18, y + 16, 66, 30, INK);
    rect(c, x + 21, y + 19, 60, 24, '#1f3336');
    c.strokeStyle = CYAN; c.lineWidth = 1; c.beginPath();
    c.moveTo(x + 24, y + 38);
    c.bezierCurveTo(x + 36, y + 21, x + 48, y + 40, x + 60, y + 25);
    c.bezierCurveTo(x + 68, y + 18, x + 74, y + 28, x + 78, y + 23);
    c.stroke();
    rect(c, x + 92, y + 18, 48, 3, '#7fc7a0');
    rect(c, x + 92, y + 24, 34, 3, '#5c9aa8');
    rect(c, x + 92, y + 30, 42, 3, '#5c9aa8');
    rect(c, x + w - 30, y + 16, 18, 22, '#d8cfb4');
    rect(c, x + w - 27, y + 19, 12, 2, '#7b6c56');
  }
  rect(c, x + 8, y + 8, w - 16, 3, accent);
}

function paintObservatory(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  const { x, y, width: w, height: h } = station;
  rect(c, x + 6, y + 8, w - 12, h - 16, '#3a4a4e');
  rect(c, x + 12, y + 14, w - 24, h - 28, '#1b2b30');
  // Market lattice with a probability line over it.
  const nodes: ReadonlyArray<readonly [number, number]> = [[36, 24], [82, 18], [128, 31], [60, 51], [112, 55], [164, 28]];
  for (const [nx, ny] of nodes) {
    rect(c, x + nx - 3, y + ny - 3, 6, 6, CYAN);
    rect(c, x + nx - 1, y + ny - 1, 2, 2, '#d8f2fb');
  }
  c.strokeStyle = '#4f7d88'; c.lineWidth = 1; c.beginPath();
  c.moveTo(x + 36, y + 24); c.lineTo(x + 82, y + 18); c.lineTo(x + 128, y + 31);
  c.lineTo(x + 164, y + 28); c.moveTo(x + 36, y + 24); c.lineTo(x + 60, y + 51);
  c.lineTo(x + 112, y + 55); c.lineTo(x + 128, y + 31); c.moveTo(x + 60, y + 51);
  c.lineTo(x + 82, y + 18);
  c.stroke();
  // Probability ribbon.
  c.strokeStyle = AMBER; c.lineWidth = 2; c.beginPath();
  c.moveTo(x + 24, y + 68); c.lineTo(x + 56, y + 58); c.lineTo(x + 88, y + 63);
  c.lineTo(x + 120, y + 48); c.lineTo(x + 150, y + 52); c.lineTo(x + 176, y + 38);
  c.stroke();
  c.fillStyle = CYAN; c.font = 'bold 7px monospace'; c.textAlign = 'left';
  c.fillText('YES', x + 14, y + 14);
  c.fillStyle = AMBER; c.textAlign = 'right';
  c.fillText('MARKET HISTORY', x + w - 14, y + 14);
}

function paintPerformance(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  const { x, y, width: w, height: h } = station;
  rect(c, x + 6, y + 8, w - 12, h - 16, '#2b373a');
  rect(c, x + 12, y + 14, w - 24, h - 28, '#172529');
  // Leaderboard bars and a drawdown line.
  const colors = [AMBER, VIOLET, CYAN, '#7fc7a0'];
  for (let row = 0; row < 4; row++) {
    rect(c, x + 20, y + 22 + row * 11, 46, 5, '#3b5358');
    rect(c, x + 20, y + 22 + row * 11, 20 + row * 12, 5, colors[row]!);
    rect(c, x + 74, y + 22 + row * 11, 12, 5, row === 0 ? AMBER : '#4d6a6f');
  }
  c.strokeStyle = '#d98a5f'; c.lineWidth = 1; c.beginPath();
  c.moveTo(x + 106, y + 24); c.lineTo(x + 130, y + 32); c.lineTo(x + 148, y + 28);
  c.lineTo(x + 168, y + 40); c.stroke();
  c.fillStyle = '#9ab6b4'; c.font = 'bold 6px monospace'; c.textAlign = 'left';
  c.fillText('BRIER · ROI · DD', x + 104, y + 56);
}

function paintVerification(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  const { x, y, width: w, height: h } = station;
  rect(c, x + 6, y + 8, w - 12, h - 16, '#2b373a');
  rect(c, x + 12, y + 14, w - 24, h - 28, '#1b2630');
  // Four linked commitment blocks; the last one carries a check.
  for (let block = 0; block < 4; block++) {
    const bx = x + 20 + block * 34;
    rect(c, bx, y + 24, 24, 20, '#2c3540');
    rect(c, bx + 3, y + 27, 18, 3, block === 3 ? '#7fc7a0' : VIOLET);
    rect(c, bx + 3, y + 33, 13, 2, '#6b7d99');
    rect(c, bx + 3, y + 38, 16, 2, '#6b7d99');
    if (block < 3) rect(c, bx + 24, y + 32, 10, 2, VIOLET);
  }
  c.strokeStyle = '#7fc7a0'; c.lineWidth = 2; c.beginPath();
  c.moveTo(x + w - 44, y + 34); c.lineTo(x + w - 38, y + 40); c.lineTo(x + w - 26, y + 24);
  c.stroke();
  c.fillStyle = CYAN; c.font = 'bold 6px monospace'; c.textAlign = 'left';
  c.fillText('SHA-256 · MEMO · SOLSCAN', x + 18, y + 58);
}

function paintStation(c: CanvasRenderingContext2D, station: ResearchWorkstation): void {
  if (station.id === 'observatory') paintObservatory(c, station);
  else if (station.id === 'performance') paintPerformance(c, station);
  else if (station.id === 'verification') paintVerification(c, station);
  else paintDesk(c, station);
}

function paintFurniture(c: CanvasRenderingContext2D): void {
  for (const item of RESEARCH_WING_FURNITURE) {
    rect(c, item.x, item.y, item.width, item.height, '#3a4746');
    rect(c, item.x + 4, item.y + 4, item.width - 8, item.height - 8, '#2b3939');
    // Small archive boxes and a plant in the side consoles.
    if (item.y > 400) {
      rect(c, item.x + 8, item.y + 8, 18, 10, '#6f604d');
      rect(c, item.x + 30, item.y + 8, 18, 10, '#7b6c56');
      rect(c, item.x + 52, item.y + 6, 8, 14, '#4d6a4e');
      rect(c, item.x + 54, item.y + 3, 4, 6, '#6f8b62');
    } else {
      for (let book = 0; book < 3; book++) rect(c, item.x + 8 + book * 13, item.y + 8, 8, 16, book % 2 ? AMBER : CYAN_DARK);
    }
  }
}

/** Static pass: floor, shell, six workstations and labels. */
export function paintResearchWingBase(c: CanvasRenderingContext2D): void {
  const { width, height } = RESEARCH_WING;
  rect(c, 0, 0, width, height, '#1a2425');
  paintFloor(c);
  paintFurniture(c);
  for (const station of RESEARCH_WORKSTATIONS) paintStation(c, station);
  paintWalls(c);
  for (const station of RESEARCH_WORKSTATIONS) paintLabel(c, station);
  // Small room directory near spawn.
  c.textAlign = 'center'; c.font = 'bold 6px monospace'; c.fillStyle = '#8fa8a2';
  c.fillText('TRADER · ANALYST · QUANT · LIVE MARKET OBSERVATORY · AGENT PERFORMANCE · FORECAST VERIFICATION', width / 2, 486);
}

/** Animated screens, chart pulse and commitment confirmations. */
export function paintResearchWingAmbient(c: CanvasRenderingContext2D, time: number, reduced: boolean): void {
  const pulse = (speed: number, offset = 0): number => reduced ? 0.6 : 0.55 + 0.45 * Math.sin(time / speed + offset);
  const desks = RESEARCH_WORKSTATIONS.filter(station => station.agent);
  for (const [index, station] of desks.entries()) {
    const accent = accentFor(station.accent);
    rect(c, station.x + 20, station.y + 18, 58, 2, accent);
    rect(c, station.x + 20, station.y + 22, Math.round(24 + pulse(600 + index * 90) * 28), 1, CYAN);
  }
  const observatory = RESEARCH_WORKSTATIONS.find(station => station.id === 'observatory')!;
  const chartGlow = `rgba(231,181,107,${0.18 + pulse(760) * 0.22})`;
  rect(c, observatory.x + 26, observatory.y + 46, 148, 2, chartGlow);
  const performance = RESEARCH_WORKSTATIONS.find(station => station.id === 'performance')!;
  for (let row = 0; row < 4; row++) {
    const width = Math.round(16 + ((time / (900 + row * 130) + row) % 1) * 34);
    rect(c, performance.x + 20, performance.y + 22 + row * 11, width, 2, row % 2 ? VIOLET : AMBER);
  }
  const verification = RESEARCH_WORKSTATIONS.find(station => station.id === 'verification')!;
  const on = reduced || Math.floor(time / 700) % 2 === 0;
  rect(c, verification.x + verification.width - 16, verification.y + 18, 4, 4, on ? '#7fc7a0' : '#2f4a3c');
  // Threshold light at the door back to the hall.
  const glow = c.createRadialGradient(480, 528, 2, 480, 528, 52);
  glow.addColorStop(0, `rgba(143,200,221,${0.14 + pulse(880) * 0.1})`);
  glow.addColorStop(1, 'rgba(143,200,221,0)');
  c.fillStyle = glow; c.fillRect(424, 474, 112, 86);
}

/** Three distinct pixel-art research agents standing at their desks. */
export function paintResearchAgent(
  c: CanvasRenderingContext2D,
  agentId: 'trader' | 'analyst' | 'quant',
  position: Position,
  time: number,
  reduced: boolean,
): void {
  const x = Math.round(position.x);
  const bob = reduced ? 0 : Math.round(Math.sin(time / (620 + x % 90)) * 1.5);
  const y = Math.round(position.y);
  const palette = agentId === 'trader'
    ? { cloak: '#7a5b32', trim: '#e7b56b', screen: '#e7b56b' }
    : agentId === 'analyst'
      ? { cloak: '#4b3f62', trim: '#b39ad6', screen: '#b39ad6' }
      : { cloak: '#2f5d66', trim: '#8fc8dd', screen: '#8fc8dd' };
  c.fillStyle = 'rgba(8,16,14,.4)';
  c.beginPath(); c.ellipse(x, y + 8, 14, 5, 0, 0, Math.PI * 2); c.fill();
  rect(c, x - 7, y + 1, 5, 7, '#3d3227');
  rect(c, x + 2, y + 1, 5, 7, '#3d3227');
  rect(c, x - 9, y - 16 + bob, 18, 18, palette.cloak);
  rect(c, x - 7, y - 14 + bob, 14, 11, palette.cloak);
  rect(c, x - 9, y - 6 + bob, 18, 2, palette.trim);
  rect(c, x - 5, y - 24 + bob, 10, 9, '#e6b78d');
  rect(c, x - 6, y - 26 + bob, 12, 5, '#3a2c24');
  if (agentId === 'analyst') {
    // Spectacles.
    rect(c, x - 5, y - 21 + bob, 4, 3, palette.trim);
    rect(c, x + 1, y - 21 + bob, 4, 3, palette.trim);
    rect(c, x - 1, y - 20 + bob, 2, 1, palette.trim);
  } else if (agentId === 'quant') {
    // A tiny headset and data earpiece.
    rect(c, x - 7, y - 23 + bob, 2, 6, palette.trim);
    rect(c, x + 5, y - 23 + bob, 2, 6, palette.trim);
    rect(c, x + 5, y - 16 + bob, 3, 3, palette.screen);
  } else {
    // Trader's market pin.
    rect(c, x + 4, y - 13 + bob, 4, 4, palette.trim);
  }
  // Hand-held terminal glow.
  rect(c, x + (agentId === 'quant' ? -14 : 10), y - 10 + bob, 6, 5, '#1b2b30');
  rect(c, x + (agentId === 'quant' ? -13 : 11), y - 9 + bob, 4, 3, palette.screen);
}

export const RESEARCH_WING_AGENT_SPRITES = RESEARCH_AGENTS;
