import { buildCatalog, dummyEntity } from '../expr/natives.js';
import { SampleCache } from '../expr/expr-types.js';
import { DEFAULT_YOU_SYMBOL } from '../mind/map.js';
import { doingOf } from '../arc/stock-verbs.js';
import { geometryKernels } from '../world/geometry-kernels.js';
import { RESERVED_TAGS } from '../world/world-types.js';
import { Axes } from '../world/axes.js';
import { distance } from '../world/vec.js';
import { ABILITIES, FIGHTERS, Fighter } from './combat.js';
/** The side `me` and its squad fight on, and every other fighter's by default. */
export const US = 'us';
export const THEM = 'them';
/** Paces a second a character who is no fighter walks. */
const WALK = 3;
/** How long a fighter waiting to act waits at a time, in seconds. */
const BEAT = 0.5;
/** How close counts as in reach. */
const REACH = 1.5;
/** What counts as nearby, so `flee` knows how far to run. */
const NEAR = 8;
/** How near its post a foe must come for a guard to go for it, by default. */
const GUARD = 6;
/** How far past its reach a marching fighter turns aside to fight what it meets. */
const MARCH_REACH = 2;
/** How long after using an ability a fighter is still seen doing it, in seconds: about two of its blows. */
const SEEN_DOING = 2;
/** The longest reach a blow has that {@link SceneRules.crowding} limits: close in. */
const CLOSE_IN = 2;
/** `me` stands at the origin facing north (−Z), its right hand east (+X), in {@link Axes.Plane}. */
const FACING = { facing: [0, -1] };
/** The grid steps from a whole pace: itself and its four neighbors. */
const GRID = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
/** Each {@link SceneSpot} side as a direction from the origin. */
const SIDES = { ahead: [0, -1], behind: [0, 1], left: [-1, 0], right: [1, 0] };
function pointOf(spot) {
    return SIDES[spot.side].map((d, i) => d * spot.away + (spot.offset?.[i] ?? 0));
}
/**
 * Every kind a scene has: each fighter kind as an RTS kind (its basic attack's reach, its abilities as its verbs,
 * `Splash` when one hits many foes at once), then the scene's own.
 */
export function sceneKinds(scene) {
    const fighters = Object.entries(FIGHTERS).map(([name, kind]) => {
        const basic = kind.abilities.find((a) => ABILITIES[a].repeat);
        const splash = kind.abilities.some((a) => ABILITIES[a].splash && (ABILITIES[a].on ?? 'foe') === 'foe');
        return [name, { range: basic ? ABILITIES[basic].range : 1, verbs: [...kind.abilities], tags: splash ? ['Splash'] : [] }];
    });
    return { ...Object.fromEntries(fighters), ...scene.rts?.kinds };
}
/** A blank square the map is stamped on. Where there is no canvas to stamp it, the legend alone names what is there. */
const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const MAP_SIZE = 256;
/** One per mark, in scene order. */
const MARKS = ['🔴', '🔵', '🟢', '🟡', '🟣', '🟠', '🟤', '⚫', '⚪'];
/**
 * A scene played out on an open grid: characters walk, items lie on the ground or change hands, trades and uses
 * happen, and foes fall. The director's stock verbs act on it as on any game's world, so what an arc does to it is
 * what it would do in play. Asked afterwards whether a goal was reached.
 */
