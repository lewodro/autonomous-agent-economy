import {
  BLOCKCHAIN_BRIEFING_INTERACTION, BLOCKCHAIN_BRIEFING_RADIUS,
  BLOCKCHAIN_EXHIBITS, BLOCKCHAIN_INTERIOR, BLOCKCHAIN_INTERIOR_EXHIBITS,
  BLOCKCHAIN_INTERIOR_WALLS, BLOCKCHAIN_RESEARCH_INTERACTION, blockchainExhibitById, nearInteriorPoint,
} from './blockchain-house.js';
import { BLOCKCHAIN_BRIEFING_SLIDES } from './blockchain-briefing.js';
import { paintBlockchainInteriorAmbient, paintBlockchainInteriorBase } from './blockchain-house-art.js';
import { drawTutorialSlide, tutorialStepLabel } from './tutorial.js';
import type { Position } from './model.js';

const canvas = document.getElementById('blockchain-canvas') as HTMLCanvasElement;
const context = canvas.getContext('2d', { alpha: false })!;
const prompt = document.getElementById('blockchain-prompt') as HTMLDivElement;
const title = document.getElementById('exhibit-title') as HTMLHeadingElement;
const summary = document.getElementById('exhibit-summary') as HTMLParagraphElement;
const body = document.getElementById('exhibit-body') as HTMLDivElement;
const actions = document.getElementById('exhibit-actions') as HTMLDivElement;
const hint = document.getElementById('blockchain-hint') as HTMLParagraphElement;

const briefingDialog = document.getElementById('briefing-dialog') as HTMLDialogElement;
const briefingCanvas = document.getElementById('briefing-canvas') as HTMLCanvasElement;
const briefingStage = document.getElementById('briefing-stage') as HTMLDivElement;
const briefingCounter = document.getElementById('briefing-counter') as HTMLSpanElement;
const briefingDots = document.getElementById('briefing-dots') as HTMLDivElement;
const briefingCaption = document.getElementById('briefing-caption') as HTMLDivElement;
const briefingPrev = document.getElementById('briefing-prev') as HTMLButtonElement;
const briefingNext = document.getElementById('briefing-next') as HTMLButtonElement;
const briefingClose = document.getElementById('briefing-close') as HTMLButtonElement;

const { width: WIDTH, height: HEIGHT, spawn, exit, exitRadius, interactionRadius } = BLOCKCHAIN_INTERIOR;
const PLAYER_RADIUS = 10;
const SPEED = 116;
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');

// Paint the static floor, walls and stations once. Only ambience and the
// visitor are redrawn each frame, which keeps the interior cheap on phones.
const base = document.createElement('canvas');
base.width = WIDTH;
base.height = HEIGHT;
const baseContext = base.getContext('2d')!;
paintBlockchainInteriorBase(baseContext);

const player: Position = { ...spawn };
let facing: 'up' | 'down' | 'left' | 'right' = 'up';
let walkPhase = 0;
let moving = false;
let activeExhibit: string | null = null;
let clickTarget: Position | null = null;
let briefingIndex = 0;
let briefingFrame = 0;
const held = new Set<string>();

function blocked(x: number, y: number): boolean {
  if (x < 18 || x > WIDTH - 18 || y < 74 || y > HEIGHT - 18) return true;
  return BLOCKCHAIN_INTERIOR_WALLS.some(wall =>
    x + PLAYER_RADIUS > wall.x && x - PLAYER_RADIUS < wall.x + wall.width
    && y + PLAYER_RADIUS > wall.y && y - PLAYER_RADIUS < wall.y + wall.height);
}

function move(dx: number, dy: number): void {
  const nextX = player.x + dx;
  if (!blocked(nextX, player.y)) player.x = nextX;
  const nextY = player.y + dy;
  if (!blocked(player.x, nextY)) player.y = nextY;
}

function nearestExhibit(): (typeof BLOCKCHAIN_INTERIOR_EXHIBITS)[number] | undefined {
  return BLOCKCHAIN_INTERIOR_EXHIBITS
    .filter(exhibit => nearInteriorPoint(player, exhibit.position, interactionRadius))
    .sort((a, b) => Math.hypot(player.x - a.position.x, player.y - a.position.y)
      - Math.hypot(player.x - b.position.x, player.y - b.position.y))[0];
}

