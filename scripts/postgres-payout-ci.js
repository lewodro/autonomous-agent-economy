import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { SolanaPayoutService } from '../service/solana-payout-service.js';
import { encodeBase58 } from '../service/solana-transaction.js';

const databaseUrl=process.env.DATABASE_URL;
if(!databaseUrl)throw new Error('DATABASE_URL is required; payout restart CI never falls back to in-memory storage');
const Pool=pg.Pool||pg.default?.Pool;
const b58=buffer=>encodeBase58(buffer);
const wallet=()=>{const key=generateKeyPairSync('ed25519');return {key,address:b58(key.publicKey.export({format:'der',type:'spki'}).subarray(-32))};};
const requestId=()=>`payout-${randomUUID()}`;

async function isolatedDb(){const name=`aae_payout_${randomUUID().replaceAll('-','')}`;const admin=new Pool({connectionString:databaseUrl,max:1});await admin.query(`create database "${name}"`);const url=new URL(databaseUrl);url.pathname=`/${name}`;return {url:url.toString(),async close(){await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[name]);await admin.query(`drop database if exists "${name}"`);await admin.end();}};}

function settings(payer,destination){const now=Date.now();const config={enabled:true,cluster:'devnet',publicTreasuryAddress:wallet().address,operationalAddress:payer,lamportsPerCredit:3,minWithdrawalCredits:10,maxWithdrawalCredits:100,dailyAccountCapLamports:300,globalDailyCapLamports:1_000,maxPending:30,reserveFloorLamports:100,feeAllowanceLamports:10_000,autoApprovalMaxLamports:300,minAccountAgeDays:0,emergencyPause:false,genesisHash:'devnet-test-genesis'};return config;}

