import { thinkRecencyScale } from './think-score.js';
import { SimpleThinkQueue } from './SimpleThinkQueue.js';
import { MindScheduler } from './scheduler.js';
/** Highest watch / arc score first, then recency. */
export class PriorityThinkQueue extends MindScheduler {
    rankScore(mindID, raw) {
        return raw * this.recencyScale(mindID);
    }
    recencyScale(mindID) {
        const mind = this.minds.get(mindID);
        if (!mind?.thoughtOnce) {
            return 1;
        }
        return thinkRecencyScale(mind.sinceThought, this.rethinkInterval, this.trueScore);
    }
    prune() {
        const best = new Map();
        for (const row of this.rows) {
            const prev = best.get(row.mindID);
            if (!prev || row.score > prev.score) {
                best.set(row.mindID, row);
            }
        }
        this.rows = [...best.values()];
    }
    order() {
        this.rows.sort((a, b) => this.rankScore(b.mindID, b.score) - this.rankScore(a.mindID, a.score));
    }
}
export function withPriorityThinkQueue(opts) {
    return this.withQueue(new PriorityThinkQueue(opts));
}
export function withSimpleThinkQueue(opts) {
    return this.withQueue(new SimpleThinkQueue(opts));
}
export { thinkRecencyScale } from './think-score.js';
export { SimpleThinkQueue } from './SimpleThinkQueue.js';
//# sourceMappingURL=queue.js.map