import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp,rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { InferenceCreditGateway,readInferenceCreditConfig } from '../service/inference-credit-gateway.js';
import { InferenceConversationService } from '../service/inference-conversations.js';

const databaseUrl=process.env.DATABASE_URL;if(!databaseUrl)throw new Error('DATABASE_URL is required; inference-credit CI never falls back to in-memory storage');
const Pool=pg.Pool||pg.default?.Pool;
async function isolatedDb(){const name=`aae_inference_${Math.random().toString(16).slice(2)}${Date.now()}`;const admin=new Pool({connectionString:databaseUrl,max:1});await admin.query(`create database "${name}"`);const url=new URL(databaseUrl);url.pathname=`/${name}`;return {url:url.toString(),async close(){await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[name]);await admin.query(`drop database if exists "${name}"`);await admin.end();}};}
const identity={key:'clerk:inference-postgres-ci',provider:'clerk',subject:'inference-postgres-ci'};
const config={enabled:true,baseUrl:'https://models.example/v1',keyEnv:'AAE_TEST_MODEL_KEY',model:'test-model',maxInputTokens:8,maxOutputTokens:2,creditsPerThousandTokens:1000,inputMicroUsdPerThousand:2_000_000,outputMicroUsdPerThousand:5_000_000,dailyRequestLimit:20,promoBudgetCredits:100,promoPerAccountCap:60,timeoutMs:1000};
function usageResponse(id='provider-request-1'){return new Response(JSON.stringify({id,choices:[{message:{content:'A short answer'}}],usage:{prompt_tokens:3,completion_tokens:1}}),{status:200,headers:{'content-type':'application/json'}});}

test('inference credits reserve, meter and persist independently across process restart', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-restart-'));let store,gateway,calls=0;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();let farm=new WorldFarm(store);await farm.restore();const account=farm.account(identity);account.provider='clerk';account.credits=20;account.payout_eligible_credits=20;await farm.persist();
  gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>{calls++;return usageResponse();}});await gateway.open();
  const result=await gateway.complete(identity,{request_id:'infer-request-001',prompt:'hello'});assert.equal(result.status,'SUCCEEDED');assert.equal(result.billed_credits,4);assert.equal(result.provider_cost_micro_usd,11_000);assert.equal(calls,1);assert.equal(farm.view(identity).credits,16);assert.equal(farm.view(identity).payout_eligible_credits,16);
  await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>{calls++;return usageResponse();}});await gateway.open();
  const replay=await gateway.complete(identity,{request_id:'infer-request-001',prompt:'hello'});assert.equal(replay.duplicate,true);assert.equal(replay.text,'A short answer');assert.equal(calls,1,'a replay never calls the provider a second time');assert.equal(farm.view(identity).credits,16);assert.equal((await gateway.usage(identity)).requests.length,1);
  await assert.rejects(gateway.complete({key:'guest:private',provider:'guest'},{request_id:'infer-request-private',prompt:'hello'}),error=>error.code==='SIGN_IN_REQUIRED');
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});

test('ambiguous provider outcome keeps reservation and an idempotent retry cannot rebill', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-ambiguous-'));let store,calls=0;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const farm=new WorldFarm(store);await farm.restore();const account=farm.account(identity);account.provider='clerk';account.credits=20;account.payout_eligible_credits=20;await farm.persist();
  const gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>{calls++;throw new TypeError('network disconnected after request');}});await gateway.open();
  const first=await gateway.complete(identity,{request_id:'infer-request-ambiguous',prompt:'hello'});assert.equal(first.status,'REQUIRES_REVIEW');assert.equal(farm.view(identity).credits,10,'the maximum cost stays reserved while provider billing is ambiguous');
  const replay=await gateway.complete(identity,{request_id:'infer-request-ambiguous',prompt:'hello'});assert.equal(replay.duplicate,true);assert.equal(replay.status,'REQUIRES_REVIEW');assert.equal(calls,1);
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});

