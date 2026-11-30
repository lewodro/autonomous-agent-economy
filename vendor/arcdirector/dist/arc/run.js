import { showNamingText } from '../character/text-with-ids.js';
import { argKind, TEST_VERB } from './stock-verbs.js';
import { isArc } from './arc-types.js';
import { evaluate } from '../expr/eval.js';
import { parse } from '../expr/expr-parse.js';
import { durationSeconds } from '../expr/lex.js';
import { dummyEntity } from '../expr/natives.js';
import { watchScore } from '../expr/watch-score.js';
import { stringifyVal } from '../expr/stringify.js';
import { isTruthy, Names, SampleCache } from '../expr/expr-types.js';
export const DEFAULT_COOLDOWN = 8;
/** Game seconds a reaction's watch must have been false before it may start again, unless it says (`rearm=`). */
export const DEFAULT_REARM = 1;
/** The reaction a `when` or `law` step's args write: its watch and arc, if given, and the rest as far as they are. */
export function reactionOf(args) {
    const watch = typeof args.watch === 'string' ? args.watch.trim() : '';
    const until = typeof args.until === 'string' ? args.until.trim() : '';
    return {
        ...watch ? { watch } : {},
        ...isArc(args.arc) ? { arc: args.arc } : {},
        ...typeof args.times === 'number' ? { times: args.times } : {},
        ...until ? { until } : {},
        ...typeof args.rearm === 'number' ? { rearm: args.rearm } : {},
    };
}
/** Whether a reaction has run out its `times`, or its `until` has been met. It may still be running its last run. */
export function reactionFinished(times, progress) {
    return !!progress && (!!progress.ended || (times !== undefined && progress.runs >= times));
}
const arms = new WeakMap();
/** How `source`, a law or a `when` step, stands for character `id`. Not saved: a loaded game starts every reaction armed. */
export function reactionArm(source, id = '') {
    const byID = arms.get(source) ?? new Map();
    const arm = byID.get(id) ?? {};
    arms.set(source, byID.set(id, arm));
    return arm;
}
/** Whether `handler` has finished for good: it fires no more. */
export function handlerFinished(handler) {
    return reactionFinished(handler.times, handler.progress);
}
export function createArcSession(opts = {}) {
    const { reaction, rearm = DEFAULT_REARM, now = () => 0, ...hooks } = opts;
    return {
        ...hooks,
        token: 0,
        running: reaction ? [reaction] : [],
        races: [],
        lanes: new Map(),
        rearm,
        frames: [],
        bindings: new Map(),
        now,
        parked: false,
        passes: new Map(),
        whens: new Map(),
        shields: 0,
    };
}
export function liveCatalog(session) {
    const base = session.catalog?.();
    if (!base && !session.fail && session.bindings.size === 0) {
        return undefined;
    }
    const names = new Names(base?.names);
    if (session.fail) {
        names.set('fail', {
            kind: 'entity',
            value: dummyEntity('fail', {
                fields: {
                    verb: { kind: 'string', value: session.fail.verb },
                    reason: { kind: 'string', value: showNamingText(session.fail.reason, session.nameOf) },
                },
            }),
        });
    }
    for (const [k, v] of session.bindings) {
        names.set(k, v);
    }
    return { ...base ?? { fns: new Map(), me: dummyEntity('me'), cache: new SampleCache() }, names };
}
export function watchIsTrue(watch, catalog) {
    const r = evaluate(watch, catalog);
    if (r.error) {
        return false;
    }
    return watchScore(r.value).score > 0;
}
function allHandlers(session) {
    const extras = session.extraHandlers?.() ?? [];
    const inner = [];
    for (let f = session.frames.length - 1; f >= 0; f--) {
        inner.push(...session.frames[f].handlers);
    }
    return [...extras, ...inner].sort((a, b) => a.rank - b.rank);
}
/**
 * Notes how each of `handlers` stands now, and returns those that may start: unfinished, armed, and watch true. An
 * `until` that is met finishes its reaction for good; a watch false for a reaction's `rearm` arms it again.
 */
