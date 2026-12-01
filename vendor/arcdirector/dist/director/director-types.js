/**
 * Calls each of `listeners` (what an `on*` added) with `args`. One that throws goes to `log` as `name`'s, and the rest
 * are still called: a bug in how a host shows something must not end what told it.
 */
export function callEach(name, listeners, args, log) {
    for (const listener of listeners) {
        try {
            listener(...args);
        }
        catch (err) {
            log?.({ name: 'ArcDirector', message: `${name}: ${err instanceof Error ? err.message : String(err)}`, error: true });
        }
    }
}
export function emptyInferClock() {
    return {
        calls: 0,
        contextMs: 0,
        generateMs: 0,
        wallMs: 0,
        contextKnown: 0,
        lastContextMs: null,
        lastGenerateMs: null,
        lastWallMs: null,
        thinkMs: {},
    };
}
//# sourceMappingURL=director-types.js.map