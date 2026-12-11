import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { validateProviderTransport } from './provider-transport.js';

const REQUEST_ID=/^[A-Za-z0-9][A-Za-z0-9:_-]{7,95}$/;
const integer=(value,name,min=0)=>{if(!Number.isSafeInteger(value)||value<min)throw new Error(`${name} must be an integer >= ${min}`);return value;};
async function boundedProviderJson(response,maxBytes=65_536){
  const reader=response.body?.getReader();if(!reader)throw new Error('Provider response body is missing');
  const chunks=[];let bytes=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes)throw new Error('Provider response exceeds configured limit');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Paid model calls use the existing internal credit balance, never the payout ledger. */
export function readInferenceCreditConfig(env=process.env){
  const enabled=env.WORLD_INFERENCE_CREDITS_ENABLED==='1';
  if(env.WORLD_INFERENCE_CREDITS_ENABLED!==undefined&&!['0','1'].includes(env.WORLD_INFERENCE_CREDITS_ENABLED))throw new Error('WORLD_INFERENCE_CREDITS_ENABLED must be 0 or 1');
  if(!enabled)return {enabled:false};
  const baseUrl=env.WORLD_INFERENCE_BASE_URL||env.MODEL_BASE_URL||'https://api.openai.com/v1';
  validateProviderTransport(baseUrl,{production:env.NODE_ENV==='production'});
  const keyEnv=env.WORLD_INFERENCE_API_KEY_ENV||'OPENAI_API_KEY';
  if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(keyEnv)||typeof env[keyEnv]!=='string'||!env[keyEnv].trim())throw new Error('Configured server-side inference API key environment variable is missing');
  const maxInputTokens=Number(env.WORLD_INFERENCE_MAX_INPUT_TOKENS||'2000'),maxOutputTokens=Number(env.WORLD_INFERENCE_MAX_OUTPUT_TOKENS||'500'),creditsPerThousandTokens=Number(env.WORLD_INFERENCE_CREDITS_PER_1K_TOKENS),dailyRequestLimit=Number(env.WORLD_INFERENCE_DAILY_REQUESTS_PER_ACCOUNT||'20');
  const inputMicroUsdPerThousand=Number(env.WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS||'0'),outputMicroUsdPerThousand=Number(env.WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS||'0');
  for(const [name,value,min] of [['WORLD_INFERENCE_MAX_INPUT_TOKENS',maxInputTokens,1],['WORLD_INFERENCE_MAX_OUTPUT_TOKENS',maxOutputTokens,1],['WORLD_INFERENCE_CREDITS_PER_1K_TOKENS',creditsPerThousandTokens,1],['WORLD_INFERENCE_DAILY_REQUESTS_PER_ACCOUNT',dailyRequestLimit,1],['WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS',inputMicroUsdPerThousand,1],['WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS',outputMicroUsdPerThousand,1]])integer(value,name,min);
  if(!Number.isSafeInteger(maxInputTokens*inputMicroUsdPerThousand+maxOutputTokens*outputMicroUsdPerThousand)||!Number.isSafeInteger((maxInputTokens+maxOutputTokens)*creditsPerThousandTokens))throw new Error('Inference usage cost exceeds safe integer precision');
  const model=env.WORLD_INFERENCE_MODEL;
  if(!/^[A-Za-z0-9._:-]{1,100}$/.test(model))throw new Error('WORLD_INFERENCE_MODEL is invalid');
  // Operator-funded promotional inference budget. Zero means promotions are
  // closed even though the gateway itself may be enabled.
  const promoBudgetCredits=Number(env.WORLD_INFERENCE_PROMO_BUDGET_CREDITS||'0'),promoPerAccountCap=Number(env.WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP||'0');
  integer(promoBudgetCredits,'WORLD_INFERENCE_PROMO_BUDGET_CREDITS',0);integer(promoPerAccountCap,'WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP',0);
  if(promoPerAccountCap>promoBudgetCredits&&promoBudgetCredits>0)throw new Error('WORLD_INFERENCE_PROMO_PER_ACCOUNT_CAP must not exceed the total promotional budget');
  return {enabled:true,baseUrl:baseUrl.replace(/\/+$/,''),keyEnv,model,maxInputTokens,maxOutputTokens,creditsPerThousandTokens,inputMicroUsdPerThousand,outputMicroUsdPerThousand,dailyRequestLimit,promoBudgetCredits,promoPerAccountCap,timeoutMs:15_000};
}

