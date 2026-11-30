/** A tag a collective's `tag` verb puts on its characters: `DawnParty:Point`. It goes when they leave. */
export function squadTag(collectiveID, short) {
    return `${collectiveID}:${short.trim()}`;
}
export function shortTag(collectiveID, stored) {
    const prefix = `${collectiveID}:`;
    return stored.startsWith(prefix) ? stored.slice(prefix.length) : stored;
}
export function isSquadTag(collectiveID, stored) {
    return stored.startsWith(`${collectiveID}:`);
}
/** `stored` tags as the collective names them: its own shortened, each once (`Loaf` and `MarketplaceHive:Loaf` are one). */
export function shortTags(collectiveID, stored) {
    return [...new Set(stored.map((t) => shortTag(collectiveID, t)).filter((t) => t.length > 0))];
}
//# sourceMappingURL=tags.js.map