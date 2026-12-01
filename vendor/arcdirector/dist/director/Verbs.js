import { fillHoles, VerbRegistry } from '../arc/stock-verbs.js';
/**
 * A director's verbs: the registry every character and collective parses and runs with, and what runs each verb, the
 * host's handler or an alias's arc, with the gate every host verb passes. `withVerbs((v) => v.addStock().add(…))`.
 */
export class Verbs extends VerbRegistry {
    /** `changed` hears every change but a `redefine`: its director keeps what other settings say about verbs in step. */
    constructor(_changed) {
        super();
        this._changed = _changed;
        this._handlers = new Map();
        this._aliases = new Map();
    }
    add(name, { handler, ...def } = {}) {
        if (handler) {
            // The schema is checked before dispatch, so the args match what this handler was typed with.
            this._handlers.set(name, handler);
        }
        return super.add(name, def);
    }
    /**
     * An alias: a verb that runs `arc`, its `{arg}` holes filled from its args (or `arc` made from them). Usable wherever
     * a verb is. As a law's whole arc it brings `watch`, `who` and `rearm` when the law gives none:
     * `law(name=archers, arc=keep_distance(keep=4), who=units.filter("Archer"))`.
     */
    addAlias(name, { arc, watch, who, rearm, ...def }) {
        this._aliases.set(name, { arc, watch, who, rearm });
        return super.add(name, def);
    }
    /** Drop verbs, with their handlers and aliases. */
    remove(...names) {
        for (const name of names) {
            this._handlers.delete(name);
            this._aliases.delete(name);
        }
        return super.remove(...names);
    }
    /** Runs before every host verb. Return a result to refuse the step (a fallen character, a cutscene); `undefined` lets it run. */
    withGate(gate) {
        this._gate = gate;
        return this;
    }
    /** What every host verb passes first, if anything. */
    get gate() {
        return this._gate;
    }
    /** The host's handler for `name`, if it gave one. */
    handler(name) {
        return this._handlers.get(name);
    }
    /** `name`'s alias, if it is one. */
    alias(name) {
        return this._aliases.get(name);
    }
    /** `step`'s alias `part` with its `{arg}` holes filled; none when `step` is no alias or its alias has none. */
    aliasPart(step, part) {
        const src = this._aliases.get(step.verb)?.[part];
        return typeof src === 'function' ? src(step.args) : src === undefined ? undefined : fillHoles(src, step.args);
    }
    changed() {
        this._changed();
    }
}
//# sourceMappingURL=Verbs.js.map