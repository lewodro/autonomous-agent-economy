/**
 * Renderer-free woodland content shared by the 3D groves, the readable-record
 * system, the diary and the ambient audio mix.
 *
 * Keeping this file free of three.js lets the server-side and Node tests load
 * the same story data without a WebGL context. Geometry that paints these
 * records lives in wilderness.ts; the interaction flow lives in records.ts.
 */
import { EXPLORATION_SITES } from '../map.js';

export interface WildernessArea {
  id: string; name: string; x: number; z: number; radius: number; range: number;
  hiddenSite: string;
}

/** Centers are metres on the 16-units-per-metre world grid. */
export const WILDERNESS_AREAS: readonly WildernessArea[] = Object.freeze([
  { id: 'forest-clearing', name: 'FOREST CLEARING', x: 84.2, z: 34.6, radius: 7.4, range: 95, hiddenSite: 'forest-waystone' },
  { id: 'whispering-grove', name: 'WHISPERING GROVE', x: 204.3, z: 78.5, radius: 9.6, range: 100, hiddenSite: 'whispering-stone' },
  { id: 'lantern-grove', name: 'LANTERN GROVE', x: 203.5, z: 109.6, radius: 9.8, range: 100, hiddenSite: 'lantern-vigil' },
]);

/** Public region name for the first-person HUD, or null outside the groves. */
export function wildernessAreaAt(x: number, z: number): string | null {
  for (const area of WILDERNESS_AREAS) {
    if (Math.hypot(x - area.x, z - area.z) <= area.radius) return area.name;
  }
  return null;
}

export type WoodlandRecordKind = 'ledger' | 'waymark' | 'inscription';

export interface WoodlandRecord {
  id: string; area: string; kind: WoodlandRecordKind;
  /** Position in metres, beside a walkable trail. */
  x: number; z: number;
  title: string; body: string;
  links?: ReadonlyArray<{ label: string; href: string }>;
}

/**
 * The Lantern Keepers tended three stations on the eastern road: the
 * waystation in the forest clearing, the olive-press cloister and the lantern
 * chapel. Each record is attached to a physical fixture and grants nothing.
 */
export const WOODLAND_RECORDS: readonly WoodlandRecord[] = Object.freeze([
  {
    id: 'forest-waymark', area: 'forest-clearing', kind: 'waymark', x: 86.55, z: 31.5,
    title: 'Pilgrim\u2019s waymark',
    body: 'A hand-cut plank, re-nailed many times. OLIVE CLOISTER \u2192 EAST ROAD. LANTERN CHAPEL \u2192 SOUTH OF THE CLOISTER. Underneath, smaller: the waystation keeps water for the walk back.',
  },
  {
    id: 'waystation-ledger', area: 'forest-clearing', kind: 'ledger', x: 89.5, z: 34.6,
    title: 'Waystation ledger',
    body: 'Seven columns for seven nights: water drawn, lamps trimmed, one bed kept empty for late arrivals. The last line is dated the evening of the evacuation. \u201cBus north took six. Kept the lamp on for the seventh.\u201d',
  },
  {
    id: 'cistern-inscription', area: 'forest-clearing', kind: 'inscription', x: 85.05, z: 33.05,
    title: 'Cistern inscription',
    body: 'Scratched beside the copper spout: \u201cThe water remembers the road.\u201d Someone counted the days in olive pips along the rim, then crossed the count out.',
  },
  {
    id: 'whispering-waymark', area: 'whispering-grove', kind: 'waymark', x: 198.9, z: 77.5,
    title: 'Pilgrim\u2019s waymark',
    body: 'LANTERN CHAPEL \u2192 SOUTH BELOW THE TERRACE. WAYSTATION \u2192 BACK DOWN THE LONG ROAD. A third line is worn to a groove: the whisper stone keeps the names.',
  },
  {
    id: 'press-tally', area: 'whispering-grove', kind: 'ledger', x: 205.2, z: 78.6,
    title: 'Press tally',
    body: 'Oil pressed for lamp-filling: nine measures on the last night. Each measure was written twice, once for the chapel and once for the waystation. In the margin: \u201cDo not let the well run dry; the chime tells when it is low.\u201d',
  },
  {
    id: 'chime-inscription', area: 'whispering-grove', kind: 'inscription', x: 204.2, z: 77.9,
    title: 'Chime inscription',
    body: 'Around the copper bell: MARA \u00b7 ILAN \u00b7 SEF \u00b7 TOMA \u00b7 RUTH. Five keepers, five strokes at dusk. The sixth stroke was left for whoever came after.',
  },
  {
    id: 'lantern-waymark', area: 'lantern-grove', kind: 'waymark', x: 199.6, z: 111.6,
    title: 'Pilgrim\u2019s waymark',
    body: 'WAYSTATION \u2192 WEST ROAD, PAST THE CLEARING. OLIVE CLOISTER \u2192 NORTH TERRACE. Someone has added in charcoal: \u201cthe round is short if you keep a light in sight.\u201d',
  },
  {
    id: 'chapel-ledger', area: 'lantern-grove', kind: 'ledger', x: 207.3, z: 106.2,
    title: 'Chapel ledger',
    body: 'Visitors sheltered, forty-one. Lamps lit, three of seven. On the last page: \u201cIf the bus does not return, keep one light for the road and one for the sea. The grove will do the rest.\u201d',
  },
  {
    id: 'keeper-meditation', area: 'lantern-grove', kind: 'inscription', x: 203.05, z: 108.95,
    title: 'Keeper\u2019s meditation',
    body: 'Carved where a knee would rest: \u201cA lamp is not a promise. It is a question asked in the dark. Walk until you can answer it.\u201d',
  },
]);

