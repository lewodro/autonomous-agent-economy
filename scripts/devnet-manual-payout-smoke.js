import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { SolanaRpc } from '../service/solana-rpc.js';
import { OperatorKeypairSigner } from '../service/solana-signer.js';
import { SolanaPayoutService, solscanTransactionUrl } from '../service/solana-payout-service.js';
import { validPublicKey } from '../service/solana-transaction.js';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required for the isolated Devnet manual payout test');
if(!process.env.DEVNET_PAYOUT_TEST_KEYFILE)throw new Error('DEVNET_PAYOUT_TEST_KEYFILE must identify the already-funded Devnet signer key');
if(!process.env.DEVNET_PAYOUT_TEST_RECIPIENT_ADDRESS)throw new Error('Set DEVNET_PAYOUT_TEST_RECIPIENT_ADDRESS to an existing verified Devnet test recipient; this script never creates or funds a recipient wallet');
const recipient=process.env.DEVNET_PAYOUT_TEST_RECIPIENT_ADDRESS;
if(!validPublicKey(recipient))throw new Error('DEVNET_PAYOUT_TEST_RECIPIENT_ADDRESS is invalid');
const Pool=pg.Pool||pg.default?.Pool,dbName=`aae_manual_devnet_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:process.env.DATABASE_URL,max:1});
await admin.query(`create database "${dbName}"`);
const databaseUrl=new URL(process.env.DATABASE_URL);databaseUrl.pathname=`/${dbName}`;
const directory=`/tmp/aae-manual-payout-${randomUUID()}`;
const actor='devnet-manual-e2e';
let store,operatorSigner;
try{
 operatorSigner=await new OperatorKeypairSigner({keyFile:process.env.DEVNET_PAYOUT_TEST_KEYFILE}).open();
 const operational=operatorSigner.publicAddress;
 if(operational===recipient)throw new Error('Funded signer and test recipient must be different addresses');
 const variables={WORLD_SOL_PAYOUTS_ENABLED:'1',WORLD_PAYOUT_MODE:'manual',WORLD_SOL_PAYOUT_CLUSTER:'devnet',SOLANA_NETWORK:'devnet',WORLD_SOL_PAYOUT_ACK:'I_UNDERSTAND_TEST_SOL_ONLY',WORLD_TREASURY_ADDRESS:operational,WORLD_LAMPORTS_PER_CREDIT:'25000',WORLD_MIN_WITHDRAWAL_CREDITS:'40',WORLD_MAX_WITHDRAWAL_CREDITS:'40',WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS:'10000000',WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS:'10000000',WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS:'10000000',WORLD_MAX_PENDING_WITHDRAWALS:'10',WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS:'100000000',WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS:'100000',WORLD_AUTO_APPROVAL_MAX_LAMPORTS:'0',WORLD_PAYOUT_ACCOUNT_AGE_DAYS:'0',WORLD_PAYOUT_RPC_URL:'https://api.devnet.solana.com',WORLD_PAYOUT_GENESIS_HASH:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',NODE_ENV:'test'};
 Object.assign(process.env,variables);
 const {readPayoutConfig}=await import('../service/payout-config.js');const config=readPayoutConfig();
 const rpc=new SolanaRpc({url:config.rpcUrl,genesisHash:config.genesisHash});await rpc.verifyCluster();
 const openingBalance=await rpc.balance(operational);
 if(openingBalance<100_200_000)throw new Error('The existing funded Devnet signer no longer meets payout plus fee and reserve requirements');
 store=await new WorldStore({directory,databaseUrl:databaseUrl.toString()}).open();const farm=new WorldFarm(store);await farm.restore();
 const identity={key:`clerk:manual-e2e:${randomUUID()}`,provider:'clerk',subject:randomUUID(),name:'Manual Devnet payout test'};const account=farm.account(identity);
 account.provider='clerk';account.wallet_address=recipient;account.wallet_status='verified';account.wallet_links=[{id:`wallet-${randomUUID()}`,chain:'solana',address:recipient,verified_at:new Date().toISOString(),created_at:new Date().toISOString(),primary:true}];
 account.credits=40;account.payout_eligible_credits=40;await farm.persist();
 let service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>farm.state=state});await service.open();
 const requested=await service.request(identity,{request_id:`manual-${randomUUID()}`,amount_credits:40});
 if(requested.withdrawal.status!=='REQUIRES_REVIEW')throw new Error('Manual mode did not hold the request for review');
 await service.approve(requested.withdrawal.id,{actor,reason:'verified prior Devnet recipient; manual smoke test'});
 const prepared=await service.prepareManualSigning(requested.withdrawal.id,{actor});
 if(prepared.destination!==recipient||prepared.lamports!==1_000_000)throw new Error('Prepared transaction destination or amount is incorrect');
 const signed=await service.signManual(requested.withdrawal.id,{actor,signer:operatorSigner});
 const persisted=await store.pool.query('select status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1',[requested.withdrawal.id]);
 if(persisted.rows[0]?.status!=='SUBMITTED'||persisted.rows[0]?.tx_signature!==signed.signature||!persisted.rows[0]?.signed_transaction)throw new Error('Signed bytes and signature were not persisted before worker submission');
 await service.stop();await store.close();store=null;
 // Recreate the service layer after local signing and durable persistence, before any broadcast.
 store=await new WorldStore({directory,databaseUrl:databaseUrl.toString()}).open();const restoredFarm=new WorldFarm(store);await restoredFarm.restore();
 service=new SolanaPayoutService({store,config,signer:null,rpc,onState:state=>restoredFarm.state=state});await service.open();
 const deadline=Date.now()+180_000;let withdrawal;
 while(Date.now()<deadline){await service.processOne({submittedOnly:true,id:requested.withdrawal.id});withdrawal=(await service.history(identity))[0];if(withdrawal?.status==='CONFIRMED')break;if(withdrawal?.status==='REQUIRES_REVIEW')throw new Error(`Manual payout requires review: ${withdrawal.review_reason}`);await new Promise(resolve=>setTimeout(resolve,2_000));}
 if(withdrawal?.status!=='CONFIRMED')throw new Error('Manual Devnet payout did not finalize before timeout');
 const finalBalance=await rpc.balance(recipient);if(finalBalance<1_000_000)throw new Error('Existing Devnet recipient did not receive the payout');
 const finalAccount=restoredFarm.view(identity);if(finalAccount.credits!==0||finalAccount.payout_eligible_credits!==0||finalAccount.payout_reserved_credits!==0)throw new Error('Manual payout credit settlement was not exact');
 console.log(JSON.stringify({event:'devnet_manual_payout_finalized',withdrawal_id:withdrawal.id,credits:40,lamports:1_000_000,signature:withdrawal.tx_signature,solscan:solscanTransactionUrl('devnet',withdrawal.tx_signature),recipient,recipient_balance_lamports:finalBalance,credits_after:finalAccount.credits,eligible_after:finalAccount.payout_eligible_credits,reserved_after:finalAccount.payout_reserved_credits,operational_balance_before_lamports:openingBalance,mainnet_touched:false}));
 await service.stop();
}finally{
 await operatorSigner?.close();if(store)await store.close();await rm(directory,{recursive:true,force:true});
 await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[dbName]);await admin.query(`drop database if exists "${dbName}"`);await admin.end();
}
