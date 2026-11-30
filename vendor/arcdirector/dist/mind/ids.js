import { mapArgs } from '../arc/arc-types.js';
import { lex } from '../expr/lex.js';
import { lawGroup } from '../arc/laws.js';
/**
 * The ids behind the names `book` gave, in words its mind wrote ({@link NameBook.read}); behind its vague labels too,
 * unless `vague` is off (what a mind knows, not what it acts on).
 */
export function idsOf(book, vague = true) {
    return (word) => (vague ? book.read(word) : book.resolve(word, false));
}
/**
 * `book`'s names for ids, as code shows them to its mind ({@link NameBook.inCode}); without vague labels unless `vague`
 * is on. An id it never named stays as it is.
 */
export function namesOf(book, vague = true) {
    return (word) => (vague ? book.inCode(word) : book.peek(word, false) ?? word);
}
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/**
 * `expr` with each identifier and string literal that `map` knows rewritten. Member names (`me.hp`) stay.
 * A word that is no identifier is written as a string literal. Text that does not lex is left alone.
 */
export function mapExpr(expr, map) {
    let toks;
    try {
        toks = lex(expr);
    }
    catch {
        return expr;
    }
    let out = '';
    let at = 0;
    toks.forEach((tok, n) => {
        const member = toks[n - 1]?.kind === 'dot' || toks[n - 1]?.kind === 'qdot';
        const word = tok.kind === 'str' || (tok.kind === 'ident' && !member) ? map(tok.raw) : tok.raw;
        if (word === tok.raw) {
            return;
        }
        const quote = tok.kind === 'str' ? expr[tok.i] : '"';
        const written = tok.kind === 'ident' && IDENT.test(word)
            ? word
            : quote + word.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`) + quote;
        out += expr.slice(at, tok.i) + written;
        at = tok.end ?? tok.i + tok.raw.length;
    });
    return out + expr.slice(at);
}
/** `arc` with every character it names rewritten by `map`, read by each verb's arg kinds. Prose is never touched. */
export function mapArc(arc, verbs, map) {
    return mapArgs(arc, verbs, (text, kind) => mapArg(kind, text, map));
}
function mapArg(kind, value, map) {
    if (kind === 'id') {
        // A model copies the stars of the prompt's `*starred*` names: `*SealedDoor*` is SealedDoor.
        const word = value.trim().replace(/^\*+([^*]+)\*+$/, '$1');
        const whole = map(word);
        return whole !== word || word !== value.trim() ? whole : mapExpr(value, map);
    }
    if (kind === 'watch' || kind === 'expr') {
        return mapExpr(value, map);
    }
    if (kind === 'law') {
        return mapLawName(value, map);
    }
    return value;
}
/** A member's law is `Tom.flee`: its group, before the last `.`, is that member. */
export function mapLawName(name, map) {
    const group = lawGroup(name);
    return group ? map(group) + name.slice(group.length) : name;
}
//# sourceMappingURL=ids.js.map