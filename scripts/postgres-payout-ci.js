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
import { encodeBase58, systemTransferMessage, serializeSignedTransaction } from '../service/solana-transaction.js';
import { CLASSIC_TOKEN_PROGRAM_ID, tokenAccountAddress } from '../service/solana-token-transaction.js';

const databaseUrl=process.env.DATABASE_URL;
if(!databaseUrl)throw new Error('DATABASE_URL is required; payout restart CI never falls back to in-memory storage');
const Pool=pg.Pool||pg.default?.Pool;
const b58=buffer=>encodeBase58(buffer);
const wallet=()=>{const key=generateKeyPairSync('ed25519');return {key,address:b58(key.publicKey.export({format:'der',type:'spki'}).subarray(-32))};};
const requestId=()=>`payout-${randomUUID()}`;

async function isolatedDb(){const name=`aae_payout_${randomUUID().replaceAll('-','')}`;const admin=new Pool({connectionString:databaseUrl,max:1});await admin.query(`create database "${name}"`);const url=new URL(databaseUrl);url.pathname=`/${name}`;return {url:url.toString(),async close(){await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[name]);await admin.query(`drop database if exists "${name}"`);await admin.end();}};}

function settings(payer,destination){const config={enabled:true,mode:'automatic',cluster:'devnet',publicTreasuryAddress:wallet().address,operationalAddress:payer,lamportsPerCredit:3,minWithdrawalCredits:10,maxWithdrawalCredits:100,dailyAccountCapLamports:300,globalDailyCapLamports:1_000,globalBudgetLamports:10_000,maxPending:30,reserveFloorLamports:100,feeAllowanceLamports:10_000,autoApprovalMaxLamports:300,minAccountAgeDays:0,emergencyPause:false,genesisHash:'devnet-test-genesis'};return config;}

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
  store2=await new WorldStore({directory,databaseUrl:database.url}).open();service2=new SolanaPayoutService({store:store2,config,signer,rpc,onState:state=>farm.state=state,logger:{warn(){}}});await service2.open();
  const id=requestId();const concurrent=await Promise.all([service.request(identity,{request_id:id,amount_credits:10}),service2.request(identity,{request_id:id,amount_credits:10})]);const first=concurrent.find(value=>!value.duplicate);assert.ok(first);assert.equal(first.withdrawal.status,'APPROVED');assert.equal(concurrent.filter(value=>value.duplicate).length,1);assert.equal(farm.view(identity).credits,80);assert.equal(farm.view(identity).payout_reserved_credits,10);
  await assert.rejects(staleStore.save(staleSnapshot),error=>error.code==='STALE_WORLD_STATE','a stale app instance cannot overwrite payout reservations');await staleStore.close();staleStore=null;
  await service.stop();await service2.stop();await store.close();store=null;await store2.close();store2=null;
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

