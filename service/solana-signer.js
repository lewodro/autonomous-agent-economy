import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { decodeBase58, encodeBase58, validPublicKey } from './solana-transaction.js';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Development-only signer. The file must be an isolated Devnet keypair with mode 0600. */
export class DevnetFileSigner {
  constructor({ cluster, keyFile }) {
    if (cluster !== 'devnet') throw new Error('File-based payout signing is restricted to Devnet');
    if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) throw new Error('WORLD_PAYOUT_DEVNET_KEYFILE must be an absolute path');
    this.keyFile = keyFile;
    this.publicAddress = null;
    this.privateKey = null;
  }

  async open() {
    const fileStat = await stat(this.keyFile);
    if ((fileStat.mode & 0o077) !== 0) throw new Error('Devnet signer key file permissions must be 0600');
    const parsed = JSON.parse(await readFile(this.keyFile, 'utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 64 || parsed.some(value => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw new Error('Devnet signer key file must contain a Solana 64-byte keypair array');
    }
    const secret = Buffer.from(parsed);
    const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, secret.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
    const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
    if (!publicKey.equals(secret.subarray(32))) throw new Error('Devnet signer keypair public key does not match its seed');
    this.publicAddress = encodeBase58(publicKey);
    this.privateKey = privateKey;
    return this;
  }

  async signMessage(message) {
    if (!this.privateKey) throw new Error('Devnet signer is not open');
    return sign(null, Buffer.from(message), this.privateKey);
  }

  async close() { this.privateKey = null; }
}

/** Local operator-only signer. The server never constructs this signer; use a 0600 keypair file on the trusted admin machine. */
export class OperatorKeypairSigner {
  constructor({ keyFile }) {
    if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) throw new Error('Operator key file path must be absolute');
    this.keyFile=keyFile;this.publicAddress=null;this.privateKey=null;
  }
  async open() {
    const fileStat=await stat(this.keyFile);
    if((fileStat.mode&0o077)!==0)throw new Error('Operator key file permissions must be 0600');
    const parsed=JSON.parse(await readFile(this.keyFile,'utf8'));
    if(!Array.isArray(parsed)||parsed.length!==64||parsed.some(value=>!Number.isInteger(value)||value<0||value>255))throw new Error('Operator key file must contain a Solana 64-byte keypair array');
    const bytes=Buffer.from(parsed),privateKey=createPrivateKey({key:Buffer.concat([PKCS8_ED25519_PREFIX,bytes.subarray(0,32)]),format:'der',type:'pkcs8'});
    const publicKey=createPublicKey(privateKey).export({format:'der',type:'spki'}).subarray(-32);
    if(!publicKey.equals(bytes.subarray(32)))throw new Error('Operator keypair public key does not match its seed');
    this.publicAddress=encodeBase58(publicKey);this.privateKey=privateKey;return this;
  }
  async signMessage(message){if(!this.privateKey)throw new Error('Operator signer is not open');return sign(null,Buffer.from(message),this.privateKey);}
  async close(){this.privateKey=null;}
}

/** Production adapter for a remote HSM/KMS-backed Ed25519 signer. */
export class RemotePayoutSigner {
  constructor({ url, token, publicAddress, fetchImpl = fetch, timeoutMs = 8_000 }) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error('WORLD_PAYOUT_SIGNER_URL must be a valid URL'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('Payout signer URL must use HTTPS without embedded credentials or fragments');
    if (typeof token !== 'string' || token.length < 32) throw new Error('WORLD_PAYOUT_SIGNER_TOKEN must contain at least 32 characters');
    if (!validPublicKey(publicAddress)) throw new Error('WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS must be a valid Solana public key');
    this.url = parsed.href;
    this.token = token;
    this.publicAddress = publicAddress;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async signMessage(message, { withdrawalId, blockhash, cluster }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(this.url, {
        method: 'POST', signal: controller.signal,
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': createHash('sha256').update(Buffer.from(message)).digest('hex') },
        body: JSON.stringify({ version: 1, withdrawal_id: withdrawalId, cluster, blockhash, fee_payer: this.publicAddress, message_base64: Buffer.from(message).toString('base64') }),
      });
      if (!response.ok) throw Object.assign(new Error('Payout signer rejected the signing request'), { code: `SIGNER_HTTP_${response.status}` });
      const result = await response.json();
      if (result.withdrawal_id !== withdrawalId || result.public_key !== this.publicAddress || typeof result.signature_base64 !== 'string') {
        throw Object.assign(new Error('Payout signer returned invalid signing evidence'), { code: 'INVALID_SIGNER_RESPONSE' });
      }
      const signature = Buffer.from(result.signature_base64, 'base64');
      const publicKey = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, decodeBase58(this.publicAddress)]), format: 'der', type: 'spki' });
      if (signature.length !== 64 || signature.toString('base64') !== result.signature_base64 || !verify(null, Buffer.from(message), publicKey, signature)) {
        throw Object.assign(new Error('Payout signer signature did not verify'), { code: 'INVALID_SIGNER_SIGNATURE' });
      }
      return signature;
    } catch (error) {
      if (error?.code) throw error;
      throw Object.assign(new Error('Payout signer request failed'), { code: error?.name === 'AbortError' ? 'SIGNER_TIMEOUT' : 'SIGNER_UNAVAILABLE' });
    } finally { clearTimeout(timer); }
  }
}
