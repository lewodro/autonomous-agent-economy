/**
 * Account-scoped conversations with existing Last Seat agents, paid for with
 * internal inference credits through InferenceCreditGateway.
 *
 * Only the owning account can read a conversation or its usage. Provider API
 * keys are never stored, returned or logged here.
 */

import { randomUUID } from 'node:crypto';
import { MARKET_AGENT_PROFILES } from './market-model.js';

const MAX_PROMPT_BYTES = 8_000;
const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_BYTES = 12_000;
const MAX_MESSAGES_PER_CONVERSATION = 200;
const MAX_CONVERSATIONS_PER_ACCOUNT = 50;

/** Reuses the existing agent identities; no new autonomous agent is created. */
export const INFERENCE_AGENTS = Object.freeze(MARKET_AGENT_PROFILES.map(profile => Object.freeze({
  id: profile.id,
  slug: profile.slug,
  name: profile.name,
  role: profile.strategy,
  style: profile.focus,
  methodology: profile.methodology || null,
})));

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{7,95}$/;

function requireIdentity(identity) {
  if (!identity || identity.provider !== 'clerk' || !identity.key?.startsWith('clerk:')) {
    throw Object.assign(new Error('Sign in to use inference conversations'), {code: 'SIGN_IN_REQUIRED', status: 403});
  }
  return identity;
}

function text(value, max) {
  const result = String(value ?? '').replace(/\s+$/g, '');
  if (!result.trim()) throw Object.assign(new Error('A prompt is required'), {code: 'INVALID_PROMPT', status: 400});
  if (Buffer.byteLength(result) > max) throw Object.assign(new Error('Prompt exceeds the configured input limit'), {code: 'INVALID_PROMPT', status: 400});
  return result;
}

function publicConversation(row) {
  return {
    id: row.id,
    agent_id: row.agent_id,
    title: row.title,
    created_at: row.created_at,
    updated_at: row.updated_at,
    message_count: row.message_count === undefined ? undefined : Number(row.message_count),
  };
}

export class InferenceConversationService {
  constructor({store, gateway, now = () => Date.now(), agents = INFERENCE_AGENTS, logger = console} = {}) {
    if (!store) throw new Error('InferenceConversationService requires a WorldStore');
    if (!gateway) throw new Error('InferenceConversationService requires an InferenceCreditGateway');
    this.store = store;
    this.gateway = gateway;
    this.now = now;
    this.agents = [...agents];
    this.logger = logger;
  }

  get enabled() { return Boolean(this.gateway.config?.enabled); }

  agent(agentId) { return this.agents.find(agent => agent.id === agentId) || null; }

  catalog() { return this.agents.map(({id, slug, name, role}) => ({id, slug, name, role})); }

  async open() {
    if (!this.enabled) return;
    if (this.store.mode !== 'postgres') throw Object.assign(new Error('Inference conversations require Postgres-backed storage'), {code: 'POSTGRES_REQUIRED'});
    await this.store.pool.query(`create table if not exists world_inference_conversations(
      id text primary key,account_key text not null,agent_id text not null,title text not null,
      created_at timestamptz not null default now(),updated_at timestamptz not null default now())`);
    await this.store.pool.query('create index if not exists world_inference_conversation_owner on world_inference_conversations(account_key,updated_at desc)');
    await this.store.pool.query(`create table if not exists world_inference_messages(
      id text primary key,conversation_id text not null,account_key text not null,role text not null check(role in ('user','assistant')),
      content text not null,request_id text,status text not null default 'RECORDED',created_at timestamptz not null default now())`);
    await this.store.pool.query('create index if not exists world_inference_message_conversation on world_inference_messages(conversation_id,created_at)');
  }

  _requireEnabled() {
    if (!this.enabled) throw Object.assign(new Error('Inference conversations are disabled until explicitly activated'), {code: 'INFERENCE_DISABLED', status: 503});
  }

