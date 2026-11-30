import { bagOf } from './prev.js';
import { ExprError, needleMatch } from './expr-types.js';
export function asEntityVal(e) {
    return { kind: 'entity', value: e };
}
export function asEntityList(rows) {
    return { kind: 'list', value: rows.map(asEntityVal) };
}
export function bindRoster(names, host) {
    names.set('me', asEntityVal(host.me));
    names.set('others', asEntityList(host.others));
    names.set('items', asEntityList(host.items));
}
function bagHas(bag, x) {
    if (!x || x.kind === 'absent') {
        return false;
    }
    if (x.kind === 'string') {
        return bag.some((i) => needleMatch(i, x.value));
    }
    if (x.kind === 'entity') {
        return bag.some((i) => i.id === x.value.id);
    }
    throw new ExprError('carry needle or entity');
}
function addUnaryFunction(fns, fnName, fn) {
    fns.set(fnName, (args) => {
        if (args.length > 1 && args[1]?.kind !== 'absent') {
            throw new ExprError(`${fnName} takes one argument`);
        }
        const x = args[0];
        if (!x || x.kind === 'absent') {
            return { kind: 'bool', value: false };
        }
        return fn(x);
    });
}
export function bindCarry(host, prevMe, names, fns) {
    const pack = host.inventory;
    host.me.fields = {
        ...host.me.fields,
        inventory: asEntityList(pack(host.me)),
    };
    names.set('me', asEntityVal(host.me));
    addUnaryFunction(fns, 'isCarrying', (x) => ({ kind: 'bool', value: bagHas(pack(host.me), x) }));
    addUnaryFunction(fns, 'wasCarrying', (x) => ({ kind: 'bool', value: bagHas(bagOf(prevMe), x) }));
    addUnaryFunction(fns, 'hasJustReceived', (x) => ({ kind: 'bool', value: bagHas(pack(host.me), x) && !bagHas(bagOf(prevMe), x) }));
    addUnaryFunction(fns, 'hasJustLost', (x) => ({ kind: 'bool', value: !bagHas(pack(host.me), x) && bagHas(bagOf(prevMe), x) }));
}
//# sourceMappingURL=me.js.map