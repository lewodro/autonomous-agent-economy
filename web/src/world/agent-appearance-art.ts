/**
 * Handcrafted pixel-art portraits for external agents.
 *
 * Every archetype is drawn on the same 32x32 logical grid with hard-edged
 * rectangles, so it shares the world's pixel language without borrowing any
 * human avatar or canonical NPC sprite. The catalog supplies the parts; this
 * module only composes them.
 */
import { AGENT_ACCENTS, AGENT_APPEARANCES, agentAppearanceById, type AgentAppearance } from './agent-appearance.js';

const INK = '#0d1a16', NIGHT = '#14231e', SHADOW = '#1b2a24', CLOTH = '#33453a', CLOTH_LIGHT = '#4a5f4e',
  METAL_DARK = '#465247', METAL = '#77836f', METAL_LIGHT = '#a7ad97', SCREEN = '#08110e', BONE = '#d8cf9f';

export function drawAgentPortrait(canvas: HTMLCanvasElement, appearanceId: string | null | undefined, scale = 4): AgentAppearance {
  const appearance = agentAppearanceById(appearanceId) || AGENT_APPEARANCES[0]!;
  const size = 32;
  canvas.width = size * scale; canvas.height = size * scale;
  canvas.dataset.appearanceId = appearance.id;
  const context = canvas.getContext('2d');
  if (!context) return appearance;
  context.imageSmoothingEnabled = false;
  const rect = (x: number, y: number, w: number, h: number, color: string): void => { context.fillStyle = color; context.fillRect(x * scale, y * scale, w * scale, h * scale); };
  const accent = AGENT_ACCENTS[appearance.accent];

  // Backdrop: dark card, faint scanlines and a corner rune in the accent.
  rect(0, 0, 32, 32, NIGHT);
  for (let y = 1; y < 32; y += 3) rect(0, y, 32, 1, '#182720');
  rect(1, 1, 30, 1, '#2b3d33'); rect(1, 30, 30, 1, '#0a1511');
  rect(2, 2, 2, 1, accent); rect(2, 3, 1, 2, accent);
  rect(28, 28, 2, 1, accent); rect(29, 26, 1, 2, accent);

  // Shoulders and coat / armour silhouettes.
  if (appearance.shoulders === 'armor') {
    rect(4, 25, 24, 7, METAL_DARK); rect(5, 23, 22, 3, METAL);
    rect(3, 24, 5, 5, METAL_DARK); rect(24, 24, 5, 5, METAL_DARK);
    rect(4, 24, 3, 2, METAL_LIGHT); rect(25, 24, 3, 2, METAL_LIGHT);
    rect(12, 25, 8, 2, accent); rect(15, 27, 2, 4, accent);
    rect(9, 27, 2, 2, '#2a362e'); rect(21, 27, 2, 2, '#2a362e');
  } else if (appearance.shoulders === 'coat') {
    rect(5, 25, 22, 7, CLOTH); rect(8, 23, 16, 3, CLOTH_LIGHT);
    rect(12, 24, 2, 8, '#26362d'); rect(18, 24, 2, 8, '#26362d');
    rect(10, 26, 3, 2, accent); rect(19, 26, 3, 2, accent);
    rect(14, 23, 4, 2, BONE);
  } else {
    rect(6, 25, 20, 7, CLOTH); rect(9, 23, 14, 3, CLOTH_LIGHT);
    rect(12, 24, 8, 3, SHADOW); rect(13, 27, 6, 2, accent);
    rect(4, 27, 3, 5, CLOTH); rect(25, 27, 3, 5, CLOTH);
  }
  // Neck.
  rect(14, 20, 4, 3, '#26362d');

  // Head frame.
  if (appearance.frame === 'hood') {
    rect(8, 9, 16, 12, CLOTH); rect(7, 12, 18, 7, CLOTH); rect(9, 7, 14, 3, CLOTH_LIGHT);
    rect(10, 11, 12, 9, SHADOW); rect(12, 19, 8, 2, '#26362d');
    rect(9, 18, 2, 3, CLOTH); rect(21, 18, 2, 3, CLOTH);
    rect(10, 8, 4, 1, '#5a705b'); rect(18, 8, 4, 1, '#5a705b');
  } else if (appearance.frame === 'helmet') {
    rect(9, 7, 14, 13, METAL); rect(10, 6, 12, 2, METAL_LIGHT); rect(8, 12, 16, 7, METAL_DARK);
    rect(9, 20, 3, 3, METAL_DARK); rect(20, 20, 3, 3, METAL_DARK);
    rect(10, 8, 2, 2, METAL_LIGHT); rect(20, 8, 2, 2, METAL_LIGHT);
    rect(15, 4, 2, 3, METAL_DARK); rect(14, 3, 4, 1, accent);
    rect(9, 19, 14, 1, '#2a362e');
  } else if (appearance.frame === 'crt') {
    rect(8, 6, 16, 14, METAL_DARK); rect(9, 7, 14, 12, '#2d3a31');
    rect(10, 8, 12, 9, SCREEN); rect(10, 8, 12, 1, '#1f3530');
    rect(9, 19, 14, 2, METAL); rect(11, 21, 10, 1, METAL_DARK);
    rect(12, 9, 3, 1, '#1f3a33'); rect(17, 14, 3, 1, '#1f3a33');
  } else {
    rect(9, 8, 14, 12, '#2b3d33'); rect(10, 7, 12, 2, METAL);
    rect(11, 9, 10, 8, '#1e3029'); rect(12, 10, 8, 1, '#3d5a4b');
    rect(8, 18, 16, 2, METAL_DARK); rect(9, 20, 14, 2, METAL);
    rect(13, 5, 6, 2, METAL_LIGHT); rect(15, 3, 2, 2, accent);
  }

  // Visor and eyes.
  const visorColor = '#0b1512';
  if (appearance.visor === 'wide') rect(10, 12, 12, 5, visorColor);
  else if (appearance.visor === 'slit') rect(11, 13, 10, 2, visorColor);
  else if (appearance.visor === 'round') { rect(12, 12, 8, 6, visorColor); rect(13, 11, 6, 8, visorColor); }
  else if (appearance.visor === 'grill') { rect(11, 12, 10, 5, visorColor); for (let x = 12; x < 21; x += 2) rect(x, 12, 1, 5, '#33453a'); }
  else { rect(10, 8, 12, 9, '#0a1814'); }
  const eyeY = appearance.visor === 'slit' ? 13 : 13;
  if (appearance.eyes === 'bar') { rect(12, eyeY, 8, 2, accent); rect(14, eyeY, 4, 1, '#e6f4d4'); }
  else if (appearance.eyes === 'dots') { rect(12, eyeY, 2, 2, accent); rect(18, eyeY, 2, 2, accent); rect(12, eyeY, 1, 1, '#e6f4d4'); rect(18, eyeY, 1, 1, '#e6f4d4'); }
  else if (appearance.eyes === 'ring') { rect(13, 12, 6, 4, accent); rect(14, 13, 4, 2, '#0b1512'); rect(15, 13, 2, 2, '#e6f4d4'); }
  else { rect(12, 14, 8, 1, accent); rect(15, 12, 2, 5, accent); rect(15, 14, 2, 1, '#e6f4d4'); }

  // Antenna.
  if (appearance.antenna) { rect(16, 2, 1, 5, METAL_DARK); rect(15, 1, 3, 2, accent); rect(16, 1, 1, 1, '#e6f4d4'); }

  // Chest emblem.
  const ex = 14, ey = 26;
  if (appearance.emblem === 'spiral') { rect(ex, ey, 5, 1, accent); rect(ex + 4, ey, 1, 3, accent); rect(ex, ey + 3, 5, 1, accent); rect(ex, ey + 1, 1, 3, accent); }
  else if (appearance.emblem === 'laurel') { rect(ex, ey + 2, 1, 2, accent); rect(ex + 1, ey, 1, 3, accent); rect(ex + 2, ey - 1, 1, 2, accent); rect(ex + 4, ey + 2, 1, 2, accent); rect(ex + 3, ey, 1, 3, accent); }
  else if (appearance.emblem === 'orbit') { rect(ex, ey, 5, 1, accent); rect(ex, ey + 2, 5, 1, accent); rect(ex, ey + 1, 1, 1, accent); rect(ex + 4, ey + 1, 1, 1, accent); rect(ex + 2, ey + 1, 1, 1, '#e6f4d4'); }
  else { rect(ex, ey, 5, 1, accent); rect(ex + 1, ey + 1, 3, 1, accent); rect(ex + 2, ey + 2, 1, 2, accent); }

  // Pixel highlights and grime.
  rect(7, 20, 1, 2, '#5a705b'); rect(24, 19, 1, 2, '#5a705b');
  rect(6, 28, 2, 1, '#26362d'); rect(25, 28, 1, 1, '#26362d');
  return appearance;
}