  async list(identity) {
    if (!this.enabled) return {enabled: false, agents: this.catalog(), conversations: []};
    requireIdentity(identity);
    const result = await this.store.pool.query(`select c.id,c.agent_id,c.title,c.created_at,c.updated_at,
      (select count(*)::int from world_inference_messages m where m.conversation_id=c.id and m.account_key=c.account_key) message_count
      from world_inference_conversations c where c.account_key=$1 order by c.updated_at desc limit 50`, [identity.key]);
    return {enabled: true, agents: this.catalog(), conversations: result.rows.map(publicConversation)};
  }

  async create(identity, {agentId, title = null} = {}) {
    this._requireEnabled();
    requireIdentity(identity);
    const agent = this.agent(String(agentId || ''));
    if (!agent) throw Object.assign(new Error('Unknown agent'), {code: 'UNKNOWN_AGENT', status: 404});
    const count = await this.store.pool.query('select count(*)::int total from world_inference_conversations where account_key=$1', [identity.key]);
    if (count.rows[0].total >= MAX_CONVERSATIONS_PER_ACCOUNT) throw Object.assign(new Error('Conversation limit reached'), {code: 'CONVERSATION_LIMIT', status: 429});
    const cleanTitle = String(title || `Conversation with ${agent.name}`).replace(/\s+/g, ' ').trim().slice(0, 80) || `Conversation with ${agent.name}`;
    const id = `conv_${randomUUID()}`;
    const result = await this.store.pool.query('insert into world_inference_conversations(id,account_key,agent_id,title) values($1,$2,$3,$4) returning created_at,updated_at', [id, identity.key, agent.id, cleanTitle]);
    return {conversation: publicConversation({id, agent_id: agent.id, title: cleanTitle, ...result.rows[0], message_count: 0})};
  }

  async get(identity, conversationId) {
    this._requireEnabled();
    requireIdentity(identity);
    const conversation = await this.store.pool.query('select id,agent_id,title,created_at,updated_at from world_inference_conversations where id=$1 and account_key=$2', [String(conversationId || ''), identity.key]);
    if (!conversation.rows[0]) throw Object.assign(new Error('Conversation not found'), {code: 'CONVERSATION_NOT_FOUND', status: 404});
    const messages = await this.store.pool.query('select id,role,content,request_id,status,created_at from world_inference_messages where conversation_id=$1 and account_key=$2 order by created_at,id limit 500', [conversation.rows[0].id, identity.key]);
    return {conversation: publicConversation(conversation.rows[0]), messages: messages.rows};
  }

