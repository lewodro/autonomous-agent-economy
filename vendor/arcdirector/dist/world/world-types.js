/**
 * What `getClarity` is asked about: the library asks `Medium.Light` (sight) and `Medium.Sound` (hearing). A game asks
 * its own for its own verbs (`'smell'`), and its `getClarity` answers them too.
 */
export const Medium = { Light: 'light', Sound: 'sound' };
/**
 * Tags that mean the same to every part of the library, in every sight row. A host adds any others it likes; these it
 * should not use for anything else.
 */
export const RESERVED_TAGS = {
    /** Carried and picked up. */
    item: 'item',
    /** Fixed in place: what other things are placed relative to. */
    landmark: 'landmark',
    /** Someone who acts: listed first in sight, and never what other things are placed relative to. */
    character: 'character',
};
//# sourceMappingURL=world-types.js.map