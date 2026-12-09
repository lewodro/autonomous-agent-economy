/**
 * Read-only SPL token holder snapshots for future reward distributions.
 *
 * Only public RPC reads are made: getSlot, getBlockTime, getTokenSupply and
 * getProgramAccounts. Nothing here signs, sends or funds a transaction.
 *
 * A token account address is NOT a recipient wallet. The SPL token account's
 * `owner` field is the wallet that controls it; rewards must be planned for
 * that owner address, never for the token account address.
 */

import { validPublicKey } from './solana-transaction.js';

export const DEFAULT_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const DEFAULT_MAX_HOLDERS = 5_000;
export const REWARD_DISTRIBUTION_EXECUTION_DISABLED = true;

export function readRewardTokenConfig(env = process.env) {
  const mint = env.WORLD_REWARD_TOKEN_MINT || null;
  if (mint !== null && !validPublicKey(mint)) throw new Error('WORLD_REWARD_TOKEN_MINT must be a valid Solana public key');
  const tokenProgramId = env.WORLD_REWARD_TOKEN_PROGRAM || DEFAULT_TOKEN_PROGRAM;
  if (!validPublicKey(tokenProgramId)) throw new Error('WORLD_REWARD_TOKEN_PROGRAM must be a valid Solana public key');
  const maxAccounts = Number(env.WORLD_REWARD_SNAPSHOT_MAX_ACCOUNTS || DEFAULT_MAX_HOLDERS);
  if (!Number.isSafeInteger(maxAccounts) || maxAccounts < 1 || maxAccounts > 100_000) throw new Error('WORLD_REWARD_SNAPSHOT_MAX_ACCOUNTS must be an integer between 1 and 100000');
  const list = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);
  const excludedOwners = list(env.WORLD_REWARD_EXCLUDED_OWNERS);
  const excludedTokenAccounts = list(env.WORLD_REWARD_EXCLUDED_TOKEN_ACCOUNTS);
  for (const address of [...excludedOwners, ...excludedTokenAccounts]) if (!validPublicKey(address)) throw new Error('Configured reward exclusion must be a valid Solana public key');
  return {
    mint,
    tokenProgramId,
    maxAccounts,
    exclusions: {
      owners: excludedOwners,
      tokenAccounts: excludedTokenAccounts,
      treasuryAddress: env.WORLD_REWARD_TREASURY_ADDRESS || env.WORLD_TREASURY_ADDRESS || env.WORLD_PAYOUT_TREASURY_ADDRESS || null,
      liquidityPoolOwners: list(env.WORLD_REWARD_LIQUIDITY_POOL_OWNERS),
    },
  };
}

