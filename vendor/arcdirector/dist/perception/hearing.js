import { distance } from '../world/vec.js';
import { Bearing } from './perception-types.js';
import { bearingPhrase, bearingText, DEFAULT_SIGHT, formatMeasure, quantizeDistance } from './sight.js';
export const DEFAULT_HEARING = { max: 40, falloff: 2 };
/** How loud a sound must be at a listener to be heard at all. */
export const AUDIBLE = 0.05;
/** From here it ends in `!`, and wakes the mind. */
export const LOUD = 0.5;
/** From here it is heard `LOUDLY`: close to its source. */
const LOUDLY = 0.85;
/** How loud a line said plainly is: heard 16 paces off by the default curve, its words made out to 8. */
export const SPEAKING = 0.16;
/** From here a line's words are made out, in silence; under it, or through anything, it is muffled. */
export const WORDS = 0.2;
/**
 * How clearly the default curve carries a sound `at` that far: past 1 near its source (a sound is louder close up than
 * its loudness, which is what it is heard at as far as a sound of loudness 1 carries to `max`), none past `max`.
 */
export function clarityAt(at, { max, falloff } = DEFAULT_HEARING) {
    return at > max ? 0 : (max * AUDIBLE ** (1 / falloff) / Math.max(at, 1e-6)) ** falloff;
}
/** How loud `sound` still is `since` seconds after it was made: its fade over its seconds. */
export function loudnessAfter(sound, since) {
    const { seconds = 0, fade = 0 } = sound;
    if (seconds <= 0 || fade <= 0) {
        return sound.loudness;
    }
    return sound.loudness * Math.max(0, 1 - since / seconds) ** fade;
}
/** How far a sound of `loudness` is heard by the default curve: where it drops to {@link AUDIBLE}. */
export function reachOf(loudness, { max, falloff } = DEFAULT_HEARING) {
    return falloff > 0 ? max * Math.min(1, loudness) ** (1 / falloff) : (loudness >= AUDIBLE ? max : 0);
}
/** The loudness heard as far as `reach` by the default curve: what a game gives a sound it wants heard that far. */
export function loudnessFor(reach, { max, falloff } = DEFAULT_HEARING) {
    return Math.min(1, reach / max) ** falloff;
}
/**
 * What a listener at `listener` (facing `facing`, in checked `axes`, standing along `up` if not the world's) makes of
 * `sound` from `from`, its bearing told as `bearing` says (default `BearingMode.Relative`), heard at
 * `level` (its loudness there, 0–1): `You hear footsteps LOUDLY 1 pace behind you!`, `You hear muffled bush-thrashing
 * sounds 10 paces in front of you.` From {@link LOUD} it ends in `!`; distances as sight gives them. A sound that came
 * round things is told from `via`, the last bend it came round, `length` off: `You hear footsteps 12 paces off, round a
 * corner to your right.`
 */
export function heardText(sound, level, listener, from, opts = {}) {
    const { axes } = opts;
    const where = (axes && bearingText({ point: listener, facing: opts.facing, up: opts.up }, { point: opts.via ?? from }, axes, opts.bearing)) || bearingPhrase(Bearing.Away);
    const measure = formatMeasure(quantizeDistance(opts.length ?? distance(listener, from), opts.closeness ?? DEFAULT_SIGHT.closeness), opts.unitName ?? DEFAULT_SIGHT.unitName);
    const name = `${opts.muffled ? 'muffled ' : ''}${sound.name}${level >= LOUDLY ? ' LOUDLY' : ''}`;
    return `You hear ${name} ${measure} ${opts.via ? `off, round a corner ${where}` : where}${level >= LOUD ? '!' : '.'}`;
}
/** How loud a level sounds, in steps: 0 heard, 1 loud (`!`), 2 `LOUDLY`. A sound is told again only when it climbs one. */
export function loudnessStep(level) {
    return level >= LOUDLY ? 2 : level >= LOUD ? 1 : 0;
}
/**
 * A verb's sound as its help tells it: `heard as footsteps up to 15 paces`, the words a listener hears it in. With the
 * game's own curve no distance can be worked out, so it says how loud instead.
 */
export function noiseHelp(sound, range = DEFAULT_HEARING, unitName = DEFAULT_SIGHT.unitName) {
    return typeof range === 'function'
        ? `heard as ${sound.name}, ${sound.loudness >= LOUD ? 'loud' : 'quiet'}`
        : `heard as ${sound.name} up to ${formatMeasure(Math.round(reachOf(sound.loudness, range)), unitName)}`;
}
//# sourceMappingURL=hearing.js.map