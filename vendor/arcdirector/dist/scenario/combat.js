/** Every ability, once: its name is its verb, and means the same whoever has it. */
export const ABILITIES = {
    // Basic attacks.
    shoot: { range: 12, damage: 5, cooldown: 1.5, repeat: true },
    hex: { range: 8, damage: 3, cooldown: 1, cast: 0.5, repeat: true },
    cleave: { range: 2, damage: 4, cooldown: 1.5, splash: 1.5, repeat: true },
    stab: { range: 1.5, damage: 3, cooldown: 1, repeat: true },
    smash: { range: 2, damage: 6, cooldown: 2, repeat: true },
    smite: { range: 6, damage: 2, cooldown: 1, repeat: true },
    fire: { range: 9, damage: 2, cooldown: 1, repeat: true },
    // One use, then a cooldown.
    protect: { range: 8, cooldown: 8, on: 'ally', effects: [{ status: 'shield', seconds: 6, amount: 8 }] },
    mend: { range: 8, heal: 3, cooldown: 4, cast: 1, on: 'ally' },
    patch: { range: 9, heal: 6, cooldown: 1.5, on: 'ally' },
    purify: { range: 8, cooldown: 6, on: 'ally', effects: [{ cleanse: true }] },
    taunt: { range: 6, cooldown: 10, effects: [{ status: 'taunt', seconds: 5 }] },
    bash: { range: 2, damage: 2, cooldown: 8, effects: [{ status: 'stun', seconds: 2 }] },
    kick: { range: 1.5, cooldown: 8, effects: [{ status: 'stun', seconds: 1.5 }] },
    frost: { range: 8, damage: 2, cooldown: 12, splash: 3, effects: [{ status: 'root', seconds: 3 }] },
    inferno: { range: 9, damage: 9, cooldown: 30, cast: 1.5, splash: 4 },
    firestorm: { range: 10, damage: 14, cooldown: 20, cast: 4, splash: 5 },
    venom: { range: 7, damage: 1, cooldown: 6, effects: [{ status: 'burn', seconds: 8, amount: 1 }, { status: 'slow', seconds: 8, amount: 0.5 }] },
    burst: { range: 1, damage: 12, cooldown: 1, splash: 2.5, spends: true },
    potion: { range: 0, heal: 12, cooldown: 30, on: 'self' },
    // Aimed: wasted if its target has fallen before it lands.
    snipe: { range: 14, damage: 10, cooldown: 8, cast: 2 },
    impale: { range: 2, damage: 2, cooldown: 6, bonus: { against: 'root', damage: 14 } },
};
/** The fighters a scene can field, by kind. */
export const FIGHTERS = {
    Archer: { hp: 12, speed: 3, abilities: ['shoot'] },
    Witch: { hp: 12, speed: 3, abilities: ['hex', 'frost', 'inferno'] },
    Knight: { hp: 28, speed: 2.5, abilities: ['cleave', 'taunt', 'bash', 'protect'] },
    Cleric: { hp: 14, speed: 3, abilities: ['smite', 'mend', 'purify', 'protect'] },
    Rogue: { hp: 14, speed: 4, abilities: ['stab', 'kick', 'venom'] },
    Blade: { hp: 20, speed: 3, abilities: ['stab'] },
    Brute: { hp: 40, speed: 2, abilities: ['smash'] },
    Shaman: { hp: 14, speed: 2.5, abilities: ['smite', 'firestorm'] },
    Assassin: { hp: 14, speed: 5, abilities: ['stab'] },
    Medic: { hp: 10, speed: 3, abilities: ['patch'] },
    Rifleman: { hp: 10, speed: 3, abilities: ['fire'] },
    Raider: { hp: 14, speed: 3.5, abilities: ['stab'] },
    Lurker: { hp: 18, speed: 2, abilities: ['smash'] },
    Burster: { hp: 6, speed: 4.5, abilities: ['burst'] },
    Marksman: { hp: 10, speed: 3, abilities: ['snipe'] },
    Harpooner: { hp: 20, speed: 3, abilities: ['stab', 'impale'] },
};
/** Every ability as a verb: whom it is used on. The verb's help is the ability's numbers. */
export const FIGHT_VERBS = Object.fromEntries(Object.entries(ABILITIES).map(([name, ability]) => [
    name,
    { args: ability.on === 'self' ? {} : { target: 'id' }, impact: 0.9 },
]));
/** One line on what `ability` does, as its verb's help. */
export function abilityHelp(ability) {
    const parts = [
        ability.damage && `${ability.damage} damage`,
        ability.heal && `heals ${ability.heal}`,
        ...(ability.effects ?? []).map((e) => ('cleanse' in e ? 'ends stuns, roots, slows and burns'
            : `${e.status}${e.amount !== undefined ? ` ${e.amount}` : ''} for ${e.seconds}s${e.status === 'stun' ? ', which breaks a cast' : ''}`)),
        ability.bonus && `${ability.bonus.damage} more on a ${STATUS_WORDS[ability.bonus.against]} foe`,
        ability.splash && `hits all within ${ability.splash} paces of the target`,
        ability.range > 0 && `${ability.range} paces`,
        ability.cast && `${ability.cast}s to cast`,
        ability.repeat ? `every ${ability.cooldown}s until the target has fallen` : `then ${ability.cooldown}s before again`,
        ability.on === 'ally' && 'on an ally or you',
        ability.spends && 'you are spent',
    ];
    return parts.filter(Boolean).join(', ');
}
/** How a fighter under each status is seen: `stunned`, `rooted`. A taunt shows on no one. */
const STATUS_WORDS = { stun: 'stunned', root: 'rooted', slow: 'slowed', silence: 'silenced', shield: 'shielded', burn: 'burning', taunt: 'taunted' };
/** One fighter in a scene: what it is, whose side, and how it stands now. */
export class Fighter {
    constructor(kind, team, opts = {}) {
        this._readyAt = new Map();
        this._statuses = [];
        this.kind = kind;
        this.kindName = opts.kindName;
        this.team = team;
        this.tactic = opts.tactic;
        this.focus = opts.focus;
        this.maxHP = opts.hp?.[1] ?? kind.hp;
        this.hp = opts.hp?.[0] ?? this.maxHP;
    }
    has(kind, now) {
        return this._statuses.find((s) => s.kind === kind && s.until > now);
    }
    canAct(now) {
        return !this.has('stun', now);
    }
    canMove(now) {
        return !this.has('stun', now) && !this.has('root', now);
    }
    /** Paces a second it walks now. */
    speed(now) {
        return this.kind.speed * (1 - (this.has('slow', now)?.amount ?? 0));
    }
    /** Seconds until `ability` is ready again. */
    wait(ability, now) {
        return Math.max(0, (this._readyAt.get(ability) ?? 0) - now);
    }
    /** Whether it may use `ability` now, cooldown aside: not stunned, and not silenced unless a basic attack. */
    allowed(ability, now) {
        return this.canAct(now) && (ABILITIES[ability].repeat === true || !this.has('silence', now));
    }
    used(ability, now) {
        this.lastUsed = { ability, at: now };
        this._readyAt.set(ability, now + ABILITIES[ability].cooldown);
    }
    /** `effect` from `by`, at game time `now`. A stun breaks a cast. */
    suffer(effect, now, by) {
        if ('cleanse' in effect) {
            this._statuses = this._statuses.filter((s) => s.kind === 'shield' || s.kind === 'taunt');
            return;
        }
        this._statuses = [...this._statuses.filter((s) => s.kind !== effect.status), { kind: effect.status, until: now + effect.seconds, amount: effect.amount ?? 0, by }];
        if (effect.status === 'stun') {
            this.casting = undefined;
        }
    }
    /** Takes `damage`, its shield first; the damage that got through. */
    hurt(damage, now) {
        const shield = this.has('shield', now);
        const soaked = shield ? Math.min(shield.amount, damage) : 0;
        if (shield) {
            shield.amount -= soaked;
        }
        this.hp = Math.max(0, this.hp - (damage - soaked));
        return damage - soaked;
    }
    heal(amount) {
        this.hp = Math.min(this.maxHP, this.hp + amount);
    }
    /** Burns over `dt` seconds. */
    burn(now, dt) {
        const burn = this.has('burn', now);
        if (burn) {
            this.hp = Math.max(0, this.hp - burn.amount * dt);
        }
    }
    /** Whoever taunted it, while the taunt lasts. */
    tauntedBy(now) {
        return this.has('taunt', now)?.by;
    }
    /** What others see on it: casting, stunned, rooted, shielded. */
    note(now) {
        return [
            this.casting && `casting ${this.casting.ability}`,
            ...['stun', 'root', 'slow', 'silence', 'shield', 'burn']
                .filter((kind) => this.has(kind, now))
                .map((kind) => STATUS_WORDS[kind]),
        ].filter((s) => !!s);
    }
}
//# sourceMappingURL=combat.js.map