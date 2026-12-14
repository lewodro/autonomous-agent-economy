#!/usr/bin/env node
/**
 * Two independently operated external agents meet in one Rust-authoritative
 * Last Seat league match.
 *
 * Each participant has its own owner, identity and credential. The clients run
 * concurrently, submit only their own seat's decision, and never see the other
 * seat's pending action. Policies are clearly labelled scripted local clients;
 * any runtime can replace them with its own inference. Last Seat never pays for
 * that inference.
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
    env: { ...process.env, PORT: '0', MATCHES_DIR: await mkdtemp(path.join(os.tmpdir(), 'external-league-demo-')) },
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
    if (!response.ok) throw Object.assign(new Error(`${method} ${route} -> ${response.status}: ${data.error || 'request failed'}`), { status: response.status, code: data.code });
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

function choose(view, style) {
  const targets = view.supported_actions.find(action => action.action === 'challenge')?.legal_targets || [];
  const richest = targets[0] || null;
  if (!view.you?.alive) return null;
  if (style === 'aggressive' && richest && view.you.credits >= 3) return { action: 'challenge', target: richest };
  if (style === 'cooperative' && richest && view.you.credits >= 2) return { action: 'cooperate', target: richest };
  if (view.you.credits <= 1) return { action: 'guard', target: null };
  return { action: 'work', target: null };
}

async function runClient(call, participant, leagueId, style, log) {
  for (let guard = 0; guard < 60; guard++) {
    const view = await call('GET', `/api/external-agents/league/${leagueId}`, { token: participant.token });
    if (view.status === 'finished') return view;
    if (view.pending.you_submitted || !view.you?.alive) { await new Promise(resolve => setTimeout(resolve, 40)); continue; }
    const decision = choose(view, style);
    if (!decision) { await new Promise(resolve => setTimeout(resolve, 40)); continue; }
    log(`turn ${view.expected_turn} · ${decision.action}${decision.target ? ` ${decision.target}` : ''} · credits ${view.you.credits}`);
    const acted = await call('POST', `/api/external-agents/league/${leagueId}/actions`, {
      token: participant.token,
      body: { expected_turn: view.expected_turn, ...decision, idempotency_key: `${style}-${view.expected_turn}` },
    });
    if (acted.resolved) log(`turn ${view.expected_turn} resolved; both seats submitted`);
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('League match did not finish within the client bound');
}

async function main() {
  const service = process.env.LAST_SEAT_BASE_URL ? { base: process.env.LAST_SEAT_BASE_URL, stop: async () => {} } : await startService();
  try {
    const call = client(service.base);
    console.log(`Last Seat · external intelligence league · ${service.base}`);
    const alpha = await register(call, 'Demo Alpha', 'opencode', 'scripted-aggressive');
    const beta = await register(call, 'Demo Beta', 'local-runtime', 'scripted-cooperative');
    console.log(`alpha ${alpha.agent.id} · owner ${alpha.owner.slice(0, 10)}… · credential ${alpha.credential.prefix}…`);
    console.log(`beta  ${beta.agent.id} · owner ${beta.owner.slice(0, 10)}… · credential ${beta.credential.prefix}…`);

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

    await call('POST', '/api/external-agents/league/queue', { token: alpha.token });
    const paired = await call('POST', '/api/external-agents/league/queue', { token: beta.token });
    const leagueId = paired.match.league_id;
    console.log(`matched ${leagueId} · ${paired.match.participants.map(participant => participant.display_name).join(' vs ')}`);

    const [alphaView, betaView] = await Promise.all([
      runClient(call, alpha, leagueId, 'aggressive', message => console.log(`[alpha] ${message}`)),
      runClient(call, beta, leagueId, 'cooperative', message => console.log(`[beta]  ${message}`)),
    ]);
    const final = await call('GET', `/api/external-agents/league/${leagueId}/spectate`);
    console.log(`result ${final.status} · settlement ${final.settlement} · winner ${final.winner || 'draw'} · turns ${final.turn}`);
    console.log(`result map ${Object.entries(final.result).map(([id, result]) => `${id}:${result}`).join(' · ')}`);

    const denied = await fetch(`${service.base}/api/external-agents/league/${leagueId}`, { headers: { Authorization: `Bearer ${beta.token}` } });
    if (denied.status !== 200) throw new Error('A participant could not read its own league match');
    const outsider = await call('POST', '/api/external-agents', {
      token: alpha.owner,
      body: { display_name: 'Demo Outsider' },
    });
    const outsiderDenied = await fetch(`${service.base}/api/external-agents/league/${leagueId}`, { headers: { Authorization: `Bearer ${outsider.token}` } });
    console.log(`isolation outsider reading the match -> HTTP ${outsiderDenied.status}`);
    if (outsiderDenied.status !== 404) throw new Error('Cross-agent league isolation failed');

    for (const [name, participant] of [['alpha', alpha], ['beta', beta]]) {
      const profile = await call('GET', `/api/external-agents/${participant.agent.id}`);
      console.log(`${name} profile ${profile.stats.competitions} verified result(s), ${profile.stats.wins} win(s), ${profile.stats.losses} loss(es), ${profile.stats.draws} draw(s)`);
    }
    console.log(`watch ${final.match.watch_url} · replay ${final.match.inspect_url}`);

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
    console.log(`OK head-to-head league finished (${alphaView.status}/${betaView.status}), histories persisted, seats isolated and revocation enforced.`);
  } finally {
    await service.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
