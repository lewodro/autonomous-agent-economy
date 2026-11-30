import { ModelProvider, providerShortcuts } from '../director/ModelProvider.js';
import { chatContentText } from './provider.js';
function abortError() {
    const err = new Error('aborted');
    err.name = 'AbortError';
    return err;
}
export class FakeProvider {
    constructor(_chatFn, _embedFn) {
        this._chatFn = _chatFn;
        this._embedFn = _embedFn;
    }
    chat(req) {
        const run = Promise.resolve(this._chatFn(req));
        const signal = req.signal;
        if (!signal) {
            return run;
        }
        if (signal.aborted) {
            return Promise.reject(abortError());
        }
        return Promise.race([
            run,
            new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(abortError()), { once: true });
            }),
        ]);
    }
    embed(texts, model) {
        if (!this._embedFn) {
            return Promise.reject(new Error('FakeProvider has no embeddings'));
        }
        return Promise.resolve(this._embedFn(texts, model));
    }
}
/** Deterministic helper: go_to the first PascalCase name in the last user message. */
export function goToNamedInteractable() {
    return (req) => {
        const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
        const text = chatContentText(lastUser?.content);
        const names = text.match(/\b[A-Z][A-Za-z0-9]+(?:[A-Z][A-Za-z0-9]+)+\b/g) ?? [];
        const name = names.find((n) => n !== 'Arc') ?? 'EastGate';
        return {
            content: JSON.stringify({ steps: [{ verb: 'go_to', target: name }] }),
            toolCalls: [],
        };
    };
}
export function hashEmbed(text, dims = 8) {
    const vec = new Array(dims).fill(0);
    for (let i = 0; i < text.length; i++) {
        vec[i % dims] += text.charCodeAt(i) / 255;
    }
    let n = 0;
    for (const v of vec) {
        n += v * v;
    }
    const s = Math.sqrt(n) || 1;
    return vec.map((v) => v / s);
}
/** Canned replies for tests (`addFake`): each model's id is `fake` unless its spec says. */
export class Fake extends ModelProvider {
    constructor(_config = {}) {
        super(_config.name ?? 'fake', new FakeProvider(_config.chat ?? goToNamedInteractable(), _config.embed), _config, _config.pick && { pick: _config.pick });
        this._config = _config;
    }
    defaultID() {
        return 'fake';
    }
    sees() {
        return this._config.vision ?? false;
    }
}
export const { add: addFake, get: getFake } = providerShortcuts(Fake, 'fake');
//# sourceMappingURL=fake.js.map