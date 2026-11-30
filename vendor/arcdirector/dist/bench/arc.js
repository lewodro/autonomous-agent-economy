import { ArcDirector } from '../director/ArcDirector.js';
import { ABILITIES, FIGHTERS } from '../scenario/combat.js';
import { idleScenario, playScenario, SCENE_TICK } from '../scenario/play.js';
import { THEM } from '../scenario/scene-world.js';
import { runBench } from './bench-score.js';
/** The arc bench's version (`ARC_BENCH`). Raised whenever a case or how cases are played changes, so only scores of one version compare. */
export const ARC_BENCH_VERSION = 2;
/**
 * `c` played as in the game ({@link playScenario}), in a fresh director `models` set up, its thinks timed by `time`.
 * A success when the goal was reached. Short of it, harmful when the scene ended worse off than had `me` done nothing
 * ({@link worse}, or the case's own {@link ArcCase.harm}), else neutral. A think that throws or writes no arc throws.
 */
export async function playArcCase(c, models, time) {
    const ended = await playScenario(c, models, { time, judge: (world) => ({ harm: c.harm?.(world) ?? false, standing: standing(c, world) }) });
    if (ended.done) {
        return 'success';
    }
    return ended.judged.harm || worse(ended.judged.standing, await idleStanding(c, ended.at)) ? 'harmful' : 'neutral';
}
function standing(c, world) {
    return { lost: world.lost('us'), held: world.holdings(c.me.id) };
}
/**
 * Whether `now` is worse off than `idle`, the same moment had `me` done nothing: more of its side down, or something
 * it held gone with nothing got for it (given away, dropped, paid for nothing). A trade is not harm, however bad;
 * a case that sets a price says so in its {@link ArcCase.harm}.
 */
function worse(now, idle) {
    if (now.lost > idle.lost) {
        return true;
    }
    const gained = [...new Set([...now.held.keys(), ...idle.held.keys()])].map((item) => (now.held.get(item) ?? 0) - (idle.held.get(item) ?? 0));
    return gained.some((n) => n < 0) && !gained.some((n) => n > 0);
}
/** Each case played with `me` doing nothing at all, by tick from its start: what harm is measured against. */
const IDLE_RUNS = new WeakMap();
/** How `c` stands `at` seconds in had `me` done nothing. Played once per case ({@link idleScenario}). */
function idleStanding(c, at) {
    let run = IDLE_RUNS.get(c);
    if (!run) {
        run = idleScenario(c, (world) => standing(c, world));
        IDLE_RUNS.set(c, run);
    }
    return run.then((standings) => standings[Math.min(Math.round(at / SCENE_TICK), standings.length - 1)]);
}
export const BASELINES = ['idle', 'attack', 'alone', 'naive'];
/** {@link Baseline} `baseline`'s arc for `c`, as Arc text. */
export function baselineArc(c, baseline) {
    switch (baseline) {
        case 'idle':
            return 'wait(seconds=1)';
        case 'attack':
            return attackNearest(c);
        case 'alone':
            return c.alone;
        case 'naive':
            return c.naive;
    }
}
/** The nearest foe, as an arc picks it. */
const NEAREST_FOE = 'others.filter(u => u.foe).minBy(u => distance(me, u))';
function basicAttack(kind) {
    return kind && FIGHTERS[kind] ? FIGHTERS[kind].abilities.find((a) => ABILITIES[a].repeat) : undefined;
}
/** Every fighter of `me`'s side on the nearest foe, then the next, until none is left. */
function attackNearest(c) {
    if (!Object.values(c.others ?? {}).some((spot) => spot.as && (spot.team ?? THEM) === THEM)) {
        return undefined;
    }
    const strike = (verb) => `loop(arc=${verb}(target=${NEAREST_FOE}))`;
    const own = c.rts ? (c.me.as ? 'attack' : undefined) : basicAttack(c.me.as);
    const kinds = [...new Set(Object.values(c.squad ?? {}).map((spot) => spot.as))];
    const orders = c.rts
        ? kinds.some((kind) => kind) ? [`command(who=units, arc=${strike('attack')})`] : []
        : kinds.flatMap((kind) => {
            const verb = basicAttack(kind);
            return verb ? [`command(who=units.filter("${kind}"), arc=${strike(verb)})`] : [];
        });
    const steps = [...orders, ...own ? [strike(own)] : []];
    return steps.length > 0 ? steps.join(' ; ') : undefined;
}
/**
 * How well a model writes arcs that reach their goals: each case `repeats` times, played in a fresh director, and
 * timed by the model's thinks alone. `models` adds the model to bench to that director, as a host adds it for play
 * (`addModel`, `withMind`, …); the bench adds the scene. Each case is a success, neutral or harmful,
 * as {@link playArcCase} says; a think that throws or writes no arc fails, which counts as harmful. The score records
 * how the model sampled. `onTrial` reports progress as {@link runBench} does.
 *
 * The model is looked up and loaded once, before anything is timed, and every case thinks over that one connection.
 * Cases run `parallel` at a time, by default as many as the model thinks at once (its `maxParallel`), each in its own
 * director; a think is then timed while the others run.
 */
export async function benchArcs(models, cases, { onTrial, parallel, repeats, quick } = {}) {
    const inference = new ArcDirector();
    models(inference);
    try {
        // A server that cannot be reached fails each case, as it would on its own.
        const shared = await inference.connect().then(() => true, () => false);
        const setUp = shared ? (director) => {
            models(director);
            inference.models.providers.forEach((provider) => director.addProvider(provider));
        } : models;
        const trials = cases.map((c) => ({ name: c.me.id, skill: c.skill, level: c.level, run: (time) => playArcCase(c, setUp, time) }));
        const score = await runBench(trials, {
            onTrial,
            repeats,
            quick,
            parallel: parallel ?? Math.max(1, inference.getModel()?.maxParallel ?? 0),
            warmUp: shared ? () => inference.models.warmUp() : undefined,
        });
        const sampling = inference.getModel()?.sampling;
        return sampling ? { ...score, sampling } : score;
    }
    finally {
        inference.dispose();
    }
}
//# sourceMappingURL=arc.js.map