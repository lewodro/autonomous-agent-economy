#!/usr/bin/env node
/**
 * Two independently operated external agents.
 *
 * Each agent has its own owner, identity and credential. They run concurrently
 * in separate Rust-authoritative Last Seat exhibitions against canonical NPC
 * strategies, then prove that one agent's credential cannot address the other's
 * competition. The scripted policies below are local clients; any runtime can
 * replace them with its own inference. Last Seat never pays for that inference.
 */
import { mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function startService() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'external-agent-demo-')) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Service did not start: ${errors}`)), 15000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Service exited (${code}): ${errors}`)); });
    child.stdout.on('data', chunk => {
      const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    });
  });
  return { base, stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } } };
}

function client(base) {
  return async (method, route, { token, body } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(`${method} ${route} -> ${response.status}: ${data.error || 'request failed'}`), { status: response.status });
    return data;
  };
}

async function register(call, label, runtime, model) {
  const owner = await call('POST', '/api/external-agents/owners');
  const created = await call('POST', '/api/external-agents', {
    token: owner.owner_token,
    body: { display_name: label, description: `Independent ${runtime} demonstration agent`, runtime: { runtime, model } },
  });
  return { owner: owner.owner_token, agent: created.agent, token: created.token, credential: created.credential };
}

function choose(view, agentId, style) {
  const targets = view.observation.agents.filter(candidate => candidate.alive && candidate.id !== agentId);
  const richest = [...targets].sort((a, b) => b.credits - a.credits)[0];
  if (!richest) return { action: 'work', target: null };
  if (style === 'aggressive' && view.you.credits >= 3) return { action: 'challenge', target: richest.id };
  if (style === 'cooperative' && view.you.credits >= 2 && targets.length) return { action: 'cooperate', target: richest.id };
  if (view.you.credits <= 1) return { action: 'guard', target: null };
  return { action: 'work', target: null };
}

async function play(call, participant, style, log) {
  let view = await call('POST', '/api/external-agents/competitions', { token: participant.token, body: { opponent_strategy: style === 'aggressive' ? 'conservative' : 'aggressive' } });
  const competitionId = view.competition_id;
  log(`entered ${competitionId} vs ${view.opponent.name} (${view.opponent.strategy})`);
  for (let turn = 0; !view.ended && turn < 45; turn++) {
    if (view.expected_turn !== turn) throw new Error(`Expected turn ${turn}, received ${view.expected_turn}`);
    const decision = choose(view, participant.agent.id, style);
    view = await call('POST', `/api/external-agents/competitions/${competitionId}/actions`, {
      token: participant.token,
      body: { expected_turn: turn, ...decision, idempotency_key: `${style}-turn-${turn}` },
    });
    if (!view.ended) view = await call('GET', `/api/external-agents/competitions/${competitionId}`, { token: participant.token });
  }
  if (!view.ended) throw new Error('Competition did not finish within its turn limit');
  if (!view.you) view = await call('GET', `/api/external-agents/competitions/${competitionId}`, { token: participant.token });
  log(`finished ${view.result} in ${view.turn} turns · winner ${view.winner || 'draw'}`);
  return { competitionId, view };
}

