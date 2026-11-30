import { RESERVED_TAGS } from '../world/world-types.js';
import { rightOf, toLocal } from '../world/axes.js';
import { add, distance as pointDistance, dot, sub } from '../world/vec.js';
import { defaultLandmarkTier, groundAndFigure } from './ground.js';
import { claimedOf, basicPluralize, builtinStringifiers } from './stringifiers.js';
import { builtinLodLayers } from './lod.js';
import { Bearing, BearingMode } from './perception-types.js';
const EPS = 0.5;
const ATTACH_BONUS = 8;
/** Clear up to 20 paces, dim up to 35, vague up to 50. */
export const DEFAULT_SIGHT_RANGE = { clear: 20, dim: 35, vague: 50 };
export const DEFAULT_SIGHT = {
    unitName: 'pace',
    closeness: 2,
    farDistance: 12,
    clusterFactor: 1.2,
};
/** The least `clarity` of each tier. */
const TIER_FLOOR = { clear: 0.5, dim: 0.2, vague: 0.05 };
/** The tier `clarity` falls in: clear from 0.5, dim from 0.2, vague from 0.05. Text changes only as a tier is crossed. */
export function sightTier(clarity = 1) {
    return clarity >= TIER_FLOOR.clear ? 'clear' : clarity >= TIER_FLOOR.dim ? 'dim' : clarity >= TIER_FLOOR.vague ? 'vague' : 'none';
}
/** Whether `obj` is made out well enough to tell who or what it is (clear or dim): what sight names, remembers and lets be talked to. */
export function madeOut(obj) {
    return !!obj.always || (obj.clarity ?? 1) >= TIER_FLOOR.dim;
}
/**
 * How clearly distance alone lets a thing `at` that far be made out, by `range`: whole up to `clear`, then down evenly
 * through dim and vague to each one's floor where it ends, and none past `vague`.
 */
export function sightClarityAt(at, { clear, dim, vague } = DEFAULT_SIGHT_RANGE) {
    const down = (from, to, start, end) => {
        const t = (at - start) / (end - start);
        return from * (1 - t) + to * t;
    };
    return at <= clear ? 1
        : at <= dim ? down(TIER_FLOOR.clear, TIER_FLOOR.dim, clear, dim)
            : at <= vague ? down(TIER_FLOOR.dim, TIER_FLOOR.vague, dim, vague)
                : 0;
}
/** What a thing seen but not made out goes by: its `kind`, else `Figure` for a character and `Something` for the rest. */
export function vagueKind(obj, character) {
    return obj.kind ?? (character ? 'Figure' : 'Something');
}
/**
 * `obj` as its tier shows it: clear, whole; dim, without its health, what it does or carries (the host's `note`, why it is dim,
 * stays); vague, not even its name, only its kind ({@link vagueKind}; sight letters it, `FigureA`).
 */
export function asMadeOut(obj, character) {
    const tier = sightTier(obj.clarity);
    if (tier === 'clear' || obj.always) {
        return obj;
    }
    const shown = { ...obj };
    delete shown.hp;
    delete shown.maxHP;
    delete shown.doing;
    delete shown.looks;
    delete shown.carrying;
    if (tier === 'dim') {
        return shown;
    }
    // Not made out, it is nothing to handle, nor named by a mark, nor hedged (`what seems to be`): its kind says as much.
    delete shown.interactable;
    delete shown.movable;
    delete shown.interesting;
    return { ...shown, label: vagueKind(obj, character) };
}
export function quantizeDistance(d, closeness) {
    if (d > closeness * 2) {
        return Math.round(d / 5) * 5;
    }
    return Math.round(d);
}
function finite(d) {
    return Number.isFinite(d) ? d : Infinity;
}
function clamp01(n) {
    if (!Number.isFinite(n)) {
        return 0;
    }
    return Math.min(1, Math.max(0, n));
}
/**
 * Where `obj` is from `self` (a {@link Sighting}), in checked `axes` (`checkAxes`), its bearing told as `mode` says.
 * Without axes, neither its facing nor its bearing (`away`) is told.
 */
