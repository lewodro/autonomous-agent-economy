import { callEach } from '../director/director-types.js';
import { Feature } from '../director/Feature.js';
/**
 * Goals reached: each goal whose `until` is met, asked as often as minds' watches are sampled (a view per character is not
 * cheap), and each a mind finishes by its own word. Every director has it; `withGoals({ onReached })` listens.
 */
export class GoalsFeature extends Feature {
    constructor() {
        super(...arguments);
        this._onReached = [];
        this.order = 80;
    }
    configure({ onReached }) {
        if (onReached) {
            this._onReached.push(onReached);
        }
        return this;
    }
    goalReached(mind, goal) {
        callEach('onReached', this._onReached, [mind.id, goal], (entry) => this.director.log(entry));
    }
    beforeThinks({ think }) {
        if (!think) {
            return;
        }
        for (const mind of this.director.minds()) {
            for (const goal of mind.persona.goals.filter((g) => g.until && this.met(mind.thinkThread(), g.until))) {
                mind.finishGoal(goal);
            }
        }
    }
    /** Whether `until` is met for character `id`, as it sees the world. One without a context yet is not asked. */
    met(id, until) {
        if (typeof until === 'string') {
            return this.director.isMet(id, until);
        }
        const ctx = this.director.contextOf(id);
        return ctx !== undefined && until(ctx);
    }
}
export function withGoals(options) {
    return this.configureFeature((GoalsFeature), () => new GoalsFeature(), (goals) => goals.configure(options));
}
//# sourceMappingURL=GoalsFeature.js.map