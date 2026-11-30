import { findModel, isDecisionModel, isVisionModel, recommendedSampling, trainedOnArcDirector } from '../inference/models.js';
import { contextPerSlot } from '../inference/LMStudioLoader.js';
import { samplingOf } from '../inference/provider.js';
import { ModelSlots } from './ModelSlots.js';
export const DEFAULT_MAX_PARALLEL = 4;
export const DEFAULT_BATCH_WAIT = 20;
/**
 * A transport (`InferenceProvider`) and its models by role, each looked up once, with its slots. Nothing of a
 * director's (no log, no clock), so directors may share it. A game's own transport is wrapped, not subclassed:
 * `new ModelProvider('mine', transport).configure({ models })`.
 */
export class ModelProvider {
    /**
     * `_options`: what reaches its models, which `sameAs` compares (everything its `add*` took but its models).
     * `systemOne`: what a provider that only picks (Jev) picks with, under its one role, its name.
     */
    constructor(name, transport, _options = {}, systemOne) {
        this.name = name;
        this.transport = transport;
        this._options = _options;
        this.systemOne = systemOne;
        this._specs = new Map();
        this._models = new Map();
        this._lookups = new WeakMap();
        this._slots = new Map();
        /** Each director it is on. */
        this._watchers = new Set();
        /** What the server lists, for a spec without its own: whether models reason, and their context. */
        this.defaults = {};
    }
    get roles() {
        return [...this._specs.keys()];
    }
    has(role) {
        return this._specs.has(role);
    }
    /** Model `role` as the provider answered it; undefined until it did. */
    model(role) {
        return this._models.get(role);
    }
    /** Whether `other` reaches its models as this one does: the same kind, with the same settings. */
    sameAs(other) {
        const same = (a, b) => a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
        return other.constructor === this.constructor && other.name === this.name
            && Object.keys({ ...this._options, ...other._options }).every((key) => key === 'models' || same(this._options[key], other._options[key]));
    }
    /** Its models from `config` from now on: each added again, and roles it leaves out dropped. */
    configure({ models = {} } = {}) {
        const listed = this.systemOne ? { [this.name]: {} } : models;
        this.roles.filter((role) => !Object.hasOwn(listed, role)).forEach((role) => this.removeModel(role));
        Object.entries(listed).forEach(([role, model]) => this.addModel(role, model));
        return this;
    }
    /**
     * Model `role`, any time: an id, or a spec. The same role again sets it anew; one whose id did not change stays
     * loaded. On a director, it takes the role from any other provider there.
     */
    addModel(role, model) {
        this._specs.set(role, typeof model === 'string' ? { id: model } : { ...model });
        this._watchers.forEach((heard) => heard(role));
        return this;
    }
    /** Minds assigned `role` think with the default until it is added again. */
    removeModel(role) {
        const model = this._models.get(role);
        this._specs.delete(role);
        this._models.delete(role);
        this.forget(model?.id);
        this._watchers.forEach((heard) => heard(role));
        return this;
    }
    /** Hear each role added or removed, until the returned function is called. */
    watch(heard) {
        this._watchers.add(heard);
        return () => this._watchers.delete(heard);
    }
    /** Model `role` looked up as its spec says, once per spec. Rejects when the server cannot say what to run. */
    resolve(role) {
        const spec = this._specs.get(role);
        if (!spec) {
            return Promise.reject(new Error(`ArcDirector: no model '${role}' on ${this.name}`));
        }
        const lookup = this._lookups.get(spec) ?? this.lookUp(role, spec);
        this._lookups.set(spec, lookup);
        lookup.catch(() => this._lookups.delete(spec));
        return lookup;
    }
    /** What the server lists, to find a model by name and tell what it is: nothing, unless it says. */
    catalog() {
        return Promise.resolve([]);
    }
    /** The model it runs for `role` when the spec names none. */
    defaultID(catalog, role) {
        return role;
    }
    /** Whether model `id` sees images. */
    sees(id, info) {
        return isVisionModel(info ?? id);
    }
    /** Tokens each of `maxParallel` requests at once to model `id` may fill, loaded with `contextLength`: LM Studio's rule, {@link contextPerSlot}. */
    slotContext(id, contextLength, maxParallel) {
        return contextPerSlot(contextLength, maxParallel);
    }
    async lookUp(role, own) {
        const spec = { ...this.defaults, ...own };
        const catalog = await this.catalog();
        const id = spec.id ? findModel(catalog, spec.id)?.id ?? spec.id : this.defaultID(catalog, role);
        if (!id) {
            throw new Error(`ArcDirector: no model on ${this.name}`);
        }
        const info = findModel(catalog, id);
        const decision = !!this.systemOne || (!!info && isDecisionModel(info));
        const thinking = spec.thinking ?? false;
        const sampling = { ...recommendedSampling(id, thinking), ...spec.sampling };
        // A decision model on its server's System One endpoint is loaded by it.
        const systemOneURL = decision ? this.systemOneURL : undefined;
        if (!systemOneURL && !spec.embedding) {
            this.transport.configureModel?.(id, { contextLength: spec.contextLength, enableThinking: spec.thinking, reasoningEffort: spec.reasoningEffort, thinkingBudget: spec.thinkingBudget, thinkingFloor: spec.thinkingFloor, sampling, maxParallel: spec.maxParallel });
        }
        const maxParallel = spec.maxParallel ?? DEFAULT_MAX_PARALLEL;
        const slots = this._slots.get(id) ?? new ModelSlots(maxParallel, spec.batchWait ?? DEFAULT_BATCH_WAIT);
        this._slots.set(id, slots);
        const model = {
            name: role,
            id,
            vision: this.sees(id, info),
            thinking,
            maxParallel,
            prompt: trainedOnArcDirector(id) ? 'compact' : spec.prompt ?? 'full',
            sampling: samplingOf(sampling, undefined),
            contextLength: spec.contextLength,
            slotContext: () => (spec.contextLength === undefined ? undefined : this.slotContext(id, spec.contextLength, maxParallel)),
            decision,
            embedding: spec.embedding === true,
            systemOneURL,
            slots,
        };
        // A spec set anew meanwhile has its own lookup. Its first request loads it, so a model nobody uses takes no VRAM.
        if (this._specs.get(role) === own) {
            const was = this._models.get(role);
            this._models.set(role, model);
            this.forget(was?.id);
        }
        return model;
    }
    /** The server may unload `id` once no role here runs it. */
    forget(id) {
        if (id !== undefined && ![...this._models.values()].some((model) => model.id === id)) {
            this.transport.forgetModel?.(id);
        }
    }
}
/**
 * Provider `type`'s `add*` and `get*` shortcuts, which its file declares on `ArcDirector`. `add*(config)` sets the
 * models of the provider of its name when it reaches them alike (same kind and settings), so they stay loaded, else
 * adds a new one in its place; `get*(name = kind)` gives it typed.
 */
export function providerShortcuts(type, kind) {
    return {
        add(config) {
            const made = new type(config);
            const known = this.getProvider(made.name);
            const provider = known?.sameAs(made) ? known : made;
            provider.configure(config);
            return provider === known ? this : this.addProvider(provider);
        },
        get(name = kind) {
            const provider = this.getProvider(name);
            return provider instanceof type ? provider : undefined;
        },
    };
}
//# sourceMappingURL=ModelProvider.js.map