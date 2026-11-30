import { lawGroup } from '../arc/laws.js';
import { hand } from '../internals.js';
import { ArcRunner } from './arc-runner.js';
function unwired() {
    const fail = (character) => {
        throw new Error(`ArcDirector: '${character.id}' was not added to a director`);
    };
    return { setMind: fail, setCollective: fail };
}
/**
 * Runs arcs in the world: an NPC or a Player. It holds its persona and its tags. Its `mind` writes its
 * arcs: its own mind, its collective's shared one, or none when the host drives it.
 */
export class Character extends ArcRunner {
    constructor(opts) {
        super(opts);
        /** Its own mind; null in a collective or when the host drives it. */
        this._mind = null;
        this._collective = null;
        this.tags = [...(opts.tags ?? [])];
        this.mindSettings = opts.mindSettings;
        this._wiring = opts.wiring ?? unwired();
        hand(this, {
            setMind: (mind) => {
                this._mind = mind;
            },
            setCollective: (collective) => {
                this._collective = collective;
            },
            load: (json) => {
                this.loadJSON(json);
                this.tags = [...json.tags];
                this.mindSettings = json.mindSettings;
            },
            keepLaw: (law) => this.keepLaw(law),
        });
    }
    /** The mind that thinks for it: its own while it has one, in a collective too, else its collective's. Null when the host drives it. */
    get mind() {
        return this._mind ?? this._collective?.mind ?? null;
    }
    /**
     * Whether it thinks with a mind of its own. In a collective that is for now: it stays one of its characters, but
     * the collective's mind does not order it, pool its sight or hear through it until it gives its mind up.
     */
    get thinksForItself() {
        return this._mind !== null;
    }
    /**
     * Think with `mind` from now on, out of any collective. A collective's mind joins that collective instead.
     * `null` hands the character to the host and forgets its mind's settings. Another character's mind throws.
     * The arc it is running keeps running.
     */
    set mind(mind) {
        this._wiring.setMind(this, mind);
    }
    get collective() {
        return this._collective;
    }
    /** Who a formation it runs lines up: the characters it was last issued a program with, or itself alone. */
    get squad() {
        return this._collective?.squadOf(this) ?? [this.id];
    }
    /** Whether it is what `entry` names, as a circle or a spec's `knows` does: its id, its collective's, or a tag it has. */
    is(entry) {
        return entry === this.id || entry === this._collective?.id || this.tags.includes(entry);
    }
    /**
     * Move into `collective`, straight from any other, or leave with `null`: then it thinks with a fresh mind of
     * its own when it had settings for one, else the host drives it. Its laws, tags and running arc come along.
     */
    set collective(collective) {
        this._wiring.setCollective(this, collective);
    }
    /** A character acts for itself. */
    get voice() {
        return this;
    }
    get owner() {
        return this._mind ? this : this._collective ?? undefined;
    }
    get embodied() {
        return true;
    }
    /** In a collective, its laws live there as its own: `flee` is kept as `Tom.flee` and reaches only it. */
    addLaw(spec, pinned = false) {
        const home = this._collective;
        if (!home) {
            return super.addLaw(spec, pinned);
        }
        const own = home.laws.filter((law) => lawGroup(law.name) === this.id).length;
        return home.addLaw({ ...spec, who: 'me', name: `${this.id}.${spec.name ?? `law_${own + 1}`}` }, pinned);
    }
    /** Its mind is told `event`, known by this character unless the event says who perceived it. */
    tell(event) {
        super.tell({ ...event, knownBy: event.knownBy === undefined ? [this.id] : event.knownBy });
    }
    removeLaw(name) {
        if (this._collective) {
            this._collective.removeLaw(`${this.id}.${name}`);
            return;
        }
        super.removeLaw(name);
    }
    toJSON() {
        return {
            ...super.toJSON(),
            tags: [...this.tags],
            mind: this._mind?.toJSON(),
            mindSettings: this.mindSettings && { ...this.mindSettings },
        };
    }
}
//# sourceMappingURL=Character.js.map