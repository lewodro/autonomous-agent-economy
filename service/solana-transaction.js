import { createPublicKey, verify } from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function decodeBase58(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128) throw new Error('Invalid base58 value');
  let number = 0n;
  for (const character of value) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) throw new Error('Invalid base58 value');
    number = number * 58n + BigInt(digit);
  }
  const bytes = [];
  while (number > 0n) { bytes.push(Number(number & 255n)); number >>= 8n; }
  for (const character of value) { if (character === '1') bytes.push(0); else break; }
  return Buffer.from(bytes.reverse());
}

export function encodeBase58(bytes) {
  const source = Buffer.from(bytes);
  let number = 0n;
  for (const byte of source) number = number * 256n + BigInt(byte);
  let encoded = '';
  while (number > 0n) { encoded = ALPHABET[Number(number % 58n)] + encoded; number /= 58n; }
  for (const byte of source) { if (byte !== 0) break; encoded = `1${encoded}`; }
  return encoded || '1';
}

function shortVector(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid Solana vector length');
  const bytes = [];
  let remaining = value;
  while (remaining >= 0x80) { bytes.push((remaining & 0x7f) | 0x80); remaining >>>= 7; }
  bytes.push(remaining);
  return Buffer.from(bytes);
}

export function validPublicKey(value) {
  try { return decodeBase58(value).length === 32; } catch { return false; }
}

/** Compile the deliberately narrow one-instruction SOL transfer used by payouts. */
export function systemTransferMessage({ feePayer, destination, lamports, blockhash }) {
  if (!validPublicKey(feePayer) || !validPublicKey(destination) || feePayer === destination) throw new Error('Invalid payout public key');
  if (!Number.isSafeInteger(lamports) || lamports < 1) throw new Error('Payout lamports must be a positive safe integer');
  if (!validPublicKey(blockhash)) throw new Error('Invalid recent blockhash');
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(BigInt(lamports));
  const data = Buffer.concat([Buffer.from([2, 0, 0, 0]), amount]);
  const keys = [feePayer, destination, SYSTEM_PROGRAM].map(decodeBase58);
  return Buffer.concat([
    Buffer.from([1, 0, 1]),
    shortVector(keys.length), ...keys, decodeBase58(blockhash),
    shortVector(1), Buffer.from([2]), shortVector(2), Buffer.from([0, 1]),
    shortVector(data.length), data,
  ]);
}

export function serializeSignedTransaction(message, signature) {
  const signed = Buffer.from(signature);
  if (signed.length !== 64) throw new Error('Ed25519 signature must contain 64 bytes');
  return Buffer.concat([shortVector(1), signed, Buffer.from(message)]);
}

export function serializeUnsignedTransaction(message) {
  return Buffer.concat([shortVector(1), Buffer.alloc(64), Buffer.from(message)]);
}

export function verifySignedTransfer(encodedTransaction, expectedMessage, expectedSigner) {
  if (typeof encodedTransaction !== 'string' || encodedTransaction.length > 16_384) throw new Error('Invalid signed transaction');
  const raw = Buffer.from(encodedTransaction, 'base64');
  if (!raw.length || raw.length > 1232 || raw.toString('base64') !== encodedTransaction) throw new Error('Invalid signed transaction encoding');
  if (raw[0] !== 1 || raw.length < 1 + 64 + 1) throw new Error('Payout transaction must have exactly one signer');
  const signature = raw.subarray(1, 65);
  const message = raw.subarray(65);
  if (!message.equals(Buffer.from(expectedMessage))) throw new Error('Signer changed the payout transaction message');
  const publicBytes = decodeBase58(expectedSigner);
  const publicKey = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, publicBytes]), format: 'der', type: 'spki' });
  if (!verify(null, message, publicKey, signature)) throw new Error('Payout transaction signature does not match the operational wallet');
  return { signature: encodeBase58(signature), raw };
}