test('manual payout review, rejection, signature persistence, restart, replay and lifetime budget use Postgres', {timeout:120_000}, async()=>{
 const database=await isolatedDb();const directory=await mkdtemp(path.join(os.tmpdir(),'aae-manual-payout-'));let store,service;
 try{
  const payer=wallet(),recipient=wallet(),config=settings(payer.address,recipient.address);config.mode='manual';config.publicTreasuryAddress=payer.address;config.operationalAddress=payer.address;config.globalBudgetLamports=30;config.emergencyPause=false;
  let onChain=null,sends=0,height=10;
  const rpc={verifyCluster:async()=>config.genesisHash,balance:async()=>1_000_000,accountInfo:async()=>({}),minimumRentExemption:async()=>0,feeForMessage:async()=>5,latestBlockhash:async()=>({blockhash:wallet().address,lastValidBlockHeight:100}),signature:async sig=>onChain?.signature===sig?{confirmationStatus:'finalized',err:null}:null,blockHeight:async()=>height,
   send:async raw=>{sends++;const signature=b58(Buffer.from(raw).subarray(1,65));onChain={signature};return signature;},
   transaction:async()=>({slot:8,meta:{err:null,fee:5},transaction:{message:{instructions:[{program:'system',parsed:{type:'transfer',info:{source:payer.address,destination:recipient.address,lamports:30}}}]}}})};
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const farm=new WorldFarm(store);await farm.restore();
  const identity={key:'clerk:manual-payout-account',provider:'clerk',subject:'manual-payout-account',name:'Verified test farmer'};const account=farm.account(identity);account.wallet_address=recipient.address;account.wallet_status='verified';account.wallet_links=[{chain:'solana',address:recipient.address,verified_at:new Date().toISOString(),primary:true}];account.credits=90;account.payout_eligible_credits=90;
  const unverified=farm.account({key:'clerk:unverified-test-account',provider:'clerk',subject:'unverified-test-account',name:'Unverified test farmer'});unverified.wallet_address=wallet().address;unverified.wallet_status='verified';unverified.wallet_links=[];await farm.persist();
  service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>farm.state=state});await service.open();
  const snapshot=await service.operatorSnapshot();assert.equal(snapshot.accounts.length,2);assert.deepEqual(snapshot.accounts.map(value=>value.wallet_status).sort(),['unverified','verified']);assert.equal(snapshot.accounts.find(value=>value.display_name==='Verified test farmer')?.wallet_address,recipient.address);assert.equal(snapshot.accounts.find(value=>value.display_name==='Verified test farmer')?.eligible_credits,90);assert.ok(snapshot.accounts.find(value=>value.display_name==='Verified test farmer')?.wallet_verified_at);assert.equal(snapshot.accounts.find(value=>value.display_name==='Unverified test farmer')?.wallet_verified_at,null);
  const first=await service.request(identity,{request_id:requestId(),amount_credits:10});const id=first.withdrawal.id;assert.equal(first.withdrawal.status,'REQUIRES_REVIEW');assert.equal(farm.view(identity).payout_reserved_credits,10);
  await service.approve(id,{actor:'ci-operator',reason:'reviewed Devnet test request'});await assert.rejects(service.approve(id,{actor:'ci-operator',reason:'duplicate'}),/eligible for manual approval/);
  const prepared=await service.prepareManualSigning(id,{actor:'ci-operator'});assert.equal(prepared.destination,recipient.address);assert.equal(prepared.lamports,30);
  await assert.rejects(service.signManual(id,{actor:'ci-operator',signer:{publicAddress:recipient.address,signMessage:async()=>Buffer.alloc(64)}}),/does not match/);
  const badSigner={publicAddress:payer.address,signMessage:async()=>Buffer.alloc(64)};await assert.rejects(service.signManual(id,{actor:'ci-operator',signer:badSigner}),/signature does not match/);
  for(const tamper of [{destination:wallet().address,lamports:30},{destination:recipient.address,lamports:31}]){
   const altered=systemTransferMessage({feePayer:payer.address,destination:tamper.destination,lamports:tamper.lamports,blockhash:prepared.blockhash});
   await assert.rejects(service.signManual(id,{actor:'ci-operator',signer:{publicAddress:payer.address,signMessage:async()=>sign(null,altered,payer.key.privateKey)}}),/signature does not match/,'destination or amount alterations cannot be signed as the stored payment');
  }
  await service.control({actor:'ci-operator',paused:true});const signer={publicAddress:payer.address,signMessage:async message=>sign(null,message,payer.key.privateKey)};
  await assert.rejects(service.signManual(id,{actor:'ci-operator',signer}),/paused/);await service.control({actor:'ci-operator',paused:false});
  const persistedRow=(await store.pool.query('select * from world_payout_withdrawals where id=$1',[id])).rows[0];
  const payout=await service.buildPayout(persistedRow,prepared.blockhash);
  const browserSigned=serializeSignedTransaction(payout.message,sign(null,payout.message,payer.key.privateKey)).toString('base64');
  const submitted=await service.submitManualWalletSignature(id,{actor:'ci-operator',signedTransaction:browserSigned});assert.ok(submitted.signature);
  await assert.rejects(service.submitManualWalletSignature(id,{actor:'ci-operator',signedTransaction:browserSigned}),/not awaiting its first wallet signature/,'signed requests cannot be submitted a second time');
  const stored=await store.pool.query('select status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1',[id]);assert.equal(stored.rows[0].status,'SUBMITTED');assert.equal(stored.rows[0].tx_signature,submitted.signature);assert.ok(stored.rows[0].signed_transaction,'signed bytes are durable before broadcast');
  await service.stop();await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const restartedFarm=new WorldFarm(store);await restartedFarm.restore();service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>restartedFarm.state=state});await service.open();
  await service.processOne({submittedOnly:true,id});await service.processOne({submittedOnly:true,id});assert.equal(sends,1);assert.equal((await service.history(identity))[0].status,'CONFIRMED');assert.equal(restartedFarm.view(identity).credits,80);assert.equal(restartedFarm.view(identity).payout_eligible_credits,80);assert.equal(restartedFarm.view(identity).payout_reserved_credits,0);
  const confirmed=await store.pool.query('select * from world_payout_withdrawals where id=$1',[id]);assert.equal((await service.finishCredit(confirmed.rows[0])).result,false,'replayed finalization is a no-op');assert.equal(restartedFarm.view(identity).credits,80);assert.equal(sends,1);
  let budgetError=null;try{await service.request(identity,{request_id:requestId(),amount_credits:10});}catch(error){budgetError=error;}assert.equal(budgetError?.code,'PAYOUT_BUDGET_EXHAUSTED','paid lifetime obligations remain charged to the hard budget');
  config.globalBudgetLamports=60;const rejected=await service.request(identity,{request_id:requestId(),amount_credits:10});assert.equal(rejected.withdrawal.status,'REQUIRES_REVIEW');await service.reject(rejected.withdrawal.id,{actor:'ci-operator',reason:'test rejection'});assert.equal(restartedFarm.view(identity).credits,80);assert.equal(restartedFarm.view(identity).payout_reserved_credits,0);await assert.rejects(service.reject(rejected.withdrawal.id,{actor:'ci-operator',reason:'duplicate'}),/rejected safely/);
  const expiring=await service.request(identity,{request_id:requestId(),amount_credits:10});await service.approve(expiring.withdrawal.id,{actor:'ci-operator',reason:'expiry test'});await service.prepareManualSigning(expiring.withdrawal.id,{actor:'ci-operator'});height=101;
  await assert.rejects(service.signManual(expiring.withdrawal.id,{actor:'ci-operator',signer}),/expired before signing/);const expired=await service.adminRecord(expiring.withdrawal.id);assert.equal(expired.status,'REQUIRES_REVIEW');assert.equal(sends,1);
 }finally{if(service)await service.stop();if(store)await store.close();await rm(directory,{recursive:true,force:true});await database.close();}
});