test('restart converts an unfinished provider call to review without replaying or releasing its reservation', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-crash-'));let store,calls=0;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();let farm=new WorldFarm(store);await farm.restore();const account=farm.account(identity);account.provider='clerk';account.credits=20;account.payout_eligible_credits=20;await farm.persist();
  let gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>{calls++;return usageResponse();}});await gateway.open();await gateway.createReservation(identity,'infer-request-crashed');assert.equal(farm.view(identity).credits,10);await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>{calls++;return usageResponse();}});await gateway.open();
  const replay=await gateway.complete(identity,{request_id:'infer-request-crashed',prompt:'hello'});assert.equal(replay.status,'REQUIRES_REVIEW');assert.equal(replay.error_code,'SERVER_RESTART_DURING_PROVIDER_CALL');assert.equal(calls,0);assert.equal(farm.view(identity).credits,10);
  const review=await gateway.operatorReview();assert.equal(review.length,1);assert.equal('account_key' in review[0],false);
  await gateway.resolveAmbiguous(review[0].id,{actor:'clerk:operator',outcome:'refund'});assert.equal(farm.view(identity).credits,20);assert.equal(farm.view(identity).payout_eligible_credits,20);
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});

test('inference config is off by default and rejects missing server credentials',()=>{
 assert.equal(readInferenceCreditConfig({}).enabled,false);
 assert.throws(()=>readInferenceCreditConfig({WORLD_INFERENCE_CREDITS_ENABLED:'1',WORLD_INFERENCE_API_KEY_ENV:'MISSING_AAE_TEST_KEY'}),/API key environment variable is missing/);
 const loaded=readInferenceCreditConfig({WORLD_INFERENCE_CREDITS_ENABLED:'1',WORLD_INFERENCE_API_KEY_ENV:'MODEL_KEY',MODEL_KEY:'private-value',WORLD_INFERENCE_MODEL:'reviewed-model',WORLD_INFERENCE_CREDITS_PER_1K_TOKENS:'2',WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS:'1000',WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS:'2000'});
 assert.equal(loaded.enabled,true);assert.equal('apiKey' in loaded,false);assert.equal(loaded.inputMicroUsdPerThousand,1000);
 assert.throws(()=>readInferenceCreditConfig({WORLD_INFERENCE_CREDITS_ENABLED:'1',WORLD_INFERENCE_API_KEY_ENV:'MODEL_KEY',MODEL_KEY:'private-value',WORLD_INFERENCE_MODEL:'reviewed-model',WORLD_INFERENCE_CREDITS_PER_1K_TOKENS:'1',WORLD_INFERENCE_MAX_INPUT_TOKENS:'9007199254740991',WORLD_INFERENCE_INPUT_MICRO_USD_PER_1K_TOKENS:'1',WORLD_INFERENCE_OUTPUT_MICRO_USD_PER_1K_TOKENS:'1'}),/safe integer precision/);
});

test('promotional inference credits are spent first and refunded separately from economic credits', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-promo-'));let store;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const farm=new WorldFarm(store);await farm.restore();const account=farm.account(identity);account.provider='clerk';account.credits=10;account.payout_eligible_credits=5;account.inference_promo_credits=4;await farm.persist();
  const gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>usageResponse()});await gateway.open();
  const balance=await gateway.balance(identity);assert.equal(balance.credits,10);assert.equal(balance.promo_credits,4);assert.equal(balance.payout_eligible_credits,5);assert.equal(balance.estimate.reserve_credits,10);assert.equal(balance.can_afford,true);
  const result=await gateway.complete(identity,{request_id:'infer-promo-001',prompt:'hello'});assert.equal(result.status,'SUCCEEDED');assert.equal(result.billed_credits,4);
  assert.equal(farm.view(identity).inference_promo_credits,0,'promotional credits are consumed first');
  assert.equal(farm.view(identity).credits,10,'economic credits are fully released when the promo covers the bill');
  assert.equal(farm.view(identity).payout_eligible_credits,5,'payout eligibility is untouched');
  const row=(await store.pool.query("select promo_reserved,credits_reserved from world_inference_credit_requests where request_id='infer-promo-001'")).rows[0];
  assert.equal(Number(row.promo_reserved),4);assert.equal(Number(row.credits_reserved),6);
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});