export class InferenceCreditGateway{
  constructor({store,farm,config,fetchImpl=fetch,now=()=>Date.now()}){this.store=store;this.farm=farm;this.config=config;this.fetch=fetchImpl;this.now=now;}
  async open(){
    if(!this.config.enabled)return;
    if(this.store.mode!=='postgres')throw Object.assign(new Error('Inference-credit requests require Postgres-backed storage'),{code:'POSTGRES_REQUIRED'});
    await this.store.pool.query(`create table if not exists world_inference_credit_requests(
      id text primary key,account_key text not null,request_id text not null,reserved_credits bigint not null check(reserved_credits>0),
      eligible_reserved bigint not null default 0,noneligible_before bigint not null default 0,model text not null,status text not null,
      billed_credits bigint not null default 0,provider_cost_micro_usd bigint not null default 0,input_tokens integer,output_tokens integer,provider_request_id text,response_text text,
      error_code text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      unique(account_key,request_id))`);
    await this.store.pool.query('create index if not exists world_inference_account_history on world_inference_credit_requests(account_key,created_at desc)');
    await this.store.pool.query('alter table world_inference_credit_requests add column if not exists provider_cost_micro_usd bigint not null default 0');
    await this.store.pool.query('alter table world_inference_credit_requests add column if not exists promo_reserved bigint not null default 0');
    await this.store.pool.query('alter table world_inference_credit_requests add column if not exists credits_reserved bigint not null default 0');
    await this.store.pool.query("update world_inference_credit_requests set credits_reserved=reserved_credits-promo_reserved where credits_reserved=0 and reserved_credits>promo_reserved");
    await this.store.pool.query(`create table if not exists world_inference_admin_audit(id bigserial primary key,actor text not null,request_row_id text not null,action text not null,created_at timestamptz not null default now())`);
    await this.store.pool.query(`create table if not exists world_inference_promo_grants(
      id text primary key,account_key text not null,credits bigint not null check(credits>0),reason text not null,actor text not null,
      request_id text not null,created_at timestamptz not null default now(),unique(account_key,request_id))`);
    await this.store.pool.query('create index if not exists world_inference_promo_account on world_inference_promo_grants(account_key,created_at desc)');
    await this.store.pool.query('create index if not exists world_inference_promo_request on world_inference_promo_grants(request_id text_pattern_ops)');
    await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code='SERVER_RESTART_DURING_PROVIDER_CALL',updated_at=now() where status='PROCESSING'");
  }
  async usage(identity){
    if(!this.config.enabled)return {enabled:false,requests:[],daily_requests:0};
    if(!identity?.key?.startsWith('clerk:'))return {requests:[],daily_requests:0};
    const result=await this.store.pool.query('select id,request_id,reserved_credits,billed_credits,provider_cost_micro_usd,input_tokens,output_tokens,model,status,created_at,error_code from world_inference_credit_requests where account_key=$1 order by created_at desc limit 50',[identity.key]);
    const daily=await this.store.pool.query("select count(*)::int total from world_inference_credit_requests where account_key=$1 and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC'",[identity.key]);
    return {enabled:true,requests:result.rows,daily_requests:daily.rows[0].total};
  }
  /** Maximum credits one request can reserve, shown before redemption. */
  reservationCredits(){return Math.ceil((this.config.maxInputTokens+this.config.maxOutputTokens)*this.config.creditsPerThousandTokens/1000);}

