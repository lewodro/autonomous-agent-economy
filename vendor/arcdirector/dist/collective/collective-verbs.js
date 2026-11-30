import { Channel } from '../arc/Channel.js';
export const STOCK_FORMATION_VERBS = ['spread', 'circle', 'hold_line'];
export const STOCK_COLLECTIVE_VERBS = [
    'command',
    'tag',
    'untag',
    ...STOCK_FORMATION_VERBS,
];
export const STOCK_COLLECTIVE_VERB_DEFS = {
    command: { args: { who: 'expr', arc: 'arc', group: 'string?', append: 'bool?' }, help: 'assigns a sticky program to matching units, never the commander; two or more: name them, group=Name', channel: Channel.None },
    tag: { args: { who: 'expr', name: 'string' }, help: 'assigns only', channel: Channel.None },
    untag: { args: { who: 'expr', name: 'string' }, help: 'assigns only', channel: Channel.None },
    spread: { args: { around: 'id?', paces: 'number?' } },
    circle: { args: { around: 'id?', paces: 'number?' } },
    hold_line: { args: { at: 'id?', facing: 'id?', paces: 'number?' }, seen: 'holding the line' },
};
export function isFormationVerb(name) {
    return STOCK_FORMATION_VERBS.includes(name);
}
//# sourceMappingURL=collective-verbs.js.map