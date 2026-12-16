/**
 * Which world view should be used?
 *
 * First person is the primary experience. The overhead Canvas map is the
 * explicit legacy/accessibility choice and the automatic fallback when WebGL 2
 * is unavailable or the browser reports a major performance caveat. An
 * explicit `?view=city` request may relax that caveat so a user can try 3D
 * anyway, but it still falls back if WebGL 2 cannot be created at all.
 */
export type WorldView = 'city' | 'map';

export function preferredWorldView({ requested = null, stored = null, strictWebgl = false, relaxedWebgl = strictWebgl }: {
  requested?: string | null;
  stored?: string | null;
  strictWebgl?: boolean;
  relaxedWebgl?: boolean;
}): WorldView {
  if (requested === 'map') return 'map';
  if (requested !== 'city' && stored === 'map') return 'map';
  if (requested === 'city') return relaxedWebgl ? 'city' : 'map';
  return strictWebgl ? 'city' : 'map';
}
