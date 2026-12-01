export function chatContentText(content) {
    if (typeof content === 'string') {
        return content;
    }
    if (!Array.isArray(content)) {
        return '';
    }
    return content
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('');
}
/**
 * What a model samples with unless its spec says otherwise: settings every OpenAI-style server takes, and that keep
 * a thinking model from repeating one thought, as greedy decoding does.
 */
export const DEFAULT_SAMPLING = { temperature: 1, topP: 0.95 };
/** `model`'s sampling for one request: the default, then the model's own, then the request's. */
export function samplingOf(model, req) {
    return { ...DEFAULT_SAMPLING, ...model, ...req };
}
/** A thought's length in tokens, roughly: 1.3 a word. */
export function thoughtTokens(thought) {
    return Math.ceil((thought?.match(/\S+/g)?.length ?? 0) * 1.3);
}
//# sourceMappingURL=provider.js.map