  /** Worst-case provider cost for one request, in integer micro-USD. */
  providerCostCeilingMicroUsd(){return Math.ceil((this.config.maxInputTokens*this.config.inputMicroUsdPerThousand+this.config.maxOutputTokens*this.config.outputMicroUsdPerThousand)/1000);}

  /**
   * Account-scoped inference balance and the exact maximum cost of the next
   * request. Promotional credits are reported separately from economic
   * (payout-eligible) credits and are never merged into them.
   */
  async balance(identity){
    const enabled=Boolean(this.config.enabled);
    if(!enabled)return {enabled:false,configured:false,model:null,credits:null,promo_credits:null,payout_eligible_credits:null,estimate:null,daily_requests:0,daily_limit:null};
    const reserve=this.reservationCredits();
    const base={enabled:true,configured:Boolean(process.env[this.config.keyEnv]),model:this.config.model,
      estimate:{reserve_credits:reserve,provider_cost_micro_usd:this.providerCostCeilingMicroUsd,max_input_tokens:this.config.maxInputTokens,max_output_tokens:this.config.maxOutputTokens,credits_per_1k_tokens:this.config.creditsPerThousandTokens},
      daily_limit:this.config.dailyRequestLimit,promo_budget_credits:this.config.promoBudgetCredits,promo_per_account_cap:this.config.promoPerAccountCap};
    if(!identity?.key?.startsWith('clerk:'))return {...base,signed_in:false,credits:null,promo_credits:null,payout_eligible_credits:null,daily_requests:0};
    const account=this.farm.state?.accounts?.[identity.key]||null;
    const daily=await this.store.pool.query("select count(*)::int total from world_inference_credit_requests where account_key=$1 and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC'",[identity.key]);
    const promo=Math.max(0,Number(account?.inference_promo_credits)||0),credits=Math.max(0,Number(account?.credits)||0);
    return {...base,signed_in:true,credits,promo_credits:promo,payout_eligible_credits:Number(account?.payout_eligible_credits)||0,
      can_afford:credits+promo>=reserve,daily_requests:daily.rows[0].total};
  }