function nearExit(): boolean {
  return nearInteriorPoint(player, exit, exitRadius);
}

function nearResearchDoor(): boolean {
  return nearInteriorPoint(player, BLOCKCHAIN_RESEARCH_INTERACTION, 44);
}

function enterResearchWing(): void {
  document.body.classList.add('leaving');
  setTimeout(() => location.assign('/blockchain-house/research'), reducedQuery.matches ? 0 : 160);
}

function returnToWorld(): void {
  document.body.classList.add('leaving');
  setTimeout(() => location.assign('/world?return=blockchain-house'), reducedQuery.matches ? 0 : 200);
}

function paragraph(text: string): HTMLParagraphElement {
  const node = document.createElement('p');
  node.textContent = text;
  return node;
}

function nearBriefing(): boolean {
  return nearInteriorPoint(player, BLOCKCHAIN_BRIEFING_INTERACTION, BLOCKCHAIN_BRIEFING_RADIUS);
}

/** Reuses the plaza tutorial canvas, dots and caption for the house briefing. */
function renderBriefing(): void {
  const slide = BLOCKCHAIN_BRIEFING_SLIDES[briefingIndex]!;
  const total = BLOCKCHAIN_BRIEFING_SLIDES.length;
  drawTutorialSlide(briefingCanvas, slide, reducedQuery.matches ? 0 : performance.now());
  briefingCaption.replaceChildren();
  const eyebrow = paragraph(`${tutorialStepLabel(briefingIndex, total)} · ${slide.eyebrow}`);
  eyebrow.className = 'eyebrow';
  const heading = document.createElement('h3');
  heading.textContent = slide.title;
  const summary = paragraph(slide.summary);
  summary.className = 'tutorial-summary';
  const points = document.createElement('ul');
  points.className = 'tutorial-points';
  for (const point of slide.points) {
    const item = document.createElement('li');
    item.textContent = point;
    points.append(item);
  }
  briefingCaption.append(eyebrow, heading, summary, paragraph(slide.body), points);
  briefingCounter.textContent = `${briefingIndex + 1} / ${total}`;
  briefingPrev.disabled = briefingIndex === 0;
  briefingNext.setAttribute('aria-label', briefingIndex === total - 1 ? 'Close briefing' : 'Next step');
  briefingStage.dataset.step = String(briefingIndex + 1);
  briefingCanvas.setAttribute('aria-label', `Illustrated ${tutorialStepLabel(briefingIndex, total).toLowerCase()}: ${slide.title}`);
  briefingDots.replaceChildren();
  for (let index = 0; index < total; index++) {
    const dot = document.createElement('i');
    if (index === briefingIndex) dot.className = 'is-current';
    else if (index < briefingIndex) dot.className = 'is-past';
    briefingDots.append(dot);
  }
}

function briefingLoop(): void {
  if (!briefingDialog.open) { briefingFrame = 0; return; }
  drawTutorialSlide(briefingCanvas, BLOCKCHAIN_BRIEFING_SLIDES[briefingIndex]!, reducedQuery.matches ? 0 : performance.now());
  briefingFrame = requestAnimationFrame(briefingLoop);
}

function openBriefing(): void {
  briefingIndex = 0;
  renderBriefing();
  if (!briefingDialog.open) briefingDialog.showModal();
  if (!briefingFrame) briefingFrame = requestAnimationFrame(briefingLoop);
  requestAnimationFrame(() => { if (briefingDialog.open) briefingCanvas.focus({ preventScroll: true }); });
}

function goBriefing(delta: number): void {
  const total = BLOCKCHAIN_BRIEFING_SLIDES.length;
  const destination = Math.max(0, Math.min(total - 1, briefingIndex + delta));
  if (destination === briefingIndex) {
    if (delta > 0) briefingDialog.close();
    return;
  }
  briefingIndex = destination;
  renderBriefing();
}

