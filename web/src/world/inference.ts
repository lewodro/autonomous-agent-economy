import { createAuth } from './farm.js';

interface InferenceEstimate { reserve_credits:number; provider_cost_micro_usd:number; max_input_tokens:number; max_output_tokens:number; credits_per_1k_tokens:number }
interface InferenceBalance {
  enabled:boolean; configured?:boolean; signed_in?:boolean; model:string|null;
  credits:number|null; promo_credits:number|null; payout_eligible_credits:number|null;
  estimate:InferenceEstimate|null; daily_requests:number; daily_limit:number|null; can_afford?:boolean;
  promo_budget_credits?:number; promo_per_account_cap?:number;
}
interface InferenceAgent { id:string; slug:string; name:string; role:string }
interface InferenceRequestRow { id:string; request_id:string; reserved_credits:number; billed_credits:number; status:string; error_code:string|null; created_at:string }
interface InferenceUsage { enabled:boolean; requests:InferenceRequestRow[]; daily_requests:number }
interface Conversation { id:string; agent_id:string; title:string; created_at?:string; updated_at?:string; message_count?:number }
interface Message { id:string; role:'user'|'assistant'|string; content:string; status?:string; created_at?:string }
interface ConversationList { enabled:boolean; agents:InferenceAgent[]; conversations:Conversation[] }
interface ConversationDetail { conversation:Conversation; messages:Message[] }

const $ = <T extends HTMLElement>(id:string):T => document.getElementById(id) as T;
const auth = createAuth(() => fetch('/api/world/auth',{signal:AbortSignal.timeout(5000)}).then(response => response.ok ? response.json() : {configured:false,publishable_key:null}));

let balance:InferenceBalance|null = null;
let agents:InferenceAgent[] = [];
let conversations:Conversation[] = [];
let activeConversation:string|null = null;
let activeAgent:string|null = null;
let sending = false;

function text(value:unknown):string { return typeof value === 'string' ? value : ''; }
function credits(value:number|null|undefined):string { return typeof value === 'number' ? value.toLocaleString() : '—'; }
function when(value:string|undefined):string { if(!value)return ''; const date=new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(); }

async function api<T>(path:string, init:RequestInit = {}):Promise<T> {
  const response = await fetch(path, { credentials:'same-origin', ...init, headers:{ 'Content-Type':'application/json' }, signal:init.signal||AbortSignal.timeout(15_000) });
  const payload = await response.json().catch(() => ({})) as {error?:string;code?:string} & T;
  if(!response.ok) throw Object.assign(new Error(payload.error || `Request failed (${response.status})`), { status:response.status, code:payload.code });
  return payload;
}

function setStatus(message:string):void { $('inference-status').textContent = message; }
function setMessageStatus(message:string, kind:'ok'|'warn'|'error' = 'ok'):void {
  const node = $('inference-message-status');
  node.textContent = message;
  node.dataset.kind = kind;
}

function renderBalance():void {
  if(!balance) { setStatus('Inference configuration unavailable.'); return; }
  if(!balance.enabled) {
    setStatus('Inference is DISABLED until an operator funds and activates it. No credits can be redeemed.');
    $('inference-signin').hidden = true;
    ($('inference-new') as HTMLButtonElement).disabled = true;
    const send = $('inference-send') as HTMLButtonElement | null;
    if(send) send.disabled = true;
    return;
  }
  const signedIn = Boolean(balance.signed_in);
  setStatus(signedIn
    ? `Inference is ACTIVE on ${balance.model || 'the configured model'}. Promotional budget: ${credits(balance.promo_budget_credits)} credits; per-account cap: ${credits(balance.promo_per_account_cap)}.`
    : 'Inference is configured. Sign in to see your balances and start a conversation.');
  $('inference-signin').hidden = signedIn;
  $('inference-credits').textContent = credits(balance.credits);
  $('inference-promo').textContent = credits(balance.promo_credits);
  $('inference-reserve').textContent = balance.estimate ? `${credits(balance.estimate.reserve_credits)} CREDITS` : '—';
  const estimate = balance.estimate;
  $('inference-reserve-note').textContent = estimate
    ? `Worst-case provider cost ${(estimate.provider_cost_micro_usd/1_000_000).toFixed(4)} USD at ${estimate.credits_per_1k_tokens} credits / 1K tokens. Unused reservation is released.`
    : 'The configured request bound is unavailable.';
  $('inference-daily').textContent = balance.daily_limit ? `${balance.daily_requests} / ${balance.daily_limit}` : `${balance.daily_requests}`;
  const affordable = balance.can_afford !== false;
  ($('inference-new') as HTMLButtonElement).disabled = !signedIn;
  const send = $('inference-send') as HTMLButtonElement | null;
  if(send) send.disabled = !signedIn || !affordable || sending;
  $('inference-cost').textContent = balance.estimate
    ? `Reserve up to ${credits(balance.estimate.reserve_credits)} credits. Promotional credits are used first.`
    : 'Reserve is shown before sending.';
}