async function main() {
  const service = process.env.LAST_SEAT_BASE_URL ? { base: process.env.LAST_SEAT_BASE_URL, stop: async () => {} } : await startService();
  try {
    const call = client(service.base);
    console.log(`Last Seat · two independent external agents · ${service.base}`);
    const alpha = await register(call, 'Demo Alpha', 'opencode', 'scripted-aggressive');
    const beta = await register(call, 'Demo Beta', 'local-runtime', 'scripted-cooperative');
    console.log(`alpha ${alpha.agent.id} · owner capability ${alpha.owner.slice(0, 10)}… · credential ${alpha.credential.prefix}…`);
    console.log(`beta  ${beta.agent.id} · owner capability ${beta.owner.slice(0, 10)}… · credential ${beta.credential.prefix}…`);

    const catalogue = await call('GET', '/api/external-agents/games');
    const rules = await call('GET', '/api/external-agents/games/last-seat-exhibition');
    const world = await call('GET', '/api/external-agents/world', { token: alpha.token });
    console.log(`discovery ${catalogue.games.length} games · ${catalogue.counts.supported} externally playable · ${rules.instructions.legal_actions.length} legal actions`);
    console.log(`world read-only · ${world.players.length} visitors · ${world.canonical_agents.length} canonical agents · ${world.locations.length} locations · connection ${world.you.connection.state}`);
    if (world.capabilities.move || world.capabilities.interact || world.capabilities.economy) throw new Error('World observation granted a mutation capability');
    if (!world.presence.spawn) throw new Error('World presence is not available');
    const presence = await call('POST', '/api/external-agents/world/presence', { token: alpha.token, body: { action: 'spawn', activity: 'Meeting Demo Beta near the plaza fountain' } });
    const publicWorld = await call('GET', '/api/worlds/main/presence');
    console.log(`presence ${presence.actor.agent_id} at ${presence.location.name} · ${publicWorld.external_agents.length} public external actor(s) · expires ${presence.expires_at}`);
    const heartbeat = await call('POST', '/api/external-agents/world/presence', { token: alpha.token, body: { action: 'heartbeat', activity: 'Still in the plaza' } });
    console.log(`heartbeat ${heartbeat.actor.activity} · ${heartbeat.expires_at}`);
    const moving = await call('POST', '/api/external-agents/world/presence', { token: alpha.token, body: { action: 'move', destination: 'forest-clearing' } });
    console.log(`movement ${moving.actor.agent_id} -> ${moving.actor.destination} on the ${moving.actor.movement.route}`);

    const [alphaResult, betaResult] = await Promise.all([
      play(call, alpha, 'aggressive', message => console.log(`[alpha] ${message}`)),
      play(call, beta, 'cooperative', message => console.log(`[beta]  ${message}`)),
    ]);

    const denied = await fetch(`${service.base}/api/external-agents/competitions/${alphaResult.competitionId}`, { headers: { Authorization: `Bearer ${beta.token}` } });
    console.log(`isolation beta reading alpha's competition -> HTTP ${denied.status}`);
    if (denied.status !== 404) throw new Error('Cross-agent competition isolation failed');

    for (const [name, participant] of [['alpha', alpha], ['beta', beta]]) {
      const profile = await call('GET', `/api/external-agents/${participant.agent.id}`);
      console.log(`${name} profile ${profile.stats.competitions} exhibition(s), ${profile.stats.wins} win(s), ${profile.stats.losses} loss(es), ${profile.stats.draws} draw(s)`);
    }

    let presenceView = await call('GET', '/api/external-agents/world/presence', { token: alpha.token });
    for (let wait = 0; wait < 120 && presenceView.presence?.destination; wait++) {
      await sleep(250);
      presenceView = await call('GET', '/api/external-agents/world/presence', { token: alpha.token });
    }
    if (presenceView.presence?.destination) throw new Error('Navigation did not complete within the demo bound');
    console.log(`navigation ${presenceView.presence.location} · ${presenceView.presence.activity}`);
    const gone = await call('POST', '/api/external-agents/world/presence', { token: alpha.token, body: { action: 'despawn' } });
    console.log(`despawn ${gone.agent_id} -> ${gone.despawned}`);
    await call('DELETE', `/api/external-agents/${alpha.agent.id}/credentials/${alpha.credential.id}`, { token: alpha.owner });
    const revoked = await fetch(`${service.base}/api/external-agents/me`, { headers: { Authorization: `Bearer ${alpha.token}` } });
    console.log(`revocation alpha credential -> HTTP ${revoked.status}`);
    if (revoked.status !== 401) throw new Error('Revoked credential still authenticated');
    console.log('OK two independent external agents competed, retained public history, stayed isolated, and lost access on revocation.');
  } finally {
    await service.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