test('generic SPL payout persists integer units and finalizes one exact checked transfer after restart', {timeout:120_000}, async()=>{
 const database=await isolatedDb();const directory=await mkdtemp(path.join(os.tmpdir(),'aae-spl-payout-'));let store,service;
 try{
  const payer=wallet(),recipient=wallet(),mint=wallet().address,sourceAta=await tokenAccountAddress(payer.address,mint),destinationAta=await tokenAccountAddress(recipient.address,mint);
  const config={enabled:true,mode:'manual',cluster:'devnet',assetCode:'SPL_TOKEN',assetSymbol:'AAE',assetMint:mint,assetDecimals:6,baseUnitsPerCredit:250_000,lamportsPerCredit:250_000,tokenProgramId:CLASSIC_TOKEN_PROGRAM_ID,publicTreasuryAddress:payer.address,operationalAddress:payer.address,minWithdrawalCredits:40,maxWithdrawalCredits:40,dailyAccountCapLamports:10_000_000,globalDailyCapLamports:10_000_000,globalBudgetLamports:10_000_000,maxPending:10,reserveFloorLamports:100_000_000,feeAllowanceLamports:100_000,autoApprovalMaxLamports:0,minAccountAgeDays:0,emergencyPause:false,genesisHash:'devnet-test-genesis'};
  let chain=null,sends=0,height=10;const mintData=Buffer.alloc(82);mintData[44]=6;mintData[45]=1;
  const rpc={verifyCluster:async()=>config.genesisHash,tokenMintInfo:async()=>({owner:CLASSIC_TOKEN_PROGRAM_ID,data:[mintData.toString('base64'),'base64']}),tokenAmount:async address=>address===sourceAta?{amount:'50000000',mint,owner:payer.address,program:CLASSIC_TOKEN_PROGRAM_ID,decimals:6}:null,balance:async()=>500_000_000,accountInfo:async()=>({}),minimumRentExemption:async()=>2_000_000,feeForMessage:async()=>5000,latestBlockhash:async()=>({blockhash:wallet().address,lastValidBlockHeight:100}),signature:async sig=>chain?.signature===sig?{confirmationStatus:'finalized',err:null}:null,blockHeight:async()=>height,
   send:async raw=>{sends++;const signature=b58(Buffer.from(raw).subarray(1,65));chain={signature};return signature;},
   transaction:async()=>({slot:12,meta:{err:null,fee:5000},transaction:{message:{instructions:[{program:'spl-token',parsed:{type:'transferChecked',info:{authority:payer.address,source:sourceAta,destination:destinationAta,mint,tokenAmount:{amount:'10000000',decimals:6}}}}]}}})};
  const signer={publicAddress:payer.address,signMessage:async message=>sign(null,message,payer.key.privateKey)};store=await new WorldStore({directory,databaseUrl:database.url}).open();const farm=new WorldFarm(store);await farm.restore();
  const identity={key:'clerk:spl-payout-ci-account',provider:'clerk',subject:'spl-payout-ci-account'},account=farm.account(identity);account.wallet_address=recipient.address;account.wallet_status='verified';account.wallet_links=[{chain:'solana',address:recipient.address,verified_at:new Date().toISOString(),primary:true}];account.credits=80;account.payout_eligible_credits=80;await farm.persist();
  service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>farm.state=state});await service.open();const result=await service.request(identity,{request_id:requestId(),amount_credits:40});assert.equal(result.withdrawal.amount_base_units,'10000000');assert.equal(result.withdrawal.asset_symbol,'AAE');
  await assert.rejects(service.request(identity,{request_id:requestId(),amount_credits:40}),error=>error.code==='DAILY_LIMIT','SPL limits must compare token base units rather than the SOL-only lamports column');
  config.dailyAccountCapLamports=20_000_000;config.globalDailyCapLamports=20_000_000;
  await assert.rejects(service.request(identity,{request_id:requestId(),amount_credits:40}),error=>error.code==='PAYOUT_BUDGET_EXHAUSTED','pending SPL obligations consume the configured asset budget');
  await service.approve(result.withdrawal.id,{actor:'ci-operator',reason:'review test token request'});const prepared=await service.prepareManualSigning(result.withdrawal.id,{actor:'ci-operator'});const row=(await store.pool.query('select * from world_payout_withdrawals where id=$1',[result.withdrawal.id])).rows[0];const payout=await service.buildPayout(row,prepared.blockhash);const tx=serializeSignedTransaction(payout.message,sign(null,payout.message,payer.key.privateKey)).toString('base64');
  await service.submitManualWalletSignature(result.withdrawal.id,{actor:'ci-operator',signedTransaction:tx});assert.equal(sends,1);await service.stop();await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();const restartedFarm=new WorldFarm(store);await restartedFarm.restore();service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>restartedFarm.state=state});await service.open();await service.processOne({submittedOnly:true,id:result.withdrawal.id});
  const final=(await service.history(identity))[0];assert.equal(final.status,'CONFIRMED');assert.equal(final.amount_base_units,'10000000');assert.equal(sends,1,'restart reconciles the original signed payment and does not send a replacement');assert.equal(restartedFarm.view(identity).payout_reserved_credits,0);assert.equal(restartedFarm.view(identity).credits,40);
 }finally{if(service)await service.stop();if(store)await store.close();await rm(directory,{recursive:true,force:true});await database.close();}
});

