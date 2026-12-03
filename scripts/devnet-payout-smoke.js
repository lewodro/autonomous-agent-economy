import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { WorldStore } from '../service/world-store.js';
import { WorldFarm } from '../service/world-farm.js';
import { SolanaRpc } from '../service/solana-rpc.js';
import { DevnetFileSigner } from '../service/solana-signer.js';
import { SolanaPayoutService, solscanTransactionUrl } from '../service/solana-payout-service.js';
import { encodeBase58 } from '../service/solana-transaction.js';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required for the real Devnet payout smoke test');
const encode=bytes=>encodeBase58(bytes), key=()=>{const pair=generateKeyPairSync('ed25519');return {pair,address:encode(pair.publicKey.export({format:'der',type:'spki'}).subarray(-32))};};
const Pool=pg.Pool||pg.default?.Pool;
const dbName=`aae_devnet_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:process.env.DATABASE_URL,max:1});
await admin.query(`create database "${dbName}"`);
const databaseUrl=new URL(process.env.DATABASE_URL);databaseUrl.pathname=`/${dbName}`;
const root=await mkdtemp(path.join(os.tmpdir(),'aae-devnet-payout-'));
const keyFile=process.env.DEVNET_PAYOUT_TEST_KEYFILE||path.join(root,'devnet-signer.json');let store, signer;
try{
 const generated=generateKeyPairSync('ed25519');const secret=generated.privateKey.export({format:'der',type:'pkcs8'}).subarray(-32);const publicBytes=generated.publicKey.export({format:'der',type:'spki'}).subarray(-32);
 await mkdir(root,{recursive:true});
 try{await readFile(keyFile);}catch{await writeFile(keyFile,JSON.stringify([...Buffer.concat([secret,publicBytes])]),{mode:0o600});await chmod(keyFile,0o600);}
 const keyBytes=JSON.parse(await readFile(keyFile,'utf8'));const operational=encode(Buffer.from(keyBytes).subarray(32));
 const reserve=encode(generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(-32));
 const variables={WORLD_SOL_PAYOUTS_ENABLED:'1',WORLD_PAYOUT_MODE:'automatic',WORLD_SOL_PAYOUT_CLUSTER:'devnet',SOLANA_NETWORK:'devnet',WORLD_SOL_PAYOUT_ACK:'I_UNDERSTAND_TEST_SOL_ONLY',WORLD_TREASURY_ADDRESS:reserve,WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS:operational,WORLD_LAMPORTS_PER_CREDIT:'100000',WORLD_MIN_WITHDRAWAL_CREDITS:'10',WORLD_MAX_WITHDRAWAL_CREDITS:'100',WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS:'10000000',WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS:'100000000',WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS:'1000000000',WORLD_MAX_PENDING_WITHDRAWALS:'20',WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS:'100000000',WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS:'100000',WORLD_AUTO_APPROVAL_MAX_LAMPORTS:'10000000',WORLD_PAYOUT_ACCOUNT_AGE_DAYS:'0',WORLD_PAYOUT_RPC_URL:'https://api.devnet.solana.com',WORLD_PAYOUT_GENESIS_HASH:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',WORLD_PAYOUT_SIGNER_MODE:'devnet-file',WORLD_PAYOUT_DEVNET_KEYFILE:keyFile,NODE_ENV:'test'};
 Object.assign(process.env,variables);
 const {readPayoutConfig}=await import('../service/payout-config.js');const config=readPayoutConfig();
 const rpc=new SolanaRpc({url:config.rpcUrl,genesisHash:config.genesisHash});await rpc.verifyCluster();
 signer=await new DevnetFileSigner({cluster:'devnet',keyFile}).open();
 let airdrop=null;
 try{airdrop=await rpc.airdrop(operational,1_000_000_000);console.log(JSON.stringify({event:'devnet_operational_wallet_funded',signature:airdrop}));}
 catch(error){
  if(error.rpcCode!==410)throw error;
  console.log(JSON.stringify({event:'manual_devnet_faucet_required',address:operational,amount_sol:'1',faucet:'https://faucet.solana.com'}));
  const waitUntil=Date.now()+10*60_000;
  while(Date.now()<waitUntil){if(await rpc.balance(operational)>=100_200_000){console.log(JSON.stringify({event:'devnet_wallet_funded',address:operational}));break;}await new Promise(resolve=>setTimeout(resolve,5_000));}
  if(await rpc.balance(operational)<100_200_000)throw new Error('The temporary Devnet signer was not funded before the 10 minute wait expired');
 }
 const recipient=key();const directory=path.join(root,'matches');store=await new WorldStore({directory,databaseUrl:databaseUrl.toString()}).open();const farm=new WorldFarm(store);await farm.restore();
 const identity={key:`clerk:${randomUUID()}`,provider:'clerk',subject:randomUUID(),name:'Devnet payout test'};const account=farm.account(identity);
 const challengeResponse=await farm.createWalletChallenge(identity,{wallet_address:recipient.address,domain:'payout-test.local'});const challenge=challengeResponse.challenge;
 const signature=sign(null,Buffer.from(challenge.message),recipient.pair.privateKey);let challengeSig=encode(signature);
 const verified=await farm.verifyWalletChallenge(identity,{challenge_id:challenge.id,wallet_address:recipient.address,signature:challengeSig},'payout-test.local');
 if(verified.account.wallet.status!=='verified')throw new Error('Wallet verification challenge did not complete');
 const owned=farm.account(identity);owned.credits=10;owned.payout_eligible_credits=10;await farm.persist();
 const service=new SolanaPayoutService({store,config,signer,rpc,onState:state=>farm.state=state});await service.open();
 const requested=await service.request(identity,{request_id:`devnet-${randomUUID()}`,amount_credits:10});
 if(requested.withdrawal.status!=='APPROVED')throw new Error('Small Devnet payout was not automatically approved');
 const deadline=Date.now()+180_000;let withdrawal;
 while(Date.now()<deadline){await service.processOne();withdrawal=(await service.history(identity))[0];if(withdrawal?.status==='CONFIRMED')break;if(withdrawal?.status==='REQUIRES_REVIEW')throw new Error(`Payout requires review: ${withdrawal.review_reason}`);await new Promise(resolve=>setTimeout(resolve,2_000));}
 if(withdrawal?.status!=='CONFIRMED')throw new Error('Devnet payout did not finalize before timeout');
 const remaining=await rpc.balance(recipient.address);if(remaining<1_000_000)throw new Error('Recipient Devnet balance does not reflect transfer');
 console.log(JSON.stringify({event:'devnet_payout_finalized',withdrawal_id:withdrawal.id,credits:withdrawal.credits,lamports:withdrawal.lamports,signature:withdrawal.tx_signature,solscan:solscanTransactionUrl('devnet',withdrawal.tx_signature),recipient_balance_lamports:remaining,reserved_credits:farm.view(identity).payout_reserved_credits}));
 await service.stop();
}finally{
 signer?.close();if(store)await store.close();await rm(root,{recursive:true,force:true});if(!process.env.DEVNET_PAYOUT_TEST_KEYFILE)await rm(keyFile,{force:true});
 await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()',[dbName]);await admin.query(`drop database if exists "${dbName}"`);await admin.end();
}
