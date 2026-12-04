#!/usr/bin/env node
// Creates a valueless, isolated classic SPL mint on Devnet for payout verification.
// The existing 0600 Devnet signer remains the mint authority; no key is printed.
import { readFile } from 'node:fs/promises';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { createNoopSigner } from '@solana/signers';
import { getInitializeMint2Instruction, getCreateAssociatedTokenIdempotentInstruction, getMintToCheckedInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { OperatorKeypairSigner } from '../service/solana-signer.js';
import { SolanaRpc } from '../service/solana-rpc.js';
import { tokenAccountAddress } from '../service/solana-token-transaction.js';

if (process.env.DEVNET_SPL_FIXTURE_ACK !== 'ISOLATED_DEVNET_TEST_ONLY') throw new Error('Set DEVNET_SPL_FIXTURE_ACK=ISOLATED_DEVNET_TEST_ONLY');
const keyFile = process.env.DEVNET_PAYOUT_TEST_KEYFILE;
if (!keyFile) throw new Error('DEVNET_PAYOUT_TEST_KEYFILE is required');
const signer = await new OperatorKeypairSigner({ keyFile }).open();
try {
  const payer = await Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(keyFile, 'utf8'))));
  if (payer.publicKey.toBase58() !== signer.publicAddress) throw new Error('Devnet signer mismatch');
  const rpc = new SolanaRpc({url:'https://api.devnet.solana.com',genesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'});
  await rpc.verifyCluster();
  const mint = await Keypair.generate(), recipient = (await Keypair.generate()).publicKey.toBase58(), decimals = 2, amount = 10_000n;
  const mintAddress = mint.publicKey.toBase58();
  const sourceAta = await tokenAccountAddress(signer.publicAddress, mintAddress);
  const instruction = value => new TransactionInstruction({programId:new PublicKey(value.programAddress),keys:value.accounts.map(account=>({pubkey:new PublicKey(account.address),isSigner:account.role===2||account.role===3,isWritable:account.role===1||account.role===3})),data:Buffer.from(value.data)});
  async function send(instructions, signers) {
    const {blockhash}=await rpc.latestBlockhash();
    const transaction = new Transaction({feePayer:payer.publicKey,recentBlockhash:blockhash});
    transaction.add(...instructions); await transaction.sign(...signers);
    const signature=await rpc.send(Buffer.from(await transaction.serialize()));
    for(let attempt=0;attempt<60;attempt++){
      const status=await rpc.signature(signature);
      if(status?.err)throw new Error(`Devnet fixture transaction failed: ${JSON.stringify(status.err)}`);
      if(status?.confirmationStatus==='finalized')return signature;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw new Error(`Devnet fixture transaction did not finalize: ${signature}`);
  }
  const rent=await rpc.minimumRentExemption(82);
  await send([SystemProgram.createAccount({fromPubkey:payer.publicKey,newAccountPubkey:mint.publicKey,lamports:rent,space:82,programId:new PublicKey(TOKEN_PROGRAM_ADDRESS)}),instruction(getInitializeMint2Instruction({mint:mintAddress,decimals,mintAuthority:signer.publicAddress}))],[payer,mint]);
  await send([instruction(getCreateAssociatedTokenIdempotentInstruction({payer:createNoopSigner(signer.publicAddress),ata:sourceAta,owner:signer.publicAddress,mint:mintAddress})),instruction(getMintToCheckedInstruction({mint:mintAddress,token:sourceAta,mintAuthority:createNoopSigner(signer.publicAddress),amount,decimals}))],[payer]);
  const source=await rpc.tokenAmount(sourceAta);
  if(source?.amount!==String(amount)||source.mint!==mintAddress)throw new Error('Test mint funding was not confirmed');
  console.log(JSON.stringify({network:'devnet',test_only:true,mint:mintAddress,decimals,source:signer.publicAddress,source_token_account:sourceAta,source_base_units:source.amount,recipient,recipient_token_account:await tokenAccountAddress(recipient,mintAddress),recipient_preexisting:false}));
} finally { await signer.close(); }
