/**
 * Original 12×12 pixel art for non-item trophies. Item-backed trophies reuse
 * the shared equipment icons so the case stays consistent with the bazaar,
 * item HUD and cave satchel.
 */
import { ITEM_ICON_IDS, itemIconCanvas } from './equipment-art.js';

const PALETTE: Record<string, string | null> = {
  '.': null,
  o: '#151a24', d: '#2b3346', s: '#75839a', S: '#c8d6e6',
  c: '#63c6dd', C: '#d9fbff', g: '#d7b675', G: '#f4e6bb',
  v: '#8a6fb0', V: '#cbb3ea', r: '#b5353f', w: '#7a5230',
};

const ICONS: Record<string, readonly string[]> = {
  mountain: [
    '............', '.....d......', '....dsd.....', '...dSSSd....',
    '...dSssd....', '..dSSssSd...', '..dSssssSd..', '.dSSssssSSd.',
    '.dSsssssssd.', 'dSSssssssSSd', 'dSssssssssSd', 'dddddddddddd',
  ],
  gate: [
    'dddddddddddd', 'dssssssssssd', 'dsdddddddsSd', 'dsd......dSd',
    'dsd......dSd', 'dsd..dd..dSd', 'dsd..dd..dSd', 'dsd......dSd',
    'dsd......dSd', 'dsdddddddsSd', 'dssssssssSSd', 'dddddddddddd',
  ],
  ruin: [
    '............', '..d....d....', '.dsd..dsd...', '.dSd..dSd...',
    '.dSd..dSd.d.', '.dSd..dSd.dd', '.dSd..dSd.d.', '.dSd..dSd.d.',
    'ddSddddSdddd', 'dSSSSSSSSSSd', 'dSssssssssSd', 'dddddddddddd',
  ],
  shrine: [
    'dddddddddddd', 'dSSSSSSSSSSd', 'dSddddddddSd', '...dSdSd....',
    '...dSdSd....', 'dddddddddddd', '...dSdSd....', '...dSdSd....',
    '...dSdSd....', '...dSdSd....', '..dSSdSSd...', '..ddddddd...',
  ],
  compass: [
    '.....dd.....', '....dSSd....', '...dSccSd...', '..dScCCcSd..',
    '.dScCCCCcSd.', 'dScCCddCCcSd', 'dScCCddCCcSd', '.dScCCCCcSd.',
    '..dScCCcSd..', '...dSccSd...', '....dSSd....', '.....dd.....',
  ],
  campfire: [
    '............', '......c.....', '.....cCc....', '....cCCc....',
    '...cCCCCc...', '..cCCggCCc..', '..cCggggCc..', '...cggggc...',
    '..gggggggg..', '.gwwwwwwwwg.', '.gwwwwwwwwg.', '..gggggggg..',
  ],
  chest: [
    '............', '..dddddddd..', '.dSSSSSSSSd.', '.dSddddddSd.',
    '.dSd....dSd.', 'dddddddddddd', 'dSggggggggSd', 'dSgGGGGGGgSd',
    'dSgGddddGgSd', 'dSgGGGGGGgSd', 'dSggggggggSd', 'dddddddddddd',
  ],
  brazier: [
    '............', '.....g......', '....gGg.....', '...gGGGg....',
    '..gGGGGGg...', '..gGgggGg...', '.dddSSSddd..', '.dSSSSSSSd..',
    '.dSsssssSd..', '..dSsssSd...', '...ddSdd....', '....ddd.....',
  ],
  crown: [
    '............', '..d..d..d...', '.dSd.d.dSd..', '.dSd.d.dSd..',
    '.dSSdSdSSd..', '.dSSSSSSSd..', '.dSgSgSgSd..', '.dSSSSSSSd..',
    '..dSSSSSd...', '...dSSSd....', '....ddd.....', '............',
  ],
};

export const TROPHY_ICON_IDS: readonly string[] = Object.freeze(Object.keys(ICONS).map(id => `trophy:${id}`));

/** Throws during build if a hand-written trophy sprite drifts off the grid. */
export function verifyTrophyIcons(): boolean {
  for (const [id, rows] of Object.entries(ICONS)) {
    if (rows.length !== 12 || rows.some(row => row.length !== 12)) throw new Error(`Invalid trophy icon: ${id}`);
    for (const row of rows) for (const key of row) if (!(key in PALETTE)) throw new Error(`Unknown trophy pixel in ${id}`);
  }
  return true;
}

export function drawTrophyIcon(context: CanvasRenderingContext2D, icon: string, scale = 3, originX = 0, originY = 0): void {
  const id = icon.startsWith('trophy:') ? icon.slice('trophy:'.length) : icon;
  const rows = ICONS[id];
  if (!rows) return;
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y]!;
    for (let x = 0; x < row.length; x += 1) {
      const color = PALETTE[row[x]!];
      if (!color) continue;
      context.fillStyle = color;
      context.fillRect(originX + x * scale, originY + y * scale, scale, scale);
    }
  }
}

/** Returns a 12×12-grid canvas for either a shared item icon or a trophy icon. */
export function trophyCanvas(icon: string, scale = 3): HTMLCanvasElement {
  if (ITEM_ICON_IDS.includes(icon)) return itemIconCanvas(icon, scale);
  const canvas = document.createElement('canvas');
  canvas.width = 12 * scale; canvas.height = 12 * scale;
  const context = canvas.getContext('2d');
  if (context) drawTrophyIcon(context, icon, scale);
  canvas.className = 'trophy-icon';
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}
