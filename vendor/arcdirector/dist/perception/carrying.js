import { Feature } from '../director/Feature.js';
const ALL = 'Nothing else: what is not listed, you do not have.';
/**
 * Ends by saying the list is all there is, so a mind does not carry what its role says it often has.
 * `currency` (the `currency` setting, `withMind`) counts the purse.
 */
export function formatInventory(bag = {}, currency) {
    const lines = [];
    if (bag.worn) {
        for (const [slot, label] of Object.entries(bag.worn)) {
            if (label) {
                lines.push(`${slot}: ${label}`);
            }
        }
    }
    if (bag.purse !== undefined) {
        lines.push(currency ? `Purse: ${bag.purse} ${currency}` : `Purse: ${bag.purse}`);
    }
    if (bag.pockets && bag.pockets.length > 0) {
        lines.push(`Pockets: ${bag.pockets.join(', ')}`);
    }
    if (bag.pack) {
        lines.push(`Backpack ${bag.pack.name}: ${bag.pack.items.join(', ')}`);
    }
    if (lines.length === 0) {
        return 'You carry nothing.';
    }
    return [...lines, ALL].join('\n');
}
/** What characters wear and carry: the host's `look` from a character's context, shown to its mind as the `carrying` sense. */
export class InventoryFeature extends Feature {
    constructor(_look) {
        super();
        this._look = _look;
    }
    /** Look with `look` from now on. */
    configure(look) {
        this._look = look;
        return this;
    }
    install() {
        // A collective with no commander carries nothing of its own: its units do.
        this.director.withSenses((s) => s.add('carrying', (ctx) => (ctx === undefined ? undefined : formatInventory(this.inventoryOf(ctx), this.director.mindDefaults.currency))));
    }
    /** What the character whose context is `ctx` wears and carries. */
    inventoryOf(ctx) {
        return this._look(ctx);
    }
    /** Everything the character whose context is `ctx` wears and carries, its purse aside. */
    carried(ctx) {
        const bag = this.inventoryOf(ctx);
        return [...bag.pockets ?? [], ...bag.pack?.items ?? [], ...Object.values(bag.worn ?? {})];
    }
}
export function withInventory(look) {
    return this.configureFeature((InventoryFeature), () => new InventoryFeature(look), (inventory) => inventory.configure(look));
}
//# sourceMappingURL=carrying.js.map