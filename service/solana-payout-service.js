import { createHash, randomUUID } from 'node:crypto';
import { systemTransferMessage, serializeSignedTransaction, serializeUnsignedTransaction, verifySignedTransfer, validPublicKey } from './solana-transaction.js';
import { checkedTokenTransfer, tokenAccountAddress, verifyClassicMint } from './solana-token-transaction.js';

const ACTIVE = ['REQUESTED','RESERVED','APPROVED','SIGNING','AWAITING_SIGNATURE','SUBMITTED','REQUIRES_REVIEW'];
const PAID = ['CONFIRMED'];
const safe = n => Number.isSafeInteger(n) && n >= 0;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9:_-]{7,95}$/;
const explorer = (cluster, signature) => `https://solscan.io/tx/${encodeURIComponent(signature)}${cluster === 'devnet' ? '?cluster=devnet' : ''}`;
const walletStillVerified = (account,address) => account?.wallet_status==='verified'&&account.wallet_address===address&&account.wallet_links?.some(link=>link.primary&&link.chain==='solana'&&link.address===address&&link.verified_at)===true;

/** Durable withdrawal queue. All account-credit mutations share a PG transaction with world_state. */
export class SolanaPayoutService {
  constructor({ store, config, signer, rpc, now = () => Date.now(), logger = console, onState = null }) {
    this.store=store; this.config=config;this.config.assetCode??='SOL';this.config.assetSymbol??='SOL';this.config.assetMint??=null;this.config.assetDecimals??=9;this.config.baseUnitsPerCredit??=this.config.lamportsPerCredit;this.config.tokenProgramId??='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'; this.signer=signer; this.rpc=rpc; this.now=now; this.logger=logger; this.onState=onState; this.running=false; this.timer=null;
  }
  async atomic(mutator, options) { const result=await this.store.transactionState(mutator,options); this.onState?.(result.state); return result; }
  async open() {
    if (this.store.mode !== 'postgres') throw new Error('SOL payouts require Postgres-backed durable storage');
    await this.store.pool.query(`create table if not exists world_payout_withdrawals (
      id text primary key, request_key text not null unique, account_key text not null, public_user_id text not null,
      destination text not null, credits bigint not null check (credits > 0), lamports bigint not null default 0,
      lamports_per_credit integer not null check (lamports_per_credit > 0), network text not null,
      status text not null, created_at timestamptz not null, updated_at timestamptz not null,
      tx_signature text unique, signed_transaction text, unsigned_transaction text, blockhash text, last_valid_block_height bigint,
      attempts jsonb not null default '[]'::jsonb, lease_token text, lease_until timestamptz,
      confirmation jsonb, review_reason text, admin_actor text, admin_action text, confirmed_at timestamptz
    )`);
    await this.store.pool.query('alter table world_payout_withdrawals add column if not exists confirmed_at timestamptz');
    await this.store.pool.query('alter table world_payout_withdrawals add column if not exists unsigned_transaction text');
    await this.store.pool.query("alter table world_payout_withdrawals add column if not exists asset_code text not null default 'SOL'");
    await this.store.pool.query("alter table world_payout_withdrawals add column if not exists asset_symbol text not null default 'SOL'");
    await this.store.pool.query('alter table world_payout_withdrawals add column if not exists asset_mint text');
    await this.store.pool.query('alter table world_payout_withdrawals add column if not exists asset_decimals integer not null default 9');
    await this.store.pool.query('alter table world_payout_withdrawals add column if not exists amount_base_units bigint not null default 0');
    await this.store.pool.query('update world_payout_withdrawals set amount_base_units=lamports where amount_base_units=0 and lamports>0');
    await this.store.pool.query('alter table world_payout_withdrawals drop constraint if exists world_payout_withdrawals_lamports_check');
    await this.store.pool.query('create index if not exists world_payout_account_history on world_payout_withdrawals(account_key, created_at desc)');
    await this.store.pool.query('create index if not exists world_payout_pending on world_payout_withdrawals(status, created_at)');
    await this.store.pool.query(`create table if not exists world_payout_controls (id integer primary key check(id=1), paused boolean not null, updated_at timestamptz not null)`);
    await this.store.pool.query('insert into world_payout_controls(id,paused,updated_at) values(1,$1,now()) on conflict(id) do nothing',[this.config.emergencyPause]);
    await this.store.pool.query(`create table if not exists world_payout_admin_audit (
      id bigserial primary key, actor text not null, action text not null, withdrawal_id text, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
    )`);
    await this.rpc.verifyCluster();
    if(this.config.assetCode==='SPL_TOKEN'){
      if(typeof this.rpc.tokenMintInfo!=='function')throw new Error('SPL payout requires token-aware Solana RPC support');
      verifyClassicMint(await this.rpc.tokenMintInfo(this.config.assetMint),this.config.assetDecimals);
    }
    if (this.config.mode === 'automatic' && this.signer?.publicAddress !== this.config.operationalAddress) throw new Error('Configured signer key does not match operational payout address');
    if (this.config.mode === 'manual' && this.signer) throw new Error('Manual payout mode must not load a server-side signer');
    await this.migrateLegacyQueue();
  }
  async migrateLegacyQueue() {
    // Old payouts only represented a credit debit; there was no chain signature. Preserve as manual review.
    const initial={version:3,accounts:{},tiles:{},payouts:[],ledger:[],idempotency:[],merge_receipts:[],wallet_challenges:[],migrated_at:null,next_spawn_at:null};
    await this.atomic(async(client,state)=>{
      for(const row of state.payouts||[]) {
        const legacyId=String(row.id||row.request_id||''); if(!legacyId) continue;
        const requestKey=`legacy:${legacyId}`;
        await client.query(`insert into world_payout_withdrawals(id,request_key,account_key,public_user_id,destination,credits,lamports,lamports_per_credit,network,status,created_at,updated_at,review_reason,attempts)
          values($1,$2,$3,$4,$5,$6,1,1,$7,'REQUIRES_REVIEW',coalesce($8::timestamptz,now()),now(),'Legacy queue has no chain evidence; manual reconciliation required','[]'::jsonb) on conflict(request_key) do nothing`,
          [`wd_${randomUUID()}`,requestKey,row.key||'legacy',row.user_id||'legacy',row.wallet_address||row.destination||'unknown',Math.max(1,Number(row.amount_credits)||1),this.config.cluster,row.requested_at||null]);
      }
    },{initialState:initial});
  }
  async request(identity,input={}) {
    if(!identity||identity.provider!=='clerk'||!identity.key?.startsWith('clerk:')) throw Object.assign(new Error('Sign in with a linked account before requesting a payout'),{code:'SIGN_IN_REQUIRED',status:403});
    const requestId=String(input.request_id||''); if(!idPattern.test(requestId)) throw Object.assign(new Error('A valid request_id is required'),{code:'INVALID_REQUEST_ID',status:400});
    return (await this.atomic(async(client,state)=>{
      const account=state.accounts?.[identity.key]; if(!account) throw Object.assign(new Error('Account not found'),{code:'ACCOUNT_NOT_FOUND',status:404});
      const duplicate=await client.query('select * from world_payout_withdrawals where request_key=$1',[`${identity.key}:${requestId}`]);
      if(duplicate.rows[0]) return {withdrawal:this.publicRecord(duplicate.rows[0]),duplicate:true};
      const control=await client.query('select paused from world_payout_controls where id=1 for update');
      if(this.config.emergencyPause||control.rows[0]?.paused) throw Object.assign(new Error('Payouts are paused'),{code:'PAYOUTS_PAUSED',status:503});
      const destination=account.wallet_address;
      if(account.provider==='guest'||account.wallet_status!=='verified'||!validPublicKey(destination)) throw Object.assign(new Error('A verified wallet is required'),{code:'WALLET_UNVERIFIED',status:403});
      if(Object.entries(state.accounts||{}).some(([key,value])=>key!==identity.key&&value.wallet_status==='verified'&&value.wallet_address===destination)) throw Object.assign(new Error('This wallet is linked to another account'),{code:'WALLET_ALREADY_LINKED',status:409});
      const age=(this.now()-Date.parse(account.created_at||new Date(this.now()).toISOString()))/86_400_000;
      if(age<this.config.minAccountAgeDays) throw Object.assign(new Error('Account does not meet payout age requirements'),{code:'ACCOUNT_TOO_NEW',status:403});
      const credits=Number(input.amount_credits); if(!safe(credits)||credits<this.config.minWithdrawalCredits||credits>this.config.maxWithdrawalCredits) throw Object.assign(new Error('Withdrawal amount is outside configured limits'),{code:'INVALID_WITHDRAWAL_AMOUNT',status:400});
      const amountBaseUnits=credits*this.config.baseUnitsPerCredit; if(!safe(amountBaseUnits)||amountBaseUnits<1) throw new Error('Withdrawal amount overflows configured asset precision');
      const lamports=this.config.assetCode==='SOL'?amountBaseUnits:0;
      if((account.payout_eligible_credits||0)<credits||account.credits<credits) throw Object.assign(new Error('Insufficient redeemable credits'),{code:'INSUFFICIENT_ELIGIBLE_CREDITS',status:409});
      const pending=await client.query("select count(*)::int n from world_payout_withdrawals where status=any($1::text[])",[ACTIVE]);
      if(pending.rows[0].n>=this.config.maxPending) throw Object.assign(new Error('Pending withdrawal capacity reached'),{code:'PENDING_LIMIT',status:429});
      const excluded="status<>all(array['FAILED','REFUNDED','REJECTED'])";
      const accountDay=await client.query(`select coalesce(sum(amount_base_units),0)::text total from world_payout_withdrawals where asset_code=$2 and account_key=$1 and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' and ${excluded}`,[identity.key,this.config.assetCode]);
      const globalDay=await client.query(`select coalesce(sum(amount_base_units),0)::text total from world_payout_withdrawals where asset_code=$1 and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' and ${excluded}`,[this.config.assetCode]);
      if(BigInt(accountDay.rows[0].total)+BigInt(amountBaseUnits)>BigInt(this.config.dailyAccountCapLamports)||BigInt(globalDay.rows[0].total)+BigInt(amountBaseUnits)>BigInt(this.config.globalDailyCapLamports)) throw Object.assign(new Error('Configured daily payout limit reached'),{code:'DAILY_LIMIT',status:429});
      const lifetime=await client.query(`select coalesce(sum(amount_base_units),0)::text total from world_payout_withdrawals where asset_code=$1 and ${excluded}`,[this.config.assetCode]);
      if(BigInt(lifetime.rows[0].total)+BigInt(amountBaseUnits)>BigInt(this.config.globalBudgetLamports)) throw Object.assign(new Error('Configured lifetime payout budget is exhausted'),{code:'PAYOUT_BUDGET_EXHAUSTED',status:429});
      account.credits-=credits; account.payout_eligible_credits-=credits; account.payout_reserved_credits=(account.payout_reserved_credits||0)+credits;
      account.updated_at=new Date(this.now()).toISOString();
      const id=`wd_${randomUUID()}`,status=this.config.mode==='manual'?'REQUIRES_REVIEW':amountBaseUnits<=this.config.autoApprovalMaxLamports?'APPROVED':'REQUIRES_REVIEW';
      const row=await client.query(`insert into world_payout_withdrawals(id,request_key,account_key,public_user_id,destination,credits,lamports,lamports_per_credit,network,status,created_at,updated_at,review_reason,asset_code,asset_symbol,asset_mint,asset_decimals,amount_base_units)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now(),now(),$11,$12,$13,$14,$15,$16) returning *`,[id,`${identity.key}:${requestId}`,identity.key,account.user_id,destination,credits,String(lamports),Math.max(1,this.config.baseUnitsPerCredit),this.config.cluster,status,this.config.mode==='manual'?'Waiting for administrator review':status==='REQUIRES_REVIEW'?'Automatic approval limit exceeded':null,this.config.assetCode,this.config.assetSymbol,this.config.assetMint,this.config.assetDecimals,String(amountBaseUnits)]);
      state.ledger.push({id:`farm_${randomUUID()}`,owner:identity.key,type:'payout_request',timestamp:new Date(this.now()).toISOString(),details:{withdrawal_id:id,credits,lamports}});state.ledger=state.ledger.slice(-10_000);
      return {withdrawal:this.publicRecord(row.rows[0]),duplicate:false};
    })).result;
  }
  publicRecord(row) { const units=BigInt(row.amount_base_units??row.lamports??0),decimals=Number(row.asset_decimals??9),scale=10n**BigInt(decimals);return {id:row.id,credits:Number(row.credits),lamports:Number(row.lamports||0),amount_base_units:units.toString(),asset_code:row.asset_code||'SOL',asset_symbol:row.asset_symbol||'SOL',asset_mint:row.asset_mint||null,asset_decimals:decimals,asset_amount:`${units/scale}.${(units%scale).toString().padStart(decimals,'0')}`,lamports_per_credit:Number(row.lamports_per_credit),network:row.network,status:row.status,created_at:row.created_at,updated_at:row.updated_at,tx_signature:row.tx_signature||null,explorer_url:row.tx_signature?explorer(row.network,row.tx_signature):null,confirmation:row.confirmation||null,review_reason:row.review_reason||null,payout_mode:this.config.mode}; }
  async history(identity) {
    if(!identity?.key?.startsWith('clerk:')) return [];
    const result=await this.store.pool.query('select * from world_payout_withdrawals where account_key=$1 order by created_at desc limit 100',[identity.key]);
    return result.rows.map(row=>this.publicRecord(row));
  }
  start(intervalMs=2_000) { if(this.timer||!this.config.enabled||this.config.emergencyPause)return; this.timer=setInterval(()=>{this.workPromise=this.processOne().catch(error=>this.logger.error(JSON.stringify({event:'payout_worker_error',code:error.code||'WORKER_ERROR'})));},intervalMs); this.timer.unref?.(); }
  async stop(){if(this.timer)clearInterval(this.timer);this.timer=null;await this.workPromise;await this.signer?.close?.();}
  async claim({submittedOnly=false,id=null}={}) {
    const client=await this.store.pool.connect(); try { await client.query('begin'); const statuses=submittedOnly?['SUBMITTED']:this.config.mode==='manual'?['SUBMITTED']:['APPROVED','SUBMITTED']; const r=await client.query("select * from world_payout_withdrawals where status=any($1::text[]) and ($2::text is null or id=$2) and (lease_until is null or lease_until < now()) order by created_at for update skip locked limit 1",[statuses,id]);
      if(!r.rows[0]){await client.query('commit');return null;} const token=randomUUID(); const row=r.rows[0];
      await client.query('update world_payout_withdrawals set lease_token=$2,lease_until=now()+interval \'45 seconds\',updated_at=now() where id=$1',[row.id,token]); await client.query('commit'); return {...row,lease_token:token};
    }catch(e){await client.query('rollback').catch(()=>{});throw e;}finally{client.release();}
  }
  async processOne(options={}) {
    if(this.running)return false; this.running=true;
    let client,locked=false;
    try {
      client=await this.store.pool.connect();
      const result=await client.query('select pg_try_advisory_lock($1) locked',[724993520114]);locked=result.rows[0]?.locked===true;if(!locked)return false;
      const control=await client.query('select paused from world_payout_controls where id=1');if(this.config.emergencyPause||control.rows[0]?.paused)return false;
      const row=await this.claim(options);if(!row)return false;await this.processClaim(row);return true;
    } finally { if(locked)await client?.query('select pg_advisory_unlock($1)',[724993520114]).catch(()=>{});client?.release();this.running=false; }
  }
  async dailyExecutionCapacity(row) {
    const usage=await this.store.pool.query(`select
      coalesce(sum(amount_base_units) filter(where account_key=$1),0)::text account_total,
      coalesce(sum(amount_base_units),0)::text global_total
      from world_payout_withdrawals
      where asset_code=$2 and created_at >= date_trunc('day',now() at time zone 'UTC') at time zone 'UTC' and status not in ('FAILED','REFUNDED','REJECTED')`,[row.account_key,row.asset_code||'SOL']);
    return BigInt(usage.rows[0].account_total)<=BigInt(this.config.dailyAccountCapLamports)&&BigInt(usage.rows[0].global_total)<=BigInt(this.config.globalDailyCapLamports);
  }
  async lifetimeBudgetCapacity(row) {
    const usage=await this.store.pool.query("select coalesce(sum(amount_base_units),0)::text total from world_payout_withdrawals where asset_code=$1 and status not in ('FAILED','REFUNDED','REJECTED')",[row.asset_code||'SOL']);
    return BigInt(usage.rows[0].total)<=BigInt(this.config.globalBudgetLamports);
  }
  async buildPayout(row,blockhash) {
    if((row.asset_code||'SOL')==='SOL'){
      const message=systemTransferMessage({feePayer:this.config.operationalAddress,destination:row.destination,lamports:Number(row.amount_base_units??row.lamports),blockhash});
      return {message,unsigned:serializeUnsignedTransaction(message).toString('base64'),source:null,destinationTokenAccount:null};
    }
    const built=await checkedTokenTransfer({feePayer:this.config.operationalAddress,destination:row.destination,mint:row.asset_mint,amount:Number(row.amount_base_units),decimals:Number(row.asset_decimals),blockhash});
    return {...built,unsigned:built.unsigned.toString('base64')};
  }
  async assertTokenFunding(row,feeAllowance=this.config.feeAllowanceLamports) {
    const amount=BigInt(row.amount_base_units),source=await tokenAccountAddress(this.config.operationalAddress,row.asset_mint),destination=await tokenAccountAddress(row.destination,row.asset_mint);
    const [tokenAmount,solBalance,destinationAccount,rent]=await Promise.all([
      this.rpc.tokenAmount(source),this.rpc.balance(this.config.operationalAddress),
      this.rpc.accountInfo(destination),this.rpc.minimumRentExemption(165),
    ]);
    if(tokenAmount===null||tokenAmount.mint!==row.asset_mint||tokenAmount.owner!==this.config.operationalAddress||tokenAmount.program!==this.config.tokenProgramId||Number(tokenAmount.decimals)!==Number(row.asset_decimals))throw new Error('Operational associated token account does not match the configured mint and owner');
    if(BigInt(tokenAmount.amount)<amount)throw Object.assign(new Error('Operational token account lacks the configured payout amount'),{code:'TOKEN_BALANCE_LOW'});
    if(solBalance<feeAllowance+this.config.reserveFloorLamports+(destinationAccount?0:Number(rent)))throw Object.assign(new Error('Operational wallet lacks SOL for transaction fees, recipient token-account rent, and reserve'),{code:'SOL_FEE_BALANCE_LOW'});
  }
  async processClaim(row) {
    const at=new Date(this.now()).toISOString();
    try {
      const state=await this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]);
      if(!walletStillVerified(state.rows[0]?.state?.accounts?.[row.account_key],row.destination))return this.markReview(row,'Verified wallet changed after request; manual review required');
      if(row.status==='APPROVED'&&!row.signed_transaction) {
        if(this.config.mode!=='automatic') return this.markReview(row,'Manual mode requires operator preparation and signature');
        if(!await this.dailyExecutionCapacity(row)||!await this.lifetimeBudgetCapacity(row)) return this.markReview(row,'Configured payout budget or daily capacity is no longer available');
        const amount=Number(row.amount_base_units??row.lamports);
        if((row.asset_code||'SOL')==='SOL'){
          const balance=await this.rpc.balance(this.config.operationalAddress);
          if(balance<amount+this.config.feeAllowanceLamports+this.config.reserveFloorLamports) return this.markReview(row,'Operational wallet balance is below payout, fee allowance, and reserve floor');
          const [destinationInfo,rentMinimum]=await Promise.all([this.rpc.accountInfo(row.destination),this.rpc.minimumRentExemption(0)]);
          if(!destinationInfo&&amount<Number(rentMinimum)) return this.refund(row,'Payout is below the rent-exempt minimum for a new destination account; no transaction was signed or submitted');
        }else await this.assertTokenFunding(row);
        const latest=await this.rpc.latestBlockhash();
        const payout=await this.buildPayout(row,latest.blockhash),message=payout.message;
        const estimatedFee=await this.rpc.feeForMessage(message);
        if(estimatedFee===null||!safe(Number(estimatedFee))) return this.markReview(row,'RPC did not return a valid transaction fee estimate');
        if(Number(estimatedFee)>this.config.feeAllowanceLamports) return this.refund(row,'Estimated transaction fee exceeds the configured fee allowance; no transaction was signed or submitted');
        const signature=await this.signer.signMessage(message,{withdrawalId:row.id,blockhash:latest.blockhash,cluster:row.network});
        const signed=serializeSignedTransaction(message,signature).toString('base64');
        const verified=verifySignedTransfer(signed,message,this.config.operationalAddress);
        const persisted=await this.store.pool.query("update world_payout_withdrawals set status='SUBMITTED',signed_transaction=$3,tx_signature=$4,blockhash=$5,last_valid_block_height=$6,attempts=attempts||$7::jsonb,updated_at=now() where id=$1 and lease_token=$2 and status='APPROVED' returning id",[row.id,row.lease_token,signed,verified.signature,latest.blockhash,latest.lastValidBlockHeight,JSON.stringify([{at,type:'signed'}])]);
        if(!persisted.rowCount)return;
        row={...row,status:'SUBMITTED',signed_transaction:signed,tx_signature:verified.signature,blockhash:latest.blockhash,last_valid_block_height:latest.lastValidBlockHeight};
      }
      if(!row.signed_transaction||!row.tx_signature) return this.markReview(row,'Submitted withdrawal lacks persisted signed transaction evidence');
      if(!await this.dailyExecutionCapacity(row,true)) return this.markReview(row,'Configured daily payout capacity is no longer available for this pending transfer');
      if(row.network!==this.config.cluster||!row.blockhash||!safe(Number(row.last_valid_block_height))) return this.markReview(row,'Persisted transaction network or expiry metadata is invalid');
      const expectedMessage=(await this.buildPayout(row,row.blockhash)).message;
      const persistedEvidence=verifySignedTransfer(row.signed_transaction,expectedMessage,this.config.operationalAddress);
      if(persistedEvidence.signature!==row.tx_signature) return this.markReview(row,'Persisted signature does not match its signed transfer');
      const known=await this.rpc.signature(row.tx_signature);
      if(known?.confirmationStatus==='finalized') return known.err?this.refund(row,'Finalized transaction failed'):this.confirm(row,known);
      if(known?.err&&known.confirmationStatus==='finalized')return this.refund(row,'Finalized transaction failed');
      const height=await this.rpc.blockHeight();
      if(height>Number(row.last_valid_block_height)) {
        const history=await this.rpc.signature(row.tx_signature);
        if(history?.confirmationStatus==='finalized') return history.err?this.refund(row,'Finalized transaction failed'):this.confirm(row,history);
        if(history) return this.markReview(row,'Transaction outcome remains ambiguous after blockhash expiry');
        return this.markReview(row,'Signed transaction expired without authoritative history; manual review required');
      }
      const control=await this.store.pool.query('select paused from world_payout_controls where id=1');
      if(control.rows[0]?.paused){await this.store.pool.query('update world_payout_withdrawals set lease_token=null,lease_until=null where id=$1 and lease_token=$2',[row.id,row.lease_token]);return;}
      const result=await this.rpc.send(Buffer.from(row.signed_transaction,'base64'));
      if(result!==row.tx_signature) return this.markReview(row,'RPC returned a signature different from the persisted transaction');
      await this.store.pool.query("update world_payout_withdrawals set attempts=attempts||$3::jsonb,updated_at=now(),lease_token=null,lease_until=null where id=$1 and lease_token=$2",[row.id,row.lease_token,JSON.stringify([{at,type:'rebroadcast_same_signature'}])]);
    } catch(error) {
      // Network/RPC errors are ambiguous: retain and retry only the persisted bytes/signature.
      this.logger.warn(JSON.stringify({event:'payout_attempt_ambiguous',withdrawal_id:row.id,code:error.code||'RPC_ERROR'}));
      await this.store.pool.query("update world_payout_withdrawals set attempts=attempts||$3::jsonb,lease_token=null,lease_until=null,updated_at=now() where id=$1 and lease_token=$2",[row.id,row.lease_token,JSON.stringify([{at,type:'ambiguous_error',code:error.code||'RPC_ERROR'}])]).catch(()=>{});
    }
  }
  async markReview(row,reason) { await this.store.pool.query("update world_payout_withdrawals set status='REQUIRES_REVIEW',review_reason=$3,lease_token=null,lease_until=null,updated_at=now() where id=$1 and lease_token=$2",[row.id,row.lease_token,reason]); }
  async finishCredit(row,{refund=false,confirmation=null}={}) {
    return this.atomic(async(client,state)=>{
      const locked=await client.query('select * from world_payout_withdrawals where id=$1 for update',[row.id]); const current=locked.rows[0];
      if(!current||PAID.includes(current.status)||current.status==='REFUNDED')return false;
      const account=state.accounts?.[current.account_key];if(!account)throw new Error(refund?'Payout account is missing for refund':'Payout account missing during settlement');
      if(refund){account.credits+=Number(current.credits);account.payout_eligible_credits=(account.payout_eligible_credits||0)+Number(current.credits);account.payout_reserved_credits=Math.max(0,(account.payout_reserved_credits||0)-Number(current.credits));}
      else {account.payout_reserved_credits=Math.max(0,(account.payout_reserved_credits||0)-Number(current.credits));}
      state.ledger.push({id:`farm_${randomUUID()}`,owner:current.account_key,type:refund?'payout_refunded':'payout_confirmed',timestamp:new Date(this.now()).toISOString(),details:{withdrawal_id:current.id,credits:Number(current.credits),asset_code:current.asset_code||'SOL',asset_symbol:current.asset_symbol||'SOL',amount_base_units:String(current.amount_base_units??current.lamports),signature:current.tx_signature||null}});state.ledger=state.ledger.slice(-10_000);
      const status=refund?'REFUNDED':'CONFIRMED';
      await client.query('update world_payout_withdrawals set status=$2,confirmation=$3::jsonb,confirmed_at=case when $2=\'CONFIRMED\' then now() else null end,lease_token=null,lease_until=null,updated_at=now() where id=$1',[current.id,status,JSON.stringify(confirmation||{})]);
      return true;
    });
  }
  async confirm(row,status) {
    const tx=await this.rpc.transaction(row.tx_signature); if(!tx||tx.meta?.err||tx.slot==null)return;
    const instructions=(tx.transaction?.message?.instructions||[]);
    const sourceAta=(row.asset_code||'SOL')==='SOL'?null:await tokenAccountAddress(this.config.operationalAddress,row.asset_mint);
    const destinationAta=(row.asset_code||'SOL')==='SOL'?null:await tokenAccountAddress(row.destination,row.asset_mint);
    const exact=(row.asset_code||'SOL')==='SOL'
      ?instructions.some(i=>i.program==='system'&&i.parsed?.type==='transfer'&&i.parsed.info.source===this.config.operationalAddress&&i.parsed.info.destination===row.destination&&Number(i.parsed.info.lamports)===Number(row.amount_base_units??row.lamports))
      :instructions.some(i=>i.program==='spl-token'&&i.parsed?.type==='transferChecked'&&i.parsed.info.authority===this.config.operationalAddress&&i.parsed.info.source===sourceAta&&i.parsed.info.destination===destinationAta&&i.parsed.info.mint===row.asset_mint&&i.parsed.info.tokenAmount?.amount===String(row.amount_base_units)&&Number(i.parsed.info.tokenAmount.decimals)===Number(row.asset_decimals));
    if(!exact)return this.markReview(row,'Finalized transaction does not match stored payout details');
    await this.finishCredit(row,{confirmation:{signature:row.tx_signature,slot:tx.slot,finalized:true,confirmation_status:status?.confirmationStatus||'finalized',fee_lamports:tx.meta?.fee??null,fee_allowance_exceeded:Number(tx.meta?.fee||0)>this.config.feeAllowanceLamports}});
  }
  async refund(row,reason) { await this.finishCredit(row,{refund:true,confirmation:{reason,finalized:true}}); }
  async control({actor,paused}) {
    if(!actor||typeof actor!=='string')throw new Error('An administrator actor is required');
    if(!paused&&this.config.emergencyPause)throw new Error('The deployment emergency pause is set; change configuration before resuming payouts');
    const client=await this.store.pool.connect();
    try{await client.query('begin');await client.query('update world_payout_controls set paused=$1,updated_at=now() where id=1',[Boolean(paused)]);await client.query('insert into world_payout_admin_audit(actor,action,details) values($1,$2,$3::jsonb)',[actor,paused?'pause':'resume',JSON.stringify({})]);await client.query('commit');}
    catch(e){await client.query('rollback');throw e;}finally{client.release();}
  }
  async adminList() {
    const [result,world]=await Promise.all([
      this.store.pool.query("select * from world_payout_withdrawals where status=any($1::text[]) order by created_at",[['REQUESTED','RESERVED','APPROVED','SIGNING','AWAITING_SIGNATURE','SUBMITTED','REQUIRES_REVIEW']]),
      this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]),
    ]);
    const state=world.rows[0]?.state||{};
    return result.rows.map(row=>{
      const account=state.accounts?.[row.account_key]||{};
      const provenance=(state.ledger||[]).filter(event=>event.owner===row.account_key&&event.type==='market_sale'&&Number(event.details?.payout_eligible_credits)>0).map(event=>({event_id:event.id,at:event.timestamp,credits:Number(event.details.payout_eligible_credits),crop:event.details.crop,quantity:event.details.quantity}));
      const flags=[];
      if(!provenance.length)flags.push('NO_RETAINED_REDEEMABLE_SALE_PROVENANCE');
      if(Number(row.credits)>=this.config.maxWithdrawalCredits)flags.push('AT_MAX_REQUEST_LIMIT');
      const repeat=(state.ledger||[]).filter(event=>event.owner===row.account_key&&event.type==='payout_request'&&Date.parse(event.timestamp)>this.now()-86_400_000).length;
      if(repeat>1)flags.push('REPEATED_REQUEST_ACTIVITY');
      return {...this.publicRecord(row),account_ref:`farmer_${createHash('sha256').update(row.account_key).digest('hex').slice(0,16)}`,destination:row.destination,review_reason:row.review_reason,attempts:row.attempts,
        sol_amount:(Number(row.lamports)/1_000_000_000).toFixed(9),fiat_quote_usd:null,fiat_quote_status:'not_configured',
        earning_provenance:provenance,suspicious_activity_flags:flags,available_eligible_credits:Number(account.payout_eligible_credits||0)};
    });
  }
  async operatorSnapshot() {
    const [world, rows, control] = await Promise.all([
      this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]),
      this.store.pool.query('select * from world_payout_withdrawals order by created_at desc limit 500'),
      this.store.pool.query('select paused from world_payout_controls where id=1'),
    ]);
    const state=world.rows[0]?.state||{};
    const accounts=Object.entries(state.accounts||{}).filter(([key,value])=>key.startsWith('clerk:')&&value?.provider!=='guest').map(([key,value])=>({
      account_ref:`account_${createHash('sha256').update(key).digest('hex').slice(0,16)}`,
      display_name:String(value.display_name||'Unnamed player').slice(0,80),
      wallet_address:value.wallet_address||null,
      wallet_status:walletStillVerified(value,value.wallet_address)?'verified':value.wallet_address?'unverified':'unlinked',
      wallet_verified_at:walletStillVerified(value,value.wallet_address)?value.wallet_links.find(link=>link.primary&&link.chain==='solana'&&link.address===value.wallet_address)?.verified_at:null,
      eligible_credits:Number(value.payout_eligible_credits||0),
      reserved_credits:Number(value.payout_reserved_credits||0),
      credits:Number(value.credits||0),
      created_at:value.created_at||null,
    }));
    return {paused:Boolean(control.rows[0]?.paused||this.config.emergencyPause),accounts,withdrawals:rows.rows.map(row=>{
      const earningProvenance=(state.ledger||[]).filter(event=>event.owner===row.account_key&&event.type==='market_sale'&&Number(event.details?.payout_eligible_credits)>0).map(event=>({at:event.timestamp,credits:Number(event.details.payout_eligible_credits),crop:event.details.crop,quantity:event.details.quantity}));
      const repeat=(state.ledger||[]).filter(event=>event.owner===row.account_key&&event.type==='payout_request'&&Date.parse(event.timestamp)>this.now()-86_400_000).length,flags=[];
      if(!earningProvenance.length)flags.push('NO_RETAINED_REDEEMABLE_SALE_PROVENANCE');
      if(Number(row.credits)>=this.config.maxWithdrawalCredits)flags.push('AT_MAX_REQUEST_LIMIT');
      if(repeat>1)flags.push('REPEATED_REQUEST_ACTIVITY');
      return {...this.publicRecord(row),account_ref:`account_${createHash('sha256').update(row.account_key).digest('hex').slice(0,16)}`,
        destination:row.destination,credits:Number(row.credits),review_reason:row.review_reason||null,attempts:row.attempts||[],
        fiat_quote_usd:null,fiat_quote_status:'not_configured',suspicious_activity_flags:flags,earning_provenance:earningProvenance};
    })};
  }
  async auditAdmin({actor,action,withdrawalId=null,details={}}) { if(!actor||!action)throw new Error('Administrator actor and action are required');await this.store.pool.query('insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,$2,$3,$4::jsonb)',[actor,action,withdrawalId,JSON.stringify(details)]); }
  async adminRecord(id) { const result=await this.store.pool.query('select * from world_payout_withdrawals where id=$1',[id]);const row=result.rows[0];return row?{...this.publicRecord(row),destination:row.destination}:null; }
  async approve(id,{actor,reason}) {
    if(!actor||!reason)throw new Error('Administrator actor and review reason are required');
    const client=await this.store.pool.connect();
    try{await client.query('begin');const world=await client.query('select state from world_state where id=$1 for update',[this.store.rowId]);
      const found=await client.query('select * from world_payout_withdrawals where id=$1 for update',[id]);const row=found.rows[0];
      const durableAccount=row&&world.rows[0]?.state?.accounts?.[row.account_key];
      if(!row||row.status!=='REQUIRES_REVIEW'||row.tx_signature||row.signed_transaction||!validPublicKey(row.destination)||row.network!==this.config.cluster||row.asset_code!==this.config.assetCode||!durableAccount||!walletStillVerified(durableAccount,row.destination)||Number(durableAccount.payout_reserved_credits||0)<Number(row.credits)||!safe(Number(row.credits)*Number(row.lamports_per_credit))||Number(row.credits)*Number(row.lamports_per_credit)!==Number(row.amount_base_units)||row.asset_mint!==this.config.assetMint)throw new Error('Withdrawal is not an intact, reserved, unsigned request eligible for manual approval');
      await client.query("update world_payout_withdrawals set status='APPROVED',admin_actor=$2,admin_action=$3,review_reason=null,updated_at=now() where id=$1",[id,actor,reason]);
      await client.query('insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,$2,$3,$4::jsonb)',[actor,'approve',id,JSON.stringify({reason})]);await client.query('commit');return true;
    }catch(e){await client.query('rollback').catch(()=>{});throw e;}finally{client.release();}
  }
  async prepareManualSigning(id,{actor}) {
    if(this.config.mode!=='manual')throw new Error('Manual signing preparation is available only in manual payout mode');
    if(!actor)throw new Error('An administrator actor is required');
    const paused=await this.store.pool.query('select paused from world_payout_controls where id=1');
    if(this.config.emergencyPause||paused.rows[0]?.paused)throw new Error('Payout processing is paused');
    const found=await this.store.pool.query('select * from world_payout_withdrawals where id=$1',[id]);const row=found.rows[0];
    if(!row||row.tx_signature||row.signed_transaction)throw new Error('Only an unsigned withdrawal can be prepared');
    if(row.status==='AWAITING_SIGNATURE'){
      if(await this.rpc.blockHeight()>Number(row.last_valid_block_height)){
        await this.store.pool.query("update world_payout_withdrawals set status='REQUIRES_REVIEW',unsigned_transaction=null,blockhash=null,last_valid_block_height=null,review_reason='Unsigned transaction expired; approve and prepare a fresh transaction',updated_at=now() where id=$1 and status='AWAITING_SIGNATURE' and tx_signature is null",[id]);
        throw new Error('Prepared transaction expired; review and approve it again before signing');
      }
      const existing=await this.buildPayout(row,row.blockhash);
      if(existing.unsigned!==row.unsigned_transaction)throw new Error('Stored unsigned transaction no longer matches the approved payout');
      return {id,destination:row.destination,lamports:Number(row.lamports||0),amount_base_units:String(row.amount_base_units),asset_code:row.asset_code||'SOL',asset_symbol:row.asset_symbol||'SOL',asset_mint:row.asset_mint||null,asset_decimals:Number(row.asset_decimals||9),asset_amount:this.publicRecord(row).asset_amount,network:row.network,blockhash:row.blockhash,last_valid_block_height:Number(row.last_valid_block_height),unsigned_transaction:row.unsigned_transaction};
    }
    if(row.status!=='APPROVED')throw new Error('Only an approved unsigned withdrawal can be prepared');
    if(!await this.dailyExecutionCapacity(row)||!await this.lifetimeBudgetCapacity(row))throw new Error('Configured payout budget or daily capacity is no longer available');
    const state=await this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]);
    if(!walletStillVerified(state.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('The verified wallet changed after the request; reject or review this withdrawal');
    if((row.asset_code||'SOL')==='SOL'){
      const balance=await this.rpc.balance(this.config.operationalAddress);
      if(balance<Number(row.amount_base_units??row.lamports)+this.config.feeAllowanceLamports+this.config.reserveFloorLamports)throw new Error('Treasury wallet balance is below payout, fee allowance, and reserve floor');
      const [destinationInfo,rentMinimum]=await Promise.all([this.rpc.accountInfo(row.destination),this.rpc.minimumRentExemption(0)]);
      if(!destinationInfo&&Number(row.amount_base_units??row.lamports)<Number(rentMinimum))throw new Error('Payout is below the rent-exempt minimum for a new recipient account');
    }else await this.assertTokenFunding(row);
    const latest=await this.rpc.latestBlockhash();
    const payout=await this.buildPayout(row,latest.blockhash),message=payout.message;
    const fee=await this.rpc.feeForMessage(message);
    if(fee===null||!safe(Number(fee))||Number(fee)>this.config.feeAllowanceLamports)throw new Error('Transaction fee is unavailable or exceeds its configured allowance');
    const unsigned=payout.unsigned;
    const client=await this.store.pool.connect();
    try{await client.query('begin');const world=await client.query('select state from world_state where id=$1 for update',[this.store.rowId]);const locked=await client.query('select status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1 for update',[id]);
      if(locked.rows[0]?.status!=='APPROVED'||locked.rows[0]?.tx_signature||locked.rows[0]?.signed_transaction||!walletStillVerified(world.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('Withdrawal or verified wallet changed while transaction was being prepared');
      await client.query("update world_payout_withdrawals set status='AWAITING_SIGNATURE',unsigned_transaction=$2,blockhash=$3,last_valid_block_height=$4,admin_actor=$5,admin_action='prepare_signature',updated_at=now() where id=$1",[id,unsigned,latest.blockhash,latest.lastValidBlockHeight,actor]);
      await client.query("insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,'prepare_signature',$2,$3::jsonb)",[actor,id,JSON.stringify({destination:row.destination,lamports:Number(row.lamports),fee_lamports:Number(fee),network:row.network})]);await client.query('commit');
      return {id,destination:row.destination,lamports:Number(row.lamports||0),amount_base_units:String(row.amount_base_units),asset_code:row.asset_code||'SOL',asset_symbol:row.asset_symbol||'SOL',asset_mint:row.asset_mint||null,asset_decimals:Number(row.asset_decimals||9),asset_amount:this.publicRecord(row).asset_amount,fee_lamports:Number(fee),network:row.network,blockhash:latest.blockhash,last_valid_block_height:latest.lastValidBlockHeight,unsigned_transaction:unsigned};
    }catch(error){await client.query('rollback').catch(()=>{});throw error;}finally{client.release();}
  }
  async signManual(id,{actor,signer}) {
    if(this.config.mode!=='manual')throw new Error('Manual signing is available only in manual payout mode');
    if(!actor||!signer?.signMessage||signer.publicAddress!==this.config.operationalAddress)throw new Error('Local operator signer does not match the configured treasury wallet');
    const paused=await this.store.pool.query('select paused from world_payout_controls where id=1');
    if(this.config.emergencyPause||paused.rows[0]?.paused)throw new Error('Payout processing is paused');
    const found=await this.store.pool.query('select * from world_payout_withdrawals where id=$1',[id]);const row=found.rows[0];
    if(!row||row.status!=='AWAITING_SIGNATURE'||row.tx_signature||row.signed_transaction||!row.unsigned_transaction)throw new Error('Withdrawal is not awaiting a first signature');
    const state=await this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]);
    if(!walletStillVerified(state.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('The verified wallet changed after the request; do not sign this transaction');
    const height=await this.rpc.blockHeight();
    if(height>Number(row.last_valid_block_height)){
      await this.store.pool.query("update world_payout_withdrawals set status='REQUIRES_REVIEW',unsigned_transaction=null,blockhash=null,last_valid_block_height=null,review_reason='Unsigned transaction expired; prepare a fresh transaction before signing',updated_at=now() where id=$1 and status='AWAITING_SIGNATURE' and tx_signature is null",[id]);
      throw new Error('Prepared transaction expired before signing; review and prepare it again');
    }
    const payout=await this.buildPayout(row,row.blockhash),message=payout.message;
    const expectedUnsigned=payout.unsigned;
    if(expectedUnsigned!==row.unsigned_transaction)throw new Error('Persisted unsigned transaction does not match withdrawal details');
    const signature=await signer.signMessage(message,{withdrawalId:row.id,blockhash:row.blockhash,cluster:row.network});
    const signed=serializeSignedTransaction(message,signature).toString('base64');
    const evidence=verifySignedTransfer(signed,message,this.config.operationalAddress);
    const client=await this.store.pool.connect();
    try{await client.query('begin');const world=await client.query('select state from world_state where id=$1 for update',[this.store.rowId]);const locked=await client.query('select status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1 for update',[id]);
      if(locked.rows[0]?.status!=='AWAITING_SIGNATURE'||locked.rows[0]?.tx_signature||locked.rows[0]?.signed_transaction||!walletStillVerified(world.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('Withdrawal or verified wallet changed before signature persistence');
      await client.query("update world_payout_withdrawals set status='SUBMITTED',signed_transaction=$2,tx_signature=$3,unsigned_transaction=null,attempts=attempts||$4::jsonb,admin_actor=$5,admin_action='signed_manual',updated_at=now() where id=$1",[id,signed,evidence.signature,JSON.stringify([{at:new Date(this.now()).toISOString(),type:'manual_signature_persisted'}]),actor]);
      await client.query("insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,'sign_manual',$2,$3::jsonb)",[actor,id,JSON.stringify({signature:evidence.signature,network:row.network})]);await client.query('commit');
      return {id,signature:evidence.signature,network:row.network,explorer_url:explorer(row.network,evidence.signature)};
    }catch(error){await client.query('rollback').catch(()=>{});throw error;}finally{client.release();}
  }
  async submitManualWalletSignature(id,{actor,signedTransaction}) {
    if(this.config.mode!=='manual'||!actor)throw new Error('An authenticated operator and manual payout mode are required');
    const paused=await this.store.pool.query('select paused from world_payout_controls where id=1');
    if(this.config.emergencyPause||paused.rows[0]?.paused)throw new Error('Payout processing is paused');
    const found=await this.store.pool.query('select * from world_payout_withdrawals where id=$1',[id]);const row=found.rows[0];
    if(!row||row.status!=='AWAITING_SIGNATURE'||row.tx_signature||row.signed_transaction||!row.unsigned_transaction)throw new Error('Withdrawal is not awaiting its first wallet signature');
    const state=await this.store.pool.query('select state from world_state where id=$1',[this.store.rowId]);
    if(!walletStillVerified(state.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('The recipient wallet changed after the request; do not sign this transaction');
    if(await this.rpc.blockHeight()>Number(row.last_valid_block_height))throw new Error('Prepared transaction expired before submission; review and prepare it again');
    const payout=await this.buildPayout(row,row.blockhash),message=payout.message;
    if(payout.unsigned!==row.unsigned_transaction)throw new Error('Persisted unsigned transaction does not match the reviewed withdrawal');
    const evidence=verifySignedTransfer(signedTransaction,message,this.config.operationalAddress);
    const client=await this.store.pool.connect();
    try{await client.query('begin');const world=await client.query('select state from world_state where id=$1 for update',[this.store.rowId]);const locked=await client.query('select status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1 for update',[id]);
      if(locked.rows[0]?.status!=='AWAITING_SIGNATURE'||locked.rows[0]?.tx_signature||locked.rows[0]?.signed_transaction||!walletStillVerified(world.rows[0]?.state?.accounts?.[row.account_key],row.destination))throw new Error('Withdrawal or verified recipient changed before signature persistence');
      await client.query("update world_payout_withdrawals set status='SUBMITTED',signed_transaction=$2,tx_signature=$3,unsigned_transaction=null,attempts=attempts||$4::jsonb,admin_actor=$5,admin_action='signed_wallet',updated_at=now() where id=$1",[id,signedTransaction,evidence.signature,JSON.stringify([{at:new Date(this.now()).toISOString(),type:'manual_wallet_signature_persisted'}]),actor]);
      await client.query("insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,'sign_manual_wallet',$2,$3::jsonb)",[actor,id,JSON.stringify({signature:evidence.signature,network:row.network})]);await client.query('commit');
    }catch(error){await client.query('rollback').catch(()=>{});throw error;}finally{client.release();}
    await this.processOne({submittedOnly:true,id});
    return {id,signature:evidence.signature,network:row.network,explorer_url:explorer(row.network,evidence.signature)};
  }
  async reject(id,{actor,reason}) {
    if(!actor||!reason||reason.length>500)throw new Error('Administrator actor and a reason of at most 500 characters are required');
    return this.atomic(async(client,state)=>{
      const found=await client.query('select * from world_payout_withdrawals where id=$1 for update',[id]);const row=found.rows[0];
      const account=row&&state.accounts?.[row.account_key];
      if(!row||!['REQUESTED','REQUIRES_REVIEW','APPROVED','AWAITING_SIGNATURE'].includes(row.status)||row.tx_signature||row.signed_transaction||!account||Number(account.payout_reserved_credits||0)<Number(row.credits))throw new Error('Only an unsigned reserved withdrawal can be rejected safely');
      account.credits+=Number(row.credits);account.payout_eligible_credits=(account.payout_eligible_credits||0)+Number(row.credits);account.payout_reserved_credits-=Number(row.credits);account.updated_at=new Date(this.now()).toISOString();
      state.ledger.push({id:`farm_${randomUUID()}`,owner:row.account_key,type:'payout_rejected',timestamp:new Date(this.now()).toISOString(),details:{withdrawal_id:id,credits:Number(row.credits),reason}});state.ledger=state.ledger.slice(-10_000);
      await client.query("update world_payout_withdrawals set status='REJECTED',unsigned_transaction=null,review_reason=$2,admin_actor=$3,admin_action='reject',lease_token=null,lease_until=null,updated_at=now() where id=$1",[id,reason,actor]);
      await client.query("insert into world_payout_admin_audit(actor,action,withdrawal_id,details) values($1,'reject',$2,$3::jsonb)",[actor,id,JSON.stringify({reason,credits_refunded:Number(row.credits)})]);
      return true;
    });
  }
  async reconcileSubmitted(id,{actor}) {
    if(!actor)throw new Error('An administrator actor is required');
    const row=await this.store.pool.query("select id,status,tx_signature,signed_transaction from world_payout_withdrawals where id=$1",[id]);
    if(!row.rows[0]||row.rows[0].status!=='SUBMITTED'||!row.rows[0].tx_signature||!row.rows[0].signed_transaction)throw new Error('Reconciliation requires a persisted signed transaction; no unsigned request will be processed');
    await this.auditAdmin({actor,action:'reconcile_submitted',withdrawalId:id,details:{signature:row.rows[0].tx_signature}});
    return this.processOne({submittedOnly:true,id});
  }
  async operationalBalance() { return this.rpc.balance(this.config.operationalAddress); }
}

export { explorer as solscanTransactionUrl };
