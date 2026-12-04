import { validPublicKey } from './solana-transaction.js';

function required(env, key) {
  const value = env[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} is required when SOL payouts are enabled`);
  return value.trim();
}

function integer(env, key, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const value = required(env, key);
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new Error(`${key} must be an integer`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`${key} is outside the supported range`);
  return number;
}

function secureUrl(env, key, cluster) {
  const value = required(env, key);
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`${key} must be a valid URL`); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.href.length > 512) {
    throw new Error(`${key} must use HTTPS without embedded credentials or fragments`);
  }
  if (cluster === 'devnet' && `${parsed.hostname}${parsed.pathname}`.toLowerCase().includes('mainnet')) throw new Error(`${key} must identify a Devnet endpoint`);
  if (cluster === 'mainnet-beta' && `${parsed.hostname}${parsed.pathname}`.toLowerCase().includes('devnet')) throw new Error(`${key} must identify a Mainnet endpoint`);
  return parsed.href;
}

/** Financial conversion and execution settings are deliberately absent unless explicitly configured. */
export function readPayoutConfig(env = process.env) {
  if (env.WORLD_SOL_PAYOUTS_ENABLED !== undefined && !['0','1'].includes(env.WORLD_SOL_PAYOUTS_ENABLED)) throw new Error('WORLD_SOL_PAYOUTS_ENABLED must be 0 or 1');
  const enabled = env.WORLD_SOL_PAYOUTS_ENABLED === '1';
  const cluster = env.WORLD_SOL_PAYOUT_CLUSTER || env.SOLANA_NETWORK || 'not_configured';
  const mode = env.WORLD_PAYOUT_MODE || (cluster === 'mainnet-beta' ? 'manual' : 'automatic');
  const assetCode = env.WORLD_PAYOUT_ASSET || 'SOL';
  if(!['SOL','SPL_TOKEN'].includes(assetCode))throw new Error('WORLD_PAYOUT_ASSET must be SOL or SPL_TOKEN');
  const assetSymbol=assetCode==='SOL'?'SOL':enabled?required(env,'WORLD_PAYOUT_TOKEN_SYMBOL'):(env.WORLD_PAYOUT_TOKEN_SYMBOL||'TOKEN');
  if(assetCode==='SPL_TOKEN'&&!/^[A-Z0-9]{2,12}$/.test(assetSymbol))throw new Error('WORLD_PAYOUT_TOKEN_SYMBOL must be a short uppercase ticker');
  const configuredRate = env.WORLD_LAMPORTS_PER_CREDIT === undefined ? 0 : integer(env,'WORLD_LAMPORTS_PER_CREDIT',{min:0,max:2_147_483_647});
  const configuredMinimum = env.WORLD_MIN_WITHDRAWAL_CREDITS === undefined ? 50 : integer(env,'WORLD_MIN_WITHDRAWAL_CREDITS',{min:1,max:2_147_483_647});
  const base = {
    enabled,
    cluster,
    mode,
    assetCode,
    assetSymbol,
    publicTreasuryAddress: env.WORLD_TREASURY_ADDRESS || null,
    operationalAddress: env.WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS || null,
    minWithdrawalCredits: configuredMinimum,
    lamportsPerCredit: configuredRate,
    emergencyPause: env.WORLD_PAYOUT_EMERGENCY_PAUSE === '1',
    signer: null,
    rpcUrl: null,
    genesisHash: null,
  };
  if (!enabled) return base;

  if (!['devnet', 'mainnet-beta'].includes(cluster)) throw new Error('WORLD_SOL_PAYOUT_CLUSTER must be explicitly set to devnet or mainnet-beta');
  if (!['manual', 'automatic'].includes(mode)) throw new Error('WORLD_PAYOUT_MODE must be manual or automatic');
  if (env.SOLANA_NETWORK !== cluster) throw new Error('SOLANA_NETWORK and WORLD_SOL_PAYOUT_CLUSTER must match');
  const expectedAck = cluster === 'devnet' ? 'I_UNDERSTAND_TEST_SOL_ONLY' : 'I_UNDERSTAND_REAL_SOL';
  if (env.WORLD_SOL_PAYOUT_ACK !== expectedAck) throw new Error(`Set WORLD_SOL_PAYOUT_ACK=${expectedAck} to acknowledge the payout network`);
  if (env.DEPLOYMENT_MODE === 'EPHEMERAL_DEMO') throw new Error('SOL payouts require durable Postgres-backed storage');

  const publicTreasuryAddress = required(env, 'WORLD_TREASURY_ADDRESS');
  const operationalAddress = mode === 'manual' ? publicTreasuryAddress : required(env, 'WORLD_PAYOUT_OPERATIONAL_WALLET_ADDRESS');
  if (!validPublicKey(publicTreasuryAddress) || !validPublicKey(operationalAddress)) throw new Error('Treasury and payout wallet addresses must be valid Solana public keys');
  if (mode === 'automatic' && publicTreasuryAddress === operationalAddress) throw new Error('The public reserve and automatic payout wallet must be separate addresses');

  let lamportsPerCredit=0,baseUnitsPerCredit=0,assetMint=null,assetDecimals=9;
  if(assetCode==='SOL'){
    lamportsPerCredit=integer(env,'WORLD_LAMPORTS_PER_CREDIT',{min:1,max:2_147_483_647});
    baseUnitsPerCredit=lamportsPerCredit;
  }else{
    assetMint=required(env,'WORLD_PAYOUT_TOKEN_MINT');
    if(!validPublicKey(assetMint))throw new Error('WORLD_PAYOUT_TOKEN_MINT must be a valid Solana mint address');
    assetDecimals=integer(env,'WORLD_PAYOUT_TOKEN_DECIMALS',{min:0,max:9});
    const creditsPerUnit=integer(env,'WORLD_PAYOUT_CREDITS_PER_TOKEN',{min:1,max:2_147_483_647});
    const unitsPerToken=10**assetDecimals;
    if(unitsPerToken%creditsPerUnit!==0)throw new Error('WORLD_PAYOUT_CREDITS_PER_TOKEN must divide token base units exactly');
    baseUnitsPerCredit=unitsPerToken/creditsPerUnit;
    const configuredProgram=env.WORLD_PAYOUT_TOKEN_PROGRAM_ID||'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    if(configuredProgram!=='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')throw new Error('Only the classic SPL Token program is supported until Token-2022 extensions are explicitly audited');
  }
  const minWithdrawalCredits = integer(env, 'WORLD_MIN_WITHDRAWAL_CREDITS', { min: 1, max: 2_147_483_647 });
  const maxWithdrawalCredits = integer(env, 'WORLD_MAX_WITHDRAWAL_CREDITS', { min: minWithdrawalCredits, max: 2_147_483_647 });
  const capSuffix=assetCode==='SOL'?'LAMPORTS':'TOKEN_BASE_UNITS';
  const dailyAccountCapLamports = integer(env, `WORLD_DAILY_PAYOUT_ACCOUNT_CAP_${capSuffix}`, { min: 1 });
  const globalDailyCapLamports = integer(env, `WORLD_GLOBAL_DAILY_PAYOUT_CAP_${capSuffix}`, { min: 1 });
  const globalBudgetLamports = integer(env, `WORLD_PAYOUT_GLOBAL_BUDGET_${capSuffix}`, { min: 1 });
  const maxPending = integer(env, 'WORLD_MAX_PENDING_WITHDRAWALS', { min: 1, max: 100_000 });
  const reserveFloorLamports = integer(env, 'WORLD_PAYOUT_RESERVE_FLOOR_LAMPORTS');
  const feeAllowanceLamports = integer(env, 'WORLD_PAYOUT_FEE_ALLOWANCE_LAMPORTS', { min: 1 });
  const autoApprovalMaxLamports = integer(env, `WORLD_AUTO_APPROVAL_MAX_${capSuffix}`);
  const minAccountAgeDays = integer(env, 'WORLD_PAYOUT_ACCOUNT_AGE_DAYS', { min: cluster === 'mainnet-beta' ? 7 : 0, max: 3650 });
  if (!Number.isSafeInteger(maxWithdrawalCredits * baseUnitsPerCredit)) throw new Error('Maximum conversion amount exceeds safe integer precision');
  if (maxWithdrawalCredits * baseUnitsPerCredit > dailyAccountCapLamports) throw new Error('Per-request payout maximum exceeds the per-account daily cap');
  if (maxWithdrawalCredits * baseUnitsPerCredit > globalDailyCapLamports) throw new Error('Per-request payout maximum exceeds the global daily cap');
  if (maxWithdrawalCredits * baseUnitsPerCredit > globalBudgetLamports) throw new Error('Per-request payout maximum exceeds the global lifetime budget');
  if (autoApprovalMaxLamports > maxWithdrawalCredits * baseUnitsPerCredit) throw new Error('Automatic approval limit cannot exceed the per-request maximum');

  const rpcUrl = secureUrl(env, 'WORLD_PAYOUT_RPC_URL', cluster);
  const genesisHash = required(env, 'WORLD_PAYOUT_GENESIS_HASH');
  if (genesisHash.length < 20 || genesisHash.length > 64) throw new Error('WORLD_PAYOUT_GENESIS_HASH is invalid');
  let signer;
  if (mode === 'manual') {
    signer = { mode: 'manual-wallet', publicAddress: publicTreasuryAddress };
  } else if (env.WORLD_PAYOUT_SIGNER_MODE === 'devnet-file') {
    const signerMode = env.WORLD_PAYOUT_SIGNER_MODE;
    if (cluster !== 'devnet' || env.NODE_ENV === 'production') throw new Error('File-based signing is allowed only for local/non-production Devnet');
    signer = { mode: signerMode, keyFile: required(env, 'WORLD_PAYOUT_DEVNET_KEYFILE'), publicAddress: operationalAddress };
    if (!signer.keyFile.startsWith('/')) throw new Error('WORLD_PAYOUT_DEVNET_KEYFILE must be an absolute path');
  } else if (env.WORLD_PAYOUT_SIGNER_MODE === 'remote-hsm') {
    const signerMode = env.WORLD_PAYOUT_SIGNER_MODE;
    signer = {
      mode: signerMode,
      url: secureUrl(env, 'WORLD_PAYOUT_SIGNER_URL', cluster),
      token: required(env, 'WORLD_PAYOUT_SIGNER_TOKEN'),
      publicAddress: operationalAddress,
    };
    if (signer.token.length < 32) throw new Error('WORLD_PAYOUT_SIGNER_TOKEN must contain at least 32 characters');
  } else throw new Error('Automatic payouts require WORLD_PAYOUT_SIGNER_MODE=remote-hsm (or local Devnet devnet-file)');

  return {
    ...base,
    enabled: true,
    publicTreasuryAddress,
    operationalAddress,
    mode,
    lamportsPerCredit,
    baseUnitsPerCredit,
    assetCode,
    assetSymbol,
    assetMint,
    assetDecimals,
    minWithdrawalCredits,
    maxWithdrawalCredits,
    dailyAccountCapLamports,
    globalDailyCapLamports,
    globalBudgetLamports,
    maxPending,
    reserveFloorLamports,
    feeAllowanceLamports,
    autoApprovalMaxLamports,
    minAccountAgeDays,
    tokenProgramId:assetCode==='SPL_TOKEN'?'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA':null,
    rpcUrl,
    genesisHash,
    signer,
  };
}
