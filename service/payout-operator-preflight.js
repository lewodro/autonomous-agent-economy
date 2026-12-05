import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import path from 'node:path';

const verifiedWallet = account => account?.wallet_status === 'verified'
  && account.wallet_links?.some(link => link.primary && link.chain === 'solana'
    && link.address === account.wallet_address && link.verified_at);

/** Read-only financial preflight. No payout signer, queue, or execution RPC is opened. */
export class PayoutOperatorPreflight {
  constructor(store) { this.store = store; }

  async open() {
    if (this.store.mode !== 'postgres') return;
    await this.store.pool.query(`create table if not exists world_payout_admin_audit (
      id bigserial primary key, actor text not null, action text not null,
      withdrawal_id text, details jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    )`);
  }

  async snapshot(actor) {
    if (!actor?.startsWith('clerk:')) throw new Error('An authenticated operator is required');
    if (this.store.mode !== 'postgres') {
      const state = await this.store.load();
      if (!state) throw new Error('Authoritative world account state is unavailable');
      const audit = await open(path.join(this.store.directory, 'operator-preflight-audit.jsonl'), 'a', 0o600);
      try {
        await audit.writeFile(`${JSON.stringify({ actor, action: 'inspect_preflight', at: new Date().toISOString(), account_count: Object.keys(state.accounts || {}).length })}\n`);
        await audit.sync();
      } finally { await audit.close(); }
      return this.format(state, []);
    }
    const client = await this.store.pool.connect();
    try {
      await client.query('begin');
      const world = await client.query('select state from world_state where id=$1', [this.store.rowId]);
      if (!world.rows[0]) throw new Error('Authoritative world account state is unavailable');
      const state = world.rows[0].state;
      const table = await client.query("select to_regclass('world_payout_withdrawals') as name");
      const withdrawals = table.rows[0].name
        ? (await client.query("select id, account_key, destination, credits, asset_code, asset_symbol, amount_base_units, status, created_at, updated_at, tx_signature, review_reason, network from world_payout_withdrawals order by created_at desc limit 500")).rows
        : [];
      await client.query("insert into world_payout_admin_audit(actor,action,details) values($1,'inspect_preflight',$2::jsonb)",
        [actor, JSON.stringify({ account_count: Object.keys(state.accounts || {}).length, withdrawal_count: withdrawals.length })]);
      await client.query('commit');
      return this.format(state, withdrawals);
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  format(state, withdrawals) {
      const ref = key => `account_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
      const accounts = Object.entries(state.accounts || {})
        .filter(([key, account]) => key.startsWith('clerk:') && account?.provider !== 'guest')
        .map(([key, account]) => ({
          account_ref: ref(key), display_name: String(account.display_name || 'Unnamed player').slice(0, 80),
          wallet_address: account.wallet_address || null,
          wallet_status: verifiedWallet(account) ? 'verified' : account.wallet_address ? 'unverified' : 'unlinked',
          wallet_verified_at: verifiedWallet(account) ? account.wallet_links.find(link => link.primary && link.chain === 'solana' && link.address === account.wallet_address).verified_at : null,
          eligible_credits: Number(account.payout_eligible_credits || 0),
          reserved_credits: Number(account.payout_reserved_credits || 0),
          credits: Number(account.credits || 0), created_at: account.created_at || null,
        }));
      return {
        enabled: false, paused: true, accounts,
        withdrawals: withdrawals.map(row => ({
          id: row.id, account_ref: ref(row.account_key), destination: row.destination,
          credits: Number(row.credits), asset_code: row.asset_code || 'SOL',
          asset_symbol: row.asset_symbol || 'SOL', amount_base_units: String(row.amount_base_units || 0),
          status: row.status, created_at: row.created_at, updated_at: row.updated_at,
          tx_signature: row.tx_signature || null, review_reason: row.review_reason || null,
          network: row.network, suspicious_activity_flags: [], earning_provenance: [],
        })),
      };
  }
}
