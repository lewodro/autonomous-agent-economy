import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, chmod, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { decodeBase58, encodeBase58, systemTransferMessage, serializeSignedTransaction, verifySignedTransfer } from '../service/solana-transaction.js';
import { DevnetFileSigner, RemotePayoutSigner } from '../service/solana-signer.js';
import { readPayoutConfig } from '../service/payout-config.js';
import { checkedTokenTransfer, CLASSIC_TOKEN_PROGRAM_ID, tokenAccountAddress, verifyClassicMint } from '../service/solana-token-transaction.js';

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

test('SPL payout builder creates a deterministic checked transfer and accepts only the configured signer',async()=>{
  const payer=key(),recipient=key(),mint=key().public,blockhash=key().public;
  const payout=await checkedTokenTransfer({feePayer:payer.public,destination:recipient.public,mint,amount:10_000_000,decimals:6,blockhash});
  assert.equal(payout.amount,10_000_000);assert.equal(payout.decimals,6);assert.equal(payout.mint,mint);
  assert.equal(payout.source,await tokenAccountAddress(payer.public,mint));
  assert.equal(payout.destinationTokenAccount,await tokenAccountAddress(recipient.public,mint));
  const raw=Buffer.from(payout.unsigned);
  assert.equal(raw[0],1,'one treasury signer is required');assert.ok(raw.subarray(1,65).every(byte=>byte===0),'unsigned tx must have a zeroed treasury signature');
  assert.deepEqual(Buffer.from(raw.subarray(65)),Buffer.from(payout.message));
  const signature=sign(null,payout.message,payer.pair.privateKey),signed=Buffer.concat([Buffer.from([1]),signature,payout.message]).toString('base64');
  assert.equal(verifySignedTransfer(signed,payout.message,payer.public).signature,address(signature));
  assert.throws(()=>verifySignedTransfer(signed,payout.message,recipient.public),/does not match/);
});

test('SPL mint validation accepts initialized classic-token mint metadata only',()=>{
  const data=Buffer.alloc(82);data[44]=6;data[45]=1;
  assert.equal(verifyClassicMint({owner:CLASSIC_TOKEN_PROGRAM_ID,data:[data.toString('base64'),'base64']},6).decimals,6);
  assert.throws(()=>verifyClassicMint({owner:key().public,data:[data.toString('base64'),'base64']},6),/classic SPL Token/);
  assert.throws(()=>verifyClassicMint({owner:CLASSIC_TOKEN_PROGRAM_ID,data:[data.toString('base64'),'base64']},9),/unexpected decimals/);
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

test('SPL economics use integer base units and allow an exact 40 credit to 10 USDC rate',()=>{
  const treasury=key().public,payer=key().public;
  const env={WORLD_SOL_PAYOUTS_ENABLED:'1',WORLD_PAYOUT_ASSET:'SPL_TOKEN',WORLD_PAYOUT_TOKEN_SYMBOL:'USDC',WORLD_PAYOUT_TOKEN_MINT:'4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',WORLD_PAYOUT_TOKEN_DECIMALS:'6',WORLD_PAYOUT_CREDITS_PER_TOKEN:'4',
    WORLD_PAYOUT_MODE:'automatic',WORLD_SOL_PAYOUT_CLUSTER:'devnet',SOLANA_NETWORK:'devnet',WORLD_SOL_PAYOUT_ACK:'I_UNDERSTAND_TEST_SOL_ONLY',WORLD_TREASURY_ADDRESS:treasury,WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS:payer,
    WORLD_MIN_WITHDRAWAL_CREDITS:'40',WORLD_MAX_WITHDRAWAL_CREDITS:'40',WORLD_DAILY_PAYOUT_ACCOUNT_CAP_TOKEN_BASE_UNITS:'10000000',WORLD_GLOBAL_DAILY_PAYOUT_CAP_TOKEN_BASE_UNITS:'10000000',WORLD_PAYOUT_GLOBAL_BUDGET_TOKEN_BASE_UNITS:'100000000',WORLD_MAX_PENDING_WITHDRAWALS:'10',WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS:'1000',WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS:'10000',WORLD_AUTO_APPROVAL_MAX_TOKEN_BASE_UNITS:'10000000',WORLD_PAYOUT_ACCOUNT_AGE_DAYS:'0',WORLD_PAYOUT_RPC_URL:'https://api.devnet.solana.com',WORLD_PAYOUT_GENESIS_HASH:'devnet-genesis-hash-0123456789',WORLD_PAYOUT_SIGNER_MODE:'remote-hsm',WORLD_PAYOUT_SIGNER_URL:'https://signer.example/v1',WORLD_PAYOUT_SIGNER_TOKEN:'x'.repeat(40)};
  const config=readPayoutConfig(env);assert.equal(config.baseUnitsPerCredit,250_000);assert.equal(config.assetDecimals,6);assert.equal(config.assetMint,env.WORLD_PAYOUT_TOKEN_MINT);assert.equal(40*config.baseUnitsPerCredit,10_000_000);
  assert.throws(()=>readPayoutConfig({...env,WORLD_PAYOUT_TOKEN_PROGRAM_ID:key().public}),/classic SPL Token program/);
  assert.throws(()=>readPayoutConfig({...env,WORLD_PAYOUT_CREDITS_PER_TOKEN:'3'}),/divide token base units exactly/);
});