function startable(session, handlers, catalog) {
    return handlers.filter((h) => {
        if (h.until && h.progress && !h.progress.ended && watchIsTrue(h.until, catalog)) {
            h.progress.ended = true;
        }
        return !handlerFinished(h) && noteTrigger(session, h, watchIsTrue(h.watch, catalog)) && !h.arm.fired;
    });
}
/** Notes whether `h`'s watch is true now, so it re-arms once it has been false for its `rearm`; gives it back. */
function noteTrigger(session, h, isTrue) {
    if (isTrue) {
        h.arm.falseSince = undefined;
        return true;
    }
    h.arm.falseSince ??= session.now();
    if (h.arm.fired && session.now() - h.arm.falseSince >= (h.rearm ?? session.rearm)) {
        h.arm.fired = false;
    }
    return false;
}
/** `handler` runs from now on: it is fired, and it has started one of its `times`, however this run ends. */
export function startRunning(session, handler) {
    session.running.push(handler);
    session.lastStartAt = session.now();
    handler.arm.fired = true;
    handler.arm.falseSince = undefined;
    if (handler.progress) {
        handler.progress.runs += 1;
    }
}
/** The reaction on top has ended. Its watch is asked now too: one that ended as its watch went false may re-arm at once. */
export function stopRunning(session) {
    const ended = session.running.pop();
    const catalog = ended && liveCatalog(session);
    if (ended && catalog) {
        noteTrigger(session, ended, watchIsTrue(ended.watch, catalog));
    }
    session.onReactionEnd?.();
}
/**
 * Director tick: stop the running reaction once its own `until` is met, or let a reaction that may start take over from
 * one of strictly lower rank (the program counts as lowest). One reaction starts per moment.
 */
export function pollArcSession(session) {
    const candidates = allHandlers(session);
    // Nothing to watch: no view to build.
    if (candidates.length === 0 && session.running.length === 0) {
        return;
    }
    const catalog = liveCatalog(session);
    if (!catalog || session.pending) {
        return;
    }
    const ready = startable(session, candidates, catalog);
    const top = session.running.at(-1);
    if (top?.until && top.progress && !top.progress.ended && watchIsTrue(top.until, catalog)) {
        top.progress.ended = true;
    }
    const next = top?.progress?.ended || session.lastStartAt === session.now() ? undefined : ready.find((h) => !top || h.rank < top.rank);
    if (top?.progress?.ended || next) {
        interruptArc(session, next ? { kind: 'preempt', handler: next } : { kind: 'abort' });
    }
}
/** Stops the step running now, and the host's part of it, for `pending`: a reaction taking over, or an abort. */
export function interruptArc(session, pending) {
    session.pending = pending;
    session.token += 1;
    session.stepStop?.abort('stopped');
    session.abortHost?.();
}
/** The reaction that may start first, with no program running: for a runner that is idle. */
export function firstStartable(session) {
    const candidates = allHandlers(session);
    const catalog = candidates.length > 0 ? liveCatalog(session) : undefined;
    return catalog && startable(session, candidates, catalog)[0];
}
/**
 * A `when` step: its reaction guards the rest of the arc it is written in from here, so it joins that arc's frame and
 * goes with it. Its count and its `until` are kept by the step, over every pass of a loop.
 */
