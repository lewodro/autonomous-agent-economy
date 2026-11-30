import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateProviderTransport } from './provider-transport.js';

/**
 * Thin, provider-independent adapter between Last Seat and the pinned ArcDirector core.
 *
 * ArcDirector is the *mind*: it receives bounded public observations, thinks with a
 * configured inference provider, and enacts an Arc of host verbs. Those verbs are
 * intents only. Last Seat still validates every action through its own authoritative
 * engine; this module has no access to wallets, accounts, inventory or treasury.
 *
 * Everything is inert unless ENABLE_ARCDIRECTOR=1 is set on the server process.
 */

const MAX_TELEMETRY = 200;
const MAX_AGENTS = 20;
const ID = /^[A-Za-z0-9_-]{1,96}$/;
const VERB_DESCRIPTIONS = Object.freeze({
  arena: {
    work: { help: 'Work one turn to earn credits safely.', args: {} },
    guard: { help: 'Guard your seat against a challenge.', args: {} },
    challenge: { help: 'Challenge another living agent.', args: { target: 'string?' } },
    cooperate: { help: 'Offer cooperation to another living agent.', args: { target: 'string?' } },
  },
  world: {
    observe: { help: 'Look around and notice nearby agents and landmarks.', args: {} },
    navigate: { help: 'Walk to a named landmark.', args: { landmark: 'string?' } },
    explore: { help: 'Walk to a new part of the world.', args: {} },
    inspect: { help: 'Inspect the resource nearest to you.', args: {} },
    gather: { help: 'Gather a nearby resource node.', args: { node_id: 'string?' } },
    inspect_inventory: { help: 'Review what you are carrying.', args: {} },
    interact: { help: 'Approach another agent.', args: { agent_id: 'string?' } },
    wait: { help: 'Wait and reconsider the current plan.', args: {} },
  },
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const safeId = (value) => ID.test(value) ? value : 'invalid';
const clampText = (value, max = 240) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

function providerSettings() {
  const provider = ['ollama', 'http', 'fake'].includes(process.env.ARC_DIRECTOR_PROVIDER)
    ? process.env.ARC_DIRECTOR_PROVIDER : 'ollama';
  const model = clampText(process.env.ARC_DIRECTOR_MODEL || 'qwen2.5-coder:7b', 96) || 'qwen2.5-coder:7b';
  const timeoutMs = Number(process.env.ARC_DIRECTOR_TIMEOUT_MS) || 12_000;
  const maxParallel = Math.min(8, Math.max(1, Number(process.env.ARC_DIRECTOR_MAX_PARALLEL) || 1));
  return { provider, model, timeoutMs, maxParallel };
}

function observationSummary(observation, agentId) {
  const agents = Array.isArray(observation?.agents) ? observation.agents : [];
  const self = agents.find((agent) => agent?.id === agentId) || {};
  const others = agents.filter((agent) => agent?.id !== agentId && agent?.alive !== false).slice(0, 8);
  return [
    `Public world turn: ${Number(observation?.turn) || 0}.`,
    `Your public state: credits ${Number(self.credits) || 0}, alive ${self.alive !== false}.`,
    `Other living agents: ${others.map((agent) => `${agent.id} (${Number(agent.credits) || 0} credits)`).join(', ') || 'none'}.`,
    `Last public result: ${clampText(observation?.last_result, 120) || 'none'}.`,
  ].join(' ');
}

function sightFor(observation, agentId) {
  const agents = Array.isArray(observation?.agents) ? observation.agents : [];
  const self = agents.find((agent) => agent?.id === agentId) || {};
  const objects = agents.filter((agent) => agent?.id !== agentId && agent?.alive !== false).slice(0, 8).map((agent) => ({
    id: agent.id,
    point: { x: Number(agent.x) || 0, y: Number(agent.y) || 0 },
    tags: ['character'],
    label: clampText(agent.name || agent.id, 48),
    note: `${Number(agent.credits) || 0} credits`,
  }));
  for (const node of (Array.isArray(observation?.nodes) ? observation.nodes : []).slice(0, 8)) {
    objects.push({
      id: node.id,
      point: { x: Number(node.position?.x) || 0, y: Number(node.position?.y) || 0 },
      tags: ['item', 'landmark'],
      label: clampText(node.label || node.id, 48),
      note: node.available === false ? 'currently respawning' : 'available to gather',
    });
  }
  return { self: { id: agentId, point: { x: Number(self.x) || 0, y: Number(self.y) || 0 } }, objects };
}

/** The one shared runtime: one compiled ArcDirector core, one model, many bounded minds. */
export class ArcDirectorRuntime {
  constructor({ directory = process.env.ARC_DIRECTOR_CAST_DIR || path.resolve('matches/arcdirector') } = {}) {
    this.directory = directory;
    this.ready = null;
    this.arc = null;
    this.settings = providerSettings();
    this.directors = new Map();
    this.worldControllers = new Map();
    this.telemetry = [];
    this.chain = Promise.resolve();
    this.pending = 0;
    this.lastThinkAt = new Map();
    this.writes = Promise.resolve();
  }

  async init() {
    if (!this.ready) {
      this.ready = (async () => {
        // Pin the vendored build; never resolve an arbitrary package at runtime.
        this.arc = await import('../vendor/arcdirector/dist/index.js');
        if (typeof this.arc.ArcDirector !== 'function') throw new Error('Vendored ArcDirector core is invalid');
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
      })();
    }
    return this.ready;
  }

  status() {
    return {
      enabled: true,
      provider: this.settings.provider,
      model: this.settings.model,
      max_parallel: this.settings.maxParallel,
      minds: [...this.directors.values()].map(({ id, mode }) => ({ agent_id: id, mode })),
      recent: this.telemetry.slice(-60),
    };
  }

  record(entry) {
    this.telemetry.push({ at: new Date().toISOString(), ...entry });
    if (this.telemetry.length > MAX_TELEMETRY) this.telemetry.splice(0, this.telemetry.length - MAX_TELEMETRY);
  }

  /**
   * Serialize model calls, stagger agents, and bound both queue and think time.
   * A stuck provider can never accumulate an unbounded backlog of decisions.
   */
  serialized(agentId, task) {
    if (this.pending >= 20) return Promise.reject(new Error('ArcDirector queue full'));
    const enqueuedAt = Date.now();
    const budget = Math.min(60_000, Math.max(1_000, this.settings.timeoutMs + 5_000));
    this.pending++;
    const run = this.chain.then(async () => {
      if (Date.now() - enqueuedAt > budget) throw new Error('ArcDirector think expired in queue');
      const stagger = Math.min(5_000, Math.max(0, Number(process.env.ARC_DIRECTOR_STAGGER_MS) || 0));
      const wait = (this.lastThinkAt.get(agentId) ?? 0) + stagger - Date.now();
      if (wait > 0) await delay(wait);
      let timer;
      try {
        const result = await Promise.race([
          task(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('ArcDirector think timed out')), budget); }),
        ]);
        return result;
      } finally {
        clearTimeout(timer);
        this.lastThinkAt.set(agentId, Date.now());
      }
    });
    this.chain = run.catch(() => {});
    return run.finally(() => { this.pending--; });
  }

  configureProvider(director) {
    const { provider, model, timeoutMs, maxParallel } = this.settings;
    const models = { main: { id: model, maxParallel, maxTokens: 192 } };
    if (provider === 'ollama') {
      const baseURL = process.env.ARC_DIRECTOR_OLLAMA_URL || 'http://127.0.0.1:11434/v1';
      validateProviderTransport(baseURL);
      return director.addOllama({ baseURL, timeoutMs, enableThinking: false, models });
    }
    if (provider === 'http') {
      const baseURL = process.env.ARC_DIRECTOR_BASE_URL;
      if (!baseURL) throw new Error('ARC_DIRECTOR_BASE_URL is required for the http provider');
      validateProviderTransport(baseURL);
      const keyEnv = process.env.ARC_DIRECTOR_API_KEY_ENV;
      const apiKey = keyEnv ? process.env[keyEnv] : undefined;
      return director.addHttp({ baseURL, timeoutMs, enableThinking: false, apiKey, models });
    }
    return director.addFake({
      models,
      chat: (req) => {
        const text = JSON.stringify(req.messages);
        const verb = text.includes('Mode: world') ? 'observe' : 'work';
        return { content: JSON.stringify({ steps: [{ verb }] }), toolCalls: [] };
      },
    });
  }

  async directorFor({ id, mode, profile, observation, verbs: requestedVerbs }) {
    if (!ID.test(id) || !['arena', 'world'].includes(mode)) throw new Error('Invalid ArcDirector mind identity');
    const key = `${mode}:${id}`;
    const existing = this.directors.get(key);
    if (existing) {
      existing.ctx.observation = observation;
      existing.ctx.agentId = id;
      return existing;
    }
    await this.init();
    const { ArcDirector } = this.arc;
    const ctx = { agentId: id, observation, mode };
    const allVerbs = VERB_DESCRIPTIONS[mode];
    const verbs = Object.fromEntries((Array.isArray(requestedVerbs) && requestedVerbs.length
      ? requestedVerbs.filter((verb) => Object.hasOwn(allVerbs, verb))
      : Object.keys(allVerbs)).map((verb) => [verb, allVerbs[verb]]));
    // Schemas only: no verb handler is installed. thinkNow({enact:false}) returns the
    // generated Arc without letting ArcDirector touch game state; Last Seat maps it to
    // a validated action request and its own authoritative services execute it.
    const builder = new ArcDirector()
      .withPriorityThinkQueue({ processInterval: 0, rethinkInterval: 3_600 })
      .withVerbs((v) => {
        for (const [verb, spec] of Object.entries(verbs)) v.add(verb, spec);
      })
      .withDefaultKit({ verbs: Object.keys(verbs), tools: [] })
      .withContext(() => ctx)
      .withSight({ look: (hostCtx) => sightFor(hostCtx.observation, hostCtx.agentId) })
      .onLog((entry) => {
        if (entry.error) this.record({ mode, agent_id: id, kind: 'inference_error', reason: clampText(entry.message, 200) });
      })
      .addCharacter({
        id,
        mind: {
          model: 'main', toolRounds: 0, repairRetries: 1, strategicInterval: 0,
          skipStrategic: true, skipStart: true, minThinkInterval: 0,
        },
        identity: {
          role: clampText(profile?.personality || profile?.strategy || 'balanced', 64) || 'balanced',
          traits: [clampText(profile?.strategy || 'balanced', 32) || 'balanced'],
        },
        goals: [{ text: clampText(profile?.prompt || profile?.goal || 'Contribute to the shared world', 240), priority: 1 }],
        memories: [{ text: 'You act in a shared persistent world. Your action is a request; the server decides whether it succeeds.', pinned: true }],
      });
    this.configureProvider(builder);
    await builder.connect();
    const restored = await this.restoreCast(key, builder);
    if (restored) this.record({ mode, agent_id: id, kind: 'memory_restored' });
    const record = { id, mode, ctx, director: builder, character: builder.character(id), verbs: Object.keys(verbs) };
    this.directors.set(key, record);
    if (this.directors.size > MAX_AGENTS) {
      const oldest = this.directors.keys().next().value;
      this.directors.get(oldest)?.director.dispose();
      this.directors.delete(oldest);
    }
    return record;
  }

  castFile(key) {
    return path.join(this.directory, `${safeId(key.replace(/:/g, '-'))}.json`);
  }

  async restoreCast(key, director) {
    try {
      const raw = await readFile(this.castFile(key), 'utf8');
      if (raw.length > 2_000_000) return false;
      director.restoreCast(JSON.parse(raw));
      return true;
    } catch {
      return false;
    }
  }

  persistCast(key, director) {
    const file = this.castFile(key);
    this.writes = this.writes.then(async () => {
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(director.exportCast()), { mode: 0o600 });
      await rename(temp, file);
    }).catch(() => {});
  }

  async think({ id, mode, profile, observation, about, verbs }) {
    await this.init();
    const record = await this.directorFor({ id, mode, profile, observation, verbs });
    const started = Date.now();
    const arc = await this.serialized(id, () => record.character.mind.thinkNow({
      now: Date.now() / 1000,
      about: clampText(about || `Mode: ${mode}. ${observationSummary(observation, id)}`, 1200),
      enact: false,
    }));
    const allowed = record.verbs;
    const steps = (Array.isArray(arc) ? arc : []).slice(0, 6)
      .filter((step) => allowed.includes(step?.verb))
      .map((step) => ({ verb: step.verb, args: structuredClone(step.args || {}) }));
    this.persistCast(`${mode}:${id}`, record.director);
    this.record({
      mode, agent_id: id, kind: 'decision',
      arc: steps,
      decision_ms: Date.now() - started,
      provider: this.settings.provider,
      model: this.settings.model,
    });
    return steps;
  }
}

let SHARED = null;
export function sharedRuntime() {
  if (!SHARED) SHARED = new ArcDirectorRuntime();
  return SHARED;
}
/** Test-only reset: drops cached compiled module state and mind casts. Never used by the server. */
export function resetSharedRuntimeForTests() {
  SHARED = null;
}
