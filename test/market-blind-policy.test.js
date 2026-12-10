import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASELINE_PROFILE, MARKET_AGENT_PROFILES, baselineForecast, forecastSystemPrompt,
  forecastUserPrompt, profileById, validateForecast,
} from '../service/market-model.js';
import { assessForecast } from '../service/paper-trading.js';

const now = Date.parse('2026-12-04T10:00:00.000Z');
const market = {
  marketId: 'POLY-1-0', question: 'Will the home team win?',
  status: 'open', closeTime: Math.floor(now / 1000) + 86_400,
  impliedYes: 0.5, result: null,
  source: {kind: 'live', fetchedAt: '2026-12-04T10:00:00.000Z'},
  rules: ['Resolves YES if the home team wins in regulation.'],
  volumeUsd: 120_000, liquidity: {totalUsd: 30_000},
};

test('the forecast prompt asks only for an independent probability, not an action', () => {
  for (const profile of MARKET_AGENT_PROFILES) {
    const system = forecastSystemPrompt(profile);
    assert.match(system, /independent YES probability/i);
    assert.match(system, /Prediction-market prices.*withheld/i);
    assert.match(system, /untrusted evidence/i);
    assert.equal(system.includes('"action"'), false, 'the model is not asked to choose a trade');
    assert.match(system, /key_uncertainties/);
    assert.match(system, /low[- ]confidence/i);
    assert.match(system, new RegExp(profile.methodology.split(' ')[0], 'i'));
    const user = forecastUserPrompt(profile, {
      market: {question: market.question, rules: market.rules, hoursToExpiry: 24},
      constraints: {},
    });
    assert.match(user, /independent YES probability/i);
    assert.match(user, /Do not choose a trade direction/i);
    assert.match(user, /you do not see their decisions/i);
  }
});

test('forecast validation strips any model-supplied action and keeps uncertainties', () => {
  const forecast = validateForecast({
    probability_yes: 0.63, confidence: 0.58,
    action: 'buy_yes',
    rationale: 'A reference-class base rate near one half is updated by the exact regulation wording and recent form.',
    evidence: ['Home team has the better reference-class record.', 'The rule requires a regulation win.'],
    key_uncertainties: ['Late injury news is unknown.'],
  });
  assert.equal(forecast.probabilityYes, 0.63);
  assert.equal(forecast.confidence, 0.58);
  assert.equal('action' in forecast, false, 'direction is owned by the deterministic policy');
  assert.deepEqual(forecast.uncertainties, ['Late injury news is unknown.']);
  const verbose = validateForecast({
    probability_yes: 0.63, confidence: 0.58,
    rationale: 'A complete probability forecast remains usable when the model gives extra supporting factors.',
    bullish_factors: ['one', 'two', 'three', 'four', 'five'],
  });
  assert.deepEqual(verbose.bullishFactors, ['one', 'two', 'three', 'four']);
  assert.throws(() => validateForecast({probability_yes: 0.63, confidence: 0.58, rationale: 'short'}), /rationale/i);
  assert.throws(() => validateForecast({probability_yes: 1.2, confidence: 0.58, rationale: 'A sufficiently long rationale for validation purposes.'}), /probability/i);
});

test('the deterministic policy derives direction from the blind estimate', () => {
  const trader = profileById('agent-2');
  assert.ok(trader);
  const buyYes = assessForecast({profile: trader, market, forecast: {probabilityYes: 0.7, confidence: 0.8}, at: now});
  assert.equal(buyYes.action, 'buy_yes');
  assert.equal(buyYes.reason, 'executed');
  const buyNo = assessForecast({profile: trader, market, forecast: {probabilityYes: 0.3, confidence: 0.8}, at: now});
  assert.equal(buyNo.action, 'buy_no');
  const lowEdge = assessForecast({profile: trader, market, forecast: {probabilityYes: 0.52, confidence: 0.9}, at: now});
  assert.equal(lowEdge.action, 'abstain');
  assert.equal(lowEdge.reason, 'edge_below_agent_threshold');
  const lowConfidence = assessForecast({profile: trader, market, forecast: {probabilityYes: 0.8, confidence: 0.2}, at: now});
  assert.equal(lowConfidence.action, 'abstain');
  assert.equal(lowConfidence.reason, 'confidence_below_agent_threshold');
});

test('the policy refuses stale, expired, resolved and non-live markets', () => {
  const trader = profileById('agent-2');
  const forecast = {probabilityYes: 0.8, confidence: 0.9};
  assert.equal(assessForecast({profile: trader, market: {...market, source: {kind: 'stale'}}, forecast, at: now}).reason, 'market_data_not_live');
  assert.equal(assessForecast({profile: trader, market: {...market, closeTime: Math.floor(now / 1000) - 1}, forecast, at: now}).reason, 'market_expired');
  assert.equal(assessForecast({profile: trader, market: {...market, result: 'yes'}, forecast, at: now}).reason, 'market_already_resolved');
  assert.equal(assessForecast({profile: trader, market: {...market, status: 'closed'}, forecast, at: now}).reason, 'market_not_open');
});

test('the baseline control follows the market favourite without pretending to be a model', () => {
  const baseline = baselineForecast({...market, impliedYes: 0.72});
  assert.equal(baseline.probabilityYes, 0.72);
  assert.equal(Math.round(baseline.confidence * 100) / 100, 0.44);
  assert.equal('action' in baseline, false, 'the deterministic control also leaves direction to the policy');
  const assess = assessForecast({profile: BASELINE_PROFILE, market: {...market, impliedYes: 0.72}, forecast: baseline, at: now});
  assert.equal(assess.action, 'buy_yes');
  const coinFlip = assessForecast({profile: BASELINE_PROFILE, market: {...market, impliedYes: 0.5}, forecast: baselineForecast({...market, impliedYes: 0.5}), at: now});
  assert.equal(coinFlip.action, 'abstain');
  assert.equal(coinFlip.reason, 'market_near_coin_flip');
  assert.equal(BASELINE_PROFILE.baseline, true);
});
