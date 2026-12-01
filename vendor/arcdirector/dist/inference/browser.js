import { HttpProvider } from './http.js';
import { ModelDownload } from './download.js';
import { ggufMetadata } from './gguf.js';
import { contextPerSlot } from './LMStudioLoader.js';
import { JevSystemOne } from './system-one.js';
import { showLoadingBar } from './loading-bar.js';
import { ModelProvider, providerShortcuts } from '../director/ModelProvider.js';
/**
 * ArcDirector's own models, trained on its prompts: `addWllama({ models: { main: Skaldic.Gemma4E4B } })` runs one.
 * - `Gemma4E4B`: Skaldic Gemma 4 E4B, the best Arcs of any model small enough to run in a browser.
 * - `Laya`: Skaldic Laya (0.45 GB), a decision model: a System One that picks `choose` choices in one pass, in well
 *   under a tenth of a second.
 */
// Each value is the model's own name, as LM Studio and its files call it: never one an original model could share.
export const Skaldic = { Gemma4E4B: 'skaldic-gemma-4-e4b', Laya: 'skaldic-laya' };
/** Each Skaldic model's browser build (Q4_K_M split into files a browser can hold; Laya's Q8_0), pinned to its `v1` release. */
export const SKALDIC_BROWSER_MODELS = {
    [Skaldic.Gemma4E4B]: 'https://huggingface.co/arc-director/Skaldic-Gemma-4-E4B/resolve/v1/browser/skaldic-gemma-4-e4b-Q4_K_M-00001-of-00009.gguf',
    [Skaldic.Laya]: 'https://huggingface.co/arc-director/Skaldic-Laya/resolve/v1/skaldic-laya-Q8_0.gguf',
};
/**
 * The browser models the library knows to be decision models (a decision head, no chat): {@link Wllama} runs
 * them as a System One on their own engine ({@link BrowserProvider.decisions}).
 */
export const BROWSER_DECISION_MODELS = [SKALDIC_BROWSER_MODELS[Skaldic.Laya]];
/** A browser model as given (a {@link Skaldic} model, or a GGUF's URL) as the URL it downloads. */
export function browserModelURL(model) {
    return SKALDIC_BROWSER_MODELS[model] ?? model;
}
/** What {@link Wllama} runs for a model with no id: Skaldic Gemma 4 E4B. */
export const DEFAULT_BROWSER_MODEL = SKALDIC_BROWSER_MODELS[Skaldic.Gemma4E4B];
/** Tokens a model's context holds, all its thinks together, when its spec names no `contextLength`. */
const DEFAULT_CONTEXT = 8192;
/** llama.cpp holds each think's share of the context in whole blocks of this many tokens, rounding a share up. */
const CONTEXT_BLOCK = 256;
/** Where requests to the model in the page go: {@link inPageFetch} answers them, nothing leaves the page. */
const IN_PAGE_URL = 'http://browser.invalid/v1';
/** Prompt tokens the GPU takes in one pass. Bigger passes read a cold prompt faster, at a bigger working buffer. */
const PROMPT_CHUNK = 1024;
/** Smallest piece of a cached prompt worth moving into place when it no longer sits at the same spot. */
const CACHE_REUSE_CHUNK = 256;
/** WebGPU's most workgroups in one dispatch dimension, and the threads in each of ggml-webgpu's. */
const MAX_WORKGROUPS = 65535;
const WORKGROUP = 256;
/** The engine's last lines a crash report carries, and how long it may get: the stack traces alone run long. */
const CRASH_LINES = 12;
const CRASH_CHARS = 4000;
/** The engine's lines that say where a model went as it loaded (its GPU, or why none) and why a load failed. */
const LOAD_LINE = /ggml_webgpu|offload|fitting|fail|insufficient memory/;
/** llama.cpp's count of the layers it put on the GPU. */
const OFFLOADED = /offloaded (\d+)\/\d+ layers to GPU/;
/**
 * The slowest a chat model may write and still finish a think (a few hundred tokens) before its request times out.
 * A browser that runs it on the CPU, or a GPU the browser handles badly, writes a token every few seconds.
 */
