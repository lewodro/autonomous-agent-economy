import { Feature } from '../director/Feature.js';
import { callEach } from '../director/director-types.js';
import { axesOf, clarityOf, poseOf } from '../world/lookup.js';
import { add, distance, dot, sub } from '../world/vec.js';
import { Medium } from '../world/world-types.js';
import { AUDIBLE, clarityAt, DEFAULT_HEARING, heardText, LOUD, loudnessAfter, loudnessStep, noiseHelp, SPEAKING, WORDS } from './hearing.js';
import { SightFeature } from './SightFeature.js';
import { DEFAULT_SOUND_WAYS, soundPath } from './sound-path.js';
/** Seconds between the checks of whether a sound going on now wakes someone it did not. */
const POLL_SECONDS = 1;
/** The source's own place in a sound's `polled`. */
const SOURCE = '';
/** Words a second a line is said at: how long it drowns others. */
const WORDS_PER_SECOND = 2.5;
/**
 * NPCs hear sounds as they hear speech (`withHearing({ noise: { go_to: { name: 'footsteps', loudness: 0.4 } } })`):
 * a verb's noise while it runs, its help saying how far it carries, and any sound the host makes with {@link emit}. How
 * loud each is heard, and how minds are told: the README's Talk and map. Needs `withWorld`.
 */