function text(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/**
 * Parse jsonParsed SPL token accounts into explicit token-account/owner rows.
 * Only accounts whose mint matches are accepted.
 */
export function parseTokenAccounts(entries, {mint, slot = null, blockTime = null} = {}) {
  if (!Array.isArray(entries)) throw new Error('Token accounts must be an array');
  const accounts = [];
  const rejected = [];
  for (const entry of entries) {
    const address = text(entry?.pubkey || entry?.address, 64);
    const info = entry?.account?.data?.parsed?.info || entry?.info || null;
    if (!address || !validPublicKey(address)) { rejected.push({address: address || null, reason: 'invalid_token_account'}); continue; }
    if (info?.mint !== mint) { rejected.push({address, reason: 'mint_mismatch'}); continue; }
    const owner = text(info?.owner, 64);
    if (!owner || !validPublicKey(owner)) { rejected.push({address, reason: 'invalid_owner'}); continue; }
    const raw = String(info?.tokenAmount?.amount ?? '');
    if (!/^\d+$/.test(raw)) { rejected.push({address, reason: 'invalid_amount'}); continue; }
    accounts.push({
      tokenAccount: address,
      owner,
      amount: raw,
      decimals: Number(info?.tokenAmount?.decimals ?? 0),
      tokenProgram: text(entry?.account?.owner, 64) || null,
      slot,
      blockTime,
    });
  }
  return {accounts, rejected};
}

/** Aggregate token accounts by owner; the owner is the only eligible recipient. */
export function aggregateByOwner(accounts) {
  const byOwner = new Map();
  for (const account of accounts || []) {
    const current = byOwner.get(account.owner) || {owner: account.owner, amount: 0n, tokenAccounts: []};
    current.amount += BigInt(account.amount);
    current.tokenAccounts.push({address: account.tokenAccount, amount: account.amount});
    byOwner.set(account.owner, current);
  }
  return [...byOwner.values()]
    .map(entry => ({owner: entry.owner, amount: entry.amount.toString(), tokenAccounts: entry.tokenAccounts.sort((a, b) => a.address.localeCompare(b.address))}))
    .sort((a, b) => a.owner.localeCompare(b.owner));
}

/**
 * Read-only snapshot. `rpc` is any object exposing the SolanaRpc methods used
 * here; it is never asked to sign or send.
 */
export async function snapshotTokenHolders({
  rpc,
  mint,
  tokenProgramId = DEFAULT_TOKEN_PROGRAM,
  maxAccounts = DEFAULT_MAX_HOLDERS,
  now = () => Date.now(),
  commitment = 'confirmed',
} = {}) {
  if (!rpc || typeof rpc.call !== 'function') throw new Error('A read-only Solana RPC client is required');
  if (!validPublicKey(mint)) throw new Error('A valid token mint is required');
  if (!validPublicKey(tokenProgramId)) throw new Error('A valid token program is required');
  if (!Number.isSafeInteger(maxAccounts) || maxAccounts < 1) throw new Error('maxAccounts must be a positive integer');

  const slot = await rpc.call('getSlot', [{commitment}]);
  const [blockTime, supply, rawAccounts] = await Promise.all([
    rpc.call('getBlockTime', [slot]).then(value => value ?? null).catch(() => null),
    rpc.call('getTokenSupply', [mint, {commitment}]),
    rpc.call('getProgramAccounts', [tokenProgramId, {
      commitment,
      encoding: 'jsonParsed',
      filters: [{memcmp: {offset: 0, bytes: mint}}],
    }]),
  ]);
  if (!Array.isArray(rawAccounts)) throw new Error('RPC did not return token accounts');
  if (rawAccounts.length > maxAccounts) {
    throw Object.assign(new Error(`Token holder snapshot exceeds ${maxAccounts} accounts`), {code: 'SNAPSHOT_TOO_LARGE'});
  }
  const {accounts, rejected} = parseTokenAccounts(rawAccounts, {mint, slot, blockTime});
  const owners = aggregateByOwner(accounts);
  let rpcHost = null;
  try { rpcHost = rpc.url ? new URL(rpc.url).host : null; } catch { rpcHost = null; }
  const total = accounts.reduce((sum, account) => sum + BigInt(account.amount), 0n);
  return {
    kind: 'read_only',
    executable: false,
    mint,
    tokenProgramId,
    slot,
    blockTime,
    fetchedAt: new Date(now()).toISOString(),
    commitment,
    provenance: {
      method: 'solana-json-rpc:getProgramAccounts+getTokenSupply+getSlot',
      rpcHost,
      tokenProgramId,
      mint,
      slot,
      blockTime,
    },
    supply: supply?.value ? {amount: String(supply.value.amount), decimals: Number(supply.value.decimals), uiAmountString: String(supply.value.uiAmountString ?? '')} : null,
    accountCount: accounts.length,
    ownerCount: owners.length,
    rejectedCount: rejected.length,
    rejected: rejected.slice(0, 20),
    // Sum of parsed token accounts; compare with supply to spot non-exhaustive snapshots.
    parsedTotalAmount: total.toString(),
    accounts,
    owners,
    note: 'Token account addresses are custody accounts. Only the owner wallet is a recipient candidate. No distribution is executed.',
  };
}
