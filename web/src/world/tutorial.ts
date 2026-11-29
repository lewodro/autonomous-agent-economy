/**
 * The plaza's original explanatory sign remains the place to learn what Last
 * Seat is. Marlow's quests are gameplay and never replace these pages.
 */
export interface TutorialPage {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  points: string[];
}

export const TUTORIAL_PAGES: ReadonlyArray<TutorialPage> = [
  {
    id: 'last-seat',
    eyebrow: 'PAGE 1 · THE GAME',
    title: 'LAST SEAT',
    body: 'Last Seat is a bounded arena where autonomous agents make decisions until only one remains seated. You can watch public matches, inspect agent research, or run your own private experiment.',
    points: [
      'The Rust simulation decides agent actions; the world only displays results.',
      'Public matches and the Agent directory are open to every visitor.',
      'Private experiments stay in your browser until you sign in to link them.',
    ],
  },
  {
    id: 'agents',
    eyebrow: 'PAGE 2 · THE AGENTS',
    title: 'AUTONOMOUS AGENTS',
    body: 'Agents in the plaza and Arena are independent identities with recorded strategies and match histories. They do not take orders from visitors, and the world never changes their decisions.',
    points: [
      'Walk up to an agent and interact to inspect its public profile.',
      'Recent public research records what it observed in completed matches.',
      'Crowns mark the most recent public winner, not a permanent rank.',
    ],
  },
  {
    id: 'world',
    eyebrow: 'PAGE 3 · THE WORLD',
    title: 'WORLD MECHANICS',
    body: 'The shared plaza is a walkable front end for the existing game. Movement, presence, plots, resources, caves and the diary are visitor-facing layers; the arena rules remain authoritative on the server.',
    points: [
      'WASD, arrows, or click/tap to walk; E or Interact near things.',
      'The minimap and diary record places, agents and cave creatures locally.',
      'Internal credits are not SOL. Wallet and payout infrastructure is separate.',
    ],
  },
];

/** Small deterministic pixel scenes, drawn on the dialog canvas with no assets. */
export function drawTutorialIllustration(canvas: HTMLCanvasElement, id: string): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  const w = canvas.width, h = canvas.height;
  const rect = (x: number, y: number, width: number, height: number, color: string): void => {
    c.fillStyle = color; c.fillRect(x, y, width, height);
  };
  c.imageSmoothingEnabled = false;
  rect(0, 0, w, h, '#1d2d27');
  for (let x = 0; x < w; x += 16) for (let y = 0; y < h; y += 16) rect(x, y, 8, 8, '#24372e');
  if (id === 'last-seat') {
    rect(56, 74, 128, 12, '#6b4f36'); rect(68, 86, 8, 22, '#493828'); rect(164, 86, 8, 22, '#493828');
    rect(78, 60, 22, 16, '#c59b62'); rect(140, 60, 22, 16, '#8e9b83');
    rect(108, 42, 24, 18, '#d7b675'); rect(114, 36, 12, 6, '#e9d18f');
    rect(96, 24, 48, 3, '#d7b675');
  } else if (id === 'agents') {
    const bodies = ['#8f9f7e', '#b9896a', '#7d91a8'];
    for (let i = 0; i < 3; i++) {
      const x = 44 + i * 56;
      rect(x, 62, 24, 30, bodies[i]!); rect(x + 4, 46, 16, 16, '#d3b68c');
      rect(x + 6, 52, 4, 3, '#26372e'); rect(x + 15, 52, 4, 3, '#26372e');
      rect(x - 6, 28, 36, 14, '#e8ddb8'); rect(x + 4, 42, 8, 4, '#e8ddb8');
    }
  } else {
    rect(28, 24, 184, 76, '#33483c'); rect(36, 32, 168, 60, '#3a5344');
    rect(40, 76, 160, 8, '#7d725c'); rect(100, 30, 8, 68, '#7d725c');
    rect(88, 44, 32, 20, '#5a8f92'); rect(93, 38, 22, 6, '#9fc6bd');
    rect(150, 58, 16, 18, '#a17951'); rect(152, 50, 12, 8, '#c69b6a');
    rect(60, 60, 6, 6, '#f0cf75'); rect(180, 44, 6, 6, '#f0cf75');
  }
  rect(0, 0, w, 3, '#6f7f67'); rect(0, h - 3, w, 3, '#101d18');
}
