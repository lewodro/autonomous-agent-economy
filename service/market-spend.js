import { randomUUID } from 'node:crypto';

const LEASE_MS = 20 * 60_000;
const asMicro = value => Number.isFinite(Number(value)) && Number(value) > 0
  ? Math.ceil(Number(value) * 1_000_000) : 0;
const dayAt = ms => new Date(ms).toISOString().slice(0, 10);
const initialState = () => ({version: 1, day: null, dayMicro: 0, totalMicro: 0, pending: {}, roundLease: null});
const fail = (code, message) => Object.assign(new Error(message), {code});

/** Conservative, PostgreSQL-serialized spending reservations for hosted research. */
export class MarketSpendLedger {
  constructor({store, dailyUsd, totalUsd, inputCostPerMTok, outputCostPerMTok, clock = () => Date.now()} = {}) {
    this.store = store;
    this.clock = clock;
    this.dailyMicro = asMicro(dailyUsd);
    this.totalMicro = asMicro(totalUsd);
    this.inputRate = Number(inputCostPerMTok) || 0;
    this.outputRate = Number(outputCostPerMTok) || 0;
    this.ready = false;
    this.last = initialState();
  }

  get configured() {
    return Boolean(this.store?.databaseUrl && this.dailyMicro > 0 && this.totalMicro >= this.dailyMicro
      && this.inputRate > 0 && this.outputRate > 0);
  }

  async open() {
    if (!this.configured) return;
    await this.store.open();
    const saved = await this.store.load();
    if (saved && (saved.version !== 1 || !Number.isSafeInteger(saved.totalMicro)
      || !Number.isSafeInteger(saved.dayMicro) || !saved.pending || typeof saved.pending !== 'object')) {
      throw fail('MARKET_SPEND_INVALID', 'Market spending ledger is invalid');
    }
    this.last = saved || initialState();
    this.ready = true;
  }

  async change(mutator) {
    if (!this.ready) throw fail('MARKET_SPEND_UNAVAILABLE', 'Durable market spending limit is unavailable');
    const {state, result} = await this.store.transactionState((_client, state) => {
      if (state.version !== 1) throw fail('MARKET_SPEND_INVALID', 'Market spending ledger is invalid');
      const today = dayAt(this.clock());
      if (state.day !== today) {state.day = today; state.dayMicro = 0;}
      return mutator(state, today);
    }, {initialState: initialState()});
    this.last = state;
    return result;
  }

  async reserve({promptBytes, maxOutputTokens, model}) {
    const estimateMicro = Math.max(1, Math.ceil(promptBytes * 2 * this.inputRate + maxOutputTokens * 2 * this.outputRate));
    return this.change((state, today) => {
      if (Object.keys(state.pending).length >= 64) throw fail('MARKET_SPEND_UNVERIFIED', 'Too many unsettled model reservations');
      if (state.dayMicro + estimateMicro > this.dailyMicro || state.totalMicro + estimateMicro > this.totalMicro) {
        throw fail('MARKET_SPEND_LIMIT', 'Durable market inference spending limit reached');
      }
      const id = randomUUID();
      state.pending[id] = {day: today, reservedMicro: estimateMicro, at: new Date(this.clock()).toISOString(), model};
      state.dayMicro += estimateMicro;
      state.totalMicro += estimateMicro;
      return {id, reservedMicro: estimateMicro};
    });
  }

  async settle(id, usage) {
    const prompt = usage?.prompt_tokens, completion = usage?.completion_tokens;
    if (!Number.isSafeInteger(prompt) || prompt < 0 || !Number.isSafeInteger(completion) || completion < 0) {
      throw fail('MARKET_USAGE_UNVERIFIED', 'Provider did not return usable token counts');
    }
    const actualMicro = Math.ceil(prompt * this.inputRate + completion * this.outputRate);
    return this.change((state, today) => {
      const pending = state.pending[id];
      if (!pending) throw fail('MARKET_SPEND_UNVERIFIED', 'Model reservation is missing');
      const difference = actualMicro - pending.reservedMicro;
      state.totalMicro += difference;
      if (pending.day === today) state.dayMicro += difference;
      delete state.pending[id];
      return {costUsd: actualMicro / 1_000_000, promptTokens: prompt, completionTokens: completion};
    });
  }

  async chargeUnknown(id) {
    // A timeout can still be billed. Keep its full reservation charged.
    await this.change(state => {delete state.pending[id];});
  }

  async acquireRound() {
    return this.change(state => {
      if (state.roundLease && Date.parse(state.roundLease.until) > this.clock()) {
        throw fail('MARKET_ROUND_IN_PROGRESS', 'Another research round owns the durable lease');
      }
      const id = randomUUID();
      state.roundLease = {id, until: new Date(this.clock() + LEASE_MS).toISOString()};
      return id;
    });
  }

  async releaseRound(id) {
    await this.change(state => {if (state.roundLease?.id === id) state.roundLease = null;});
  }

  view() {
    return {configured: this.configured, ready: this.ready,
      dailyLimitUsd: this.dailyMicro / 1_000_000, totalLimitUsd: this.totalMicro / 1_000_000,
      day: this.last.day, dailyReservedOrSpentUsd: this.last.dayMicro / 1_000_000,
      totalReservedOrSpentUsd: this.last.totalMicro / 1_000_000,
      pendingReservations: Object.keys(this.last.pending || {}).length,
      roundInProgress: Boolean(this.last.roundLease && Date.parse(this.last.roundLease.until) > this.clock())};
  }

  async close() {await this.store?.close();}
}
