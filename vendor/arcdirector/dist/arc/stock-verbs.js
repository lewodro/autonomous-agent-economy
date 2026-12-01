import { STOCK_COLLECTIVE_VERB_DEFS } from '../collective/collective-verbs.js';
import { meet } from './constraints.js';
import { SayTone } from '../mind/talk.js';
import { Channel } from './Channel.js';
/** A kind without its optional mark: `id?` is `id`. */
export function argBase(kind) {
    return kind?.endsWith('?') ? kind.slice(0, -1) : kind ?? '';
}
/** Whether a step may leave `arg` out. */
export function isOptional(arg) {
    return arg.kind.endsWith('?');
}
/**
 * The arc arg every verb takes for what runs during it, `go_to(Well) while say("Follow me")`: its steps start with the
 * verb's, and the step ends once both have (`arc-machine.ts` `ParallelFrame`).
 */
export const WHILE_ARG = 'while';
/**
 * Args the runtime gives every verb, so no verb declares them unless it reads them itself (`wander` steers by its
 * `until`): `until` stops the step once its watch is met, `within` once that many game seconds have passed, and
 * {@link WHILE_ARG} runs during it.
 */
export const RUNTIME_ARGS = { until: { kind: 'watch?' }, within: { kind: 'number?' }, [WHILE_ARG]: { kind: 'arc?' } };
/** And to an endless verb: `unbreakable=10s` keeps it going that long whatever its reaction's trigger does. */
const ENDLESS_ARGS = { ...RUNTIME_ARGS, unbreakable: { kind: 'duration?' } };
function runtimeArgs(spec) {
    return spec.endless ? ENDLESS_ARGS : RUNTIME_ARGS;
}
/** What `key` is to the verb `spec`: one of its own args, or one the runtime gives it. */
export function argOf(spec, key) {
    return spec && (spec.args[key] ?? (Object.hasOwn(runtimeArgs(spec), key) ? runtimeArgs(spec)[key] : undefined));
}
/** Every arg `spec` takes by key, in order, as its kind: its own, then the runtime's. */
export function argKinds(spec) {
    return Object.fromEntries([...Object.entries(spec.args), ...Object.entries(runtimeArgs(spec)).filter(([key]) => !(key in spec.args))].map(([key, arg]) => [key, arg.kind]));
}
/** The kind base ({@link argBase}) of `key` on `spec`, `''` when it has no such arg. */
export function argKind(spec, key) {
    return argBase(argOf(spec, key)?.kind);
}
/**
 * What one seen doing `verb` is doing, by default: `fire` firing, `stab` stabbing, `go_to` going to. A verb whose own
 * words say more gives them (`VerbDef.seen`).
 */
export function doingOf(verb) {
    const [head, ...rest] = verb.split('_');
    const ing = /ie$/.test(head) ? `${head.slice(0, -2)}ying`
        : /[^aeiouy]e$/.test(head) && head.length > 2 ? `${head.slice(0, -1)}ing`
            // One short syllable ending in a lone vowel and a consonant doubles it: stab, stabbing.
            : /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(head) ? `${head}${head.at(-1)}ing`
                : `${head}ing`;
    return [ing, ...rest].join(' ');
}
/** `text` with its `{arg}` holes filled from `args`, each shown by `show`; a hole with no such arg stays. */
export function fillHoles(text, args, show = String) {
    return text.replace(/\{([A-Za-z_]\w*)\}/g, (hole, key) => {
        const value = args[key];
        return value === undefined ? hole : typeof value === 'string' || typeof value === 'number' ? show(value) : JSON.stringify(value);
    });
}
/** What one running `step` is doing, in its verb's own words from `verbs` (`going to Cottage`), names shown by `show`. */
export function stepDoing(step, verbs, show = String) {
    const seen = verbs.get(step.verb)?.seen;
    return seen ? fillHoles(seen, step.args, (value) => (typeof value === 'string' ? show(value) : String(value))) : doingOf(step.verb);
}
/** The ids `step` is aimed at when its group arg ({@link VerbDef.groupArg}) holds a list; none for a single name. */
export function groupTargets(step, verbs) {
    const key = verbs.get(step.verb)?.groupArg;
    const value = key ? step.args[key] : undefined;
    return Array.isArray(value) ? value : undefined;
}
/** Kinds whose value is text, as a base ({@link argBase}): what `code=417` stays when written for one. */
export const TEXT_ARG_KINDS = ['id', 'string', 'text', 'watch', 'expr', 'law'];
/** A group, `( … )`, is the step `{ verb: 'group', args: { arc } }`. It is not a registered verb. */
export const GROUP_VERB = 'group';
/**
 * A statement that asks instead of acting, `isHurt(Mira)` or a name a `let` gave, is the step
 * `{ verb: 'test', args: { watch } }`: it succeeds while its watch is true. Every registry reads it; none lists it.
 */
