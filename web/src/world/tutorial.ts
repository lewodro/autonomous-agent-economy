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
  /** Optional slide count for short, standalone briefings. */
  total?: number;
  /** Optional series label for the canvas header. */
  series?: string;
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
    body: 'You start in the open plaza. Walk north-east to the fountain; paths also lead to the Arena, the Bazaar, the gardens, the cave country and the far passes. The minimap in the corner shows where those paths lead.',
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
      'On any agent profile, start Rivalry RPS: a replayable first-to-two match with no items or credits at stake.',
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
export function tutorialStepLabel(index: number, total = TUTORIAL_SLIDES.length): string {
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

/** The internal pixel resolution of the guide canvas; CSS scales it up. */
export const TUTORIAL_CANVAS = Object.freeze({ width: 640, height: 280 });
/** How long a forward or backward slide change takes. */
export const TUTORIAL_TRANSITION_MS = 380;

type FillRect = (x: number, y: number, width: number, height: number, color: string) => void;

function paintMotes(c: CanvasRenderingContext2D, time: number, accent: string): void {
  c.globalAlpha = 0.5;
  for (let index = 0; index < 18; index++) {
    const speed = 0.004 + (index % 4) * 0.002;
    const x = (index * 91 + time * speed * 40) % 640;
    const y = 56 + ((index * 53) % 150) + Math.sin(time / 900 + index) * 3;
    c.fillStyle = index % 3 === 0 ? accent : '#f0cf75';
    c.fillRect(Math.round(x), Math.round(y), index % 5 === 0 ? 2 : 1, 1);
  }
  c.globalAlpha = 1;
}

function paintPlazaMini(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  r(148, 58, 344, 144, '#4b453b');
  r(154, 64, 332, 132, '#6e6556');
  const tones = ['#776d5e', '#665d50', '#72695a'];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 11; col++) {
      const x = 154 + col * 30 + (row % 2) * 8;
      r(x + 1, 64 + row * 26 + 1, 27, 23, tones[(row + col) % tones.length]!);
    }
  }
  // Four road mouths keep the plaza open rather than a sealed box.
  r(300, 44, 40, 18, '#7c6f58');
  r(132, 112, 20, 36, '#7c6f58');
  r(488, 112, 20, 36, '#7c6f58');
  r(300, 196, 40, 18, '#7c6f58');
  // Fountain medallion and animated water.
  c.fillStyle = '#514b40'; c.beginPath(); c.ellipse(320, 121, 54, 30, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#7b7160'; c.beginPath(); c.ellipse(320, 121, 48, 26, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#356164'; c.beginPath(); c.ellipse(320, 121, 38, 20, 0, 0, Math.PI * 2); c.fill();
  const ripple = ((time / 900) % 1);
  c.globalAlpha = 0.3 * (1 - ripple);
  c.strokeStyle = '#9fd6cb'; c.lineWidth = 2;
  c.beginPath(); c.ellipse(320, 121, 10 + ripple * 34, 5 + ripple * 17, 0, 0, Math.PI * 2); c.stroke();
  c.globalAlpha = 1;
  r(316, 106, 8, 30, '#8a806d'); r(312, 100, 16, 8, '#a99d83');
  // Lamps, benches and planters around the slab.
  for (const [x, y] of [[186, 82], [454, 82], [186, 168], [454, 168], [262, 188], [378, 188]] as [number, number][]) {
    r(x - 1, y - 12, 2, 12, '#3a403d'); r(x - 3, y - 17, 6, 6, '#f0c36f');
  }
  for (const [x, y] of [[222, 96], [392, 96], [222, 152], [392, 152]] as [number, number][]) {
    r(x - 9, y, 18, 3, '#6b4f36'); r(x - 9, y + 3, 2, 4, '#3d3c30'); r(x + 7, y + 3, 2, 4, '#3d3c30');
  }
  for (const [x, y] of [[172, 74], [446, 74], [172, 178], [446, 178]] as [number, number][]) {
    r(x, y, 14, 8, '#a06b4a'); r(x + 2, y - 5, 10, 6, '#4d6b48');
  }
  // The visitor stands at the southern entrance.
  r(315, 190, 10, 12, '#c9dc9d'); r(317, 184, 6, 6, '#d3b68c');
  r(312, 202, 16, 2, '#101d18');
}

