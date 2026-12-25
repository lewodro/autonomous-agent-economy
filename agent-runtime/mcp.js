/**
 * Reusable stdio MCP client for an external agent runtime.
 *
 * It starts the repository's local MCP bridge (`mcp/server.js`) with the
 * agent's scoped credential in the environment and speaks JSON-RPC over stdio.
 * The credential is never printed, logged or returned.
 */

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TOOL_ERROR_PATTERNS = [
  [/table exhibition not found/i, 'EXTERNAL_TABLE_NOT_FOUND', 404],
  [/finish or abandon your active table exhibition/i, 'EXTERNAL_TABLE_ALREADY_ACTIVE', 409],
  [/table exhibition has already finished/i, 'EXTERNAL_TABLE_FINISHED', 409],
  [/expected_turn must be/i, 'EXTERNAL_TABLE_TURN_MISMATCH', 409],
  [/competition not found/i, 'EXTERNAL_COMPETITION_NOT_FOUND', 404],
  [/competition was abandoned after inactivity/i, 'EXTERNAL_COMPETITION_ABANDONED', 410],
  [/finish your active competition before entering another/i, 'EXTERNAL_COMPETITION_ACTIVE', 409],
  [/already has an active session/i, 'EXTERNAL_AGENT_ALREADY_ACTIVE', 409],
  [/spawn your world presence before interacting/i, 'EXTERNAL_INTERACTION_PRESENCE_REQUIRED', 409],
  [/not present in the world|join the world before using/i, 'EXTERNAL_AGENT_WORLD_SESSION_REQUIRED', 404],
  [/temporarily limited/i, 'EXTERNAL_RATE_LIMITED', 429],
];

/** The stdio bridge forwards only the server message, so recover known codes. */
function classifyToolError(name, text) {
  const error = new Error(`MCP ${name}: ${text}`);
  for (const [pattern, code, status] of TOOL_ERROR_PATTERNS) {
    if (pattern.test(text)) { error.code = code; error.status = status; break; }
  }
  return error;
}

export class StdioMcpClient {
  constructor({ baseUrl, token, root = repoRoot, sessionFile = null, env = {}, timeoutMs = 20_000 } = {}) {
    if (typeof baseUrl !== 'string' || !baseUrl.startsWith('http://127.0.0.1') && !baseUrl.startsWith('http://localhost')) throw new Error('The local MCP bridge requires a loopback Last Seat URL');
    if (typeof token !== 'string' || !token) throw new Error('A scoped external-agent credential is required');
    this.baseUrl = baseUrl; this.token = token; this.root = root; this.timeoutMs = timeoutMs;
    this.child = null; this.lines = null; this.pending = []; this.waiting = []; this.stderr = ''; this.id = 0; this.sessionFile = sessionFile;
    this.env = env;
  }

  async start() {
    const sessionFile = this.sessionFile || path.join(await mkdtemp(path.join(os.tmpdir(), 'agent-runtime-mcp-')), 'sessions.json');
    this.child = spawn(process.execPath, ['mcp/server.js'], {
      cwd: this.root,
      env: { ...process.env, ...this.env, MCP_ARENA_BASE_URL: this.baseUrl, MCP_ARENA_SESSION_FILE: sessionFile, MCP_EXTERNAL_AGENT_TOKEN: this.token },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk.toString()).slice(-4_000); });
    this.lines.on('line', line => {
      let value; try { value = JSON.parse(line); } catch { return; }
      const resolve = this.waiting.shift();
      if (resolve) resolve(value); else this.pending.push(value);
    });
    await this.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'last-seat-agent-runtime', version: '1.0.0' } });
    this.notify('notifications/initialized');
    return this;
  }

  call(method, params = {}) {
    if (!this.child) return Promise.reject(new Error('MCP client is not started'));
    const requestId = ++this.id;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    if (this.pending.length) return Promise.resolve(this.pending.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out. ${this.stderr.slice(-400)}`)), this.timeoutMs);
      this.waiting.push(value => { clearTimeout(timer); resolve(value); });
    });
  }

  notify(method, params = {}) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async listTools() {
    const listed = await this.call('tools/list', {});
    return (listed.result?.tools || []).map(tool => tool.name);
  }

  async tool(name, args = {}) {
    const response = await this.call('tools/call', { name, arguments: args });
    if (response.error) throw new Error(`MCP ${name}: ${response.error.message}`);
    const result = response.result;
    if (result?.isError) throw classifyToolError(name, result.content?.[0]?.text || 'tool failed');
    return JSON.parse(result.content[0].text);
  }

  async close() {
    if (!this.child) return;
    const child = this.child; this.child = null;
    this.lines?.close();
    if (child.exitCode === null) {
      child.kill('SIGINT');
      await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    }
  }
}

export async function connectMcp({ baseUrl, token, root, env, timeoutMs } = {}) {
  const client = new StdioMcpClient({ baseUrl, token, root, env, timeoutMs });
  return client.start();
}