const MIN_TOKENS_PER_SECOND = 3;
/** Tokens the speed check asks for, and how long it waits for them, the GPU's first-run warm-up included. */
const SPEED_CHECK_TOKENS = 16;
const SPEED_CHECK_MS = 30_000;
/**
 * Models that run in the page, on the GPU through WebGPU, with wllama: llama.cpp's server compiled to WebAssembly,
 * answering several thinks at once. A model is the URL of a GGUF, or of its first part when split
 * (`…-00001-of-00004.gguf`); a browser holds no file over 2 GB, so bigger models must be split
 * (`llama-gguf-split --split-max-size 1G`). Requests go through {@link HttpProvider}, as to any OpenAI-style server,
 * so the schema, sampling, thinking and its budget work as they do with LM Studio. It holds one model at a time, so
 * loading another unloads it, and the browser keeps every download, so a second load reads from disk. {@link shared}
 * is the page's one, so a loaded model outlives each director; the host sets it once, saying where it serves the
 * engine: `BrowserProvider.shared = new BrowserProvider({ wasm })`.
 */
export class BrowserProvider {
    constructor(opts) {
        this._settings = new Map();
        this._downloads = new Map();
        /**
         * The engine's last lines: it only tells its logger why it crashed, and llama.cpp prints the reason (a GPU error,
         * a failed check) as a plain line, a few before the stack traces.
         */
        this._lines = [];
        /** The {@link LOAD_LINE}s of the last load, kept apart: a crash's stack traces push them out of {@link _lines}. */
        this._loadLines = [];
        /** A model that cannot load as its settings say, by model: tried again only once they change, or on `download`. */
        this._failed = new Map();
        /** Each model's {@link contextCap}, once read from its stored header: null when the header does not say. */
        this._caps = new Map();
        this._loaded = null;
        /** Whether each model loaded so far has a decision head, read from its GGUF. */
        this._decides = new Map();
        this._wasm = opts.wasm;
        this._fetch = inPageFetch(() => this._current?.ready);
        // The engine ends a thought at its budget and answers in the same request, so the client never cuts one.
        this._http = new HttpProvider({ baseURL: IN_PAGE_URL, fetch: this._fetch, budgetField: 'thinking_budget_tokens' });
    }
    /** The page's engine for chat models, which {@link Wllama} runs them on. The host sets it first. */
    static get shared() {
        if (!BrowserProvider._shared) {
            throw new Error('Set BrowserProvider.shared = new BrowserProvider({ wasm }) first: wasm is where you serve wllama.wasm');
        }
        return BrowserProvider._shared;
    }
    static set shared(provider) {
        BrowserProvider._shared = provider;
    }
    /**
     * The page's engine for decision models, apart from {@link shared}'s, so a System One decides beside the chat
     * model instead of unloading it. Made on first use, from where {@link shared} serves the engine.
     */
    static get decisions() {
        BrowserProvider._decisions ??= new BrowserProvider({ wasm: BrowserProvider.shared._wasm });
        return BrowserProvider._decisions;
    }
    /**
     * Why models cannot run well in this browser, and how the player can fix it, or null when they can: a short first
     * line, then what to do. Ask before offering a download. Without JSPI and 64-bit memory wllama turns WebGPU off
     * and the model crawls on the CPU (Firefox by default; Safari has wllama's slower compat build instead). With them
     * but no GPU, the browser has turned it off, most often after the GPU crashed, until the browser restarts. Either
     * way the second line names what to try instead (see `tryOtherBrowser`).
     */
    static async unsupported() {
        const agent = userAgent();
        const firefox = FIREFOX.test(agent);
        const elsewhere = tryOtherBrowser();
        if (firefox && !fastWasm()) {
            return `Firefox can't run AI models on the graphics card yet.\n${elsewhere}`;
        }
        if (!globalThis.navigator?.gpu) {
            return `${firefox ? 'This version of Firefox' : 'This browser'} can't run AI models on the graphics card.\n${elsewhere}`;
        }
        if (!fastWasm() && !/Version\/[\d.]+.*Safari/.test(agent)) {
            return `This browser is too old to run AI models on the graphics card.\n${elsewhere}`;
        }
        return await gpuAdapter() ? null : 'Your browser has turned off the graphics card, most often after a crash.\n'
            + `Quit the browser completely and open it again. ${elsewhere}`;
    }
    /** The model on the GPU now, as it was named, or null. */
    get loadedModel() {
        return this._loaded;
    }
    /** Whether `model` is downloaded already, so loading it needs no network. */
    async isCached(model) {
        return (await this.stored()).get(model)?.complete ?? false;
    }
    /** The browser's store, by model: one store for every engine in the page. */
    async stored() {
        return storedModels(await (await this.wllama()).modelManager.cacheManager.list());
    }
    /**
     * Downloads `model` unless the browser has it, then loads it on the GPU in place of the last one. Asking again
     * while it downloads, or once it is loaded, returns the same download.
     */
    download(model = DEFAULT_BROWSER_MODEL) {
        const known = this._downloads.get(model);
        if (known && (known.state === 'pending' || (known.state === 'done' && this._loaded === model))) {
            return known;
        }
        this._failed.delete(model);
        const download = new ModelDownload(async (report, signal) => {
            await this.load(model, report, signal);
        });
        this._downloads.set(model, download);
        return download;
    }
    /** Deletes `model`'s download from the browser, unloading it first if it is on the GPU. */
    async delete(model) {
        if (this._current?.model === model) {
            const ready = this._current.ready;
            this._current = undefined;
            this._loaded = null;
            await ready.then((w) => w.exit(), () => undefined);
        }
        this._downloads.delete(model);
        const files = new Set((await this.stored()).get(model)?.files.map((f) => f.name));
        await (await this.wllama()).modelManager.cacheManager.deleteMany((f) => files.has(f.name));
    }
    /**
     * Deletes every downloaded model but `keep`, parts of half-done downloads too, unloading it first if it is on the
     * GPU: models a host no longer offers hold browser storage it can never use, and a full store fails the next
     * download.
     */
    async keepOnly(keep) {
        const stale = [...(await this.stored()).keys()].filter((url) => !keep.includes(url));
        for (const model of stale) {
            await this.delete(model);
        }
    }
    /**
     * For a decision model (a GGUF whose metadata names a decision head, such as Laya's): the System One the page
     * answers it as. Loads it first, in place of the last model, so a decision model gets a provider of its own
     * (`new BrowserProvider({ wasm })`) beside the chat model's. Undefined for a chat model.
     */
    async systemOne(model) {
        let decides = this._decides.get(model);
        if (decides === undefined) {
            decides = hasDecisionHead(await this.load(model));
            this._decides.set(model, decides);
        }
        if (!decides) {
            return undefined;
        }
        await this.load(model);
        return new JevSystemOne({ baseURL: `${IN_PAGE_URL}/systemone`, model, fetch: this._fetch });
    }
    configureModel(model, settings) {
        this._settings.set(model, { ...settings });
        this._http.configureModel(model, settings);
    }
    forgetModel(model) {
        this._settings.delete(model);
        this._http.forgetModel(model);
    }
    /**
     * Loads `req.model` first: a download can take longer than a request may wait. An engine that crashed is dropped,
     * so the next think starts a new one and loads the model again, from disk.
     */
    async chat(req) {
        await this.load(req.model);
        const engine = this._wllama;
        try {
            return await this._http.chat(req);
        }
        catch (err) {
            if (!isCrash(err)) {
                throw err;
            }
            const why = [err instanceof Error ? err.message : String(err), ...new Set([...this._loadLines, ...this._lines])].join(' | ').slice(0, CRASH_CHARS);
            // Several thinks die with one engine; only the first drops it, not the one that replaced it.
            if (this._wllama === engine) {
                this.discard();
            }
            throw new Error(`the model in the page crashed${why ? `: ${why}` : ''}. It loads again on the next think`);
        }
    }
    /** Forgets the engine and its model, as after a crash: the next request makes both anew. */
    discard() {
        const engine = this._wllama;
        this._wllama = undefined;
        this._current = undefined;
        this._loaded = null;
        this._downloads.clear();
        void engine?.then((w) => w.exit()).catch(() => undefined);
    }
    /**
     * `model` on the GPU, as its settings say, loading it in place of the last one unless it is there already. Its
     * parallel thinks share its `contextLength` ({@link contextToLoad}).
     */
    load(model, report, signal) {
        const key = JSON.stringify(this.params(model));
        if (this._current?.model === model && this._current.key === key) {
            return this._current.ready;
        }
        const failed = this._failed.get(model);
        if (failed?.key === key) {
            return Promise.reject(failed.error);
        }
        const previous = this._current?.ready;
        // Started a step later, so the load can rename `current` as the cap it learns changes its params.
        const ready = Promise.resolve().then(async () => {
            await previous?.then((w) => w.exit(), () => undefined);
            this._loaded = null;
            const wllama = await this.wllama();
            // A stored model's cap is known before it loads; a downloading one's only once the store holds it whole,
            // so it loads again if the cap cuts its context.
            await this.readCap(model);
            const downloading = !this._caps.has(model);
            current.key = JSON.stringify(this.params(model));
            await this.start(wllama, model, report, signal);
            if (downloading) {
                await this.readCap(model);
                if (JSON.stringify(this.params(model)) !== current.key) {
                    await wllama.exit();
                    current.key = JSON.stringify(this.params(model));
                    await this.start(wllama, model, report);
                }
            }
            this._loaded = model;
            return wllama;
        });
        const current = { model, key, ready };
        this._current = current;
        // A failed load is tried again next time, unless it cannot load as its settings say ({@link _failed}).
        ready.catch(() => {
            if (this._current === current) {
                this._current = undefined;
            }
        });
        return ready;
    }
    /** Tokens each of `model`'s parallel thinks holds as it loads ({@link params}): held to its GGUF's cap once that is known. */
    slotContext(model) {
        const { n_ctx, n_parallel } = this.params(model);
        return n_ctx / n_parallel;
    }
    /** What `model` loads with, as its settings and its {@link contextCap} say. */
    params(model) {
        const settings = this._settings.get(model);
        // llama.cpp's `LLAMA_MAX_SEQ`: the engine fails to load with more.
        const parallel = Math.min(256, Math.max(1, settings?.maxParallel ?? 1));
        return {
            n_ctx: contextToLoad(settings?.contextLength ?? DEFAULT_CONTEXT, parallel, this._caps.get(model)),
            n_parallel: parallel,
            kv_unified: false,
            n_batch: 2 * PROMPT_CHUNK,
            n_ubatch: PROMPT_CHUNK,
            // Sliding-window layers keep only their last few hundred tokens, so a cached prompt could not be
            // taken up again once a reply ran past them: every think read its whole prompt anew. Keeping them whole lets
            // each think reuse what an earlier one read, at more cache memory.
            swa_full: true,
            n_cache_reuse: CACHE_REUSE_CHUNK,
            // The thought comes back apart from the answer, as `reasoning_content`.
            reasoning_format: 'deepseek',
            reasoning_budget_tokens: settings?.thinkingBudget ?? -1,
        };
    }
    /** Loads `model` as {@link params} says, from the store or the network, failing a load that left no model. */
    async start(wllama, model, report, signal) {
        const params = this.params(model);
        const stored = (await this.stored()).get(model);
        this._loadLines = [];
        try {
            if (stored?.complete) {
                report?.({ progress: 1, text: 'Loading on the GPU' });
                await wllama.loadModel(await openParts(wllama, stored), params);
            }
            else {
                // Not `useCache`: wllama's lookup throws while any split model in the store is half downloaded (one
                // engine's download beside another's load). Without it, the parts already stored are kept, and only the
                // rest download.
                // eslint-disable-next-line no-restricted-syntax -- wllama's own name
                await wllama.loadModelFromUrl(model, {
                    ...params,
                    useCache: false,
                    // A canceled download stops fetching; the load fails, and the next asks again.
                    signal,
                    progressCallback: ({ loaded, total }) => report?.({
                        progress: total > 0 ? loaded / total : 0,
                        text: loaded < total ? `Downloading ${gb(loaded)} of ${gb(total)} GB` : 'Loading on the GPU',
                    }),
                });
            }
            const failure = loadFailure(this._loadLines);
            if (failure) {
                throw new ModelLoadError(failure);
            }
            // A decision model answers in one step; a chat model that writes too slowly never finishes a think.
            if (!hasDecisionHead(wllama)) {
                report?.({ progress: 1, text: 'Checking its speed' });
                const perSecond = await tokensPerSecond(wllama);
                if (perSecond < MIN_TOKENS_PER_SECOND) {
                    throw new ModelLoadError(tooSlow(perSecond));
                }
            }
        }
        catch (err) {
            // A failed load leaves the engine started, and a started engine loads nothing more.
            await wllama.exit().catch(() => undefined);
            if (err instanceof ModelLoadError) {
                this._failed.set(model, { key: JSON.stringify(params), error: err });
            }
            throw err;
        }
    }
    /** Learns `model`'s {@link contextCap} from the header of its first part, once the store holds it whole. */
    async readCap(model) {
        const stored = (await this.stored()).get(model);
        const first = !this._caps.has(model) && stored?.complete ? stored.files.find((f) => f.metadata.originalURL === stored.parts[0]) : undefined;
        const blob = first && await (await this.wllama()).modelManager.cacheManager.open(first.name);
        if (blob) {
            this._caps.set(model, contextCap(await ggufMetadata(blob)));
        }
    }
    wllama() {
        this._wllama ??= (async () => {
            const { Wllama: Engine } = await importWllama();
            this._lines = [];
            const remember = (print) => (...args) => {
                const line = args.map(describe).join(' ');
                this._lines = [...this._lines, line].slice(-CRASH_LINES);
                if (LOAD_LINE.test(line)) {
                    this._loadLines = [...this._loadLines, line].slice(-CRASH_LINES);
                }
                print(...args);
            };
            const logger = { debug: () => undefined, log: remember(console.log), warn: remember(console.warn), error: remember(console.error) };
            return new Engine({ default: this._wasm }, { logger });
        })();
        return this._wllama;
    }
}
/** The page's engine for `model`: a decision model's own, so it decides beside the chat model instead of unloading it. */
function engineFor(model) {
    return BROWSER_DECISION_MODELS.includes(model) ? BrowserProvider.decisions : BrowserProvider.shared;
}
/**
 * Models in the page through wllama (`addWllama`): a model's id is one of ArcDirector's own ({@link Skaldic}) or a
 * GGUF's URL, Skaldic Gemma 4 E4B without one. Chat models run on {@link BrowserProvider.shared}, decision models
 * (Skaldic Laya) on {@link BrowserProvider.decisions}. Each starts downloading as it is added.
 */
