import { FIGHTERS } from './combat.js';
import { US } from './scene-world.js';
/** What a worker carries back at once. */
const LOAD = 10;
/** What a worker gathers, and what a repair mends, a second. */
const GATHER_RATE = 5;
const REPAIR_RATE = 4;
/**
 * A scene as an RTS (`withRTS`): each side's stock, workers gathering from resource nodes and carrying it back, sites
 * rising, buildings training, and units hitting with their basic attack. `side` is what the RTS calls `me`'s squad:
 * its collective's id.
 */
export class SceneRTS {
    constructor(world, side, spec = {}) {
        /** Techs researched, by side. */
        this.techs = new Map();
        /** What each worker carries back, by resource. */
        this._carry = new Map();
        /** Seconds of work each site still lacks. */
        this._sites = new Map();
        this._made = 0;
        this._world = world;
        this._side = side;
        this._allies = spec.allies ?? [];
        this.kinds = world.kinds;
    }
    /** The RTS side of a scene team: `me`'s squad for `us`. */
    owner(team) {
        return team === US ? this._side : team;
    }
    /** The scene team of an RTS side. */
    team(side) {
        return side === this._side ? US : side;
    }
    describe(id) {
        const kind = this._world.kindOf(id);
        const team = this._world.sideOf(id);
        return kind ? { kind, ...team ? { owner: this.owner(team) } : {} } : undefined;
    }
    known() {
        return this._world.placed;
    }
    getStock(side) {
        return this._world.stockOf(this.team(side));
    }
    addStock(side, bundle) {
        this._world.addStock(this.team(side), bundle);
    }
    placeSite(kind, near, builder) {
        const at = this._world.getPose(near ?? builder)?.point;
        if (!at) {
            return { reason: `no room near ${near ?? builder}` };
        }
        const id = this.next(kind);
        // Sites go up in a row beside where they were asked for, so none stands on another.
        this._world.place(id, [at[0] + 2 + (this._made % 3) * 2, at[1] + 2], { kind, team: US }, true);
        this._sites.set(id, this.kinds[kind]?.seconds ?? 1);
        return id;
    }
    removeSite(site) {
        this._sites.delete(site);
        this._world.remove(site);
    }
    work(unit, target, seconds) {
        const resource = this.kinds[this._world.kindOf(target) ?? '']?.tags?.find((t) => t.startsWith('Node:'))?.slice(5);
        if (resource) {
            if (this._world.amountOf(target) <= 0) {
                return { stop: `${target} is used up` };
            }
            const load = this._carry.get(unit) ?? {};
            load[resource] = (load[resource] ?? 0) + this._world.draw(target, Math.min(GATHER_RATE * seconds, LOAD - (load[resource] ?? 0)));
            this._carry.set(unit, load);
            return { full: load[resource] >= LOAD };
        }
        const left = this._sites.get(target);
        if (left !== undefined) {
            this._sites.set(target, left - seconds);
            if (left - seconds > 0) {
                return {};
            }
            this._sites.delete(target);
            return { done: true };
        }
        return this._world.mend(target, REPAIR_RATE * seconds) ? { done: true } : {};
    }
    deposit(unit, at) {
        const load = this._carry.get(unit) ?? {};
        this._carry.delete(unit);
        this._world.addStock(this._world.sideOf(at) ?? US, load);
        return load;
    }
    spawn(building, kind) {
        const id = this.next(kind);
        const [x, z] = this._world.getPose(building)?.point ?? [0, 0];
        this._world.place(id, [x + (this._made % 4) - 1.5, z + 2], { kind, team: US, ...kind in FIGHTERS ? { as: kind } : {} }, true);
        return id;
    }
    applyTech(side, tech) {
        this.techs.set(side, new Set([...this.techs.get(side) ?? [], tech]));
    }
    attack(unit, target) {
        return this._world.strike(unit, target);
    }
    enter(unit) {
        this._world.shelter(unit, true);
    }
    exit(unit) {
        this._world.shelter(unit, false);
    }
    areAllies(a, b) {
        return [a, b].includes(this._side) && [a, b].some((side) => this._allies.includes(side));
    }
    /** A fresh id for something of `kind` that comes into the scene: `House1`, `Worker2`. */
    next(kind) {
        this._made += 1;
        let n = 1;
        while (this._world.getPose(`${kind}${n}`) || this._world.hasFallen(`${kind}${n}`)) {
            n += 1;
        }
        return `${kind}${n}`;
    }
}
//# sourceMappingURL=SceneRTS.js.map