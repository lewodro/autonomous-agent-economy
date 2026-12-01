/**
 * Every trial `repeats` times, `parallel` at a time, tallied per skill and level. Repeats run round after round, so a
 * run stopped early still covers every case alike. A `quick` check climbs each skill's levels instead.
 */
export async function runBench(trials, { onTrial, parallel = 1, repeats = 1, warmUp, quick = false } = {}) {
    const t0 = performance.now();
    const rounds = quick ? 1 : Math.max(1, Math.round(repeats));
    // Skills listed in trial order, however the trials finish.
    const names = [...new Set(trials.map((t) => t.skill))];
    const total = quick ? names.length * 2 : trials.length * rounds;
    let failed = 0;
    let error;
    let ms = 0;
    const time = async (work) => {
        const start = performance.now();
        try {
            return await work;
        }
        finally {
            ms += performance.now() - start;
        }
    };
    await warmUp?.().catch(() => undefined);
    onTrial?.(0, total);
    const ran = [];
    const attempt = async (trial) => {
        let outcome = 'harmful';
        let score = 0;
        try {
            const ended = await trial.run(time);
            outcome = typeof ended === 'string' ? ended : ended.outcome;
            score = typeof ended === 'string' ? (ended === 'success' ? 1 : 0) : ended.score;
        }
        catch (err) {
            failed += 1;
            error = err instanceof Error ? err.message : String(err);
        }
        ran.push({ trial, outcome, score });
        onTrial?.(ran.length, total);
        return outcome;
    };
    // How far up each skill got in a quick check, 0 to 1.
    const climbed = new Map();
    const climb = async (skill) => {
        const at = (level) => trials.find((t) => t.skill === skill && t.level === level);
        const medium = at(2) ?? trials.find((t) => t.skill === skill);
        const passed = await attempt(medium) === 'success';
        const next = at(passed ? 3 : 1);
        const passedNext = next !== undefined && next !== medium && await attempt(next) === 'success';
        climbed.set(skill, ((passed ? 2 : 0) + (passedNext ? 1 : 0)) / 3);
    };
    const jobs = quick
        ? names.map((skill) => () => climb(skill))
        : Array.from({ length: rounds }, () => trials).flat().map((trial) => () => attempt(trial));
    let next = 0;
    const worker = async () => {
        while (next < jobs.length) {
            await jobs[next++]();
        }
    };
    const workers = Math.max(1, Math.min(parallel, jobs.length));
    await Promise.all(Array.from({ length: workers }, worker));
    const skills = Object.fromEntries(names.map((skill) => {
        const score = tally(ran.filter((r) => r.trial.skill === skill));
        return [skill, quick ? { ...score, mean: climbed.get(skill) ?? 0 } : score];
    }));
    const levels = { 1: tally([]), 2: tally([]), 3: tally([]) };
    for (const level of [1, 2, 3]) {
        levels[level] = tally(ran.filter((r) => r.trial.level === level));
    }
    const all = tally(ran);
    return {
        skills,
        levels,
        total: quick ? { ...all, mean: names.length > 0 ? names.reduce((sum, skill) => sum + skills[skill].mean, 0) / names.length : 0 } : all,
        repeats: rounds,
        msPerTrial: ran.length > 0 ? ms / ran.length : 0,
        wallMs: performance.now() - t0,
        parallel: workers,
        failed,
        ...error ? { error } : {},
    };
}
/**
 * `ran` tallied. The standard error comes from how much each case's own outcome varied over its repeats: the noise
 * between runs of one model, not the spread between easy and hard cases, which every run shares.
 */
function tally(ran) {
    const right = ran.filter((r) => r.outcome === 'success').length;
    const harmful = ran.filter((r) => r.outcome === 'harmful').length;
    const total = ran.length;
    const byCase = new Map();
    for (const { trial, score } of ran) {
        byCase.set(trial.name, [...byCase.get(trial.name) ?? [], score]);
    }
    const runs = [...byCase.values()];
    // The variance of a mean of case means: each case's sample variance over its own runs, averaged in.
    const se = runs.length > 0 && runs.every((xs) => xs.length > 1)
        ? Math.sqrt(runs.reduce((sum, xs) => sum + variance(xs) / xs.length, 0)) / runs.length
        : undefined;
    const mean = total > 0 ? ran.reduce((sum, r) => sum + r.score, 0) / total : 0;
    return { right, harmful, total, mean, ...se === undefined ? {} : { se } };
}
/** Sample variance (n − 1). */
function variance(xs) {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return xs.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (xs.length - 1);
}
//# sourceMappingURL=bench-score.js.map