export const AST_CAP = 400;
export const LIST_CAP = 32;
export const DIST_EPS = 0.05;
export const DEFAULT_TRUE_SCORE = 0.51;
export const DEFAULT_EPSILON = 0.05;
export const FACING_COS = 0.70710678118;
export class ExprError extends Error {
    constructor(message, reason = 'typeError') {
        super(message);
        this.name = 'ExprError';
        this.reason = reason;
    }
}
export const ABSENT = { kind: 'absent' };
export const RESERVED = new Set([
    'me', 'others', 'items', 'units', 'it', 'fail', 'prev',
    'clamp', 'softClamp', 'map', 'find', 'findLast', 'filter', 'includes',
    'first', 'take', 'sortBy', 'max', 'min', 'maxBy', 'minBy', 'sum', 'avg', 'count',
    'reduce', 'some', 'all', 'matches', 'search', 'nearby', 'reachable', 'approaching', 'departing',
]);
/**
 * A catalog's names: those bound here, then its `parent`'s, then what `lookup` finds when a name is first read (a big
 * world's places and landmarks, built only for a watch that reads them). Iterating it yields only what is bound here.
 */
export class Names extends Map {
    constructor(parent) {
        super();
        this._parent = parent;
    }
    get(name) {
        if (super.has(name)) {
            return super.get(name);
        }
        const found = this._parent?.get(name) ?? this.lookup?.(name);
        if (found !== undefined) {
            super.set(name, found);
        }
        return found;
    }
    has(name) {
        return this.get(name) !== undefined;
    }
    /** Whether `name` is bound here already, without reading further. */
    bound(name) {
        return super.has(name);
    }
}
export class SampleCache {
    constructor() {
        this._dist = new Map();
        this._nextDist = new Map();
        this._seen = new Map();
        this._nextSeen = new Map();
        this._facing = new Map();
        this._nextFacing = new Map();
        this._hp = new Map();
        this._nextHP = new Map();
        this._open = new Map();
        this._nextOpen = new Map();
        this._path = new Map();
        this._nextPath = new Map();
        this._counts = new Map();
        this._nextCounts = new Map();
        this._points = new Map();
        this._nextPoints = new Map();
    }
    static pair(a, b) {
        return `${a}\0${b}`;
    }
    static undirected(a, b) {
        return a < b ? `${a}\0${b}` : `${b}\0${a}`;
    }
    rememberDist(a, b, d) {
        const k = SampleCache.undirected(a, b);
        this._nextDist.set(k, d);
        return this._dist.get(k);
    }
    rememberSeen(a, b, v) {
        const k = SampleCache.pair(a, b);
        this._nextSeen.set(k, v);
        return this._seen.get(k);
    }
    rememberFacing(a, b, v) {
        const k = SampleCache.pair(a, b);
        this._nextFacing.set(k, v);
        return this._facing.get(k);
    }
    rememberHP(id, v) {
        this._nextHP.set(id, v);
        return this._hp.get(id);
    }
    rememberOpen(id, v) {
        this._nextOpen.set(id, v);
        return this._open.get(id);
    }
    rememberPath(a, b, d) {
        const k = SampleCache.pair(a, b);
        this._nextPath.set(k, d);
        return this._path.get(k);
    }
    /** Where `id` stands now, for the next sample; where it stood at the last. */
    rememberPoint(id, point) {
        this._nextPoints.set(id, point);
        return this._points.get(id);
    }
    /** A number the watch itself names, as it stood at the last sample. */
    rememberCount(key, n) {
        this._nextCounts.set(key, n);
        return this._counts.get(key);
    }
    commit() {
        for (const [k, v] of this._nextCounts) {
            this._counts.set(k, v);
        }
        this._nextCounts.clear();
        for (const [k, v] of this._nextPoints) {
            this._points.set(k, v);
        }
        this._nextPoints.clear();
        for (const [k, v] of this._nextDist) {
            this._dist.set(k, v);
        }
        this._nextDist.clear();
        for (const [k, v] of this._nextSeen) {
            this._seen.set(k, v);
        }
        this._nextSeen.clear();
        for (const [k, v] of this._nextFacing) {
            this._facing.set(k, v);
        }
        this._nextFacing.clear();
        for (const [k, v] of this._nextHP) {
            this._hp.set(k, v);
        }
        this._nextHP.clear();
        for (const [k, v] of this._nextOpen) {
            this._open.set(k, v);
        }
        this._nextOpen.clear();
        for (const [k, v] of this._nextPath) {
            this._path.set(k, v);
        }
        this._nextPath.clear();
    }
}
export function entityName(e) {
    return e.name ?? e.id;
}
export function isTruthy(v) {
    switch (v.kind) {
        case 'absent':
            return false;
        case 'bool':
            return v.value;
        case 'number':
            return v.value !== 0;
        case 'string':
            return v.value.length > 0;
        case 'list':
            return v.value.length > 0;
        case 'entity':
            return true;
        case 'fn':
        case 'lambda':
            return true;
    }
}
export function asBool(v) {
    return isTruthy(v);
}
export function asNum(v) {
    if (!v) {
        return undefined;
    }
    if (v.kind === 'number') {
        return v.value;
    }
    if (v.kind === 'bool') {
        return v.value ? 1 : 0;
    }
    return undefined;
}
export function needleMatch(e, needle) {
    if (e.id === needle || e.name === needle) {
        return true;
    }
    return e.tags.includes(needle);
}
const LEFTOVER_BINDINGS = new Set(['me', 'others', 'items', 'units', 'landmarks', 'events', 'i']);
/** Leftover sight English (`trees`) is not a name when `Tree` / `tree` is in the list. */
export function leftoverEnglishHint(word, entities) {
    if (LEFTOVER_BINDINGS.has(word) || !/^[a-z]/.test(word)) {
        return undefined;
    }
    if (entities.some((e) => needleMatch(e, word))) {
        return undefined;
    }
    const stem = word.length > 3 && /s$/.test(word) && !/(ss|us|is)$/.test(word)
        ? word.slice(0, -1)
        : '';
    if (!stem) {
        return undefined;
    }
    const name = stem.charAt(0).toUpperCase() + stem.slice(1);
    if (entities.some((e) => needleMatch(e, stem) || needleMatch(e, name))) {
        return `no such name ${word} — leftover English is not a name. Use ${name}`;
    }
    return undefined;
}
export function leftoverFilterHint(expr, entities) {
    const re = /filter\("([^"]+)"\)/g;
    let m;
    while ((m = re.exec(expr))) {
        const hint = leftoverEnglishHint(m[1], entities);
        if (hint) {
            return hint;
        }
    }
    const stripped = expr.replace(/"[^"]*"/g, ' ');
    const idents = stripped.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
    for (const word of idents) {
        const hint = leftoverEnglishHint(word, entities);
        if (hint) {
            return hint;
        }
    }
    return undefined;
}
export function capList(items, cap = LIST_CAP) {
    if (items.length > cap) {
        throw new ExprError('list cap', 'capTie');
    }
    return { kind: 'list', value: items };
}
//# sourceMappingURL=expr-types.js.map