function paintMovement(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  const bob = Math.round(Math.sin(time / 320) * 2);
  // A faint dotted route from the click ring to the visitor.
  for (let index = 0; index < 7; index++) r(232 + index * 22, 176 - index * 4, 5, 2, '#8fc4bb55');
  // Click target with an expanding ring.
  const pulse = (time / 800) % 1;
  c.globalAlpha = 0.6 * (1 - pulse); c.strokeStyle = '#e2a36f'; c.lineWidth = 2;
  c.beginPath(); c.ellipse(408, 188, 8 + pulse * 22, 4 + pulse * 10, 0, 0, Math.PI * 2); c.stroke();
  c.globalAlpha = 1;
  r(402, 184, 12, 4, '#e2a36f');
  // Visitor sprite.
  r(186, 140 + bob, 24, 30, '#8f9f7e');
  r(188, 144 + bob, 20, 6, '#6f8063');
  r(190, 120 + bob, 16, 16, '#d3b68c');
  r(192, 114 + bob, 12, 7, '#5a402b');
  r(193, 126 + bob, 3, 3, '#26372e'); r(201, 126 + bob, 3, 3, '#26372e');
  r(188, 170 + bob, 8, 12, '#445b45'); r(200, 170 + bob, 8, 12, '#445b45');
  r(182, 180 + bob, 14, 3, '#172a25'); r(200, 180 + bob, 14, 3, '#172a25');
  // Key caps.
  const key = (x: number, y: number, label: string): void => {
    r(x, y, 34, 32, '#2b4034'); r(x + 2, y + 2, 30, 26, '#3d5847'); r(x + 4, y + 4, 26, 2, '#5f7a60');
    c.fillStyle = '#e8ddb8'; c.font = 'bold 16px ui-monospace, monospace'; c.textAlign = 'center';
    c.fillText(label, x + 17, y + 23);
  };
  key(444, 90, 'W'); key(404, 128, 'A'); key(444, 128, 'S'); key(484, 128, 'D');
  r(404, 172, 114, 20, '#101d18'); c.fillStyle = '#8fc4bb'; c.font = 'bold 11px ui-monospace, monospace';
  c.textAlign = 'center'; c.fillText('OR CLICK / TAP', 461, 186);
}

function paintAgents(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  const people: Array<[number, string, string, string]> = [
    [208, '#8f9f7e', 'ORIN', '#26372e'],
    [314, '#b9896a', 'VALE', '#26372e'],
    [420, '#7d91a8', 'KEST', '#26372e'],
  ];
  for (const [index, [x, body, name]] of people.entries()) {
    const bob = Math.round(Math.sin(time / 420 + index * 1.7) * 2);
    r(x - 24, 188, 48, 4, '#172a2544');
    r(x - 12, 130 + bob, 24, 40, body);
    r(x - 10, 136 + bob, 20, 5, '#ffffff18');
    r(x - 8, 108 + bob, 16, 16, '#d3b68c');
    r(x - 6, 102 + bob, 12, 7, index === 1 ? '#6f4a32' : index === 2 ? '#d8cfaa' : '#3f3527');
    const blink = Math.floor((time + index * 260) / 900) % 5 === 0;
    r(x - 5, 115 + bob, blink ? 4 : 3, blink ? 1 : 3, '#26372e');
    r(x + 2, 115 + bob, blink ? 4 : 3, blink ? 1 : 3, '#26372e');
    r(x - 10, 166 + bob, 8, 16, '#44514a'); r(x + 2, 166 + bob, 8, 16, '#44514a');
    r(x - 26, 196, 52, 14, '#1e2f28'); r(x - 25, 197, 50, 1, '#52634f');
    c.fillStyle = '#e8ddb8'; c.font = 'bold 9px ui-monospace, monospace'; c.textAlign = 'center';
    c.fillText(name, x, 206);
    if (index === 1) {
      const glint = Math.floor(time / 500) % 2;
      r(x - 11, 92 + bob, 22, 4, '#d7b675');
      r(x - 11, 86 + bob, 4, 7, '#d7b675'); r(x - 2, 84 + bob, 4, 9, '#e9d18f'); r(x + 7, 86 + bob, 4, 7, '#d7b675');
      if (glint === 0) r(x + 11, 88 + bob, 2, 2, '#fff0b8');
    }
  }
  // A live speech bubble above the first agent.
  r(156, 58, 104, 30, '#e8ddb8'); r(186, 88, 8, 7, '#e8ddb8');
  for (let dot = 0; dot < 3; dot++) {
    if (Math.floor(time / 320) % 4 > dot) r(176 + dot * 14, 70, 6, 6, '#34483a');
  }
}