export function sightingOf(self, obj, axes, mode = BearingMode.Relative) {
    const facing = axes && self.facing && obj.facing && toLocal(obj.facing, self.facing, axes, self.up);
    return { distance: pointDistance(self.point, obj.point), clarity: obj.clarity ?? 1, ...facing ? { facing } : {}, bearing: axes ? bearingOf(self, obj, axes, mode) : Bearing.Away };
}
/** Every bearing in order: the compass clockwise from north, then clockwise from ahead. */
const BEARINGS = Object.values(Bearing);
/** Of the eight bearings clockwise from `first`, the way `side` across and `along` ahead points. */
function eighth(first, side, along) {
    return BEARINGS[BEARINGS.indexOf(first) + (Math.round(Math.atan2(side, along) / (Math.PI / 4)) + 8) % 8];
}
/** How far `delta` rises along `self`'s up, and how far it goes level: in 3D only, else no rise. */
function riseOf(self, delta, axes) {
    const up = axes.up && (self.up ?? axes.up);
    const rise = up ? dot(delta, up) : 0;
    return { rise, across: Math.hypot(...up ? add(delta, up, -rise) : delta) };
}
/** `Above` or `Below` where it is steeper than 45° (more up or down than away); else undefined. */
function steepOf({ rise, across }) {
    return Math.abs(rise) > across ? (rise > 0 ? Bearing.Above : Bearing.Below) : undefined;
}
/** Which way `delta` points on the level, as {@link bearingOf} tells it. */
function levelOf(self, delta, axes, mode) {
    if (mode !== BearingMode.Relative) {
        const north = dot(delta, axes.forward);
        return axes.right ? eighth(Bearing.North, dot(delta, axes.right), north) : north >= 0 ? Bearing.North : Bearing.South;
    }
    if (!self.facing?.length) {
        return Bearing.Away;
    }
    const right = rightOf(self.facing, axes, self.up);
    return eighth(Bearing.Ahead, right ? dot(delta, right) : 0, dot(delta, self.facing));
}
/**
 * Which way `obj` is from `self`, in checked `axes` (`checkAxes`): in 3D, `Above` or `Below` where it is steeper than
 * 45°, in every mode; else in eighths: `Relative`, from where `self` faces (`Ahead`, `AheadRight`, `Right`, …; `Away`
 * when it faces nowhere); else by the compass, north along `axes.forward` and east along `axes.right`.
 */
export function bearingOf(self, obj, axes, mode = BearingMode.Relative) {
    const delta = sub(obj.point, self.point);
    return steepOf(riseOf(self, delta, axes)) ?? levelOf(self, delta, axes, mode);
}
/**
 * Where `obj` is from `self`, in words, as `mode` tells it in checked `axes`: `to your right`, `south`, or
 * `to your right (south)`; `above you` in every mode, `above you (north)` in `Both`; `''` when it cannot be told
 * (`Relative`, and `self` faces nowhere).
 */
