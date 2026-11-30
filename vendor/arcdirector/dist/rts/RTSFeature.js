import { Character } from '../character/Character.js';
import { Feature } from '../director/Feature.js';
import { RTS } from './rts.js';
import { STOCK_RTS_VERB_DEFS } from './rts-verbs.js';
/**
 * An RTS (`withRTS(host)`): its kinds as data and a few primitives, each acting once (`RTSHost`). Registers the stock RTS
 * verbs and runs them all: who does the work, routes, queues, supply, target picking, failure reasons. A unit or
 * building whose tags name a kind gets that kind's tags and verbs; a side's commander reads its stock, supply, queues
 * and grouped units in its prompt. Movement needs `withWorld`.
 */
export class RTSFeature extends Feature {
    constructor(_host) {
        super();
        this._host = _host;
        this.order = 20;
    }
    /** Run on `host` from now on: added already, a new RTS on it, its verbs registered again. */
    configure(host) {
        const was = this._host;
        this._host = host;
        if (host !== was && this.attached) {
            this.install();
        }
        return this;
    }
    install() {
        const director = this.director;
        const rts = new RTS(this._host, director);
        this._rts = rts;
        director.withVerbs((v) => {
            v.addAll(STOCK_RTS_VERB_DEFS);
            for (const [verb, handler] of Object.entries(rts.handlers())) {
                v.add(verb, { handler });
            }
            for (const [name, alias] of Object.entries({ ...rts.aliases(), ...rts.renamed() })) {
                v.addAlias(name, alias);
            }
        });
    }
    /** By the first of its tags that names a kind, as a unit it trains has. */
    kindOf(tags) {
        const kind = tags?.find((tag) => this._rts?.spec(tag));
        return kind ? { tags: [...new Set([...tags, ...this._rts.tagsOf(kind)])], kit: this._rts.kitOf(kind) } : undefined;
    }
    /** Its kinds, and whatever it describes: units, buildings, sites and nodes, though the world does not place them yet. */
    knows(name) {
        return !!this._rts?.spec(name) || this._host.describe(name) !== undefined;
    }
    /** A side's commander reads its stock, supply and queues. */
    rosterStatus(collective) {
        return this._rts?.status(collective.id);
    }
    /** Its side's numbers as watch bindings: a collective's own, or a character's collective's. */
    watchKernels(runner) {
        const side = runner instanceof Character ? runner.collective?.id ?? runner.id : runner.id;
        return { bindings: this._rts.bindings(side) };
    }
    beforeMoves({ dt }) {
        this._rts?.tick(dt);
    }
}
export function withRTS(host) {
    return this.configureFeature((RTSFeature), () => new RTSFeature(host), (rts) => rts.configure(host));
}
//# sourceMappingURL=RTSFeature.js.map