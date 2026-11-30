import { Character } from '../character/Character.js';
import { Persona } from '../character/Persona.js';
import { internalsOf } from '../internals.js';
import { MemoryPool } from '../memory/store.js';
import { ModelSlots } from '../director/ModelSlots.js';
import { isVisionModel } from '../inference/models.js';
import { Mind, mindTools } from '../mind/mind.js';
/**
 * A character with a mind of its own, wired without a director: for tests and scripts. It has every mind's own tools
 * (`mindTools`) besides `tools`, and with `talk` its sense, tool and checks. `opts` stand in for a director's
 * layer of its mind's settings, and its model thinks unless `thinking` says not. Its mind paces itself (`minThinkInterval` 30
 * unless set), since no think queue does. `json` restores a saved character.
 */
export function soloCharacter(opts, json) {
    const memory = (opts.pool ?? new MemoryPool()).view(opts.id);
    const persona = opts.persona ?? (json ? Persona.fromJSON(json.persona, opts, memory) : new Persona(opts, memory));
    const fail = () => {
        throw new Error('ArcDirector: a solo character has no director to move it');
    };
    const talk = opts.talk;
    const character = new Character({ ...opts, persona, talk: () => talk, wiring: { setMind: fail, setCollective: fail } });
    const fields = internalsOf(character);
    if (json) {
        fields.load(json);
    }
    const mind = json?.mind ? Mind.fromJSON(json.mind) : new Mind();
    fields.setMind(mind);
    const { provider, modelID = '', vision = isVisionModel(modelID), contextTokens, thinking = true, promptStyle = 'full', jsonOnly = false } = opts;
    const model = { run: new ModelSlots(Infinity, 0).on(provider, modelID).run, vision, contextTokens, thinking, promptStyle, jsonOnly };
    const tools = { ...mindTools(), ...talk && { earshot: talk.tool }, ...opts.tools };
    internalsOf(mind).attach(character, { ...opts, tools, senses: { ...opts.senses, ...talk && { earshot: talk.earshot } }, features: [...opts.features ?? [], ...talk ? [talk] : []], thinksWith: () => model, defaults: { minThinkInterval: 30, ...opts } });
    if (talk) {
        internalsOf(talk).listen(character);
    }
    return character;
}
//# sourceMappingURL=solo.js.map