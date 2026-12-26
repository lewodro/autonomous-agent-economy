import { appearanceSprites, parseAppearance } from './appearance.js';
import { readAudioPreferences, saveAudioPreferences, type AudioPreferences } from './audio-prefs.js';
import { createAuth, FarmClient, type FarmAccount } from './farm.js';
import { parseGraphicsQuality, resolveGraphicsQuality, saveGraphicsPreference } from './graphics-prefs.js';
import { VISITOR_SPRITES } from './visitor-sprites.js';

function setupSettings(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#entry-settings')!;
  const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-quality]')];
  const override = parseGraphicsQuality(new URLSearchParams(location.search).get('quality'));
  const paint = () => {
    const quality = resolveGraphicsQuality(override);
    document.body.dataset.quality = quality;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.quality === quality));
    document.querySelector('#entry-quality-note')!.textContent = override
      ? 'This link overrides graphics for this visit. Changes are saved for future visits.'
      : { low: 'Prioritizes performance and stills the entry scene.', balanced: 'Full city lighting without the cinematic film pass.', high: 'Sharper shadows and cinematic lighting on supported hardware.' }[quality];
  };
  for (const button of buttons) button.onclick = () => {
    const quality = parseGraphicsQuality(button.dataset.quality);
    if (quality) saveGraphicsPreference(quality);
    paint();
  };
  paint();
  const prefs = readAudioPreferences();
  for (const slider of dialog.querySelectorAll<HTMLInputElement>('[data-audio]')) {
    const key = slider.dataset.audio as Exclude<keyof AudioPreferences, 'muted'>;
    slider.value = String(prefs[key]);
    slider.oninput = () => { prefs[key] = +slider.value; saveAudioPreferences(prefs); };
  }
  const mute = dialog.querySelector<HTMLInputElement>('#entry-mute')!;
  mute.checked = prefs.muted;
  mute.onchange = () => { prefs.muted = mute.checked; saveAudioPreferences(prefs); };
  document.querySelector<HTMLButtonElement>('#entry-settings-open')!.onclick = () => dialog.showModal();
}

async function showSavedCharacter(account: FarmAccount): Promise<void> {
  const summary = document.getElementById('entry-character')!;
  document.getElementById('entry-name')!.textContent = account.display_name;
  const detail = [`Level ${account.level}`, `${account.xp} XP`];
  if (account.cave?.deepest_depth) detail.push(`Depth ${account.cave.deepest_depth}`);
  document.getElementById('entry-progress')!.textContent = detail.join(' · ');
  summary.hidden = false;
  const canvas = document.querySelector<HTMLCanvasElement>('#entry-avatar')!;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const appearance = parseAppearance(account.profile?.appearance);
  const preset = VISITOR_SPRITES.find(sprite => sprite.id === account.profile?.avatar);
  ctx.imageSmoothingEnabled = false;
  if (appearance) {
    const sheet = await appearanceSprites.loadSheet(appearance);
    if (!sheet) return;
    ctx.drawImage(sheet, 0, 0, 32, 32, 0, 0, canvas.width, canvas.height);
  } else if (preset?.preview) {
    const image = new Image(); image.src = preset.preview;
    try { await image.decode(); } catch { return; }
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } else return;
  canvas.hidden = false;
}

function startLandingEntry(): void {
  if (!document.getElementById('enter-card')) return;
  setupSettings();
  const login = document.querySelector<HTMLButtonElement>('#enter-google')!;
  const guest = document.querySelector<HTMLButtonElement>('#enter-guest')!;
  const label = document.getElementById('enter-google-label')!;
  const note = document.getElementById('enter-note')!;
  const farm = new FarmClient();
  let signedIn = false, configured = false, busy = false;
  const setNote = (message: string, tone: 'info' | 'good' | 'warn' = 'info') => {
    note.textContent = message;
    note.dataset.tone = tone;
  };
  const enter = (channel: 'guest' | 'account') => {
    const next = new URL('/world', location.origin);
    next.searchParams.set('enter', channel);
    const override = parseGraphicsQuality(new URLSearchParams(location.search).get('quality'));
    if (override) next.searchParams.set('quality', override);
    location.assign(next);
  };
  const config = fetch('/api/world/auth', { signal: AbortSignal.timeout(5000) })
    .then(async response => response.ok ? await response.json() as { configured: boolean; publishable_key: string | null } : null)
    .catch(() => null);
  const auth = createAuth(async () => await config ?? { configured: false, publishable_key: null });
  // Resolve the farm read (and any visitor cookie it sets) before navigation or Clerk linking.
  const ready = Promise.all([farm.load().catch(() => null), config]).then(([snapshot, cfg]) => {
    configured = Boolean(cfg?.configured && cfg.publishable_key);
    const account = snapshot?.account;
    if (account?.signed_in) {
      signedIn = true;
      label.textContent = account.display_name ? `Continue as ${account.display_name}` : 'Continue with your account';
      guest.classList.replace('btn--primary', 'btn--outline');
      login.classList.replace('btn--outline', 'btn--primary');
      login.parentElement?.prepend(login);
      setNote('Play as Guest signs out of your saved world account on this browser. Your progress stays saved.', 'good');
      void showSavedCharacter(account);
    } else if (configured) setNote('Guest progress stays in this browser. Sign in to play across devices.');
    else setNote('Sign-in is unavailable here. Guest play works and saves in this browser.');
    login.disabled = busy || (!signedIn && !configured);
    return snapshot;
  });
  function lock(): boolean {
    if (busy) return false;
    busy = guest.disabled = login.disabled = true;
    return true;
  }
  function unlock(): void {
    busy = guest.disabled = false;
    login.disabled = !signedIn && !configured;
  }
  guest.onclick = async () => {
    if (!lock()) return;
    const snapshot = await ready;
    try {
      // If the lookup failed, clear the world account cookie before choosing guest.
      if (signedIn || !snapshot) await auth.signOut({ requireWorldLogout: true });
      enter('guest');
    } catch { unlock(); setNote('Could not switch to guest. Please try again.', 'warn'); }
  };
  login.onclick = async () => {
    if (!lock()) return;
    if (signedIn) { enter('account'); return; }
    setNote('Opening sign-in…');
    try {
      if (await auth.signIn()) { enter('account'); return; }
      setNote('Sign-in did not complete. Try again or play as a guest.', 'warn');
    } catch (error) { setNote(error instanceof Error ? error.message : 'Sign-in failed. Try again or play as a guest.', 'warn'); }
    unlock();
  };
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}

startLandingEntry();
