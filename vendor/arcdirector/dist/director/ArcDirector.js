import { parseArcText } from '../arc/arc-parse.js';
import { withLoneWait } from '../arc/choose.js';
import { arcArg } from '../arc/wire.js';
import { arcSteps, ArcError, BlockedArcError } from '../arc/arc-types.js';
import { choicePrompt } from '../character/choice.js';
import { lawGroup } from '../arc/laws.js';
import { Character } from '../character/Character.js';
import { Collective } from '../collective/Collective.js';
import { idsIn, namedText } from '../character/text-with-ids.js';
import { hand, internalsOf } from '../internals.js';
import { mindTools } from '../mind/mind.js';
import { buildCatalog } from '../expr/natives.js';
import { evaluate } from '../expr/eval.js';
import { ABSENT, ExprError, SampleCache } from '../expr/expr-types.js';
import { evaluateWho, lawMatches } from '../collective/who.js';
import { createArcSession, DEFAULT_REARM, firstStartable, pollArcSession, reactionOf, watchIsTrue } from '../arc/run.js';
import { PriorityThinkQueue } from '../think/queue.js';
import { FAILED_ARC_SCORE } from '../think/scheduler.js';
import { callEach } from './director-types.js';
import { ModelRegistry } from './model-registry.js';
import { checkAxes } from '../world/axes.js';
import { OffersFeature } from '../world/OffersFeature.js';
import { GoalsFeature } from '../character/GoalsFeature.js';
import { Registry } from './Registry.js';
import { Verbs } from './Verbs.js';
import { WorldVerbsFeature } from '../world/WorldVerbsFeature.js';
import { Cast, collectiveOf, ownMindOf, remove } from './Cast.js';
import { Dispatcher } from './Dispatcher.js';
import { fit, Watches } from './Watches.js';
/** Game seconds between the tries `tick` makes to connect while the servers do not answer. */
const RETRY_SECONDS = 3;
/** Whether an interval of `every` seconds that last fired at `last` is due at `now` (game time adds up in floating point). */
function due(last, every, now) {
    return last === undefined || now - last >= every - 1e-6;
}
/**
 * `TCtx`: what the game hands a verb, sense or watch about a character (`withContext`). `TEntity`: the game's own type
 * for things in its world (`withWorld`).
 */