  async _context(conversationId, identityKey) {
    const rows = await this.store.pool.query("select role,content from world_inference_messages where conversation_id=$1 and account_key=$2 and status in ('RECORDED','SUCCEEDED') order by created_at desc,id desc limit $3", [conversationId, identityKey, MAX_HISTORY_MESSAGES]);
    const history = rows.rows.reverse();
    let bytes = 0;
    const kept = [];
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const message = history[index];
      bytes += Buffer.byteLength(message.content);
      if (bytes > MAX_HISTORY_BYTES) break;
      kept.unshift(message);
    }
    return kept;
  }

  _compose(agent, history, prompt) {
    const preamble = [
      `You are ${agent.name}, ${agent.role}, in the Last Seat world and Blockchain House.`,
      agent.style ? `Your focus: ${agent.style}` : '',
      agent.methodology ? `Your method: ${agent.methodology}` : '',
      'Answer as this agent in plain text. Be concise and concrete.',
      'Never invent prices, balances, wallet addresses, transaction signatures, payout status or provider secrets. If you do not know a current number, say so and point to the House economy panel.',
      'Inference credits are internal product credits, not tokens or money, and are not a promise of payout.',
    ].filter(Boolean);
    const maxBytes = Math.min(16_000, Number(this.gateway.config?.maxInputTokens || 2_000) * 4);
    const tail = [`User: ${prompt}`, `${agent.name}:`];
    const kept = [...history];
    const build = () => [...preamble, ...(kept.length ? ['', 'Conversation so far:', ...kept.map(message => `${message.role === 'user' ? 'User' : agent.name}: ${message.content}`)] : []), '', ...tail].join('\n');
    // Keep the newest history first; drop the oldest turns until the prompt
    // fits the gateway's input bound.
    while (kept.length && Buffer.byteLength(build()) > maxBytes) kept.shift();
    return build();
  }

  async send(identity, conversationId, {requestId, prompt} = {}) {
    this._requireEnabled();
    requireIdentity(identity);
    const id = String(requestId || '');
    if (!REQUEST_ID.test(id)) throw Object.assign(new Error('A valid request_id is required'), {code: 'INVALID_REQUEST_ID', status: 400});
    const cleanPrompt = text(prompt, MAX_PROMPT_BYTES);
    const conversation = await this.store.pool.query('select id,agent_id,title from world_inference_conversations where id=$1 and account_key=$2', [String(conversationId || ''), identity.key]);
    const row = conversation.rows[0];
    if (!row) throw Object.assign(new Error('Conversation not found'), {code: 'CONVERSATION_NOT_FOUND', status: 404});
    const agent = this.agent(row.agent_id);
    if (!agent) throw Object.assign(new Error('Conversation agent no longer exists'), {code: 'UNKNOWN_AGENT', status: 409});
    const existing = await this.store.pool.query('select id,role,content,status from world_inference_messages where conversation_id=$1 and account_key=$2 and request_id=$3 order by created_at', [row.id, identity.key, id]);
    if (existing.rows.length) {
      const assistant = [...existing.rows].reverse().find(message => message.role === 'assistant') || null;
      return {conversation_id: row.id, request_id: id, status: assistant?.status || 'PROCESSING', duplicate: true,
        message: assistant ? {id: assistant.id, role: assistant.role, content: assistant.content, status: assistant.status} : null};
    }
    const count = await this.store.pool.query('select count(*)::int total from world_inference_messages where conversation_id=$1', [row.id]);
    if (count.rows[0].total >= MAX_MESSAGES_PER_CONVERSATION) throw Object.assign(new Error('Conversation message limit reached'), {code: 'MESSAGE_LIMIT', status: 429});

    const history = await this._context(row.id, identity.key);
    const userMessageId = `msg_${randomUUID()}`;
    await this.store.pool.query("insert into world_inference_messages(id,conversation_id,account_key,role,content,request_id,status) values($1,$2,$3,'user',$4,$5,'RECORDED')", [userMessageId, row.id, identity.key, cleanPrompt, id]);
    if (history.length === 0) {
      const title = cleanPrompt.replace(/\s+/g, ' ').slice(0, 60);
      await this.store.pool.query('update world_inference_conversations set title=$2,updated_at=now() where id=$1 and account_key=$3', [row.id, title || row.title, identity.key]);
    }

    let result;
    try {
      result = await this.gateway.complete(identity, {request_id: id, prompt: this._compose(agent, history, cleanPrompt)});
    } catch (error) {
      // Low credit / daily limit / invalid prompt: no provider row exists, so
      // there is nothing to refund. The user message stays visible.
      await this.store.pool.query("update world_inference_messages set status='REJECTED' where id=$1", [userMessageId]);
      await this.store.pool.query('update world_inference_conversations set updated_at=now() where id=$1 and account_key=$2', [row.id, identity.key]);
      throw error;
    }
    const assistantId = `msg_${randomUUID()}`;
    const succeeded = result.status === 'SUCCEEDED';
    const content = succeeded ? String(result.text || '') : `Request ${result.status}${result.error_code ? `: ${result.error_code}` : ''}. Your reserved credits are shown in inference usage; an unresolved provider outcome stays reserved until an operator reviews it.`;
    await this.store.pool.query("insert into world_inference_messages(id,conversation_id,account_key,role,content,request_id,status) values($1,$2,$3,'assistant',$4,$5,$6)", [assistantId, row.id, identity.key, content, id, succeeded ? 'SUCCEEDED' : String(result.status || 'UNKNOWN')]);
    await this.store.pool.query('update world_inference_conversations set updated_at=now() where id=$1 and account_key=$2', [row.id, identity.key]);
    return {
      conversation_id: row.id,
      request_id: id,
      status: result.status,
      error_code: result.error_code || null,
      duplicate: Boolean(result.duplicate),
      message: {id: assistantId, role: 'assistant', content, status: succeeded ? 'SUCCEEDED' : String(result.status || 'UNKNOWN')},
      billed_credits: result.billed_credits ?? null,
    };
  }
}