export const TEST_VERB = 'test';
/** The channel `spec` holds while it runs: `body` unless it says. */
export function channelOf(spec) {
    return spec?.channel ?? Channel.Body;
}
/** How much a step of `spec` changes the world ({@link VerbDef.impact}). A step no registry lists (a group) adds none. */
export function impactOf(spec) {
    return !spec ? 0 : spec.impact ?? (spec.endless ? 0.1 : channelOf(spec) === Channel.None ? 0 : 0.5);
}
/** Whether `verb` runs without the body: free, beside a program under way. `when` only sets a reaction. */
export function isFree(verbs, verb) {
    return verb === 'when' || (!!verbs.get(verb) && channelOf(verbs.get(verb)) !== Channel.Body);
}
const TEST_SPEC = { name: TEST_VERB, args: { watch: { kind: 'watch' } }, channel: Channel.None };
/** `if (cond) { arc } else { else }`: its arcs are part of the program it is in, as a group's are. */
export const IF_VERB = 'if';
/** A step is `{ let, verb, …args, then }` and a requirement `{ verb, …args, condition, reason }`: no arg is any of these. */
const RESERVED_ARGS = ['verb', 'then', 'let', 'condition', 'reason'];
/** The verbs arcs may name: each one's args, help, and how others see it run. A director's own adds what runs each one. */
export class VerbRegistry {
    constructor() {
        this._verbs = new Map();
        /** Catalog used to parse nested `arc=` args. Kit views point at the unfiltered registry. */
        this._nestedSource = null;
    }
    /**
     * Verb `name`, unless it is here already: then only its `seen` and `impact` change, so a stock verb may say how
     * others see it and how much it changes the world. `help` is the one line shown after the verb in the prompt's verb list.
     */
    add(name, def = {}) {
        if (!this._verbs.has(name)) {
            this.define(name, def);
        }
        else {
            const { seen, impact } = def;
            this._verbs.set(name, { ...this._verbs.get(name), ...(seen ? { seen } : {}), ...(impact !== undefined ? { impact } : {}) });
        }
        this.changed();
        return this;
    }
    /** Schema only: the stock verbs `verbs` names, or all of them. Already-registered names are skipped. */
    addStock(...verbs) {
        return this.addAll(STOCK_VERB_DEFS, ...verbs);
    }
    /** Schema only: collective verbs (`command`, `tag`, formations); a kit still has to grant them. `when` / `law` / `unlaw` are stock arc verbs. */
    addStockCollective(...verbs) {
        return this.addAll(STOCK_COLLECTIVE_VERB_DEFS, ...verbs);
    }
    /** Told after each change but a {@link redefine}. */
    changed() { }
    /**
     * Narrows what `verb`'s `arg` may hold, everywhere, or with `path` only where the verb is written inside that arc:
     * `constrain('wait', 'seconds', { max: 10 }, 'law.arc')`. Constraints only narrow, so no call loosens another.
     */
    constrain(verb, arg, constraint, path) {
        const spec = this._verbs.get(verb);
        const own = spec?.args[arg];
        if (!spec || !(own ?? (path && argOf(spec, arg)))) {
            throw new Error(`verb ${verb}: no arg '${arg}' to constrain`);
        }
        const inside = path && spec.whenInside?.[path];
        this._verbs.set(verb, path
            ? { ...spec, whenInside: { ...spec.whenInside, [path]: { ...inside, [arg]: meet(inside?.[arg] ?? {}, constraint) } } }
            : { ...spec, args: { ...spec.args, [arg]: meet(own, constraint) } });
        this.changed();
        return this;
    }
    define(name, { args = {}, help, reply, seen, channel, groupArg, shorthandArg, endless, impact, whenInside, cooldown }) {
        const specs = Object.fromEntries(Object.entries(args).map(([key, arg]) => [key, typeof arg === 'string' ? { kind: arg } : arg]));
        if (groupArg && argBase(specs[groupArg]?.kind) !== 'id') {
            throw new Error(`verb ${name}: group arg '${groupArg}' is not an id arg`);
        }
        if (shorthandArg && !specs[shorthandArg]?.names) {
            throw new Error(`verb ${name}: shorthand arg '${shorthandArg}' takes no names`);
        }
        if (name === GROUP_VERB || name === TEST_VERB) {
            throw new Error(`verb ${name}: '${name}' is how an Arc writes ${name === GROUP_VERB ? '( … )' : 'a query as a step'}, not a verb`);
        }
        for (const key of Object.keys(args)) {
            if (key === 'x' || key === 'z' || key === 'y') {
                throw new Error(`verb ${name}: coordinate arg '${key}' is not allowed`);
            }
            if (RESERVED_ARGS.includes(key)) {
                throw new Error(`verb ${name}: arg '${key}' is reserved`);
            }
            const runtime = Object.hasOwn(RUNTIME_ARGS, key) ? RUNTIME_ARGS[key] : undefined;
            if (runtime && argBase(specs[key].kind) !== argBase(runtime.kind)) {
                throw new Error(`verb ${name}: arg '${key}' is the runtime's, a ${argBase(runtime.kind)}`);
            }
        }
        this._verbs.set(name, { name, args: specs, help, ...(reply ? { reply } : {}), ...(seen ? { seen } : {}), ...(channel !== undefined ? { channel } : {}), ...(groupArg ? { groupArg } : {}), ...(shorthandArg ? { shorthandArg } : {}), ...(endless ? { endless } : {}), ...(impact !== undefined ? { impact } : {}), ...(whenInside ? { whenInside } : {}), ...(cooldown ? { cooldown } : {}) });
    }
    /** Full catalog. Nested unit / loop / law arcs may name verbs this kit does not grant the thinker. */
    nested() {
        return this._nestedSource ?? this;
    }
    /**
     * This view, its nested arcs limited to `allow`: what a collective's units can run, so its prompt lists those and
     * its arcs name no verb none of them has.
     */
    nestedTo(allow) {
        const next = this.view(this.list().map((spec) => spec.name));
        next._nestedSource = this.nested().view(allow);
        return next;
    }
    /** Copy with `key` dropped from `verb` (solo `law` has no `who`). */
    withoutArg(verb, key) {
        const next = new VerbRegistry();
        next._nestedSource = this._nestedSource ?? this;
        for (const spec of this.list()) {
            if (spec.name !== verb) {
                next.define(spec.name, spec);
                continue;
            }
            const args = { ...spec.args };
            delete args[key];
            next.define(spec.name, { ...spec, args });
        }
        return next;
    }
    /** Change `name`'s definition where it stands in the list, so the prompt's verb order stays. */
    redefine(name, def) {
        if (!this._verbs.has(name)) {
            throw new Error(`verb not registered: ${name}`);
        }
        // Checked as a new verb would be; a Map keeps a key it sets again where it was.
        this._verbs.set(name, new VerbRegistry().add(name, def).get(name));
        return this;
    }
    /** Each character waits `seconds` after it ran `name` before it may again ({@link VerbDef.cooldown}); 0 for no wait. */
    cooldown(name, seconds) {
        return this.redefine(name, { ...this.get(name), cooldown: seconds });
    }
    /** `name`'s `arg` takes only `names`, in its help and reply schema alike, where it has that arg. */
    argNames(name, arg, names) {
        const def = this.get(name);
        return def?.args[arg] ? this.redefine(name, { ...def, args: { ...def.args, [arg]: { ...def.args[arg], names: [...names] } } }) : this;
    }
    /** Drop verbs. */
    remove(...names) {
        for (const name of names) {
            this._verbs.delete(name);
        }
        this.changed();
        return this;
    }
    /** Catalog names in `allow`, in catalog order. `null` / omit = this registry. */
    view(allow) {
        if (allow == null) {
            return this;
        }
        const wanted = new Set(allow);
        const next = new VerbRegistry();
        next._nestedSource = this._nestedSource ?? this;
        for (const spec of this.list()) {
            if (wanted.has(spec.name)) {
                next.define(spec.name, spec);
            }
        }
        return next;
    }
    get(name) {
        return this._verbs.get(name) ?? (name === TEST_VERB ? TEST_SPEC : undefined);
    }
    /** `name`'s spec in this view, else in its nested catalog ({@link nested}): any verb an arc it writes may name. */
    find(name) {
        return this.get(name) ?? this.nested().get(name);
    }
    /**
     * The verb a call to `name`, which is no verb, stands for: the one whose {@link VerbDef.shorthandArg} takes `name`
     * among its `names`, looked up as {@link find} does (`sob("Why me!")` is `say("Why me!", as=sob)`). None when two
     * verbs' take it.
     */
    findShorthand(name) {
        if (this.find(name)) {
            return undefined;
        }
        for (const source of new Set([this, this.nested()])) {
            const taking = source.list().filter((spec) => spec.shorthandArg && spec.args[spec.shorthandArg]?.names?.includes(name));
            if (taking.length > 0) {
                return taking.length === 1 ? taking[0] : undefined;
            }
        }
        return undefined;
    }
    has(name) {
        return this._verbs.has(name);
    }
    /**
     * Schema only: adds each of `names` from a table of verbs (`STOCK_VERB_DEFS`, `STOCK_RTS_VERB_DEFS`, …), or the whole
     * table when `names` is empty, in its order. Names already registered are skipped.
     */
    addAll(defs, ...names) {
        for (const name of names.length > 0 ? names : Object.keys(defs)) {
            if (!Object.hasOwn(defs, name)) {
                throw new Error(`ArcDirector: '${name}' is not in that verb table`);
            }
            if (!this.has(name)) {
                this.define(name, defs[name]);
            }
        }
        this.changed();
        return this;
    }
    list() {
        return [...this._verbs.values()];
    }
}
export const STOCK_MOVE_VERBS = ['go_to', 'follow', 'flee', 'wander'];
export const STOCK_ITEM_VERBS = ['use', 'pick_up', 'drop', 'give', 'examine'];
/** Registered with the rest; not in `STOCK_VERBS`, so a kit grants them only where there is trade. */
export const STOCK_TRADE_VERBS = ['offer'];
/** Does nothing, and needs no body: the reply that keeps the program under way as it is. */
export const PASS_VERB = 'pass';
/** `instead { … }` at a reply's root: its steps replace the writer's own program under way (`insteadOf`). */
export const INSTEAD_VERB = 'instead';
export const STOCK_MIND_VERBS = [
    'say', 'wait', PASS_VERB, INSTEAD_VERB, 'remember', 'think', 'set_goal', 'drop_goal', 'finish_goal', 'set_identity',
    'watch', 'unwatch', 'focus', 'unfocus',
];
/** Withheld when the mind's persona has `watchesWritable` / `sightFocusWritable` off, whatever the kit says. */
export const WATCH_EDIT_VERBS = ['watch', 'unwatch'];
export const FOCUS_EDIT_VERBS = ['focus', 'unfocus'];
/** Verbs only a mind can run: they call the model or shape its later prompts. A character without a mind never has them. */
export const MIND_ONLY_VERBS = [
    PASS_VERB, INSTEAD_VERB, 'think', 'remember', 'set_goal', 'drop_goal', 'finish_goal', 'set_identity', ...WATCH_EDIT_VERBS, ...FOCUS_EDIT_VERBS,
];
export const STOCK_ARC_VERBS = ['if', 'when', 'loop', 'law', 'unlaw'];
/** A System One model picks one of its arcs. Withheld from any runner without a System One, whatever its kit says. */
export const CHOOSE_VERB = 'choose';
export const STOCK_VERBS = [...STOCK_MOVE_VERBS, ...STOCK_ITEM_VERBS, ...STOCK_MIND_VERBS, ...STOCK_ARC_VERBS, CHOOSE_VERB];
/** Every stock verb, in the order `VerbRegistry.addAll` registers them. */
export const STOCK_VERB_DEFS = {
    go_to: { args: { target: 'id' }, seen: 'going to {target}', impact: 0.3 },
    follow: { args: { target: 'id', distance: 'number?' }, help: 'stays within distance until your next arc', seen: 'following {target}', endless: true },
    flee: { args: { from: 'id', distance: 'number?' }, help: 'runs until clear of them for a few seconds; distance is how far counts as clear', seen: 'fleeing {from}', impact: 0.9 },
    wander: { args: { until: 'watch?', seconds: 'number?' }, impact: 0.1 },
    use: { args: { item: 'id', target: 'id?' }, help: 'goes to the target first', impact: 0.8 },
    pick_up: { args: { item: 'id', from: { kind: 'id?', ignoreUnknown: true } }, help: 'goes to it first; from: its container', seen: 'picking up {item}', impact: 0.8 },
    drop: { args: { item: 'id', to: 'id?' }, impact: 0.8 },
    give: { args: { item: 'id', to: 'id', quantity: 'number?' }, help: 'goes to them first. to buy or sell, use offer', reply: true, seen: 'giving {item} to {to}', impact: 0.8 },
    examine: { args: { target: 'id' } },
    say: { args: { text: 'text', to: 'id?', as: { kind: 'string?', names: Object.values(SayTone) } }, help: 'one short sentence', reply: true, channel: Channel.Voice, groupArg: 'to', shorthandArg: 'as', impact: 0.3 },
    wait: { args: { seconds: { kind: 'number?', min: 0 }, until: 'watch?' }, help: 'until fails if not met within seconds (default 20)', channel: Channel.None, impact: 0.2 },
    pass: { args: {}, help: 'keeps your current program; reply pass() when nothing needs to change', channel: Channel.None },
    instead: { args: { arc: 'arc' }, help: 'drops your running program for these steps; at the root of a reply only' },
    remember: { args: { content: 'text', tags: 'string[]?' }, channel: Channel.None },
    think: { args: { about: 'text?' }, channel: Channel.None },
    set_goal: { args: { goal: 'text', priority: 'number?' }, seen: 'thinking', channel: Channel.None },
    drop_goal: { args: { goal: 'text?' }, seen: 'thinking', channel: Channel.None },
    finish_goal: { args: { goal: 'text?' }, help: 'it is done', seen: 'thinking', channel: Channel.None },
    set_identity: { args: { role: 'string?', traits: 'string[]?' }, seen: 'thinking', channel: Channel.None },
    watch: { args: { name: 'string', expr: 'expr' }, channel: Channel.None },
    unwatch: { args: { name: 'string' }, channel: Channel.None },
    focus: { args: { expr: 'expr' }, channel: Channel.None },
    unfocus: { args: { expr: 'expr' }, channel: Channel.None },
    if: { args: { cond: 'arc', arc: 'arc', else: 'arc?' }, impact: 0 },
    when: { args: { watch: 'watch', arc: 'arc', times: 'number?', until: 'watch?', rearm: 'number?' }, help: `this job's interrupt from where it is written; no extra think`, impact: 0 },
    loop: { args: { arc: 'arc', through: 'watch?', until: 'watch?', times: 'number?', unbreakable: 'duration?' }, help: 'repeats until a round fails. In a when or law, it stops once the trigger is false; unbreakable=true goes on to its end, unbreakable=N for N rounds first, unbreakable=10s for 10s (on follow too)', impact: 0.1 },
    law: { args: { who: 'expr?', watch: 'watch', arc: { kind: 'arc', not: ['law'] }, name: 'law?', times: 'number?', until: 'watch?', rearm: 'number?' }, help: 'standing reaction until unlaw; no extra think', channel: Channel.None },
    unlaw: { args: { name: 'law' }, help: 'drops that law', channel: Channel.None },
    // Its choices are named args of their own; `arc/choose.ts` reads them.
    choose: { args: { goal: 'text' }, help: 'a fast model picks one by name each run; loop it to keep picking', impact: 0 },
    offer: { args: { to: 'id?', give: 'bundle?', get: 'bundle?' }, help: 'goes to them first if out of earshot. each side as {"Egg":12, "Milk":3}, items and gold only. if they offer that or better, both move at once; else it waits for their answer. no to: offered to anyone', reply: true, impact: 0.8 },
};
//# sourceMappingURL=stock-verbs.js.map