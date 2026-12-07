import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { getCreateAssociatedTokenIdempotentInstruction, getTransferCheckedInstruction, findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS, ASSOCIATED_TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { createNoopSigner } from '@solana/signers';

export const CLASSIC_TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ADDRESS;
export const ASSOCIATED_TOKEN_PROGRAM = ASSOCIATED_TOKEN_PROGRAM_ADDRESS;

export async function tokenAccountAddress(owner, mint) {
  const [address]=await findAssociatedTokenPda({owner,mint,tokenProgram:TOKEN_PROGRAM_ADDRESS});
  return address;
}

function asTransactionInstruction(instruction) {
  return new TransactionInstruction({
    programId:new PublicKey(instruction.programAddress),
    keys:instruction.accounts.map(account=>({pubkey:new PublicKey(account.address),isSigner:account.role===2||account.role===3,isWritable:account.role===1||account.role===3})),
    data:Buffer.from(instruction.data),
  });
}

/** Canonical classic SPL Token transfer with idempotent recipient ATA creation. */
export async function checkedTokenTransfer({ feePayer, destination, mint, amount, decimals, blockhash }) {
  if(!Number.isSafeInteger(amount)||amount<1||!Number.isInteger(decimals)||decimals<0||decimals>9)throw new Error('Invalid SPL token amount or decimals');
  const payer=new PublicKey(feePayer),recipient=new PublicKey(destination),tokenMint=new PublicKey(mint);
  const [source,target]=await Promise.all([tokenAccountAddress(payer.address,tokenMint.address),tokenAccountAddress(recipient.address,tokenMint.address)]);
  const createAta=getCreateAssociatedTokenIdempotentInstruction({payer:createNoopSigner(payer.address),ata:target,owner:recipient.address,mint:tokenMint.address});
  const transfer=getTransferCheckedInstruction({source,mint:tokenMint.address,destination:target,authority:createNoopSigner(payer.address),amount:BigInt(amount),decimals});
  const transaction=new Transaction();transaction.feePayer=payer;transaction.recentBlockhash=blockhash;
  transaction.add(asTransactionInstruction(createAta),asTransactionInstruction(transfer));transaction.setSigners(payer);
  const message=transaction.compileMessage().serialize();
  const unsigned=await transaction.serialize({requireAllSignatures:false,verifySignatures:false});
  return {message,unsigned,source,destinationTokenAccount:target,mint:tokenMint.address,amount,decimals};
}

export function verifyClassicMint(accountInfo,expectedDecimals) {
  if(!accountInfo||accountInfo.owner!==CLASSIC_TOKEN_PROGRAM_ID)throw new Error('Configured mint is not owned by the classic SPL Token program');
  const raw=Array.isArray(accountInfo.data)?accountInfo.data[0]:accountInfo.data;
  const bytes=Buffer.isBuffer(raw)?raw:Buffer.from(raw||'','base64');
  if(bytes.length<82||bytes[45]!==1||bytes[44]!==expectedDecimals)throw new Error('Configured SPL mint is uninitialized or has unexpected decimals');
  return {decimals:bytes[44],supply:bytes.readBigUInt64LE(36)};
}
