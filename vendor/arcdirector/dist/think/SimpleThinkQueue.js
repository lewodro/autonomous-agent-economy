import { MindScheduler } from './scheduler.js';
/** First come, first served. Watches still wake; they do not jump the line. */
export class SimpleThinkQueue extends MindScheduler {
    rankScore(mindID, raw) {
        return -(this.minds.get(mindID)?.seq ?? 0);
    }
    insert(row) {
        if (this.rows.some((r) => r.mindID === row.mindID)) {
            return;
        }
        const mind = this.ensure(row.mindID);
        mind.seq = this.nextSeq;
        this.nextSeq += 1;
        this.rows.push(row);
    }
    prune() {
        const first = new Map();
        for (const row of this.rows) {
            if (!first.has(row.mindID)) {
                first.set(row.mindID, row);
            }
        }
        this.rows = [...first.values()];
    }
    order() {
        this.rows.sort((a, b) => {
            const sa = this.minds.get(a.mindID)?.seq ?? 0;
            const sb = this.minds.get(b.mindID)?.seq ?? 0;
            return sa - sb;
        });
    }
}
//# sourceMappingURL=SimpleThinkQueue.js.map