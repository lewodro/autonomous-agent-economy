import { stepDoing } from '../arc/stock-verbs.js';
import { Collective } from '../collective/Collective.js';
import { Feature } from '../director/Feature.js';
import { buildCatalog, dummyEntity } from '../expr/natives.js';
import { evaluate } from '../expr/eval.js';
import { watchScore } from '../expr/watch-score.js';
import { internalsOf } from '../internals.js';
import { isRecord } from '../json.js';
import { mindTools } from '../mind/mind.js';
import { ownSighting, placedSightings } from '../mind/MindMemory.js';
import { cosToward, distance, showsFace } from '../world/vec.js';
import { axesOf, blocksLines, clarityOf, inLineOfSight, inReach, poseOf } from '../world/lookup.js';
import { Medium, RESERVED_TAGS } from '../world/world-types.js';
import { InventoryFeature } from './carrying.js';
import { BearingMode } from './perception-types.js';
import { CARRIED_SALIENCE, sightSalience } from './salience.js';
import { asMadeOut, DEFAULT_SIGHT, DEFAULT_SIGHT_RANGE, sightingOf, formatMeasure, formatSightClauses, joinSightClauses, madeOut, mergeHiveClauses, orderSightClauses, quantizeDistance, sightClarityAt, sightTier } from './sight.js';
/**
 * What characters see: the host's `look` from a character's context, less what light does not reach (`castRay`, `getClarity`), shown
 * to each mind under its own names as the `sight` sense (`withSight({ look })`). Others ask it who sees whom: offers,
 * picking up, sounds, a collective's roster.
 */
