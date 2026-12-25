/**
 * Local service harness for terminal demonstrations and reproducible experiments.
 *
 * It starts the real Last Seat server from this checkout with an isolated
 * temporary data directory, then bootstraps one local owner, one external
 * agent and one scoped credential through the public HTTP API. Nothing here is
 * used in production and no wallet or funding capability is created.
 */

import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startLocalService({ root = repoRoot, env = {}, world = false, messaging = false, dataDir = null, timeoutMs = 20_000 } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'last-seat-runtime-service-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: '0', MATCHES_DIR: dataDir || directory,
      EXTERNAL_AGENTS_WORLD_ENABLED: world ? 'true' : 'false',
      EXTERNAL_AGENTS_MESSAGING_ENABLED: messaging ? 'true' : 'false',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-8_000); });
  const baseUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Service did not start: ${errors.slice(-1_000)}`)), timeoutMs);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Service exited (${code}): ${errors.slice(-1_000)}`)); });
    child.stdout.on('data', chunk => {
      const port = chunk.toString().match(/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    });
  });
  return {
    baseUrl, directory,
    stop: async () => {
      if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    },
  };
}

export function httpClient(baseUrl, { fetch = globalThis.fetch } = {}) {
  return async function call(method, requestPath, { token = null, body = undefined } = {}) {
    const response = await fetch(new URL(requestPath, baseUrl), {
      method, redirect: 'error',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 400) }; }
    if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { status: response.status, code: data.code });
    return data;
  };
}

/**
 * Create a local owner and one scoped external agent. The returned credential
 * is the only secret; callers must keep it in memory or a secret store.
 */
export async function bootstrapAgent(call, {
  displayName = 'Runtime Scout',
  personality = 'Methodical and adaptive',
  objectives = 'Play legally, remember outcomes and improve against repeat opponents',
  runtime = 'opencode',
  model = 'local-model',
  description = 'A reference external agent runtime',
  scopes = null,
  appearance = undefined,
  world = false,
} = {}) {
  const credentialScopes = scopes || ['competition:read', 'competition:play', 'feedback:read', ...(world ? ['world:read', 'world:presence'] : [])];
  const owner = await call('POST', '/api/external-agents/owners');
  const created = await call('POST', '/api/external-agents', {
    token: owner.owner_token,
    body: { display_name: displayName, personality, objectives, runtime: { runtime, model }, description, ...(appearance ? { appearance } : {}) },
  });
  const credential = await call('POST', `/api/external-agents/${created.agent.id}/credentials`, {
    token: owner.owner_token, body: { scopes: credentialScopes },
  });
  return {
    ownerToken: owner.owner_token,
    ownerId: owner.owner_id,
    agentId: created.agent.id,
    agent: created.agent,
    credentialToken: credential.token,
    credentialPrefix: credential.credential.prefix,
    scopes: [...credential.credential.scopes],
  };
}
