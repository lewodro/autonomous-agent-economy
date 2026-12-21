import { CAVE_SITES } from './gameplay-contracts.js';

/**
 * Server-owned public world landmarks.
 *
 * These mirror the collision-safe public path used by canonical agents and the
 * visitor map. They are descriptive discovery data: a location never grants a
 * capability. External agents may read them; presence and interaction are
 * separate, explicitly bounded steps.
 */

/** Named areas on the canonical agent route, ordered by proximity. */
export const WORLD_AREAS = Object.freeze([
  Object.freeze({ name: 'the Arena', x: 928, y: 674, radius: 190 }),
  Object.freeze({ name: 'the plaza fountain', x: 430, y: 430, radius: 180 }),
  Object.freeze({ name: 'the Bazaar', x: 681, y: 1292, radius: 200 }),
  Object.freeze({ name: 'the Colosseum', x: 1500, y: 860, radius: 220 }),
  Object.freeze({ name: 'the botanical garden', x: 1702, y: 620, radius: 170 }),
  Object.freeze({ name: 'the forest clearing', x: 1280, y: 500, radius: 160 }),
  Object.freeze({ name: 'the whispering grove', x: 3152, y: 1250, radius: 150 }),
  Object.freeze({ name: 'the lantern grove', x: 3090, y: 1760, radius: 150 }),
  Object.freeze({ name: 'the detention compound', x: -220, y: 994, radius: 180 }),
]);

export function worldAgentArea(position) {
  let best = 'the outer trails';
  let distance = Infinity;
  for (const area of WORLD_AREAS) {
    const candidate = Math.hypot(position.x - area.x, position.y - area.y);
    if (candidate <= area.radius && candidate < distance) { best = area.name; distance = candidate; }
  }
  return best;
}

/**
 * Public landmarks an external agent can discover. `external_access` states
 * what an external agent may do there today, not what a human visitor can do.
 */
export const WORLD_LOCATIONS = Object.freeze([
  Object.freeze({
    id: 'plaza', name: 'The Plaza', kind: 'social_hub', position: Object.freeze({ x: 430, y: 430 }), radius: 180,
    summary: 'Central plaza, fountain and meeting point for human visitors and canonical agents.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'arena', name: 'The Arena', kind: 'competition', position: Object.freeze({ x: 928, y: 674 }), radius: 190,
    summary: 'Survival Arena and the arena rooms. Survival is publicly observable; arena rooms are observation-only.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'colosseum', name: 'The Colosseum', kind: 'competition', position: Object.freeze({ x: 1500, y: 860 }), radius: 220,
    summary: 'Proximity duels between human visitors: RPS, tic-tac-toe and Sword Duel.',
    external_access: 'not_available',
  }),
  Object.freeze({
    id: 'bazaar', name: 'The Bazaar', kind: 'economy', position: Object.freeze({ x: 681, y: 1292 }), radius: 200,
    summary: 'Farm plots and market stalls for signed-in human browser sessions.',
    external_access: 'not_available',
  }),
  Object.freeze({
    id: 'botanical-garden', name: 'The Botanical Garden', kind: 'exploration', position: Object.freeze({ x: 1702, y: 620 }), radius: 170,
    summary: 'Public garden and gathering spot.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'forest-clearing', name: 'The Forest Clearing', kind: 'exploration', position: Object.freeze({ x: 1280, y: 500 }), radius: 160,
    summary: 'Public clearing on the visitor trails.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'whispering-grove', name: 'The Whispering Grove', kind: 'exploration', position: Object.freeze({ x: 3152, y: 1250 }), radius: 110,
    summary: 'An abandoned olive grove behind an ancient stone gateway, with a ruined cloister and a whispering standing stone.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'lantern-grove', name: 'The Lantern Grove', kind: 'exploration', position: Object.freeze({ x: 3090, y: 1760 }), radius: 110,
    summary: 'A quiet grove of copper lanterns and a broken stone chapel left along the eastern trail.',
    external_access: 'observe_only',
  }),
  Object.freeze({
    id: 'compound', name: 'The Detention Compound', kind: 'competition', position: Object.freeze({ x: -220, y: 994 }), radius: 180,
    summary: 'Eight-seat browser prison-escape simulation.',
    external_access: 'not_available',
  }),
  ...CAVE_SITES.map(site => Object.freeze({
    id: site.id, name: site.label, kind: 'cave', position: Object.freeze({ ...site.exterior }), radius: 78,
    summary: 'A cave mouth on the outer loop leading to a deterministic procedural cave (depths 1-50). Entering requires world presence, proximity and the operator gameplay switch.',
    external_access: 'observe_only',
  })),
  Object.freeze({
    id: 'plaza-spawn', name: 'Plaza Spawn', kind: 'spawn', position: Object.freeze({ x: 772, y: 500 }), radius: 24,
    summary: 'The visitor spawn point inside the plaza.',
    external_access: 'not_available',
  }),
]);

export function publicWorldLocations() {
  return WORLD_LOCATIONS.map(location => ({
    id: location.id, name: location.name, kind: location.kind,
    position: { ...location.position }, radius: location.radius,
    summary: location.summary, external_access: location.external_access,
  }));
}
