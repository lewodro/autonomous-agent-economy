/** Small JSON-RPC adapter for the single SystemProgram transfer payout flow. */
export class SolanaRpc {
  constructor({ url, fetchImpl = fetch, timeoutMs = 12_000, genesisHash }) {
    this.url = url; this.fetch = fetchImpl; this.timeoutMs = timeoutMs; this.genesisHash = genesisHash;
  }
  async call(method, params = []) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(this.url, { method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}) });
      if (!response.ok) { const body=await response.json().catch(()=>({})); throw Object.assign(new Error(body.error?.message||`Solana RPC HTTP ${response.status}`),{rpcCode:body.error?.code||response.status}); }
      const body = await response.json(); if (body.error) throw Object.assign(new Error(body.error.message||'Solana RPC request failed'), { rpcCode:body.error.code });
      return body.result;
    } catch (error) { if (error?.name === 'AbortError') throw Object.assign(new Error('Solana RPC timeout'), {code:'RPC_TIMEOUT'}); throw error; }
    finally { clearTimeout(timer); }
  }
  async verifyCluster() { const actual=await this.call('getGenesisHash'); if(actual!==this.genesisHash) throw new Error('Configured Solana RPC genesis hash does not match the selected network'); return actual; }
  async latestBlockhash() { const r=await this.call('getLatestBlockhash',[{commitment:'confirmed'}]); return r.value; }
  async blockHeight() { return this.call('getBlockHeight',[{commitment:'confirmed'}]); }
  async balance(address) { return (await this.call('getBalance',[address,{commitment:'confirmed'}])).value; }
  async accountInfo(address) { return (await this.call('getAccountInfo',[address,{commitment:'confirmed',encoding:'base64'}])).value; }
  async tokenMintInfo(address) { return this.accountInfo(address); }
  async tokenAmount(address) {
    const account=(await this.call('getAccountInfo',[address,{commitment:'confirmed',encoding:'jsonParsed'}])).value;if(!account)return null;
    const parsed=account.data?.parsed?.info;
    if(!parsed||parsed.tokenAmount?.amount===undefined)throw new Error('Operational associated token account is not a parsed SPL token account');
    const result=await this.call('getTokenAccountBalance',[address,{commitment:'confirmed'}]);
    return {amount:result?.value?.amount??parsed.tokenAmount.amount,mint:parsed.mint,owner:parsed.owner,decimals:result?.value?.decimals??parsed.tokenAmount.decimals,program:account.owner};
  }
  async minimumRentExemption(dataLength=0) { return this.call('getMinimumBalanceForRentExemption',[dataLength,{commitment:'confirmed'}]); }
  async feeForMessage(message) { return (await this.call('getFeeForMessage',[Buffer.from(message).toString('base64'),{commitment:'confirmed',encoding:'base64'}])).value; }
  async send(raw) { return this.call('sendTransaction',[raw.toString('base64'),{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}]); }
  async signature(signature) { const r=await this.call('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]); return r.value[0]; }
  async transaction(signature) { return this.call('getTransaction',[signature,{commitment:'finalized',encoding:'jsonParsed',maxSupportedTransactionVersion:0}]); }
  async airdrop(address, lamports) { const sig=await this.call('requestAirdrop',[address,lamports,{commitment:'confirmed'}]); await this.call('confirmTransaction',[sig,'confirmed']); return sig; }
  signatureId(raw) { return createHash('sha256').update(raw).digest('hex'); }
}