export class ArcDirector {
    /** Its servers and models answered: thinks run. Until then laws, programs and moves still run on every tick. */
    get connected() {
        return this._connected && !this._disposed;
    }
    /**
     * Wires the cast if it is not yet, then connects every server and model, and resolves once they answer (loaded and
     * warm). Rejects with the first assembly or connection error, which `onLog` hears too; called again, it tries again.
     * Optional: `tick` does the same on its own, every 3 game seconds until they answer.
     */
    async connect() {
        if (this._disposed) {
            throw new Error('ArcDirector disposed');
        }
        try {
            this.wire();
            if (!this._connected) {
                this._connecting ??= this.connectInference().finally(() => {
                    this._connecting = undefined;
                });
                await this._connecting;
            }
        }
        catch (err) {
            const text = err instanceof Error ? err.message : String(err);
            this.log({ name: 'ArcDirector', message: text });
            throw err instanceof Error ? err : new Error(text);
        }
        return this;
    }
    /**
     * Build the cast from the specs, once: the first `tick`, and every accessor that hands out cast objects, call it.
     * Throws, building nothing, when a kit names what nothing registers or a spec does not hold together.
     */
    wire() {
        if (this._wired || this._disposed) {
            return;
        }
        // Set first: a host's context or kernels asked while wiring may ask for the cast again.
        this._wired = true;
        try {
            this.syncVerbSchemas();
            this._cast.reportMissingNames();
            this._cast.wireAll(this._cast.stored);
            this._cast.stored = undefined;
        }
        catch (err) {
            this._cast.clear();
            this._wired = false;
            throw err;
        }
    }
    /** A setting the cast copied when it was wired changed (`Cast.rewire`). A running arc goes on; its next step sees the new kit. */
    rewire() {
        if (!this._wired) {
            return;
        }
        this.syncVerbSchemas();
        this._cast.rewire();
    }
    /** Write `entry` to the log `onLog` hears. */
    log(entry) {
        // A listener that throws is not logged: that would only ask it again.
        callEach('onLog', this._listeners.onLog, [entry]);
    }
    /** Hear what the director logs: models, picks, failures. Each call adds a listener. */
    onLog(fn) {
        this._listeners.onLog.push(fn);
        return this;
    }
    /** Call every listener `on` added, each guarded: one that throws is logged, and the rest still hear. */
    tell(on, ...args) {
        callEach(on, this._listeners[on], args, (entry) => this.log(entry));
    }
    /** Game seconds its ticks have added up to: the clock its deadlines, rearms and memories go by. A save keeps it. */
    get time() {
        return this._time;
    }
    /**
     * `dt` game seconds pass: laws, programs, moves, sounds and talk run, and ready minds think once connected. Until
     * then it connects on its own (wiring the cast first) every 3 game seconds; what goes wrong goes to `onLog`, and
     * nothing runs while the cast cannot be wired. A `dt` of 0 or less (a paused game) does nothing.
     */
    tick(dt) {
        if (this._disposed || !(dt > 0)) {
            return;
        }
        this._time += dt;
        const now = this._time;
        if (!this._connected && !this._connecting && now >= this._retryAt) {
            this._retryAt = now + RETRY_SECONDS;
            void this.connect().catch(() => undefined);
        }
        if (!this._wired) {
            return;
        }
        const watch = due(this._watchedAt, this._intervals.watch, now);
        const think = due(this._thoughtAt ??= now, this._intervals.think, now);
        if (watch) {
            this._watchedAt = now;
        }
        if (think) {
            this._thoughtAt = now;
        }
        const rows = this._cast.ordered();
        for (const row of rows) {
            internalsOf(row.runner).stamp(now, this._watchedAt);
            row.runner.refreshKit();
        }
        for (const mind of this.minds()) {
            internalsOf(mind).stamp(now);
        }
        const step = { dt, now, watch, think };
        this._features.forEach((feature) => feature.beforeWatches(step));
        // Built only for the minds whose watches are asked this tick: a view per character is not cheap.
        const catalogs = {
            get: (id) => {
                try {
                    const mind = this.mindByID(id);
                    return mind && this._watches.catalogsFor(mind);
                }
                catch {
                    return undefined;
                }
            },
        };
        this._readyThink.push(...this._queue.tick(dt, think ? catalogs : undefined));
        this._dispatcher.tickWaits();
        this._features.forEach((feature) => feature.beforeMoves(step));
        this._dispatcher.mover.tick();
        this._features.forEach((feature) => feature.afterMoves(step));
        for (const row of rows) {
            row.cache.commit();
        }
        if (watch) {
            this.tickAllLaws();
        }
        this._features.forEach((feature) => feature.beforeThinks(step));
        this.drain(now);
    }
    /** Every director has every mind's own tools, goals reached, offers and the world verbs. */
    constructor() {
        // ---- Lifecycle ----
        /** The cast is built from the specs (`wire`). Every builder works before and after. */
        this._wired = false;
        this._connected = false;
        /** The game time `tick` next tries to connect at, while not connected. */
        this._retryAt = 0;
        this._disposed = false;
        this._time = 0;
        this._listeners = { onLog: [], onStep: [], onThink: [], onAbortArc: [], onCommanderVacant: [] };
        // ---- Features ----
        /** Every feature added, lowest `order` first, then in the order they were added. */
        this._features = [];
        this._cast = new Cast(this);
        this._watches = new Watches(this);
        this._dispatcher = new Dispatcher(this);
        // ---- Inference ----
        /** The providers and the one index of model roles on them; every request timed (`infer`) and logged (`onLog`). */
        this.models = new ModelRegistry((entry) => this.log(entry));
        // ---- Choice (System One picking) ----
        /** One pick closure per character, so `withheldVerbs` asking for it every refresh stays cheap. */
        this._picks = new WeakMap();
        // ---- Verbs and dispatch ----
        /**
         * The verbs arcs may name, with the host's handlers, aliases and gate: `withVerbs((v) => v.addStock().add('ring', …))`.
         * Every character and collective parses and runs with it, so a change reaches them at once.
         */
        this.verbs = new Verbs(() => this.syncVerbSchemas());
        /** Every open offer (`OffersFeature`), saved with the cast. */
        this.offers = new OffersFeature();
        /** The stock world verbs, crowds and group walks (`withWorld`, `withWorldVerbs`). */
        this._worldVerbs = new WorldVerbsFeature();
        // ---- Perception (sight, hearing, kernels, catalogs) ----
        /** What minds sense, by name, in prompt order: `withSenses((s) => s.add('weather', (ctx, mind) => …))`. */
        this.senses = new Registry(() => this.rewire());
        // ---- Mind configuration ----
        this._mindDefaults = {};
        /** What minds may look up as they think, by name: `withTools((t) => t.add('sniff', { description, parameters, handler }))`. */
        this.tools = new Registry();
        // ---- Thinking (queue, drain, laws tick) ----
        this._queue = new PriorityThinkQueue();
        this._rearm = DEFAULT_REARM;
        this._intervals = { watch: 0.05, think: 0.25 };
        /** Minds whose think in flight came of a rethink alone: their laws need not wait for it. */
        this._rethinks = new Set();
        this._readyThink = [];
        hand(this, {
            features: this._features,
            worldVerbs: this._worldVerbs,
            cast: this._cast,
            watches: this._watches,
            dispatcher: this._dispatcher,
            readyThink: this._readyThink,
            thinkDue: (mindID, except) => this.thinkDue(mindID, except),
            pick: (runner) => this.pickFor(runner),
            listeners: this._listeners,
            tell: (on, ...args) => this.tell(on, ...args),
            law: (runner, step) => this.handleLaw(runner, step),
            watchedAt: () => this._watchedAt,
        });
        Object.entries(mindTools()).forEach(([name, tool]) => this.tools.add(name, tool));
        this.addFeature(new GoalsFeature()).addFeature(this.offers).addFeature(this._worldVerbs);
    }
    /**
     * Add `feature`, any time: it installs at once (its verbs, tools and senses), and one added to a cast already wired
     * meets every character, collective and mind in it. Adding it again does nothing.
     */
    addFeature(feature) {
        if (this._features.includes(feature)) {
            return this;
        }
        if (feature.saveKey !== undefined && this._features.some((other) => other.saveKey === feature.saveKey)) {
            throw new Error(`ArcDirector: two features save as '${feature.saveKey}'`);
        }
        internalsOf(feature).attach(this);
        const after = this._features.findIndex((other) => other.order > feature.order);
        this._features.splice(after < 0 ? this._features.length : after, 0, feature);
        feature.install();
        if (this._wired) {
            for (const { runner } of this._cast.rows.values()) {
                feature.runnerAdded(runner);
            }
        }
        return this;
    }
    /**
     * The feature of `type` on this director, if any: Kindling's `getComponent`, Unity's `GetComponent<T>()`. For a game's
     * own: a built-in has its `get*` shortcut (`getSight()`), typed with this director's context.
     */
    getFeature(type) {
        return this._features.find((feature) => feature instanceof type);
    }
    /**
     * The feature of `type` here, else `make()`; `configure` it, then add it if it is new, so it installs configured. What
     * a built-in feature's `with*` shortcut does, so a second call configures the same feature again (`withMap`, `withTalk`, …).
     */
    configureFeature(type, make, configure) {
        const feature = this.getFeature(type) ?? make();
        configure?.(feature);
        return this.addFeature(feature);
    }
    /** Every runner's laws and standing `choose`, and each collective's laws. */
    tickAllLaws() {
        for (const { runner } of this._cast.rows.values()) {
            if (!(runner instanceof Character)) {
                continue;
            }
            if (!runner.collective) {
                this.tickLaws(runner);
            }
            this.tickStanding(runner);
        }
        for (const { runner } of this._cast.rows.values()) {
            if (!(runner instanceof Collective)) {
                continue;
            }
            // Whatever brought it down, a mind does not go on thinking through it.
            const commander = runner.commander;
            if (commander && this._world?.hasFallen?.(commander.id)) {
                internalsOf(runner).vacate(commander);
            }
            this.tickCollectiveLaws(runner);
        }
    }
    dispose() {
        this._disposed = true;
        this._cast.clear();
        this.models.dispose();
    }
    /** `provider` under its name, any time, in place of one named alike; each role it holds moves to it. */
    addProvider(provider) {
        this.models.addProvider(provider);
        return this;
    }
    /** Provider `name`; each `get*` shortcut gives its own kind typed (`getLMStudio`). */
    getProvider(name) {
        return this.models.getProvider(name);
    }
    /** Model `role`, or the default when it is omitted or gone, once its provider answered. */
    getModel(role) {
        return this.models.live(role);
    }
    /** A chat model, unless every character acts by a standing `choose` on a System One that needs no chat. */
    needsChat() {
        return this.models.roles.length === 0
            || this._cast.collectiveSpecs.length > 0
            || this._cast.solo.some((spec) => spec.mind)
            || Object.values(this._cast.stored?.characters ?? {}).some((json) => json.mind);
    }
    async connectInference() {
        await this.models.start();
        if (!this.models.live() && this.needsChat()) {
            throw new Error('ArcDirector: no inference (addLMStudio / addOllama / addWllama / addFake / addProvider)');
        }
        this._connected = true;
    }
    /**
     * What `id`'s System One would be asked now to pick among `choices` (arcs, or arc text), as `choose` words it
     * ({@link choicePrompt}); undefined when none can run. `doing` and `last` stand in for its verb and last choice.
     */
    choiceQuestion(id, choices, { doing, last } = {}) {
        const runner = this.character(id) ?? this.collective(id);
        if (!runner) {
            throw new Error(`no character or collective ${id}`);
        }
        const arcs = Object.fromEntries(Object.entries(choices).map(([name, arc]) => [name, typeof arc === 'string' ? parseArcText(arc, this.verbs) : arc]));
        return this.choiceQuestionOf(runner, arcs, doing ?? runner.verb, last);
    }
    choiceQuestionOf(runner, choices, verb, last) {
        return choicePrompt({ id: runner.id, verb, last, catalog: runner.catalog?.(), choices: withLoneWait(choices), verbs: this.verbs });
    }
    /** Start a character's standing `choose` while it is idle, System One is on, and its `until` is not met. */
    tickStanding(character) {
        const standing = this._cast.standing.get(character);
        if (!standing || character.arcSession || this._time < standing.restUntil || !this.pickFor(character)) {
            return;
        }
        const catalog = standing.until ? character.catalog?.() : undefined;
        if (standing.until && catalog && watchIsTrue(standing.until, catalog)) {
            return;
        }
        void character.enact(standing.arc).then((result) => {
            // A dead endpoint or a bad pick rests like a handler would, instead of asking again every tick.
            if (result.status === 'failed') {
                standing.restUntil = this._time + character.cooldown;
            }
        }, (err) => {
            standing.restUntil = this._time + character.cooldown;
            this.log({ name: character.id, message: `choose: ${err instanceof Error ? err.message : String(err)}`, error: true });
        });
    }
    /**
     * The name of a runner's System One: the one its spec names, else its collective's, else the default. A spec's
     * `null` means none there, whatever the default is.
     */
    systemOneOf(runner) {
        const specs = [
            this._cast.rows.get(runner.id)?.spec,
            runner instanceof Character && runner.collective ? this._cast.rows.get(runner.collective.id)?.spec : undefined,
        ];
        const assigned = specs.find((spec) => spec?.systemOne !== undefined)?.systemOne;
        const name = assigned === undefined ? this.models.defaultSystemOne : assigned;
        return name && this.models.has(name) ? name : null;
    }
    /** This runner's pick while it has a System One. */
    pickFor(runner) {
        if (!this.systemOneOf(runner)) {
            return undefined;
        }
        let pick = this._picks.get(runner);
        if (!pick) {
            pick = (goal, choices, last) => this.pick(runner, goal, choices, last);
            this._picks.set(runner, pick);
        }
        return pick;
    }
    /**
     * Ask which of `choices` serves `goal` now, worded by {@link choicePrompt}. A lone choice left is taken unasked;
     * with none left the pick fails unasked. The runner's own System One answers first; when it fails or names no
     * choice, every other System One in turn, then the runner's chat model. One that failed rests a while.
     */
    async pick(runner, goal, choices, last) {
        const own = this.systemOneOf(runner);
        if (!own) {
            throw new Error('System One is off');
        }
        const prompt = this.choiceQuestionOf(runner, choices, runner.verb, last);
        if (!prompt) {
            throw new Error('no choice can run now');
        }
        const { state, criteria } = prompt;
        const shown = Object.keys(criteria);
        const now = performance.now();
        if (shown.length === 1) {
            this.logPick(runner, goal, `${shown[0]}, the only one that can run`, now, [], state, criteria);
            runner.record.picked(shown[0]);
            return shown[0];
        }
        const { name, by, misses } = await this.models.pick(own, state, goal, criteria, runner.mind?.setting('model'));
        this.logPick(runner, goal, name ? `${name} by ${by}` : 'nothing', now, misses, state, criteria);
        if (!name) {
            throw new Error(misses.join('; ') || 'no System One answered');
        }
        runner.record.picked(name);
        return name;
    }
    logPick(runner, goal, answer, started, misses, state, criteria) {
        const lines = Object.entries(criteria).map(([key, arc]) => `  ${key}: ${arc}`).join('\n');
        this.log({
            name: runner.id,
            message: `choose ${JSON.stringify(goal)} → ${answer} in ${Math.round(performance.now() - started)}ms`
                + `${misses.length > 0 ? ` (${misses.join('; ')})` : ''}\n${state}\n${lines}`,
            error: answer === 'nothing',
        });
    }
    /** The game's world (`withWorld`), if it gave one. */
    get world() {
        return this._world;
    }
    /**
     * The game's world: where things are, how characters move, and how items, uses, looks, and trades work, with the
     * stock world verbs (`go_to`, `pick_up`, `offer`, …) run on it, and the watch geometry. Its crowds and group walks:
     * `withWorldVerbs`. Every part but `find` receives a `TEntity`.
     */
    withWorld(world) {
        // Axes that say too little, or are skewed, fail here rather than at the first look.
        if (world.geometry) {
            checkAxes(world.geometry.axes);
        }
        this._world = world;
        this._dispatcher.moveIn(world);
        return this;
    }
    /** Configure the verbs: `withVerbs((v) => v.addStock().add('ring', { args, help, handler }).withGate(…))`. */
    withVerbs(configure) {
        configure(this.verbs);
        return this;
    }
    /**
     * What the registry says that other settings decide, kept in step with them; run again whenever one changes. A law
     * whose whole arc is an alias with a watch may leave its own out; every feature says what it adds to help lines again.
     */
    syncVerbSchemas() {
        const law = this.verbs.get('law');
        if (this.verbs.list().some((spec) => this.verbs.alias(spec.name)?.watch !== undefined) && law?.args.watch?.kind === 'watch') {
            this.verbs.redefine('law', { ...law, args: { ...law.args, watch: { ...law.args.watch, kind: 'watch?' } } });
        }
        this._features.forEach((feature) => feature.verbsChanged());
    }
    /** What runs a verb that nothing else handles: one handler, since it answers how the step went. */
    onVerb(fn) {
        this._dispatcher.catchAll = fn;
        return this;
    }
    /** Whenever a character is stopped: end what the host runs for it. Each call adds a listener. */
    onAbortArc(fn) {
        this._listeners.onAbortArc.push(fn);
        return this;
    }
    /** After a host verb resolves. `say` does not come through here. Each call adds a listener. */
    onStep(fn) {
        this._listeners.onStep.push(fn);
        return this;
    }
    /** Stop whatever character `id` is doing now: its waits and moves here, the rest through `onAbortArc`. */
    abortArc(id) {
        this._dispatcher.stop(id);
    }
    /**
     * `law` / `unlaw` from `runner`. The voice of a collective writes the collective's own laws; anyone else
     * writes its own, which a character in a collective keeps there (`Tom.flee`).
     */
    handleLaw(runner, step) {
        const home = runner.isVoice ? collectiveOf(runner) ?? runner : runner;
        const name = typeof step.args.name === 'string' && step.args.name ? step.args.name : undefined;
        if (step.verb === 'unlaw') {
            if (!name) {
                return { status: 'failed', verb: 'unlaw', reason: 'unlaw needs name' };
            }
            home.removeLaw(name);
            return { status: 'ok', verb: 'unlaw' };
        }
        const who = typeof step.args.who === 'string' ? step.args.who : undefined;
        if (who && !home.lawsTakeWho()) {
            const reason = collectiveOf(runner) ? 'your own law reaches only you; it has no who' : 'solo law has no who';
            return { status: 'failed', verb: 'law', reason };
        }
        const arc = arcArg(step.args.arc, this.verbs);
        // A law whose whole arc is one alias takes the alias's watch, who, rearm and name when it gives none.
        const alias = arc?.length === 1 ? this.verbs.aliasPart(arc[0], 'watch') : undefined;
        const watch = typeof step.args.watch === 'string' && step.args.watch ? step.args.watch : alias ?? '';
        if (!watch || !arc) {
            return { status: 'failed', verb: 'law', reason: 'law needs watch and arc' };
        }
        const aliasWho = arc.length === 1 && home.lawsTakeWho() ? this.verbs.aliasPart(arc[0], 'who') : undefined;
        const aliasName = arc.length === 1 && this.verbs.alias(arc[0].verb) ? arc[0].verb : undefined;
        const aliasRearm = aliasName ? this.verbs.alias(aliasName).rearm : undefined;
        // All units shouting one line is never what is meant: it is the commander's own.
        const speaks = home.lawsTakeWho() && home.voice !== home && arcSteps(arc).every((part) => part.verb === 'say');
        if (!home.addLaw({ rearm: aliasRearm, ...reactionOf(step.args), name: name ?? aliasName, who: who ?? aliasWho ?? (speaks ? 'me' : undefined), watch, arc })) {
            return { status: 'failed', verb: 'law', reason: `no law${name ? ` ${name}` : ''}: too many laws, or a bad name; unlaw one first` };
        }
        return { status: 'ok', verb: 'law' };
    }
    /** `then(this)` when `condition` is true, else `otherwise(this)`, so a condition need not break the chain. */
    if(condition, then, otherwise) {
        (condition ? then : otherwise)?.(this);
        return this;
    }
    // ---- Arc checks ----
    /**
     * What each mind is doing as it thinks, down to its reply as it is written, and the orders it gives: for a host to
     * show. Each call adds a listener.
     */
    onThink(fn) {
        this._listeners.onThink.push(fn);
        return this;
    }
    /** Configure the senses: `withSenses((s) => s.add('weather', (ctx, mind) => …).remove('carrying'))`. */
    withSenses(configure) {
        configure(this.senses);
        return this;
    }
    /**
     * How each mind names other characters: `seen` returns a base name from what the mind holds about the target, which
     * its owner's book keeps stable and numbers (`EnemyWitch2`). Arcs, laws and watches stay in ids.
     */
    withNames(seen) {
        this._watches.names = seen;
        this.rewire();
        return this;
    }
    /** What the mind of character or collective `observerID` calls a character, for host-built text such as a sight `note`. */
    seen(observerID, target) {
        return (this.character(observerID) ?? this.collective(observerID))?.mind?.seen(target) ?? target.id;
    }
    /**
     * `expr` (watch syntax) as character or collective `id` sees the world now, for host tools such as a camera that
     * follows `others.filter(u => doing(u, "cleave"))`. Every character in `others` carries its `busy` and `verb`. A
     * collective sees as its laws do: through its commander, else through all its characters.
     */
    evaluate(id, expr) {
        const runner = this.character(id);
        const ctx = runner?.context();
        const kernels = runner && ctx !== undefined ? this._watches.kernelsFor(runner, ctx) : undefined;
        const collective = runner ? undefined : this.collective(id);
        const catalog = kernels ? buildCatalog(kernels) : collective && this._watches.catalog(collective.voice);
        return catalog ? evaluate(expr, catalog) : { value: ABSENT, error: new ExprError(`${id} has no view of the world`) };
    }
    /** Whether watch `watch` is met for character or collective `id`, as it sees the world now: false where it does not evaluate. */
    isMet(id, watch) {
        const r = this.evaluate(id, watch);
        return !r.error && fit(r.value) > 0;
    }
    withContext(fn) {
        this._watches.context = fn;
        return this;
    }
    withKernels(fn) {
        this._watches.kernels = fn;
        this.rewire();
        return this;
    }
    /**
     * The game's own functions in the watch language, by name (`isInside(me, Hut)`), over the built-in and features'
     * ones. Each gets its args and the catalog it runs in: `me`, and `point(who)` to measure where someone is (as if
     * `me` stood where a verb asks). A second call replaces the first.
     */
    withFunctions(functions) {
        this._watches.functions = functions;
        return this;
    }
    /** How values read in the watch language are written back as text (`observe`'s answers, a step's args): by kind. */
    withStringifiers(stringifiers) {
        this._watches.stringifiers = stringifiers;
        return this;
    }
    /** The watch-language view `runner` has from `ctx` now, its collective's `units` too; none without `withKernels`. */
    catalogOf(runner, ctx) {
        return this._watches.catalog(runner, ctx, new SampleCache());
    }
    /** Character or collective `id`'s context (`withContext`); none when it has none, or asking threw. */
    contextOf(id) {
        try {
            return this._watches.context?.(id);
        }
        catch {
            return undefined;
        }
    }
    /** The director's layer of every mind's settings, as `withMind` set it: what features read the currency from. */
    get mindDefaults() {
        return this._mindDefaults;
    }
    /**
     * The director's layer of every mind's settings, under each mind's own: `withMind({ currency: 'gold' })`, merged into
     * what earlier calls set (`undefined` unsets one). A change reaches every mind on its next think.
     */
    withMind(settings) {
        Object.assign(this._mindDefaults, settings);
        // The queue keeps its own copy of what wakes a mind.
        for (const mind of this._cast.minds()) {
            this._cast.enqueue(mind);
        }
        return this;
    }
    /** Configure the tools: `withTools((t) => t.add(name, spec))`; a look-ahead in a game is `t.add('chess_move', searchTool(spec))`. */
    withTools(configure) {
        configure(this.tools);
        return this;
    }
    // ---- Cast (specs, rows, wiring, membership, save) ----
    /** Game seconds a standing `choose` rests after a failed pick, for every runner without its own. Default 8. */
    withCooldown(seconds) {
        this._cast.cooldown = seconds;
        this.rewire();
        return this;
    }
    /** What a character or collective spec without a `kit` gets (`withDefaultKit`), if the host or a genre said. */
    get defaultKit() {
        return this._cast.defaultKit;
    }
    /** Used when a character or collective spec omits `kit`, a collective's characters too. */
    withDefaultKit(kit) {
        this._cast.defaultKit = kit;
        this.rewire();
        return this;
    }
    /** A collective's commander left or died. Name a new one with `collective.commander = …`. Each call adds a listener. */
    onCommanderVacant(fn) {
        this._listeners.onCommanderVacant.push(fn);
        return this;
    }
    /**
     * A character on its own: an NPC with `mind` settings, or one the host drives (the Player) without them.
     * Its id must be new among characters and collectives.
     */
    addCharacter(spec) {
        const cast = this._cast;
        cast.claimID(spec.id);
        cast.solo.push(spec);
        cast.specs.set(spec.id, spec);
        if (this._wired) {
            cast.reportMissingNames([spec]);
            cast.wireCharacter(spec);
        }
        return this;
    }
    /** Characters sharing one mind. Its id and its characters' ids must be new. */
    addCollective(spec) {
        // Its own list: `removeCharacter` trims it, and the host's spec stays whole for the next director.
        const own = { ...spec, characters: [...(spec.characters ?? [])] };
        const cast = this._cast;
        cast.claimID(own.id);
        for (const character of own.characters) {
            cast.claimID(character.id);
            cast.specs.set(character.id, character);
        }
        cast.collectiveSpecs.push(own);
        if (this._wired) {
            cast.reportMissingNames([own, ...own.characters.filter((c) => c.kit)]);
            cast.wireCollective(own);
        }
        return this;
    }
    /** Remove a character for good, on its own or from its collective. A commander's leaving tells `onCommanderVacant`. */
    removeCharacter(id) {
        const cast = this._cast;
        cast.specs.delete(id);
        remove(cast.solo, id);
        for (const spec of cast.collectiveSpecs) {
            remove(spec.characters ?? [], id);
        }
        cast.dropCharacter(id);
        return this;
    }
    /** Remove a collective. Its characters stay, each on its own: with a fresh mind if their spec gave one settings. */
    removeCollective(id) {
        const cast = this._cast;
        const spec = remove(cast.collectiveSpecs, id);
        const runner = cast.rows.get(id)?.runner;
        const members = (runner instanceof Collective ? runner.characters : spec?.characters ?? []).map((c) => c.id);
        for (const member of members) {
            const memberSpec = cast.specs.get(member);
            if (memberSpec) {
                cast.solo.push(memberSpec);
            }
        }
        cast.dropCollective(id);
        return this;
    }
    /** Character `id`, on its own or in a collective. Like every accessor of the cast, it wires the cast first. */
    character(id) {
        this.wire();
        const runner = this._cast.rows.get(id)?.runner;
        return runner instanceof Character ? runner : undefined;
    }
    /** Every character: on its own or in a collective. */
    characters() {
        this.wire();
        return [...this._cast.rows.values()].flatMap(({ runner }) => (runner instanceof Character ? [runner] : []));
    }
    collective(id) {
        this.wire();
        const runner = this._cast.rows.get(id)?.runner;
        return runner instanceof Collective ? runner : undefined;
    }
    collectives() {
        this.wire();
        return [...this._cast.rows.values()].flatMap(({ runner }) => (runner instanceof Collective ? [runner] : []));
    }
    /** Every mind that thinks: characters' own, then collectives'. */
    minds() {
        this.wire();
        return this._cast.minds();
    }
    /**
     * What sleep does, for the whole cast at once: every holder of every memory forgets what has faded for it (its mind's
     * `forgetfulness`), memories told alike fold into one, and every mind's name book drops whom nothing names any more. A
     * character far off that thinks no more forgets too. One mind alone: `mind.forgetFaded()`.
     */
    forgetFaded() {
        this.wire();
        this._cast.pool.forgetFaded(this._time);
        for (const mind of this._cast.minds()) {
            mind.pruneNames();
        }
    }
    /**
     * Every character and collective, as a save, each name book pruned first. Restore it with `restoreCast`. As JSON holds
     * it: ±Infinity as the largest number (a memory that never fades still never fades), NaN as null (unset).
     */
    exportCast() {
        for (const runner of [...this.characters(), ...this.collectives()]) {
            runner.mind?.pruneNames();
        }
        const characters = {};
        for (const character of this.characters()) {
            characters[character.id] = character.toJSON();
        }
        const collectives = {};
        for (const collective of this.collectives()) {
            collectives[collective.id] = collective.toJSON();
        }
        const features = {};
        for (const feature of this._features) {
            const json = feature.saveKey === undefined ? undefined : feature.toJSON();
            if (json !== undefined) {
                features[feature.saveKey] = json;
            }
        }
        const cast = { characters, collectives, memories: this._cast.pool.toJSON(), features, time: this._time };
        return JSON.parse(JSON.stringify(cast, (key, value) => (value === Infinity ? Number.MAX_VALUE : value === -Infinity ? -Number.MAX_VALUE : value)));
    }
    /**
     * Rebuild the cast from `exportCast`, under the specs added here. Before the cast is wired it is kept, and the cast
     * is built from it then. A collective's characters come from the save, so ones that joined or died stay that way.
     */
    restoreCast(cast) {
        this._time = cast.time ?? this._time;
        if (!this._wired) {
            this._cast.stored = cast;
            return;
        }
        this._cast.clear();
        this._cast.wireAll(cast);
    }
    /**
     * Tell `event` to those who perceive it, each mind once, known by those of its characters who do: whom `knownBy`
     * names; every character for `'everyone'` or an event about no one (`who: []`, or a text that names no one); else
     * the ones it is about and those any feature says perceive one of them (`Feature.perceives`), everyone where no
     * feature has a say. Stamped with the director's time once, so every mind keeps it as the same event.
     */
    pushEvent(event) {
        const timestamp = event.timestamp ?? this._time;
        const who = event.who ?? [...new Set(idsIn(namedText(event.text)))];
        const all = event.knownBy === 'everyone' || (event.knownBy === undefined && who.length === 0);
        const perceives = (id) => {
            if (all || Array.isArray(event.knownBy)) {
                return all || event.knownBy.includes(id);
            }
            const character = this.character(id);
            const says = character ? this._features.map((feature) => feature.perceives(character, event, who)).filter((say) => say !== undefined) : [false];
            return who.includes(id) || says.length === 0 || says.includes(true);
        };
        for (const mind of this.minds()) {
            const knownBy = mind.thinksFor().filter(perceives);
            if (knownBy.length > 0) {
                mind.pushEvent({ ...event, timestamp, knownBy });
            }
        }
    }
    /** Your own queue minds wait in to think; `withPriorityThinkQueue` (the default) and `withSimpleThinkQueue` set the stock ones. */
    withQueue(queue) {
        this._queue = queue;
        for (const mind of this._cast.minds()) {
            this._cast.enqueue(mind);
        }
        this.rewire();
        return this;
    }
    /** Game seconds a `when`'s or a law's watch must have been false before it starts again, unless it sets its own `rearm`. Default 1. */
    withRearm(seconds) {
        this._rearm = Math.max(0, seconds);
        return this;
    }
    /**
     * Game seconds between asks of the watches: every `watch` (default 0.05) laws, parked `when`s and steps' `until`s; every
     * `think` (default 0.25) the minds' own watches and goals' `until`s. `watch` fires on the first tick, `think` an interval after.
     */
    withIntervals(intervals) {
        this._intervals = { ...this._intervals, ...intervals };
        return this;
    }
    /** The queue minds wait in to think (`withQueue`). */
    get queue() {
        return this._queue;
    }
    /** Laws and the live arc session of a character on its own. */
    tickLaws(character) {
        if (character.laws.length === 0 && !character.arcSession) {
            return;
        }
        const watches = this._watches;
        const catalog = character.arcSession?.catalog ?? (watches.kernels && watches.context ? () => watches.catalog(character) : undefined);
        this.pollRunner(character, () => internalsOf(character).lawHandlers(), catalog);
        internalsOf(character).dropFinishedLaws(() => [character.id]);
    }
    /** A collective's laws on each of its characters, their sessions, and its own session while it has no commander. */
    tickCollectiveLaws(collective) {
        const voice = collective.voice;
        const whoCat = this._watches.catalog(voice);
        if (!whoCat) {
            return;
        }
        for (const character of collective.characters) {
            const ctx = this.contextOf(character.id);
            if (!ctx) {
                if (character !== collective.commander && character.busy) {
                    character.replaceProgram();
                }
                continue;
            }
            const extras = () => internalsOf(collective).lawHandlersFor(character, (law) => lawMatches(law, character, whoCat, collective));
            const catalog = () => this._watches.catalog(character, this.contextOf(character.id) ?? ctx);
            this.pollRunner(character, extras, catalog);
        }
        if (voice === collective) {
            this.pollRunner(collective, () => [], () => whoCat);
        }
        internalsOf(collective).dropFinishedLaws((law) => (lawGroup(law.name) === '' ? evaluateWho(law.who, whoCat, collective).map((c) => c.id) : [lawGroup(law.name)]));
    }
    /**
     * A think something called for is in flight or already queued, so a law must not walk the character out from under
     * it. Not a rethink's: a mind that rethinks on the timer always has one coming, and its laws would never act. Not
     * before the mind's first think ends either: laws act from the start, not after the opening think.
     */
    thinkWaiting(mindID) {
        if (!this._queue.hasThought(mindID)) {
            return false;
        }
        return (this._queue.isThinking(mindID) && !this._rethinks.has(mindID)) || this.thinkDue(mindID, 'rethink');
    }
    /** A think of `mindID` queued, or ready and waiting for a slot of its model; with `except`, one for another reason. */
    thinkDue(mindID, except) {
        return this._queue.hasPending(mindID, except) || this._readyThink.some((row) => row.mindID === mindID && row.reason !== except);
    }
    /**
     * Poll `runner`'s live session, or start the first law whose watch is true. A voice waits for its mind's think, except a
     * party's commander: that think is mostly orders for others, and its own laws (heal, keep back) cannot wait.
     */
    pollRunner(runner, lawHandlers, catalog) {
        const session = runner.arcSession;
        const opts = { catalog: catalog ?? session?.catalog, now: () => this._time, rearm: this._rearm, extraHandlers: lawHandlers, abortHost: () => this.abortArc(runner.id) };
        if (session) {
            pollArcSession(Object.assign(session, opts));
            return;
        }
        const first = firstStartable(createArcSession(opts));
        const commander = runner instanceof Character && !!runner.collective;
        const mind = runner.isVoice && !commander ? runner.mind : null;
        if (first && !(mind && this.thinkWaiting(mind.id))) {
            internalsOf(runner).beginLaw(first, opts);
        }
    }
    /** The mind the queue knows as `id`: a character's own, or a collective's. */
    mindByID(id) {
        return ownMindOf(this.character(id)) ?? this.collective(id)?.mind;
    }
    /** Start every ready think, best first: each waits for a slot of its model, ranked there by its score. */
    drain(now) {
        const queue = this._queue;
        if (!this._connected) {
            return;
        }
        // A rethink may wake a mind only while what remains of its program has an impact below its `rethinkingThreshold`, least impact first.
        const impact = new Map(this._readyThink.filter((row) => row.reason === 'rethink').map((row) => [row, this.mindByID(row.mindID)?.voice.impact() ?? 0]));
        const score = (row) => queue.rankScore(row.mindID, row.score * (1 - (impact.get(row) ?? 0)));
        this._readyThink.sort((a, b) => score(b) - score(a) || (this.mindByID(b.mindID)?.setting('rank') ?? 0) - (this.mindByID(a.mindID)?.setting('rank') ?? 0));
        const held = [];
        for (const row of this._readyThink) {
            const mind = this.mindByID(row.mindID);
            if (!mind || (impact.has(row) && impact.get(row) >= mind.setting('rethinkingThreshold'))) {
                continue;
            }
            if (queue.isThinking(row.mindID) || !queue.allowThink(row)) {
                held.push(row);
                continue;
            }
            queue.drop(row.mindID);
            this._rethinks[row.reason === 'rethink' ? 'add' : 'delete'](row.mindID);
            this.fireThink(mind, now, score(row), row.why);
        }
        this._readyThink.length = 0;
        this._readyThink.push(...held);
    }
    fireThink(mind, now, priority, why) {
        void mind.tick(now, priority, why)
            .then((arc) => {
            if (!mind.attached) {
                return;
            }
            this._queue.setWatches(mind.id, mind.persona.watchList());
            if (!arc) {
                this._queue.noteResult(mind.id);
            }
        })
            .catch((err) => {
            if (!mind.attached) {
                return;
            }
            const text = err instanceof Error ? err.message : String(err);
            this.log({ name: mind.thinkThread(), message: `stalled: ${text}` });
            this._queue.noteResult(mind.id);
            // An invalid reply ends no arc, so nothing would wake this mind: think again once, told why.
            // Aborts and inference errors are not the mind's doing.
            if (err instanceof ArcError) {
                const again = mind.lastResult?.verb !== 'think' || mind.lastResult.status === 'ok';
                const why = err instanceof BlockedArcError ? 'your plan cannot run' : 'your reply was not a valid Arc';
                mind.ingestResult({ status: 'failed', verb: 'think', reason: `${why}: ${text}` }, false);
                if (again) {
                    this._queue.enqueueArcEnd(mind.id, 'verb think failed', FAILED_ARC_SCORE);
                }
            }
        });
    }
}
//# sourceMappingURL=ArcDirector.js.map