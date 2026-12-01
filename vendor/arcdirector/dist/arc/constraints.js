import { parse } from '../expr/expr-parse.js';
const MEET = {
    names: (a, b) => a.filter((name) => b.includes(name)),
    min: Math.max,
    max: Math.min,
    integer: (a, b) => a || b,
    subverbs: (a, b) => a.filter((verb) => b.includes(verb)),
    not: (a, b) => [...new Set([...a, ...b])],
    maxSteps: Math.min,
    depth: Math.min,
    syntax: (a) => a,
    custom: (a, b) => [...a, ...b],
};
/** `a` narrowed by `b`, in any order: lists intersect, `not` and `custom` join, the tighter bound wins. */
export function meet(a, b) {
    const out = { ...a };
    for (const [key, value] of Object.entries(b ?? {})) {
        const rule = MEET[key];
        if (value !== undefined) {
            out[key] = out[key] === undefined || !rule ? value : rule(out[key], value);
        }
    }
    return out;
}
function matches(key, path) {
    return key === path || key === `*${path.slice(path.indexOf('.'))}`;
}
/** What `spec`'s arg `key` may hold at `path`: its own constraint, met with each `whenInside` entry for there. */
export function constraintAt(spec, key, path) {
    const inside = path ? Object.entries(spec?.whenInside ?? {}).filter(([at]) => matches(at, path)) : [];
    return inside.reduce((out, [, args]) => meet(out, args[key]), spec?.args[key] ?? {});
}
/** Whether `path`, the arc a step is directly in, is one of `paths` (`*.arc`: any verb's). None, the root, never is. */
export function within(paths, path) {
    return !!path && paths.some((at) => matches(at, path));
}
/** Whether any of `verbs` narrows an arg when written at `path`. */
export function narrowsAt(verbs, path) {
    return verbs.some((spec) => Object.keys(spec.whenInside ?? {}).some((at) => matches(at, path)));
}
/** `inside a law` for `law.arc`, `inside any arc` for `*.arc`. */
export function insideOf(path) {
    const verb = path.slice(0, path.indexOf('.'));
    return verb === '*' ? 'inside any arc' : `inside ${/^[aeiou]/.test(verb) ? 'an' : 'a'} ${verb}`;
}
/** What a number may be under `c`: `a whole number`, `at least 1`, `at most 10`. */
function bounds(c) {
    return [c.integer && 'a whole number', c.min !== undefined && `at least ${c.min}`, c.max !== undefined && `at most ${c.max}`].filter((part) => !!part);
}
/** Why `value` of arg `key` breaks `c`, said of the arg (`seconds is at most 10`); none when it is met. */
export function argProblem(key, value, c) {
    if (typeof value === 'string' && c.names && !c.names.includes(value)) {
        return `${key} is one of ${c.names.join(', ')}; ${value} is not`;
    }
    if (typeof value === 'number' && ((c.integer && !Number.isInteger(value)) || value < (c.min ?? value) || value > (c.max ?? value))) {
        return `${key} is ${bounds(c).join(' and ')}`;
    }
    if (typeof value === 'string' && c.syntax === 'expr') {
        try {
            parse(value);
        }
        catch (err) {
            return `${key}: ${err.message}`;
        }
    }
    return c.custom?.map((rule) => rule.check(value)).find(Boolean);
}
/** `c` in a verb's help line, after its arg's name (`seconds at most 10`); `''` when it says nothing. Verbs show only as `shown` keeps them. */
export function constraintHelp(key, c, shown) {
    const only = shown(c.subverbs ?? []).join('/');
    const without = shown(c.not ?? []).join('/');
    const parts = [
        c.names && `one of ${c.names.join('/')}`,
        ...bounds(c),
        only && `only ${only}`,
        without && `without ${without}`,
        c.maxSteps !== undefined && `at most ${c.maxSteps} steps`,
        c.depth !== undefined && (c.depth === 0 ? 'with no arc inside' : `nesting at most ${c.depth} deep`),
        ...(c.custom ?? []).map((rule) => rule.help),
    ].filter(Boolean);
    return parts.length > 0 ? `${key} ${parts.join(' and ')}` : '';
}
//# sourceMappingURL=constraints.js.map