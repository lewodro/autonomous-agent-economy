/** `Loaf` and `loaf` are one item. */
function key(name) {
    return name.toLowerCase();
}
/** How many of `name` a bundle holds. */
export function countOf(bundle, name) {
    let n = 0;
    for (const [item, count] of Object.entries(bundle)) {
        if (count > 0 && key(item) === key(name)) {
            n += count;
        }
    }
    return n;
}
/** Whether a bundle holds nothing. */
export function isEmpty(bundle) {
    return !Object.values(bundle).some((count) => count > 0);
}
/** Whether `have` holds at least everything in `need`. */
export function covers(have, need) {
    return Object.keys(need).every((name) => countOf(have, name) >= countOf(need, name));
}
export function times(bundle, n) {
    const out = {};
    for (const [name, count] of Object.entries(bundle)) {
        if (count > 0) {
            out[name] = count * n;
        }
    }
    return out;
}
/**
 * `5 gold`, `1 Loaf`, `3 Egg + 2 Milk`, or `nothing`; zero counts are left out. The count is always written, so a later
 * recall can tell one from many.
 */
export function bundleText(bundle) {
    const parts = Object.entries(bundle).filter(([, count]) => count > 0).map(([name, count]) => `${count} ${name}`);
    return parts.join(' + ') || 'nothing';
}
/** `1 Loaf for 5 gold`: what an offer gives, for what it gets. */
export function offerText(offer) {
    return `${bundleText(offer.give)} for ${bundleText(offer.get)}`;
}
/** How many lots of `offer` a taker who gives `give` for `get` takes: the fewest that cover `get`, if `give` pays for them; else 0. */
export function lots(offer, give, get) {
    let n = 1;
    for (const name of Object.keys(get)) {
        const want = countOf(get, name);
        if (want <= 0) {
            continue;
        }
        const each = countOf(offer.give, name);
        if (each <= 0) {
            return 0;
        }
        n = Math.max(n, Math.ceil(want / each));
    }
    if (offer.to !== undefined && n > 1) {
        return 0;
    }
    return covers(give, times(offer.get, n)) ? n : 0;
}
/** Same goods on each side, whatever the counts: a new standing offer of them reprices the old one. */
export function sameGoods(a, b) {
    const goods = (bundle) => Object.keys(bundle).filter((name) => bundle[name] > 0).map(key).sort().join(',');
    return goods(a.give) === goods(b.give) && goods(a.get) === goods(b.get);
}
//# sourceMappingURL=offers.js.map