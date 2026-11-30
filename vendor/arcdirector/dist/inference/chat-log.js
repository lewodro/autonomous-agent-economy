import { isRecord } from '../json.js';
function contentText(content) {
    if (typeof content === 'string') {
        return content;
    }
    if (!Array.isArray(content)) {
        return '';
    }
    const parts = [];
    for (const part of content) {
        if (typeof part === 'string') {
            parts.push(part);
        }
        else if (isRecord(part) && typeof part.text === 'string') {
            parts.push(part.text);
        }
    }
    return parts.join('');
}
function findImage(payload) {
    if (!isRecord(payload)) {
        return undefined;
    }
    return lastDataURL(payload.messages);
}
function lastDataURL(value) {
    if (typeof value === 'string') {
        return value.startsWith('data:') ? value : undefined;
    }
    if (Array.isArray(value)) {
        let hit;
        for (const item of value) {
            hit = lastDataURL(item) ?? hit;
        }
        return hit;
    }
    if (isRecord(value)) {
        let hit;
        for (const item of Object.values(value)) {
            hit = lastDataURL(item) ?? hit;
        }
        return hit;
    }
    return undefined;
}
function stripContents(value, blocks) {
    if (Array.isArray(value)) {
        return value.map((item) => {
            if (isRecord(item) && 'content' in item) {
                const text = contentText(item.content);
                if (text) {
                    blocks.push(text);
                }
                const rest = { ...item };
                delete rest.content;
                return rest;
            }
            return stripContents(item, blocks);
        });
    }
    if (isRecord(value)) {
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            out[key] = stripContents(item, blocks);
        }
        return out;
    }
    if (typeof value === 'string' && value.startsWith('data:')) {
        return '[image]';
    }
    return value;
}
function fence(text) {
    let n = 3;
    const tick = '`';
    while (text.includes(tick.repeat(n))) {
        n += 1;
    }
    const marks = tick.repeat(n);
    return `${marks}\n${text}\n${marks}`;
}
/**
 * A response-format schema is kilobytes of grammar, so the message shows its name (wire `response_format` or raw
 * `responseFormat`) and the schema comes back apart, for a stored log to keep once.
 */
function schemaNamed(payload) {
    if (!isRecord(payload)) {
        return { payload };
    }
    const out = { ...payload };
    let schema;
    const wire = out['response_format'];
    if (isRecord(wire) && isRecord(wire['json_schema']) && typeof wire['json_schema'].name === 'string') {
        schema = wire['json_schema'];
        out['response_format'] = schema.name;
    }
    const raw = out['responseFormat'];
    if (isRecord(raw) && typeof raw.name === 'string') {
        schema = raw;
        out['responseFormat'] = raw.name;
    }
    return { payload: out, schema };
}
/** Wire/request dump: JSON minus message bodies, bodies in fences, schemas by name (the schema apart), last data-URL as `image`. */
export function formatChatLog(payload) {
    const blocks = [];
    const image = findImage(payload);
    const named = schemaNamed(payload);
    const json = JSON.stringify(stripContents(named.payload, blocks));
    const message = blocks.length > 0 ? `${json}\n${blocks.map(fence).join('\n')}` : json;
    return { message, ...image ? { image } : {}, ...named.schema ? { schema: named.schema } : {} };
}
/** A System One's pick: only a pick asks for the answer token's log probabilities. It is logged once, whole, by the pick. */
function isPick(req) {
    return req.topLogprobs !== undefined;
}
/** Who a request thinks for: the `You are …` of its system prompt, else its thread. */
function whoFromMessages(req) {
    for (const m of req.messages) {
        if (m.role !== 'system' || typeof m.content !== 'string') {
            continue;
        }
        const hit = /^You are ([^.]+)/.exec(m.content);
        if (hit) {
            return hit[1].trim();
        }
    }
    return req.thread ?? 'ArcDirector';
}
/**
 * `inner` timed into `clock` and logged: the prompt (the body as sent, when the server sends one), then the reply with
 * its timings, or why it failed. A stopped think ends its request.
 */
export function loggedProvider(inner, clock, log) {
    const embed = inner.embed?.bind(inner);
    return {
        chat: async (req) => {
            if (isPick(req)) {
                return inner.chat(req);
            }
            const name = whoFromMessages(req);
            const t0 = performance.now();
            let sent = false;
            const prompt = (payload, path) => {
                sent = true;
                const dump = formatChatLog(payload);
                log({ name, message: `prompt${path ? ` ${path}` : ''}\n${dump.message}`, image: dump.image, schema: dump.schema });
            };
            try {
                const res = await inner.chat({ ...req, onRequest: ({ body, path }) => prompt(body, path) });
                if (!sent) {
                    prompt(req);
                }
                const ms = Math.round(performance.now() - t0);
                recordInfer(clock, req.thread, ms, res);
                const parts = [`${ms}ms`];
                if (res.promptMs !== undefined) {
                    parts.push(`ctx ${Math.round(res.promptMs)}ms`);
                }
                if (res.generateMs !== undefined) {
                    parts.push(`gen ${Math.round(res.generateMs)}ms`);
                    if (res.outputTokens && res.generateMs > 0) {
                        parts.push(`${res.outputTokens} tok ${(res.outputTokens / (res.generateMs / 1000)).toFixed(1)}/s`);
                    }
                }
                if (res.cachedTokens) {
                    parts.push(`cache ${res.cachedTokens}`);
                }
                if (res.toolCalls.length > 0) {
                    parts.push(`tool ${res.toolCalls.map((c) => c.name).join(', ')}`);
                }
                const thought = res.reasoning?.trim() ?? '';
                const body = res.content?.trim() ?? '';
                if (thought && thought !== body && !body.includes(thought)) {
                    parts.push(`(thinking)\n${thought}`);
                }
                if (res.content) {
                    parts.push(res.content);
                }
                else if (!thought && res.toolCalls.length === 0) {
                    parts.push('(empty content)');
                }
                log({ name, message: parts.join('\n') });
                return res;
            }
            catch (err) {
                if (!sent) {
                    prompt(req);
                }
                const ms = Math.round(performance.now() - t0);
                recordInfer(clock, req.thread, ms, {});
                const aborted = !!req.signal?.aborted;
                const text = aborted ? 'aborted' : err instanceof Error ? err.message : String(err);
                log({ name, message: `${ms}ms\n${text}`, error: !aborted });
                throw err;
            }
        },
        embed: embed ? (texts, model) => embed(texts, model) : undefined,
        systemOne: inner.systemOne?.bind(inner),
    };
}
/** One request's time into `clock`: wall time, and the context and generation time where the server says. */
function recordInfer(clock, id, wallMs, res) {
    const context = res.promptMs;
    const generate = res.generateMs ?? (context !== undefined ? Math.max(0, wallMs - context) : wallMs);
    clock.calls += 1;
    clock.wallMs += wallMs;
    clock.lastWallMs = wallMs;
    if (context !== undefined) {
        clock.contextMs += context;
        clock.contextKnown += 1;
        clock.lastContextMs = context;
    }
    else {
        clock.lastContextMs = null;
    }
    clock.generateMs += generate;
    clock.lastGenerateMs = generate;
    if (id) {
        clock.thinkMs[id] = (clock.thinkMs[id] ?? 0) + generate;
    }
}
//# sourceMappingURL=chat-log.js.map