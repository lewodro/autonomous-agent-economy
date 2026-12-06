#!/usr/bin/env node
/**
 * Independently verify an Agent Markets forecast commitment.
 *
 * Recomputes SHA-256 from the published payload, compares it with the stored
 * hash, checks that a Devnet memo contains the same hash, and demonstrates that
 * changing the forecast probability invalidates the commitment.
 *
 * When the decision has an on-chain signature, the finalized transaction is
 * fetched from Devnet and parsed; otherwise the script reports NOT_COMMITTED_ON_CHAIN
 * and never claims an on-chain result.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DevnetRpc, tamperedForecastProof, verifyForecastProof } from '../service/forecast-commitment.js';

function args() {
  const parsed = {};
  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index += 1) {
    if (!argv[index].startsWith('--')) continue;
    const key = argv[index].replace(/^--/, '');
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) { parsed[key] = next; index += 1; }
    else parsed[key] = true;
  }
  return parsed;
}

const options = args();
const rpc = new DevnetRpc({ endpoint: options.rpc || process.env.SOLANA_DEVNET_RPC || undefined, logger: null });

async function decisions() {
  if (options.decision) return [JSON.parse(await readFile(path.resolve(options.decision), 'utf8'))];
  if (options.snapshot) {
    const snapshot = JSON.parse(await readFile(path.resolve(options.snapshot), 'utf8'));
    const all = snapshot.recentDecisions || snapshot.forecasts || snapshot.decisions || [];
    return options.id ? all.filter(item => item.id === options.id || item.commitment?.hash?.startsWith(String(options.id))) : all;
  }
  const base = options.api || 'http://127.0.0.1:3000';
  const response = await fetch(`${base}/api/agent-markets/v1/forecasts?limit=200${options.id ? `&agentId=${encodeURIComponent(options.id)}` : ''}`);
  if (!response.ok) throw new Error(`Agent Markets API returned HTTP ${response.status}`);
  return (await response.json()).forecasts || [];
}

async function main() {
  const list = await decisions();
  const selected = options.id ? list.filter(item => item.id === options.id || item.commitment?.hash?.startsWith(String(options.id))) : list.slice(0, 1);
  if (!selected.length) throw new Error('No matching forecast with a commitment was found');
  const report = [];
  for (const decision of selected) {
    let transaction = null;
    const signature = decision.commitment?.onChain?.signature;
    if (signature && options['offline'] !== true) {
      try {
        transaction = await rpc.transaction(signature, 'finalized');
      } catch (error) {
        transaction = null;
        report.push({ decisionId: decision.id, transactionError: error.message });
      }
    }
    const proof = verifyForecastProof(decision, {transaction});
    const tamper = tamperedForecastProof(decision);
    report.push({
      decisionId: decision.id,
      agentId: decision.agentId,
      question: decision.question,
      createdAt: decision.createdAt,
      proof,
      tamper: {
        ok: tamper.ok,
        changedField: tamper.changedField,
        originalValue: tamper.originalValue,
        tamperedValue: tamper.tamperedValue,
        originalHash: tamper.originalHash,
        tamperedHash: tamper.tamperedHash,
        invalidatesCommitment: tamper.ok,
      },
      explorerUrl: decision.commitment?.onChain?.explorerUrl || null,
    });
  }
  const ok = report.every(item => !item.proof || item.proof.ok === true || item.proof.reason === 'NOT_COMMITTED_ON_CHAIN');
  console.log(JSON.stringify({status: ok ? 'verified' : 'verification_failed', reports: report}, null, 2));
  if (!ok) process.exitCode = 1;
}

main().catch(error => {
  console.error(`Commitment verification failed: ${error.message}`);
  process.exitCode = 1;
});
