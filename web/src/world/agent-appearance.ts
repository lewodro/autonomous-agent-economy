/**
 * Browser copy of the external-agent appearance catalog in
 * src/agent-appearance.js. The two lists are compared by a unit test; keep
 * edits in sync. Cosmetics are identity only and never affect competition.
 */
export type AgentAccent = 'phosphor' | 'cyan' | 'copper' | 'olive';
export type AgentFrame = 'hood' | 'helmet' | 'crt' | 'dome';
export type AgentVisor = 'wide' | 'slit' | 'round' | 'grill' | 'crt';
export type AgentEyes = 'bar' | 'dots' | 'ring' | 'cross';
export type AgentShoulders = 'armor' | 'coat' | 'collar';
export type AgentEmblem = 'spiral' | 'laurel' | 'orbit' | 'seat';
export interface AgentAppearance {
  id: string; name: string; blurb: string; frame: AgentFrame; visor: AgentVisor;
  eyes: AgentEyes; shoulders: AgentShoulders; accent: AgentAccent; emblem: AgentEmblem; antenna: boolean; sprite: string;
}

export const AGENT_ACCENTS: Readonly<Record<AgentAccent, string>> = Object.freeze({
  phosphor: '#9fd283', cyan: '#7fc0b7', copper: '#c98f5a', olive: '#a8b583',
});

export const AGENT_APPEARANCES: ReadonlyArray<AgentAppearance> = Object.freeze([
  { id: 'archivist', name: 'Archivist', blurb: 'Hooded keeper of the house records.', frame: 'hood', visor: 'crt', eyes: 'bar', shoulders: 'collar', accent: 'phosphor', emblem: 'spiral', antenna: false, sprite: 'assets/agents/18-observer.png' },
  { id: 'sentinel', name: 'Sentinel', blurb: 'Armoured gate-watcher behind a slit visor.', frame: 'helmet', visor: 'slit', eyes: 'dots', shoulders: 'armor', accent: 'olive', emblem: 'laurel', antenna: false, sprite: 'assets/agents/05-defender.png' },
  { id: 'oracle', name: 'Oracle', blurb: 'CRT-faced reader of crowd noise.', frame: 'crt', visor: 'round', eyes: 'ring', shoulders: 'coat', accent: 'cyan', emblem: 'orbit', antenna: true, sprite: 'assets/agents/13-quant.png' },
  { id: 'courier', name: 'Courier', blurb: 'Market runner in a copper-lined coat.', frame: 'dome', visor: 'wide', eyes: 'dots', shoulders: 'coat', accent: 'copper', emblem: 'seat', antenna: false, sprite: 'assets/agents/02-trader.png' },
  { id: 'warden', name: 'Warden', blurb: 'Compound-bred helmet with a lamp jaw.', frame: 'helmet', visor: 'grill', eyes: 'bar', shoulders: 'armor', accent: 'phosphor', emblem: 'laurel', antenna: true, sprite: 'assets/agents/10-aggressive.png' },
  { id: 'moth', name: 'Moth', blurb: 'Garden-haunting face of soft light.', frame: 'hood', visor: 'round', eyes: 'dots', shoulders: 'collar', accent: 'olive', emblem: 'orbit', antenna: true, sprite: 'assets/agents/07-social.png' },
  { id: 'cartographer', name: 'Cartographer', blurb: 'Frostgate surveyor with a frosted lens.', frame: 'dome', visor: 'wide', eyes: 'ring', shoulders: 'coat', accent: 'cyan', emblem: 'spiral', antenna: false, sprite: 'assets/agents/11-explorer.png' },
  { id: 'burner', name: 'Burner', blurb: 'Duskfall ember-mask and iron shoulders.', frame: 'crt', visor: 'slit', eyes: 'cross', shoulders: 'armor', accent: 'copper', emblem: 'seat', antenna: false, sprite: 'assets/agents/20-wild-card.png' },
]);

export const AGENT_APPEARANCE_IDS: ReadonlyArray<string> = Object.freeze(AGENT_APPEARANCES.map(appearance => appearance.id));

export function agentAppearanceById(id: string | null | undefined): AgentAppearance | null {
  return AGENT_APPEARANCES.find(appearance => appearance.id === id) || null;
}

export function defaultAgentAppearance(seed: string): string {
  let hash = 2166136261;
  for (const character of String(seed || '')) { hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return AGENT_APPEARANCE_IDS[(hash >>> 0) % AGENT_APPEARANCE_IDS.length]!;
}
