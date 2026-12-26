const key = 'aftergrowth-audio-v1';
const defaults = { music: 45, effects: 62, footsteps: 65, ambience: 68, muted: false };
export type AudioPreferences = typeof defaults;

export function readAudioPreferences(): AudioPreferences {
  const prefs = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    for (const channel of ['music', 'effects', 'footsteps', 'ambience'] as const) {
      if (Number.isFinite(saved?.[channel])) prefs[channel] = Math.max(0, Math.min(100, saved[channel]));
    }
    prefs.muted = saved?.muted === true;
  } catch { /* storage is optional */ }
  return prefs;
}

export function saveAudioPreferences(prefs: AudioPreferences): void {
  try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* storage is optional */ }
}