interface LiveSnapshot {
  generatedAt?: string;
  source?: { kind?: string; message?: string };
  leaderboard?: Array<{
    agentId: string; name: string; baseline?: boolean;
    roi?: number | null; decisions?: number;
    brier?: { score?: number | null; count?: number };
  }>;
  markets?: Array<{
    marketId: string; question: string; status?: string;
    impliedYes?: number | null; expiry?: string | null;
    trend?: { change24h?: number | null } | null;
  }>;
  commitments?: { hashed?: number; onChain?: number };
  verification?: {
    hashed?: number;
    onChain?: number;
    latest?: VerificationSummary | null;
    latestOnChain?: VerificationSummary | null;
  };
  scheduler?: { running?: boolean };
}

interface VerificationSummary {
  decisionId?: string;
  ok?: boolean;
  reason?: string | null;
  storedHash?: string;
  recomputedHash?: string;
  hashMatches?: boolean;
  memoMatches?: boolean | null;
  signature?: string | null;
  cluster?: string | null;
  finalized?: boolean;
  explorerUrl?: string | null;
  solscanUrl?: string | null;
  confirmationStatus?: string | null;
  finalizedAt?: string | null;
}

let exhibitRequest = 0;

function percent(value: number | null | undefined, digits = 1): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—';
}

function signed(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const points = value * 100;
  return `${points > 0 ? '+' : ''}${points.toFixed(1)} pts`;
}