export class HearingFeature extends Feature {
    constructor() {
        super(...arguments);
        this._noise = new Map();
        this._limit = 5;
        this._range = DEFAULT_HEARING;
        this._onSound = [];
        this._ways = DEFAULT_SOUND_WAYS;
        /** The sounds going on, by name and where. */
        this._sounds = new Map();
        /** What ends each verb's own sound once the verb ends. */
        this._hushes = new WeakMap();
        /** Each noisy verb's help as it was registered, before this added how far its sound carries. */
        this._baseHelp = new Map();
        this._polledAt = -Infinity;
        this._masking = 0.25;
        this._intelligible = 1;
        this.order = 30;
    }
    /** Each verb's `noise` joins those set before. */
    configure({ noise, limit, range, onSound, medium, masking, intelligible, rays, ...ways }) {
        this._medium = medium ?? this._medium;
        this._masking = masking ?? this._masking;
        this._intelligible = intelligible ?? this._intelligible;
        this._ways = { ...this._ways, ...ways, rays: { ...this._ways.rays, ...rays } };
        Object.entries(noise ?? {}).forEach(([verb, sound]) => this._noise.set(verb, sound));
        this._limit = limit ?? this._limit;
        this._range = typeof range === 'function' ? range : range ? { ...DEFAULT_HEARING, ...range } : this._range;
        if (onSound) {
            this._onSound.push(onSound);
        }
        return this.changed();
    }
    /**
     * `sound` made at `from`, a character or thing the world places or a point: every mind in earshot is told it, and one
     * heard {@link LOUD} or louder thinks. The same sound again there replaces it. Returns what ends it early.
     */
    emit(from, sound) {
        return this.make(from, sound);
    }
    /**
     * How character `listenerID` hears a line `speakerID` says now, in a `tone` or plainly: its `words`, `muffled`
     * (too far, too quiet against the noise, or through something), or nothing when it is drowned or out of earshot.
     */
    speech(speakerID, listenerID, tone) {
        const line = { from: speakerID, sound: { name: 'speech', loudness: tone?.words ?? SPEAKING }, at: this.director.time, told: new Map() };
        const heard = this.heardBy(listenerID, line);
        const noise = heard && this.noiseAt(listenerID, `speech@${speakerID}`);
        if (!heard || noise === undefined || heard.level < this._masking * noise) {
            return undefined;
        }
        return !heard.muffled && heard.level >= Math.max(WORDS, this._intelligible * noise) ? 'words' : 'muffled';
    }
    /** `speakerID` says `text`, in a `tone` or plainly: it drowns quieter sounds while it is said, and the tone's own sound is heard. */
    spoke(speakerID, text, tone) {
        const seconds = Math.max(1, text.split(/\s+/).length / WORDS_PER_SECOND);
        this.make(speakerID, { name: 'speech', loudness: tone?.words ?? SPEAKING, seconds }, true);
        if (tone?.sound) {
            this.emit(speakerID, tone.sound);
        }
    }
    /** A sound made, heard by every mind in earshot unless it only `masks`; returns what ends it early. */
    make(from, sound, masks) {
        const key = `${sound.name}@${typeof from === 'string' ? from : from.map(Math.round).join(',')}`;
        const made = { from, sound, at: this.director.time, told: this._sounds.get(key)?.told ?? new Map(), ...masks ? { masks } : {} };
        this._sounds.set(key, made);
        if (!masks) {
            this.hear(key, made);
        }
        const end = () => {
            if (this._sounds.get(key) === made) {
                this._sounds.delete(key);
            }
        };
        if (!((sound.seconds ?? 0) > 0)) {
            end();
        }
        return end;
    }
    /** Each noisy verb's help says what it is heard as, and how far it carries. */
    verbsChanged() {
        const verbs = this.director.verbs;
        const unitName = this.director.getFeature(SightFeature)?.unitName;
        for (const verb of new Set([...this._baseHelp.keys(), ...this._noise.keys()])) {
            const spec = verbs.get(verb);
            const sound = this._noise.get(verb);
            const base = this._baseHelp.has(verb) ? this._baseHelp.get(verb) : spec?.help;
            if (spec) {
                verbs.redefine(verb, { ...spec, help: sound ? [base, noiseHelp(sound, this._range, unitName)].filter(Boolean).join('; ') : base });
            }
            if (spec && sound) {
                this._baseHelp.set(verb, base);
            }
            else {
                this._baseHelp.delete(verb);
            }
        }
    }
    /** A verb's sound goes on while it runs, unless it says how long it lasts itself. */
    hostVerbStarted(call) {
        const noise = this._noise.get(call.verb);
        if (!noise) {
            return;
        }
        const hush = this.emit(call.character.id, noise.seconds === undefined ? { ...noise, seconds: Infinity } : noise);
        if (noise.seconds === undefined) {
            this._hushes.set(call, hush);
        }
    }
    hostVerbEnded(call) {
        this._hushes.get(call)?.();
    }
    /**
     * Each second, the sounds going on that ran their time end, and the rest wake whoever they are loud for now: a cart
     * coming closer, a listener walking past a bell, a door opened on the music. Each pair is heard at its closest
     * since the last poll, both moving straight, so a cart that passed in between still wakes. The rest of what a mind
     * hears it is told as it starts thinking ({@link thinkStarts}).
     */
    afterMoves({ now }) {
        if (now - this._polledAt < POLL_SECONDS) {
            return;
        }
        this._polledAt = now;
        for (const [key, made] of this._sounds) {
            if (now - made.at >= (made.sound.seconds ?? 0)) {
                this._sounds.delete(key);
                continue;
            }
            if (made.masks) {
                continue;
            }
            const was = made.polled ?? new Map();
            const polled = new Map();
            made.polled = polled;
            this.hear(key, made, { loud: true, at: (id) => {
                    const source = this.pointOf(made.from);
                    const here = this.pointOf(id);
                    if (!source || !here) {
                        return undefined;
                    }
                    polled.set(SOURCE, source).set(id, here);
                    return closest(was.get(SOURCE) ?? source, source, was.get(id) ?? here, here);
                } });
        }
    }
    /** What `mind` hears now of every sound going on, told before its think: what is new to it, or a step louder. */
    thinkStarts(mind) {
        for (const [key, made] of this._sounds) {
            if (!made.masks) {
                this.hear(key, made, { owner: mind.owner });
            }
        }
    }
    /**
     * The noise at character `listenerID`: every sound going on but `except`, summed as heard straight there (walls
     * dim it; no way round is searched, a party being mostly in the open). Undefined when it has no place.
     */
    noiseAt(listenerID, except) {
        const world = this.director.world;
        const here = this.pointOf(listenerID);
        if (!world || !here) {
            return undefined;
        }
        let noise = 0;
        for (const [key, { from, sound, at }] of this._sounds) {
            const point = this.pointOf(from);
            if (key === except || !point || from === listenerID || this._masking <= 0) {
                continue;
            }
            const loudness = loudnessAfter(sound, this.director.time - at);
            const level = typeof this._range === 'function'
                ? loudness * this._range(listenerID, typeof from === 'string' ? { id: from, point } : { point })
                : loudness * clarityAt(distance(point, here), this._range) * clarityOf(world, Medium.Sound, point, here);
            noise += Math.min(1, level);
        }
        return noise;
    }
    /** Its help lines say it again, once it is added. */
    changed() {
        if (this.attached) {
            this.verbsChanged();
        }
        return this;
    }
    /** Where the character or thing `from` names is now, or the point it is. */
    pointOf(from) {
        const world = this.director.world;
        return typeof from === 'string' ? world && poseOf(world, from)?.point : from;
    }
    /**
     * How loud a sound going on is at character `listenerID` (at `points`, its source's and listener's, else where they
     * are now), from where, and the way it came; nothing under `floor`.
     */
    heardBy(listenerID, { from, sound, at }, floor = AUDIBLE, points) {
        const world = this.director.world;
        const range = this._range;
        const point = points?.point ?? this.pointOf(from);
        const here = points?.here ?? this.pointOf(listenerID);
        if (!world || !point || !here || from === listenerID) {
            return undefined;
        }
        const source = typeof from === 'string' ? { id: from, point } : { point };
        const loudness = loudnessAfter(sound, this.director.time - at);
        if (typeof range === 'function') {
            const level = Math.min(1, loudness * range(listenerID, source));
            return level >= floor ? { level, source, muffled: false } : undefined;
        }
        const ctx = this._medium && this.director.contextOf(listenerID);
        const path = soundPath(world, ctx === undefined ? Medium.Sound : this._medium(ctx), point, here, (length) => Math.min(1, loudness * clarityAt(length, range)), this._ways, floor);
        return path && { level: path.level, source, muffled: path.through < 1, ...path.from ? { via: path.from, length: path.length } : {} };
    }
    /**
     * Tell the minds that hear the sound `key` of it, where it is new to them or a step louder than they were told: only
     * `owner`'s, only where it is `loud`, each character heard `at` the points given. Bots hear it unless one mind asks.
     */
    hear(key, made, only = {}) {
        const world = this.director.world;
        if (!world) {
            return;
        }
        if (!only.owner) {
            callEach('onSound', this._onSound, [made.from, made.sound, (listenerID) => this.heardBy(listenerID, made)?.level ?? 0], (entry) => this.director.log(entry));
        }
        const maker = typeof made.from === 'string' ? this.director.character(made.from) : undefined;
        const sight = this.director.getFeature(SightFeature);
        // Each mind hears it through whichever of its characters hears it loudest.
        const loudest = new Map();
        for (const character of this.director.characters()) {
            const owner = character.owner;
            const listens = owner && owner !== maker?.owner && (!only.owner || owner === only.owner);
            const heard = listens ? this.heardBy(character.id, made, only.loud ? LOUD : AUDIBLE, only.at?.(character.id)) : undefined;
            // Drowned by the rest: neither told nor marked told, so it is told once the noise drops, if it still goes on.
            const drowned = heard && heard.level < this._masking * (this.noiseAt(character.id, key) ?? 0);
            if (owner && heard && !drowned && heard.level > (loudest.get(owner)?.level ?? 0)) {
                loudest.set(owner, { id: character.id, ...heard });
            }
        }
        for (const [owner, { id, level, source, muffled, via, length }] of loudest) {
            const step = loudnessStep(level);
            // Told already, and no louder; or there in plain sight, which says it already.
            if (step <= (made.told.get(owner) ?? -1) || (source.id !== undefined && sight?.sees(id, source.id))) {
                continue;
            }
            made.told.set(owner, step);
            const pose = poseOf(world, id);
            const text = heardText(made.sound, level, pose.point, source.point, { facing: pose.facing, axes: axesOf(world), up: pose.up, bearing: sight?.bearing, muffled, unitName: sight?.unitName, via, length });
            owner.tell({ kind: 'sound', text, knownBy: [id], tags: ['sound'], timestamp: this.director.time, key, cap: this._limit, weight: level, ...level >= LOUD ? { major: true } : {} });
        }
    }
}
/** Where a source moving straight from `s0` to `s1` and a listener from `l0` to `l1`, over the same time, come closest. */
function closest(s0, s1, l0, l1) {
    const gap = sub(s0, l0);
    const drift = sub(sub(s1, s0), sub(l1, l0));
    const speed = dot(drift, drift);
    const t = speed > 1e-12 ? Math.max(0, Math.min(1, -dot(gap, drift) / speed)) : 1;
    return { point: add(s0, sub(s1, s0), t), here: add(l0, sub(l1, l0), t) };
}
export function withHearing(options) {
    return this.configureFeature((HearingFeature), () => new HearingFeature(), (hearing) => hearing.configure(options));
}
//# sourceMappingURL=HearingFeature.js.map