export interface PilgrimageStop {
  area: WildernessArea; site: string; label: string; hint: string;
}

/** The round reads west to east: waystation, olive cloister, lantern chapel. */
export const PILGRIMAGE_ORDER: readonly string[] = Object.freeze([
  'forest-clearing', 'whispering-grove', 'lantern-grove',
]);

/** The next quiet stop in the round, or undefined once all three are found. */
export function nextPilgrimageStop(found: ReadonlySet<string>): PilgrimageStop | undefined {
  for (const id of PILGRIMAGE_ORDER) {
    const area = WILDERNESS_AREAS.find(value => value.id === id);
    if (!area || found.has(area.hiddenSite)) continue;
    const site = EXPLORATION_SITES.find(value => value.id === area.hiddenSite);
    return { area, site: area.hiddenSite, label: site?.label ?? area.name, hint: site?.hint ?? site?.description ?? '' };
  }
  return undefined;
}

/**
 * Acoustic identity per grove. Values are relative weights, never sample
 * assets: the audio engine folds them into its existing wind/water beds and a
 * small synthesised copper chime.
 */
export interface GroveAmbience {
  /** Dark low-passed wind under the canopy, 0-1. */
  wind: number;
  /** Dry leaf rustle, 0-1. */
  leaves: number;
  /** Narrow high band around the broken stone, 0-1. */
  whisper: number;
  /** Running water from the cistern, 0-1. */
  water: number;
  /** Sparse copper chime from the lantern frames, 0-1. */
  chime: number;
  /** Low-pass cutoff in Hz for the grove bed. */
  cutoff: number;
}

export const GROVE_AMBIENCE: Readonly<Record<string, GroveAmbience>> = Object.freeze({
  'forest-clearing': Object.freeze({ wind: 0.55, leaves: 0.5, whisper: 0.12, water: 0.85, chime: 0.08, cutoff: 1150 }),
  'whispering-grove': Object.freeze({ wind: 0.7, leaves: 0.45, whisper: 0.85, water: 0.12, chime: 0.35, cutoff: 1500 }),
  'lantern-grove': Object.freeze({ wind: 0.45, leaves: 0.35, whisper: 0.25, water: 0.1, chime: 0.9, cutoff: 1000 }),
});

export interface GroveMix {
  wind: number; leaves: number; whisper: number; water: number; chime: number; cutoff: number;
}

const EMPTY_MIX: GroveMix = { wind: 0, leaves: 0, whisper: 0, water: 0, chime: 0, cutoff: 900 };

/**
 * Smooth blend of the grove identities at a world position in metres. The
 * falloff reaches zero just outside each clearing, and overlapping fringes
 * cross-fade so the connecting trail never snaps between beds.
 */
export function groveMixAt(x: number, z: number): GroveMix {
  const mix = { ...EMPTY_MIX, cutoff: 0 };
  let total = 0;
  for (const area of WILDERNESS_AREAS) {
    const ambience = GROVE_AMBIENCE[area.id];
    if (!ambience) continue;
    const distance = Math.hypot(x - area.x, z - area.z);
    const reach = area.radius + 18;
    if (distance >= reach) continue;
    const weight = (1 - distance / reach) ** 2;
    total += weight;
    mix.wind += ambience.wind * weight;
    mix.leaves += ambience.leaves * weight;
    mix.whisper += ambience.whisper * weight;
    mix.water += ambience.water * weight;
    mix.chime += ambience.chime * weight;
    mix.cutoff += ambience.cutoff * weight;
  }
  if (total <= 0) return EMPTY_MIX;
  const normalize = (value: number) => value / total;
  return {
    wind: normalize(mix.wind), leaves: normalize(mix.leaves), whisper: normalize(mix.whisper),
    water: normalize(mix.water), chime: normalize(mix.chime), cutoff: Math.round(mix.cutoff / total),
  };
}
