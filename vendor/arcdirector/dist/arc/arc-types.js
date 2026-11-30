import { namedText, namingText, readTextWithIDs } from '../character/text-with-ids.js';
import { isRecord } from '../json.js';
import { argKind, GROUP_VERB, IF_VERB, INSTEAD_VERB, WHILE_ARG } from './stock-verbs.js';
export function isCountMap(v) {
    return isRecord(v) && Object.values(v).every((n) => typeof n === 'number' && Number.isFinite(n));
}
/** `result` as a save keeps it: a reason that names anyone keeps them by id. */
export function resultToJSON(result) {
    return { ...result, reason: typeof result.reason === 'function' ? namedText(result.reason) : result.reason };
}
/** A saved result read back. */
export function resultFromJSON({ reason, ...result }) {
    const text = reason === undefined ? undefined : readTextWithIDs(reason);
    return { ...result, ...text ? { reason: text.length === 1 ? text[0] : namingText(text) } : {} };
}
/**
 * Why an arc is refused, the text of the reply it is about (`at`) when one piece of it is at fault, and the arg that
 * holds it (`wait.until`), where one does.
 */
export class ArcError extends Error {
    constructor(message, at, arg) {
        super(message);
        this.at = at;
        this.arg = arg;
        this.name = 'ArcError';
    }
}
/** A well-formed arc the world rules out: a step that already failed and still would, or speech no one is near enough to hear. */
export class BlockedArcError extends ArcError {
    constructor(message, at, arg) {
        super(message, at, arg);
        this.name = 'BlockedArcError';
    }
}
export const JOINS = ['if_ok', 'always', 'if_failed'];
export const JOIN_SYMBOL = {
    'if_ok': '&&',
    always: ';',
    'if_failed': '||',
};
export const SYMBOL_JOIN = {
    '&&': 'if_ok',
    ';': 'always',
    '||': 'if_failed',
};
/** A non-empty list of steps. `[]` and `string[]` are not arcs. */
export function isArc(v) {
    return Array.isArray(v) && v.length > 0 && v.every((step) => isRecord(step) && typeof step.verb === 'string' && isRecord(step.args));
}
/** The arc a group step holds, or undefined for any other step. */
export function groupArc(step) {
    return step.verb === GROUP_VERB && isArc(step.args.arc) ? step.args.arc : undefined;
}
/**
 * Whether `step`'s arc arg `key` (any, without one) is part of the program it is in, as a group's, an `if`'s, an
 * `instead`'s and a `while`'s are, not handed on (a loop, a law, an order).
 */
export function opensArc(step, key) {
    return step.verb === GROUP_VERB || step.verb === IF_VERB || step.verb === INSTEAD_VERB || key === WHILE_ARG;
}
/** The first step to run, looking inside a leading group. */
export function firstStep(arc) {
    const first = arc[0];
    const inner = first && groupArc(first);
    return inner ? firstStep(inner) : first;
}
/**
 * `arc` with each `instead { … }` at its root opened in place, its steps where it stood, the last joined to the next as
 * it was, or undefined when it has none: a reply that replaces its writer's own program under way.
 */
export function insteadOf(arc) {
    if (!arc.some((step) => step.verb === INSTEAD_VERB)) {
        return undefined;
    }
    return arc.flatMap((step) => {
        if (step.verb !== INSTEAD_VERB || !isArc(step.args.arc)) {
            return [step];
        }
        const inner = step.args.arc;
        return step.then === undefined ? inner : [...inner.slice(0, -1), { ...inner.at(-1), then: step.then }];
    });
}
/** Every step in order, groups opened. Arcs held in args (`loop`, `when`, a choice) stay closed. */
export function arcSteps(arc) {
    return arc.flatMap((step) => {
        const inner = groupArc(step);
        return inner ? arcSteps(inner) : [step];
    });
}
/** The verbs `step`'s arc arg `key` may name: a group's, an `if`'s and a `while`'s are this registry's, any other arc arg's or choice's the full catalog's. */
export function verbsInside(step, verbs, key) {
    return opensArc(step, key) ? verbs : verbs.nested();
}
/**
 * What a step does, without what its `choose` only says: a goal reworded, or a choice renamed, is the same program. The
 * last step's `then` joins nothing, so it says nothing.
 */
function programKey(arc) {
    return arc.map((step, i) => {
        const choose = step.verb === 'choose';
        const args = Object.entries(step.args)
            .filter(([key]) => !(choose && key === 'goal'))
            .map(([key, value]) => [choose ? '' : key, isArc(value) ? programKey(value) : value]);
        return [step.verb, i < arc.length - 1 ? step.then : undefined, step.let, choose ? args.map((arg) => JSON.stringify(arg)).sort() : args];
    });
}
/** Whether two arcs are the same program, for all their wording. */
export function sameProgram(a, b) {
    return JSON.stringify(programKey(a)) === JSON.stringify(programKey(b));
}
/** `visit` each step of `arc` and of every arc inside it, with the registry that step's verb is read from. A group is visited too. */
export function eachStep(arc, verbs, visit) {
    for (const step of arc) {
        visit(step, verbs);
        for (const [key, value] of Object.entries(step.args)) {
            if (isArc(value)) {
                eachStep(value, verbsInside(step, verbs, key), visit);
            }
        }
    }
}
function mapCountMap(row, map) {
    const out = {};
    for (const [name, count] of Object.entries(row)) {
        const id = map(name, 'id');
        out[id] = (out[id] ?? 0) + count;
    }
    return out;
}
/** `arc` with each text arg rewritten by `map(text, kind)`, `kind` being the arg's kind without its `?`. Arcs inside are walked, never rewritten whole. Bundle keys are item ids. */
export function mapArgs(arc, verbs, map) {
    return arc.map((step) => {
        const spec = verbs.get(step.verb);
        const args = { ...step.args };
        for (const [key, value] of Object.entries(args)) {
            if (isArc(value)) {
                args[key] = mapArgs(value, verbsInside(step, verbs, key), map);
            }
            else if (typeof value === 'string') {
                args[key] = map(value, argKind(spec, key));
            }
            else if (isCountMap(value)) {
                args[key] = mapCountMap(value, map);
            }
        }
        return { ...step, args };
    });
}
//# sourceMappingURL=arc-types.js.map