  async operatorReview(){
    const result=await this.store.pool.query("select id,account_key,request_id,reserved_credits,model,status,error_code,created_at from world_inference_credit_requests where status='REQUIRES_REVIEW' order by created_at limit 100");
    return result.rows.map(row=>({id:row.id,account_ref:`account_${createHash('sha256').update(row.account_key).digest('hex').slice(0,16)}`,request_id:row.request_id,reserved_credits:Number(row.reserved_credits),model:row.model,status:row.status,error_code:row.error_code,created_at:row.created_at}));
  }
  async resolveAmbiguous(id,{actor,outcome}){
    if(!actor||!['refund','charge_max'].includes(outcome))throw new Error('An administrator and an explicit refund or charge_max outcome are required');
    const transaction=await this.store.transactionState(async(client,state)=>{
      const found=await client.query("select * from world_inference_credit_requests where id=$1 for update",[id]),row=found.rows[0];
      if(!row||row.status!=='REQUIRES_REVIEW')throw new Error('Only an ambiguous inference request can be resolved');
      const account=state.accounts?.[row.account_key];if(!account)throw new Error('Inference account is missing');
      if(outcome==='refund'){
        const promo=Number(row.promo_reserved||0),credits=Number(row.credits_reserved??(Number(row.reserved_credits)-promo));
        account.inference_promo_credits=(Number(account.inference_promo_credits)||0)+promo;
        account.credits+=credits;account.payout_eligible_credits=(account.payout_eligible_credits||0)+Number(row.eligible_reserved);
        state.ledger.push({id:`farm_${randomUUID()}`,owner:row.account_key,type:'inference_credit_admin_refund',timestamp:new Date(this.now()).toISOString(),details:{request_id:row.request_id,credits:Number(row.reserved_credits),promo_credits:promo}});
      }
      account.updated_at=new Date(this.now()).toISOString();state.ledger=state.ledger.slice(-10_000);
      const providerCost=outcome==='refund'?0:Math.ceil((this.config.maxInputTokens*this.config.inputMicroUsdPerThousand+this.config.maxOutputTokens*this.config.outputMicroUsdPerThousand)/1000);
      await client.query('update world_inference_credit_requests set status=$2,error_code=$3,billed_credits=$4,provider_cost_micro_usd=$5,updated_at=now() where id=$1',[id,outcome==='refund'?'REFUNDED':'CHARGED_REVIEWED',outcome==='refund'?'OPERATOR_REFUNDED':'OPERATOR_ACCEPTED_MAX_CHARGE',outcome==='refund'?0:Number(row.reserved_credits),providerCost]);
      await client.query('insert into world_inference_admin_audit(actor,request_row_id,action) values($1,$2,$3)',[actor,id,outcome]);
      return true;
    });
    this.farm.state=transaction.state;return transaction.result;
  }
  /**
   * Operator-funded promotional inference allocation. Promotional credits are
   * spend-only on inference and are stored separately from economic credits,
   * so they can never become payout-eligible.
   */
  async grantPromotion(accountKey,{credits,reason,actor,requestId}={}){
    if(!this.config.enabled)throw Object.assign(new Error('Inference-credit redemption is disabled'),{code:'INFERENCE_DISABLED',status:503});
    if(!(this.config.promoBudgetCredits>0))throw Object.assign(new Error('Promotional inference is not funded'),{code:'PROMOTION_CLOSED',status:503});
    if(typeof accountKey!=='string'||!accountKey.startsWith('clerk:'))throw Object.assign(new Error('A signed-in account key is required'),{code:'INVALID_ACCOUNT',status:400});
    const amount=Number(credits);
    if(!Number.isSafeInteger(amount)||amount<1)throw Object.assign(new Error('Promotional credits must be a positive integer'),{code:'INVALID_AMOUNT',status:400});
    if(typeof reason!=='string'||!reason.trim()||reason.length>240)throw Object.assign(new Error('A reason of at most 240 characters is required'),{code:'INVALID_REASON',status:400});
    if(typeof actor!=='string'||!actor)throw Object.assign(new Error('An operator actor is required'),{code:'INVALID_ACTOR',status:403});
    const idempotencyKey=String(requestId||`promo-${randomUUID()}`);
    if(!REQUEST_ID.test(idempotencyKey))throw Object.assign(new Error('A valid request_id is required'),{code:'INVALID_REQUEST_ID',status:400});
    const id=`prm_${randomUUID()}`;
    const transaction=await this.store.transactionState(async(client,state)=>{
      const existing=await client.query('select * from world_inference_promo_grants where account_key=$1 and request_id=$2',[accountKey,idempotencyKey]);
      if(existing.rows[0])return {grant:{id:existing.rows[0].id,account_key:existing.rows[0].account_key,credits:Number(existing.rows[0].credits),reason:existing.rows[0].reason,created_at:existing.rows[0].created_at},duplicate:true};
      const account=state.accounts?.[accountKey];if(!account)throw Object.assign(new Error('Account not found'),{code:'ACCOUNT_NOT_FOUND',status:404});
      const [total,perAccount]=await Promise.all([
        client.query('select coalesce(sum(credits),0)::bigint total from world_inference_promo_grants'),
        client.query('select coalesce(sum(credits),0)::bigint total from world_inference_promo_grants where account_key=$1',[accountKey]),
      ]);
      if(Number(total.rows[0].total)+amount>this.config.promoBudgetCredits)throw Object.assign(new Error('Total promotional inference budget is exhausted'),{code:'PROMO_BUDGET_EXHAUSTED',status:409});
      if(Number(perAccount.rows[0].total)+amount>this.config.promoPerAccountCap)throw Object.assign(new Error('Per-account promotional inference cap reached'),{code:'PROMO_ACCOUNT_CAP',status:409});
      account.inference_promo_credits=(Number(account.inference_promo_credits)||0)+amount;
      account.updated_at=new Date(this.now()).toISOString();
      const inserted=await client.query('insert into world_inference_promo_grants(id,account_key,credits,reason,actor,request_id) values($1,$2,$3,$4,$5,$6) returning created_at',[id,accountKey,amount,reason.trim(),actor,idempotencyKey]);
      await client.query('insert into world_inference_admin_audit(actor,request_row_id,action) values($1,$2,$3)',[actor,id,`grant_promotion:${amount}`]);
      state.ledger.push({id:`farm_${randomUUID()}`,owner:accountKey,type:'inference_promo_granted',timestamp:new Date(this.now()).toISOString(),details:{grant_id:id,credits:amount,reason:reason.trim()}});state.ledger=state.ledger.slice(-10_000);
      return {grant:{id,account_key:accountKey,credits:amount,reason:reason.trim(),created_at:inserted.rows[0].created_at},duplicate:false};
    });
    this.farm.state=transaction.state;return transaction.result;
  }

