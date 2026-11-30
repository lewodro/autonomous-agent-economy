/**
 * What each library class's constructor handed the director, and the director its parts: closures over its private
 * state, and nothing else, so that state never shows in JSON or as a field in a debugger. `index.ts` does not export this module, and
 * `package.json`'s `exports` blocks a deep import, so only the library reaches it.
 */
const handed = new WeakMap();
/** Called in a constructor: `hand(this, { … })`. A subclass's joins what its base class handed. */
export function hand(owner, internals) {
    handed.set(owner, { ...handed.get(owner), ...internals });
}
export function internalsOf(owner) {
    const internals = handed.get(owner);
    if (!internals) {
        throw new Error('ArcDirector: not a library-made object');
    }
    return internals;
}
//# sourceMappingURL=internals.js.map