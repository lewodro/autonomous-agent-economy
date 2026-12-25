/**
 * First-open entry gate for the Last Seat landing page.
 *
 * Guests enter the shared world with a browser-scoped temporary account;
 * "Continue with Google" opens Clerk when the deployment is configured and
 * links the temporary account to a durable Last Seat user before entering.
 * The chosen channel is remembered so /world can skip its in-game character
 * dialog and go straight into play.
 */
import { createAuth } from './farm.js';

export interface WorldEntrySnapshot {
  account?: {
    signed_in?: boolean;
    display_name?: string | null;
  } | null;
}

const ENTRY_KEY = 'lastseat-entry-v1';
type EntryChannel = 'guest' | 'account';

function rememberEntry(channel: EntryChannel): void {
  try { localStorage.setItem(ENTRY_KEY, channel); } catch { /* storage is optional */ }
}

function enterWorld(channel: EntryChannel): void {
  rememberEntry(channel);
  location.assign(`/world?enter=${channel}`);
}

export function startLandingEntry(doc: Document = document): void {
  if (!doc.getElementById('enter-card')) return;
  const google = doc.getElementById('enter-google') as HTMLButtonElement | null;
  const googleLabel = doc.getElementById('enter-google-label');
  const guest = doc.getElementById('enter-guest') as HTMLButtonElement | null;
  const note = doc.getElementById('enter-note');
  const title = doc.getElementById('enter-title');
  const lede = doc.getElementById('enter-lede');

  const setNote = (text: string, tone: 'info' | 'good' | 'warn' | '' = ''): void => {
    if (!note) return;
    note.textContent = text;
    if (tone) note.dataset.tone = tone; else delete note.dataset.tone;
  };

  let configured = false;
  let signedIn = false;

  guest?.addEventListener('click', () => enterWorld('guest'));

  const auth = createAuth(async () => {
    const response = await fetch('/api/world/auth', { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Sign-in service unavailable');
    return await response.json() as { configured: boolean; publishable_key: string | null };
  });

  google?.addEventListener('click', async () => {
    if (signedIn) { enterWorld('account'); return; }
    if (!configured || !google) return;
    google.disabled = true;
    setNote('Opening Google sign-in…', 'info');
    try {
      const signed = await auth.signIn();
      if (signed) {
        signedIn = true;
        setNote('Signed in. Opening the world…', 'good');
        enterWorld('account');
      } else {
        google.disabled = false;
        setNote('Sign-in did not complete. You can continue as a guest.', 'warn');
      }
    } catch (error) {
      google.disabled = false;
      setNote(error instanceof Error ? error.message : 'Sign-in failed. You can continue as a guest.', 'warn');
    }
  });

  async function initialise(): Promise<void> {
    let snapshot: WorldEntrySnapshot | null = null;
    let config: { configured?: boolean; publishable_key?: string | null } | null = null;
    try {
      const [snapshotResponse, configResponse] = await Promise.all([
        fetch('/api/world/farm', { credentials: 'same-origin', signal: AbortSignal.timeout(7000) }).catch(() => null),
        fetch('/api/world/auth', { credentials: 'same-origin', signal: AbortSignal.timeout(5000) }).catch(() => null),
      ]);
      if (snapshotResponse?.ok) snapshot = await snapshotResponse.json() as WorldEntrySnapshot;
      if (configResponse?.ok) config = await configResponse.json() as { configured?: boolean; publishable_key?: string | null };
    } catch { /* stay on guest fallback */ }

    configured = Boolean(config?.configured && config?.publishable_key);
    signedIn = Boolean(snapshot?.account?.signed_in);
    if (!google) return;
    if (signedIn) {
      const name = String(snapshot?.account?.display_name || '').trim();
      google.disabled = false;
      if (googleLabel) googleLabel.textContent = name ? `Continue as ${name}` : 'Continue with your account';
      setNote('Signed in. Your character, credits, farm and cave progress follow your account.', 'good');
      if (title) title.textContent = 'Welcome back';
      if (lede) lede.textContent = 'Your account is linked. Enter the shared world, or continue as a guest on this browser instead.';
    } else if (configured) {
      google.disabled = false;
      setNote('Continue with Google to save your character, farm, cave progress and credits across devices.', 'info');
    } else {
      google.disabled = true;
      setNote('Google sign-in is not configured on this deployment yet — guest play works fully and saves in this browser.', 'info');
    }
  }

  void initialise();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => startLandingEntry(), { once: true });
  else startLandingEntry();
}
