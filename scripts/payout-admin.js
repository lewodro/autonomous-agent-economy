#!/usr/bin/env node
import path from 'node:path';
import { WorldStore } from '../service/world-store.js';
import { readPayoutConfig } from '../service/payout-config.js';
import { SolanaRpc } from '../service/solana-rpc.js';
import { SolanaPayoutService } from '../service/solana-payout-service.js';

const [command,id,...extra]=process.argv.slice(2);
const actor=process.env.WORLD_PAYOUT_ADMIN_ACTOR;
if(!['pending','pause','resume','approve','balance','reconcile'].includes(command)||!actor){
  console.error('Usage: WORLD_PAYOUT_ADMIN_ACTOR=<operator> node scripts/payout-admin.js pending|pause|resume|balance|reconcile|approve <withdrawal-id> [reason]');process.exit(2);
}
const config=readPayoutConfig();
if(!config.enabled)throw new Error('SOL payouts are not configured/enabled');
const root=path.resolve(process.env.MATCHES_DIR||'matches');
const store=await new WorldStore({directory:path.join(root,'world'),databaseUrl:process.env.DATABASE_URL||null}).open();
const service=new SolanaPayoutService({store,config,signer:{publicAddress:config.operationalAddress},rpc:new SolanaRpc({url:config.rpcUrl,genesisHash:config.genesisHash})});
try{
  await service.open();
  if(command==='pending'){const withdrawals=await service.adminList();await service.auditAdmin({actor,action:'inspect_pending',details:{count:withdrawals.length}});console.log(JSON.stringify(withdrawals,null,2));}
  else if(command==='pause'||command==='resume'){await service.control({actor,paused:command==='pause'});console.log(`Payout processing ${command==='pause'?'paused':'resumed'}`);}
  else if(command==='balance'){const lamports=await service.operationalBalance();await service.auditAdmin({actor,action:'inspect_operational_balance'});console.log(JSON.stringify({address:config.operationalAddress,lamports,network:config.cluster}));}
  else if(command==='approve'){await service.approve(id,{actor,reason:extra.join(' ').trim()});console.log(`Approved ${id}; worker may process it.`);}
  else if(command==='reconcile'){let processed=0;for(let i=0;i<100;i++){if(!await service.processOne())break;processed++;}await service.auditAdmin({actor,action:'reconcile',details:{processed}});console.log(JSON.stringify(await service.adminList(),null,2));}
}finally{await store.close();}
