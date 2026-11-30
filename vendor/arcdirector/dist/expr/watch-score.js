import { DEFAULT_TRUE_SCORE, isTruthy } from './expr-types.js';
export function clampTrueScore(n) {
    if (n === undefined || !Number.isFinite(n) || n <= 0 || n > 1) {
        return DEFAULT_TRUE_SCORE;
    }
    return n;
}
export function watchScore(value, trueScore = DEFAULT_TRUE_SCORE) {
    const ts = clampTrueScore(trueScore);
    if (value.kind === 'absent') {
        return { score: 0 };
    }
    if (value.kind === 'bool' || value.kind === 'entity') {
        return { score: isTruthy(value) ? ts : 0 };
    }
    if (value.kind === 'number') {
        if (!Number.isFinite(value.value)) {
            return { score: 0, scold: 'typeError' };
        }
        if (value.value > 1) {
            return { score: 1, scold: 'rawOverOne' };
        }
        return { score: Math.min(1, Math.max(0, value.value)) };
    }
    return { score: 0, scold: 'typeError' };
}
//# sourceMappingURL=watch-score.js.map