export function bearingText(self, obj, axes, mode = BearingMode.Relative) {
    const delta = sub(obj.point, self.point);
    const rise = riseOf(self, delta, axes);
    const steep = steepOf(rise);
    const compass = mode !== BearingMode.Relative ? levelOf(self, delta, axes, BearingMode.Absolute) : undefined;
    if (steep) {
        return mode === BearingMode.Both && rise.across > 0 ? `${bearingPhrase(steep)} (${compass})` : bearingPhrase(steep);
    }
    const relative = mode !== BearingMode.Absolute && self.facing?.length ? bearingPhrase(levelOf(self, delta, axes, BearingMode.Relative)) : undefined;
    return relative && compass ? `${relative} (${compass})` : relative ?? compass ?? '';
}
function fillSeen(obj) {
    return {
        ...obj,
        interesting: clamp01(obj.interesting ?? 0),
        landmarkTier: obj.landmarkTier ?? defaultLandmarkTier(obj),
    };
}
function selfObject(sight, objects) {
    return objects.find((o) => o.id === sight.self.id) ?? {
        id: sight.self.id,
        point: sight.self.point,
        facing: sight.self.facing,
        tags: [],
        landmarkTier: 0,
        interesting: 0,
    };
}
function meanPairwise(objs, distance) {
    if (objs.length < 2) {
        return 0;
    }
    let s = 0;
    let n = 0;
    for (let i = 0; i < objs.length; i++) {
        for (let j = i + 1; j < objs.length; j++) {
            s += finite(distance(objs[i], objs[j]));
            n += 1;
        }
    }
    return n === 0 ? 0 : s / n;
}
function isAttachedCluster(claimed) {
    if (claimed.length < 2) {
        return false;
    }
    const ids = new Set(claimed.map((o) => o.id));
    const grounds = claimed.filter((o) => !o.attachedTo || !ids.has(o.attachedTo));
    if (grounds.length === 1) {
        const groundID = grounds[0].id;
        return claimed.every((o) => o.id === groundID || (o.attachedTo !== undefined && ids.has(o.attachedTo)));
    }
    return claimed.every((o) => !o.attachedTo || ids.has(o.attachedTo));
}
function scoreHit(tier, claimed, me, distance) {
    if (claimed.length === 0) {
        return -Infinity;
    }
    const span = meanPairwise(claimed, distance);
    let dObs = Infinity;
    for (const o of claimed) {
        dObs = Math.min(dObs, finite(distance(o, me)));
    }
    const attached = isAttachedCluster(claimed);
    return tier / (EPS + dObs) / (EPS + span) * (attached ? ATTACH_BONUS : 1);
}
function trimPeriod(s) {
    return s.replace(/[.\s]+$/, '');
}
function isCharacter(obj) {
    return obj.tags.includes(RESERVED_TAGS.character);
}
function leftoverRank(obj) {
    if (isCharacter(obj)) {
        const hurt = obj.hp !== undefined && obj.maxHP !== undefined && obj.hp < obj.maxHP
            ? 50 + (1 - obj.hp / Math.max(obj.maxHP, 1)) * 40
            : 0;
        return 300 + (obj.interesting ?? 0) + hurt;
    }
    if (obj.movable === false || obj.tags.includes(RESERVED_TAGS.landmark)) {
        return 200 + (obj.landmarkTier ?? 0);
    }
    return 100 + (obj.interesting ?? 0);
}
function lodNoun(obj, opts, me, distance, npcID, bearingFn) {
    const ctx = {
        npcID,
        distance: finite(distance(obj, me)),
        bearing: bearingFn(obj),
        farDistance: opts.farDistance,
    };
    let text = obj.label ?? obj.id;
    for (const layer of opts.lodLayers ?? []) {
        if (layer.enabled === false) {
            continue;
        }
        if (!layer.when(obj, ctx)) {
            continue;
        }
        if (layer.wrap) {
            text = layer.wrap(text, obj, ctx);
        }
    }
    return text;
}
function filterEligible(s, objects, me, distance) {
    if (s.enabled === false) {
        return [];
    }
    return objects.filter((o) => {
        if (s.tags && s.tags.length > 0 && !s.tags.some((t) => o.tags.includes(t))) {
            return false;
        }
        if (s.excludeTags && s.excludeTags.some((t) => o.tags.includes(t))) {
            return false;
        }
        if (s.maxDistance !== undefined && finite(distance(o, me)) > s.maxDistance) {
            return false;
        }
        return true;
    });
}
function inflectUnit(d, unitName) {
    if (unitName.length <= 1 || d === 1) {
        return unitName;
    }
    if (/^foot$/i.test(unitName)) {
        return unitName[0] === 'F' ? 'Feet' : 'feet';
    }
    return basicPluralize(unitName);
}
export function formatMeasure(d, unitName) {
    const unit = inflectUnit(d, unitName);
    return `${d}${unit.length > 1 ? ` ${unit}` : unit}`;
}
export function bearingPhrase(bearing) {
    switch (bearing) {
        case Bearing.Ahead:
            return 'in front of you';
        case Bearing.Behind:
            return 'behind you';
        case Bearing.Left:
            return 'to your left';
        case Bearing.Right:
            return 'to your right';
        case Bearing.AheadRight:
            return 'ahead to your right';
        case Bearing.AheadLeft:
            return 'ahead to your left';
        case Bearing.BehindRight:
            return 'behind you to the right';
        case Bearing.BehindLeft:
            return 'behind you to the left';
        case Bearing.Above:
            return 'above you';
        case Bearing.Below:
            return 'below you';
        case Bearing.Away:
            return 'away from you';
        default:
            return bearing;
    }
}
/**
 * ` (4/12 hp, foe Blade, looking angry, firing, carrying: Purse)`: health, the host's note, how it looks, what it is doing
 * and what it carries (last, its list running to the end), set apart so the name before them stays the only name.
 */
