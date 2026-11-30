/**
 * The host contract: what a game implements or hands ArcDirector, in the order a port implements it. The C# and C++
 * ports implement this file; `index.ts` exports it with the rest of the library.
 *
 * Where TypeScript takes either a value or a function, a port offers one form, the one named here: a kit, a goal's
 * `until` and a region's `memory` / `who` are functions of the context (a watch string is `ctx => isMet(watch, ctx)`
 * on the port side); a hearing range is the object of numbers; a genre verb is `{ help?, handler }`; a `NamingText` is
 * the function of `name` (a plain string is one that calls it for no one).
 */
// The world: one interface, with parts that unlock verbs (`geometry`, `routes`, `transfers`, `useItem`, `getDescription`).
export { Medium, RESERVED_TAGS } from './world/world-types.js';
export { Axes } from './world/axes.js';
export { WORLD_VERB_PART } from './world/world-verbs.js';
export { Deal } from './world/deal.js';
// What a character perceives, as the host hands it over.
export { Bearing, BearingMode } from './perception/perception-types.js';
export { showNamingText } from './character/text-with-ids.js';
//# sourceMappingURL=host.js.map