  async promotionSummary(){
    if(!this.config.enabled)return {enabled:false,granted_credits:0,budget_credits:0,per_account_cap:0};
    const result=await this.store.pool.query('select coalesce(sum(credits),0)::bigint total,count(*)::int grants from world_inference_promo_grants');
    return {enabled:true,granted_credits:Number(result.rows[0].total),grants:result.rows[0].grants,budget_credits:this.config.promoBudgetCredits,per_account_cap:this.config.promoPerAccountCap};
  }
  async promotionGrants({limit=50}={}){
    if(!this.config.enabled)return [];
    const bounded=Math.max(1,Math.min(200,Number(limit)||50));
    const result=await this.store.pool.query('select id,account_key,credits,reason,actor,request_id,created_at from world_inference_promo_grants order by created_at desc limit $1',[bounded]);
    return result.rows.map(row=>({...row,credits:Number(row.credits)}));
  }

  /** Idempotency lookups for a bounded award run, keyed by request id. */
  async promotionGrantsByRequestIds(requestIds=[]){
    const ids=[...new Set((Array.isArray(requestIds)?requestIds:[]).filter(id=>typeof id==='string'&&REQUEST_ID.test(id)))].slice(0,50);
    if(!this.config.enabled||ids.length===0)return new Map();
    const result=await this.store.pool.query('select id,account_key,credits,reason,actor,request_id,created_at from world_inference_promo_grants where request_id=any($1::text[])',[ids]);
    return new Map(result.rows.map(row=>[row.request_id,{...row,credits:Number(row.credits)}]));
  }

  /**
   * Promotional grants created at or after an ISO timestamp. Used by the grind
   * league to enforce a per-UTC-day award limit without a second ledger.
   */
  async promotionGrantsSince({since, limit=2_000}={}){
    if(!this.config.enabled)return [];
    const at=Date.parse(since);
    if(!Number.isFinite(at))throw Object.assign(new Error('since must be an ISO timestamp'),{code:'INVALID_SINCE',status:400});
    const bounded=Math.max(1,Math.min(2_000,Number(limit)||2_000));
    const result=await this.store.pool.query('select id,account_key,credits,reason,actor,request_id,created_at from world_inference_promo_grants where created_at >= $1 order by created_at desc limit $2',[new Date(at).toISOString(),bounded]);
    return result.rows.map(row=>({...row,credits:Number(row.credits)}));
  }

