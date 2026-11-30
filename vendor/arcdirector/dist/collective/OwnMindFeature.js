import { Feature } from '../director/Feature.js';
import { internalsOf } from '../internals.js';
/**
 * A character of a collective thinks with a mind of its own while verbs the game picked name it (`say`'s `to`) and
 * the game agrees (`when`), still one of its collective's characters (`Cast.giveOwnMind`): the player talks to one of a
 * street of a hundred. Its mind goes once no such verb named it for `quiet` seconds and no think of it is under way or
 * due (a rethink aside), and what it held moves back (`Cast.takeOwnMind`). Install with `withOwnMind`.
 */
export class OwnMindFeature extends Feature {
    constructor() {
        super(...arguments);
        this._options = { on: {}, quiet: 30 };
        /** When a verb last named each character that thinks for itself in its collective; one it has no time for (a loaded save's), when it first saw it. */
        this._named = new Map();
        this.order = 50;
    }
    configure(options) {
        this._options = { ...this._options, ...options };
        return this;
    }
    stepStarts(by, step) {
        const key = this._options.on[step.verb];
        const value = key === undefined ? undefined : step.args[key];
        for (const id of typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []) {
            const character = this.director.character(id);
            if (!character?.collective || id === by.id) {
                continue;
            }
            if (!character.thinksForItself && this._options.when?.({ by, character, verb: step.verb, step })) {
                internalsOf(this.director).cast.giveOwnMind(character, character.mindSettings ?? this._options.mind);
            }
            if (character.thinksForItself) {
                this._named.set(id, this.director.time);
            }
        }
    }
    afterMoves({ now }) {
        const own = this.director.characters().filter((character) => character.collective && character.thinksForItself);
        // Its reply to whoever named it may wait for a model slot: it stays for that.
        const thinking = (id) => this.director.queue.isThinking(id) || internalsOf(this.director).thinkDue(id, 'rethink');
        const named = new Map(own.map((character) => [character.id, this._named.get(character.id) ?? now]));
        this._named.clear();
        for (const character of own) {
            if (now - named.get(character.id) >= this._options.quiet && !thinking(character.id)) {
                internalsOf(this.director).cast.takeOwnMind(character);
            }
            else {
                this._named.set(character.id, named.get(character.id));
            }
        }
    }
}
export function withOwnMind(options) {
    return this.configureFeature((OwnMindFeature), () => new OwnMindFeature(), (feature) => feature.configure(options));
}
//# sourceMappingURL=OwnMindFeature.js.map