export class SightFeature extends Feature {
    constructor() {
        super(...arguments);
        this._options = {};
        /** Each character's look this watch tick, for `changed`. */
        this._looks = new Map();
    }
    configure(options) {
        Object.assign(this._options, options);
        return this;
    }
    /** The unit distances are told in, if the host named one. */
    get unitName() {
        return this._options.unitName;
    }
    /** How bearings are told (`bearing`). */
    get bearing() {
        return this._options.bearing ?? BearingMode.Relative;
    }
    /** How sight text is written: in the host's unit, by the world's axes, bearings as `bearing` says. */
    get format() {
        return { ...this.unitName ? { unitName: this.unitName } : {}, axes: axesOf(this.director.world), bearing: this.bearing };
    }
    install() {
        this.director.withSenses((s) => s.add('sight', (ctx, mind) => (this._options.look ? this.gather(mind, ctx) : undefined)))
            .withTools((t) => t.add('observe', this.observeTool));
    }
    /** What a character with `ctx` sees by (`medium`); light without one. */
    mediumOf(ctx) {
        return ctx === undefined ? Medium.Light : this._options.medium?.(ctx) ?? Medium.Light;
    }
    /**
     * What a character sees from `ctx`, each row's `clarity` the host's times distance's (`range`) times what its
     * medium lets through (`castRay`, `getClarity`) times its field of view's, less what is too dim to make out at all but what everyone sees
     * (`always`), with what features add to what it sees (`Feature.seen`); none without a look.
     */
    seenBy(ctx) {
        if (!this._options.look) {
            return undefined;
        }
        const snap = this._options.look(ctx);
        const objects = snap.objects.map((o) => (o.always ? o : { ...o, clarity: this.clarity(ctx, snap.self.point, o) * this.inField(snap.self, o.point) }));
        const seen = objects.filter((o) => o.always || sightTier(o.clarity) !== 'none');
        return { ...snap, objects: internalsOf(this.director).features.reduce((list, feature) => feature.seen(ctx, snap.self.id, list), seen) };
    }
    /** How clearly its field of view lets `self` make out what is at `point`: 1 all around, where it has none. */
    inField(self, point) {
        const field = this.director.character(self.id)?.persona.fieldOfView ?? this._options.fieldOfView;
        const tiers = typeof field === 'number' ? { clear: field, dim: field, vague: field } : field;
        if (!tiers || !self.facing) {
            return 1;
        }
        // Degrees across, so twice the angle off the way it faces; rounded, so one exactly beside it is at 180, not past.
        const across = Math.acos(cosToward(self.facing, self.point, point)) * 360 / Math.PI;
        return sightClarityAt(Math.round(across * 1e6) / 1e6, tiers);
    }
    /**
     * Of `seer`'s sightings of things that are no character, those `snap` (`mind`'s look from `ctx`) shows nothing of and
     * `seer` does not carry, where it makes out clearly the spot they were seen at: gone from there. Each once, till it is
     * seen again.
     */
    goneFrom(mind, ctx, snap, seer) {
        const found = new Set([...snap.objects.map((o) => o.id), ...this.director.getFeature(InventoryFeature)?.carried(ctx) ?? []].map((id) => mind.persona.names.resolve(id)));
        const range = this._options.range ?? DEFAULT_SIGHT_RANGE;
        // Only spots within clear range cost a look along the line (`castRay`).
        const near = (at) => typeof range === 'function' || distance(at, snap.self.point) <= range.clear;
        const clear = (id, at) => near(at) && sightTier(this.clarity(ctx, snap.self.point, { id, point: at, tags: [] }) * this.inField(snap.self, at)) === 'clear';
        return placedSightings(mind.persona.memory, seer).filter(({ id, at }) => !found.has(id) && clear(id, at)).map(({ record }) => record);
    }
    /**
     * How clearly a thing is made out from `from`: the host's clarity, times distance's at `reach` times sight's `range`
     * (as if `reach` times nearer), times what its medium lets through.
     */
    clarity(ctx, from, o, reach = 1) {
        const range = this._options.range ?? DEFAULT_SIGHT_RANGE;
        const world = this.director.world;
        const far = typeof range === 'function'
            ? range(ctx, reach === 1 ? o : { ...o, point: o.point.map((v, i) => from[i] + (v - from[i]) / reach) })
            : sightClarityAt(distance(o.point, from) / reach, range);
        const pass = blocksLines(world) ? clarityOf(world, this.mediumOf(ctx), from, o.point) : 1;
        return (o.clarity ?? 1) * far * pass;
    }
    /** Whether character `fromID` sees `toID` now, as far as sight reaches; `undefined` when there is no sight to ask. */
    sees(fromID, toID) {
        const ctx = this._options.look ? this.director.contextOf(fromID) : undefined;
        const snap = ctx === undefined ? undefined : this.seenBy(ctx);
        return snap?.objects.some((o) => o.id === toID && madeOut(o));
    }
    beforeWatches() {
        this._looks.clear();
    }
    /**
     * `changed(thing)` in the watch language: whether one it looks through (a collective: its characters) makes `thing`
     * out now in a state other than its last sighting of it recorded. Nothing changed is told by itself: a watch on this
     * wakes a think, a law answers with none.
     */
    watchKernels(runner) {
        return { functions: { changed: ([what]) => {
                    const one = what?.kind === 'list' ? what.value[0] : what;
                    const id = one?.kind === 'entity' ? one.value.id : one?.kind === 'string' ? one.value : undefined;
                    const seers = runner instanceof Collective ? runner.characters.filter((c) => !c.thinksForItself) : [runner];
                    return { kind: 'bool', value: id !== undefined && seers.some((seer) => this.changed(seer, id)) };
                } } };
    }
    /** Whether `seer` makes `id` out now in a state its last sighting of it does not hold. */
    changed(seer, id) {
        const ctx = this.director.contextOf(seer.id);
        if (ctx === undefined) {
            return false;
        }
        if (!this._looks.has(seer.id)) {
            this._looks.set(seer.id, this.seenBy(ctx));
        }
        const now = this._looks.get(seer.id)?.objects.find((o) => o.id === id && madeOut(o))?.state;
        const was = ownSighting(seer.persona.memory, id, seer.id)?.state;
        return !!now && !!was && Object.keys(was).some((field) => now[field] !== undefined && now[field] !== was[field]);
    }
    /**
     * Sight's say in who perceives an event: whether `character` makes out one of `who` now. Only one that stands
     * within sight's farthest reach of them is looked for, where the world says where they stand; no say without a look.
     */
    perceives(character, event, who) {
        if (!this._options.look) {
            return undefined;
        }
        const world = this.director.world;
        const range = this._options.range;
        const reach = typeof range === 'function' ? Infinity : (range ?? DEFAULT_SIGHT_RANGE).vague;
        const at = world && poseOf(world, character.id)?.point;
        const near = (id) => {
            const there = at && world && poseOf(world, id)?.point;
            return !there || distance(at, there) <= reach;
        };
        return who.some((id) => near(id) && this.sees(character.id, id) === true);
    }
    /** Whether `o` is a character: tagged one, or one the director runs. */
    isCharacter(o) {
        return o.tags.includes(RESERVED_TAGS.character) || this.director.character(o.id) !== undefined;
    }
    /**
     * Characters only, nearest first, as far as sight reaches; where the world has geometry, whether in its reach
     * (`getReach`), and for those in reach only, whether light passes between them (`castRay`, `getClarity`; clear
     * without either): `(in reach)`, `(in reach, no clear shot)` or `(out of reach)`.
     */
    othersSeenBy(id, collective, mind) {
        const ctx = this._options.look ? this.director.contextOf(id) : undefined;
        const snap = ctx === undefined ? undefined : this.seenBy(ctx);
        if (!snap) {
            return [];
        }
        const members = new Set(collective.characters.map((c) => c.id));
        const world = this.director.world;
        const reach = (to) => {
            const near = world && inReach(world, id, to);
            return near === undefined ? '' : !near ? ' (out of reach)' : inLineOfSight(world, id, to) ? ' (in reach)' : ' (in reach, no clear shot)';
        };
        return snap.objects
            .filter((o) => !members.has(o.id) && this.isCharacter(o) && madeOut(o))
            .map((o) => ({ o, away: distance(o.point, snap.self.point) }))
            .sort((a, b) => a.away - b.away)
            .map(({ o: seen, away }) => ({ seen, o: asMadeOut(seen, true), away }))
            .map(({ seen, o, away }) => ({ name: seen.id, away, text: `${mind.nameOf(seen.id) || seen.id}${o.hp !== undefined && o.maxHP !== undefined ? ` ${o.hp}/${o.maxHP} hp` : ''} ${formatMeasure(quantizeDistance(away, DEFAULT_SIGHT.closeness), this.unitName ?? DEFAULT_SIGHT.unitName)}${reach(seen.id)}` }));
    }
    /** What `mind`'s voice sees; for a collective with no commander, what all its characters see, pooled. */
    gather(mind, ctx) {
        const focus = mind.persona.effectiveSightFocus();
        const limit = mind.persona.sightLimit ?? this._options.limit;
        const scores = new Map();
        const salience = new Map();
        // What of each thing it makes out lasts, by id: what its memory compares with what it last saw.
        const states = new Map();
        // Where each thing that is no character was made out, and what each seer finds gone from where it last saw it.
        const points = new Map();
        const gone = [];
        const keep = (sight, from, seer) => {
            for (const o of sight.objects) {
                const id = mind.persona.names.resolve(o.id);
                if (o.state) {
                    states.set(id, o.state);
                }
                if (madeOut(o) && !this.isCharacter({ id, tags: o.tags })) {
                    points.set(id, o.point);
                }
            }
            gone.push(...this.goneFrom(mind, from, sight, seer));
            // What stands before this seer, by id: its own, and the mind's as the most of any of its eyes.
            const own = new Map();
            sightSalience(sight, own);
            const before = new Map([...own].map(([name, weight]) => [mind.persona.names.resolve(name), weight]));
            own.forEach((weight, name) => salience.set(name, Math.max(weight, salience.get(name) ?? 0)));
            internalsOf(this.director).features.forEach((feature) => feature.looked(seer, before));
        };
        const format = this.format;
        const owner = mind.owner;
        if (owner instanceof Collective && owner.characters.length > 0 && !this.director.contextOf(mind.thinkThread())) {
            const groups = [];
            for (const character of owner.characters) {
                const memberCtx = this.director.contextOf(character.id);
                // One thinking for itself looks for its own mind.
                if (!memberCtx || character.thinksForItself) {
                    continue;
                }
                const snap = this.see(mind, memberCtx, character);
                keep(snap, memberCtx, character.id);
                groups.push({ unitID: character.id, clauses: formatSightClauses(snap, { ...format, fromName: character.id, skipAmbient: groups.length > 0 }) });
                if (focus.length > 0) {
                    this.score(snap.objects, focus, memberCtx, character, scores);
                }
            }
            const merged = mergeHiveClauses(groups, focus.length > 0 ? scores : undefined);
            return this.shown(mind, orderSightClauses(merged, scores, limit, focus.length > 0), { salience, states, points, gone });
        }
        // A commander's own book learns what the collective's mind makes out through its eyes.
        const snap = this.see(mind, ctx, mind.voice.persona === mind.persona ? undefined : mind.voice);
        keep(snap, ctx, mind.thinkThread());
        for (const item of this.director.getFeature(InventoryFeature)?.carried(ctx) ?? []) {
            salience.set(item, CARRIED_SALIENCE);
        }
        const clauses = formatSightClauses(snap, format);
        if (focus.length > 0) {
            this.score(snap.objects, focus, ctx, mind.voice, scores);
        }
        return this.shown(mind, orderSightClauses(clauses, scores, limit, focus.length > 0), { salience, states, points, gone });
    }
    /**
     * What `mind` sees from `ctx`, each thing as clearly as it is made out: under its name for it, each character with
     * what it is seen doing and how it looks; dim, without health, doing or looks; vague, by its kind only, under the
     * mind's label for it (`FigureA`, its {@link NameBook.vague}), which tells no one's name and is never remembered (its
     * clause claims no id). When these are the `eyes` of a character a collective's mind looks through, that character's
     * own book learns each name too, as the naming rule names it for that character.
     */
    see(mind, ctx, eyes) {
        const seen = this.seenBy(ctx);
        const world = this.director.world;
        const up = seen.self.up ?? (world && poseOf(world, seen.self.id)?.up);
        const snap = up ? { ...seen, self: { ...seen.self, up } } : seen;
        const axes = axesOf(world);
        const namesAs = eyes && internalsOf(this.director).watches.namesAs(eyes, () => ctx);
        return {
            ...snap,
            objects: snap.objects.map((seen) => {
                const character = this.isCharacter(seen);
                const o = asMadeOut(seen, character);
                if (!madeOut(o)) {
                    const label = mind.persona.names.vague(o.id, o.label, character);
                    return { ...o, id: label, label };
                }
                const doing = o === seen ? o.doing ?? this.seenDoing(o.id, mind) : undefined;
                const target = { ...o, sighting: sightingOf(snap.self, o, axes, this.bearing) };
                // Only a face teaches a look.
                const faced = showsFace(o.facing, o.point, snap.self.point);
                eyes?.persona.names.name(o.id, namesAs?.(target) ?? o.id, { seen: true, faced, character });
                return { ...o, id: mind.seen(target, faced), ...doing ? { doing } : {} };
            }),
        };
    }
    /** What character `id` is seen doing, in its verb's own words and `mind`'s names: `going to Cottage`. Nothing while idle or waiting. */
    seenDoing(id, mind) {
        const character = this.director.character(id);
        const step = character?.verb && character.verb !== 'wait' ? character.lastStep : undefined;
        return step && stepDoing(step, this.director.verbs, (name) => mind.nameOf(name) || name);
    }
    /**
     * The sight text `mind` is shown, in its names; it remembers each one in it by id as last seen there, and recalls by
     * what is salient.
     */
    shown(mind, clauses, { salience, ...seen }) {
        const id = (name) => mind.persona.names.resolve(name);
        internalsOf(mind).sighted(clauses.map((c) => ({ ...c, claimedIDs: c.claimedIDs.map(id) })), { ...seen, salience: new Map([...salience].map(([name, weight]) => [id(name), weight])) });
        return joinSightClauses(clauses);
    }
    /** `observe` on what a mind makes out ({@link observe}): what `install` registers. */
    get observeTool() {
        return {
            ...mindTools().observe,
            description: 'Evaluate a watch expression on what you can make out now, farther off than you see. Standing conditions belong in watches; a one-off question about now uses observe. Names only, no coordinates. Whoever is too far to make out answers to no name: get closer.',
            handler: (ctx, args, mind) => this.observe(mind, args),
        };
    }
    /**
     * What `observe` answers `mind`: its expression on what its voice makes out at `observeRangeFactor` times sight's
     * ranges, by sight's tiers: clear, whole; dim, by name only; vague or farther, under no name. Whoever it names or
     * answers with but makes out only dim, it is told it must get closer to see; one it names but cannot make out at all,
     * vague or farther alike (so it never learns who a vague figure is), that no one it makes out goes by that name; and
     * one it names by a vague label (`FigureA`), that it is too far to make out. Unmeasured without a world.
     */
    observe(mind, args) {
        const tierOf = this.observedBy(mind);
        if (!tierOf) {
            return mind.observe(args);
        }
        const dim = new Set();
        const hidden = new Set();
        const vague = new Set();
        const catalog = internalsOf(this.director).watches.catalogSeen(mind.voice, (e) => {
            const tier = tierOf(e.id);
            if (tier !== 'clear') {
                (tier === 'dim' ? dim : hidden).add(e.name ?? e.id);
            }
            const label = mind.persona.names.peek(e.id);
            if (label !== mind.persona.names.peek(e.id, false)) {
                vague.add(label);
            }
            return tier === 'clear' ? e : tier === 'dim' ? { id: e.id, name: e.name, tags: e.tags } : undefined;
        });
        const answer = mind.observe(args, catalog);
        const words = `${isRecord(args) ? String(args.expr) : ''} ${typeof answer === 'string' ? answer : ''}`.split(/[^A-Za-z0-9_]+/);
        const said = (names, why) => [...names].filter((name) => words.includes(name)).map((name) => `${name}: ${why}; get closer to see`);
        // One it names but cannot make out answers nothing: what it is asked of them is not known.
        const unnamed = [...said(hidden, 'you make out no one by that name from here'), ...said(vague, 'too far to make out')];
        const dimmed = said(dim, 'too far to make out clearly');
        return unnamed.length > 0 ? { error: unnamed.join('\n') }
            : dimmed.length === 0 ? answer
                : typeof answer === 'string' ? [answer, ...dimmed].join('\n') : { error: [answer.error, ...dimmed].join('\n') };
    }
    /**
     * How clearly `mind` makes out each thing for `observe`, by id: from its voice, else the best any of its characters
     * does; its own always clear. Undefined where there is no world to measure in.
     */
    observedBy(mind) {
        const owner = mind.owner;
        const voice = mind.thinkThread();
        const ours = owner instanceof Collective ? owner.characters.map((c) => c.id) : [];
        const from = this.director.contextOf(voice) !== undefined ? [voice] : ours;
        const reach = this._options.observeRangeFactor ?? 2;
        const views = from.flatMap((id) => this.madeOutBy(id, reach) ?? []);
        const rank = ['none', 'vague', 'dim', 'clear'];
        return views.length === 0 ? undefined : (id) => (id === voice || ours.includes(id)
            ? 'clear'
            : views.map((view) => view(id)).reduce((a, b) => (rank.indexOf(a) >= rank.indexOf(b) ? a : b)));
    }
    /** How clearly character `fromID` makes out each thing, by id, at `reach` times sight's ranges, where the world says both stand. */
    madeOutBy(fromID, reach) {
        const world = this.director.world;
        const ctx = this.director.contextOf(fromID);
        const from = world && poseOf(world, fromID)?.point;
        if (!world || !from || ctx === undefined) {
            return undefined;
        }
        const rows = new Map((this._options.look?.(ctx).objects ?? []).map((o) => [o.id, o]));
        return (id) => {
            const row = rows.get(id);
            const point = row?.point ?? poseOf(world, id)?.point;
            return row?.always || !point ? 'clear' : sightTier(this.clarity(ctx, from, { tags: [], ...row, id, point }, reach));
        };
    }
    /** How well each of `objects` fits the focus `exprs` as `runner` sees it, the first focus counting most, into `into`. */
    score(objects, exprs, ctx, runner, into) {
        const kernels = internalsOf(this.director).watches.kernelsFor(runner, ctx);
        if (!kernels) {
            return;
        }
        for (const obj of objects.filter(madeOut)) {
            const fields = obj.hp !== undefined && obj.maxHP !== undefined ? { hp: { kind: 'number', value: obj.hp }, maxHP: { kind: 'number', value: obj.maxHP } } : undefined;
            const it = dummyEntity(runner.mind?.persona.names.resolve(obj.id) ?? obj.id, { name: obj.id, tags: obj.tags, fields });
            const cat = buildCatalog({ ...kernels, bindings: { ...kernels.bindings, it: { kind: 'entity', value: it } } });
            let best = 0;
            for (let i = 0; i < exprs.length; i++) {
                const r = evaluate(exprs[i], cat);
                const s = watchScore(r.error ? { kind: 'absent' } : r.value).score * (0.8 ** i);
                if (s > best) {
                    best = s;
                }
            }
            if (best > (into.get(obj.id) ?? 0)) {
                into.set(obj.id, best);
            }
        }
    }
}
export function withSight(options) {
    return this.configureFeature((SightFeature), () => new SightFeature(), (sight) => sight.configure(options));
}
//# sourceMappingURL=SightFeature.js.map