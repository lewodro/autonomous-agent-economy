import type { Position } from './model.js';

/**
 * A small, original AI-companion Easter egg. It is intentionally absent from
 * DISCOVERY_SITES, CITY_MAP_MARKERS and every tutorial list: players only find
 * it by following the concealed glade trail. It has no rewards or ownership.
 */
export const HIDDEN_COMPANION = {
  id: 'hidden-companion',
  name: 'Ember',
  position: { x: 3600, y: 2290 } as Position,
  radius: 54,
  label: 'A small warm shape',
  prompt: 'Look closer',
  lines: [
    'A palm-sized creature uncurls from the moss. Its body is terracotta orange, its ears are tiny leaves, and its eyes are two bright beads.',
    'It blinks once, bounces on its stubby feet, and tilts its head as if listening for a question you have not asked yet.',
    'It seems to be a little AI companion that wandered into Last Seat. It has no collar, no owner and nothing to trade. It simply enjoys the quiet glade.',
    'When you step back, it settles into the flowers and watches the trail.',
  ],
} as const;

/** Deterministic idle pose. Reduced motion freezes the bounce but keeps the blink. */
export function companionPose(time: number, reduced: boolean): { bob: number; blink: boolean; ear: number; tail: number } {
  const bob = reduced ? 0 : Math.round(Math.sin(time / 620) * 1.6);
  const blink = Math.floor(time / 1450) % 7 === 0;
  const ear = reduced ? 0 : Math.floor(time / 2200) % 2;
  const tail = reduced ? 0 : Math.round(Math.sin(time / 480));
  return { bob, blink, ear, tail };
}

const rect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void => {
  c.fillStyle = color; c.fillRect(x, y, w, h);
};

/**
 * Painted per frame so the blink, bounce and tail remain cheap. The body is
 * about 22x20 world pixels, readable at normal gameplay scale without a label.
 */
export function drawHiddenCompanion(c: CanvasRenderingContext2D, time: number, reduced: boolean): void {
  const { x, y } = HIDDEN_COMPANION.position;
  const { bob, blink, ear, tail } = companionPose(time, reduced);
  const bx = Math.round(x - 11), by = Math.round(y - 20 + bob);
  // Soft ground shadow keeps the creature grounded while it bobs.
  c.fillStyle = 'rgba(20,34,28,.38)';
  c.beginPath(); c.ellipse(x, y + 2, 13, 5, 0, 0, Math.PI * 2); c.fill();
  // Stubby feet.
  rect(c, bx + 3, by + 17, 5, 4, '#9a4f2e');
  rect(c, bx + 13, by + 17, 5, 4, '#9a4f2e');
  // Body and belly.
  rect(c, bx + 2, by + 7, 18, 12, '#c96a3e');
  rect(c, bx + 4, by + 4, 14, 12, '#d97a45');
  rect(c, bx + 6, by + 11, 10, 6, '#e7b58c');
  rect(c, bx + 4, by + 9, 3, 5, '#b75a34');
  // Leaf ears with a darker inner notch.
  rect(c, bx + 2, by + 1 + ear, 5, 6, '#8fa35d');
  rect(c, bx + 15, by + 1 - ear, 5, 6, '#8fa35d');
  rect(c, bx + 3, by + 2 + ear, 2, 3, '#b7c47c');
  rect(c, bx + 16, by + 2 - ear, 2, 3, '#b7c47c');
  // Face: cream muzzle, tiny eyes, warm cheek dots.
  rect(c, bx + 7, by + 8, 8, 5, '#f1d3ad');
  if (blink) {
    rect(c, bx + 7, by + 9, 2, 1, '#3c2b24');
    rect(c, bx + 12, by + 9, 2, 1, '#3c2b24');
  } else {
    rect(c, bx + 7, by + 8, 2, 2, '#3c2b24');
    rect(c, bx + 12, by + 8, 2, 2, '#3c2b24');
    rect(c, bx + 7, by + 8, 1, 1, '#f7e6c8');
    rect(c, bx + 12, by + 8, 1, 1, '#f7e6c8');
  }
  rect(c, bx + 9, by + 11, 3, 1, '#8d4c35');
  rect(c, bx + 5, by + 11, 1, 1, '#e79a6f');
  rect(c, bx + 15, by + 11, 1, 1, '#e79a6f');
  // Small curling tail.
  rect(c, bx + 19, by + 13 + tail, 3, 3, '#c96a3e');
  rect(c, bx + 21, by + 11 + tail, 2, 3, '#d97a45');
  // A single warm glint now and then, never a portal.
  if (!reduced && Math.floor(time / 900) % 5 === 0) {
    rect(c, bx + 19, by + 5, 2, 2, '#f6d99a');
  }
}