export function registerWhen(step, session) {
    const { watch, arc, ...rest } = reactionOf(step.args);
    if (!watch || !arc) {
        return { status: 'failed', verb: 'when', reason: 'when needs watch and arc' };
    }
    let progress;
    if (rest.times !== undefined || rest.until) {
        progress = session.whens.get(step) ?? { runs: 0 };
        session.whens.set(step, progress);
    }
    const frame = session.frames.at(-1);
    frame.handlers.push({ source: step, watch, arc, ...rest, rank: 100 + frame.handlers.length, progress, arm: reactionArm(step) });
    return { status: 'ok', verb: 'when' };
}
/** The name an expression reads through (`fail` in `fail.reason`), when it is a name or a field of one. */
function rootName(ast) {
    return ast.type === 'ident' ? ast.name : ast.type === 'member' ? rootName(ast.recv) : undefined;
}
/** Each step's string args by the name each reads through, if it is one: parsed once per step, not on every run. */
const roots = new WeakMap();
function rootsOf(step) {
    let found = roots.get(step);
    if (!found) {
        found = Object.entries(step.args).flatMap(([key, value]) => {
            try {
                const root = typeof value === 'string' ? rootName(parse(value).ast) : undefined;
                return root ? [[key, root]] : [];
            }
            catch {
                return [];
            }
        });
        roots.set(step, found);
    }
    return found;
}
export function interpolateStep(step, session) {
    if (!session.fail && session.bindings.size === 0) {
        return step;
    }
    const catalog = liveCatalog(session);
    if (!catalog) {
        return step;
    }
    const args = { ...step.args };
    let changed = false;
    for (const [key, root] of rootsOf(step)) {
        const r = root === 'fail' || session.bindings.has(root) ? evaluate(String(args[key]), catalog) : undefined;
        if (r && !r.error) {
            const prose = argKind(session.verbs?.get(step.verb), key) === 'text';
            args[key] = r.value.kind === 'entity' && !prose ? r.value.value.id : stringifyVal(r.value, catalog);
            changed = true;
        }
    }
    return changed ? { ...step, args } : step;
}
/** Verbs whose `until` is their reaction's, not a race of the step: the step itself ends at once. */
const REACTION_VERBS = new Set(['when', 'law']);
export function raceOf(step, session) {
    const until = typeof step.args.until === 'string' ? step.args.until.trim() : '';
    const within = typeof step.args.within === 'number' ? step.args.within : undefined;
    const endless = !!session.verbs?.get(step.verb)?.endless;
    const reaction = endless ? session.running.at(-1) : undefined;
    if (REACTION_VERBS.has(step.verb) || (!until && within === undefined && !reaction)) {
        return undefined;
    }
    const now = session.now();
    const hold = typeof step.args.unbreakable === 'string' ? durationSeconds(step.args.unbreakable) ?? 0 : 0;
    return { until, within, deadline: within === undefined ? Infinity : now + within, reaction, endless, holdUntil: now + hold, stop: new AbortController() };
}
/** Whether `race` is over now: its time is up, its `until` is met, or its reaction's trigger is not true. It notes which. */
export function raceOver(race, session) {
    if (!race.cause && session.now() >= race.deadline) {
        race.cause = 'within';
    }
    // Its watches at its start, then each time its director asks watches (every tick without one).
    const watchedAt = session.watchedAt?.();
    if (race.cause || (watchedAt !== undefined && race.watchedAt === watchedAt)) {
        return !!race.cause;
    }
    race.watchedAt = watchedAt;
    if (race.reaction && session.shields === 0 && session.now() >= race.holdUntil && !triggerIsTrue(race.reaction, session)) {
        race.cause = 'trigger';
    }
    if (!race.cause && race.until) {
        const catalog = liveCatalog(session);
        if (catalog && watchIsTrue(race.until, catalog)) {
            race.cause = 'until';
        }
    }
    return !!race.cause;
}
/**
 * How a step its race stopped ends: as its verb ended it, when that still worked (`wander` with what it saw); else
 * done when its `until` was met or its trigger went, failed when its time ran out, unless it is endless: then that is
 * how it ends.
 */
export function raceResult(race, step, result) {
    if (result?.status === 'ok') {
        return result;
    }
    if (race.cause === 'until' || race.cause === 'trigger' || (race.cause === 'within' && race.endless && !race.until)) {
        return { status: 'ok', verb: step.verb, reason: race.cause === 'within' ? `${race.within}s` : race.cause };
    }
    return { status: 'failed', verb: step.verb, reason: race.until ? `until not met after ${race.within}s` : `not done after ${race.within}s` };
}
/** A query as a step: it worked while its watch is true. A `let` on it names the value, not only whether it was true. */
export function runTest(step, session) {
    const watch = String(step.args.watch ?? '');
    const catalog = liveCatalog(session);
    const r = catalog ? evaluate(watch, catalog) : undefined;
    if (!r || r.error) {
        return { status: 'failed', verb: TEST_VERB, reason: `${watch}: ${r?.error?.message ?? 'there is nothing to ask'}` };
    }
    if (step.let) {
        session.bindings.set(step.let, r.value);
    }
    return isTruthy(r.value) ? { status: 'ok', verb: TEST_VERB } : { status: 'failed', verb: TEST_VERB, reason: `${watch} is false` };
}
/**
 * Whether the trigger of `reaction` is still true. In a reaction's arc, at any depth, what would otherwise go on and on
 * goes on only while it does: a loop asks before each round, and an endless verb (`VerbDef.endless`) stops once it no
 * longer true.
 */
export function triggerIsTrue(reaction, session) {
    const catalog = liveCatalog(session);
    return !catalog || watchIsTrue(reaction.watch, catalog);
}
//# sourceMappingURL=run.js.map