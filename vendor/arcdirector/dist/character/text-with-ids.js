const VOICE = 'voice:';
/**
 * The id a heard voice goes by in text: its own, so each reader tells it apart from the one it is of until it sees them
 * speak ({@link NameBook.hear}). A host never gets it: segments give the person's id.
 */
export function voiceOf(id) {
    return VOICE + id;
}
/** Whom an id is of: the person a voice is ({@link voiceOf}); any other id itself. */
export function personOf(id) {
    return id.startsWith(VOICE) ? id.slice(VOICE.length) : id;
}
/** The piece `text` naming `id`: a voice's, by its person ({@link TextSegment}). */
export function idSegment(text, id) {
    const person = personOf(id);
    return person === id ? { text, id } : { text, id: person, voice: true };
}
/** `text` written out, each id it names as `name` calls it (the id itself by default). */
export function showNamingText(text, name = (id) => id) {
    return typeof text === 'string' ? text : text(name);
}
/** `text` as {@link NamingText}, where the library hands its own text out as a host's (a saved reason, an event). */
export function namingText(text) {
    return (name) => showTextWithIDs(text, name);
}
/** Saved text read back: a string names no one, an array of strings is TextWithIDs. */
export function readTextWithIDs(json) {
    return Array.isArray(json) ? json.map(String) : [typeof json === 'string' ? json : ''];
}
/** `pieces` in order: a string is plain text, an array is TextWithIDs spliced in. Adjacent text is merged. */
export function joinTextWithIDs(...pieces) {
    const out = [''];
    for (const piece of pieces) {
        const parts = typeof piece === 'string' ? [piece] : piece;
        parts.forEach((part, i) => {
            if (i % 2 === 1) {
                out.push(part, '');
            }
            else {
                out[out.length - 1] += part;
            }
        });
    }
    return out;
}
/** `ids` as TextWithIDs, between `separator`s: `Ann, Bo`. */
export function listIDs(ids, separator = ', ') {
    return joinTextWithIDs(...ids.flatMap((id, i) => [i > 0 ? separator : '', ['', id, '']]));
}
/** A host's text as TextWithIDs: each id its function names, by the name it is handed, becomes an id. */
export function namedText(text) {
    if (typeof text === 'string') {
        return [text];
    }
    const ids = [];
    return text((id) => `\u0000${ids.push(id) - 1}\u0000`).split('\u0000').map((part, i) => (i % 2 === 1 ? ids[Number(part)] : part));
}
/** The ids `text` names, in order. */
export function idsIn(text) {
    return text.filter((part, i) => i % 2 === 1);
}
/** `text` with each id written as `name` calls it; `start` says whether nothing comes before it. */
export function showTextWithIDs(text, name = (id) => id) {
    let out = '';
    text.forEach((part, i) => {
        out += i % 2 === 1 ? name(part, out.trim() === '') : part;
    });
    return out;
}
/** `text` in pieces for a host, each id's piece written by `name`; `start` says whether nothing comes before it. */
export function textSegments(text, name) {
    let before = '';
    return text.flatMap((part, i) => {
        const piece = i % 2 === 1 ? name(part, before.trim() === '') : part;
        before += piece;
        return i % 2 === 1 ? [idSegment(piece, part)] : part ? [{ text: part }] : [];
    });
}
/** `text` as TextWithIDs: each word `idOf` knows (a name a mind gave) becomes its id; every other word stays text. */
export function parseTextWithIDs(text, idOf) {
    return joinTextWithIDs(...text.split(/([A-Za-z_][A-Za-z0-9_]*)/).map((part, i) => {
        const id = i % 2 === 1 ? idOf(part) : undefined;
        return id === undefined ? part : ['', id, ''];
    }));
}
/**
 * A PascalCase name as a screen shows it: words split apart (`OldBram` is `Old Bram`, `FigureA` is `Figure A`), in
 * title case for a character, in sentence case for anything else (`cottage bookshelf`, `book A`). A word in capitals
 * (a label's letters) keeps them. `character` unknown: only split.
 */
export function displayName(name, character) {
    const words = name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])|([a-z])([0-9])|([A-Z])([A-Z][a-z])/g, (hit, ...g) => `${g[0] ?? g[2] ?? g[4]} ${g[1] ?? g[3] ?? g[5]}`).split(' ');
    if (character === undefined) {
        return words.join(' ');
    }
    return words.map((word) => (/^[A-Z]+$/.test(word) ? word : character ? word.charAt(0).toUpperCase() + word.slice(1) : word.toLowerCase())).join(' ');
}
//# sourceMappingURL=text-with-ids.js.map