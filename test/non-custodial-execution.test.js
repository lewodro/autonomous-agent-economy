import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { encodeBase58 } from '../service/forecast-commitment.js';
import {
  buildWalletChallenge,
  verifyWalletOwnership,
  validateJupiterOrderForWallet,
  confirmationPolicy,
  classifyConfirmation,
  assertExecutionAllowed,
  executionReadinessReport,
  JUPITER_VERIFIED_FACTS,
} from '../service/non-custodial-execution.js';

function wallet() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const raw = publicKey.export({format: 'der', type: 'spki'}).subarray(-32);
  return {privateKey, address: encodeBase58(raw)};
}

function challenge(address, overrides = {}) {
  const now = Date.now();
  return buildWalletChallenge({
    domain: 'lastseat.ing',
    accountKey: 'clerk:user_123',
    walletAddress: address,
    nonce: 'nonce-0123456789',
    issuedAt: new Date(now - 1_000).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString(),
    purpose: 'non-custodial-execution',
    ...overrides,
  });
}

test('wallet ownership proof verifies an Ed25519 signature and binds the challenge', () => {
  const {privateKey, address} = wallet();
  const proof = challenge(address);
  const signature = sign(null, Buffer.from(proof.message), privateKey).toString('base64');
  const result = verifyWalletOwnership({challenge: proof, signature});
  assert.equal(result.verified, true);
  assert.equal(result.wallet_address, address);
  assert.equal(result.account_key, 'clerk:user_123');
  assert.match(result.signing_boundary, /No transaction was signed/);
});

test('wallet proofs reject tampering, the wrong signer, and expired challenges', () => {
  const {privateKey, address} = wallet();
  const proof = challenge(address);
  const signature = sign(null, Buffer.from(proof.message), privateKey).toString('base64');
  const wrong = wallet();
  const wrongSignature = sign(null, Buffer.from(proof.message), wrong.privateKey).toString('base64');
  assert.throws(() => verifyWalletOwnership({challenge: proof, signature: wrongSignature}), /did not verify/);
  assert.throws(() => verifyWalletOwnership({challenge: {...proof, message: `${proof.message}\nadmin: true`}, signature}), /modified/);
  const expired = challenge(address, {issuedAt: new Date(Date.now() - 120_000).toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString()});
  assert.throws(() => verifyWalletOwnership({challenge: expired, signature}), /expired/);
});

test('order validation enforces the connected wallet, amount and bounded transaction', () => {
  const {address} = wallet();
  const order = {
    transaction: Buffer.alloc(300, 1).toString('base64'),
    requestId: 'request-123',
    inputMint: 'So11111111111111111111111111111111111111112',
    outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    inAmount: '100000000',
    taker: address,
    feeBps: 10,
    feeMint: 'So11111111111111111111111111111111111111112',
  };
  const result = validateJupiterOrderForWallet({order, expected: {inputMint: order.inputMint, outputMint: order.outputMint, amount: order.inAmount}, walletAddress: address});
  assert.equal(result.valid, true);
  assert.equal(result.executable, false);
  assert.equal(result.fee_payer_is_user, true);
  assert.ok(result.warnings.some(warning => /audited Solana SDK/.test(warning)));
  assert.equal(result.signing_boundary.server_can_sign, false);

  assert.throws(() => validateJupiterOrderForWallet({order: {...order, taker: wallet().address}, walletAddress: address}), /not the connected wallet/);
  assert.throws(() => validateJupiterOrderForWallet({order: {...order, transaction: ''}, walletAddress: address}), /did not return a signable transaction/);
  assert.throws(() => validateJupiterOrderForWallet({order: {...order, transaction: Buffer.alloc(3_000).toString('base64')}, walletAddress: address}), /size limit/);
  assert.throws(() => validateJupiterOrderForWallet({order, expected: {amount: '999'}, walletAddress: address}), /amount changed/);
});

test('confirmation handling is read-only and classifies terminal states', () => {
  const signature = '5'.repeat(88);
  const policy = confirmationPolicy({signature, cluster: 'devnet'});
  assert.equal(policy.rpc_method, 'getSignatureStatuses');
  assert.match(policy.explorer_url, /cluster=devnet/);
  assert.equal(classifyConfirmation(null), 'pending');
  assert.equal(classifyConfirmation({confirmationStatus: 'processed'}), 'processed');
  assert.equal(classifyConfirmation({confirmationStatus: 'confirmed'}), 'confirmed');
  assert.equal(classifyConfirmation({confirmationStatus: 'finalized'}), 'confirmed');
  assert.equal(classifyConfirmation({confirmationStatus: 'confirmed', err: {InstructionError: [0, 'x']}}), 'failed');
});

test('execution is hard-disabled and perps remain unavailable', () => {
  assert.throws(() => assertExecutionAllowed(), error => error.code === 'EXECUTION_DISABLED');
  const report = executionReadinessReport();
  assert.equal(report.execution_enabled, false);
  assert.equal(report.real_trading_implemented, false);
  assert.equal(JUPITER_VERIFIED_FACTS.perpetuals.api_status, 'work_in_progress');
  assert.equal(JUPITER_VERIFIED_FACTS.perpetuals.official_rest_endpoint_claimed, false);
  assert.equal(JUPITER_VERIFIED_FACTS.prediction.minimum_order_usd, 5);
  assert.deepEqual(JUPITER_VERIFIED_FACTS.prediction.restricted_buy_regions, ['US', 'KR', 'AU']);
  assert.ok(report.blockers.some(blocker => /Perps REST API/.test(blocker)));
});
