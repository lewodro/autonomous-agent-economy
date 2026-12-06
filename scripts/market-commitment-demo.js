#!/usr/bin/env node
/**
 * Demonstrate a lightweight Devnet forecast commitment.
 *
 * The script commits the SHA-256 hash of an already-recorded pre-outcome
 * forecast as a Solana memo. It never signs a transfer, connects to a player
 * account or moves value. The only account involved is a Devnet-only fee payer
 * (existing funded wallet via --seed/saved seed, or an ephemeral fallback).
 *
 * If the payer has no test SOL, the script prints the exact address to fund
 * and exits honestly without claiming an on-chain result. No new wallet is
 * needed for the PR #127 recorded run; it reuses the funded devnet payer.
 *
 * Usage:
 *   node scripts/market-commitment-demo.js --snapshot artifacts/evidence/live-round.json
 *   node scripts/market-commitment-demo.js --decision dec-xxx --api http://localhost:3000 \
 *     --register --operator-token "$MARKET_RESEARCH_OPERATOR_TOKEN"
 *   node scripts/market-commitment-demo.js --seed <32-byte-hex> --decision dec-xxx --api http://localhost:3000
 */
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import path from 'node:path';
import { forecastCommitmentHash } from '../service/market-research.js';
import {
  commitForecastHash,
  createEphemeralPayer,
  DevnetRpc,
  payerFromSeed,
  tamperedForecastProof,
  verifyForecastProof,
} from '../service/forecast-commitment.js';

function args() {
  const parsed = {};
  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index].replace(/^--/, '');
    if (!argv[index].startsWith('--')) continue;
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) { parsed[key] = next; index += 1; }
    else parsed[key] = true;
  }
  return parsed;
}

const options = args();
const artifactsDir = path.resolve(options.artifacts || 'artifacts/evidence');
const payerFile = path.join(artifactsDir, 'devnet-payer.json');

async function loadDecision() {
  if (options.snapshot) {
    const snapshot = JSON.parse(await readFile(path.resolve(options.snapshot), 'utf8'));
    const decisions = snapshot.recentDecisions || snapshot.forecasts || snapshot.decisions || [];
    const decision = options.decision
      ? decisions.find(item => item.id === options.decision || (item.commitment?.hash || '').startsWith(String(options.decision)))
      : decisions.find(item => item.commitment?.hash);
    if (!decision) throw new Error('No forecast with a commitment hash was found in the snapshot');
    return decision;
  }
  const base = options.api || 'http://127.0.0.1:3000';
  const response = await fetch(`${base}/api/agent-markets/v1/forecasts?limit=200`);
  if (!response.ok) throw new Error(`Agent Markets API returned HTTP ${response.status}`);
  const payload = await response.json();
  const decision = options.decision
    ? payload.forecasts.find(item => item.id === options.decision || (item.commitment?.hash || '').startsWith(String(options.decision)))
    : payload.forecasts.find(item => item.commitment?.hash);
  if (!decision) throw new Error('No forecast with a commitment hash was returned by the API');
  return decision;
}

async function loadPayer() {
  if (typeof options.seed === 'string') return payerFromSeed(options.seed);
  try {
    const saved = JSON.parse(await readFile(payerFile, 'utf8'));
    if (saved.network === 'devnet' && typeof saved.seed === 'string') return payerFromSeed(saved.seed);
  } catch {
    // A fresh ephemeral payer is expected on the first run.
  }
  const payer = createEphemeralPayer();
  await mkdir(artifactsDir, { recursive: true });
  await writeFile(payerFile, JSON.stringify({
    network: 'devnet',
    purpose: 'ephemeral forecast memo fee payer only - never a player or treasury wallet',
    publicKey: payer.publicKeyBase58,
    seed: Buffer.from(payer.privateSeed).toString('hex'),
    createdAt: new Date().toISOString(),
  }, null, 2), { mode: 0o600 });
  await chmod(payerFile, 0o600).catch(() => {});
  return payer;
}

async function register(signature, result) {
  const base = options.api || 'http://127.0.0.1:3000';
  const token = options['operator-token'] || process.env.MARKET_RESEARCH_OPERATOR_TOKEN || '';
  if (!token) return { registered: false, reason: 'No operator token supplied' };
  const response = await fetch(`${base}/api/market-research/commitment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-market-research-token': token },
    body: JSON.stringify({
      decisionId: options.decisionId,
      signature,
      cluster: 'devnet',
      explorerUrl: result.explorerUrl,
      solscanUrl: result.solscanUrl || result.explorerUrl,
      slot: result.slot,
      memo: result.memo,
      confirmationStatus: result.confirmationStatus,
      finalizedAt: result.finalizedAt,
    }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`Commitment registration failed: ${JSON.stringify(payload)}`);
  return { registered: true, commitment: payload.commitment };
}

async function main() {
  const decision = await loadDecision();
  const expected = decision.commitment?.hash;
  const recomputed = forecastCommitmentHash(decision.commitment?.payload);
  if (expected !== recomputed) throw new Error('The stored forecast hash does not match its payload; refusing to commit');
  const localProof = verifyForecastProof(decision);
  const tamper = tamperedForecastProof(decision);
  console.log(JSON.stringify({
    event: 'commitment_preflight',
    decisionId: decision.id,
    hash: expected,
    recomputedHash: recomputed,
    verification: localProof,
    tamper: {
      changedField: tamper.changedField,
      originalHash: tamper.originalHash,
      tamperedHash: tamper.tamperedHash,
      invalidatesCommitment: tamper.ok,
    },
  }, null, 2));
  const payer = await loadPayer();
  const client = new DevnetRpc({ endpoint: options.rpc || process.env.SOLANA_DEVNET_RPC || undefined });
  let result;
  try {
    result = await commitForecastHash({
      hash: expected,
      decisionId: decision.id,
      rpc: client,
      payer,
      airdrop: options.seed === undefined && options['no-airdrop'] !== true,
      requireFinalized: options['require-finalized'] === true,
      retries: Number(options.retries || 25),
      waitMs: 800,
      logger: console,
    });
  } catch (error) {
    if (error.code === 'AIRDROP_UNAVAILABLE') {
      console.error(JSON.stringify({
        status: 'not_committed',
        reason: error.message,
        faucetError: error.cause?.message || null,
        decisionId: decision.id,
        hash: expected,
        fundThisAddress: payer.publicKeyBase58,
        instructions: 'Send Devnet test SOL to the address above at https://faucet.solana.com, then re-run with --seed <32-byte-hex>. No transaction was sent and no on-chain claim is made.',
      }, null, 2));
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  let published = null;
  try {
    const transaction = await client.transaction(result.signature, 'finalized');
    published = verifyForecastProof({...decision, commitment: {...decision.commitment, onChain: result}}, {transaction});
  } catch (error) {
    published = {ok: false, reason: 'TRANSACTION_NOT_AVAILABLE', error: error.message};
  }
  const registration = options.register ? await register(result.signature, result) : { registered: false, reason: 'register flag not supplied' };
  const evidence = {
    status: 'committed',
    ...result,
    decisionId: decision.id,
    question: decision.question,
    agentId: decision.agentId,
    createdAt: decision.createdAt,
    verification: published,
    registration,
  };
  await mkdir(artifactsDir, { recursive: true });
  const output = path.join(artifactsDir, `commitment-${expected.slice(0, 12)}.json`);
  await writeFile(output, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ...evidence, evidenceFile: output }, null, 2));
}

main().catch(error => {
  console.error(`Commitment demo failed: ${error.message}`);
  process.exitCode = 1;
});