test('payout request reservation, restart, idempotency, isolation and finalized settlement use Postgres', {timeout:120_000}, async()=>{
 const database=await isolatedDb();const directory=await mkdtemp(path.join(os.tmpdir(),'aae-payout-restart-'));let store,store2,staleStore,service,service2,farm;
 try{
  const payer=wallet(),recipient=wallet(),config=settings(payer.address,recipient.address);let onChain=null;
  let sends=0,height=10,ambiguousOnce=false;const rpc={
   verifyCluster:async()=>config.genesisHash,
   balance:async()=>10_000_000,
   accountInfo:async()=>({}),minimumRentExemption:async()=>0,
   feeForMessage:async()=>5_000,
   latestBlockhash:async()=>({blockhash:wallet().address,lastValidBlockHeight:100}),
   signature:async sig=>onChain?.signature===sig?{confirmationStatus:'finalized',err:null}:null,
   blockHeight:async()=>height,
   send:async raw=>{sends++;const sig=b58(Buffer.from(raw).subarray(1,65));onChain={signature:sig};if(ambiguousOnce){ambiguousOnce=false;throw Object.assign(new Error('RPC accepted but response was lost'),{code:'RPC_TIMEOUT'});}return sig;},
   transaction:async()=>{
    return {slot:77,meta:{err:null,fee:5_000},transaction:{message:{instructions:[
     {program:'system',parsed:{type:'transfer',info:{source:payer.address,destination:recipient.address,lamports:30}}},
    ]}}};
   },
  };
  const signer={publicAddress:payer.address,signMessage:async message=>sign(null,message,payer.key.privateKey)};
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();
  const identity={key:'clerk:payout-ci-account',provider:'clerk',subject:'payout-ci-account'};const account=farm.account(identity);account.provider='clerk';account.wallet_address=recipient.address;account.wallet_status='verified';account.wallet_links=[{chain:'solana',address:recipient.address,verified_at:new Date().toISOString(),primary:true}];account.credits=90;account.payout_eligible_credits=90;
  farm.state.payouts.push({id:'legacy-queue-item-001',key:'clerk:old-legacy-account',user_id:'old-user',wallet_address:recipient.address,amount_credits:10,status:'queued',requested_at:new Date().toISOString()});await farm.persist();
  service=new SolanaPayoutService({store,config,signer,rpc,onState:state=>farm.state=state,logger:{warn(){}}});await service.open();await service.open();farm.payoutService=service;
  const imported=await store.pool.query("select id,status,tx_signature from world_payout_withdrawals where request_key='legacy:legacy-queue-item-001'");assert.equal(imported.rowCount,1);assert.equal(imported.rows[0].status,'REQUIRES_REVIEW');assert.equal(imported.rows[0].tx_signature,null,'legacy rows without chain evidence never auto-pay');
  staleStore=await new WorldStore({directory,databaseUrl:database.url}).open();const staleSnapshot=await staleStore.load();
  const id=requestId();const first=await service.request(identity,{request_id:id,amount_credits:10});assert.equal(first.withdrawal.status,'APPROVED');assert.equal(farm.view(identity).credits,80);assert.equal(farm.view(identity).payout_reserved_credits,10);
  await assert.rejects(staleStore.save(staleSnapshot),error=>error.code==='STALE_WORLD_STATE','a stale app instance cannot overwrite payout reservations');await staleStore.close();staleStore=null;
  const duplicate=await service.request(identity,{request_id:id,amount_credits:10});assert.equal(duplicate.duplicate,true);assert.equal(farm.view(identity).payout_reserved_credits,10);
  await service.stop();await store.close();store=null;
  // New storage and service objects model a process restart, not an in-memory restore.
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();service=new SolanaPayoutService({store,config,signer,rpc,onState:state=>farm.state=state});await service.open();
  assert.equal(farm.view(identity).credits,80);assert.equal(farm.view(identity).payout_reserved_credits,10);assert.equal((await service.history(identity)).length,1);
  store2=await new WorldStore({directory,databaseUrl:database.url}).open();service2=new SolanaPayoutService({store:store2,config,signer,rpc,onState:state=>farm.state=state,logger:{warn(){}}});await service2.open();
  await service.control({actor:'ci-operator',paused:true});assert.equal(await service.processOne(),false);assert.equal(sends,0,'pause holds requests before chain submission');
  await service.control({actor:'ci-operator',paused:false});ambiguousOnce=true;await Promise.all([service.processOne(),service2.processOne()]);assert.ok(onChain?.signature,'worker submitted a signed transaction');
  await service.stop();await service2.stop();await store.close();store=null;await store2.close();store2=null;
  // The RPC response was lost after acceptance. Recreate the service, discover finality, and settle the existing signature without another send.
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();service=new SolanaPayoutService({store,config,signer,rpc,onState:state=>farm.state=state,logger:{warn(){}}});await service.open();
  await service.processOne();assert.equal(sends,1,'restart reuses transaction signature and never broadcasts a replacement');
  assert.equal((await service.history(identity))[0].status,'CONFIRMED');assert.equal(farm.view(identity).payout_reserved_credits,0);assert.equal(farm.view(identity).credits,80);
  const nextId=requestId();await service.request(identity,{request_id:nextId,amount_credits:10});config.globalDailyCapLamports=50;
  await service.processOne();assert.equal((await service.history(identity))[0].status,'REQUIRES_REVIEW','worker rechecks current daily capacity before signing');
  config.globalDailyCapLamports=1_000;await service.approve((await service.history(identity))[0].id,{actor:'ci-operator',reason:'reviewed configured daily capacity'});height=101;await service.processOne();
  assert.equal((await service.history(identity))[0].status,'REQUIRES_REVIEW','expired blockhash with no history requires review');assert.equal(sends,1,'expired transaction is never replaced automatically');
  const stranger={key:'guest:private',provider:'guest'};const guest=farm.account(stranger);guest.credits=100;guest.payout_eligible_credits=0;await farm.persist();
  await assert.rejects(service.request(stranger,{request_id:requestId(),amount_credits:10}),/Sign in with a linked account/);
  await assert.rejects(service.request(identity,{request_id:requestId(),amount_credits:81}),/Insufficient redeemable credits/);
 }finally{if(service)await service.stop();if(service2)await service2.stop();if(store)await store.close();if(store2)await store2.close();if(staleStore)await staleStore.close();await rm(directory,{recursive:true,force:true});await database.close();}
});