function renderAgents():void {
  const select = $('inference-agent') as HTMLSelectElement;
  select.replaceChildren();
  if(!agents.length) { const option=document.createElement('option'); option.textContent='No agents available'; select.append(option); return; }
  for(const agent of agents) {
    const option = document.createElement('option');
    option.value = agent.id;
    option.textContent = `${agent.name} · ${agent.role}`;
    select.append(option);
  }
}

function renderConversations():void {
  const list = $('inference-conversations') as HTMLOListElement;
  list.replaceChildren();
  if(!conversations.length) { const item=document.createElement('li'); item.textContent = balance?.enabled ? 'No conversations yet.' : 'Conversation storage is disabled.'; list.append(item); return; }
  for(const conversation of conversations) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inference-conversation-button';
    button.dataset.active = conversation.id === activeConversation ? 'true' : 'false';
    button.textContent = `${conversation.title} · ${conversation.message_count ?? 0} messages`;
    button.onclick = () => { void openConversation(conversation.id); };
    item.append(button);
    list.append(item);
  }
}

function renderThread(detail:ConversationDetail|null):void {
  const thread = $('inference-thread') as HTMLOListElement;
  thread.replaceChildren();
  const form = $('inference-form') as HTMLFormElement;
  if(!detail) {
    $('inference-thread-title').textContent = 'CONVERSATION';
    $('inference-thread-meta').textContent = 'Select or start a conversation.';
    form.hidden = true;
    return;
  }
  const agent = agents.find(value => value.id === detail.conversation.agent_id);
  $('inference-thread-title').textContent = detail.conversation.title.toUpperCase();
  $('inference-thread-meta').textContent = `${agent?.name || detail.conversation.agent_id} · ${detail.conversation.message_count ?? detail.messages.length} messages · updated ${when(detail.conversation.updated_at) || 'just now'}`;
  form.hidden = false;
  if(!detail.messages.length) { const item=document.createElement('li'); item.className='inference-empty'; item.textContent='No messages yet. Ask the first question.'; thread.append(item); return; }
  for(const message of detail.messages) {
    const item = document.createElement('li');
    item.className = `inference-message inference-message--${message.role === 'assistant' ? 'agent' : 'user'}`;
    const heading = document.createElement('strong');
    heading.textContent = message.role === 'assistant' ? (agent?.name || 'Agent') : 'You';
    const body = document.createElement('p');
    body.textContent = message.content;
    item.append(heading, body);
    if(message.status && message.status !== 'RECORDED' && message.status !== 'SUCCEEDED') {
      const badge = document.createElement('span');
      badge.className = 'inference-message-badge';
      badge.textContent = message.status;
      item.append(badge);
    }
    thread.append(item);
  }
  thread.scrollTop = thread.scrollHeight;
}

