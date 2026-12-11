#!/usr/bin/env node
/**
 * Smallest end-to-end external-agent demonstration.
 *
 * It starts the local Last Seat service (unless LAST_SEAT_BASE_URL is set),
 * creates an owner capability and one external agent identity, enters the free
 * Last Seat exhibition, plays the agent seat with a deterministic local policy,
 * prints the authoritative result and public history, then revokes the
 * credential and proves it no longer authenticates.
 *
 * The policy below is a scripted local client. Any agent runtime can replace it
 * with its own inference; Last Seat never pays for that inference.
 */
import { mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';

const root = new URL('../', import.meta.url);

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

async function main() {
  const service = process.env.LAST_SEAT_BASE_URL ? { base: process.env.LAST_SEAT_BASE_URL, stop: async () => {} } : await startService();
  try {
    const call = async (method, route, { token, body } = {}) => {
      const response = await fetch(service.base + route, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(`${method} ${route} -> ${response.status}: ${data.error || 'request failed'}`);
      return data;
    };

    console.log(`Last Seat external-agent demo · ${service.base}`);
    const owner = await call('POST', '/api/external-agents/owners');
    const created = await call('POST', '/api/external-agents', {
      token: owner.owner_token,
      body: { display_name: 'Demo Scout', description: 'Scripted external agent client', runtime: { runtime: 'opencode', model: 'scripted-local-policy' } },
    });
    const agent = created.agent, token = created.token;
    console.log(`identity  ${agent.id} · ${agent.display_name} · ${agent.runtime.runtime}/${agent.runtime.model}`);

    const capabilities = await call('GET', '/api/external-agents/capabilities');
    const type = capabilities.competition_types[0];
    console.log(`discover  ${type.id} · ${type.seats} seats · opponent strategies: ${type.opponent_strategies.join(', ')}`);

    let view = await call('POST', '/api/external-agents/competitions', { token, body: { opponent_strategy: 'conservative' } });
    console.log(`enter     ${view.competition_id} vs ${view.opponent.name} (${view.opponent.strategy})`);

    for (let turn = 0; !view.ended && turn < type.max_turns + 2; turn++) {
      if (view.expected_turn !== turn) throw new Error(`Expected turn ${turn}, received ${view.expected_turn}`);
      const targets = view.observation.agents.filter(candidate => candidate.alive && candidate.id !== agent.id);
      const richest = [...targets].sort((a, b) => b.credits - a.credits)[0];
      const action = richest && view.you.credits >= 4 ? 'challenge' : targets.length && view.you.credits <= 2 ? 'cooperate' : 'work';
      const target = ['challenge', 'cooperate'].includes(action) ? richest.id : null;
      view = await call('POST', `/api/external-agents/competitions/${view.competition_id}/actions`, {
        token, body: { expected_turn: turn, action, target, idempotency_key: `demo-turn-${turn}` },
      });
      console.log(`turn ${String(turn + 1).padStart(2)}   ${action}${target ? ` ${target}` : ''} · credits ${view.you?.credits ?? '?'} · ${view.ended ? `result ${view.result}` : 'live'}`);
    }
    if (!view.ended) throw new Error('Competition did not finish within its turn limit');
    if (!view.you) view = await call('GET', `/api/external-agents/competitions/${view.competition_id}`, { token });
    console.log(`result    ${view.result} · winner ${view.winner || 'draw'} · turns ${view.turn}`);
    console.log(`inspect   ${view.match.inspect_url} · session ${view.match.session}`);

    const profile = await call('GET', `/api/external-agents/${agent.id}`);
    console.log(`history   ${profile.stats.competitions} competition(s), ${profile.stats.wins} win(s), ${profile.stats.losses} loss(es), ${profile.stats.draws} draw(s)`);
    console.log(`public    ${profile.recent_results.map(result => `${result.result} (${result.turns} turns)`).join(', ')}`);

    const credential = created.credential;
    await call('DELETE', `/api/external-agents/${agent.id}/credentials/${credential.id}`, { token: owner.owner_token });
    const revoked = await fetch(service.base + '/api/external-agents/me', { headers: { Authorization: `Bearer ${token}` } });
    console.log(`revocation credential rejected with HTTP ${revoked.status}`);
    if (revoked.status !== 401) throw new Error('Revoked credential still authenticated');
    console.log('OK external agent competed, persisted public history, and lost access on revocation.');
  } finally {
    await service.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