  /**
   * Promotional grants whose request id starts with a campaign prefix. Used to
   * enforce a per-campaign budget and per-account cap without a second ledger.
   */
  async promotionGrantsByPrefix(prefix, {limit = 5_000} = {}) {
    if (!this.config.enabled) return [];
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_-]{2,80}$/.test(prefix)) {
      throw Object.assign(new Error('A valid grant request-id prefix is required'), {code: 'INVALID_REQUEST_PREFIX', status: 400});
    }
    const bounded = Math.max(1, Math.min(5_000, Number(limit) || 5_000));
    const result = await this.store.pool.query(
      'select id,account_key,credits,reason,actor,request_id,created_at from world_inference_promo_grants where request_id like $1 order by created_at desc limit $2',
      [`${prefix}%`, bounded],
    );
    return result.rows.map(row => ({...row, credits: Number(row.credits)}));
  }

  /** Total promotional credits already granted per account, keyed by account key. */
  async promotionAccountTotals(accountKeys=[]){
    const keys=[...new Set((Array.isArray(accountKeys)?accountKeys:[]).filter(key=>typeof key==='string'&&key.startsWith('clerk:')))].slice(0,50);
    if(!this.config.enabled||keys.length===0)return new Map();
    const result=await this.store.pool.query('select account_key,coalesce(sum(credits),0)::bigint total from world_inference_promo_grants where account_key=any($1::text[]) group by account_key',[keys]);
    return new Map(result.rows.map(row=>[row.account_key,Number(row.total)]));
  }

  async createReservation(identity,requestId){
    const reserve=this.reservationCredits();
    if(!Number.isSafeInteger(reserve)||reserve<1)throw new Error('Inference reservation exceeds supported integer precision');
    const transaction=await this.store.transactionState(async(client,state)=>{
      const existing=await client.query('select * from world_inference_credit_requests where account_key=$1 and request_id=$2',[identity.key,requestId]);
      if(existing.rows[0])return {row:existing.rows[0],duplicate:true};
      const daily=await client.query("select count(*)::int total from world_inference_credit_requests where account_key=$1 and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC'",[identity.key]);
      if(daily.rows[0].total>=this.config.dailyRequestLimit)throw Object.assign(new Error('Daily inference request limit reached'),{code:'INFERENCE_DAILY_LIMIT',status:429});
      const account=state.accounts?.[identity.key];if(!account)throw Object.assign(new Error('Account not found'),{code:'ACCOUNT_NOT_FOUND',status:404});
      const promoBefore=Math.max(0,Number(account.inference_promo_credits)||0);
      if(Number(account.credits||0)+promoBefore<reserve)throw Object.assign(new Error('Not enough internal credits for this inference reservation'),{code:'INFERENCE_CREDITS_LOW',status:409});
      // Spend operator-funded promotional inference credits first; economic
      // credits (and their payout eligibility) are debited only for the rest.
      const promoReserved=Math.min(promoBefore,reserve),creditsReserved=reserve-promoReserved;
      account.inference_promo_credits=promoBefore-promoReserved;
      const noneligibleBefore=Math.max(0,account.credits-(account.payout_eligible_credits||0));
      if(creditsReserved>0)this.farm.debitCredits(account,creditsReserved);
      account.updated_at=new Date(this.now()).toISOString();
      const eligibleReserved=Math.max(0,creditsReserved-noneligibleBefore),id=`inf_${randomUUID()}`;
      const inserted=await client.query("insert into world_inference_credit_requests(id,account_key,request_id,reserved_credits,promo_reserved,credits_reserved,eligible_reserved,noneligible_before,model,status) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'PROCESSING') returning *",[id,identity.key,requestId,reserve,promoReserved,creditsReserved,eligibleReserved,noneligibleBefore,this.config.model]);
      state.ledger.push({id:`farm_${randomUUID()}`,owner:identity.key,type:'inference_credit_reserved',timestamp:new Date(this.now()).toISOString(),details:{request_id:requestId,credits:reserve,promo_credits:promoReserved}});state.ledger=state.ledger.slice(-10_000);
      return {row:inserted.rows[0],duplicate:false};
    });
    this.farm.state=transaction.state;return transaction.result;
  }
  async settle(row,{status,billed=0,providerCostMicroUsd=0,inputTokens=null,outputTokens=null,providerRequestId=null,responseText=null,errorCode=null}){
    const transaction=await this.store.transactionState(async(client,state)=>{
      const locked=await client.query('select * from world_inference_credit_requests where id=$1 for update',[row.id]);const current=locked.rows[0];
      if(!current||current.status!=='PROCESSING')return;
      const account=state.accounts?.[current.account_key];if(!account)throw new Error('Inference account disappeared before settlement');
      const promoReserved=Number(current.promo_reserved||0);
      const creditsReserved=Number(current.credits_reserved)>0?Number(current.credits_reserved):Math.max(0,Number(current.reserved_credits)-promoReserved);
      const promoBilled=Math.min(billed,promoReserved),creditsBilled=billed-promoBilled;
      const promoRefund=promoReserved-promoBilled,creditRefund=creditsReserved-creditsBilled;
      if(promoRefund>0)account.inference_promo_credits=(Number(account.inference_promo_credits)||0)+promoRefund;
      if(creditRefund>0){account.credits+=creditRefund;const eligibleUsed=Math.max(0,creditsBilled-Number(current.noneligible_before));account.payout_eligible_credits=(account.payout_eligible_credits||0)+Math.max(0,Number(current.eligible_reserved)-eligibleUsed);}
      account.updated_at=new Date(this.now()).toISOString();
      if(billed>0)state.ledger.push({id:`farm_${randomUUID()}`,owner:current.account_key,type:'inference_credits_spent',timestamp:new Date(this.now()).toISOString(),details:{request_id:current.request_id,credits:billed,promo_credits:promoBilled,input_tokens:inputTokens,output_tokens:outputTokens,provider_cost_micro_usd:providerCostMicroUsd}});
      if(promoRefund+creditRefund>0)state.ledger.push({id:`farm_${randomUUID()}`,owner:current.account_key,type:'inference_credit_reservation_released',timestamp:new Date(this.now()).toISOString(),details:{request_id:current.request_id,credits:creditRefund,promo_credits:promoRefund}});
      state.ledger=state.ledger.slice(-10_000);
      await client.query('update world_inference_credit_requests set status=$2,billed_credits=$3,provider_cost_micro_usd=$4,input_tokens=$5,output_tokens=$6,provider_request_id=$7,response_text=$8,error_code=$9,updated_at=now() where id=$1',[row.id,status,billed,providerCostMicroUsd,inputTokens,outputTokens,providerRequestId,responseText,errorCode]);
    });
    this.farm.state=transaction.state;
  }
  async complete(identity,input={}){
    if(!this.config.enabled)throw Object.assign(new Error('Inference-credit redemption is disabled'),{code:'INFERENCE_DISABLED',status:503});
    if(!identity||identity.provider!=='clerk'||!identity.key?.startsWith('clerk:'))throw Object.assign(new Error('Sign in to use inference credits'),{code:'SIGN_IN_REQUIRED',status:403});
    const requestId=String(input.request_id||'');if(!REQUEST_ID.test(requestId))throw Object.assign(new Error('A valid request_id is required'),{code:'INVALID_REQUEST_ID',status:400});
    const prompt=String(input.prompt||'');if(!prompt.trim()||Buffer.byteLength(prompt)>Math.min(16_000,this.config.maxInputTokens*4))throw Object.assign(new Error('Prompt is empty or exceeds the configured input limit'),{code:'INVALID_PROMPT',status:400});
    const reservation=await this.createReservation(identity,requestId),row=reservation.row;
    if(reservation.duplicate){if(row.status==='SUCCEEDED')return {request_id:requestId,status:row.status,text:row.response_text,billed_credits:Number(row.billed_credits),provider_cost_micro_usd:Number(row.provider_cost_micro_usd),duplicate:true};return {request_id:requestId,status:row.status,error_code:row.error_code||null,duplicate:true};}
    const credential=process.env[this.config.keyEnv];if(!credential){await this.settle(row,{status:'FAILED',errorCode:'PROVIDER_NOT_CONFIGURED'});throw Object.assign(new Error('Inference provider credential is not configured'),{code:'PROVIDER_NOT_CONFIGURED',status:503});}
    let response;
    try{
      response=await this.fetch(`${this.config.baseUrl}/chat/completions`,{method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:`Bearer ${credential}`},body:JSON.stringify({model:this.config.model,messages:[{role:'user',content:prompt}],max_tokens:this.config.maxOutputTokens}),signal:AbortSignal.timeout(this.config.timeoutMs)});
    }catch(error){
      // A timeout can happen after the provider accepted a billable request. Keep the reservation and never replay it automatically.
      await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code=$2,updated_at=now() where id=$1 and status='PROCESSING'",[row.id,error.name==='TimeoutError'?'PROVIDER_TIMEOUT':'PROVIDER_NETWORK_ERROR']);
      return {request_id:requestId,status:'REQUIRES_REVIEW',error_code:'PROVIDER_OUTCOME_AMBIGUOUS'};
    }
    if(!response.ok){
      if(response.status>=500){await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code='PROVIDER_5XX',updated_at=now() where id=$1 and status='PROCESSING'",[row.id]);return {request_id:requestId,status:'REQUIRES_REVIEW',error_code:'PROVIDER_OUTCOME_AMBIGUOUS'};}
      await this.settle(row,{status:'FAILED',errorCode:`PROVIDER_HTTP_${response.status}`});throw Object.assign(new Error('Inference provider rejected the request'),{code:'PROVIDER_REJECTED',status:502});
    }
    let data;try{const length=Number(response.headers.get('content-length')||0);if(length>65_536)throw new Error('Provider response exceeds configured limit');data=await boundedProviderJson(response);}catch{await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code='PROVIDER_INVALID_RESPONSE',updated_at=now() where id=$1 and status='PROCESSING'",[row.id]);return {request_id:requestId,status:'REQUIRES_REVIEW',error_code:'PROVIDER_INVALID_RESPONSE'};}
    const inputTokens=data.usage?.prompt_tokens,outputTokens=data.usage?.completion_tokens,text=data.choices?.[0]?.message?.content;
    if(!Number.isSafeInteger(inputTokens)||inputTokens<0||inputTokens>this.config.maxInputTokens||!Number.isSafeInteger(outputTokens)||outputTokens<0||outputTokens>this.config.maxOutputTokens||typeof text!=='string'||Buffer.byteLength(text)>32_000){await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code='PROVIDER_USAGE_INVALID',updated_at=now() where id=$1 and status='PROCESSING'",[row.id]);return {request_id:requestId,status:'REQUIRES_REVIEW',error_code:'PROVIDER_USAGE_INVALID'};}
    const billed=Math.ceil((inputTokens+outputTokens)*this.config.creditsPerThousandTokens/1000),providerCostMicroUsd=Math.ceil((inputTokens*this.config.inputMicroUsdPerThousand+outputTokens*this.config.outputMicroUsdPerThousand)/1000);
    if(billed>Number(row.reserved_credits)){await this.store.pool.query("update world_inference_credit_requests set status='REQUIRES_REVIEW',error_code='PROVIDER_USAGE_OVER_LIMIT',updated_at=now() where id=$1 and status='PROCESSING'",[row.id]);return {request_id:requestId,status:'REQUIRES_REVIEW',error_code:'PROVIDER_USAGE_OVER_LIMIT'};}
    await this.settle(row,{status:'SUCCEEDED',billed,providerCostMicroUsd,inputTokens,outputTokens,providerRequestId:String(data.id||'').slice(0,120),responseText:text});
    return {request_id:requestId,status:'SUCCEEDED',text,billed_credits:billed,provider_cost_micro_usd:providerCostMicroUsd,input_tokens:inputTokens,output_tokens:outputTokens};
  }
}