/** Live, read-only research panel inside the Agent Markets station. */
async function renderAgentMarkets(target: HTMLDivElement, token: number): Promise<void> {
  const panel = document.createElement('div');
  panel.className = 'market-live';
  const loading = paragraph('Contacting the Agent Markets research service…');
  loading.className = 'market-live__status';
  panel.append(loading);
  target.append(panel);
  try {
    const response = await fetch('/api/agent-markets/v1/snapshot', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as LiveSnapshot;
    if (token !== exhibitRequest) return;
    panel.replaceChildren();

    const kind = data.source?.kind || 'unavailable';
    const head = document.createElement('div');
    head.className = 'market-live__head';
    const chip = document.createElement('span');
    chip.className = `market-live__chip ${kind}`;
    chip.textContent = kind === 'live' ? 'LIVE JUPITER DATA' : kind === 'stale' ? 'STALE SNAPSHOT' : 'DATA UNAVAILABLE';
    const updated = document.createElement('span');
    updated.textContent = data.generatedAt ? `checked ${new Date(data.generatedAt).toLocaleTimeString()}` : 'no timestamp';
    head.append(chip, updated);
    panel.append(head);

    if (kind === 'unavailable') {
      const note = paragraph(data.source?.message || 'Jupiter market data is currently unavailable. No cached price is being shown as live.');
      note.className = 'market-live__status';
      panel.append(note);
    }

    const grid = document.createElement('div');
    grid.className = 'market-live__agents';
    for (const agent of (data.leaderboard || []).slice(0, 4)) {
      const card = document.createElement('div');
      card.className = 'market-live__agent';
      const name = document.createElement('strong');
      name.textContent = agent.name;
      const meta = document.createElement('span');
      const brier = agent.brier?.count ? `Brier ${Number(agent.brier.score).toFixed(3)}` : 'no scored forecasts';
      meta.textContent = `${agent.baseline ? 'CONTROL' : 'MODEL'} · ${brier}`;
      const scores = document.createElement('span');
      scores.textContent = `ROI ${percent(agent.roi)} · ${agent.decisions ?? 0} decisions`;
      card.append(name, meta, scores);
      grid.append(card);
    }
    if (grid.childElementCount) panel.append(grid);

    const list = document.createElement('div');
    list.className = 'market-live__markets';
    for (const market of (data.markets || []).slice(0, 3)) {
      const row = document.createElement('div');
      row.className = 'market-live__market';
      const question = document.createElement('span');
      question.textContent = market.question;
      const price = document.createElement('span');
      price.className = 'market-live__price';
      price.textContent = `YES ${percent(market.impliedYes)} · 24h ${signed(market.trend?.change24h)}`;
      row.append(question, price);
      list.append(row);
    }
    if (list.childElementCount) panel.append(list);

    const footer = document.createElement('p');
    footer.className = 'market-live__footer';
    const hashed = data.commitments?.hashed ?? 0;
    const onChain = data.commitments?.onChain ?? 0;
    footer.textContent = `${hashed} hashed forecasts · ${onChain} Devnet commitments · ${data.scheduler?.running ? 'scheduler running' : 'scheduler idle'}`;
    panel.append(footer);

    const verification = data.verification?.latestOnChain || data.verification?.latest;
    if (verification) {
      const proof = document.createElement('div');
      proof.className = 'market-live__verification';
      const title = document.createElement('strong');
      title.textContent = onChain > 0 ? 'DEVNET MEMO VERIFICATION' : 'FORECAST HASH VERIFICATION';
      const status = document.createElement('span');
      status.textContent = `hash ${verification.hashMatches ? 'matches' : 'does not match'} · memo ${verification.memoMatches === true ? 'matches' : verification.memoMatches === false ? 'does not match' : 'not checked on chain'} · ${verification.confirmationStatus || verification.reason || 'not on chain'}`;
      proof.append(title, status);
      const hash = document.createElement('code');
      hash.textContent = (verification.storedHash || '').slice(0, 32);
      proof.append(hash);
      if (verification.signature) {
        const link = document.createElement('a');
        link.href = verification.solscanUrl || verification.explorerUrl || `https://solscan.io/tx/${verification.signature}?cluster=devnet`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'VIEW ON SOLSCAN →';
        proof.append(link);
      }
      const independent = document.createElement('a');
      independent.href = `/api/agent-markets/v1/verify/${encodeURIComponent(verification.decisionId || '')}`;
      independent.target = '_blank';
      independent.rel = 'noopener noreferrer';
      independent.textContent = 'INDEPENDENT VERIFICATION API →';
      proof.append(independent);
      panel.append(proof);
    }
  } catch {
    if (token !== exhibitRequest) return;
    panel.replaceChildren();
    const note = paragraph('Live agent research is unavailable right now. The terminal shows the last saved snapshot when the service reconnects; no price or return is invented here.');
    note.className = 'market-live__status';
    panel.append(note);
  }
}

function showExhibit(id: string): void {
  const exhibit = blockchainExhibitById(id);
  if (!exhibit) return;
  exhibitRequest += 1;
  const token = exhibitRequest;
  activeExhibit = id;
  title.textContent = exhibit.label;
  summary.textContent = exhibit.summary;
  body.replaceChildren(...exhibit.body.map(paragraph));
  actions.replaceChildren();
  if (exhibit.link) {
    const link = document.createElement('a');
    link.className = 'button primary';
    link.href = exhibit.link.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = exhibit.link.label;
    actions.append(link);
  }
  if (id === 'agent-markets') {
    void renderAgentMarkets(body, token);
    const briefing = document.createElement('button');
    briefing.type = 'button';
    briefing.className = 'button';
    briefing.textContent = 'OPEN HOUSE BRIEFING →';
    briefing.addEventListener('click', openBriefing);
    actions.append(briefing);
  }
  const note = paragraph('Read-only exhibit. No wallet connection or transaction signature request is made.');
  note.className = 'blockchain-disclaimer';
  body.append(note);
}

function showDirectory(): void {
  activeExhibit = null;
  exhibitRequest += 1;
  title.textContent = 'READ-ONLY EXHIBITS';
  summary.textContent = 'Six stations line the hall. Walk close to one and press E, Enter or READ. The cyan door on the east wall opens the connected Agent Markets research wing.';
  body.replaceChildren();
  actions.replaceChildren();
  const list = document.createElement('div');
  list.className = 'blockchain-directory';
  for (const exhibit of BLOCKCHAIN_EXHIBITS) {
    const row = document.createElement('p');
    row.innerHTML = `<span class="dot ${exhibit.accent}"></span>${exhibit.label}`;
    list.append(row);
  }
  body.append(list);
  const wing = document.createElement('a');
  wing.className = 'button primary';
  wing.href = '/blockchain-house/research';
  wing.textContent = 'ENTER RESEARCH WING →';
  actions.append(wing);
  const briefing = document.createElement('button');
  briefing.type = 'button';
  briefing.className = 'button';
  briefing.textContent = 'OPEN RESEARCH BRIEFING →';
  briefing.addEventListener('click', openBriefing);
  actions.append(briefing);
}

function interact(): void {
  const exhibit = nearestExhibit();
  if (exhibit) {
    showExhibit(exhibit.id);
    return;
  }
  if (nearBriefing()) {
    openBriefing();
    return;
  }
  if (nearResearchDoor()) {
    enterResearchWing();
    return;
  }
  if (nearExit()) {
    returnToWorld();
    return;
  }
  showDirectory();
}

function updatePrompt(): void {
  const exhibit = nearestExhibit();
  if (exhibit) {
    prompt.hidden = false;
    prompt.textContent = `E · ${exhibit.label}`;
  } else if (nearBriefing()) {
    prompt.hidden = false;
    prompt.textContent = 'E · OPEN RESEARCH BRIEFING';
  } else if (nearResearchDoor()) {
    prompt.hidden = false;
    prompt.textContent = 'E · ENTER AGENT MARKETS RESEARCH WING';
  } else if (nearExit()) {
    prompt.hidden = false;
    prompt.textContent = 'E · RETURN TO LAST SEAT';
  } else {
    prompt.hidden = true;
  }
}

function drawVisitor(): void {
  const c = context;
  const bob = moving && !reducedQuery.matches ? Math.round(Math.sin(walkPhase / 90) * 1.5) : 0;
  const x = Math.round(player.x), y = Math.round(player.y);
  c.fillStyle = 'rgba(8,16,14,.4)';
  c.beginPath(); c.ellipse(x, y + 7, 13, 5, 0, 0, Math.PI * 2); c.fill();
  // Boots, cloak and shoulders in the same hard-edged pixel language as the
  // overworld avatar.
  c.fillStyle = '#3d3227'; c.fillRect(x - 7, y + 1, 5, 6); c.fillRect(x + 2, y + 1, 5, 6);
  c.fillStyle = '#2f5d4a'; c.fillRect(x - 9, y - 16 + bob, 18, 18);
  c.fillStyle = '#3f7358'; c.fillRect(x - 7, y - 14 + bob, 14, 12);
  c.fillStyle = '#d8bd73'; c.fillRect(x - 9, y - 6 + bob, 18, 2);
  c.fillStyle = '#e6b78d'; c.fillRect(x - 5, y - 24 + bob, 10, 9);
  c.fillStyle = '#6b4a2f'; c.fillRect(x - 6, y - 26 + bob, 12, 5);
  c.fillStyle = '#2a211a';
  if (facing === 'left') { c.fillRect(x - 4, y - 21 + bob, 2, 2); }
  else if (facing === 'right') { c.fillRect(x + 2, y - 21 + bob, 2, 2); }
  else { c.fillRect(x - 3, y - 21 + bob, 2, 2); c.fillRect(x + 2, y - 21 + bob, 2, 2); }
  // A small cyan lamp on the shoulder identifies the visitor in the warm hall.
  c.fillStyle = '#8fc8dd'; c.fillRect(x + (facing === 'left' ? -12 : 9), y - 12 + bob, 4, 5);
  c.fillStyle = '#d8f2fb'; c.fillRect(x + (facing === 'left' ? -11 : 10), y - 11 + bob, 2, 2);
}

function draw(): void {
  const time = performance.now();
  const reduced = reducedQuery.matches;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.imageSmoothingEnabled = false;
  context.drawImage(base, 0, 0);
  paintBlockchainInteriorAmbient(context, time, reduced);

  // A quiet ring marks the station within reach without turning the hall into
  // a debug overlay.
  const exhibit = nearestExhibit();
  if (exhibit) {
    const pulse = reduced ? 0 : Math.round(Math.sin(time / 260) * 2);
    context.strokeStyle = exhibit.accent === 'cyan' ? '#8fc8dd' : exhibit.accent === 'violet' ? '#b39ad6' : '#e7b56b';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(exhibit.position.x, exhibit.position.y + 4, 20 + pulse, 8 + pulse, 0, 0, Math.PI * 2);
    context.stroke();
  }
  // The briefing lectern gets the same quiet reach ring as a station.
  if (nearBriefing()) {
    const pulse = reduced ? 0 : Math.round(Math.sin(time / 300) * 2);
    context.strokeStyle = '#e7b56b';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(BLOCKCHAIN_BRIEFING_INTERACTION.x, BLOCKCHAIN_BRIEFING_INTERACTION.y + 4, 18 + pulse, 7 + pulse, 0, 0, Math.PI * 2);
    context.stroke();
  }
  // The exit breathes gently so the way out is always legible.
  const exitPulse = reduced ? 0 : Math.round(Math.sin(time / 420) * 2);
  context.strokeStyle = '#8fc8dd88';
  context.lineWidth = 2;
  context.beginPath();
  context.ellipse(exit.x, exit.y + 6, 26 + exitPulse, 10 + exitPulse, 0, 0, Math.PI * 2);
  context.stroke();

  drawVisitor();
  updatePrompt();
}

let previous = performance.now();
function frame(now: number): void {
  const delta = Math.min(48, now - previous);
  previous = now;
  let dx = 0, dy = 0;
  if (held.has('w') || held.has('arrowup')) dy -= 1;
  if (held.has('s') || held.has('arrowdown')) dy += 1;
  if (held.has('a') || held.has('arrowleft')) dx -= 1;
  if (held.has('d') || held.has('arrowright')) dx += 1;
  if (dx || dy) {
    clickTarget = null;
    if (dx < 0) facing = 'left'; else if (dx > 0) facing = 'right'; else if (dy < 0) facing = 'up'; else facing = 'down';
    const length = Math.hypot(dx, dy);
    move(dx / length * SPEED * delta / 1000, dy / length * SPEED * delta / 1000);
    walkPhase += delta;
    moving = true;
  } else if (clickTarget) {
    const tx = clickTarget.x - player.x, ty = clickTarget.y - player.y;
    const distance = Math.hypot(tx, ty);
    if (distance < 5) {
      clickTarget = null;
      moving = false;
    } else {
      if (Math.abs(tx) > Math.abs(ty)) facing = tx < 0 ? 'left' : 'right';
      else facing = ty < 0 ? 'up' : 'down';
      const step = SPEED * delta / 1000;
      const before = { ...player };
      move(tx / distance * step, ty / distance * step);
      if (Math.abs(player.x - before.x) < 0.01 && Math.abs(player.y - before.y) < 0.01) clickTarget = null;
      walkPhase += delta;
      moving = true;
    }
  } else {
    moving = false;
  }
  draw();
  requestAnimationFrame(frame);
}

window.addEventListener('keydown', event => {
  if (['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) return;
  if (briefingDialog.open) return;
  const key = event.key.toLowerCase();
  if (key === 'e' || key === 'enter' || key === ' ') {
    event.preventDefault();
    if (!event.repeat) interact();
    return;
  }
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
    event.preventDefault();
    held.add(key);
  }
});
window.addEventListener('keyup', event => { held.delete(event.key.toLowerCase()); });
window.addEventListener('blur', () => held.clear());

canvas.addEventListener('pointerdown', event => {
  canvas.focus();
  const rect = canvas.getBoundingClientRect();
  clickTarget = {
    x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * HEIGHT,
  };
});

document.querySelectorAll<HTMLButtonElement>('[data-move]').forEach(control => {
  const key = control.dataset.move === 'up' ? 'w' : control.dataset.move === 'down' ? 's'
    : control.dataset.move === 'left' ? 'a' : 'd';
  control.addEventListener('pointerdown', event => { event.preventDefault(); held.add(key); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    control.addEventListener(type, () => held.delete(key));
});
document.querySelector<HTMLButtonElement>('[data-interact]')?.addEventListener('click', event => {
  event.preventDefault();
  interact();
});

briefingPrev.addEventListener('click', () => goBriefing(-1));
briefingNext.addEventListener('click', () => goBriefing(1));
briefingClose.addEventListener('click', () => briefingDialog.close());
briefingDialog.addEventListener('close', () => {
  if (briefingFrame) { cancelAnimationFrame(briefingFrame); briefingFrame = 0; }
  canvas.focus({ preventScroll: true });
});
briefingDialog.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft') { event.preventDefault(); goBriefing(-1); }
  else if (event.key === 'ArrowRight') { event.preventDefault(); goBriefing(1); }
});

// Keep the read-only promise visible even if someone lands here directly.
hint.textContent = reducedQuery.matches
  ? 'WASD / arrows move · E read, open the briefing or enter the research wing · motion reduced'
  : 'WASD / arrows move · E read, open the briefing or enter the research wing · or tap the floor to walk';

showDirectory();
draw();
requestAnimationFrame(frame);