test('Wallet Standard ownership proof and Clerk account association survive a Postgres process restart', {timeout:120_000}, async()=>{
 const database=await isolatedDb();const directory=await mkdtemp(path.join(os.tmpdir(),'aae-wallet-restart-'));let store;
 try{
  const pair=wallet(),identity={key:'clerk:wallet-restart-account',provider:'clerk',subject:'wallet-restart-account'};
  store=await new WorldStore({directory,databaseUrl:database.url}).open();let farm=new WorldFarm(store);await farm.restore();farm.account(identity);
  const issued=await farm.createWalletChallenge(identity,{wallet_address:pair.address,domain:'lastseat.ing'}),signature=b58(sign(null,Buffer.from(issued.challenge.message),pair.key.privateKey));
  const verified=await farm.verifyWalletChallenge(identity,{challenge_id:issued.challenge.id,wallet_address:pair.address,signature},'lastseat.ing');assert.equal(verified.account.wallet.status,'verified');await store.close();store=null;
  store=await new WorldStore({directory,databaseUrl:database.url}).open();farm=new WorldFarm(store);await farm.restore();const account=farm.view(identity);
  assert.equal(account.wallet.status,'verified');assert.equal(account.wallet.address,pair.address);assert.equal(account.wallet.links.filter(link=>link.primary&&link.verified_at).length,1);
  await assert.rejects(farm.verifyWalletChallenge(identity,{challenge_id:issued.challenge.id,wallet_address:pair.address,signature},'lastseat.ing'),error=>error.code==='CHALLENGE_USED');
 }finally{if(store)await store.close();await rm(directory,{recursive:true,force:true});await database.close();}
});
