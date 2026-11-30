import { mapArc, mapExpr } from '../mind/ids.js';
import { evaluate } from '../expr/eval.js';
import { buildCatalog, dummyEntity } from '../expr/natives.js';
import { LIST_CAP } from '../expr/expr-types.js';
import { RESERVED_TAGS } from '../world/world-types.js';
import { shortTags } from './tags.js';
/**
 * What a character is at, as `isBusy` and `doing` read it: `busy`, its verb, and what it is at in a kit's words where one
 * says (`gathering Wood`).
 */
export function doingFields(character) {
    return {
        busy: { kind: 'bool', value: character.busy },
        verb: { kind: 'string', value: character.verb },
        ordered: { kind: 'bool', value: !!character.orders },
        ...character.work ? { doing: { kind: 'string', value: character.work } } : {},
    };
}
/** A character as its collective sees it in `units`: its tags (the collective's own shortened), and what it is at. */
export function memberEntity(character, collectiveID) {
    return dummyEntity(character.id, {
        tags: shortTags(collectiveID, character.tags),
        fields: doingFields(character),
    });
}
function asList(entities) {
    return {
        kind: 'list',
        value: entities.map((e) => ({ kind: 'entity', value: e })),
    };
}
/**
 * `base` plus `units` (every member still standing but the commander) and `allUnits`. `me` is whom `base` was built for, as a
 * member, so a unit's own law or arc reads itself; or `as`, when the view is someone else's (its mind's, through a
 * member's eyes, is its commander's).
 */
function collectiveKernels(base, collective, as) {
    const all = collective.standing;
    const commander = collective.commander;
    const troops = commander ? all.filter((c) => c !== commander) : all;
    const self = as ?? all.find((c) => c.id === base.me?.id);
    const member = self && memberEntity(self, collective.id);
    const me = member && base.me?.id === self.id
        ? { ...base.me, tags: [...new Set([...base.me.tags, ...member.tags])], fields: { ...base.me.fields, ...member.fields } }
        : member ?? base.me ?? dummyEntity(collective.id, { tags: [RESERVED_TAGS.character] });
    return {
        ...base,
        me,
        // Room for every member in `units`, never less than any other list gets: a squad of two still sees four foes.
        listCap: Math.max(all.length, base.listCap ?? LIST_CAP),
        bindings: {
            ...base.bindings,
            me: { kind: 'entity', value: me },
            units: asList(troops.map((c) => memberEntity(c, collective.id))),
            allUnits: asList(all.map((c) => memberEntity(c, collective.id))),
        },
    };
}
export function buildCollectiveCatalog(base, collective, as) {
    return buildCatalog(collectiveKernels(base, collective, as));
}
/** The ids a value picks, each once: entities, lists of them, or ids. */
export function idsInVal(value) {
    const ids = [];
    const take = (v) => {
        if (v.kind === 'entity') {
            ids.push(v.value.id);
        }
        else if (v.kind === 'list') {
            v.value.forEach(take);
        }
        else if (v.kind === 'string' && v.value) {
            ids.push(v.value);
        }
    };
    take(value);
    return [...new Set(ids)];
}
/** The members a `who` value names. */
function membersFromVal(value, collective) {
    const out = [];
    for (const id of idsInVal(value)) {
        const member = collective.character(id);
        if (member) {
            out.push(member);
        }
    }
    return out;
}
export function evaluateWho(who, catalog, collective) {
    const r = evaluate(who, catalog);
    if (r.error) {
        return [];
    }
    return membersFromVal(r.value, collective);
}
/** Why `who` picks no unit: the error that stopped it reading, else that it picks none. */
export function noUnitReason(who, catalog) {
    const error = catalog && evaluate(who, catalog).error;
    return error ? `cannot read ${who}: ${error.message}` : `${who} picks no unit`;
}
/** Whether a collective's own `law` reaches `member`: its `who` names that member. */
export function lawMatches(law, member, whoCatalog, collective) {
    return evaluateWho(law.who, whoCatalog, collective).includes(member);
}
/** Whether `law` needs a collective to make sense: it reads `units` or `allUnits`. */
export function usesCollective(law, verbs) {
    const words = new Set();
    const note = (word) => {
        words.add(word);
        return word;
    };
    mapExpr(law.who, note);
    mapExpr(law.watch, note);
    mapExpr(law.until ?? '', note);
    mapArc(law.arc, verbs, note);
    return words.has('units') || words.has('allUnits');
}
//# sourceMappingURL=who.js.map