test('promotional allocations are operator-funded, capped, audited and idempotent', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-grant-'));let store;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const farm=new WorldFarm(store);await farm.restore();for(const key of [identity.key,'clerk:promo-2','clerk:promo-3']){const account=farm.account({key,provider:'clerk'});account.provider='clerk';}await farm.persist();
  const gateway=new InferenceCreditGateway({store,farm,config,fetchImpl:async()=>usageResponse()});await gateway.open();
  const grant=await gateway.grantPromotion(identity.key,{credits:10,reason:'Launch promotion',actor:'clerk:operator',requestId:'promo-grant-001'});assert.equal(grant.grant.credits,10);assert.equal(farm.view(identity).inference_promo_credits,10);
  assert.equal(farm.view(identity).payout_eligible_credits,0,'promotions never become payout-eligible');
  const replay=await gateway.grantPromotion(identity.key,{credits:10,reason:'Launch promotion',actor:'clerk:operator',requestId:'promo-grant-001'});assert.equal(replay.duplicate,true);assert.equal(farm.view(identity).inference_promo_credits,10);
  await assert.rejects(gateway.grantPromotion(identity.key,{credits:51,reason:'Too much',actor:'clerk:operator',requestId:'promo-grant-002'}),error=>error.code==='PROMO_ACCOUNT_CAP');
  await gateway.grantPromotion('clerk:promo-2',{credits:60,reason:'Launch',actor:'clerk:operator',requestId:'promo-grant-003'});
  await gateway.grantPromotion('clerk:promo-3',{credits:30,reason:'Launch',actor:'clerk:operator',requestId:'promo-grant-004'});
  const prefixed=await gateway.promotionGrantsByPrefix('promo-grant-',{limit:10});
  assert.deepEqual(prefixed.map(row=>row.request_id).sort(),['promo-grant-001','promo-grant-003','promo-grant-004']);
  assert.equal(prefixed.reduce((sum,row)=>sum+row.credits,0),100);
  await assert.rejects(gateway.promotionGrantsByPrefix('not a prefix!'),error=>error.code==='INVALID_REQUEST_PREFIX');
  await assert.rejects(gateway.grantPromotion('clerk:promo-3',{credits:1,reason:'Over budget',actor:'clerk:operator',requestId:'promo-grant-005'}),error=>error.code==='PROMO_BUDGET_EXHAUSTED');
  const summary=await gateway.promotionSummary();assert.equal(summary.granted_credits,100);assert.equal(summary.budget_credits,100);
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});

test('agent conversations persist, are account-scoped, and keep usage history across restart', {timeout:120_000}, async()=>{
 const database=await isolatedDb(),directory=await mkdtemp(path.join(os.tmpdir(),'aae-inference-chat-'));let store,calls=0;const prior=process.env.AAE_TEST_MODEL_KEY;process.env.AAE_TEST_MODEL_KEY='test-secret';
 const other={key:'clerk:conversation-other',provider:'clerk'};
 const chatConfig={...config,maxInputTokens:400,maxOutputTokens:100};
 try{
  store=await new WorldStore({directory,databaseUrl:database.url}).open();let farm=new WorldFarm(store);await farm.restore();for(const who of [identity,other]){const account=farm.account(who);account.provider='clerk';account.credits=1000;account.payout_eligible_credits=1000;}await farm.persist();
  let gateway=new InferenceCreditGateway({store,farm,config:chatConfig,fetchImpl:async()=>{calls++;return usageResponse();}});await gateway.open();let conversations=new InferenceConversationService({store,gateway});await conversations.open();
  const catalog=await conversations.list(identity);assert.ok(catalog.agents.some(agent=>agent.id==='agent-4'));
  const created=await conversations.create(identity,{agentId:'agent-4'});const conversationId=created.conversation.id;
  const reply=await conversations.send(identity,conversationId,{requestId:'chat-request-001',prompt:'What is a prediction market?'});assert.equal(reply.status,'SUCCEEDED');assert.equal(calls,1);assert.match(reply.message.content,/A short answer/);
  await assert.rejects(conversations.get(other,conversationId),error=>error.code==='CONVERSATION_NOT_FOUND');
  await assert.rejects(conversations.send(other,conversationId,{requestId:'chat-request-other',prompt:'hello there'}),error=>error.code==='CONVERSATION_NOT_FOUND');
  const replay=await conversations.send(identity,conversationId,{requestId:'chat-request-001',prompt:'What is a prediction market?'});assert.equal(replay.duplicate,true);assert.equal(calls,1);
  assert.equal((await gateway.usage(identity)).requests.length,1);
  await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();gateway=new InferenceCreditGateway({store,farm,config:chatConfig,fetchImpl:async()=>usageResponse()});await gateway.open();conversations=new InferenceConversationService({store,gateway});await conversations.open();
  const restored=await conversations.get(identity,conversationId);assert.equal(restored.messages.length,2);assert.equal(restored.messages[0].role,'user');assert.equal(restored.messages[1].role,'assistant');
  assert.equal((await conversations.list(identity)).conversations[0].message_count,2);
 }finally{if(store)await store.close();if(prior===undefined)delete process.env.AAE_TEST_MODEL_KEY;else process.env.AAE_TEST_MODEL_KEY=prior;await rm(directory,{recursive:true,force:true});await database.close();}
});