export class Wllama extends ModelProvider {
    constructor(_config = {}) {
        super(_config.name ?? 'wllama', {
            chat: (req) => engineFor(req.model).chat(req),
            systemOne: (model) => engineFor(model).systemOne(model),
            configureModel: (model, settings) => engineFor(model).configureModel(model, settings),
            forgetModel: (model) => engineFor(model).forgetModel(model),
        }, _config);
        this._config = _config;
    }
    addModel(role, model) {
        const spec = typeof model === 'string' ? { id: model } : model;
        const id = browserModelURL(spec.id ?? DEFAULT_BROWSER_MODEL);
        super.addModel(role, { ...spec, id });
        // It downloads now, set up as it will run.
        void this.resolve(role).then(() => {
            const download = engineFor(id).download(id);
            if (this._config.loadingBar) {
                showLoadingBar(download, id, this._config.loadingBar);
            }
        }, () => undefined);
        return this;
    }
    /** What the page loads per think ({@link BrowserProvider.slotContext}). */
    slotContext(id) {
        return engineFor(id).slotContext(id);
    }
    catalog() {
        return Promise.resolve(BROWSER_DECISION_MODELS.map((id) => ({ id, type: 'decision' })));
    }
}
export const { add: addWllama, get: getWllama } = providerShortcuts(Wllama, 'wllama');
/**
 * A `fetch` that answers from the model in the page, as an OpenAI-style server would: chat completions as JSON, or a
 * stream of server-sent events whose cancel stops the model, and a decision model's System One answers
 * (`/systemone`). Anything else is not found, as on a server without it.
 */
