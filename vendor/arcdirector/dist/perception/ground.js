import { RESERVED_TAGS } from '../world/world-types.js';
export function defaultLandmarkTier(obj) {
    if (obj.movable === false || obj.tags.includes(RESERVED_TAGS.landmark)) {
        return 80;
    }
    if (obj.tags.includes(RESERVED_TAGS.character)) {
        return 10;
    }
    return 20;
}
export function groundAndFigure(a, b, rangeToSelf) {
    const aTier = a.landmarkTier ?? defaultLandmarkTier(a);
    const bTier = b.landmarkTier ?? defaultLandmarkTier(b);
    if (aTier !== bTier) {
        return aTier > bTier
            ? { ground: a, figure: b }
            : { ground: b, figure: a };
    }
    const aUn = a.movable === false;
    const bUn = b.movable === false;
    if (aUn !== bUn) {
        return aUn ? { ground: a, figure: b } : { ground: b, figure: a };
    }
    const da = rangeToSelf(a);
    const db = rangeToSelf(b);
    if (da !== db) {
        return da > db ? { ground: a, figure: b } : { ground: b, figure: a };
    }
    return a.id < b.id ? { ground: a, figure: b } : { ground: b, figure: a };
}
//# sourceMappingURL=ground.js.map