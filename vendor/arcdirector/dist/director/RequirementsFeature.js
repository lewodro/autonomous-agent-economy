import { watchIsTrue } from '../arc/run.js';
import { argKind } from '../arc/stock-verbs.js';
import { namingText, parseTextWithIDs } from '../character/text-with-ids.js';
import { catalogEntities } from '../expr/eval.js';
import { needleMatch } from '../expr/expr-types.js';
import { internalsOf } from '../internals.js';
import { Feature } from './Feature.js';
/** A requirement's fields that are not args of its verb. */
const FIELDS = new Set(['verb', 'condition', 'reason']);
/** Requirements (`withRequirements`): a step whose {@link Requirement} is not met is refused before it starts. */
export class RequirementsFeature extends Feature {
    constructor() {
        super(...arguments);
        this._rules = [];
    }
    /** Replaces the rules in force. One naming a verb, or an arg of it, that there is none of throws. */
    set(rules) {
        for (const rule of rules) {
            const spec = this.director.verbs.get(rule.verb);
            const bad = spec ? Object.keys(rule).find((key) => !FIELDS.has(key) && !argKind(spec, key)) : rule.verb;
            if (bad !== undefined) {
                throw new Error(`a requirement on ${rule.verb}: no ${spec ? `arg ${bad}` : 'such verb'}`);
            }
        }
        this._rules = rules;
    }
    /** The first rule of the verb whose args all name what the step does, by id or tag, unmet: its reason in the doer's names. */
    refuses(call) {
        const rules = this._rules.filter((r) => r.verb === call.verb);
        const catalog = rules.length ? internalsOf(this.director).watches.catalog(call.character, call.ctx) : undefined;
        const named = (key, want) => call.args[key] === want
            || (!!catalog && catalogEntities(catalog).some((e) => e.id === call.args[key] && needleMatch(e, String(want))));
        const rule = rules.find((r) => Object.entries(r).every(([key, want]) => FIELDS.has(key) || named(key, want)) && !(catalog && watchIsTrue(r.condition, catalog)));
        const reason = rule && (rule.reason ?? `needs ${rule.condition}`);
        const world = this.director.world;
        return rule && { status: 'failed', verb: call.verb, reason: typeof reason === 'string' && world ? namingText(parseTextWithIDs(reason, (word) => (world.find(word) === undefined ? undefined : word))) : reason };
    }
}
export function withRequirements(rules) {
    this.configureFeature((RequirementsFeature), () => new RequirementsFeature());
    this.getFeature((RequirementsFeature)).set(rules);
    return this;
}
//# sourceMappingURL=RequirementsFeature.js.map