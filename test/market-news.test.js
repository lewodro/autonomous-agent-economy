import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MarketNewsCollector,
  classifyHeadline,
  loadOperatorNotes,
  newsRelevantTo,
  parseFeed,
} from '../service/market-news.js';

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[SEC approves spot Bitcoin ETF amendment]]></title><link>https://example.com/a?utm_source=rss</link><pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>The regulator <b>approved</b> the amendment.</p>]]></description><source>Example Wire</source></item>
<item><title>Bitcoin ETF amendment approved by SEC</title><link>https://example.com/a</link><pubDate>Tue, 08 Dec 2026 10:05:00 GMT</pubDate><description>Duplicate story with tracking parameters.</description></item>
<item><title>Local football team wins regional final</title><link>https://example.com/sport</link><pubDate>Tue, 08 Dec 2026 09:00:00 GMT</pubDate><description>Not financial.</description></item>
<item><title>Solana upgrade rumoured for next week</title><link>https://example.com/sol</link><pubDate>Tue, 08 Dec 2026 08:00:00 GMT</pubDate><description>Sources say the launch may slip.</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed>
<entry><title>Federal Reserve signals rate path</title><link href="https://example.com/fed"/><updated>2026-12-08T07:00:00Z</updated><summary>The FOMC statement was released.</summary></entry>
</feed>`;

test('parses RSS and Atom, strips HTML and entities, and keeps provenance', () => {
  const rss = parseFeed(RSS);
  assert.equal(rss.length, 4);
  assert.equal(rss[0].title, 'SEC approves spot Bitcoin ETF amendment');
  assert.equal(rss[0].summary, 'The regulator approved the amendment.');
  assert.equal(rss[0].publishedAt, '2026-12-08T10:00:00.000Z');
  assert.equal(rss[0].untrusted, true);
  const atom = parseFeed(ATOM);
  assert.equal(atom.length, 1);
  assert.equal(atom[0].url, 'https://example.com/fed');
  assert.equal(atom[0].summary, 'The FOMC statement was released.');
});

test('deduplicates by canonical URL and title, and filters irrelevant sport', async () => {
  const fetchImpl = async () => ({ok: true, status: 200, text: async () => RSS});
  const collector = new MarketNewsCollector({fetchImpl, feeds: [{name: 'Test', url: 'https://example.com/rss', assets: []}], now: () => Date.UTC(2026, 11, 8, 12)});
  const result = await collector.collect({assets: ['BTC']});
  assert.equal(result.kind, 'live');
  assert.equal(result.items.length, 1, JSON.stringify(result.items.map(item => item.title)));
  assert.match(result.items[0].title, /Bitcoin ETF/i);
  assert.ok(result.items.every(item => !/football/i.test(item.title)));
  assert.ok(result.items.every(item => item.untrusted === true));
  assert.ok(result.items.every(item => item.url && item.publishedAt && item.source));
});

test('entity decoding is single-pass and raw blocks tolerate close-tag whitespace', () => {
  const xml = `<item><title>Safe</title><link>https://example.com/safe</link><description><![CDATA[Before <script type=\"x\">bad()</script > middle <style>x{}</style > after &amp;lt;b&amp;gt;]]></description></item>`;
  const [item] = parseFeed(`<rss><channel>${xml}</channel></rss>`);
  assert.equal(item.summary.includes('bad()'), false);
  assert.equal(item.summary.includes('x{}'), false);
  assert.match(item.summary, /Before middle after &lt;b&gt;/);
  assert.equal(item.summary.includes('<b>'), false, 'nested entities are not recursively unescaped');
});

test('labels confirmed facts separately from speculation', () => {
  assert.equal(classifyHeadline('SEC approves the ETF'), 'confirmed');
  assert.equal(classifyHeadline('Solana upgrade reportedly delayed'), 'speculation');
  assert.equal(classifyHeadline('Markets steady ahead of CPI'), 'reported');
});

test('relevance keeps asset and macro news but drops unrelated culture', () => {
  assert.equal(newsRelevantTo({title: 'Bitcoin breaks $100k', summary: ''}, {assets: ['BTC']}), true);
  assert.equal(newsRelevantTo({title: 'Federal Reserve holds rates', summary: ''}, {assets: ['ETH']}), true);
  assert.equal(newsRelevantTo({title: 'Film festival opens', summary: ''}, {assets: ['BTC']}), false);
});

test('operator notes are included as untrusted evidence and can be loaded safely', async () => {
  const notes = loadOperatorNotes({MARKET_NEWS_OPERATOR_JSON: JSON.stringify([
    {title: 'Operator note: exchange maintenance window', url: 'https://example.com/note', summary: 'Withdrawals paused for one hour.', assets: ['BTC'], label: 'confirmed'},
  ])});
  assert.equal(notes.length, 1);
  assert.equal(notes[0].operatorProvided, true);
  assert.equal(notes[0].untrusted, true);
  const fetchImpl = async () => ({ok: false, status: 503, text: async () => ''});
  const collector = new MarketNewsCollector({fetchImpl, feeds: [{name: 'Down', url: 'https://example.com/down'}], operatorNotes: notes});
  const result = await collector.collect({assets: ['BTC']});
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].operatorProvided, true);
  assert.equal(result.errors.length, 1);

  assert.deepEqual(loadOperatorNotes({MARKET_NEWS_OPERATOR_JSON: 'not json'}), []);
});

test('provider failures are reported without throwing', async () => {
  const fetchImpl = async () => { throw new Error('network down'); };
  const collector = new MarketNewsCollector({fetchImpl, feeds: [{name: 'Down', url: 'https://example.com/down'}]});
  const result = await collector.collect({assets: ['BTC']});
  assert.equal(result.kind, 'unavailable');
  assert.equal(result.items.length, 0);
  assert.equal(result.errors.length, 1);
});
