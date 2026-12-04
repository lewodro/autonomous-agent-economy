/**
 * First-visit region reveals. This is presentation only: it reads and writes a
 * tiny browser-local "seen" list, never gameplay, discovery or server state.
 *
 * The overlay is built on demand so every page that imports the helper gets the
 * same sequence without new markup. Reduced-motion users get a short static
 * card instead of the drifting, sweeping animation.
 */
import { trophyCanvas } from './trophy-art.js';

export type RegionRevealId = 'frostgate' | 'duskfall';

export interface RegionRevealTheme {
  id: RegionRevealId;
  eyebrow: string;
  title: string;
  subtitle: string;
  note: string;
  icon: string;
  /** CSS colours consumed by .region-reveal. */
  accent: string;
  glow: string;
  ink: string;
  deep: string;
}

export const REGION_REVEALS: Readonly<Record<RegionRevealId, RegionRevealTheme>> = Object.freeze({
  frostgate: {
    id: 'frostgate',
    eyebrow: 'NEW REGION · NORTHERN PASS',
    title: 'FROSTGATE',
    subtitle: 'THE MOUNTAIN REMEMBERS',
    note: 'Snow closes over your tracks. Somewhere above, a brazier is still burning.',
    icon: 'trophy:mountain',
    accent: '#a7e4f4', glow: '#2d7f9c', ink: '#eefaff', deep: '#0a1c24',
  },
  duskfall: {
    id: 'duskfall',
    eyebrow: 'NEW REGION · SOUTHERN VERGE',
    title: 'DUSKFALL',
    subtitle: 'THE GATE KEEPS ITS OWN TIME',
    note: 'Violet light pools between the stones. The barred gate watches you back.',
    icon: 'trophy:gate',
    accent: '#cdb6ec', glow: '#5f3f86', ink: '#f6efff', deep: '#160f22',
  },
});

export const REVEAL_STORAGE_KEY = 'agent-world-region-reveals-v1';
const VALID: ReadonlySet<string> = new Set(Object.keys(REGION_REVEALS));

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
export function parseRevealedRegions(value: unknown): RegionRevealId[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: RegionRevealId[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !VALID.has(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item as RegionRevealId);
  }
  return result;
}
export function loadRevealedRegions(storage: StorageLike | null = browserStorage()): Set<RegionRevealId> {
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(REVEAL_STORAGE_KEY);
    return new Set(raw ? parseRevealedRegions(JSON.parse(raw)) : []);
  } catch {
    return new Set();
  }
}
export function markRegionRevealed(id: RegionRevealId, storage: StorageLike | null = browserStorage()): void {
  const seen = loadRevealedRegions(storage);
  seen.add(id);
  try {
    storage?.setItem(REVEAL_STORAGE_KEY, JSON.stringify([...seen]));
  } catch {
    // Private browsing can reject writes; the reveal still plays once per load.
  }
}
export function hasRevealedRegion(id: RegionRevealId, storage: StorageLike | null = browserStorage()): boolean {
  return loadRevealedRegions(storage).has(id);
}

export interface RegionRevealOptions {
  /** Play even if this browser has seen the reveal before (lab/debug only). */
  force?: boolean;
  reducedMotion?: boolean;
  /** Visible hold before the fade-out; defaults to 4s (2.4s reduced). */
  durationMs?: number;
}

let activeCleanup: (() => void) | null = null;

/**
 * Plays the reveal and resolves `true` when it finishes, or `false` when this
 * browser has already seen it. The seen flag is written before the animation
 * so a reload mid-reveal cannot replay it forever.
 */
export function showRegionReveal(id: RegionRevealId, options: RegionRevealOptions = {}): Promise<boolean> {
  const theme = REGION_REVEALS[id];
  if (!theme) return Promise.resolve(false);
  if (typeof document === 'undefined' || typeof window === 'undefined') return Promise.resolve(false);
  if (!options.force && hasRevealedRegion(id)) return Promise.resolve(false);
  markRegionRevealed(id);
  activeCleanup?.();

  const reduced = options.reducedMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = options.durationMs ?? (reduced ? 2_400 : 4_000);

  const root = document.createElement('div');
  root.className = 'region-reveal';
  root.dataset.regionReveal = id;
  root.dataset.region = id;
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-label', `${theme.title}. ${theme.subtitle}`);
  root.style.setProperty('--reveal-accent', theme.accent);
  root.style.setProperty('--reveal-glow', theme.glow);
  root.style.setProperty('--reveal-ink', theme.ink);
  root.style.setProperty('--reveal-deep', theme.deep);
  root.style.setProperty('--reveal-hold', `${duration}ms`);

  const grain = document.createElement('div');
  grain.className = 'region-reveal__grain';
  grain.setAttribute('aria-hidden', 'true');

  const frame = document.createElement('div');
  frame.className = 'region-reveal__frame';

  const eyebrow = document.createElement('p');
  eyebrow.className = 'region-reveal__eyebrow';
  eyebrow.textContent = theme.eyebrow;

  const sigil = document.createElement('div');
  sigil.className = 'region-reveal__sigil';
  sigil.append(trophyCanvas(theme.icon, 5));

  const title = document.createElement('h2');
  title.className = 'region-reveal__title';
  title.textContent = theme.title;

  const subtitle = document.createElement('p');
  subtitle.className = 'region-reveal__subtitle';
  subtitle.textContent = theme.subtitle;

  const rule = document.createElement('span');
  rule.className = 'region-reveal__rule';
  rule.setAttribute('aria-hidden', 'true');

  const note = document.createElement('p');
  note.className = 'region-reveal__note';
  note.textContent = theme.note;

  frame.append(eyebrow, sigil, title, subtitle, rule, note);
  root.append(grain, frame);
  document.body.append(root);

  let finished = false;
  let holdTimer = 0;
  let removeTimer = 0;
  const cleanup = (): void => {
    if (holdTimer) window.clearTimeout(holdTimer);
    if (removeTimer) window.clearTimeout(removeTimer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onSkip, true);
    root.remove();
    if (activeCleanup === cleanup) activeCleanup = null;
  };
  const finish = (): void => {
    if (finished) return;
    finished = true;
    window.clearTimeout(holdTimer);
    root.classList.add('is-leaving');
    removeTimer = window.setTimeout(() => {
      cleanup();
      resolve(true);
    }, reduced ? 0 : 620);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') finish();
  };
  const onSkip = (): void => finish();
  let resolve: (value: boolean) => void = () => undefined;
  const done = new Promise<boolean>(settle => { resolve = settle; });

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onSkip, true);
  activeCleanup = cleanup;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.add('is-visible'));
  });
  holdTimer = window.setTimeout(finish, duration);
  return done;
}
