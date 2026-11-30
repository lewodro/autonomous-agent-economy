/**
 * Things by name, in the order added: a director's tools (`withTools`) and senses (`withSenses`). The same name again
 * replaces the one there, in its place.
 */
export class Registry {
    /** `changed` hears every change. */
    constructor(changed = () => undefined) {
        this._all = {};
        this._changed = changed;
    }
    /** Every one by name, live: one added or removed later shows here too. */
    get all() {
        return this._all;
    }
    add(name, item) {
        this._all[name] = item;
        this._changed();
        return this;
    }
    remove(...names) {
        for (const name of names) {
            delete this._all[name];
        }
        this._changed();
        return this;
    }
    get(name) {
        return this.has(name) ? this._all[name] : undefined;
    }
    has(name) {
        return Object.hasOwn(this._all, name);
    }
}
//# sourceMappingURL=Registry.js.map