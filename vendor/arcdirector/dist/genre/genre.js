import { STOCK_TRADE_VERBS, STOCK_VERBS } from '../arc/stock-verbs.js';
import { Feature } from '../director/Feature.js';
import { WorldVerbsFeature } from '../world/WorldVerbsFeature.js';
/** How fighters fight, in an RPG and a MOBA alike. A blow, once begun, is not to be broken off. */
const FIGHT_VERB_DEFS = {
    attack: { args: { target: 'id?' }, impact: 0.9 },
    block: { args: { target: 'id?' }, help: 'guard up against them, or the nearest enemy, for a moment', impact: 0.9 },
    heal: { args: { target: 'id?' }, impact: 0.9 },
    protect: { args: { target: 'id?' }, help: 'stand between an ally and the threat, then attack that threat', impact: 0.9 },
};
/** An RPG's verbs: what characters wear, how they rest, and how they fight. Stealing is its own (`withStealing`). */
export const STOCK_RPG_VERB_DEFS = {
    equip: { args: { item: 'id', slot: 'string?' } },
    unequip: { args: { slot: 'string' } },
    sit: { args: { target: 'id?' }, help: 'goes to that chair, or the nearest free one, and stays sat until you walk off', seen: 'sitting' },
    sleep: { args: { target: 'id?', seconds: 'number?' }, help: 'goes to that bed, or the nearest free one, and sleeps: you hear nothing until you wake', seen: 'sleeping' },
    ...FIGHT_VERB_DEFS,
};
/** A MOBA's verbs: how its heroes fight, beside their abilities. */
export const STOCK_MOBA_VERB_DEFS = FIGHT_VERB_DEFS;
/** One of the game's own attacks and spells: a verb used on someone. */
const ABILITY_DEF = { args: { target: 'id' }, impact: 0.9 };
/**
 * The verbs `host` handles, in the genre's order, then its abilities: each with its args, its help (the game's
 * own first), and its handler.
 */
function genreVerbs(defs, { abilities = {}, ...verbs }) {
    const own = verbs;
    const given = [
        ...Object.keys(defs).flatMap((name) => (own[name] ? [[name, defs[name], own[name]]] : [])),
        ...Object.entries(abilities).map(([name, verb]) => [name, ABILITY_DEF, verb]),
    ];
    return given.map(([name, def, verb]) => {
        const { help, handler } = typeof verb === 'function' ? { help: undefined, handler: verb } : verb;
        // The schema is checked before dispatch, so the args match what this handler was typed with.
        return { name, def: { ...def, help: help ?? def.help }, handler: handler };
    });
}
/** What each genre brings: its verbs, the stock verbs its default kit grants besides the rest, and its crowds. */
const GENRES = {
    /**
     * An RPG: `equip`, `unequip`, `sit`, `sleep`, `attack`, `block`, `heal` and `protect`, each the game gives a handler for, and
     * its own attacks and spells as `abilities`; characters get them, the stock verbs and `offer`. Crowds ring round
     * whoever they come to, in line to trade or hand over.
     */
    rpg: { defs: STOCK_RPG_VERB_DEFS, more: STOCK_TRADE_VERBS, crowd: { crowd: 'ring', verbs: { offer: 'line', give: 'line' } } },
    /** A MOBA: as an RPG, with its heroes' `attack`, `block`, `heal`, `protect` and `abilities`, and no `offer`. */
    moba: { defs: STOCK_MOBA_VERB_DEFS, more: [] },
};
/**
 * A genre to start from (`withRPG(host)`, `withMOBA(host)`): its verbs, each registered with its args and help once the
 * game gives its handler, the stock verbs too, and, unless the host gives its own, the default kit and crowds.
 */
export class GenreFeature extends Feature {
    constructor(genre, host) {
        super();
        this.configure(genre, host);
    }
    /** Be `genre` with `host`'s handlers from now on: added already, its verbs are registered again. */
    configure(genre, host) {
        this._genre = GENRES[genre];
        this._verbs = genreVerbs(this._genre.defs, host);
        if (this.attached) {
            this.install();
        }
        return this;
    }
    install() {
        const director = this.director;
        director
            .withVerbs((v) => {
            v.addStock();
            for (const { name, def, handler } of this._verbs) {
                v.add(name, { ...def, handler });
            }
        })
            .if(!director.defaultKit, (d) => d.withDefaultKit({ verbs: [...STOCK_VERBS, ...this._genre.more, ...this._verbs.map((verb) => verb.name)] }));
        const world = director.getFeature(WorldVerbsFeature);
        if ('crowd' in this._genre && !world?.crowd) {
            world?.configure({ crowd: this._genre.crowd });
        }
    }
}
export function withRPG(host) {
    return this.configureFeature((GenreFeature), () => new GenreFeature('rpg', host), (genre) => genre.configure('rpg', host));
}
export function withMOBA(host) {
    return this.configureFeature((GenreFeature), () => new GenreFeature('moba', host), (genre) => genre.configure('moba', host));
}
//# sourceMappingURL=genre.js.map