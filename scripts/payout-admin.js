#!/usr/bin/env node
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import os from 'node:os';
import { WorldStore } from '../service/world-store.js';
import { readPayoutConfig } from '../service/payout-config.js';
import { SolanaRpc } from '../service/solana-rpc.js';
import { SolanaPayoutService } from '../service/solana-payout-service.js';
import { OperatorKeypairSigner } from '../service/solana-signer.js';

const [command,id,...extra]=process.argv.slice(2);
const actor=os.userInfo().username;
const commands=['pending','pause','resume','approve','reject','prepare','sign','balance','reconcile'];
if(!commands.includes(command)||!actor){
  console.error('Usage: node scripts/payout-admin.js pending|pause|resume|approve|reject|prepare|sign|balance|reconcile [withdrawal-id] [reason]');process.exit(2);
}
const config=readPayoutConfig();
if(!config.enabled)throw new Error('Payout requests are disabled; enable the payout service in manual mode before managing requests');
const root=path.resolve(process.env.MATCHES_DIR||'matches');
const store=await new WorldStore({directory:path.join(root,'world'),databaseUrl:process.env.DATABASE_URL||null}).open();
const service=new SolanaPayoutService({store,config,signer:config.mode==='manual'?null:{publicAddress:config.operationalAddress},rpc:new SolanaRpc({url:config.rpcUrl,genesisHash:config.genesisHash})});
let operatorSigner=null;
try{
  await service.open();
  if(command==='pending'){
    const withdrawals=await service.adminList();await service.auditAdmin({actor,action:'inspect_pending',details:{count:withdrawals.length}});console.log(JSON.stringify(withdrawals,null,2));
  }else if(command==='pause'||command==='resume'){
    await service.control({actor,paused:command==='pause'});console.log(`Payout processing ${command==='pause'?'paused':'resumed'}`);
  }else if(command==='balance'){
    const lamports=await service.operationalBalance();await service.auditAdmin({actor,action:'inspect_payout_wallet_balance'});console.log(JSON.stringify({address:config.operationalAddress,lamports,network:config.cluster}));
  }else if(command==='approve'){
    const reason=extra.join(' ').trim();await service.approve(id,{actor,reason});console.log(`Approved ${id}; ${config.mode==='manual'?'prepare and sign it locally before broadcast.':'the automatic worker may process it.'}`);
  }else if(command==='reject'){
    const reason=extra.join(' ').trim();await service.reject(id,{actor,reason});console.log(`Rejected ${id}; its reserved eligible credits were released.`);
  }else if(command==='prepare'){
    console.log(JSON.stringify(await service.prepareManualSigning(id,{actor}),null,2));
  }else if(command==='sign'){
    if(config.mode!=='manual')throw new Error('The local operator signing command is available only in manual payout mode');
    if(!stdin.isTTY)throw new Error('Manual signing requires an interactive trusted operator terminal');
    const withdrawal=(await service.adminList()).find(value=>value.id===id);
    if(!withdrawal||withdrawal.status!=='AWAITING_SIGNATURE')throw new Error('Withdrawal is not prepared and awaiting signature');
    console.log(JSON.stringify({id:withdrawal.id,account_ref:withdrawal.account_ref,destination:withdrawal.destination,lamports:withdrawal.lamports,sol:withdrawal.sol_amount,network:withdrawal.network,signature:withdrawal.tx_signature}));
    const readline=createInterface({input:stdin,output:stdout});
    try{const confirmation=await readline.question(`Type SIGN ${id.slice(-8)} to authorize this exact transfer: `);if(confirmation!==`SIGN ${id.slice(-8)}`)throw new Error('Signing cancelled');}finally{readline.close();}
    if(!process.env.WORLD_PAYOUT_OPERATOR_KEYFILE)throw new Error('Set WORLD_PAYOUT_OPERATOR_KEYFILE to a 0600 local Solana keypair file; never place it in the web service environment');
    operatorSigner=await new OperatorKeypairSigner({keyFile:path.resolve(process.env.WORLD_PAYOUT_OPERATOR_KEYFILE)}).open();
    const submitted=await service.signManual(id,{actor,signer:operatorSigner});
    console.log(JSON.stringify({event:'payout_signed_and_persisted',...submitted}));
    await service.processOne({submittedOnly:true,id});
    const latest=await service.adminRecord(id);
    console.log(JSON.stringify({event:'payout_broadcast_or_reconciled',id,status:latest?.status,signature:submitted.signature,explorer_url:submitted.explorer_url}));
  }else if(command==='reconcile'){
    if(!id)throw new Error('Reconcile requires one withdrawal ID');
    const processed=await service.reconcileSubmitted(id,{actor});
    const item=(await service.adminList()).find(value=>value.id===id);
    console.log(JSON.stringify({event:'payout_reconciled',processed,status:item?.status,signature:item?.tx_signature,explorer_url:item?.explorer_url}));
  }
}finally{await operatorSigner?.close();await store.close();}