function paintArena(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Stone portal.
  r(232, 66, 176, 136, '#3f4a3e'); r(244, 76, 152, 126, '#2a3830');
  r(272, 96, 96, 106, '#0b1512');
  r(256, 84, 24, 118, '#59635c'); r(360, 84, 24, 118, '#59635c');
  c.fillStyle = '#59635c'; c.beginPath(); c.moveTo(256, 84); c.quadraticCurveTo(320, 18, 384, 84); c.closePath(); c.fill();
  c.fillStyle = '#2a3830'; c.beginPath(); c.moveTo(272, 90); c.quadraticCurveTo(320, 42, 368, 90); c.closePath(); c.fill();
  // Warm floor spill from the arena lights.
  c.globalAlpha = 0.35; c.fillStyle = '#e2a36f';
  c.beginPath(); c.moveTo(292, 202); c.lineTo(348, 202); c.lineTo(372, 232); c.lineTo(268, 232); c.closePath(); c.fill();
  c.globalAlpha = 1;
  // Torches on both shoulders, gently flickering.
  for (const [x, phase] of [[246, 0], [394, 1]] as [number, number][]) {
    const flame = Math.round(Math.sin(time / 180 + phase * 2) * 2);
    r(x - 2, 104, 4, 18, '#5a4938'); r(x - 4, 98 + flame, 8, 9, '#e68039'); r(x - 2, 94 + flame, 4, 7, '#f3c46b');
  }
  // Scoreboard above the arch.
  r(274, 26, 92, 24, '#101d18'); r(276, 28, 88, 20, '#1e2f28');
  c.fillStyle = '#f0cf75'; c.font = 'bold 15px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('3 : 2', 320, 44);
  // Crossed blades fixed to the arch.
  c.strokeStyle = '#b9c2b0'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(298, 118); c.lineTo(322, 146); c.stroke();
  c.beginPath(); c.moveTo(342, 118); c.lineTo(318, 146); c.stroke();
  r(314, 146, 12, 4, '#5a4938');
  // A small crowd in the dark below the stage.
  for (let index = 0; index < 9; index++) {
    const x = 220 + index * 22 + (index % 2) * 4;
    r(x, 210, 10, 10, index % 3 === 0 ? '#2c3c34' : '#25342d');
    r(x + 2, 207, 6, 5, '#d3b68c55');
  }
}

function paintBazaar(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Three stalls with striped awnings.
  const stall = (x: number, roof: string, accent: string): void => {
    r(x - 44, 92, 88, 58, '#6a5442'); r(x - 40, 98, 80, 46, '#8b6a4b');
    r(x - 50, 78, 100, 18, roof);
    for (let stripe = 0; stripe < 5; stripe++) r(x - 50 + stripe * 20, 78, 10, 18, accent);
    r(x - 34, 118, 68, 16, '#4c3b2e');
    r(x - 30, 122, 22, 8, '#c58a4f'); r(x - 2, 120, 18, 10, '#8ba45b'); r(x + 22, 123, 10, 7, '#c7654f');
    r(x - 40, 134, 4, 22, '#4c3b2e'); r(x + 36, 134, 4, 22, '#4c3b2e');
  };
  stall(160, '#5d4a42', '#d1bb7d');
  stall(320, '#4f5c4a', '#c9dc9d');
  stall(480, '#5a4a55', '#d29dbb');
  // Farm plots in front of the middle stall.
  for (let plot = 0; plot < 3; plot++) {
    const x = 272 + plot * 32;
    r(x - 14, 162, 28, 22, '#5d3f2c'); r(x - 12, 164, 24, 18, '#7a5438');
    for (let furrow = 0; furrow < 3; furrow++) r(x - 10, 167 + furrow * 5, 20, 2, '#8b6242');
    const crop = plot === 0 ? '#9aa85e' : plot === 1 ? '#6fa15c' : '#5e8a4f';
    r(x - 6, 168, 2, 10, '#4c6b45'); r(x - 2, 166, 2, 12, '#4c6b45'); r(x + 2, 168, 2, 10, '#4c6b45');
    r(x - 9, 170, 7, 4, crop); r(x, 172, 8, 4, crop);
    if (plot === 2) { r(x - 4, 158, 9, 7, '#d98336'); r(x - 2, 154, 5, 4, '#8a4f27'); }
    if (plot === 1) { r(x - 3, 162, 7, 4, '#d8843f'); }
  }
  // Coins rise from the sale and fade.
  for (let coin = 0; coin < 3; coin++) {
    const rise = ((time / 900 + coin / 3) % 1);
    const x = 438 + coin * 13;
    c.globalAlpha = Math.max(0, 1 - rise);
    r(x, 150 - rise * 42, 8, 8, '#e9c861'); r(x + 2, 152 - rise * 42, 4, 4, '#8a6a2f');
    c.globalAlpha = 1;
  }
  r(414, 190, 58, 16, '#101d18'); c.fillStyle = '#d7b675'; c.font = 'bold 10px ui-monospace, monospace';
  c.textAlign = 'center'; c.fillText('+1 CR', 443, 202);
}