export function inPageFetch(engine) {
    return async (input, init) => {
        const ready = engine();
        const url = String(input instanceof Request ? input.url : input);
        const route = url.endsWith('/chat/completions') ? 'chat' : url.endsWith('/systemone') ? 'systemone' : undefined;
        if (!route || init?.method !== 'POST' || !ready) {
            return new Response('not found', { status: 404 });
        }
        const body = JSON.parse(String(init.body));
        if (route === 'systemone') {
            return json(await (await ready).createSystemOne({ state: body['state'], questions: body['questions'] }));
        }
        const stop = new AbortController();
        init.signal?.addEventListener('abort', () => stop.abort(init.signal?.reason));
        const wllama = await ready;
        const params = { ...body, abortSignal: stop.signal };
        if (!body['stream']) {
            return json(await wllama.createChatCompletion({ ...params, stream: false }));
        }
        const chunks = (await wllama.createChatCompletion({ ...params, stream: true }))[Symbol.asyncIterator]();
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({
            async pull(controller) {
                const next = await chunks.next();
                if (next.done) {
                    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                    controller.close();
                    return;
                }
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(next.value)}\n\n`));
            },
            cancel() {
                stop.abort();
            },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
}
/** A logged value as text: an `Error`, or an `ErrorEvent` (a worker that died), by its message, not `[object …]`. */
function describe(value) {
    if (typeof value === 'object' && value !== null && 'message' in value) {
        const { message, filename, lineno } = value;
        return filename ? `${String(message)} (${String(filename)}:${String(lineno)})` : String(message);
    }
    return String(value);
}
/**
 * Why a load left no model to answer with, from the engine's {@link LOAD_LINE}s, or null when it loaded: wllama
 * resolves a load that llama.cpp failed, and the first request then aborts the engine. A model with no layer on the
 * GPU fails too: on the CPU it is far too slow to think with, and too big for the page's memory besides.
 */
export function loadFailure(lines) {
    const why = lines.join(' | ');
    if (lines.some((line) => OFFLOADED.exec(line)?.[1] === '0')) {
        return `the model in the page got no GPU, and on the CPU it is far too slow: ${why}`;
    }
    return lines.some((line) => line.includes('failed to load model')) ? `the model in the page could not load: ${why}` : null;
}
/** Whether the loaded model is a decision model: its GGUF names a decision head (Laya's). */
function hasDecisionHead(wllama) {
    return Object.keys(wllama.getModelMetadata().meta).some((key) => key.endsWith('.decision.type'));
}
/**
 * How fast the loaded model writes, in tokens a second, from a short reply: timed from its first token, so the GPU's
 * warm-up does not count against it. Zero when it wrote under two tokens in {@link SPEED_CHECK_MS}.
 */
async function tokensPerSecond(wllama) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), SPEED_CHECK_MS);
    const stamps = [];
    try {
        const chunks = await wllama.createChatCompletion({
            messages: [{ role: 'user', content: 'Count from 1 to 30.' }],
            max_tokens: SPEED_CHECK_TOKENS,
            stream: true,
            abortSignal: stop.signal,
        });
        for await (const chunk of chunks) {
            stamps.push(performance.now());
        }
    }
    catch (err) {
        if (!stop.signal.aborted) {
            throw err;
        }
    }
    finally {
        clearTimeout(timer);
    }
    const seconds = stamps.length < 2 ? 0 : (stamps[stamps.length - 1] - stamps[0]) / 1000;
    return seconds > 0 ? (stamps.length - 1) / seconds : 0;
}
/** What a player sees when the model writes `perSecond` tokens a second: too slow to think with, and what to do. */
function tooSlow(perSecond) {
    const speed = perSecond > 0 ? `${perSecond.toFixed(1)} words a second` : 'almost nothing';
    return `It writes too slowly in this browser to think with (${speed}).\n`
        + `Turn on graphics acceleration and close other tabs that use the graphics card. ${tryOtherBrowser()} Or run models in LM Studio instead.`;
}
/**
 * Tokens a model's cache holds in all (`n_ctx`): `contextLength`, at most `cap` ({@link contextCap}), split evenly among
 * its `parallel` thinks as LM Studio splits it ({@link contextPerSlot}), each share rounded down to whole
 * {@link CONTEXT_BLOCK}s, since llama.cpp would round it up past the cap. Each share is one block at least, so past
 * `cap / CONTEXT_BLOCK` thinks the whole goes over the cap.
 */
export function contextToLoad(contextLength, parallel, cap = null) {
    const share = contextPerSlot(Math.min(contextLength, cap ?? Infinity), parallel);
    return Math.max(1, Math.floor(share / CONTEXT_BLOCK)) * CONTEXT_BLOCK * parallel;
}
/**
 * The most tokens a model's cache may hold, all its thinks together, from its GGUF metadata, or null when it does not
 * say: past it, moving a reused cached chunk re-ropes the whole cache, every think's share, in one ggml-webgpu dispatch
 * of more workgroups than WebGPU allows (`Dispatch workgroup count X (65536) exceeds max compute workgroups per
 * dimension (65535)`), which kills the engine. ggml-webgpu does not split that dispatch (wllama 3.8.1). A whole number
 * of reuse chunks: 16 128 for the default browser model.
 */
export function contextCap(meta) {
    const arch = meta.get('general.architecture');
    const num = (key) => {
        const value = meta.get(`${String(arch)}.${key}`);
        return typeof value === 'number' ? value : 0;
    };
    const heads = num('attention.head_count_kv') || num('attention.head_count');
    const width = Math.max(num('attention.key_length'), num('attention.value_length')) || num('embedding_length') / (num('attention.head_count') || 1);
    if (!heads || !width) {
        return null;
    }
    return Math.floor(MAX_WORKGROUPS * WORKGROUP / (heads * width) / CACHE_REUSE_CHUNK) * CACHE_REUSE_CHUNK;
}
/** A model that cannot load as its settings say: loading it again the same way fails the same way. */
class ModelLoadError extends Error {
}
/** Whether `err` says the engine itself died, not just this request. */
function isCrash(err) {
    return err instanceof Error && (err.name === 'RuntimeError' || /has crashed|\(ABORT\)/.test(err.message));
}
/** A model's part URLs: the model itself, or every `-0000i-of-0000n.gguf` of a split one, first to last. */
function modelParts(model) {
    const split = /-(\d{5})-of-(\d{5})\.gguf$/.exec(model);
    if (!split) {
        return [model];
    }
    const count = Number(split[2]);
    return Array.from({ length: count }, (element, i) => model.replace(split[0], `-${String(i + 1).padStart(5, '0')}-of-${split[2]}.gguf`));
}
/**
 * The store's files as models, by URL (a split model's first part), each whole only when all of its parts are. A file
 * still downloading names no URL yet, so it belongs to none. wllama's own list throws on a split model with a part
 * missing instead, so one model half downloaded would hide every other.
 */
export function storedModels(files) {
    const models = new Map();
    for (const file of files) {
        const url = file.metadata.originalURL;
        if (!url) {
            continue;
        }
        const model = modelParts(url)[0];
        const entry = models.get(model) ?? { parts: modelParts(model), files: [], complete: false };
        entry.files.push(file);
        models.set(model, entry);
    }
    for (const entry of models.values()) {
        entry.complete = entry.parts.every((part) => entry.files.some((f) => f.metadata.originalURL === part && f.size === f.metadata.originalSize));
    }
    return models;
}
/** A whole stored model's parts, in order, to load. */
async function openParts(wllama, model) {
    return Promise.all(model.parts.map(async (part) => {
        const file = model.files.find((f) => f.metadata.originalURL === part);
        const blob = file && await wllama.modelManager.cacheManager.open(file.name);
        if (!blob) {
            throw new Error(`a part of the model is missing from the browser's storage: ${part}`);
        }
        return blob;
    }));
}
function json(value) {
    return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}
