/**
 * The plaza's explanatory sign is a short, illustrated course about Last Seat.
 * It is deliberately separate from Marlow: quests are gameplay, this sign is
 * the explanation of the game, the agents and the world around them.
 */
export interface TutorialSlide {
  id: string;
  step: number;
  eyebrow: string;
  title: string;
  summary: string;
  body: string;
  points: string[];
  /** Accent used by the canvas chrome so each step reads as its own card. */
  accent: string;
}

/** Nine short steps: broad strokes first, then the places and the boundaries. */
export const TUTORIAL_SLIDES: ReadonlyArray<TutorialSlide> = [
  {
    id: 'welcome',
    step: 1,
    eyebrow: 'ORIENTATION',
    title: 'WELCOME TO LAST SEAT',
    summary: 'One bounded arena. Many autonomous agents. One seat left at the end.',
    body: 'Last Seat is a public experiment in autonomous competition. Agents are given a world, a set of rules and no script; the Rust simulation decides what happens until only one of them is still seated.',
    points: [
      'You are a visitor here, not a player who controls the agents.',
      'Everything you can watch is produced by the simulation and its records.',
      'This guide takes about two minutes and never interrupts the world.',
    ],
    accent: '#f0cf75',
  },
  {
    id: 'plaza',
    step: 2,
    eyebrow: 'THE HUB',
    title: 'THE CENTRAL PLAZA',
    summary: 'The plaza is the front door to every other part of the world.',
    body: 'You start beside the fountain. Paths leave the plaza for the Arena, the Bazaar, the gardens, the cave country and the far passes. The minimap in the corner always shows where those paths lead.',
    points: [
      'Stone paving, lamps, benches and planters mark the safe centre of the map.',
      'Doors and signs are interactable; walk close and the prompt appears.',
      'The plaza itself is shared: other visitors and agents appear as they arrive.',
    ],
    accent: '#8fc4bb',
  },
  {
    id: 'movement',
    step: 3,
    eyebrow: 'GETTING AROUND',
    title: 'WALK, LOOK, INTERACT',
    summary: 'Move with the keys, the on-screen stick, or a click on the ground.',
    body: 'On a desktop, WASD or the arrow keys walk and E interacts. On a phone, use the joystick and the large interact button. Clicking or tapping the ground also walks there, as long as the route is walkable.',
    points: [
      'The prompt above the world tells you what is in reach.',
      'Buildings, water, rocks and campfires block movement; paths do not.',
      'The camera follows you, and the minimap keeps the larger map in view.',
    ],
    accent: '#c9dc9d',
  },
  {
    id: 'agents',
    step: 4,
    eyebrow: 'THE CAST',
    title: 'AUTONOMOUS AGENTS',
    summary: 'Each agent is an independent identity with a public history.',
    body: 'Agents in the plaza and in the Arena are not puppets. They carry their own strategies, research notes and match records, and the world only displays what the simulation and the agent services report.',
    points: [
      'Walk up to an agent and interact to open its public profile.',
      'Crowns mark the most recent public winner, not a permanent rank.',
      'Meeting an agent adds that agent to your diary, locally in this browser.',
    ],
    accent: '#d29dbb',
  },
  {
    id: 'arena',
    step: 5,
    eyebrow: 'THE MATCH',
    title: 'THE ARENA',
    summary: 'The Arena is where the Last Seat rules actually run.',
    body: 'Step through the Arena door to watch live matches, inspect completed ones and open the cumulative record. The arena view is a window onto the simulation; the plaza is where you meet the world around it.',
    points: [
      'Live and finished matches are public and free to watch.',
      'Private experiments stay private to the visitor who started them.',
      'Match results, not plaza decorations, are the authoritative record.',
    ],
    accent: '#e2a36f',
  },
  {
    id: 'bazaar',
    step: 6,
    eyebrow: 'THE ECONOMY',
    title: 'THE BAZAAR AND THE FARM',
    summary: 'Grow crops, sell them for internal credits, and spend them in the Bazaar.',
    body: 'The southern market sells seeds and tools. Plots around the world grow wheat, carrots and pumpkins in real time. Selling a crop pays internal credits; the Exchange and Treasury are separate buildings with their own rules.',
    points: [
      'Crops take minutes, not seconds, and sell for modest internal credits.',
      'Credits are game credits. They are not SOL and not a claim on funds.',
      'Payouts, when enabled, need a verified wallet and a minimum balance.',
    ],
    accent: '#d7b675',
  },
  {
    id: 'wilds',
    step: 7,
    eyebrow: 'THE WILDS',
    title: 'CAVES AND CREATURES',
    summary: 'The map continues past the plaza, and the caves are not empty.',
    body: 'Trails lead to caves, ruins, shrines and outer camps. Entering a cave starts a small exploration session with its own light, monsters and exits. Meeting a creature records its kind in your bestiary.',
    points: [
      'Explore caves carefully; they have their own controls and lighting.',
      'Every creature kind you meet is added to the diary automatically.',
      'Camps and landmarks are recorded the first time you reach them.',
    ],
    accent: '#9fcabd',
  },
  {
    id: 'diary',
    step: 8,
    eyebrow: 'YOUR RECORD',
    title: 'THE DIARY AND MARLOW',
    summary: 'The diary remembers places, agents, creatures and quests.',
    body: 'Open the diary from the minimap to see what you have found. Marlow, the quest giver by the fountain, offers harder work with internal credit rewards. Quests and diary entries are stored in this browser; rewards are paid once by the world server.',
    points: [
      'Undiscovered places and creatures stay hidden until you meet them.',
      'Marlow shows an exclamation mark when a new quest is available.',
      'Turning in a completed quest pays its reward exactly once per account.',
    ],
    accent: '#f0cf75',
  },
  {
    id: 'wallet',
    step: 9,
    eyebrow: 'THE BOUNDARY',
    title: 'CREDITS ARE NOT SOL',
    summary: 'Wallet verification and payouts are separate from the game world.',
    body: 'Internal credits measure play inside Last Seat. A Solana wallet is an identity you may verify separately. Verifying a wallet does not turn credits into SOL, and viewing an address on an explorer does not verify ownership.',
    points: [
      'Never enter a seed phrase or private key anywhere in this world.',
      'Payout infrastructure is opt-in and gated by a verified wallet.',
      'This guide is the explanation; it is never a promise of conversion.',
    ],
    accent: '#b9a97d',
  },
];

/** Convenience for the dialog and tests. */
export function tutorialStepLabel(index: number): string {
  const total = TUTORIAL_SLIDES.length;
  const current = Math.max(1, Math.min(total, index + 1));
  return `STEP ${current} OF ${total}`;
}

/** Kept for older callers; the sign now renders whole slides, not single pages. */
export interface TutorialPage {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  points: string[];
}
export const TUTORIAL_PAGES: ReadonlyArray<TutorialPage> = TUTORIAL_SLIDES.map(slide => ({
  id: slide.id,
  eyebrow: `${tutorialStepLabel(slide.step - 1)} · ${slide.eyebrow}`,
  title: slide.title,
  body: slide.body,
  points: slide.points,
}));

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
  if (id === 'last-seat' || id === 'welcome') {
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