function detailsBit(obj) {
    const details = [
        obj.hp !== undefined && obj.maxHP !== undefined ? `${obj.hp}/${obj.maxHP} hp` : '',
        obj.note?.trim() ?? '',
        obj.looks?.trim() ?? '',
        obj.doing?.trim() ?? '',
        obj.carrying?.length ? `carrying: ${obj.carrying.join(', ')}` : '',
    ].filter(Boolean);
    return details.length > 0 ? ` (${details.join(', ')})` : '';
}
function leftoverHead(obj, text, pluralize) {
    const n = obj.count;
    if (n !== undefined && n > 1) {
        return `${n} ${pluralize(text)}`;
    }
    return text;
}
function leftoverClause(obj, me, distance, opts, npcID, bearingFn, whereFn) {
    const text = leftoverHead(obj, lodNoun(obj, opts, me, distance, npcID, bearingFn), opts.pluralize) + detailsBit(obj);
    const measure = formatMeasure(quantizeDistance(finite(distance(obj, me)), opts.closeness), opts.unitName);
    if (opts.fromName) {
        return `${text} ${measure} from ${opts.fromName}`;
    }
    const where = whereFn(obj);
    return where ? `${text} ${measure} ${where}` : `${text} ${measure}`;
}
/** The ids a row stands for: none for what is not {@link madeOut}, so nothing names or remembers it by one. */
function idsOf(obj) {
    return obj.claimedIDs ?? (madeOut(obj) ? [obj.id] : []);
}
function uniqueIDs(ids) {
    const seen = new Set();
    const out = [];
    for (const id of ids) {
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        out.push(id);
    }
    return out;
}
function stampClaimed(obj, extra) {
    return {
        ...obj,
        claimedIDs: uniqueIDs([
            ...idsOf(obj),
            ...extra.flatMap(idsOf),
        ]),
    };
}
export function joinSightClauses(clauses) {
    const texts = clauses.map((c) => trimPeriod(c.text)).filter((t) => t.length > 0);
    if (texts.length === 0) {
        return '';
    }
    return `${texts.join('. ')}.`;
}
function clauseScore(clause, objectScores) {
    if (!objectScores || clause.claimedIDs.length === 0) {
        return 0;
    }
    let max = 0;
    for (const id of clause.claimedIDs) {
        const s = objectScores.get(id) ?? 0;
        if (s > max) {
            max = s;
        }
    }
    return max;
}
/** Intersecting claimed sets collapse to one clause. Disjoint sets stay separate. */
function dedupIntersectingClauses(clauses, objectScores) {
    const out = [];
    for (const clause of clauses) {
        if (clause.ambient || clause.claimedIDs.length === 0) {
            out.push(clause);
            continue;
        }
        const set = new Set(clause.claimedIDs);
        const idx = out.findIndex((row) => (!row.ambient && row.claimedIDs.some((id) => set.has(id))));
        if (idx < 0) {
            out.push(clause);
            continue;
        }
        const prev = out[idx];
        const kept = clauseScore(clause, objectScores) > clauseScore(prev, objectScores) ? clause : prev;
        // Known by both only where both claim the same ids: else the clause kept says what only its own seers saw.
        const same = prev.claimedIDs.length === clause.claimedIDs.length && prev.claimedIDs.every((id) => set.has(id));
        const knownBy = [...new Set([...prev.knownBy ?? [], ...clause.knownBy ?? []])];
        out[idx] = same && knownBy.length > 0 ? { ...kept, knownBy } : kept;
    }
    return out;
}
export function orderSightClauses(clauses, objectScores, sightLimit, rank = false) {
    const doRank = rank || !!(objectScores && objectScores.size > 0);
    let ordered;
    if (doRank) {
        const ambient = clauses.filter((c) => c.ambient);
        const rest = clauses.filter((c) => !c.ambient);
        const keyed = rest.map((c, i) => ({ c, i, score: clauseScore(c, objectScores) }));
        keyed.sort((a, b) => b.score - a.score || a.i - b.i);
        ordered = [...ambient, ...keyed.map((k) => k.c)];
    }
    else {
        ordered = clauses;
    }
    if (sightLimit !== undefined && Number.isFinite(sightLimit) && sightLimit >= 0) {
        const cap = Math.max(0, Math.floor(sightLimit));
        if (ordered.some((c) => c.prefer)) {
            const ambient = ordered.filter((c) => c.ambient);
            const prefer = ordered.filter((c) => !c.ambient && c.prefer);
            const rest = ordered.filter((c) => !c.ambient && !c.prefer);
            ordered = [...ambient, ...prefer, ...rest];
        }
        ordered = ordered.slice(0, cap);
    }
    return ordered;
}
export function mergeHiveClauses(groups, objectScores) {
    const merged = [];
    let ambient;
    for (const group of groups) {
        for (const clause of group.clauses) {
            if (clause.ambient) {
                if (!ambient && clause.text.trim()) {
                    ambient = clause;
                }
                continue;
            }
            merged.push({ ...clause, knownBy: [group.unitID] });
        }
    }
    const rows = ambient ? [ambient, ...merged] : merged;
    return dedupIntersectingClauses(rows, objectScores);
}
export function formatSightClauses(sight, opts = {}) {
    const unitName = opts.unitName ?? DEFAULT_SIGHT.unitName;
    const closeness = opts.closeness ?? DEFAULT_SIGHT.closeness;
    const farDistance = opts.farDistance ?? DEFAULT_SIGHT.farDistance;
    const clusterFactor = opts.clusterFactor ?? DEFAULT_SIGHT.clusterFactor;
    const lodLayers = opts.lodLayers ?? builtinLodLayers();
    const relationships = opts.relationships ?? builtinStringifiers();
    const pluralize = opts.pluralize ?? basicPluralize;
    const npcID = sight.self.id;
    const objects = sight.objects.map(fillSeen);
    const me = selfObject(sight, objects);
    const distance = (a, b) => pointDistance(a.point, b.point);
    const { axes, bearing: mode = BearingMode.Relative } = opts;
    const bearingFn = (obj) => (axes ? bearingOf(sight.self, obj, axes, mode) : Bearing.Away);
    const whereFn = (obj) => (axes ? bearingText(sight.self, obj, axes, mode) : '');
    const remaining = objects.filter((o) => o.id !== npcID);
    const stringifyCtx = {
        self: { id: npcID },
        closeness,
        clusterFactor,
        groundAndFigure: (a, b) => groundAndFigure(a, b, (o) => finite(distance(o, me))),
        noun: (obj) => lodNoun(obj, { farDistance, lodLayers }, me, distance, npcID, bearingFn),
        details: detailsBit,
        distance,
        pluralize,
    };
    const hits = [];
    let pool = remaining;
    while (pool.length > 0) {
        let best = null;
        let bestScore = -Infinity;
        for (const s of relationships) {
            const eligible = filterEligible(s, pool, me, distance);
            if (eligible.length === 0) {
                continue;
            }
            const hit = s.stringify(eligible, stringifyCtx);
            if (!hit || hit.unused.length === eligible.length) {
                continue;
            }
            const claimed = claimedOf(eligible, hit);
            if (claimed.length === 0) {
                continue;
            }
            const value = scoreHit(s.tier, claimed, me, distance);
            if (value > bestScore) {
                bestScore = value;
                best = { hit, claimed };
            }
        }
        if (!best) {
            break;
        }
        const claimedSet = new Set(best.claimed);
        const unusedFromPool = pool.filter((o) => !claimedSet.has(o));
        if (best.hit.mode === 'utter') {
            hits.push({
                text: best.hit.text,
                claimedIDs: uniqueIDs(best.claimed.flatMap(idsOf)),
                prefer: best.claimed.some((o) => isCharacter(o) || o.always === true),
            });
            pool = unusedFromPool;
        }
        else {
            if (!best.hit.reduceTo) {
                throw new Error(`relationship hit '${best.hit.text}' used reduce without reduceTo`);
            }
            pool = [...unusedFromPool, fillSeen(stampClaimed(best.hit.reduceTo, best.claimed))];
        }
    }
    const leftoverOpts = { closeness, unitName, farDistance, lodLayers, fromName: opts.fromName, pluralize };
    const leftovers = [...pool]
        .sort((a, b) => leftoverRank(b) - leftoverRank(a)
        || (b.landmarkTier ?? 0) - (a.landmarkTier ?? 0)
        || (b.interesting ?? 0) - (a.interesting ?? 0)
        || a.id.localeCompare(b.id))
        .map((o) => ({
        text: leftoverClause(o, me, distance, leftoverOpts, npcID, bearingFn, whereFn),
        claimedIDs: idsOf(o),
        prefer: isCharacter(o) || o.always === true,
    }));
    const clauses = [];
    if (!opts.skipAmbient && sight.ambient && sight.ambient.trim()) {
        clauses.push({ text: trimPeriod(sight.ambient.trim()), claimedIDs: [], ambient: true });
    }
    for (const h of hits) {
        clauses.push({
            text: trimPeriod(h.text),
            claimedIDs: h.claimedIDs,
            prefer: h.prefer,
        });
    }
    for (const leftover of leftovers) {
        clauses.push({
            text: trimPeriod(leftover.text),
            claimedIDs: leftover.claimedIDs,
            prefer: leftover.prefer,
        });
    }
    return clauses;
}
export function formatSight(sight, opts = {}) {
    return joinSightClauses(formatSightClauses(sight, opts));
}
//# sourceMappingURL=sight.js.map