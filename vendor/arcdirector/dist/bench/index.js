/**
 * The ArcDirector benches: how well a model writes arcs that reach their goals, and how well a System One decides.
 * They play scenes from the simulator `arc-director/testing` exports; this entry adds only the benches.
 */
export { runBench } from './bench-score.js';
export { everydayMemories } from './memories.js';
export { benchSystemOne, DECISION_BENCH, DECISION_BENCH_VERSION } from './decision.js';
export { baselineArc, BASELINES, benchArcs, playArcCase, ARC_BENCH_VERSION } from './arc.js';
export { ARC_BENCH } from './cases.js';
//# sourceMappingURL=index.js.map