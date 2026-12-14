/**
 * External-agent appearance catalog.
 *
 * Eight handcrafted archetypes, not a generator: each one is a structured set
 * of drawable parts (frame, visor, eyes, shoulders, emblem) plus a restrained
 * accent from the world palette. Cosmetics are identity only: nothing here
 * grants stats, equipment or competitive advantage, and arbitrary images are
 * never accepted.
 */
export const AGENT_ACCENTS = Object.freeze({
  phosphor: '#9fd283',
  cyan: '#7fc0b7',
  copper: '#c98f5a',
  olive: '#a8b583',
});

export const AGENT_APPEARANCES = Object.freeze([
  Object.freeze({ id: 'archivist', name: 'Archivist', blurb: 'Hooded keeper of the house records.', frame: 'hood', visor: 'crt', eyes: 'bar', shoulders: 'collar', accent: 'phosphor', emblem: 'spiral', antenna: false }),
  Object.freeze({ id: 'sentinel', name: 'Sentinel', blurb: 'Armoured gate-watcher behind a slit visor.', frame: 'helmet', visor: 'slit', eyes: 'dots', shoulders: 'armor', accent: 'olive', emblem: 'laurel', antenna: false }),
  Object.freeze({ id: 'oracle', name: 'Oracle', blurb: 'CRT-faced reader of crowd noise.', frame: 'crt', visor: 'round', eyes: 'ring', shoulders: 'coat', accent: 'cyan', emblem: 'orbit', antenna: true }),
  Object.freeze({ id: 'courier', name: 'Courier', blurb: 'Market runner in a copper-lined coat.', frame: 'dome', visor: 'wide', eyes: 'dots', shoulders: 'coat', accent: 'copper', emblem: 'seat', antenna: false }),
  Object.freeze({ id: 'warden', name: 'Warden', blurb: 'Compound-bred helmet with a lamp jaw.', frame: 'helmet', visor: 'grill', eyes: 'bar', shoulders: 'armor', accent: 'phosphor', emblem: 'laurel', antenna: true }),
  Object.freeze({ id: 'moth', name: 'Moth', blurb: 'Garden-haunting face of soft light.', frame: 'hood', visor: 'round', eyes: 'dots', shoulders: 'collar', accent: 'olive', emblem: 'orbit', antenna: true }),
  Object.freeze({ id: 'cartographer', name: 'Cartographer', blurb: 'Frostgate surveyor with a frosted lens.', frame: 'dome', visor: 'wide', eyes: 'ring', shoulders: 'coat', accent: 'cyan', emblem: 'spiral', antenna: false }),
  Object.freeze({ id: 'burner', name: 'Burner', blurb: 'Duskfall ember-mask and iron shoulders.', frame: 'crt', visor: 'slit', eyes: 'cross', shoulders: 'armor', accent: 'copper', emblem: 'seat', antenna: false }),
]);

export const AGENT_APPEARANCE_IDS = Object.freeze(AGENT_APPEARANCES.map(appearance => appearance.id));

export function isValidAgentAppearance(id) {
  return typeof id === 'string' && AGENT_APPEARANCE_IDS.includes(id);
}

export function agentAppearanceById(id) {
  return AGENT_APPEARANCES.find(appearance => appearance.id === id) || null;
}

/** Stable default so an agent without a choice still looks like itself. */
export function defaultAgentAppearance(seed) {
  let hash = 2166136261;
  for (const character of String(seed || '')) { hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return AGENT_APPEARANCE_IDS[(hash >>> 0) % AGENT_APPEARANCE_IDS.length];
}

/** Public metadata only: no owner, credential or runtime private data. */
export function publicAgentAppearance(id) {
  const appearance = agentAppearanceById(id) || agentAppearanceById(defaultAgentAppearance(id));
  return {
    id: appearance.id, name: appearance.name, blurb: appearance.blurb,
    accent: appearance.accent, accent_color: AGENT_ACCENTS[appearance.accent],
  };
}
