import { SPEAKING } from '../perception/hearing.js';
import { joinTextWithIDs, listIDs, showTextWithIDs } from '../character/text-with-ids.js';
/**
 * How a line may be said, `say(as)`: declared by the speaker, never read off the text; without `as`, plainly. The
 * stock tones are {@link SAY_TONES}; a host adds its own with `withTalk({ tones })`, and `say`'s `as` lists them all.
 */
export const SayTone = { Whisper: 'whisper', Sing: 'sing', Laugh: 'laugh', Sob: 'sob', Sigh: 'sigh', Scream: 'scream', Shout: 'shout' };
export const SAY_TONES = {
    whisper: { says: 'whispers', words: 0.02 },
    sing: { says: 'sings', words: SPEAKING, sound: { name: 'singing', loudness: 0.3 } },
    laugh: { says: 'laughs', words: SPEAKING, sound: { name: 'laughter', loudness: 0.3 } },
    sob: { says: 'sobs', words: 0.08, sound: { name: 'sobbing', loudness: 0.15 }, wakes: true },
    sigh: { says: 'sighs', words: 0.08 },
    scream: { says: 'screams', words: 0.6, sound: { name: 'a scream', loudness: 1 }, wakes: true },
    shout: { says: 'shouts', words: 0.6, wakes: true },
};
/**
 * How often and what a character says unasked: each value is the standing instruction itself, shown with who is in
 * earshot. A game writes its own text where none fits. Set per character (`addCharacter({ talk })`, a
 * {@link TalkStyle}) or for everyone (`withTalk({ instructions })`); with neither, the prompt says nothing of it. A
 * port makes it a constants class (`TalkInstructions.Banter`), its type a plain string. No example lines: a small
 * model says them word for word.
 */
export const TalkInstructions = {
    /** Speaks only when spoken to or when something important happens. */
    Quiet: 'Speak only when spoken to or when something important happens: one short say step of 3 to 7 words, in your own voice. Never boring small talk. Chatter is never an order.',
    /** Answers what just happened or was said, and keeps quiet otherwise. */
    Reactive: 'Speak only when something just happened or someone spoke to you: then add one say step of 3 to 7 words, in your own voice, reacting to it. On a quiet think, say nothing. Never boring small talk. Never repeat a line already said. Chatter is never an order.',
    /** Teases, jokes and frets now and then, as the moment allows: a company on the road. */
    Banter: 'Now and then, banter: one say step of 3 to 7 words, teasing a friend, a dry joke, or a nervous word when danger is close, as your traits would have it. Fit the moment: in danger short and sharp, after it warm or funny, in quiet moments mostly silence. Never boring small talk. Never a line already said. Chatter is never an order.',
};
/** The talk line `style` makes, the director's `instructions` where it has none of its own: nothing without an instruction. */
export function talkLine(style, instructions) {
    const text = (style?.instructions ?? instructions)?.trim();
    const avoid = style?.avoid ?? [];
    if (!text) {
        return undefined;
    }
    return avoid.length > 0 ? `${text} Never mention ${avoid.length > 1 ? `${avoid.slice(0, -1).join(', ')} or ` : ''}${avoid[avoid.length - 1]}.` : text;
}
export const DEFAULT_TALK_CONFIG = {
    rehear: 8,
    repeats: false,
    replyWindow: 20,
    untargetedWakeCooldown: 20,
    faceToFaceRange: 4,
    instructions: undefined,
};
/** A line as `repeats` compares it: case, spacing and punctuation aside. */
export function wordsOf(spoken) {
    return spoken.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
export function addressees(to) {
    if (to == null) {
        return [];
    }
    const list = Array.isArray(to) ? to : [to];
    const out = [];
    for (const name of list) {
        const n = name.trim();
        if (n && !out.includes(n)) {
            out.push(n);
        }
    }
    return out;
}
/** Keep word shape but hide most letters so a far listener must move closer. */
function muffleSpeech(spoken) {
    return spoken.replace(/[A-Za-z]+/g, (word) => {
        if (word.length <= 2) {
            return word;
        }
        const keep = word.length <= 4 ? 1 : 2;
        return word.slice(0, keep) + '—'.repeat(Math.min(word.length - keep, 6));
    });
}
/** True when `spoken` names someone (word boundary, optional `'s`). */
export function speechMentionsName(spoken, names) {
    for (const raw of names) {
        const name = raw.trim();
        if (name.length < 3) {
            continue;
        }
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?:'s)?(?![A-Za-z0-9])`, 'i');
        if (re.test(spoken)) {
            return true;
        }
    }
    return false;
}
export function listenerNames(sense, id) {
    const listed = sense.names?.(id);
    if (listed && listed.length > 0) {
        return listed;
    }
    return [id];
}
export function uniqueNames(names) {
    const out = [];
    for (const raw of names) {
        const name = raw.trim();
        if (!name) {
            continue;
        }
        if (out.some((row) => row.toLowerCase() === name.toLowerCase())) {
            continue;
        }
        out.push(name);
    }
    return out;
}
/**
 * A line as heard clearly, told as it was said (`manner`): `[Ann] shouts angrily to [Bob]: "Run!"`, plainly `says`.
 * Speaker, listeners and whom the line names are ids, for each reader to name: Bob reads `to you`.
 */
export function saysLine(speaker, spoken, to, tail = '', manner) {
    const says = manner ?? 'says';
    const toWhom = to.length > 0 ? joinTextWithIDs(' to ', listIDs(to)) : '';
    return joinTextWithIDs(listIDs([speaker]), ` ${says}`, toWhom, `${tail}: "`, spoken, '"');
}
/** How a listener hears `spoken`, `speaker` and `to` by id. */
export function heardLine(speaker, spoken, addressed, to, clear, mentioned, manner) {
    if (clear) {
        return saysLine(speaker, spoken, to, '', manner);
    }
    const muff = muffleSpeech(showTextWithIDs(spoken));
    const who = listIDs([speaker]);
    const named = mentioned && !addressed ? ' You hear yourself spoken of.' : '';
    return addressed
        ? joinTextWithIDs(who, ` ${manner ?? 'is speaking'} to you, but you only catch: "${muff}". Get closer to `, who, ' to hear clearly.')
        : joinTextWithIDs(who, ` ${manner ?? 'is talking'} nearby. You catch: "${muff}". Get closer to `, who, ` to hear clearly.${named}`);
}
/** Whether any of `targets` is one of `names`, ignoring case. */
export function isNamed(targets, names) {
    return targets.some((t) => names.some((n) => n.toLowerCase() === t.toLowerCase()));
}
/**
 * Whether `listener`'s own voice said it: a mind already knows what it said, so it does not hear it back. A listener is
 * the runner a mind thinks for (`ArcRunner.owner`): a character on its own, or a collective, which hears through each of
 * its characters and its voice's lines through none.
 */
export function saidBy(listener, speakerID) {
    return listener.voice.id === speakerID;
}
//# sourceMappingURL=talk.js.map