function gb(bytes) {
    return (bytes / 1e9).toFixed(1);
}
let adapter;
/** The GPU WebGPU gives, or null when there is no WebGPU or it gives none. */
function gpuAdapter() {
    const gpu = globalThis.navigator?.gpu;
    adapter ??= gpu ? gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null) : Promise.resolve(null);
    return adapter;
}
const FIREFOX = /Firefox\//;
function userAgent() {
    return globalThis.navigator?.userAgent ?? '';
}
/**
 * What to try when this browser cannot run models on the graphics card. Chrome and the rest of that family are sent
 * to Firefox; Firefox is sent to Chrome. On iOS every browser is WebKit underneath, so only a computer differs.
 */
function tryOtherBrowser() {
    const agent = userAgent();
    if (FIREFOX.test(agent)) {
        return 'Try Chrome.';
    }
    if (/iPhone|iPad|iPod|CriOS\/|FxiOS\//.test(agent)) {
        return 'Try a computer.';
    }
    return /Chrome\//.test(agent) ? 'Try Firefox.' : 'Try Chrome or Firefox.';
}
/** Whether wllama can run its WebGPU build here: it needs JSPI (`WebAssembly.Suspending`) and 64-bit memory. */
function fastWasm() {
    const wasm = globalThis.WebAssembly;
    if (!wasm?.Suspending) {
        return false;
    }
    try {
        new wasm.Memory({ address: 'i64', initial: BigInt(1) });
        return true;
    }
    catch {
        return false;
    }
}
function importWllama() {
    // Its package names no entry point that exists, so the built module is named outright.
    return import('@wllama/wllama/esm/index.js').catch(() => {
        throw new Error('BrowserProvider needs @wllama/wllama installed');
    });
}
//# sourceMappingURL=browser.js.map