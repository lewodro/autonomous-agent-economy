import { seeded } from '../random.js';
const ITERATIONS = 2000;
const TOP = 3;
/** Moves a line shows after its candidate, at most. */
const LINE_PLIES = 3;
/** The least visits a move in a line needs, as a share of its candidate's: below it the search is guessing. */
const LINE_SHARE = 0.1;
const LINE_VISITS = 4;
/** How close a second reply's win share must be to the first's to be named. */
const ALSO_GAP = 0.05;
const SOLO = 'you';
/** Win share of `node` for whoever moved into it from `parent`. */
function winFor(node, mover, root) {
    const q = node.value / node.visits;
    return mover === root ? q : 1 - q;
}
/**
 * The best moves from `root`, by Monte Carlo tree search: each candidate with its win share and the line it expects
 * after it, cut where the search saw too little to say.
 */
export function search(root, spec) {
    const who = (state) => spec.toMove?.(state) ?? SOLO;
    const player = who(root);
    // The same moves played out each search, so a result can be made again.
    const random = seeded(1);
    const top = { state: root, move: '', mover: player, visits: 0, value: 0 };
    const evaluate = (state) => {
        let at = state;
        for (let i = 0; i < (spec.playout ?? 0); i++) {
            const moves = spec.moves(at);
            if (moves.length === 0) {
                break;
            }
            at = moves[Math.floor(random() * moves.length)].next;
        }
        const score = Math.max(-1, Math.min(1, spec.score(at, player)));
        return (score + 1) / 2;
    };
    const deadline = spec.ms === undefined ? Infinity : Date.now() + spec.ms;
    const iterations = spec.iterations ?? ITERATIONS;
    for (let i = 0; i < iterations && (i % 64 !== 0 || Date.now() < deadline); i++) {
        const path = [top];
        let node = top;
        while (node.children && node.children.length > 0) {
            const parent = node;
            const fresh = parent.children.find((child) => child.visits === 0);
            node = fresh ?? parent.children.reduce((best, child) => {
                const ucb = (c) => winFor(c, parent.mover, player) + Math.SQRT2 * Math.sqrt(Math.log(parent.visits) / c.visits);
                return ucb(child) > ucb(best) ? child : best;
            });
            path.push(node);
            if (fresh) {
                break;
            }
        }
        if (!node.children && node.visits > 0 || node === top && !node.children) {
            node.children = spec.moves(node.state).map((m) => ({ state: m.next, move: m.name, mover: who(m.next), visits: 0, value: 0 }));
        }
        const value = evaluate(node.state);
        for (const step of path) {
            step.visits += 1;
            step.value += value;
        }
    }
    const opponent = spec.toMove !== undefined;
    const ranked = (top.children ?? []).filter((c) => c.visits > 0).sort((a, b) => b.visits - a.visits || b.value / b.visits - a.value / a.visits);
    return {
        opponent,
        candidates: ranked.slice(0, spec.top ?? TOP).map((first) => {
            const least = Math.max(LINE_VISITS, Math.ceil(first.visits * LINE_SHARE));
            const line = [];
            let also;
            let at = first;
            while (line.length < LINE_PLIES && at.children) {
                const replies = at.children.filter((c) => c.visits >= least).sort((a, b) => b.visits - a.visits);
                if (replies.length === 0) {
                    break;
                }
                if (line.length === 0 && replies[1] && Math.abs(winFor(replies[0], at.mover, player) - winFor(replies[1], at.mover, player)) <= ALSO_GAP) {
                    also = replies[1].move;
                }
                line.push({ move: replies[0].move, ...opponent ? { by: at.mover === player ? 'you' : 'they' } : {} });
                at = replies[0];
            }
            return { move: first.move, win: first.value / first.visits, visits: first.visits, line, ...also ? { also } : {} };
        }),
    };
}
/** `result` as the model reads it: one line a candidate, best first. */
export function searchText(result) {
    if (result.candidates.length === 0) {
        return 'No moves from here.';
    }
    const label = result.opponent ? 'win' : 'score';
    return result.candidates.map((c, i) => {
        // The near-equal reply goes by the first one it could replace.
        const then = c.line.map((m, j) => `${m.by ? `${m.by} ${m.move}` : m.move}${j === 0 && c.also ? ` (or ${c.also})` : ''}`).join(', ');
        return `${i + 1}. ${c.move}: ${label} ${Math.round(c.win * 100)}%${then ? `. Then ${then}` : ''}.`;
    }).join('\n');
}
/** `spec` as a mind tool: no args; the answer is the best moves from where the caller stands. */
export function searchTool(spec) {
    return {
        description: `${spec.help} Answers with the best moves from where you stand, how likely each is to win, and what is expected after it.`,
        parameters: { type: 'object', properties: {} },
        handler: (ctx) => searchText(search(spec.state(ctx), spec)),
    };
}
//# sourceMappingURL=search.js.map