function renderUsage(usage:InferenceUsage|null):void {
  const body = $('inference-usage') as HTMLTableSectionElement;
  body.replaceChildren();
  if(!usage || !usage.requests.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = usage?.enabled === false ? 'Inference usage is disabled.' : 'No inference requests recorded.';
    row.append(cell); body.append(row); return;
  }
  for(const request of usage.requests) {
    const row = document.createElement('tr');
    for(const value of [request.request_id, request.error_code ? `${request.status} · ${request.error_code}` : request.status, credits(request.reserved_credits), credits(request.billed_credits), when(request.created_at)]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
}

async function refreshUsage():Promise<void> {
  try { renderUsage(await api<InferenceUsage>('/api/world/inference/usage')); }
  catch { renderUsage(null); }
}

async function openConversation(id:string):Promise<void> {
  try {
    setMessageStatus('Loading conversation…');
    const detail = await api<ConversationDetail>(`/api/world/inference/conversations/${encodeURIComponent(id)}`);
    activeConversation = id;
    renderConversations();
    renderThread(detail);
    setMessageStatus('');
  } catch(error) {
    setMessageStatus(error instanceof Error ? error.message : 'Conversation unavailable', 'error');
  }
}

async function createConversation():Promise<void> {
  if(!balance?.signed_in) { setStatus('Sign in before starting a conversation.'); return; }
  const agentId = (($('inference-agent') as HTMLSelectElement).value || '').trim();
  if(!agentId) { setMessageStatus('Choose an agent first.', 'warn'); return; }
  try {
    setMessageStatus('Creating conversation…');
    const result = await api<{ conversation:Conversation }>('/api/world/inference/conversations', { method:'POST', body:JSON.stringify({ agentId }) });
    conversations = [result.conversation, ...conversations];
    activeConversation = result.conversation.id;
    activeAgent = agentId;
    renderConversations();
    renderThread({ conversation:result.conversation, messages:[] });
    setMessageStatus('Conversation created. Each request reserves credits before the provider call.', 'ok');
  } catch(error) {
    setMessageStatus(error instanceof Error ? error.message : 'Could not create conversation', 'error');
  }
}

async function sendMessage(event:SubmitEvent):Promise<void> {
  event.preventDefault();
  if(sending || !activeConversation) return;
  const input = $('inference-prompt') as HTMLTextAreaElement;
  const prompt = input.value.trim();
  if(!prompt) { setMessageStatus('Write a message first.', 'warn'); return; }
  sending = true;
  renderBalance();
  const requestId = `web_${crypto.randomUUID()}`;
  try {
    const result = await api<{ status:string; error_code:string|null; duplicate:boolean; message:Message|null; billed_credits:number|null }>(`/api/world/inference/conversations/${encodeURIComponent(activeConversation)}/messages`, { method:'POST', body:JSON.stringify({ request_id:requestId, prompt }) });
    input.value = '';
    await openConversation(activeConversation);
    if(result.status === 'SUCCEEDED') setMessageStatus(result.billed_credits === null ? 'Reply received.' : `Reply received · ${result.billed_credits} credits billed.`, 'ok');
    else if(result.status === 'REQUIRES_REVIEW') setMessageStatus('The provider outcome is ambiguous. The reservation stays held until operator review.', 'warn');
    else setMessageStatus(`Request ${result.status}${result.error_code ? ` (${result.error_code})` : ''}. Reserved credits were released or remain under review.`, 'warn');
  } catch(error) {
    const message = error instanceof Error ? error.message : 'Inference request failed';
    setMessageStatus(message, 'error');
  } finally {
    sending = false;
    void refreshBalance();
    void refreshUsage();
  }
}

async function refreshBalance():Promise<void> {
  try {
    balance = await api<InferenceBalance>('/api/world/inference/balance');
    renderBalance();
    if(balance.signed_in) {
      const usage = await api<InferenceUsage>('/api/world/inference/usage');
      renderUsage(usage);
    }
  } catch(error) {
    setStatus(error instanceof Error ? error.message : 'Inference balance unavailable');
  }
}

async function boot():Promise<void> {
  try {
    const catalog = await api<{ enabled:boolean; agents:InferenceAgent[] }>('/api/world/inference/agents');
    agents = catalog.agents || [];
    renderAgents();
  } catch { renderAgents(); }
  await refreshBalance();
  if(balance?.enabled && balance.signed_in) {
    try {
      const list = await api<ConversationList>('/api/world/inference/conversations');
      conversations = list.conversations || [];
      renderConversations();
    } catch { renderConversations(); }
    await refreshUsage();
  } else {
    renderConversations();
    renderUsage(null);
  }
}

$('inference-signin-button').onclick = () => {
  const button = $('inference-signin-button') as HTMLButtonElement;
  button.disabled = true;
  button.textContent = 'SIGNING IN…';
  void auth.signIn().then(async signed => {
    button.disabled = false;
    button.textContent = 'SIGN IN';
    if(!signed) { setStatus('Sign-in was not completed.'); return; }
    await boot();
  }).catch(error => {
    button.disabled = false;
    button.textContent = 'SIGN IN';
    setStatus(error instanceof Error ? error.message : 'Sign-in failed');
  });
};
$('inference-new').addEventListener('click', () => { void createConversation(); });
$('inference-form').addEventListener('submit', event => { void sendMessage(event as SubmitEvent); });

void boot();
