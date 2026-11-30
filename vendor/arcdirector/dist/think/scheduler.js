import { arcSteps } from '../arc/arc-types.js';
import { evaluate } from '../expr/eval.js';
import { clampTrueScore, watchScore } from '../expr/watch-score.js';
import { DEFAULT_EPSILON, DEFAULT_TRUE_SCORE, } from '../expr/expr-types.js';
/** A watch with no name, in a few words for a log. */
function shortExpr(expr) {
    return expr.length > 40 ? `${expr.slice(0, 39)}…` : expr;
}
/** Below every other reason; the director scales it by how little impact the mind's program has. */
const RETHINK_SCORE = 0.001;
const MAJOR_SCORE = 1;
/** Below a major event, so a scene's opening thinks queue behind anything that already happened. */
const START_SCORE = 0.5;
/** The least a failed Arc's think scores, however little ran: as a scene's opening think, well above the queue's epsilon. */
export const FAILED_ARC_SCORE = 0.5;
export class MindScheduler {
    constructor(opts = {}) {
        this.processClock = 0;
        this.rows = [];
        this.minds = new Map();
        this.inflight = new Map();
        this.executing = new Map();
        this.nextSeq = 1;
        this.trueScore = clampTrueScore(opts.trueScore ?? DEFAULT_TRUE_SCORE);
        this.epsilon = opts.epsilon ?? DEFAULT_EPSILON;
        this.processInterval = opts.processInterval ?? 1;
        this.rethinkInterval = opts.rethinkInterval ?? 3;
        this.mayThink = opts.mayThink;
    }
    get inFlight() {
        return this.inflight.size;
    }
    isThinking(mindID) {
        return this.inflight.has(mindID);
    }
    hasPending(mindID, except) {
        return this.rows.some((row) => row.mindID === mindID && row.reason !== except);
    }
    hasThought(mindID) {
        return this.minds.get(mindID)?.thoughtOnce === true;
    }
    arcOf(mindID) {
        return this.executing.get(mindID) ?? null;
    }
    beginThink(mindID) {
        this.ensure(mindID);
        this.clearOnce(mindID);
        this.rows = this.rows.filter((r) => r.mindID !== mindID);
        const ac = new AbortController();
        this.inflight.set(mindID, ac);
        return ac.signal;
    }
    endThink(mindID, signal) {
        const ac = this.inflight.get(mindID);
        if (signal && ac && ac.signal !== signal) {
            return;
        }
        this.inflight.delete(mindID);
    }
    abortThink(mindID) {
        this.inflight.get(mindID)?.abort();
    }
    beginArc(mindID, arc) {
        this.ensure(mindID);
        this.executing.set(mindID, arc);
    }
    endArc(mindID) {
        this.executing.delete(mindID);
    }
    allowThink(row) {
        const arc = this.arcOf(row.mindID);
        const ctx = {
            mindID: row.mindID,
            reason: row.reason,
            score: row.score,
            rankedScore: this.rankScore(row.mindID, row.score),
            arc,
            verbs: arc ? arcSteps(arc).map((step) => step.verb) : [],
        };
        if (this.mayThink) {
            return this.mayThink(ctx);
        }
        return true;
    }
    ensure(mindID, opts) {
        let m = this.minds.get(mindID);
        if (!m) {
            m = {
                watches: {},
                rethinks: opts?.rethinks ?? true,
                skipMajor: opts?.skipMajor ?? false,
                sinceRethink: 0,
                lastMax: 0,
                thoughtOnce: false,
                sinceThought: Number.POSITIVE_INFINITY,
                aiOn: true,
                seq: 0,
            };
            this.minds.set(mindID, m);
            // Rethinking on the timer or not, a new mind thinks once: one that waits for events would otherwise idle until one.
            if (!opts?.skipStart) {
                this.insert({ mindID, score: START_SCORE, reason: 'start', why: 'start' });
            }
        }
        if (opts?.rethinks !== undefined) {
            m.rethinks = opts.rethinks;
        }
        if (opts?.skipMajor !== undefined) {
            m.skipMajor = opts.skipMajor;
        }
        return m;
    }
    setWatches(mindID, watches) {
        this.ensure(mindID).watches = { ...watches };
    }
    armOnce(mindID, expr) {
        const text = expr.replace(/\s+/g, ' ').trim();
        if (!text) {
            return;
        }
        this.ensure(mindID).once = text;
    }
    clearOnce(mindID) {
        const mind = this.minds.get(mindID);
        if (mind) {
            mind.once = undefined;
        }
    }
    setAiOn(mindID, on) {
        const mind = this.ensure(mindID);
        mind.aiOn = on;
        if (!on) {
            mind.once = undefined;
            this.rows = this.rows.filter((r) => r.mindID !== mindID);
            this.abortThink(mindID);
        }
    }
    lastMax(mindID) {
        return this.minds.get(mindID)?.lastMax ?? 0;
    }
    scold(mindID) {
        return this.minds.get(mindID)?.scold;
    }
    rethinkSeconds(mindID) {
        return this.minds.get(mindID)?.rethinks === false ? null : this.rethinkInterval;
    }
    scoreWatches(mindID, catalog) {
        const mind = this.ensure(mindID);
        let max = 0;
        let top;
        let scold;
        const watches = Object.entries(mind.watches).map(([name, expr]) => ({ expr, why: `watch ${name || shortExpr(expr)}` }));
        // A wait's until wakes it as a watch does; it has no name.
        const exprs = mind.once ? [...watches, { expr: mind.once, why: `until ${shortExpr(mind.once)}` }] : watches;
        const catalogs = Array.isArray(catalog) ? catalog : [catalog];
        for (const cat of catalogs) {
            for (const { expr, why } of exprs) {
                const r = evaluate(expr, cat);
                if (r.error) {
                    scold = r.error.reason;
                }
                const s = watchScore(r.error ? { kind: 'absent' } : r.value, this.trueScore);
                if (s.scold) {
                    scold = s.scold;
                }
                if (s.score > max) {
                    max = s.score;
                    top = why;
                }
            }
        }
        mind.lastMax = max;
        mind.topWatch = top;
        mind.scold = scold;
        return max;
    }
    sampleWatches(mindID, catalog) {
        const mind = this.ensure(mindID);
        if (!mind.aiOn) {
            return;
        }
        const max = this.scoreWatches(mindID, catalog);
        if (max > this.epsilon) {
            this.insert({ mindID, score: max, reason: 'watch', why: mind.topWatch ?? 'watch' });
        }
    }
    enqueueMajor(mindID, force = false, event) {
        const mind = this.ensure(mindID);
        if (!mind.aiOn || (mind.skipMajor && !force)) {
            return;
        }
        const why = event ? event.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase() : 'major event';
        this.insert({ mindID, score: MAJOR_SCORE, reason: 'major', why });
    }
    enqueueArcEnd(mindID, why, score) {
        if (this.ensure(mindID).aiOn) {
            this.insert({ mindID, score, reason: 'arc', why });
        }
    }
    noteResult(mindID) {
        const mind = this.ensure(mindID);
        mind.thoughtOnce = true;
        mind.sinceRethink = 0;
        mind.sinceThought = 0;
    }
    tick(dt, catalogs) {
        if (dt > 0) {
            this.processClock += dt;
            for (const [id, mind] of this.minds) {
                if (!mind.aiOn) {
                    continue;
                }
                if (Number.isFinite(mind.sinceThought)) {
                    mind.sinceThought += dt;
                }
                if (!mind.rethinks) {
                    continue;
                }
                mind.sinceRethink += dt;
                if (mind.sinceRethink >= this.rethinkInterval) {
                    this.insert({ mindID: id, score: RETHINK_SCORE, reason: 'rethink', why: 'rethink' });
                    mind.sinceRethink = 0;
                }
            }
        }
        if (catalogs) {
            for (const [id, mind] of this.minds) {
                if (!mind.aiOn) {
                    continue;
                }
                if (Object.keys(mind.watches).length === 0 && !mind.once) {
                    mind.lastMax = 0;
                    mind.scold = undefined;
                    continue;
                }
                const cat = catalogs.get(id);
                if (cat) {
                    this.sampleWatches(id, cat);
                }
            }
        }
        if (this.processClock < this.processInterval) {
            return [];
        }
        this.processClock = 0;
        this.prune();
        this.order();
        const picked = [];
        const leftover = [];
        for (const row of this.rows) {
            if (this.inflight.has(row.mindID) || !this.allowThink(row)) {
                leftover.push(row);
                continue;
            }
            picked.push(row);
        }
        this.rows = leftover;
        return picked;
    }
    drop(mindID) {
        this.abortThink(mindID);
        this.rows = this.rows.filter((r) => r.mindID !== mindID);
    }
    insert(row) {
        this.rows.push(row);
    }
}
//# sourceMappingURL=scheduler.js.map