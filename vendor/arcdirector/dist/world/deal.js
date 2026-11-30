/**
 * The deal a move is part of, as `validateTransfer` sees it from that move. The world, this move and `pending` add
 * up to the deal done, so a rule on what someone ends up with counts `receiving` and `leaving` and never counts a move
 * twice.
 */
export class Deal {
    /** `moves[at]` is the move being checked. */
    constructor(moves, at, dryRun) {
        this._leaving = new Map();
        this._receiving = new Map();
        this._moves = moves;
        this._at = at;
        this._dryRun = dryRun;
    }
    /** Only a check: nothing in this deal will move now, as when an offer is posted. `transfer` is not called. */
    get dryRun() {
        return this._dryRun;
    }
    /** The other moves the world does not hold yet: those after this one, or in a dry run all of them. */
    get pending() {
        this._pending ??= this._dryRun
            ? this._moves.filter((move, i) => i !== this._at)
            : this._moves.slice(this._at + 1);
        return this._pending;
    }
    /** The moves already made, which the world holds now. None in a dry run. */
    get done() {
        return this._dryRun ? [] : this._moves.slice(0, this._at);
    }
    /** What `holder` still hands away in this deal. */
    leaving(holder) {
        return cached(this._leaving, holder, () => this.pending.filter((move) => move.from === holder));
    }
    /** What `holder` still receives in this deal. */
    receiving(holder) {
        return cached(this._receiving, holder, () => this.pending.filter((move) => move.to === holder));
    }
}
function cached(map, key, make) {
    let value = map.get(key);
    if (value === undefined) {
        value = make();
        map.set(key, value);
    }
    return value;
}
/** Why `moves` could not happen as they stand, or nothing: each one checked against the world now, moving none. */
export function checkDeal(world, moves) {
    for (let i = 0; i < moves.length; i++) {
        const reason = world.transfers?.validateTransfer?.(moves[i], new Deal(moves, i, true));
        if (reason) {
            return reason;
        }
    }
    return undefined;
}
/**
 * `moves`, whole or not at all: each is checked and then made, so it is checked against the world the moves before
 * it left. A refusal or an error takes back every move made, last first; an error is thrown on after that.
 */
export function settleDeal(world, moves) {
    const undo = [];
    const rollBack = () => {
        for (const step of undo.reverse()) {
            step();
        }
    };
    try {
        for (let i = 0; i < moves.length; i++) {
            const reason = world.transfers?.validateTransfer?.(moves[i], new Deal(moves, i, false));
            if (reason) {
                rollBack();
                return { ok: false, reason };
            }
            undo.push(world.transfers.transfer(moves[i]));
        }
    }
    catch (err) {
        rollBack();
        throw err;
    }
    return { ok: true };
}
//# sourceMappingURL=deal.js.map