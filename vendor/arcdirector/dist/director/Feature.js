import { hand } from '../internals.js';
/**
 * Something a director can do: hearing, talk, an RTS, a game's own. Added with `addFeature`, or a built-in by its
 * `with*` shortcut (`withMap`). Every hook is empty until a feature overrides it; the director calls each hook on
 * every feature, lowest `order` first, then in the order they were added. Hooks are synchronous, and each touches only
 * its own feature's state. The shape of a Kindling `Component`: `getFeature` is `getComponent`.
 */
export class Feature {
    constructor() {
        /** Where its hooks run among the other features'. The built-ins keep the library's sequence; a game's own come after. */
        this.order = 100;
        /**
         * The key a save keeps its state under (`'feelings'`): set, `exportCast` keeps what {@link toJSON} returns and
         * `restoreCast` hands it to {@link load}. A word of its own, not the class name, which a minifier renames.
         */
        this.saveKey = undefined;
        hand(this, {
            attach: (director) => {
                if (this._director && this._director !== director) {
                    throw new Error('ArcDirector: a feature belongs to one director');
                }
                this._director = director;
            },
        });
    }
    /** Whether it was added to a director yet. */
    get attached() {
        return this._director !== undefined;
    }
    /** The director it was added to. Its hooks run only once it has one. */
    get director() {
        if (!this._director) {
            throw new Error('ArcDirector: this feature was never added (addFeature)');
        }
        return this._director;
    }
    /** Once, when added: register verbs, tools and senses through the director's registries. */
    install() { }
    /** Its state for a save, under its {@link saveKey}; undefined keeps nothing. */
    toJSON() {
        return undefined;
    }
    /**
     * Its state from a save, in place of what it holds: once `restoreCast` cleared the cast, before it is rebuilt.
     * Undefined when the save holds none for it (it had none, or was not there yet).
     */
    load(json) { }
    /** The verbs changed (one added, removed, or given a handler): what it says in their help lines is said again. */
    verbsChanged() { }
    /** Each tick, before the think queue samples the minds' watches. */
    beforeWatches(tick) { }
    /** Each tick, once waits are settled, before characters move. */
    beforeMoves(tick) { }
    /** Each tick, once characters moved. */
    afterMoves(tick) { }
    /** Each tick, last before ready minds start thinking. */
    beforeThinks(tick) { }
    /** A character or collective joined the cast: wired, or the feature added once it was. */
    runnerAdded(runner) { }
    /** A character or collective left the cast: removed, or the whole cast cleared. */
    runnerRemoved(runner) { }
    /** `character` moved from collective `from` to `to`; `null` is on its own, with its own mind or the host's hands. */
    characterMoved(character, from, to) { }
    /** The kind `tags` name, for a character or collective the cast wires: all its tags (`Worker`), and its kit for a spec with none. */
    kindOf(tags) {
        return undefined;
    }
    /** Whether an Arc may aim at `name` though nothing in the world answers to it now (an RTS's sites and kinds). */
    knows(name) {
        return false;
    }
    /** Who of no part of `collective` its character `id` sees, in `mind`'s words (`EnemyKnight 12/28 hp 8m (in reach)`, `(in reach, no clear shot)`, `(out of reach)`): its roster says the nearest. */
    othersSeenBy(id, collective, mind) {
        return [];
    }
    /**
     * `collective`'s side at a glance for its mind's prompt (an RTS's stock, supply, queues and units grouped by kind),
     * in place of its roster of every unit by name and their programs.
     */
    rosterStatus(collective) {
        return undefined;
    }
    /** What it adds to the watch language for `runner`: bindings (an RTS side's numbers), or kernels of its own. */
    watchKernels(runner) {
        return undefined;
    }
    /** `mind` is about to think: what it should know by then, it is told now (hearing tells it what it hears). */
    thinkStarts(mind) { }
    /** What it adds to `mind`'s prompt this think. Called once a think, so it may count thinks. */
    promptPart(mind) {
        return undefined;
    }
    /**
     * Whether `character` perceives `event`, about the characters and things `who`, as it happens (`ArcDirector.pushEvent`).
     * Undefined: this feature has no say.
     */
    perceives(character, event, who) {
        return undefined;
    }
    /** What `selfID` sees from `ctx` (`SightFeature.seenBy`), with what it adds: `objects` as they are by default. */
    seen(ctx, selfID, objects) {
        return objects;
    }
    /**
     * Character `id` looked, for a mind that thinks through its eyes, and made out each of `salience` by id, with how much
     * it stands before it (0–1: close and ahead most).
     */
    looked(id, salience) { }
    /** How `turn` was said, in the word Current Conversation shows it with (`growls`, `angrily`); features' words join in order. */
    manner(turn) {
        return undefined;
    }
    /** Why `arc`, a reply of `mind`'s that reads, would fail as it starts, and the turn that asks for another (no repair turn). */
    replyCheck(mind, arc, format) {
        return undefined;
    }
    /** `mind` reached `goal`, by its `until` or its own word: it is a goal no more. */
    goalReached(mind, goal) { }
    /** Why `call`, a host verb about to start, may not (its reason), or nothing: the first feature that refuses ends it. */
    refuses(call) {
        return undefined;
    }
    /** `runner` is about to run `step`, any verb (`say` and a mind's own too), its group aimed. */
    stepStarts(runner, step) { }
    /** A host verb passed the gate and its handler starts. */
    hostVerbStarted(call) { }
    /** A host verb {@link hostVerbStarted} told of ended, how it went; a handler that threw ended `failed`. */
    hostVerbEnded(call, result) { }
}
/** Feature `type`'s `get*` shortcut, which its file declares on `ArcDirector` typed with the director's context and `shortcuts.ts` builds. */
export function featureGetter(type) {
    return function () {
        return this.getFeature(type);
    };
}
//# sourceMappingURL=Feature.js.map