export class SceneWorld {
    constructor(scene, rules = {}) {
        /** Lines spoken, with who heard them. */
        this.said = [];
        /** What uses made true (`VaultDoor open`). */
        this.flags = new Set();
        /** What a case's rules measure as play goes on (a kiln's heat, buckets carried), by name. */
        this.meters = new Map();
        /** Characters who fell, in order. */
        this.fallen = [];
        /** The ground as `[x, z]`: north −Z, east +X. */
        this.axes = Axes.Plane;
        /** It places, walks and trades as itself. */
        this.geometry = this;
        this.routes = this;
        this.transfers = this;
        /** Seconds since the arc started. */
        this.time = 0;
        /** `me`, its squad, and who joined the squad since: whom `me`'s mind runs. */
        this._commanded = new Set();
        /** Where characters stand and things lie. A carried item has no point. */
        this._points = new Map();
        /** What each character holds, by item. */
        this._held = new Map();
        /** Everyone with health: fighters, and the hurt. */
        this._fighters = new Map();
        /** Each one's kind, of {@link kinds}. */
        this._kinds = new Map();
        /** What each resource node has left. */
        this._amounts = new Map();
        /** Whose side each character or thing is on, when it has one. */
        this._teams = new Map();
        /** Each side's stock in an RTS, by team: `us`, or an ally's id. */
        this._stock = new Map();
        /** Things and places in the scene. */
        this._things = new Set();
        /** Fighters inside a building or transport: out of every fight until they come out. */
        this._sheltered = new Set();
        /** How far each character may still walk this tick. */
        this._stride = new Map();
        /** Where each marching fighter heads, by name. */
        this._toward = new Map();
        /** Each guard's post, and how near it a foe must come. */
        this._posts = new Map();
        /** Casts a verb is running ({@link useAbility}), which land when it says. */
        this._verbCasts = new WeakSet();
        /** How often each character was stopped ({@link abort}), so an ability running for it gives way. */
        this._aborts = new Map();
        /** What to stop when each one is aborted: the verbs running for it that end later. */
        this._onAbort = new Map();
        this._dt = 0;
        this.scene = scene;
        this._rules = rules;
        this.kinds = sceneKinds(scene);
        for (const [team, stock] of Object.entries(scene.rts?.stock ?? {})) {
            this._stock.set(team, { ...stock });
        }
        this._characters = [scene.me.id];
        this._points.set(scene.me.id, [0, 0]);
        this.join(scene.me.id, { ...scene.me, team: US }, scene, true);
        for (const [id, spot] of Object.entries(scene.squad ?? {})) {
            this.place(id, pointOf(spot), { ...spot, team: US }, true);
        }
        for (const [id, spot] of Object.entries(scene.others ?? {})) {
            this.place(id, pointOf(spot), spot);
        }
        for (const [id, spot] of Object.entries(scene.things ?? {})) {
            this._things.add(id);
            this._points.set(id, pointOf(spot));
            this.join(id, spot, spot);
        }
    }
    /**
     * A character at `point`: one of the scene's, or one that comes later (trained, a site laid out). `commanded`: of
     * `me`'s squad, whom its mind runs.
     */
    place(id, point, spot, commanded = false) {
        this._characters.push(id);
        this._points.set(id, point);
        this.join(id, spot, spot, commanded);
    }
    /** What `id` holds, fights as, is and is worth, from its spot. */
    join(id, spot, held, commanded = false) {
        for (const item of [...held.carrying ?? [], ...Array(held.gold ?? 0).fill('gold')]) {
            this.add(id, item, 1);
        }
        this.enlist(id, spot);
        const kind = spot.kind ?? spot.as;
        if (kind) {
            this._kinds.set(id, kind);
        }
        if (spot.amount !== undefined) {
            this._amounts.set(id, spot.amount);
        }
        if (spot.toward) {
            this._toward.set(id, spot.toward);
        }
        if (spot.tactic === 'guard') {
            this._posts.set(id, { at: [...this._points.get(id) ?? [0, 0]], within: spot.guard ?? GUARD });
        }
        const team = spot.team ?? this._fighters.get(id)?.team;
        if (team) {
            this._teams.set(id, team);
        }
        if (commanded) {
            this._commanded.add(id);
        }
    }
    /** Gone from the scene, as a site taken down: neither down nor anywhere. */
    remove(id) {
        this._points.delete(id);
        this._characters.splice(this._characters.indexOf(id) >>> 0, 1);
        this._commanded.delete(id);
    }
    /** A fighter for `id`, if it fights or has health. */
    enlist(id, spot) {
        const kind = spot.as ? FIGHTERS[spot.as] : undefined;
        if (spot.as && !kind) {
            throw new Error(`no fighter kind ${spot.as}`);
        }
        if (kind || spot.hp) {
            const hp = spot.hp ?? [kind.hp, kind.hp];
            const fighter = new Fighter(kind ?? { hp: hp[1], speed: WALK, abilities: [] }, spot.team ?? THEM, { ...spot, hp, kindName: spot.as });
            for (const effect of spot.suffering ?? []) {
                fighter.suffer(effect, 0, id);
            }
            this._fighters.set(id, fighter);
        }
    }
    /** `id`'s kind, of {@link kinds}. */
    kindOf(id) {
        return this.hasFallen(id) || (!this._points.has(id) && !this._characters.includes(id)) ? undefined : this._kinds.get(id);
    }
    /** Whose side `id` is on, if any. */
    sideOf(id) {
        return this._teams.get(id);
    }
    /** What `id`'s kind tags it with in the watch language: the kind's name and its own tags (`Splash`). */
    tagsOf(id) {
        const kind = this._kinds.get(id);
        return kind ? [kind, ...(this.kinds[kind]?.tags ?? []).filter((t) => !t.includes(':'))] : [];
    }
    /** What resource node `id` has left. */
    amountOf(id) {
        return this._amounts.get(id) ?? 0;
    }
    /** Up to `n` taken out of resource node `id`: how many. */
    draw(id, n) {
        const took = Math.min(n, this.amountOf(id));
        this._amounts.set(id, this.amountOf(id) - took);
        return took;
    }
    /** `team`'s stock in an RTS. */
    stockOf(team) {
        return { ...this._stock.get(team) };
    }
    addStock(team, bundle) {
        const stock = this._stock.get(team) ?? {};
        for (const [k, v] of Object.entries(bundle)) {
            stock[k] = (stock[k] ?? 0) + v;
        }
        this._stock.set(team, stock);
    }
    /** Everyone and everything placed and standing: characters, and things on the ground. */
    get placed() {
        return [...this._points.keys()].filter((id) => !this.hasFallen(id));
    }
    /** `amount` of `id`'s health back, as a repair: whether it is whole again. */
    mend(id, amount) {
        const f = this._fighters.get(id);
        f?.heal(amount);
        return !f || f.hp >= f.maxHP;
    }
    /** Whether `id` is inside a building or transport. */
    isSheltered(id) {
        return this._sheltered.has(id);
    }
    /** `id` goes inside a building or transport (or comes out): no one can hit it there, and it hits no one. */
    shelter(id, inside) {
        if (inside) {
            this._sheltered.add(id);
        }
        else {
            this._sheltered.delete(id);
        }
    }
    /**
     * `by`'s basic attack at `target`, when it is ready: it lands at once. Whether `target` was in its reach, as an RTS
     * asks of an attack.
     */
    strike(by, target) {
        const f = this._fighters.get(by);
        const name = f?.kind.abilities.find((a) => ABILITIES[a].repeat);
        if (!f || !name || this.hasFallen(by) || this.hasFallen(target) || this._sheltered.has(target) || !this._fighters.has(target)) {
            return false;
        }
        if (this.distance(by, target) > ABILITIES[name].range || !this.sees(by, target)) {
            return false;
        }
        if (f.wait(name, this.time) === 0 && f.allowed(name, this.time) && !this.crowded(by, name, target)) {
            f.used(name, this.time);
            this.land(by, name, target);
        }
        return true;
    }
    /** Whether `by` has no room for its `name` at `target` now ({@link SceneRules.crowding}): an ally ahead of it is in the way. */
    crowded(by, name, target) {
        const room = this._rules.crowding;
        if (!room || ABILITIES[name].range > CLOSE_IN) {
            return false;
        }
        const team = this.team(by);
        const mine = this.distance(by, target);
        const order = this._characters.indexOf(by);
        return this.characters.some((ally) => {
            if (ally === by || this.team(ally) !== team || this._sheltered.has(ally) || this.distance(ally, by) >= room) {
                return false;
            }
            const theirs = this.distance(ally, target);
            return theirs <= CLOSE_IN && (theirs < mine || (theirs === mine && this._characters.indexOf(ally) < order));
        });
    }
    /** Every character still standing: `me` first. */
    get characters() {
        return this._characters.filter((id) => !this.hasFallen(id));
    }
    // Queries
    find(id) {
        if (this.hasFallen(id)) {
            return undefined;
        }
        return this._points.has(id) ? id : this._characters.find((who) => this.count(who, id) > 0);
    }
    getPose(id) {
        const point = this._points.get(id);
        return point && (id === this.scene.me.id ? { point, ...FACING } : { point });
    }
    /** A grid of whole paces, reached from anywhere by its nearest points, so every walk meets every goal. */
    getNeighbors([x, z]) {
        return GRID.map(([dx, dz]) => [Math.round(x) + dx, Math.round(z) + dz]).filter((point) => point[0] !== x || point[1] !== z);
    }
    /** A step onto a point the rules' `blocks` close is blocked. Light and sound pass everywhere (no `getClarity`); who sees whom is the rules' `sees`. */
    getPassage(who, from, to) {
        const blocked = this._rules.blocks?.(this, to);
        return blocked ? { blocked } : {};
    }
    getReach() {
        return REACH;
    }
    getDescription(character, target) {
        if (!this._points.has(target)) {
            return undefined;
        }
        const spot = this.scene.things?.[target] ?? this.scene.others?.[target] ?? this.scene.squad?.[target];
        return spot?.description ?? `${target}, nothing out of the ordinary.`;
    }
    /** Whether `from` sees `to`, by the rules' `sees`: who `find` says they are, if anyone. */
    sees(from, to) {
        const a = this.find(from);
        const b = this.find(to);
        return a !== undefined && b !== undefined && (this._rules.sees?.(this, a, b) ?? true);
    }
    // Commands
    /** Walk toward `point` as far as this tick's stride allows; true once there. */
    steerToward(character, point) {
        const at = this._points.get(character);
        if (!point || !at) {
            return false;
        }
        const fighter = this._fighters.get(character);
        if (fighter && !fighter.canMove(this.time)) {
            return false;
        }
        const left = this._stride.get(character) ?? (fighter?.speed(this.time) ?? WALK) * this._dt;
        const gap = distance(at, point);
        const step = Math.min(gap, left);
        this._points.set(character, gap > 0 ? at.map((v, i) => v + ((point[i] - v) * step) / gap) : [...point]);
        this._stride.set(character, left - step);
        return step >= gap;
    }
    validateTransfer({ verb, thing, from, to, quantity = 1 }) {
        if (verb === 'pick_up') {
            if (from !== thing || this._characters.includes(thing)) {
                return `${from} has ${thing}`;
            }
            return this.sees(to, thing) ? undefined : `too dark to see ${thing}`;
        }
        if (this.count(from, thing) < quantity) {
            return verb === 'offer' ? `not enough ${thing}` : `you do not have ${quantity} ${thing}`;
        }
        return undefined;
    }
    transfer({ verb, thing, from, to, quantity = 1 }) {
        if (verb === 'pick_up') {
            const at = this._points.get(thing);
            this._points.delete(thing);
            this.add(to, thing, 1);
            return () => {
                this.add(to, thing, -1);
                this._points.set(thing, at);
            };
        }
        this.add(from, thing, -quantity);
        if (to) {
            this.add(to, thing, quantity);
            return () => {
                this.add(to, thing, -quantity);
                this.add(from, thing, quantity);
            };
        }
        this._points.set(thing, [...this._points.get(from)]);
        return () => {
            this._points.delete(thing);
            this.add(from, thing, quantity);
        };
    }
    useItem(character, item, target) {
        if (this.count(character, item) === 0) {
            return { ok: false, reason: `you do not carry ${item}` };
        }
        // Used on yourself is used on nothing.
        const use = this._rules.uses?.[target && target !== character ? `${item}>${target}` : item];
        if (!use) {
            return { ok: false, reason: 'nothing happens' };
        }
        const done = use(this);
        return typeof done === 'string' ? { ok: true, reason: done } : done;
    }
    /** Stop whatever `id` is doing: an ability running for it gives way, stopped. The director's `onAbortArc`. */
    abort(id) {
        this._aborts.set(id, (this._aborts.get(id) ?? 0) + 1);
        for (const stop of [...this._onAbort.get(id) ?? []]) {
            stop();
        }
    }
    /** Call `stop` when `id` is next aborted; the returned function forgets it. */
    onAbort(id, stop) {
        const stops = this._onAbort.get(id) ?? new Set();
        this._onAbort.set(id, stops.add(stop));
        return () => {
            stops.delete(stop);
        };
    }
    /**
     * One of {@link ABILITIES}, as its verb: close in to its range, wait out its cooldown or a stun, cast, and land it.
     * A basic attack keeps striking until the target has fallen; anything else lands once. A stun breaks a cast, and an
     * {@link abort} (a reaction taking over) ends it before it lands again.
     */
    async useAbility(call) {
        const me = call.character.id;
        const name = call.verb;
        const ability = ABILITIES[name];
        const fail = (reason) => ({ status: 'failed', verb: name, reason });
        const self = this._fighters.get(me);
        if (!self || !self.kind.abilities.includes(name)) {
            return fail(`you cannot ${name}`);
        }
        const target = ability.on === 'self' ? me : String(call.args.target ?? '');
        const other = this._fighters.get(target);
        if (!other || this.hasFallen(target)) {
            return fail(this.hasFallen(target) ? `${target} has already fallen` : `${target} is no one to ${name}`);
        }
        if (ability.on !== 'self' && (ability.on === 'ally') !== (other.team === self.team)) {
            return fail(ability.on === 'ally' ? `${target} is not on your side` : `${target} is on your side`);
        }
        const aborts = this._aborts.get(me) ?? 0;
        const aborted = () => (this._aborts.get(me) ?? 0) !== aborts;
        const stopped = { status: 'stopped', verb: name };
        // In range, it strikes again as soon as it is ready, as a fighter on its own does.
        for (;;) {
            if (this.hasFallen(me)) {
                return fail('you have fallen');
            }
            if (this.hasFallen(target)) {
                return { status: 'ok', verb: name, reason: (name) => `${name(target)} has fallen` };
            }
            if (this.distance(me, target) > ability.range) {
                const near = await call.goTo(target, { within: ability.range });
                if (near.status !== 'ok') {
                    return near;
                }
            }
            if (!this.sees(me, target)) {
                return fail(`no line of sight to ${target}`);
            }
            if (self.wait(name, this.time) > 0 || !self.allowed(name, this.time) || this.crowded(me, name, target)) {
                const waited = await call.wait(Math.max(BEAT, self.wait(name, this.time)));
                if (waited.status !== 'ok') {
                    return waited;
                }
                continue;
            }
            // A wait or walk that ended the same tick it was stopped still says ok.
            if (aborted()) {
                return stopped;
            }
            self.used(name, this.time);
            if (ability.cast) {
                const cast = { ability: name, target, lands: this.time + ability.cast };
                self.casting = cast;
                this._verbCasts.add(cast);
                const waited = await call.wait(ability.cast);
                const broken = self.casting !== cast;
                self.casting = undefined;
                if (waited.status !== 'ok') {
                    return waited;
                }
                if (aborted()) {
                    return stopped;
                }
                if (broken) {
                    return fail(`your ${name} was broken`);
                }
            }
            const told = this.land(me, name, target);
            if (!ability.repeat) {
                return { status: 'ok', verb: name, reason: told };
            }
        }
    }
    /** `name` from `by` lands on `target`, and on everyone of its side in the splash: what happened, told. */
    land(by, name, target) {
        const ability = ABILITIES[name];
        const center = this._fighters.get(target);
        if (!center || this.hasFallen(target)) {
            return `${target} has already fallen`;
        }
        const hit = ability.splash
            ? [...this._fighters].filter(([id, f]) => f.team === center.team && !this.hasFallen(id) && !this._sheltered.has(id) && this.distance(id, target) <= ability.splash).map(([id]) => id)
            : [target];
        const told = hit.map((id) => {
            const f = this._fighters.get(id);
            const base = (ability.damage ?? 0) + (ability.bonus && f.has(ability.bonus.against, this.time) ? ability.bonus.damage : 0);
            const damage = base && this._rules.damage ? Math.max(0, this._rules.damage(this, by, id, base)) : base;
            const dealt = damage ? f.hurt(damage, this.time) : 0;
            if (ability.heal) {
                f.heal(ability.heal);
            }
            for (const effect of ability.effects ?? []) {
                f.suffer(effect, this.time, by);
            }
            if (f.hp <= 0) {
                this.fell(id);
                return `${id} has fallen`;
            }
            const what = [damage && `took ${dealt}`, ability.heal && 'healed', ...f.note(this.time)].filter(Boolean).join(', ');
            return `${id} ${what} (${Math.ceil(f.hp)}/${f.maxHP} hp)`;
        });
        if (ability.spends) {
            this.fell(by);
        }
        return told.join('; ');
    }
    /**
     * One tick of every fighter no verb is running for: the ones nobody commands, by their tactic, and an idle squad
     * fighter (its commander too) striking back at a foe in reach. A cast lands; an ability is used; a step is taken.
     */
    fight() {
        for (const [id, f] of this._fighters) {
            if (this.hasFallen(id) || this._sheltered.has(id) || !f.canAct(this.time)) {
                continue;
            }
            // A cast it began on its own lands, even once an order has come since: a verb's lands when the verb says.
            if (f.casting && !this._verbCasts.has(f.casting)) {
                if (this.time >= f.casting.lands) {
                    const { ability, target } = f.casting;
                    f.casting = undefined;
                    this.land(id, ability, target);
                }
                continue;
            }
            const tactic = this.tacticOf(id, f);
            if (!tactic || f.casting) {
                continue;
            }
            const plan = this.plan(id, f, tactic);
            if (!plan) {
                // No one to fight: a marcher goes on, a guard goes back to its post.
                const goal = tactic === 'march' ? this._points.get(this._toward.get(id) ?? '') : tactic === 'guard' ? this._posts.get(id)?.at : undefined;
                if (goal && distance(this._points.get(id) ?? goal, goal) > REACH) {
                    this.steerToward(id, goal);
                }
                continue;
            }
            const ability = ABILITIES[plan.ability];
            if (this.distance(id, plan.target) > ability.range && tactic !== 'hold') {
                this.steerToward(id, this._points.get(plan.target) ?? null);
            }
            // One that steps into reach strikes this tick: else whoever moves away more than its reach a tick is never hit.
            if (this.distance(id, plan.target) > ability.range) {
                continue;
            }
            if (f.wait(plan.ability, this.time) > 0 || !f.allowed(plan.ability, this.time) || !this.sees(id, plan.target) || this.crowded(id, plan.ability, plan.target)) {
                continue;
            }
            f.used(plan.ability, this.time);
            if (ability.cast) {
                f.casting = { ability: plan.ability, target: plan.target, lands: this.time + ability.cast };
            }
            else {
                this.land(id, plan.ability, plan.target);
            }
        }
    }
    /**
     * How `id` fights on its own now: by its tactic when no mind runs its verbs; holding, striking back at foes in
     * reach, while it is of a squad (its commander too) and idle; else not at all, as its verbs fight for it.
     */
    tacticOf(id, f) {
        if (!this._commanded.has(id)) {
            return f.tactic;
        }
        return this.scene.squad && this.idle?.(id) ? 'hold' : undefined;
    }
    /** What `id` does next under `tactic`, and to whom. */
    plan(id, f, tactic) {
        const living = [...this._fighters].filter(([other]) => !this.hasFallen(other) && !this._sheltered.has(other));
        const foes = living.filter(([, g]) => g.team !== f.team).map(([other]) => other);
        const byDistance = (ids) => [...ids].sort((a, b) => this.distance(id, a) - this.distance(id, b));
        if (tactic === 'healer') {
            const hurt = living.filter(([, g]) => g.team === f.team && g.hp < g.maxHP * 0.75)
                .sort(([, a], [, b]) => a.hp / a.maxHP - b.hp / b.maxHP)[0]?.[0];
            const help = f.kind.abilities.find((a) => (ABILITIES[a].heal ?? 0) > 0 && ABILITIES[a].on === 'ally' && f.wait(a, this.time) === 0);
            if (hurt && help) {
                return { ability: help, target: hurt };
            }
        }
        if (tactic === 'burster') {
            const crowd = (foe) => foes.filter((other) => this.distance(foe, other) <= ABILITIES.burst.splash).length;
            const thickest = byDistance(foes).sort((a, b) => crowd(b) - crowd(a))[0];
            return thickest ? { ability: 'burst', target: thickest } : undefined;
        }
        const reach = Math.max(0, ...f.kind.abilities.map((a) => ABILITIES[a].range));
        const taunter = f.tauntedBy(this.time);
        const post = this._posts.get(id);
        // Whom it would go for: anyone (charge); only in reach (hold); what it meets on its way (march); what comes near its post (guard).
        const within = (foe) => (tactic === 'hold' ? this.distance(id, foe) <= reach
            : tactic === 'march' ? this.distance(id, foe) <= reach + MARCH_REACH
                : tactic === 'guard' && post ? distance(this._points.get(foe) ?? post.at, post.at) <= post.within
                    : true);
        const target = (taunter && !this.hasFallen(taunter) ? taunter : undefined)
            ?? (f.focus && !this.hasFallen(f.focus) && !this._sheltered.has(f.focus) && (!['march', 'guard'].includes(tactic) || within(f.focus)) ? f.focus : undefined)
            ?? byDistance(foes.filter(within))[0];
        if (!target) {
            return undefined;
        }
        const offensive = f.kind.abilities.filter((a) => (ABILITIES[a].on ?? 'foe') === 'foe');
        const ready = offensive.find((a) => !ABILITIES[a].repeat && f.wait(a, this.time) === 0 && this.distance(id, target) <= ABILITIES[a].range);
        const ability = ready ?? offensive.find((a) => ABILITIES[a].repeat) ?? offensive[0];
        return ability ? { ability, target } : undefined;
    }
    // For each tick and for the cases' rules
    /** Start the next tick, `dt` seconds on: statuses wear off and burn, casts land, and the fighters nobody runs fight. */
    step(dt) {
        this.time += dt;
        this._dt = dt;
        this._stride.clear();
        for (const [id, f] of this._fighters) {
            f.burn(this.time, dt);
            if (f.hp <= 0) {
                this.fell(id);
            }
        }
        this.fight();
    }
    /** Walk `who` straight toward `to` at `speed` paces a second, until in reach. */
    walk(who, to, speed) {
        const target = this._points.get(to);
        if (target && !this.near(who, to)) {
            this._stride.set(who, speed * this._dt);
            this.steerToward(who, target);
        }
    }
    /** Hand over every `item` `from` holds, or `n`. */
    take(from, to, item, n = this.count(from, item)) {
        const moved = Math.min(n, this.count(from, item));
        this.add(from, item, -moved);
        this.add(to, item, moved);
    }
    /** Back to full health. */
    heal(who) {
        const f = this._fighters.get(who);
        f?.heal(f.maxHP);
    }
    /**
     * `damage` to `who` from a scenario's own rules (a move off a type chart, a trap), its shield first; it falls at 0.
     * What got through.
     */
    hurt(who, damage) {
        const f = this._fighters.get(who);
        if (!f || this.hasFallen(who)) {
            return 0;
        }
        const dealt = f.hurt(damage, this.time);
        if (f.hp <= 0) {
            this.fell(who);
        }
        return dealt;
    }
    /** `effect` on `who` from a scenario's own rules, as an ability would put it there, from `by`. */
    suffer(who, effect, by = who) {
        this._fighters.get(who)?.suffer(effect, this.time, by);
    }
    /** The shield `who` has left, 0 with none. */
    shieldOf(who) {
        return this._fighters.get(who)?.has('shield', this.time)?.amount ?? 0;
    }
    fell(who) {
        if (!this.hasFallen(who)) {
            this.fallen.push(who);
        }
    }
    // What a goal reads
    count(who, item) {
        return this._held.get(who)?.get(item) ?? 0;
    }
    holds(who, item) {
        return this.count(who, item) > 0;
    }
    /** How many of each item `who` holds now. */
    holdings(who) {
        return new Map(this._held.get(who));
    }
    hasFallen(who) {
        return this.fallen.includes(who);
    }
    hp(who) {
        return this._fighters.get(who)?.hp;
    }
    /** Whose side `who` fights on, if it fights. */
    team(who) {
        return this._fighters.get(who)?.team;
    }
    /** The first of `team`'s fighters to fall. */
    firstFallen(team) {
        return this.fallen.find((who) => this.team(who) === team);
    }
    /** Whether every fighter of `team` has fallen. */
    routed(team) {
        return [...this._fighters].every(([id, f]) => f.team !== team || this.hasFallen(id));
    }
    /** How many fighters of `team` are down. */
    lost(team) {
        return [...this._fighters].filter(([id, f]) => f.team === team && this.hasFallen(id)).length;
    }
    distance(a, b) {
        const pa = this._points.get(this.find(a) ?? a);
        const pb = this._points.get(this.find(b) ?? b);
        return pa && pb ? distance(pa, pb) : Infinity;
    }
    /** Within reach of each other, or `within`. */
    near(a, b, within = REACH + 0.5) {
        return this.distance(a, b) <= within;
    }
    /** Whether `who` clearly heard a line with every one of `words` in it. */
    heard(who, words) {
        const wanted = words.toLowerCase().split(/\s+/);
        return this.said.some((line) => line.heardBy.includes(who) && wanted.every((word) => line.text.toLowerCase().includes(word)));
    }
    // What the director reads
    /** Who and what `id` can reach in the watch language. Where they are is this world's own. */
    kernels(id) {
        return {
            me: this.entity(id, id),
            others: this.characters.filter((other) => other !== id).map((other) => this.entity(other, id)),
            items: [...this._things].filter((thing) => this._points.has(thing)).map((thing) => this.entity(thing, id)),
            inventory: (who) => this.items(who.id).map((item) => dummyEntity(item, {})),
            hp: (who) => {
                const f = this._fighters.get(who.id);
                return f && { hp: Math.ceil(f.hp), maxHP: f.maxHP };
            },
            nearRadius: NEAR,
        };
    }
    /** The scene in the watch language, from `me`. */
    catalog() {
        const me = this.scene.me.id;
        return buildCatalog({ ...this.kernels(me), cache: new SampleCache(), ...geometryKernels(this, me) });
    }
    /** What `id` sees, by the rules' `sees`. Things past the sight radius are in the scene but out of sight: only the map shows them. */
    sight(id) {
        const others = this.characters.filter((other) => other !== id);
        return {
            self: { id, point: this._points.get(id), facing: FACING.facing },
            objects: [
                ...others.map((other) => {
                    const f = this._fighters.get(other);
                    // What it is seen doing, fighting on its own: casting, or what it used a moment ago.
                    const used = f?.casting?.ability ?? (f?.lastUsed && this.time - f.lastUsed.at <= SEEN_DOING ? f.lastUsed.ability : undefined);
                    const doing = used && doingOf(used);
                    const fighter = f ? { hp: Math.ceil(f.hp), maxHP: f.maxHP, note: this.noteOf(other, id), ...doing ? { doing } : {} } : {};
                    return { id: other, point: this._points.get(other), tags: [RESERVED_TAGS.character], ...fighter };
                }),
                ...[...this._things].filter((thing) => this._points.has(thing))
                    .map((thing) => ({ id: thing, point: this._points.get(thing), tags: [], interactable: true })),
            ].filter((o) => this.sees(id, o.id)),
        };
    }
    /** `id` in the watch language, as `observer` knows it: whether it is a foe, casting or stunned. Its health is the `hp` kernel's. */
    entity(id, observer) {
        const f = this._fighters.get(id);
        const tags = this.tagsOf(id);
        const own = Object.entries(this._rules.fields?.(this, id) ?? {})
            .map(([key, value]) => [key, typeof value === 'number' ? { kind: 'number', value } : { kind: 'bool', value }]);
        if (!f) {
            return dummyEntity(id, { tags, fields: Object.fromEntries(own) });
        }
        const mine = this._fighters.get(observer);
        return dummyEntity(id, { tags, fields: {
                foe: { kind: 'bool', value: !!mine && mine.team !== f.team },
                casting: { kind: 'bool', value: !!f.casting },
                stunned: { kind: 'bool', value: !f.canAct(this.time) },
                ...Object.fromEntries(own),
            } });
    }
    /** What `observer` sees of fighter `id` past its name: `foe Shaman, casting firestorm`. */
    noteOf(id, observer) {
        const f = this._fighters.get(id);
        const mine = this._fighters.get(observer);
        const side = mine && f.kindName ? (mine.team === f.team ? 'ally' : 'foe') : undefined;
        return [[side, f.kindName].filter(Boolean).join(' '), ...f.note(this.time), this._rules.notes?.(this, id)].filter(Boolean).join(', ') || undefined;
    }
    inventory(id) {
        const gold = this.count(id, 'gold');
        return { ...(gold > 0 ? { purse: gold } : {}), pockets: this.items(id).filter((item) => item !== 'gold') };
    }
    /** The whole scene from above, whatever the zoom: everyone and everything on it, `me` at the middle with the default mark. */
    map() {
        return {
            snapshot: () => {
                const placed = [...this._points].filter(([id]) => id !== this.scene.me.id && !this.hasFallen(id));
                const half = Math.max(0, ...placed.map(([, [x, y]]) => Math.max(Math.abs(x), Math.abs(y)))) + 4;
                const marks = placed.map(([id, [x, y]], i) => ({ symbol: MARKS[i % MARKS.length], id, x, y }));
                const [x, y] = this._points.get(this.scene.me.id);
                return {
                    image: BLANK_PNG,
                    width: MAP_SIZE,
                    height: MAP_SIZE,
                    toPixel: (px, py) => ({ u: ((px + half) / (2 * half)) * MAP_SIZE, v: ((py + half) / (2 * half)) * MAP_SIZE }),
                    marks: [{ symbol: DEFAULT_YOU_SYMBOL, id: this.scene.me.id, x, y }, ...marks],
                };
            },
        };
    }
    /** What `who` holds, one entry per item. */
    items(who) {
        return [...this._held.get(who) ?? []].flatMap(([item, n]) => Array(n).fill(item));
    }
    /** `n` more of `item` for `who`, out of nowhere, or fewer when `n` is negative: what a craft makes and uses up. */
    add(who, item, n = 1) {
        const held = this._held.get(who) ?? new Map();
        const count = (held.get(item) ?? 0) + n;
        if (count > 0) {
            held.set(item, count);
        }
        else {
            held.delete(item);
        }
        this._held.set(who, held);
    }
}
/** The scene in the watch language, from `me`. */
export function sceneCatalog(scene) {
    return new SceneWorld(scene).catalog();
}
//# sourceMappingURL=scene-world.js.map