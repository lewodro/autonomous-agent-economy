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

const databaseUrl=process.env.DATABASE_URL;if(!databaseUrl)throw new Error('DATABASE_URL is required; inference-credit CI never falls back to in-memory storage');
const Pool=pg.Pool||pg.default?.Pool;
async function isolatedDb(){const name=`aae_inference_${Math.random().toString(16).slice(2)}${Date.now()}`;const admin=new Pool({connectionString:databaseUrl,max:1});await admin.query(`create database "${name}"`);const url=new URL(databaseUrl);url.pathname=`/${name}`;return {url:url.toString(),async close(){await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[name]);await admin.query(`drop database if exists "${name}"`);await admin.end();}};}
const identity={key:'clerk:inference-postgres-ci',provider:'clerk',subject:'inference-postgres-ci'};
const config={enabled:true,baseUrl:'https://models.example/v1',keyEnv:'AAE_TEST_MODEL_KEY',model:'test-model',maxInputTokens:8,maxOutputTokens:2,creditsPerThousandTokens:1000,inputMicroUsdPerThousand:2_000_000,outputMicroUsdPerThousand:5_000_000,dailyRequestLimit:2,timeoutMs:1000};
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
