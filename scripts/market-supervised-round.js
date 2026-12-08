import readline from 'node:readline/promises';

const origin = process.argv[2] || 'https://lastseat.ing';
if (!/^https:\/\/[^/]+$/.test(origin) || !process.stdin.isTTY) {
  throw new Error('Run from a terminal: node scripts/market-supervised-round.js https://lastseat.ing');
}
const request = async (path, {token, body} = {}) => {
  const response = await fetch(`${origin}${path}`, {method: body === undefined ? 'GET' : 'POST',
    headers: {...(token ? {'x-market-research-token': token} : {}), ...(body !== undefined ? {'Content-Type': 'application/json'} : {})},
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120_000)});
  const value = await response.json();
  if (!response.ok) throw new Error(`${path}: ${value.code || response.status}`);
  return value;
};
const hiddenInput = () => new Promise((resolve, reject) => {
  let value = '';
  process.stdout.write('Operator token (hidden): ');
  process.stdin.setRawMode(true); process.stdin.resume();
  const done = (error) => {
    process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData);
    process.stdout.write('\n');
    if (error) reject(error); else resolve(value);
  };
  const onData = chunk => {for (const byte of chunk) {
    if (byte === 3) return done(new Error('Cancelled'));
    if (byte === 13 || byte === 10) return done();
    value += String.fromCharCode(byte);
  }};
  process.stdin.on('data', onData);
});

const before = await request('/api/market-research/snapshot');
const spend = before.capabilities?.inferenceSpend;
if (!before.capabilities?.modelsConfigured || !spend?.ready || spend.dailyLimitUsd !== 0.5
    || spend.totalLimitUsd !== 5 || before.capabilities.marketLimit !== 2 || before.scheduler?.autoRounds) {
  throw new Error('Production is not ready for a supervised round: confirm model, durable $0.50/$5 budget, two-market limit and disabled scheduler.');
}
let token = await hiddenInput();
try {
  const refreshed = await request('/api/market-research/refresh', {token, body: {}});
  const markets = refreshed.markets || refreshed.snapshot?.markets || [];
  if (!markets.length || markets.length > 2 || refreshed.source?.kind !== 'live') throw new Error('Refresh did not return one or two live Jupiter markets');
  console.log('Live markets selected:');
  for (const market of markets) console.log(`- ${market.marketId}: ${market.question} | volume $${market.volumeUsd} | depth $${market.liquidity?.totalUsd ?? 0}`);
  const rl = readline.createInterface({input: process.stdin, output: process.stdout});
  const answer = await rl.question('Run one bounded paper research round on these markets? Type YES: ');
  rl.close();
  if (answer !== 'YES') throw new Error('Cancelled before inference');
  const result = await request('/api/market-research/round', {token, body: {marketIds: markets.map(market => market.marketId)}});
  const after = await request('/api/market-research/snapshot');
  const round = result.round;
  console.log(JSON.stringify({roundId: round.id, modelDecisions: round.modelDecisions, filled: round.filled,
    abstained: round.abstained, skipped: round.skipped, errors: round.errors?.map(error => error.code),
    spend: after.capabilities?.inferenceSpend,
    decisions: after.recentDecisions?.filter(decision => round.markets.includes(decision.marketId)).slice(0, 8)
      .map(decision => ({agent: decision.agentName, marketId: decision.marketId, model: decision.model?.model,
        usage: decision.model?.usage, estimatedCostUsd: decision.model?.costUsd, forecast: decision.forecast?.probabilityYes,
        rationale: decision.forecast?.rationale, execution: decision.execution?.status,
        reason: decision.execution?.reason}))}, null, 2));
  if (!round.modelDecisions || after.rounds?.[0]?.id !== round.id) throw new Error('The completed hosted round is not visible in the saved snapshot');
} finally {token = '';}