function paintWilds(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Rock shoulders and a dark mouth.
  const stones: Array<[number, number, number, number]> = [
    [-92, 34, 34, 56], [-74, 4, 40, 48], [-52, -22, 42, 34], [-14, -34, 44, 30],
    [30, -30, 42, 32], [60, -8, 38, 46], [82, 26, 32, 54], [-40, 44, 30, 28], [44, 46, 32, 26],
  ];
  for (const [index, [dx, dy, width, height]] of stones.entries()) {
    r(320 + dx - width / 2, 116 + dy - height / 2, width, height, index % 3 === 0 ? '#666d5e' : '#585f53');
    r(320 + dx - width / 2 + 3, 116 + dy - height / 2, width - 6, 4, '#84836d');
  }
  c.fillStyle = '#465246'; c.beginPath(); c.ellipse(320, 120, 56, 40, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#101b18'; c.beginPath(); c.ellipse(320, 122, 46, 33, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#050b09'; c.beginPath(); c.ellipse(320, 124, 32, 24, 0, 0, Math.PI * 2); c.fill();
  // Two pairs of eyes blink independently.
  const blinkA = Math.floor((time + 200) / 1100) % 6 === 0;
  const blinkB = Math.floor((time + 700) / 1200) % 6 === 0;
  if (!blinkA) { r(300, 118, 6, 4, '#9fcabd'); r(332, 116, 6, 4, '#9fcabd'); }
  if (!blinkB) { r(314, 134, 4, 3, '#7fb9ad'); r(336, 136, 4, 3, '#7fb9ad'); }
  // Bats circling above the mouth.
  for (const [index, [x, y]] of ([[190, 70], [452, 58]] as [number, number][]).entries()) {
    const flap = Math.floor(time / 140 + index * 2) % 2;
    const wing = flap === 0 ? 10 : 6;
    r(x - wing, y, wing, 2, '#1b2a24'); r(x + 4, y, wing, 2, '#1b2a24');
    r(x - 2, y + 1, 6, 3, '#253a30');
  }
  // Ore and a small torch on the trail.
  for (const [x, y] of [[196, 168], [438, 176]] as [number, number][]) {
    r(x - 12, y, 24, 12, '#4b4f47'); r(x - 6, y - 6, 12, 8, '#5a5f55');
    r(x - 2, y - 4, 4, 4, '#80b9c8'); r(x + 4, y + 1, 3, 3, '#a9c889');
  }
  const flame = Math.round(Math.sin(time / 200) * 1);
  r(454, 150, 3, 18, '#5a4938'); r(451, 144 + flame, 9, 8, '#e68039'); r(454, 141 + flame, 4, 6, '#f3c46b');
  c.fillStyle = '#9fcabd77'; c.font = 'bold 13px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('? ? ?', 320, 196);
}

function paintDiary(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Open book with a warm page and a shadowed spine.
  r(166, 74, 308, 118, '#172a25');
  r(172, 78, 144, 108, '#e8ddb8'); r(316, 78, 144, 108, '#f0e6c4');
  r(310, 78, 12, 108, '#b7a06c'); r(313, 78, 6, 108, '#8a7448');
  for (let line = 0; line < 8; line++) {
    r(188, 96 + line * 10, 104 + (line % 3) * 8, 2, '#b7a06c');
    r(330, 96 + line * 10, 96 + ((line + 1) % 3) * 8, 2, '#b7a06c');
  }
  // Left page: a tiny minimap with found dots.
  r(190, 158, 34, 20, '#33483c');
  for (const [x, y] of [[193, 161], [201, 164], [210, 160], [217, 169], [199, 172]] as [number, number][]) r(x, y, 3, 3, '#f0cf75');
  // Right page: checks for places, agents, creatures and quests.
  for (let check = 0; check < 4; check++) {
    r(332, 156 + check * 6, 5, 3, check < 3 ? '#597d48' : '#b7a06c');
    r(340, 156 + check * 6, 40 + check * 8, 2, '#8a7448');
  }
  // Tabs on the fore edge and a page turn that never quite settles.
  for (const [index, color] of ['#d98d6c', '#e8c878', '#8fb17a'].entries()) r(458, 92 + index * 18, 12, 12, color);
  const turn = 6 + Math.round((Math.sin(time / 700) + 1) * 2);
  c.fillStyle = '#d8c79d'; c.beginPath(); c.moveTo(316, 78); c.lineTo(316 + turn, 78); c.lineTo(316, 78 + turn); c.closePath(); c.fill();
  // Marlow's quest marker floats at the corner.
  const bob = Math.round(Math.sin(time / 380) * 2);
  r(470, 52 + bob, 22, 26, '#1e2f28'); r(472, 54 + bob, 18, 2, '#52634f');
  c.fillStyle = '#f0cf75'; c.font = 'bold 20px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('!', 481, 74 + bob);
}

function paintWallet(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Left: internal credits.
  r(112, 86, 176, 112, '#1e2f28'); r(114, 88, 172, 2, '#52634f');
  c.fillStyle = '#d7b675'; c.font = 'bold 12px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('INTERNAL CREDITS', 200, 108);
  for (let coin = 0; coin < 4; coin++) {
    const bob = Math.round(Math.sin(time / 500 + coin) * 1);
    r(138 + coin * 22, 154 + bob, 18, 18, '#e9c861'); r(142 + coin * 22, 158 + bob, 10, 10, '#c49b3e');
    r(146 + coin * 22, 162 + bob, 2, 2, '#8a6a2f');
  }
  r(148, 132, 104, 12, '#101d18'); c.fillStyle = '#f0cf75'; c.font = 'bold 10px ui-monospace, monospace';
  c.fillText('PLAY MONEY', 200, 141);
  // A hard boundary, not an arrow.
  r(300, 78, 6, 128, '#101d18'); r(302, 78, 2, 128, '#b9a97d');
  c.fillStyle = '#f0cf75'; c.font = 'bold 18px ui-monospace, monospace';
  c.fillText('≠', 320, 148);
  // Right: a wallet outline and a key.
  r(360, 86, 176, 112, '#1e2f28'); r(362, 88, 172, 2, '#52634f');
  c.fillStyle = '#8fc4bb'; c.font = 'bold 12px ui-monospace, monospace';
  c.fillText('SOLANA WALLET', 448, 108);
  r(396, 124, 92, 52, '#33483c'); r(400, 128, 84, 44, '#24372e');
  r(440, 140, 24, 16, '#8fc4bb'); r(446, 145, 4, 4, '#24372e');
  // Key with a restrained glint.
  r(472, 116, 4, 34, '#d7c48c'); r(476, 116, 10, 4, '#d7c48c'); r(480, 120, 4, 4, '#d7c48c');
  r(472, 146, 4, 4, '#d7c48c'); r(472, 156, 4, 4, '#d7c48c');
  const glint = Math.floor(time / 600) % 3;
  if (glint === 0) r(482, 112, 3, 3, '#fff0b8'); else if (glint === 1) r(478, 118, 2, 2, '#e8ddb8');
  // A lock states the boundary visually.
  r(424, 184, 12, 10, '#8a7448'); r(426, 180, 8, 5, '#8a7448'); r(429, 187, 2, 3, '#24372e');
}

function paintMarketFeed(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // A wide market terminal: Jupiter-like planet on the left, bid ladder right.
  r(84, 58, 472, 144, '#1e2f28'); r(90, 64, 460, 132, '#0f1b19');
  r(96, 70, 220, 120, '#14231f');
  c.fillStyle = '#b5764f'; c.beginPath(); c.arc(196, 128, 32, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#d99a6a'; c.beginPath(); c.arc(188, 120, 24, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#8fc8dd'; c.lineWidth = 2;
  c.beginPath(); c.ellipse(196, 134, 48, 13, -0.28, 0, Math.PI * 2); c.stroke();
  c.fillStyle = '#8fc8dd'; c.font = 'bold 9px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('JUPITER · PREDICTION API', 206, 182);
  for (let row = 0; row < 6; row++) {
    const y = 78 + row * 18;
    r(330, y, 54 + (row % 3) * 16, 9, row < 3 ? '#2f5d5a' : '#5a4632');
    r(392, y, 92 - (row % 3) * 10, 9, '#1b2c24');
    r(396, y + 3, 60 - (row % 3) * 8, 3, row < 3 ? '#8fc8dd' : '#e7b56b');
  }
  const phase = (time / 1100) % 1;
  r(238 + phase * 80, 126 + Math.round(Math.sin(phase * Math.PI) * 10), 3, 3, '#d8f2fb');
}

function paintBinaryMarket(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // Two contract cards with a probability bar and a leading-edge pulse.
  r(126, 58, 170, 132, '#22352c'); r(132, 64, 158, 120, '#2f4a3c');
  r(344, 58, 170, 132, '#3a2f28'); r(350, 64, 158, 120, '#4a3a30');
  c.textAlign = 'center';
  c.fillStyle = '#b6e3b0'; c.font = 'bold 26px ui-monospace, monospace'; c.fillText('YES', 211, 106);
  c.fillStyle = '#f0cf75'; c.font = 'bold 26px ui-monospace, monospace'; c.fillText('NO', 429, 106);
  c.fillStyle = '#d8f2fb'; c.font = 'bold 9px ui-monospace, monospace';
  c.fillText('$1 IF TRUE', 211, 128); c.fillText('$1 IF FALSE', 429, 128);
  r(150, 146, 122, 12, '#1b2c24'); r(150, 146, 78, 12, '#8fc8dd');
  r(368, 146, 122, 12, '#1b2c24'); r(368, 146, 44, 12, '#e7b56b');
  c.fillStyle = '#c9eef8'; c.font = 'bold 8px ui-monospace, monospace';
  c.fillText('64%', 211, 174); c.fillText('36%', 429, 174);
  const pulse = Math.round(Math.sin(time / 420) * 1);
  r(226 + pulse, 144, 2, 16, '#d8f2fb');
}

function paintRoles(c: CanvasRenderingContext2D, r: FillRect): void {
  const desks: Array<[number, string, string]> = [
    [150, 'TRADER', '#e7b56b'],
    [320, 'ANALYST', '#8fc8dd'],
    [490, 'QUANT', '#b39ad6'],
  ];
  for (const [index, [x, label, color]] of desks.entries()) {
    r(x - 58, 58, 116, 116, '#1e2f28'); r(x - 52, 64, 104, 104, '#263a31');
    if (index === 0) {
      for (let candle = 0; candle < 3; candle++) {
        const cx = x - 30 + candle * 24;
        r(cx, 92 + candle * 8, 8, 26 - candle * 4, '#e7b56b');
        r(cx + 3, 84 + candle * 8, 2, 40 - candle * 4, '#c9b184');
      }
      r(x + 18, 82, 3, 40, '#f0cf75'); r(x + 10, 92, 12, 3, '#f0cf75');
    } else if (index === 1) {
      c.strokeStyle = '#8fc8dd'; c.lineWidth = 4;
      c.beginPath(); c.arc(x - 8, 106, 22, 0, Math.PI * 2); c.stroke();
      r(x + 10, 118, 24, 4, '#8fc8dd');
      r(x - 26, 118, 34, 2, '#4f7d88');
    } else {
      c.fillStyle = '#b39ad6'; c.font = 'bold 34px ui-monospace, monospace'; c.textAlign = 'center';
      c.fillText('Σ', x - 8, 118);
      r(x + 16, 96, 3, 28, '#b39ad6'); r(x + 16, 120, 18, 3, '#b39ad6');
    }
    c.fillStyle = color; c.font = 'bold 9px ui-monospace, monospace'; c.textAlign = 'center';
    c.fillText(label, x, 168);
  }
}

function paintCommitment(c: CanvasRenderingContext2D, r: FillRect, time: number): void {
  // A forecast sheet, a hash, linked records and a Solana memo anchor.
  r(112, 58, 180, 132, '#e8ddb8'); r(118, 64, 168, 120, '#f0e6c4');
  r(118, 64, 168, 12, '#c9b184');
  c.fillStyle = '#6b5a3d'; c.font = 'bold 8px ui-monospace, monospace'; c.textAlign = 'left';
  c.fillText('FORECAST · PRE-OUTCOME', 126, 73);
  for (let line = 0; line < 6; line++) r(130, 88 + line * 13, 92 - (line % 3) * 12, 3, '#b7a06c');
  r(130, 166, 120, 14, '#101d18');
  c.fillStyle = '#8fc8dd'; c.font = 'bold 7px ui-monospace, monospace';
  c.fillText('SHA-256', 136, 176);
  r(296, 124, 34, 3, '#8fc8dd');
  for (let link = 0; link < 3; link++) {
    const x = 336 + link * 30;
    c.strokeStyle = link % 2 === 0 ? '#8fc8dd' : '#b39ad6'; c.lineWidth = 3;
    c.beginPath(); c.ellipse(x + 12, 126, 13, 8, 0, 0, Math.PI * 2); c.stroke();
  }
  r(444, 104, 52, 44, '#2b3a3d'); r(448, 108, 44, 36, '#3d5b64');
  c.strokeStyle = '#c9eef8'; c.lineWidth = 3;
  c.beginPath(); c.arc(470, 116, 10, Math.PI, 0); c.stroke();
  r(462, 118, 16, 14, '#8fc8dd'); r(468, 123, 4, 5, '#24372e');
  c.fillStyle = '#8fc8dd'; c.font = 'bold 7px ui-monospace, monospace'; c.textAlign = 'center';
  c.fillText('MEMO · DEVNET', 470, 166);
  const pulse = Math.floor(time / 600) % 2;
  r(506, 92 + pulse, 3, 3, '#d8f2fb');
}

/** Paint a complete slide into the guide canvas. */
export function drawTutorialSlide(canvas: HTMLCanvasElement, slide: TutorialSlide, time = 0): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  const w = canvas.width || TUTORIAL_CANVAS.width;
  const h = canvas.height || TUTORIAL_CANVAS.height;
  c.save();
  c.imageSmoothingEnabled = false;
  c.setTransform(w / TUTORIAL_CANVAS.width, 0, 0, h / TUTORIAL_CANVAS.height, 0, 0);
  const r: FillRect = (x, y, width, height, color) => {
    c.fillStyle = color;
    c.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  };
  // Base, header and footer chrome.
  r(0, 0, 640, 280, '#101d18');
  for (let band = 0; band < 8; band++) r(0, 44 + band * 21, 640, 21, band % 2 === 0 ? '#1b2c24' : '#1e3128');
  r(0, 0, 640, 44, '#0b1512');
  r(0, 43, 640, 2, slide.accent);
  r(0, 212, 640, 68, '#0d1814');
  r(0, 212, 640, 1, '#52634f');
  r(0, 44, 8, 168, '#0b1512'); r(632, 44, 8, 168, '#0b1512');
  paintMotes(c, time, slide.accent);
  // Header: step badge on the left, guide name away from the arrow controls.
  r(16, 12, 146, 20, '#1e2f28'); r(16, 12, 3, 20, slide.accent);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = slide.accent; c.font = 'bold 10px ui-monospace, monospace';
  c.fillText(tutorialStepLabel(slide.step - 1, slide.total ?? TUTORIAL_SLIDES.length), 26, 26);
  c.fillStyle = '#8b967a'; c.font = 'bold 9px ui-monospace, monospace';
  c.fillText(slide.series ?? 'LAST SEAT · FIELD GUIDE', 178, 26);
  // The scene itself.
  if (slide.id === 'welcome') {
    const cx = 320, base = 198;
    c.fillStyle = '#f0cf750d'; c.beginPath(); c.moveTo(cx, 44); c.lineTo(cx + 150, base); c.lineTo(cx - 150, base); c.closePath(); c.fill();
    r(cx - 96, base - 6, 192, 8, '#2a3d33'); r(cx - 78, base - 14, 156, 8, '#31483a');
    r(cx - 18, base - 70, 36, 8, '#6b4f36'); r(cx - 14, base - 62, 8, 18, '#5a402b'); r(cx + 6, base - 62, 8, 18, '#5a402b');
    r(cx - 18, base - 98, 8, 30, '#493828'); r(cx - 10, base - 92, 20, 24, '#8a6847'); r(cx - 8, base - 90, 16, 20, '#a17b4f');
    r(cx - 4, base - 96, 8, 8, '#d7b675');
    for (let row = 0; row < 2; row++) for (let seat = 0; seat < 7; seat++) r(220 + seat * 30 - row * 6, 176 + row * 12, 18, 7, row % 2 === 0 ? '#263a30' : '#22352c');
    const sparkle = Math.floor(time / 450) % 3;
    if (sparkle === 0) r(cx + 26, base - 106, 2, 2, '#fff0b8');
    if (sparkle === 1) r(cx - 30, base - 100, 2, 2, '#f0cf75');
  } else if (slide.id === 'plaza') {
    paintPlazaMini(c, r, time);
  } else if (slide.id === 'movement') {
    paintMovement(c, r, time);
  } else if (slide.id === 'agents') {
    paintAgents(c, r, time);
  } else if (slide.id === 'arena') {
    paintArena(c, r, time);
  } else if (slide.id === 'bazaar') {
    paintBazaar(c, r, time);
  } else if (slide.id === 'wilds') {
    paintWilds(c, r, time);
  } else if (slide.id === 'diary') {
    paintDiary(c, r, time);
  } else if (slide.id === 'briefing-feed') {
    paintMarketFeed(c, r, time);
  } else if (slide.id === 'briefing-markets') {
    paintBinaryMarket(c, r, time);
  } else if (slide.id === 'briefing-agents') {
    paintAgents(c, r, time);
  } else if (slide.id === 'briefing-roles') {
    paintRoles(c, r);
  } else if (slide.id === 'briefing-simulated') {
    paintWallet(c, r, time);
  } else if (slide.id === 'briefing-commitment') {
    paintCommitment(c, r, time);
  } else {
    paintWallet(c, r, time);
  }
  // Footer: title and a summary that wraps to at most two lines. Larger type
  // than the scene labels keeps the card legible when a phone scales it down.
  c.textAlign = 'left';
  c.fillStyle = slide.accent; c.font = 'bold 24px ui-monospace, monospace';
  c.fillText(slide.title, 20, 248);
  // The full explanation lives in the readable caption directly below the
  // canvas, where it also scales correctly on small screens.
  c.restore();
}

export type TutorialDirection = 1 | -1;

/**
 * Composite two prepared slides. `direction` is 1 for a forward change and -1
 * for a backward change, so the incoming card always arrives from the side the
 * arrow points at.
 */
export function drawTutorialTransition(
  canvas: HTMLCanvasElement,
  from: HTMLCanvasElement | null,
  to: HTMLCanvasElement,
  progress: number,
  direction: TutorialDirection,
): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  const w = canvas.width;
  const h = canvas.height;
  const eased = 1 - Math.pow(1 - Math.max(0, Math.min(1, progress)), 3);
  const shift = Math.round(eased * w);
  c.save();
  c.imageSmoothingEnabled = false;
  c.fillStyle = '#101d18';
  c.fillRect(0, 0, w, h);
  if (from) c.drawImage(from, -direction * shift, 0);
  c.drawImage(to, direction * (w - shift), 0);
  // A thin seam with a couple of loose pixels sells the movement at low cost.
  const seamX = direction === 1 ? w - shift : shift;
  c.fillStyle = '#f0cf7544';
  c.fillRect(seamX - 2, 0, 4, h);
  c.fillStyle = '#101d18';
  for (let step = 0; step < 7; step++) {
    c.fillRect(seamX - 3 - (step % 3), 42 + step * 34, 2, 3);
    c.fillRect(seamX + 2 + (step % 2), 58 + step * 30, 2, 2);
  }
  c.restore();
}
