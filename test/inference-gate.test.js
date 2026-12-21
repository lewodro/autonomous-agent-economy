import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpModelAdapter, InferenceBudget, InferenceGate } from '../service/model-adapter.js';

const profile = id => ({ id, provider: 'openai-compatible', model: 'test', prompt: '', personality: '',
  inference: { timeout_ms: 1_000, max_tokens: 16, max_requests: 10, retries: 0 } });

const okResponse = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ action: 'work', target: null }) } }] }), { status: 200 });

test('the inference gate bounds concurrency and refuses work beyond its queue', async () => {
  const gate = new InferenceGate({ concurrency: 2, maxQueue: 1 });
  assert.equal(await gate.acquire(), true);
  assert.equal(await gate.acquire(), true);
  const queued = gate.acquire();
  assert.equal(await gate.acquire(), false, 'a full queue applies backpressure instead of growing');
  gate.release();
  assert.equal(await queued, true);
  gate.release(); gate.release();
  assert.deepEqual(gate.view(), { concurrency: 2, max_queue: 1, active: 0, queued: 0 });
});

test('identical in-flight observations share one provider request', async () => {
  const prior = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; await new Promise(resolve => setTimeout(resolve, 25)); return okResponse(); };
  try {
    const gate = new InferenceGate({ concurrency: 4 });
    const adapter = new HttpModelAdapter(profile('a'), new InferenceBudget({ requests: 10, tokens: 10_000 }), { gate });
    const observation = { turn: 1, agents: [{ id: 'a', alive: true }] };
    const [first, second] = await Promise.all([adapter.decide(observation), adapter.decide(observation)]);
    assert.equal(calls, 1, 'one billable request for two identical decisions');
    assert.deepEqual(first, second);
    assert.equal(adapter.inflight.size, 0, 'the dedup map only holds in-flight work');
  } finally { globalThis.fetch = prior; }
});

test('a failing provider opens a circuit breaker and recovers after its cooldown', async () => {
  const prior = globalThis.fetch;
  let calls = 0, now = 1_000;
  globalThis.fetch = async () => { calls += 1; throw new TypeError('network down'); };
  try {
    const gate = new InferenceGate({ concurrency: 4, now: () => now });
    const adapter = new HttpModelAdapter(profile('a'), new InferenceBudget({ requests: 10, tokens: 10_000 }), { gate });
    for (let attempt = 0; attempt < 3; attempt++) assert.equal((await adapter.decide({ turn: attempt })).action, 'guard');
    assert.equal(calls, 3);
    assert.equal((await adapter.decide({ turn: 4 })).action, 'guard');
    assert.equal(calls, 3, 'an open breaker skips the provider entirely');
    now += 31_000;
    globalThis.fetch = async () => { calls += 1; return okResponse(); };
    assert.equal((await adapter.decide({ turn: 5 })).action, 'work');
    assert.equal(calls, 4, 'the breaker closes after its cooldown');
  } finally { globalThis.fetch = prior; }
});
