import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, chmod, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { decodeBase58, encodeBase58, systemTransferMessage, serializeSignedTransaction, verifySignedTransfer } from '../service/solana-transaction.js';
import { DevnetFileSigner, RemotePayoutSigner } from '../service/solana-signer.js';
import { readPayoutConfig } from '../service/payout-config.js';

const address = bytes => encodeBase58(bytes);
const key = () => { const pair=generateKeyPairSync('ed25519'); const der=pair.publicKey.export({format:'der',type:'spki'}); return {pair,public:address(der.subarray(-32))}; };

test('payout transfer builder signs a canonical single SystemProgram instruction',()=>{
  const payer=key(),recipient=key(),blockhash=key().public,lamports=123456789;
  const message=systemTransferMessage({feePayer:payer.public,destination:recipient.public,lamports,blockhash});
  const signature=sign(null,message,payer.pair.privateKey);
  const tx=serializeSignedTransaction(message,signature).toString('base64');
  assert.equal(verifySignedTransfer(tx,message,payer.public).signature,address(signature));
  assert.throws(()=>verifySignedTransfer(tx,message,recipient.public),/does not match/);
  assert.throws(()=>systemTransferMessage({feePayer:payer.public,destination:payer.public,lamports,blockhash}),/Invalid payout public key/);
});

test('Devnet signer requires an isolated 0600 keypair file and signs only with its key',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'payout-signer-'));
  try {
    const pair=generateKeyPairSync('ed25519');
    const secret=pair.privateKey.export({format:'der',type:'pkcs8'}).subarray(-32);
    const pub=pair.publicKey.export({format:'der',type:'spki'}).subarray(-32);
    const file=path.join(directory,'devnet.json');
    await writeFile(file,JSON.stringify([...Buffer.concat([secret,pub])]),{mode:0o600}); await chmod(file,0o600);
    const signer=await new DevnetFileSigner({cluster:'devnet',keyFile:file}).open();
    const message=Buffer.from('payout test'); const sig=await signer.signMessage(message);
    assert.equal(signer.publicAddress,address(pub)); assert.equal(verify(null,message,pair.publicKey,sig),true); await signer.close();
    assert.throws(()=>new DevnetFileSigner({cluster:'mainnet-beta',keyFile:file}),/restricted to Devnet/);
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('remote signer adapter accepts only a verifiable signature for the requested operational key',async()=>{
  const pair=generateKeyPairSync('ed25519');const publicAddress=address(pair.publicKey.export({format:'der',type:'spki'}).subarray(-32));let request;
  const signer=new RemotePayoutSigner({url:'https://signer.example/v1/sign-message',token:'x'.repeat(40),publicAddress,fetchImpl:async(_url,options)=>{request=JSON.parse(options.body);const signature=sign(null,Buffer.from(request.message_base64,'base64'),pair.privateKey);return{ok:true,json:async()=>({withdrawal_id:request.withdrawal_id,public_key:publicAddress,signature_base64:signature.toString('base64')})};}});
  const message=Buffer.from('transfer bytes');const signature=await signer.signMessage(message,{withdrawalId:'withdrawal-0001',blockhash:'blockhash',cluster:'devnet'});
  assert.equal(verify(null,message,pair.publicKey,signature),true);assert.equal(request.withdrawal_id,'withdrawal-0001');assert.ok(request.message_base64);
  assert.throws(()=>new RemotePayoutSigner({url:'http://signer.example',token:'x'.repeat(40),publicAddress}),/HTTPS/);
});

test('payout config fails closed until every economic and network control is explicit',()=>{
  assert.equal(readPayoutConfig({WORLD_SOL_PAYOUTS_ENABLED:'0'}).enabled,false);
  assert.throws(()=>readPayoutConfig({WORLD_SOL_PAYOUTS_ENABLED:'1'}),/WORLD_SOL_PAYOUT_CLUSTER/);
  const payer=key().public,treasury=key().public;
  const env={WORLD_SOL_PAYOUTS_ENABLED:'1',WORLD_PAYOUT_MODE:'automatic',WORLD_SOL_PAYOUT_CLUSTER:'devnet',SOLANA_NETWORK:'devnet',WORLD_SOL_PAYOUT_ACK:'I_UNDERSTAND_TEST_SOL_ONLY',
    WORLD_TREASURY_ADDRESS:treasury,WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS:payer,WORLD_LAMPORTS_PER_CREDIT:'2',WORLD_MIN_WITHDRAWAL_CREDITS:'10',
    WORLD_MAX_WITHDRAWAL_CREDITS:'100',WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS:'1000',WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS:'5000',WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS:'10000',WORLD_MAX_PENDING_WITHDRAWALS:'20',
    WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS:'100',WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS:'500',WORLD_AUTO_APPROVAL_MAX_LAMPORTS:'100',WORLD_PAYOUT_ACCOUNT_AGE_DAYS:'0',
    WORLD_PAYOUT_RPC_URL:'https://api.devnet.solana.com',WORLD_PAYOUT_GENESIS_HASH:'devnet-genesis-hash-0123456789',WORLD_PAYOUT_SIGNER_MODE:'remote-hsm',WORLD_PAYOUT_SIGNER_URL:'https://signer.example/v1',WORLD_PAYOUT_SIGNER_TOKEN:'x'.repeat(40)};
  assert.equal(readPayoutConfig(env).maxWithdrawalCredits,100);
  assert.equal(readPayoutConfig(env).mode,'automatic');
  assert.throws(()=>readPayoutConfig({...env,WORLD_TREASURY_ADDRESS:payer}),/must be separate/);
  assert.throws(()=>readPayoutConfig({...env,WORLD_LAMPORTS_PER_CREDIT:'0'}),/outside the supported range/);
  assert.equal(decodeBase58(payer).length,32);
});

test('mainnet payout config defaults to reviewed manual mode and requires a separate automatic wallet only in auto mode',()=>{
  const treasury=key().public;
  const base={WORLD_SOL_PAYOUTS_ENABLED:'1',WORLD_SOL_PAYOUT_CLUSTER:'mainnet-beta',SOLANA_NETWORK:'mainnet-beta',WORLD_SOL_PAYOUT_ACK:'I_UNDERSTAND_REAL_SOL',WORLD_TREASURY_ADDRESS:treasury,
    WORLD_LAMPORTS_PER_CREDIT:'1',WORLD_MIN_WITHDRAWAL_CREDITS:'1',WORLD_MAX_WITHDRAWAL_CREDITS:'100',WORLD_DAILY_PAYOUT_ACCOUNT_CAP_LAMPORTS:'100',WORLD_GLOBAL_DAILY_PAYOUT_CAP_LAMPORTS:'100',WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS:'100',WORLD_MAX_PENDING_WITHDRAWALS:'5',WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS:'0',WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS:'1',WORLD_AUTO_APPROVAL_MAX_LAMPORTS:'0',WORLD_PAYOUT_ACCOUNT_AGE_DAYS:'7',WORLD_PAYOUT_RPC_URL:'https://api.mainnet-beta.solana.com',WORLD_PAYOUT_GENESIS_HASH:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',NODE_ENV:'production'};
  const manual=readPayoutConfig(base);assert.equal(manual.mode,'manual');assert.equal(manual.operationalAddress,treasury);assert.equal(manual.signer.mode,'manual-wallet');
  assert.throws(()=>readPayoutConfig({...base,WORLD_PAYOUT_MODE:'automatic'}),/WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS/);
  assert.throws(()=>readPayoutConfig({...base,WORLD_PAYOUT_GLOBAL_BUDGET_LAMPORTS:'99'}),/lifetime budget/);
});
