export const GRAPHICS_QUALITIES = ['low', 'balanced', 'high'] as const;
export type GraphicsQuality = typeof GRAPHICS_QUALITIES[number];
const key = 'lastseat-graphics-v1';

export function parseGraphicsQuality(value: unknown): GraphicsQuality | null {
  return value === 'low' || value === 'balanced' || value === 'high' ? value : null;
}

export function readGraphicsPreference(storageKey = key): GraphicsQuality | null {
  try { return parseGraphicsQuality(localStorage.getItem(storageKey)); } catch { return null; }
}

export function resolveGraphicsQuality(override: unknown, fallback?: GraphicsQuality | null): GraphicsQuality {
  return parseGraphicsQuality(override) ?? readGraphicsPreference() ?? fallback
    ?? (matchMedia('(pointer: coarse)').matches ? 'low' : 'balanced');
}

export function saveGraphicsPreference(quality: GraphicsQuality): void {
  try { localStorage.setItem(key, quality); } catch { /* storage is optional */ }
}
